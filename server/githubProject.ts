import type {
  ActiveMention,
  ExternalWaitingEntry,
  LinkedPullRequest,
  PendingAction,
  PendingCategory,
  PendingKind,
  PersonInfo,
  PrReviewSummary,
  ProjectRepo,
  ProjectStatusResponse,
  SyncEnrichmentStatus,
  TaskPrerequisite,
  TrackedItem,
} from '../src/types.ts';
import {
  buildCanonicalResourceKey,
  extractLinkedIssuesFromPrText,
  extractLinkedPrsFromIssueText,
  extractPrerequisitesFromText,
  extractReverseDependencyTargetsFromIssueText,
  normalizeResourceType,
  type ExtractedRawPrerequisite,
  type ParsedGitHubRef,
} from './dependencyParser.ts';
import {
  extractOwnerFromNameWithOwner,
  findPrIdForRef,
  findTrackedItemForRef as resolveTrackedItemForRef,
  resolveCrossItemDependencies,
  resolvePrerequisitesForItem,
  resolveRepoMetaForRef,
  type DependencyResolutionContext,
  type RepoMeta,
  type ResolvedExternalRefRecord,
} from './dependencyResolver.ts';
import {
  SNAPSHOT_SCHEMA_VERSION,
  SyncDeadlineBudget,
  buildSyncEnrichmentStatus,
  computeExternalRefTtlMs,
  hasCurrentSnapshotSchema,
  isRetryableGitHubError,
  planExternalRefEnrichment,
  runWithConcurrencyLimit,
  type ExternalRefCacheRecord,
  type ExternalRefLookupTarget,
} from './syncReliability.ts';

const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql';
const TARGET_PROJECT_TITLE = 'Riton Hackathon ID 2026';
const DEFAULT_OWNER_LOGIN = 'rp194';
const HIDDEN_ACCOUNT_LOGIN = DEFAULT_OWNER_LOGIN.toLowerCase();
const CACHE_TTL_MS = 25_000;
const LOW_QUOTA_CACHE_TTL_MS = 120_000;
const FULL_SYNC_MAX_AGE_MS = 3 * 60 * 1000;
const TRANSIENT_ERROR_BACKOFF_MS = 15_000;
const STALE_FALLBACK_MAX_AGE_MS = 30 * 60 * 1000;
const MIN_FORCE_REFRESH_INTERVAL_MS = 2_000;
const OVERALL_SYNC_TIMEOUT_MS = 32_000;
const IN_FLIGHT_MAX_AGE_MS = 36_000;
const BLOCKED_BY_CACHE_TTL_MS = 120_000;
const BLOCKED_BY_UNSUPPORTED_TTL_MS = 30 * 60 * 1000;
const PROJECT_DISCOVERY_TTL_MS = 6 * 60 * 60 * 1000;
const USER_RESOLUTION_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 50;
const MAX_USER_CACHE_ENTRIES = 400;

interface CacheEntry {
  data: ProjectStatusResponse;
  fingerprint: string;
  fullFetchedAtMs: number;
  fetchedAtMs: number;
  expiresAt: number;
  isStaleFallback?: boolean;
}

interface InFlightEntry {
  promise: Promise<ProjectStatusResponse>;
  startedAtMs: number;
  forceRefresh: boolean;
}

interface BlockedByCacheEntry {
  map: Map<string, RawBlockedByIssueNode[]>;
  expiresAt: number;
  unsupported?: boolean;
}

interface ProjectCacheEntry {
  project: RawProjectSummary;
  expiresAt: number;
}

interface ResolvedUserCacheEntry {
  person: PersonInfo | null;
  expiresAt: number;
}

interface OpenIssueDetailsCacheEntry {
  comments: RawIssueNode['comments'];
  timelineItems: RawIssueNode['timelineItems'];
  fetchedAtMs: number;
  expiresAt: number;
}

interface PrVersionCacheEntry {
  node: RawPrNode;
  fetchedAtMs: number;
  expiresAt: number;
}

const EXTERNAL_REF_OPEN_TTL_MS = 5 * 60 * 1000;
const EXTERNAL_REF_TERMINAL_TTL_MS = 60 * 60 * 1000;
const EXTERNAL_REF_NEGATIVE_TTL_MS = 2 * 60 * 1000;
const MAX_EXTERNAL_REF_CACHE_ENTRIES = 400;
const OPEN_ISSUE_DETAILS_TTL_MS = 10 * 60 * 1000;
const MAX_OPEN_ISSUE_DETAILS_CACHE_ENTRIES = 400;
const PR_VERSION_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_PR_VERSION_CACHE_ENTRIES = 300;

const CORE_REQUEST_TIMEOUT_MS = 15_000;
const OPEN_ISSUE_DETAILS_BUDGET_MS = 9_000;
const OPTIONAL_BLOCKED_BY_BUDGET_MS = 4_500;
const OPTIONAL_MENTIONS_BUDGET_MS = 3_000;
const OPTIONAL_EXTERNAL_REFS_BUDGET_MS = 5_000;

const globalCache = globalThis as typeof globalThis & {
  __githubProjectCache?: Map<string, CacheEntry>;
  __githubProjectDiscoveryCache?: Map<string, ProjectCacheEntry>;
  __githubProjectInFlightV2?: Map<string, InFlightEntry>;
  __githubUserResolutionCache?: Map<string, ResolvedUserCacheEntry>;
  __githubExternalRefCacheV2?: Map<string, ExternalRefCacheRecord>;
  __githubBlockedByCache?: Map<string, BlockedByCacheEntry>;
  __githubOpenIssueDetailsCache?: Map<string, OpenIssueDetailsCacheEntry>;
  __githubPrVersionCache?: Map<string, PrVersionCacheEntry>;
};
const responseCache = (globalCache.__githubProjectCache ??= new Map());
const projectDiscoveryCache = (globalCache.__githubProjectDiscoveryCache ??= new Map());
const inFlightRequests = (globalCache.__githubProjectInFlightV2 ??= new Map());
const userResolutionCache = (globalCache.__githubUserResolutionCache ??= new Map());
const externalRefCache = (globalCache.__githubExternalRefCacheV2 ??= new Map());
const blockedByCache = (globalCache.__githubBlockedByCache ??= new Map());
const openIssueDetailsCache = (globalCache.__githubOpenIssueDetailsCache ??= new Map());
const prVersionCache = (globalCache.__githubPrVersionCache ??= new Map());

export class GitHubProjectError extends Error {
  code: 'UNAUTHORIZED' | 'FORBIDDEN' | 'PROJECT_NOT_FOUND' | 'RATE_LIMITED' | 'API_ERROR';
  status: number;
  resetAt?: string;

  constructor(
    code: GitHubProjectError['code'],
    message: string,
    status = 500,
    resetAt?: string,
  ) {
    super(message);
    this.name = 'GitHubProjectError';
    this.code = code;
    this.status = status;
    this.resetAt = resetAt;
  }
}

interface RawUser {
  __typename?: string;
  login?: string | null;
  name?: string | null;
  avatarUrl?: string | null;
  slug?: string | null;
}

interface RawRepoBase {
  id: string;
  name: string;
  nameWithOwner?: string | null;
  url?: string | null;
  description?: string | null;
  primaryLanguage?: { name: string; color?: string | null } | null;
}

interface RawPrStub {
  __typename?: string;
  id: string;
  number: number;
  title: string;
  url?: string | null;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  author?: RawUser | null;
  repository?: RawRepoBase | null;
}

interface RawCommentNode {
  createdAt: string;
  body?: string | null;
  author?: RawUser | null;
}

interface RawPrNode extends RawPrStub {
  body?: string | null;
  baseRefName?: string | null;
  headRefName?: string | null;
  reviewDecision?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  assignees?: { nodes?: Array<RawUser | null> | null } | null;
  reviewRequests?: {
    nodes?: Array<{ requestedReviewer?: RawUser | null } | null> | null;
  } | null;
  latestOpinionatedReviews?: {
    nodes?: Array<{
      state: string;
      submittedAt: string;
      author?: RawUser | null;
    } | null> | null;
  } | null;
  reviews?: {
    nodes?: Array<{
      state: string;
      submittedAt: string | null;
      createdAt: string;
      body?: string | null;
      author?: RawUser | null;
    } | null> | null;
  } | null;
  comments?: {
    nodes?: Array<RawCommentNode | null> | null;
  } | null;
  reviewThreads?: {
    nodes?: Array<{
      isResolved?: boolean | null;
      comments?: {
        nodes?: Array<RawCommentNode | null> | null;
      } | null;
    } | null> | null;
  } | null;
  commits?: {
    nodes?: Array<{
      commit?: {
        committedDate?: string | null;
        pushedDate?: string | null;
      } | null;
    } | null> | null;
  } | null;
  closingIssuesReferences?: {
    nodes?: Array<{ id?: string | null; number?: number | null } | null> | null;
  } | null;
}

interface RawRepoWithPrIds extends RawRepoBase {
  pullRequests?: {
    nodes?: Array<{ id: string; updatedAt?: string } | null> | null;
  } | null;
}

interface RawIssueNode {
  __typename: 'Issue';
  id: string;
  number: number;
  title: string;
  body?: string | null;
  url?: string | null;
  state: 'OPEN' | 'CLOSED';
  createdAt: string;
  updatedAt: string;
  author?: RawUser | null;
  repository?: RawRepoBase | null;
  assignees?: { nodes?: Array<RawUser | null> | null } | null;
  labels?: { nodes?: Array<{ name: string; color: string } | null> | null } | null;
  comments?: { nodes?: Array<RawCommentNode | null> | null } | null;
  timelineItems?: {
    nodes?: Array<{
      __typename?: string;
      willCloseTarget?: boolean | null;
      subject?: (RawPrStub & { __typename?: string }) | null;
      source?: (RawPrStub & { __typename?: string }) | null;
    } | null> | null;
  } | null;
}

interface RawDraftNode {
  __typename: 'DraftIssue';
  id: string;
  title: string;
  body?: string | null;
  createdAt: string;
  updatedAt: string;
  assignees?: { nodes?: Array<RawUser | null> | null } | null;
}

interface RawProjectItemNode {
  id: string;
  createdAt: string;
  updatedAt: string;
  fieldValues?: {
    nodes?: Array<{
      __typename?: string;
      name?: string | null;
      text?: string | null;
      field?: { name?: string | null } | null;
    } | null> | null;
  } | null;
  content?: RawIssueNode | (RawPrStub & { __typename: 'PullRequest' }) | RawDraftNode | null;
}

interface RawProjectSummary {
  id: string;
  title: string;
  url?: string | null;
}

function sanitizeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

function sanitizePerson(raw: RawUser | null | undefined): PersonInfo | null {
  if (!raw) return null;

  if (raw.__typename === 'Team') {
    const teamName = (raw.name || raw.slug || '').trim();
    if (!teamName) return null;
    return {
      id: `team:${raw.slug || teamName.toLowerCase()}`,
      displayName: teamName,
      handle: raw.slug ? `@${raw.slug}` : null,
      avatarUrl: sanitizeHttpsUrl(raw.avatarUrl),
      isTeam: true,
    };
  }

  const login = (raw.login || '').trim();
  const name = (raw.name || '').trim();
  if (!login && !name) return null;

  if (login.toLowerCase() === HIDDEN_ACCOUNT_LOGIN) {
    const safeName =
      name && name.toLowerCase() !== HIDDEN_ACCOUNT_LOGIN ? name : 'مالک پروژه';
    return {
      id: 'user:project-owner',
      displayName: safeName,
      handle: null,
      avatarUrl: sanitizeHttpsUrl(raw.avatarUrl),
    };
  }

  return {
    id: `user:${login.toLowerCase() || name.toLowerCase()}`,
    displayName: name || login,
    handle: login ? `@${login}` : null,
    avatarUrl: sanitizeHttpsUrl(raw.avatarUrl),
  };
}

function dedupePeople(people: Array<PersonInfo | null | undefined>): PersonInfo[] {
  const seen = new Map<string, PersonInfo>();
  for (const person of people) {
    if (!person) continue;
    if (!seen.has(person.id)) {
      seen.set(person.id, person);
    }
  }
  return Array.from(seen.values());
}

const IGNORED_MENTION_HANDLES = new Set([
  // Common CSS / JS / JSDoc / framework annotations
  'import',
  'media',
  'keyframes',
  'tailwind',
  'apply',
  'layer',
  'charset',
  'supports',
  'font-face',
  'page',
  'namespace',
  'override',
  'deprecated',
  'param',
  'return',
  'returns',
  'throws',
  'typedef',
  'type',
  'todo',
  'fixme',
  'note',
  'ts-ignore',
  'ts-expect-error',
  'ts-nocheck',
  'eslint-disable',
  'component',
  'injectable',
  'controller',
  'module',
  // Broadcast / pseudo handles
  'here',
  'channel',
  'all',
  'everyone',
  'team',
  'ghost',
  // Common automated bots
  'copilot',
  'dependabot',
  'github-actions',
  'coderabbitai',
  'gemini-code-assist',
  'renovate',
  'vercel',
  'netlify',
  'sonarcloud',
  'codecov',
  'snyk-bot',
  'mergify',
  'pre-commit-ci',
  'kodiak-hq',
]);

function isBotRawUser(raw: RawUser | null | undefined): boolean {
  if (!raw) return false;
  if (raw.__typename === 'Bot') return true;
  const login = (raw.login || '').trim().toLowerCase();
  if (!login) return false;
  return /\[bot\]$/i.test(login) || IGNORED_MENTION_HANDLES.has(login);
}

function isBotPerson(person: PersonInfo | null | undefined): boolean {
  if (!person?.handle) return false;
  const handle = person.handle.replace(/^@/, '').toLowerCase();
  return /\[bot\]$/i.test(handle) || IGNORED_MENTION_HANDLES.has(handle);
}

function extractMentionedLogins(body: string | null | undefined): string[] {
  if (!body) return [];
  // Strip fenced code blocks, HTML code/pre tags, inline code, and markdown quote lines
  const cleaned = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/<pre[\s\S]*?<\/pre>/gi, ' ')
    .replace(/<code[\s\S]*?<\/code>/gi, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/^\s*>.*$/gm, ' ');

  const regex =
    /(^|[^a-zA-Z0-9_./-])@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)(?![a-zA-Z0-9_/-])/g;
  const found = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const login = match[2].toLowerCase();
    if (login.includes('--')) continue;
    if (IGNORED_MENTION_HANDLES.has(login)) continue;
    found.add(login);
  }
  return Array.from(found);
}

interface RawMentionActivity {
  author: PersonInfo | null;
  isBotAuthor: boolean;
  createdAt: string;
  body: string | null | undefined;
  source: 'issue' | 'pull_request';
  prNumber?: number | null;
  prRepoName?: string | null;
  skipMentions?: boolean;
}

function collectRawActivitiesForItem(
  issueNode: RawIssueNode | null,
  openPrNodes: RawPrNode[],
): {
  activities: RawMentionActivity[];
  extraActorTimestamps: Array<{ personId: string; tsMs: number }>;
} {
  const activities: RawMentionActivity[] = [];
  const extraActorTimestamps: Array<{ personId: string; tsMs: number }> = [];

  if (issueNode) {
    for (const c of issueNode.comments?.nodes || []) {
      if (!c?.createdAt) continue;
      activities.push({
        author: sanitizePerson(c.author),
        isBotAuthor: isBotRawUser(c.author),
        createdAt: c.createdAt,
        body: c.body,
        source: 'issue',
      });
    }
  }

  for (const pr of openPrNodes) {
    const prAuthor = sanitizePerson(pr.author);
    const prRepoName = pr.repository?.name || null;
    if (prAuthor) {
      const lastCommitNode = pr.commits?.nodes?.[0]?.commit;
      const latestCommitAt = lastCommitNode?.pushedDate || lastCommitNode?.committedDate;
      if (latestCommitAt) {
        const ms = new Date(latestCommitAt).getTime();
        if (Number.isFinite(ms)) {
          extraActorTimestamps.push({ personId: prAuthor.id, tsMs: ms });
        }
      }
      const prCreatedMs = new Date(pr.createdAt).getTime();
      if (Number.isFinite(prCreatedMs)) {
        extraActorTimestamps.push({ personId: prAuthor.id, tsMs: prCreatedMs });
      }
    }

    for (const c of pr.comments?.nodes || []) {
      if (!c?.createdAt) continue;
      activities.push({
        author: sanitizePerson(c.author),
        isBotAuthor: isBotRawUser(c.author),
        createdAt: c.createdAt,
        body: c.body,
        source: 'pull_request',
        prNumber: pr.number,
        prRepoName,
      });
    }

    for (const r of pr.reviews?.nodes || []) {
      if (!r || r.state === 'PENDING') continue;
      const ts = r.submittedAt || r.createdAt;
      if (!ts) continue;
      activities.push({
        author: sanitizePerson(r.author),
        isBotAuthor: isBotRawUser(r.author),
        createdAt: ts,
        body: r.body,
        source: 'pull_request',
        prNumber: pr.number,
        prRepoName,
      });
    }

    for (const thread of pr.reviewThreads?.nodes || []) {
      if (!thread) continue;
      const resolved = Boolean(thread.isResolved);
      for (const tc of thread.comments?.nodes || []) {
        if (!tc?.createdAt) continue;
        activities.push({
          author: sanitizePerson(tc.author),
          isBotAuthor: isBotRawUser(tc.author),
          createdAt: tc.createdAt,
          body: tc.body,
          source: 'pull_request',
          prNumber: pr.number,
          prRepoName,
          skipMentions: resolved,
        });
      }
    }
  }

  return { activities, extraActorTimestamps };
}

function computeUnansweredMentions(
  issueNode: RawIssueNode | null,
  openPrNodes: RawPrNode[],
  resolveLogin: (login: string) => PersonInfo | null,
): ActiveMention[] {
  const { activities, extraActorTimestamps } = collectRawActivitiesForItem(issueNode, openPrNodes);
  if (activities.length === 0) return [];

  const latestActivityByPersonId = new Map<string, number>();
  const bumpActivity = (personId: string, ms: number) => {
    const prev = latestActivityByPersonId.get(personId) || 0;
    if (ms > prev) latestActivityByPersonId.set(personId, ms);
  };

  for (const extra of extraActorTimestamps) {
    bumpActivity(extra.personId, extra.tsMs);
  }
  for (const act of activities) {
    if (!act.author || act.isBotAuthor || isBotPerson(act.author)) continue;
    const ms = new Date(act.createdAt).getTime();
    if (Number.isFinite(ms)) {
      bumpActivity(act.author.id, ms);
    }
  }

  const unansweredByPersonId = new Map<string, ActiveMention>();

  for (const act of activities) {
    if (act.skipMentions || act.isBotAuthor || isBotPerson(act.author)) continue;
    const mentionMs = new Date(act.createdAt).getTime();
    if (!Number.isFinite(mentionMs)) continue;

    const logins = extractMentionedLogins(act.body);
    for (const login of logins) {
      const mentioned = resolveLogin(login);
      if (!mentioned || isBotPerson(mentioned)) continue;
      if (act.author && mentioned.id === act.author.id) continue;

      const lastActMs = latestActivityByPersonId.get(mentioned.id) || 0;
      if (lastActMs > mentionMs) continue;

      const existing = unansweredByPersonId.get(mentioned.id);
      if (!existing || mentionMs > new Date(existing.at).getTime()) {
        unansweredByPersonId.set(mentioned.id, {
          mentioned,
          mentionedBy: act.author,
          at: act.createdAt,
          source: act.source,
          prNumber: act.prNumber ?? null,
          prRepoName: act.prRepoName ?? null,
        });
      }
    }
  }

  return Array.from(unansweredByPersonId.values()).sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
  );
}

interface RateLimitTracker {
  limit: number | null;
  remaining: number | null;
  used: number | null;
  resetAt: string | null;
}

function parseResetAtHeader(headerVal: string | null): string | null {
  if (!headerVal) return null;
  const epochSeconds = Number(headerVal);
  if (!Number.isFinite(epochSeconds) || epochSeconds <= 0) return null;
  return new Date(epochSeconds * 1000).toISOString();
}

function parseRetryAfterIso(headerVal: string | null): string | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds > 0) {
    return new Date(Date.now() + seconds * 1000).toISOString();
  }
  const parsedDate = Date.parse(headerVal);
  if (Number.isFinite(parsedDate) && parsedDate > Date.now()) {
    return new Date(parsedDate).toISOString();
  }
  return null;
}

function buildRateLimitMessage(resetAt: string | null): string {
  if (resetAt) {
    const diffMs = new Date(resetAt).getTime() - Date.now();
    if (diffMs > 0) {
      const mins = Math.max(1, Math.ceil(diffMs / 60_000));
      return `سقف درخواست‌های API گیتهاب پر شده است. حدود ${mins} دقیقه دیگر به‌صورت خودکار باز می‌شود (یا می‌توانید با حساب گیتهاب خودتان وارد شوید).`;
    }
  }
  return 'سقف درخواست‌های API گیتهاب پر شده است. چند دقیقه بعد دوباره تلاش کنید.';
}

interface GitHubGraphQLOptions {
  timeoutMs?: number;
  maxRetries?: number;
  budget?: SyncDeadlineBudget;
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function githubGraphQL<T>(
  token: string,
  query: string,
  variables: Record<string, unknown>,
  tracker?: RateLimitTracker,
  externalSignal?: AbortSignal,
  options?: GitHubGraphQLOptions,
): Promise<T> {
  const preferredTimeoutMs = options?.timeoutMs ?? CORE_REQUEST_TIMEOUT_MS;
  const maxRetries = options?.maxRetries ?? 1;
  const budget = options?.budget;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (externalSignal?.aborted) {
      throw new GitHubProjectError(
        'API_ERROR',
        'پاسخ گیتهاب بیش از حد طول کشید. لطفاً دوباره تلاش کنید.',
        504,
      );
    }

    const effectiveTimeoutMs = budget
      ? Math.max(1_500, budget.clampTimeoutMs(preferredTimeoutMs, 400))
      : preferredTimeoutMs;

    const controller = new AbortController();
    let perRequestTimedOut = false;
    const timeoutId = setTimeout(() => {
      perRequestTimedOut = true;
      controller.abort();
    }, effectiveTimeoutMs);
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    let response: Response;
    let rawText: string;
    try {
      response = await fetch(GITHUB_GRAPHQL_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/vnd.github+json',
          'User-Agent': 'riton-hackathon-pending-dashboard',
        },
        body: JSON.stringify({ query, variables }),
        signal: controller.signal,
      });
      // Also read body under the same timeout guard so stalled streams cannot hang indefinitely
      rawText = await response.text();
    } catch (err) {
      const isAbortErr = err instanceof Error && err.name === 'AbortError';
      const parentAborted = Boolean(externalSignal?.aborted);
      const canRetry =
        attempt < maxRetries &&
        (!budget || budget.hasAtLeast(6_000)) &&
        isRetryableGitHubError({
          isNetworkError: !isAbortErr,
          isPerRequestTimeout: isAbortErr && perRequestTimedOut && !parentAborted,
          parentSignalAborted: parentAborted,
        });

      if (canRetry) {
        try {
          await waitWithAbort(350 * (attempt + 1), externalSignal);
          continue;
        } catch {
          // Aborted during backoff -> fall through and throw timeout error
        }
      }

      if (isAbortErr) {
        throw new GitHubProjectError(
          'API_ERROR',
          'پاسخ گیتهاب بیش از حد طول کشید. لطفاً دوباره تلاش کنید.',
          504,
        );
      }
      throw new GitHubProjectError(
        'API_ERROR',
        'خطا در برقراری ارتباط با سرور گیتهاب.',
        502,
      );
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }

    const limitHeader = response.headers.get('x-ratelimit-limit');
    const remainingHeader = response.headers.get('x-ratelimit-remaining');
    const usedHeader = response.headers.get('x-ratelimit-used');
    const retryAfterIso = parseRetryAfterIso(response.headers.get('retry-after'));
    const resetAt = parseResetAtHeader(response.headers.get('x-ratelimit-reset')) || retryAfterIso;
    if (tracker) {
      if (limitHeader !== null) {
        const parsedLimit = Number(limitHeader);
        if (Number.isFinite(parsedLimit)) tracker.limit = parsedLimit;
      }
      if (remainingHeader !== null) {
        const parsedRemaining = Number(remainingHeader);
        if (Number.isFinite(parsedRemaining)) {
          tracker.remaining =
            tracker.remaining === null ? parsedRemaining : Math.min(tracker.remaining, parsedRemaining);
        }
      }
      if (usedHeader !== null) {
        const parsedUsed = Number(usedHeader);
        if (Number.isFinite(parsedUsed)) {
          tracker.used = tracker.used === null ? parsedUsed : Math.max(tracker.used, parsedUsed);
        }
      }
      if (resetAt) tracker.resetAt = resetAt;
    }

    if (response.status === 401) {
      throw new GitHubProjectError(
        'UNAUTHORIZED',
        'توکن یا نشست گیتهاب معتبر نیست یا منقضی شده است.',
        401,
      );
    }

    const isSecondaryRateLimit =
      response.status === 403 &&
      (Boolean(retryAfterIso) || /rate\s*limit|abuse/i.test(rawText));

    if (
      response.status === 429 ||
      (response.status === 403 && remainingHeader === '0') ||
      isSecondaryRateLimit
    ) {
      const effectiveResetAt =
        retryAfterIso || resetAt || new Date(Date.now() + 60_000).toISOString();
      throw new GitHubProjectError(
        'RATE_LIMITED',
        buildRateLimitMessage(effectiveResetAt),
        429,
        effectiveResetAt,
      );
    }

    if (response.status === 403) {
      throw new GitHubProjectError(
        'FORBIDDEN',
        'دسترسی کافی برای خواندن پروژه گیتهاب وجود ندارد. مطمئن شوید دسترسی read:project و repo فعال است.',
        403,
      );
    }

    if (
      (response.status === 502 || response.status === 503 || response.status === 504) &&
      attempt < maxRetries &&
      (!budget || budget.hasAtLeast(6_000)) &&
      isRetryableGitHubError({
        httpStatus: response.status,
        parentSignalAborted: Boolean(externalSignal?.aborted),
      })
    ) {
      try {
        await waitWithAbort(350 * (attempt + 1), externalSignal);
        continue;
      } catch {
        throw new GitHubProjectError(
          'API_ERROR',
          'پاسخ گیتهاب بیش از حد طول کشید. لطفاً دوباره تلاش کنید.',
          504,
        );
      }
    }

    let payload: {
      data?: T;
      errors?: Array<{ message: string; type?: string }>;
    };
    try {
      payload = JSON.parse(rawText) as {
        data?: T;
        errors?: Array<{ message: string; type?: string }>;
      };
    } catch {
      throw new GitHubProjectError(
        'API_ERROR',
        `پاسخ نامعتبر از سرور گیتهاب دریافت شد (کد ${response.status}).`,
        response.status >= 500 ? response.status : 502,
      );
    }

    const rateLimitedError = payload.errors?.find(
      (err) => err.type === 'RATE_LIMITED' || /rate limit/i.test(err.message || ''),
    );
    if (rateLimitedError) {
      throw new GitHubProjectError(
        'RATE_LIMITED',
        buildRateLimitMessage(resetAt),
        429,
        resetAt || undefined,
      );
    }

    if (!response.ok) {
      throw new GitHubProjectError(
        'API_ERROR',
        payload.errors?.[0]?.message || `خطا در ارتباط با گیتهاب (کد ${response.status})`,
        response.status >= 500 ? 500 : response.status,
      );
    }

    if (!payload.data && payload.errors?.length) {
      const firstMsg = payload.errors[0].message;
      if (/INSUFFICIENT_SCOPES|read:project/i.test(firstMsg)) {
        throw new GitHubProjectError(
          'FORBIDDEN',
          'توکن گیتهاب فاقد دسترسی read:project است. لطفاً دسترسی Projects (Read) را فعال کنید.',
          403,
        );
      }
      throw new GitHubProjectError('API_ERROR', firstMsg, 500);
    }

    return payload.data as T;
  }

  throw new GitHubProjectError(
    'API_ERROR',
    'خطا در برقراری ارتباط با سرور گیتهاب.',
    502,
  );
}

const DISCOVER_PROJECTS_QUERY = `
query DiscoverProjects($ownerLogin: String!, $searchQuery: String) {
  viewer {
    projectsV2(first: 15, query: $searchQuery) {
      nodes {
        id
        title
        url
      }
    }
    organizations(first: 10) {
      nodes {
        projectsV2(first: 10, query: $searchQuery) {
          nodes {
            id
            title
            url
          }
        }
      }
    }
  }
  ownerUser: user(login: $ownerLogin) {
    projectsV2(first: 15, query: $searchQuery) {
      nodes {
        id
        title
        url
      }
    }
  }
}
`;

interface DiscoverProjectsData {
  viewer?: {
    projectsV2?: { nodes?: Array<RawProjectSummary | null> | null } | null;
    organizations?: {
      nodes?: Array<{
        projectsV2?: { nodes?: Array<RawProjectSummary | null> | null } | null;
      } | null> | null;
    } | null;
  } | null;
  ownerUser?: {
    projectsV2?: { nodes?: Array<RawProjectSummary | null> | null } | null;
  } | null;
}

function pickMatchingProject(data: DiscoverProjectsData): RawProjectSummary | null {
  const candidates: RawProjectSummary[] = [];
  const collect = (nodes?: Array<RawProjectSummary | null> | null) => {
    if (!nodes) return;
    for (const node of nodes) {
      if (node && node.id && node.title) candidates.push(node);
    }
  };

  collect(data.ownerUser?.projectsV2?.nodes);
  collect(data.viewer?.projectsV2?.nodes);
  for (const org of data.viewer?.organizations?.nodes || []) {
    collect(org?.projectsV2?.nodes);
  }

  const targetLower = TARGET_PROJECT_TITLE.toLowerCase().trim();
  const exact = candidates.find((p) => p.title.toLowerCase().trim() === targetLower);
  if (exact) return exact;

  const partial = candidates.find((p) => {
    const title = p.title.toLowerCase();
    return title.includes('riton hackathon') || title.includes(targetLower);
  });
  return partial || null;
}

async function findTargetProject(
  token: string,
  cacheKey: string,
  ownerLoginOverride?: string,
  tracker?: RateLimitTracker,
  signal?: AbortSignal,
  budget?: SyncDeadlineBudget,
): Promise<RawProjectSummary> {
  const now = Date.now();
  const cachedProject = projectDiscoveryCache.get(cacheKey);
  if (cachedProject && cachedProject.expiresAt > now) {
    return cachedProject.project;
  }

  const envOwner =
    typeof process !== 'undefined' && process.env ? process.env['GITHUB_PROJECT_OWNER'] : undefined;
  const ownerLogin = ownerLoginOverride || envOwner || DEFAULT_OWNER_LOGIN;

  const filteredData = await githubGraphQL<DiscoverProjectsData>(
    token,
    DISCOVER_PROJECTS_QUERY,
    { ownerLogin, searchQuery: TARGET_PROJECT_TITLE },
    tracker,
    signal,
    { timeoutMs: CORE_REQUEST_TIMEOUT_MS, maxRetries: 1, budget },
  );
  const match = pickMatchingProject(filteredData);
  if (match) {
    projectDiscoveryCache.set(cacheKey, {
      project: match,
      expiresAt: now + PROJECT_DISCOVERY_TTL_MS,
    });
    return match;
  }

  const unfilteredData = await githubGraphQL<DiscoverProjectsData>(
    token,
    DISCOVER_PROJECTS_QUERY,
    { ownerLogin, searchQuery: null },
    tracker,
    signal,
    { timeoutMs: CORE_REQUEST_TIMEOUT_MS, maxRetries: 1, budget },
  );
  const fallbackMatch = pickMatchingProject(unfilteredData);
  if (fallbackMatch) {
    projectDiscoveryCache.set(cacheKey, {
      project: fallbackMatch,
      expiresAt: now + PROJECT_DISCOVERY_TTL_MS,
    });
    return fallbackMatch;
  }

  throw new GitHubProjectError(
    'PROJECT_NOT_FOUND',
    `پروژه «${TARGET_PROJECT_TITLE}» با دسترسی فعلی پیدا نشد. مطمئن شوید توکن یا حساب متصل‌شده دسترسی read:project و repo دارد.`,
    404,
  );
}

const PR_STUB_FRAGMENT = `
fragment PrStubFields on PullRequest {
  id
  number
  title
  url
  state
  isDraft
  createdAt
  updatedAt
  author {
    __typename
    login
    avatarUrl
    ... on User {
      name
    }
  }
  repository {
    id
    name
    nameWithOwner
    url
    description
    primaryLanguage {
      name
      color
    }
  }
}
`;

const TIMELINE_PR_STUB_FRAGMENT = `
fragment TimelinePrStubFields on PullRequest {
  id
  number
  title
  url
  state
  isDraft
  createdAt
  updatedAt
  author {
    __typename
    login
    avatarUrl
    ... on User {
      name
    }
  }
  repository {
    id
    name
    nameWithOwner
    url
  }
}
`;

const PR_FRAGMENT = `
fragment PrFields on PullRequest {
  id
  number
  title
  body
  url
  state
  isDraft
  baseRefName
  headRefName
  reviewDecision
  createdAt
  updatedAt
  author {
    __typename
    login
    avatarUrl
    ... on User {
      name
    }
  }
  assignees(first: 8) {
    nodes {
      __typename
      login
      name
      avatarUrl
    }
  }
  repository {
    id
    name
    nameWithOwner
    url
    description
    primaryLanguage {
      name
      color
    }
  }
  reviewRequests(first: 10) {
    nodes {
      requestedReviewer {
        __typename
        ... on User {
          login
          name
          avatarUrl
        }
        ... on Team {
          name
          slug
          avatarUrl
        }
      }
    }
  }
  latestOpinionatedReviews(first: 10) {
    nodes {
      state
      submittedAt
      author {
        __typename
        login
        avatarUrl
        ... on User {
          name
        }
      }
    }
  }
  reviews(last: 12) {
    nodes {
      state
      submittedAt
      createdAt
      body
      author {
        __typename
        login
        avatarUrl
        ... on User {
          name
        }
      }
    }
  }
  comments(last: 10) {
    nodes {
      createdAt
      body
      author {
        __typename
        login
        avatarUrl
        ... on User {
          name
        }
      }
    }
  }
  reviewThreads(last: 10) {
    nodes {
      isResolved
      comments(last: 6) {
        nodes {
          createdAt
          body
          author {
            __typename
            login
            avatarUrl
            ... on User {
              name
            }
          }
        }
      }
    }
  }
  commits(last: 1) {
    nodes {
      commit {
        committedDate
        pushedDate
      }
    }
  }
  closingIssuesReferences(first: 8) {
    nodes {
      id
      number
    }
  }
}
`;

const FETCH_PRS_BY_IDS_QUERY = `
${PR_FRAGMENT}
query FetchPullRequestsByIds($ids: [ID!]!) {
  nodes(ids: $ids) {
    __typename
    ... on PullRequest {
      ...PrFields
    }
  }
}
`;

const PROJECT_FINGERPRINT_QUERY = `
query ProjectFingerprint($projectId: ID!, $cursor: String, $includeRepos: Boolean!) {
  node(id: $projectId) {
    ... on ProjectV2 {
      id
      repositories(first: 30) @include(if: $includeRepos) {
        nodes {
          id
          pullRequests(first: 20, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes {
              id
              updatedAt
            }
          }
        }
      }
      items(first: 100, after: $cursor) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          id
          updatedAt
          content {
            __typename
            ... on Issue {
              id
              state
              updatedAt
            }
            ... on PullRequest {
              id
              state
              updatedAt
            }
            ... on DraftIssue {
              id
              updatedAt
            }
          }
        }
      }
    }
  }
}
`;

const PROJECT_REPOS_QUERY = `
query ProjectRepos($projectId: ID!) {
  node(id: $projectId) {
    ... on ProjectV2 {
      id
      repositories(first: 30) {
        nodes {
          id
          name
          nameWithOwner
          url
          description
          primaryLanguage {
            name
            color
          }
          pullRequests(first: 20, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes {
              id
              updatedAt
            }
          }
        }
      }
    }
  }
}
`;

const PROJECT_DETAILS_QUERY = `
${PR_STUB_FRAGMENT}
query ProjectDetails($projectId: ID!, $cursor: String) {
  node(id: $projectId) {
    ... on ProjectV2 {
      id
      title
      url
      items(first: 80, after: $cursor) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          id
          createdAt
          updatedAt
          fieldValues(first: 12) {
            nodes {
              __typename
              ... on ProjectV2ItemFieldSingleSelectValue {
                name
                field {
                  ... on ProjectV2FieldCommon {
                    name
                  }
                }
              }
              ... on ProjectV2ItemFieldTextValue {
                text
                field {
                  ... on ProjectV2FieldCommon {
                    name
                  }
                }
              }
            }
          }
          content {
            __typename
            ... on Issue {
              id
              number
              title
              body
              url
              state
              createdAt
              updatedAt
              author {
                __typename
                login
                avatarUrl
                ... on User {
                  name
                }
              }
              repository {
                id
                name
                nameWithOwner
                url
                description
                primaryLanguage {
                  name
                  color
                }
              }
              assignees(first: 8) {
                nodes {
                  __typename
                  login
                  name
                  avatarUrl
                }
              }
              labels(first: 8) {
                nodes {
                  name
                  color
                }
              }
            }
            ... on PullRequest {
              ...PrStubFields
            }
            ... on DraftIssue {
              id
              title
              body
              createdAt
              updatedAt
              assignees(first: 8) {
                nodes {
                  __typename
                  login
                  name
                  avatarUrl
                }
              }
            }
          }
        }
      }
    }
  }
}
`;

const FETCH_OPEN_ISSUE_DETAILS_QUERY = `
${TIMELINE_PR_STUB_FRAGMENT}
query FetchOpenIssueDetails($ids: [ID!]!) {
  nodes(ids: $ids) {
    __typename
    ... on Issue {
      id
      comments(last: 10) {
        nodes {
          createdAt
          body
          author {
            __typename
            login
            avatarUrl
            ... on User {
              name
            }
          }
        }
      }
      timelineItems(first: 15, itemTypes: [CONNECTED_EVENT, DISCONNECTED_EVENT, CROSS_REFERENCED_EVENT]) {
        nodes {
          __typename
          ... on ConnectedEvent {
            subject {
              __typename
              ... on PullRequest {
                ...TimelinePrStubFields
              }
            }
          }
          ... on DisconnectedEvent {
            subject {
              __typename
              ... on PullRequest {
                id
              }
            }
          }
          ... on CrossReferencedEvent {
            willCloseTarget
            source {
              __typename
              ... on PullRequest {
                ...TimelinePrStubFields
              }
            }
          }
        }
      }
    }
  }
}
`;

interface OpenIssueDetailsByIdsData {
  nodes?: Array<{
    __typename?: string;
    id?: string;
    comments?: RawIssueNode['comments'];
    timelineItems?: RawIssueNode['timelineItems'];
  } | null> | null;
}

interface ProjectDetailsPage {
  node?: {
    id?: string;
    title?: string;
    url?: string | null;
    repositories?: { nodes?: Array<RawRepoWithPrIds | null> | null } | null;
    items?: {
      pageInfo?: { hasNextPage: boolean; endCursor: string | null } | null;
      nodes?: Array<RawProjectItemNode | null> | null;
    } | null;
  } | null;
}

interface PullRequestsByIdsData {
  nodes?: Array<(RawPrNode & { __typename?: string }) | null> | null;
}

function normalizePrStub(stub: RawPrStub): LinkedPullRequest {
  const { owner: repoOwner } = parseOwnerAndFullName(stub.repository);
  return {
    id: stub.id,
    number: stub.number,
    title: stub.title,
    url: sanitizeHttpsUrl(stub.url),
    repoOwner,
    repoName: stub.repository?.name || null,
    state: stub.state,
    isDraft: Boolean(stub.isDraft),
    reviewDecision: null,
    author: sanitizePerson(stub.author),
    requestedReviewers: [],
    reviews: [],
    latestCommitAt: null,
    createdAt: stub.createdAt,
    updatedAt: stub.updatedAt,
  };
}

function normalizePr(raw: RawPrNode): LinkedPullRequest {
  const requestedReviewers = dedupePeople(
    (raw.reviewRequests?.nodes || []).map((n) => sanitizePerson(n?.requestedReviewer)),
  );
  const requestedReviewerIds = new Set(requestedReviewers.map((r) => r.id));
  const prAuthor = sanitizePerson(raw.author);

  const lastCommitNode = raw.commits?.nodes?.[0]?.commit;
  const latestCommitAt = lastCommitNode?.pushedDate || lastCommitNode?.committedDate || null;
  const latestCommitMs = latestCommitAt ? new Date(latestCommitAt).getTime() : 0;

  // Merge latest opinionated reviews + full reviews (including COMMENTED) + PR comments
  const latestByReviewer = new Map<string, PrReviewSummary>();

  const recordActivity = (
    reviewer: PersonInfo | null,
    state: string,
    ts: string | null | undefined,
  ) => {
    if (!reviewer || !ts) return;
    if (reviewer.handle && /\[bot\]$/i.test(reviewer.handle)) return;
    const prev = latestByReviewer.get(reviewer.id);
    const nextMs = new Date(ts).getTime();
    const prevMs = prev ? new Date(prev.submittedAt).getTime() : -1;
    // Keep newer event, or prefer APPROVED/CHANGES_REQUESTED over COMMENTED at same timestamp
    if (
      !prev ||
      nextMs > prevMs ||
      (nextMs === prevMs && prev.state === 'COMMENTED' && state !== 'COMMENTED')
    ) {
      latestByReviewer.set(reviewer.id, {
        state,
        submittedAt: ts,
        reviewer,
      });
    }
  };

  for (const r of raw.reviews?.nodes || []) {
    if (!r || r.state === 'PENDING') continue;
    const reviewer = sanitizePerson(r.author);
    // In GitHub, submitting a formal review removes the user from reviewRequests.
    // If they are still in reviewRequests, any formal review in history is from a prior round before re-request.
    if (reviewer && requestedReviewerIds.has(reviewer.id)) continue;
    recordActivity(reviewer, r.state, r.submittedAt || r.createdAt);
  }
  for (const r of raw.latestOpinionatedReviews?.nodes || []) {
    if (!r) continue;
    const reviewer = sanitizePerson(r.author);
    if (reviewer && requestedReviewerIds.has(reviewer.id)) continue;
    recordActivity(reviewer, r.state, r.submittedAt);
  }
  for (const c of raw.comments?.nodes || []) {
    if (!c || isBotRawUser(c.author)) continue;
    const commenter = sanitizePerson(c.author);
    if (!commenter) continue;
    if (requestedReviewerIds.has(commenter.id)) {
      const commentMs = new Date(c.createdAt).getTime();
      if (!latestCommitMs || commentMs < latestCommitMs) continue;
    }
    // Only record conversation comment if reviewer doesn't already have a newer formal review
    recordActivity(commenter, 'COMMENTED', c.createdAt);
  }
  for (const thread of raw.reviewThreads?.nodes || []) {
    if (!thread) continue;
    for (const tc of thread.comments?.nodes || []) {
      if (!tc || isBotRawUser(tc.author)) continue;
      const commenter = sanitizePerson(tc.author);
      if (!commenter) continue;
      if (requestedReviewerIds.has(commenter.id)) {
        const commentMs = new Date(tc.createdAt).getTime();
        if (!latestCommitMs || commentMs < latestCommitMs) continue;
      }
      recordActivity(commenter, 'COMMENTED', tc.createdAt);
    }
  }

  const reviews = Array.from(latestByReviewer.values()).sort(
    (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime(),
  );

  const { owner: repoOwner } = parseOwnerAndFullName(raw.repository);

  return {
    id: raw.id,
    number: raw.number,
    title: raw.title,
    url: sanitizeHttpsUrl(raw.url),
    repoOwner,
    repoName: raw.repository?.name || null,
    state: raw.state,
    isDraft: Boolean(raw.isDraft),
    reviewDecision: raw.reviewDecision ?? null,
    author: prAuthor,
    requestedReviewers,
    reviews,
    latestCommitAt,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

const DEPENDENCY_PROJECT_FIELD_REGEX =
  /^(dependenc(?:y|ies)|blocked\s*by|pre-?requisite(?:s)?|prereq(?:s)?|blocker(?:s)?|پیش[\s‌]?نیاز(?:ها)?|وابستگی(?:‌ها|ها)?|بلاکر(?:ها)?)$/i;

function extractProjectFields(item: RawProjectItemNode): {
  status: string | null;
  priority: string | null;
  dependencyFieldValues: string[];
} {
  let status: string | null = null;
  let priority: string | null = null;
  const dependencyFieldValues: string[] = [];

  for (const fv of item.fieldValues?.nodes || []) {
    if (!fv) continue;
    const fieldName = (fv.field?.name || '').toLowerCase().trim();
    const val = (fv.name || fv.text || '').trim();
    if (!val) continue;
    if (fieldName === 'status' || fieldName === 'وضعیت') {
      status = val;
    } else if (fieldName === 'priority' || fieldName === 'اولویت') {
      priority = val;
    } else if (DEPENDENCY_PROJECT_FIELD_REGEX.test(fieldName)) {
      dependencyFieldValues.push(val);
    }
  }
  return { status, priority, dependencyFieldValues };
}

function isDoneStatus(status: string | null): boolean {
  if (!status) return false;
  const s = status.toLowerCase().trim();
  return s === 'done' || s === 'completed' || s === 'closed' || s === 'انجام شده' || s === 'تکمیل شده';
}

function isBlockedStatus(status: string | null): boolean {
  if (!status) return false;
  const s = status.toLowerCase().trim();
  return s === 'blocked' || s === 'مسدود' || s === 'متوقف';
}

function isBacklogStatus(status: string | null): boolean {
  if (!status) return false;
  const s = status.toLowerCase().trim();
  return s === 'backlog' || s === 'بک‌لاگ' || s === 'بک لاگ' || s === 'todo' || s === 'to do';
}

function isInReviewStatus(status: string | null): boolean {
  if (!status) return false;
  const s = status.toLowerCase().trim();
  return (
    s === 'in review' ||
    s === 'review' ||
    s === 'code review' ||
    s === 'در حال بررسی' ||
    s === 'بررسی کد' ||
    s === 'ریویو'
  );
}

function formatPrRefForItem(
  pr: { number: number; repoName?: string | null },
  itemRepoName?: string | null,
): string {
  const showRepo =
    Boolean(pr.repoName) &&
    Boolean(itemRepoName) &&
    pr.repoName!.toLowerCase() !== itemRepoName!.toLowerCase();
  return showRepo ? `${pr.repoName}#${pr.number}` : `PR #${pr.number}`;
}

function formatMentionSourceLabel(
  mentions: ActiveMention[],
  issueNumber?: number | null,
  itemRepoName?: string | null,
): string {
  const prLabels = Array.from(
    new Set(
      mentions
        .filter((m) => m.source === 'pull_request' && typeof m.prNumber === 'number')
        .map((m) =>
          formatPrRefForItem(
            { number: m.prNumber as number, repoName: m.prRepoName },
            itemRepoName,
          ),
        ),
    ),
  );
  const hasIssueMention = mentions.some((m) => m.source === 'issue');

  if (prLabels.length > 0 && hasIssueMention) {
    return `در کامنت ایشو و ${prLabels.join('، ')}`;
  }
  if (prLabels.length > 0) {
    return `در کامنت ${prLabels.join('، ')}`;
  }
  if (hasIssueMention) {
    return issueNumber ? `در کامنت ایشو #${issueNumber}` : 'در کامنت ایشو';
  }
  return 'در کامنت';
}

function pendingKindPriority(kind: PendingKind): number {
  switch (kind) {
    case 'code_review':
      return 1;
    case 'changes_requested':
      return 2;
    case 'ready_to_merge':
      return 3;
    case 'mentioned_awaiting_response':
      return 4;
    case 'commented_awaiting_author':
      return 5;
    case 'unassigned_review':
      return 6;
    case 'waiting_on_external':
      return 7;
    case 'implementation':
      return 8;
    case 'unassigned_implementation':
      return 9;
    case 'blocked':
      return 10;
    case 'backlog':
      return 11;
    case 'completed':
      return 12;
  }
}

interface SinglePrClassification {
  pendingKind: PendingKind;
  pendingCategory: PendingCategory;
  actions: PendingAction[];
  requesters: Array<PersonInfo | null | undefined>;
  requestedBy: PersonInfo[];
  summary: string;
  requesterContext: string;
  waitingSince: string;
}

function classifySingleReadyPr(params: {
  pr: LinkedPullRequest;
  itemRepoName: string;
  assignees: PersonInfo[];
  issueAuthor: PersonInfo | null;
  prMentions: ActiveMention[];
  fallbackUpdatedAt: string;
}): SinglePrClassification {
  const { pr, itemRepoName, assignees, issueAuthor, prMentions, fallbackUpdatedAt } = params;
  const prLabel = formatPrRefForItem(pr, itemRepoName);
  const prRepoName = pr.repoName || itemRepoName;
  const authorSuffix = pr.author ? ` از ${pr.author.displayName}` : '';
  const prOwners = dedupePeople(pr.author ? [pr.author] : assignees);

  const getUnansweredCommenters = (): { commenters: PersonInfo[]; latestAt: string } => {
    const authorId = pr.author?.id;
    const authorCommentMs = pr.reviews
      .filter((r) => r.reviewer?.id === authorId)
      .reduce((max, r) => Math.max(max, new Date(r.submittedAt).getTime()), 0);
    const commitMs = pr.latestCommitAt ? new Date(pr.latestCommitAt).getTime() : 0;
    const authorLatestMs = Math.max(authorCommentMs, commitMs);

    const activeCommentReviews = pr.reviews.filter((r) => {
      if (!r.reviewer || r.reviewer.id === authorId) return false;
      if (r.state !== 'COMMENTED') return false;
      const revMs = new Date(r.submittedAt).getTime();
      return revMs >= authorLatestMs;
    });

    return {
      commenters: dedupePeople(activeCommentReviews.map((r) => r.reviewer)),
      latestAt: activeCommentReviews[0]?.submittedAt || pr.updatedAt,
    };
  };

  const makeMentionActions = (
    mentions: ActiveMention[],
    category: PendingCategory,
  ): PendingAction[] =>
    mentions.map((m, idx) => {
      const byPart = m.mentionedBy ? ` توسط ${m.mentionedBy.displayName}` : '';
      return {
        id: `mention:${pr.id}:${m.mentioned.id}:${idx}`,
        pendingKind: 'mentioned_awaiting_response',
        pendingCategory: category,
        actor: m.mentioned,
        requestedBy: m.mentionedBy ? [m.mentionedBy] : [],
        summary: `منشن${byPart} در کامنت ${prLabel} · منتظر پاسخ ${m.mentioned.displayName}`,
        sourceKind: 'pull_request',
        sourceNumber: pr.number,
        sourceRepoName: prRepoName,
        sourceTitle: pr.title,
        sourceUrl: pr.url,
        waitingSince: m.at || pr.updatedAt || fallbackUpdatedAt,
      };
    });

  // 1. Requested reviewers who haven't commented after latest commit yet
  const { commenters: unansweredCommenters, latestAt: latestCommentAt } = getUnansweredCommenters();
  const commentedIds = new Set(unansweredCommenters.map((c) => c.id));
  const stillPendingReviewers = pr.requestedReviewers.filter((r) => !commentedIds.has(r.id));

  if (stillPendingReviewers.length > 0) {
    const reviewerIds = new Set(stillPendingReviewers.map((r) => r.id));
    const extraMentions = prMentions.filter((m) => !reviewerIds.has(m.mentioned.id));
    const extraMentioned = dedupePeople(extraMentions.map((m) => m.mentioned));
    const reviewerNames = stillPendingReviewers.map((r) => r.displayName).join('، ');
    const extraNames = extraMentioned.map((p) => p.displayName).join('، ');
    const mentionSuffix = extraMentioned.length > 0 ? ` · منشن برای ${extraNames}` : '';
    const mentionContextSuffix =
      extraMentioned.length > 0 ? ` و منتظر پاسخ ${extraNames} به منشن` : '';

    const actions: PendingAction[] = [
      ...stillPendingReviewers.map((reviewer) => ({
        id: `review:${pr.id}:${reviewer.id}`,
        pendingKind: 'code_review' as const,
        pendingCategory: 'code_review' as const,
        actor: reviewer,
        requestedBy: [],
        summary: `منتظر Code Review روی ${prLabel}${authorSuffix}`,
        sourceKind: 'pull_request' as const,
        sourceNumber: pr.number,
        sourceRepoName: prRepoName,
        sourceTitle: pr.title,
        sourceUrl: pr.url,
        waitingSince: pr.updatedAt || fallbackUpdatedAt,
      })),
      ...makeMentionActions(extraMentions, 'code_review'),
    ];

    return {
      pendingKind: 'code_review',
      pendingCategory: 'code_review',
      actions,
      requesters: [pr.author, ...assignees, issueAuthor, ...extraMentions.map((m) => m.mentionedBy)],
      requestedBy: [],
      summary: `منتظر Code Review روی ${prLabel}${authorSuffix}${mentionSuffix}`,
      requesterContext: `${prLabel} منتظر Code Review از ${reviewerNames} است${mentionContextSuffix}`,
      waitingSince: pr.updatedAt || fallbackUpdatedAt,
    };
  }

  // 2. Changes Requested -> PR author must fix
  const hasChangesRequested =
    pr.reviewDecision === 'CHANGES_REQUESTED' ||
    pr.reviews.some(
      (rev) => rev.state === 'CHANGES_REQUESTED' && rev.reviewer?.id !== pr.author?.id,
    );
  if (hasChangesRequested) {
    const requesters = dedupePeople(
      pr.reviews
        .filter((rev) => rev.state === 'CHANGES_REQUESTED' && rev.reviewer?.id !== pr.author?.id)
        .map((rev) => rev.reviewer),
    );
    const ownerIds = new Set(prOwners.map((a) => a.id));
    const extraMentions = prMentions.filter((m) => !ownerIds.has(m.mentioned.id));

    if (
      extraMentions.length > 0 &&
      extraMentions.some((m) => m.mentionedBy && ownerIds.has(m.mentionedBy.id))
    ) {
      const mentionedNames = dedupePeople(extraMentions.map((m) => m.mentioned))
        .map((p) => p.displayName)
        .join('، ');
      const mentioners = dedupePeople(extraMentions.map((m) => m.mentionedBy));
      const byPart =
        mentioners.length > 0 ? ` توسط ${mentioners.map((p) => p.displayName).join('، ')}` : '';
      return {
        pendingKind: 'mentioned_awaiting_response',
        pendingCategory: 'code_review',
        actions: makeMentionActions(extraMentions, 'code_review'),
        requesters: [...mentioners, ...prOwners, ...requesters, issueAuthor],
        requestedBy: mentioners,
        summary: `منشن${byPart} در کامنت ${prLabel} · منتظر پاسخ ${mentionedNames}`,
        requesterContext: `پس از منشن در کامنت ${prLabel}، منتظر پاسخ ${mentionedNames}`,
        waitingSince: extraMentions[0]?.at || pr.updatedAt || fallbackUpdatedAt,
      };
    }

    const extraMentioned = dedupePeople(extraMentions.map((m) => m.mentioned));
    const authorNames = prOwners.map((a) => a.displayName).join('، ');
    const extraNames = extraMentioned.map((p) => p.displayName).join('، ');
    const reqByText =
      requesters.length > 0 ? ` (درخواست ${requesters.map((r) => r.displayName).join('، ')})` : '';
    const mentionSuffix = extraMentioned.length > 0 ? ` · منشن برای ${extraNames}` : '';

    const actions: PendingAction[] = [
      ...prOwners.map((owner) => ({
        id: `changes:${pr.id}:${owner.id}`,
        pendingKind: 'changes_requested' as const,
        pendingCategory: 'implementation' as const,
        actor: owner,
        requestedBy: requesters,
        summary: `نیاز به اصلاح کد روی ${prLabel}${reqByText}`,
        sourceKind: 'pull_request' as const,
        sourceNumber: pr.number,
        sourceRepoName: prRepoName,
        sourceTitle: pr.title,
        sourceUrl: pr.url,
        waitingSince: pr.updatedAt || fallbackUpdatedAt,
      })),
      ...makeMentionActions(extraMentions, 'code_review'),
    ];

    return {
      pendingKind: 'changes_requested',
      pendingCategory: 'implementation',
      actions,
      requesters: [...requesters, ...assignees, issueAuthor, ...extraMentions.map((m) => m.mentionedBy)],
      requestedBy: requesters,
      summary: `نیاز به اصلاح کد روی ${prLabel}${reqByText}${mentionSuffix}`,
      requesterContext: `پس از درخواست اصلاح، منتظر اقدام بعدی ${authorNames} روی ${prLabel}${
        extraMentioned.length > 0 ? ` و پاسخ ${extraNames} به منشن` : ''
      }`,
      waitingSince: pr.updatedAt || fallbackUpdatedAt,
    };
  }

  // 3. Approved -> PR author must Merge
  const isApproved =
    pr.reviewDecision === 'APPROVED' ||
    (pr.reviews.some((rev) => rev.state === 'APPROVED' && rev.reviewer?.id !== pr.author?.id) &&
      !pr.reviews.some((rev) => rev.state === 'CHANGES_REQUESTED'));
  if (isApproved) {
    const approvers = dedupePeople(
      pr.reviews
        .filter((rev) => rev.state === 'APPROVED' && rev.reviewer?.id !== pr.author?.id)
        .map((rev) => rev.reviewer),
    );
    const ownerIds = new Set(prOwners.map((m) => m.id));
    const extraMentions = prMentions.filter((m) => !ownerIds.has(m.mentioned.id));
    const latestApprovalMs = pr.reviews.reduce((max, rev) => {
      if (rev.state === 'APPROVED' && rev.reviewer?.id !== pr.author?.id) {
        const ms = new Date(rev.submittedAt).getTime();
        if (Number.isFinite(ms) && ms > max) return ms;
      }
      return max;
    }, 0);
    const postApprovalMentions = extraMentions.filter(
      (m) => new Date(m.at).getTime() >= latestApprovalMs,
    );
    if (postApprovalMentions.length > 0) {
      const mentionedNames = dedupePeople(postApprovalMentions.map((m) => m.mentioned))
        .map((p) => p.displayName)
        .join('، ');
      const mentioners = dedupePeople(postApprovalMentions.map((m) => m.mentionedBy));
      const byPart =
        mentioners.length > 0 ? ` توسط ${mentioners.map((p) => p.displayName).join('، ')}` : '';
      return {
        pendingKind: 'mentioned_awaiting_response',
        pendingCategory: 'code_review',
        actions: makeMentionActions(postApprovalMentions, 'code_review'),
        requesters: [...mentioners, ...prOwners, ...approvers, issueAuthor],
        requestedBy: mentioners,
        summary: `منشن${byPart} در کامنت ${prLabel} · منتظر پاسخ ${mentionedNames}`,
        requesterContext: `پس از منشن در کامنت ${prLabel}، منتظر پاسخ ${mentionedNames}`,
        waitingSince: postApprovalMentions[0]?.at || pr.updatedAt || fallbackUpdatedAt,
      };
    }

    const extraMentioned = dedupePeople(extraMentions.map((m) => m.mentioned));
    const mergerNames = prOwners.map((m) => m.displayName).join('، ');
    const extraNames = extraMentioned.map((p) => p.displayName).join('، ');
    const approvedText =
      approvers.length > 0 ? `تایید شده توسط ${approvers.map((a) => a.displayName).join('، ')} · ` : '';
    const mentionSuffix = extraMentioned.length > 0 ? ` · منشن برای ${extraNames}` : '';

    const actions: PendingAction[] = [
      ...prOwners.map((owner) => ({
        id: `merge:${pr.id}:${owner.id}`,
        pendingKind: 'ready_to_merge' as const,
        pendingCategory: 'code_review' as const,
        actor: owner,
        requestedBy: approvers,
        summary: `${approvedText}منتظر Merge توسط ${owner.displayName} برای ${prLabel}`,
        sourceKind: 'pull_request' as const,
        sourceNumber: pr.number,
        sourceRepoName: prRepoName,
        sourceTitle: pr.title,
        sourceUrl: pr.url,
        waitingSince: pr.updatedAt || fallbackUpdatedAt,
      })),
      ...makeMentionActions(extraMentions, 'code_review'),
    ];

    return {
      pendingKind: 'ready_to_merge',
      pendingCategory: 'code_review',
      actions,
      requesters: [...approvers, ...assignees, issueAuthor, ...extraMentions.map((m) => m.mentionedBy)],
      requestedBy: approvers,
      summary: `${approvedText}منتظر Merge توسط ${mergerNames} برای ${prLabel}${mentionSuffix}`,
      requesterContext: `پس از Approve، منتظر اقدام بعدی (Merge) از ${mergerNames} روی ${prLabel}${
        extraMentioned.length > 0 ? ` و پاسخ ${extraNames} به منشن` : ''
      }`,
      waitingSince: pr.updatedAt || fallbackUpdatedAt,
    };
  }

  // 4. Unanswered @mention on THIS PR
  if (prMentions.length > 0) {
    const mentionedNames = dedupePeople(prMentions.map((m) => m.mentioned))
      .map((p) => p.displayName)
      .join('، ');
    const mentioners = dedupePeople(prMentions.map((m) => m.mentionedBy));
    const byPart =
      mentioners.length > 0 ? ` توسط ${mentioners.map((p) => p.displayName).join('، ')}` : '';
    return {
      pendingKind: 'mentioned_awaiting_response',
      pendingCategory: 'code_review',
      actions: makeMentionActions(prMentions, 'code_review'),
      requesters: [...mentioners, pr.author, ...assignees, issueAuthor],
      requestedBy: mentioners,
      summary: `منشن${byPart} در کامنت ${prLabel} · منتظر پاسخ ${mentionedNames}`,
      requesterContext: `پس از منشن در کامنت ${prLabel}، منتظر پاسخ ${mentionedNames}`,
      waitingSince: prMentions[0]?.at || pr.updatedAt || fallbackUpdatedAt,
    };
  }

  // 5. Reviewer left a COMMENTED review / comment after latest commit -> PR author must act
  if (unansweredCommenters.length > 0) {
    const authorNames = prOwners.map((a) => a.displayName).join('، ');
    const commenterNames = unansweredCommenters.map((c) => c.displayName).join('، ');
    const actions: PendingAction[] = prOwners.map((owner) => ({
      id: `comment:${pr.id}:${owner.id}`,
      pendingKind: 'commented_awaiting_author',
      pendingCategory: 'implementation',
      actor: owner,
      requestedBy: unansweredCommenters,
      summary: `کامنت از ${commenterNames} روی ${prLabel} · منتظر اقدام بعدی ${owner.displayName}`,
      sourceKind: 'pull_request',
      sourceNumber: pr.number,
      sourceRepoName: prRepoName,
      sourceTitle: pr.title,
      sourceUrl: pr.url,
      waitingSince: latestCommentAt || fallbackUpdatedAt,
    }));

    return {
      pendingKind: 'commented_awaiting_author',
      pendingCategory: 'implementation',
      actions,
      requesters: [...unansweredCommenters, ...assignees, issueAuthor],
      requestedBy: unansweredCommenters,
      summary: `کامنت از ${commenterNames} روی ${prLabel} · منتظر اقدام بعدی ${authorNames}`,
      requesterContext: `پس از ثبت کامنت، منتظر اقدام بعدی ${authorNames} روی ${prLabel}`,
      waitingSince: latestCommentAt || fallbackUpdatedAt,
    };
  }

  // 6. Previous reviewer commented and PR author already responded/pushed -> back to reviewer
  const previousReviewers = dedupePeople(
    pr.reviews
      .filter((rev) => rev.state === 'COMMENTED' && rev.reviewer && rev.reviewer.id !== pr.author?.id)
      .map((rev) => rev.reviewer),
  );
  if (previousReviewers.length > 0) {
    const reviewerNames = previousReviewers.map((r) => r.displayName).join('، ');
    const actions: PendingAction[] = previousReviewers.map((reviewer) => ({
      id: `re-review:${pr.id}:${reviewer.id}`,
      pendingKind: 'code_review',
      pendingCategory: 'code_review',
      actor: reviewer,
      requestedBy: [],
      summary: `پاسخ ثبت شده · منتظر ادامه Code Review روی ${prLabel}${authorSuffix}`,
      sourceKind: 'pull_request',
      sourceNumber: pr.number,
      sourceRepoName: prRepoName,
      sourceTitle: pr.title,
      sourceUrl: pr.url,
      waitingSince: pr.updatedAt || fallbackUpdatedAt,
    }));

    return {
      pendingKind: 'code_review',
      pendingCategory: 'code_review',
      actions,
      requesters: [pr.author, ...assignees, issueAuthor],
      requestedBy: [],
      summary: `پاسخ ثبت شده · منتظر ادامه Code Review روی ${prLabel}${authorSuffix}`,
      requesterContext: `${prLabel} پس از پاسخ، منتظر ادامه Code Review از ${reviewerNames} است`,
      waitingSince: pr.updatedAt || fallbackUpdatedAt,
    };
  }

  // 7. Open ready PR with no reviewer requested and no review yet
  return {
    pendingKind: 'unassigned_review',
    pendingCategory: 'code_review',
    actions: [
      {
        id: `unassigned-review:${pr.id}`,
        pendingKind: 'unassigned_review',
        pendingCategory: 'code_review',
        actor: null,
        requestedBy: [],
        summary: `${prLabel}${authorSuffix} آماده بررسی است اما هنوز Reviewer تعیین نشده`,
        sourceKind: 'pull_request',
        sourceNumber: pr.number,
        sourceRepoName: prRepoName,
        sourceTitle: pr.title,
        sourceUrl: pr.url,
        waitingSince: pr.updatedAt || fallbackUpdatedAt,
      },
    ],
    requesters: [pr.author, ...assignees, issueAuthor],
    requestedBy: [],
    summary: `${prLabel}${authorSuffix} آماده بررسی است اما هنوز Reviewer تعیین نشده`,
    requesterContext: `${prLabel} منتظر تعیین Reviewer برای Code Review است`,
    waitingSince: pr.updatedAt || fallbackUpdatedAt,
  };
}

function classifyActiveItem(params: {
  isClosedOrDone: boolean;
  repoName: string;
  itemUrl?: string | null;
  assignees: PersonInfo[];
  issueAuthor: PersonInfo | null;
  issueNumber?: number | null;
  linkedPrs: LinkedPullRequest[];
  unansweredMentions?: ActiveMention[];
  projectStatus: string | null;
  fallbackUpdatedAt: string;
}): {
  pendingKind: PendingKind;
  pendingCategory: PendingCategory;
  waitingOn: PersonInfo[];
  requestersWaiting: PersonInfo[];
  requestedBy: PersonInfo[];
  waitingSummary: string;
  requesterContext: string | null;
  activeMentions: ActiveMention[];
  actions: PendingAction[];
  waitingSince: string;
} {
  const {
    isClosedOrDone,
    repoName,
    itemUrl = null,
    assignees,
    issueAuthor,
    issueNumber,
    linkedPrs,
    unansweredMentions = [],
    projectStatus,
    fallbackUpdatedAt,
  } = params;

  const excludeSelf = (candidates: Array<PersonInfo | null | undefined>, actors: PersonInfo[]) => {
    const actorIds = new Set(actors.map((a) => a.id));
    return dedupePeople(candidates).filter((p) => !actorIds.has(p.id));
  };

  if (isClosedOrDone) {
    return {
      pendingKind: 'completed',
      pendingCategory: 'completed',
      waitingOn: [],
      requestersWaiting: [],
      requestedBy: [],
      waitingSummary: 'تکمیل‌شده',
      requesterContext: null,
      activeMentions: [],
      actions: [],
      waitingSince: fallbackUpdatedAt,
    };
  }

  const buildMentionClassification = (
    mentions: ActiveMention[],
    baseRequesters: Array<PersonInfo | null | undefined>,
    category: PendingCategory,
  ) => {
    const mentionedPeople = dedupePeople(mentions.map((m) => m.mentioned));
    const mentioners = dedupePeople(mentions.map((m) => m.mentionedBy));
    const sourceLabel = formatMentionSourceLabel(mentions, issueNumber, repoName);
    const mentionedNames = mentionedPeople.map((p) => p.displayName).join('، ');
    const mentionerNames = mentioners.map((p) => p.displayName).join('، ');
    const byPart = mentionerNames ? ` توسط ${mentionerNames}` : '';
    const requestersWaiting = excludeSelf([...mentioners, ...baseRequesters], mentionedPeople);
    const latestAt = mentions[0]?.at || fallbackUpdatedAt;

    const actions: PendingAction[] = mentions.map((m, idx) => {
      const mBy = m.mentionedBy ? ` توسط ${m.mentionedBy.displayName}` : '';
      const mSrc = formatMentionSourceLabel([m], issueNumber, repoName);
      return {
        id: `mention:${m.source}:${m.prNumber ?? issueNumber ?? 'item'}:${m.mentioned.id}:${idx}`,
        pendingKind: 'mentioned_awaiting_response',
        pendingCategory: category,
        actor: m.mentioned,
        requestedBy: m.mentionedBy ? [m.mentionedBy] : [],
        summary: `منشن${mBy} ${mSrc} · منتظر پاسخ ${m.mentioned.displayName}`,
        sourceKind: m.source === 'pull_request' ? 'pull_request' : 'mention',
        sourceNumber: m.source === 'pull_request' ? (m.prNumber ?? null) : (issueNumber ?? null),
        sourceRepoName: m.source === 'pull_request' ? (m.prRepoName || repoName) : repoName,
        sourceUrl: itemUrl,
        waitingSince: m.at || fallbackUpdatedAt,
      };
    });

    return {
      pendingKind: 'mentioned_awaiting_response' as const,
      pendingCategory: category,
      waitingOn: mentionedPeople,
      requestersWaiting,
      requestedBy: mentioners,
      waitingSummary: `منشن${byPart} ${sourceLabel} · منتظر پاسخ ${mentionedNames}`,
      requesterContext: `پس از منشن ${sourceLabel}، منتظر پاسخ ${mentionedNames}`,
      activeMentions: unansweredMentions,
      actions,
      waitingSince: latestAt,
    };
  };

  const openPrs = linkedPrs.filter((pr) => pr.state === 'OPEN');
  const readyPrs = openPrs.filter((pr) => !pr.isDraft);
  const draftPrs = openPrs.filter((pr) => pr.isDraft);

  if (readyPrs.length > 0) {
    // Evaluate EVERY open ready PR independently so no reviewer/author action on a second PR is ever dropped
    const perPrResults: SinglePrClassification[] = readyPrs.map((pr) => {
      const prMentions = unansweredMentions.filter(
        (m) =>
          m.source === 'pull_request' &&
          m.prNumber === pr.number &&
          (!m.prRepoName ||
            !pr.repoName ||
            m.prRepoName.toLowerCase() === pr.repoName.toLowerCase()),
      );
      return classifySingleReadyPr({
        pr,
        itemRepoName: repoName,
        assignees,
        issueAuthor,
        prMentions,
        fallbackUpdatedAt,
      });
    });

    const allActions: PendingAction[] = perPrResults.flatMap((r) => r.actions);
    const allRequesters: Array<PersonInfo | null | undefined> = perPrResults.flatMap(
      (r) => r.requesters,
    );
    const allRequestedBy: PersonInfo[] = dedupePeople(
      perPrResults.flatMap((r) => r.requestedBy),
    );

    // Also preserve issue-level unanswered @mentions (in Issue comments)
    const issueLevelMentions = unansweredMentions.filter((m) => m.source === 'issue');
    const existingMentionActorIds = new Set(
      allActions
        .filter((a) => a.pendingKind === 'mentioned_awaiting_response' && a.actor)
        .map((a) => a.actor!.id),
    );
    for (let idx = 0; idx < issueLevelMentions.length; idx += 1) {
      const m = issueLevelMentions[idx];
      if (existingMentionActorIds.has(m.mentioned.id)) continue;
      const byPart = m.mentionedBy ? ` توسط ${m.mentionedBy.displayName}` : '';
      const srcLabel = issueNumber ? `در کامنت ایشو #${issueNumber}` : 'در کامنت ایشو';
      allActions.push({
        id: `issue-mention:${issueNumber ?? 'item'}:${m.mentioned.id}:${idx}`,
        pendingKind: 'mentioned_awaiting_response',
        pendingCategory: 'implementation',
        actor: m.mentioned,
        requestedBy: m.mentionedBy ? [m.mentionedBy] : [],
        summary: `منشن${byPart} ${srcLabel} · منتظر پاسخ ${m.mentioned.displayName}`,
        sourceKind: 'mention',
        sourceNumber: issueNumber ?? null,
        sourceRepoName: repoName,
        sourceUrl: itemUrl,
        waitingSince: m.at || fallbackUpdatedAt,
      });
      allRequesters.push(m.mentionedBy);
    }

    // Sort PR classifications by priority to select primary status/category cleanly
    const sortedPrResults = [...perPrResults].sort(
      (a, b) => pendingKindPriority(a.pendingKind) - pendingKindPriority(b.pendingKind),
    );
    const primary = sortedPrResults[0];

    const waitingOn = dedupePeople(allActions.map((a) => a.actor));
    const requestersWaiting = excludeSelf(allRequesters, waitingOn);

    // Earliest active waiting timestamp across all open PR actions
    let earliestWaitingSince = primary.waitingSince || fallbackUpdatedAt;
    let earliestMs = new Date(earliestWaitingSince).getTime();
    for (const act of allActions) {
      const ms = new Date(act.waitingSince).getTime();
      if (Number.isFinite(ms) && (!Number.isFinite(earliestMs) || ms < earliestMs)) {
        earliestMs = ms;
        earliestWaitingSince = act.waitingSince;
      }
    }

    // Build concise summary covering single-PR or multi-PR states cleanly
    let waitingSummary = primary.summary;
    let requesterContext = primary.requesterContext;

    if (perPrResults.length > 1) {
      const perPrBriefs = sortedPrResults.map((res) => res.summary);
      waitingSummary = perPrBriefs.slice(0, 2).join(' · ') + (perPrBriefs.length > 2 ? ` (+${perPrBriefs.length - 2} PR دیگر)` : '');
      const ctxBriefs = sortedPrResults.map((res) => res.requesterContext);
      requesterContext = ctxBriefs.slice(0, 2).join(' · ');
    }

    if (issueLevelMentions.length > 0 && !waitingSummary.includes('منشن')) {
      const issueMentionedNames = dedupePeople(issueLevelMentions.map((m) => m.mentioned))
        .map((p) => p.displayName)
        .join('، ');
      waitingSummary += ` · منشن در ایشو برای ${issueMentionedNames}`;
    }

    return {
      pendingKind: primary.pendingKind,
      pendingCategory: primary.pendingCategory,
      waitingOn,
      requestersWaiting,
      requestedBy: allRequestedBy,
      waitingSummary,
      requesterContext,
      activeMentions: unansweredMentions,
      actions: allActions,
      waitingSince: earliestWaitingSince,
    };
  }

  // Open Issue / Draft PR / Blocked / Backlog with an unanswered @mention in comments -> waiting on mentioned person(s)
  if (unansweredMentions.length > 0) {
    return buildMentionClassification(
      unansweredMentions,
      [...assignees, ...draftPrs.map((pr) => pr.author), issueAuthor],
      'implementation',
    );
  }

  if (isBlockedStatus(projectStatus)) {
    const requestersWaiting = excludeSelf([issueAuthor], assignees);
    return {
      pendingKind: 'blocked',
      pendingCategory: 'backlog',
      waitingOn: assignees,
      requestersWaiting,
      requestedBy: [],
      waitingSummary: 'مسدود شده (Blocked) · منتظر رفع مانع',
      requesterContext: 'این ایشو در وضعیت مسدود (Blocked) قرار دارد',
      activeMentions: [],
      actions: assignees.map((person) => ({
        id: `blocked:${issueNumber ?? 'item'}:${person.id}`,
        pendingKind: 'blocked',
        pendingCategory: 'backlog',
        actor: person,
        requestedBy: [],
        summary: 'مسدود شده (Blocked) · منتظر رفع مانع',
        sourceKind: 'issue',
        sourceNumber: issueNumber ?? null,
        sourceRepoName: repoName,
        sourceUrl: itemUrl,
        waitingSince: fallbackUpdatedAt,
      })),
      waitingSince: fallbackUpdatedAt,
    };
  }

  const implementers = dedupePeople([
    ...assignees,
    ...draftPrs.map((pr) => pr.author),
  ]);

  // A draft alone does not move a backlog item into someone's active queue.
  const isDeferredDraft = draftPrs.length > 0 && isBacklogStatus(projectStatus);
  if (implementers.length > 0 && !isDeferredDraft) {
    const implNames = implementers.map((i) => i.displayName).join('، ');
    const draftNote =
      draftPrs.length > 0
        ? `در حال پیاده‌سازی · Draft ${formatPrRefForItem(draftPrs[0], repoName)}`
        : projectStatus
          ? `منتظر پیاده‌سازی · ${projectStatus}`
          : 'منتظر پیاده‌سازی و ارسال PR';
    const requestersWaiting = excludeSelf([issueAuthor], implementers);
    const waitingSince = draftPrs[0]?.updatedAt || fallbackUpdatedAt;
    return {
      pendingKind: 'implementation',
      pendingCategory: 'implementation',
      waitingOn: implementers,
      requestersWaiting,
      requestedBy: [],
      waitingSummary: draftNote,
      requesterContext: `ایشو منتظر پیاده‌سازی و ارسال PR توسط ${implNames} است`,
      activeMentions: [],
      actions: implementers.map((person) => {
        const ownDraft = draftPrs.find((d) => d.author?.id === person.id);
        return {
          id: `impl:${issueNumber ?? 'item'}:${person.id}`,
          pendingKind: 'implementation',
          pendingCategory: 'implementation',
          actor: person,
          requestedBy: [],
          summary: ownDraft
            ? `در حال پیاده‌سازی · Draft ${formatPrRefForItem(ownDraft, repoName)}`
            : draftNote,
          sourceKind: ownDraft ? 'pull_request' : 'issue',
          sourceNumber: ownDraft ? ownDraft.number : (issueNumber ?? null),
          sourceRepoName: ownDraft?.repoName || repoName,
          sourceTitle: ownDraft?.title || null,
          sourceUrl: ownDraft?.url || itemUrl,
          waitingSince: ownDraft?.updatedAt || waitingSince,
        };
      }),
      waitingSince,
    };
  }

  if (isBacklogStatus(projectStatus)) {
    return {
      pendingKind: 'backlog',
      pendingCategory: 'backlog',
      waitingOn: [],
      requestersWaiting: dedupePeople([issueAuthor]),
      requestedBy: [],
      waitingSummary: `در صف ${projectStatus} · فعلاً اقدامی لازم نیست`,
      requesterContext: `ایشو در صف ${projectStatus} است و اقدام فعالی برای آن ثبت نشده`,
      activeMentions: [],
      actions: [],
      waitingSince: fallbackUpdatedAt,
    };
  }

  return {
    pendingKind: 'unassigned_implementation',
    pendingCategory: 'implementation',
    waitingOn: [],
    requestersWaiting: dedupePeople([issueAuthor]),
    requestedBy: [],
    waitingSummary: projectStatus
      ? `بدون مسئول پیاده‌سازی · ${projectStatus}`
      : 'ایشو باز است اما هنوز مسئول پیاده‌سازی ندارد',
    requesterContext: 'ایشو باز است و منتظر تعیین مسئول پیاده‌سازی است',
    activeMentions: [],
    actions: [
      {
        id: `unassigned-impl:${issueNumber ?? 'item'}`,
        pendingKind: 'unassigned_implementation',
        pendingCategory: 'implementation',
        actor: null,
        requestedBy: [],
        summary: projectStatus
          ? `بدون مسئول پیاده‌سازی · ${projectStatus}`
          : 'ایشو باز است اما هنوز مسئول پیاده‌سازی ندارد',
        sourceKind: 'issue',
        sourceNumber: issueNumber ?? null,
        sourceRepoName: repoName,
        sourceUrl: itemUrl,
        waitingSince: fallbackUpdatedAt,
      },
    ],
    waitingSince: fallbackUpdatedAt,
  };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function fetchFullPullRequestsByIds(
  token: string,
  ids: string[],
  tracker?: RateLimitTracker,
  signal?: AbortSignal,
  budget?: SyncDeadlineBudget,
  options?: {
    updatedAtById?: ReadonlyMap<string, string>;
    forceRefresh?: boolean;
  },
): Promise<Map<string, RawPrNode>> {
  const result = new Map<string, RawPrNode>();
  const uniqueIds = Array.from(new Set(ids)).filter(Boolean);
  if (uniqueIds.length === 0) return result;

  const now = Date.now();
  const forceRefresh = Boolean(options?.forceRefresh);
  const updatedAtById = options?.updatedAtById;
  const uncachedIds: string[] = [];

  for (const id of uniqueIds) {
    const version = updatedAtById?.get(id);
    if (!forceRefresh && version) {
      const cached = prVersionCache.get(`${id}:${version}`);
      if (cached && cached.expiresAt > now) {
        result.set(id, cached.node);
        continue;
      }
    }
    uncachedIds.push(id);
  }

  if (uncachedIds.length === 0) return result;

  // Lightweight PR batches (10 PRs) at concurrency 4 stay well below GitHub's
  // per-query GraphQL timeout cliff while maximizing throughput.
  const BATCH_SIZE = 10;
  const batches: string[][] = [];
  for (let i = 0; i < uncachedIds.length; i += BATCH_SIZE) {
    batches.push(uncachedIds.slice(i, i + BATCH_SIZE));
  }

  let firstError: unknown = null;
  let succeededBatches = 0;
  const batchResults = await runWithConcurrencyLimit(
    batches,
    4,
    async (batch) => {
      try {
        const data = await githubGraphQL<PullRequestsByIdsData>(
          token,
          FETCH_PRS_BY_IDS_QUERY,
          { ids: batch },
          tracker,
          signal,
          { timeoutMs: CORE_REQUEST_TIMEOUT_MS, maxRetries: 1, budget },
        );
        succeededBatches += 1;
        return data;
      } catch (err) {
        if (!firstError) firstError = err;
        // Never swallow auth or rate-limit errors
        if (
          err instanceof GitHubProjectError &&
          (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN' || err.code === 'RATE_LIMITED')
        ) {
          throw err;
        }
        return undefined;
      }
    },
    signal,
  );

  // If every single uncached batch failed and we have no partial PR data, surface the failure
  if (succeededBatches === 0 && result.size === 0 && firstError) {
    throw firstError;
  }

  const fetchedAtMs = Date.now();
  for (const data of batchResults) {
    if (!data) continue;
    for (const node of data.nodes || []) {
      if (node && node.id && node.__typename === 'PullRequest') {
        result.set(node.id, node);
        if (node.updatedAt) {
          const cacheKey = `${node.id}:${node.updatedAt}`;
          if (prVersionCache.size >= MAX_PR_VERSION_CACHE_ENTRIES) {
            const oldestKey = prVersionCache.keys().next().value;
            if (oldestKey) prVersionCache.delete(oldestKey);
          }
          prVersionCache.set(cacheKey, {
            node,
            fetchedAtMs,
            expiresAt: fetchedAtMs + PR_VERSION_CACHE_TTL_MS,
          });
        }
      }
    }
  }

  return result;
}

async function fetchOpenIssueDetailsByIds(
  token: string,
  issues: Array<{ id: string; updatedAt: string }>,
  tracker?: RateLimitTracker,
  signal?: AbortSignal,
  forceRefresh = false,
  budget?: SyncDeadlineBudget,
): Promise<{
  detailsById: Map<string, { comments: RawIssueNode['comments']; timelineItems: RawIssueNode['timelineItems'] }>;
  incomplete: boolean;
}> {
  const detailsById = new Map<
    string,
    { comments: RawIssueNode['comments']; timelineItems: RawIssueNode['timelineItems'] }
  >();
  if (issues.length === 0) return { detailsById, incomplete: false };

  const now = Date.now();
  const seen = new Set<string>();
  const toQuery: Array<{ id: string; updatedAt: string }> = [];

  for (const entry of issues) {
    if (!entry.id || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const cacheKey = `${entry.id}:${entry.updatedAt || ''}`;
    const cached = openIssueDetailsCache.get(cacheKey);
    const isVeryFresh = cached && now - cached.fetchedAtMs < 25_000;
    if (cached && cached.expiresAt > now && (!forceRefresh || isVeryFresh)) {
      detailsById.set(entry.id, {
        comments: cached.comments,
        timelineItems: cached.timelineItems,
      });
      continue;
    }
    toQuery.push(entry);
  }

  if (toQuery.length === 0) return { detailsById, incomplete: false };

  const scoped = budget
    ? budget.createScopedController(signal, OPEN_ISSUE_DETAILS_BUDGET_MS, 5_000)
    : null;

  if (scoped && scoped.effectiveBudgetMs < 1_500) {
    scoped.cleanup();
    return { detailsById, incomplete: true };
  }

  const updatedAtById = new Map<string, string>(toQuery.map((e) => [e.id, e.updatedAt]));
  const BATCH_SIZE = 15;
  const batches: string[][] = [];
  for (let i = 0; i < toQuery.length; i += BATCH_SIZE) {
    batches.push(toQuery.slice(i, i + BATCH_SIZE).map((e) => e.id));
  }

  let failedBatches = 0;
  let completedBatches = 0;
  const effectiveSignal = scoped ? scoped.controller.signal : signal;

  try {
    await runWithConcurrencyLimit(
      batches,
      3,
      async (batch) => {
        if (effectiveSignal?.aborted) {
          failedBatches += 1;
          return;
        }
        try {
          const data = await githubGraphQL<OpenIssueDetailsByIdsData>(
            token,
            FETCH_OPEN_ISSUE_DETAILS_QUERY,
            { ids: batch },
            tracker,
            effectiveSignal,
            {
              timeoutMs: Math.min(
                OPEN_ISSUE_DETAILS_BUDGET_MS,
                scoped ? scoped.effectiveBudgetMs : OPEN_ISSUE_DETAILS_BUDGET_MS,
              ),
              maxRetries: 1,
              budget,
            },
          );
          const fetchedAtMs = Date.now();
          for (const node of data.nodes || []) {
            if (!node || node.__typename !== 'Issue' || !node.id) continue;
            const detail = {
              comments: node.comments ?? { nodes: [] },
              timelineItems: node.timelineItems ?? { nodes: [] },
            };
            detailsById.set(node.id, detail);
            const updatedAt = updatedAtById.get(node.id) || '';
            const cacheKey = `${node.id}:${updatedAt}`;
            if (openIssueDetailsCache.size >= MAX_OPEN_ISSUE_DETAILS_CACHE_ENTRIES) {
              const oldestKey = openIssueDetailsCache.keys().next().value;
              if (oldestKey) openIssueDetailsCache.delete(oldestKey);
            }
            openIssueDetailsCache.set(cacheKey, {
              ...detail,
              fetchedAtMs,
              expiresAt: fetchedAtMs + OPEN_ISSUE_DETAILS_TTL_MS,
            });
          }
          completedBatches += 1;
        } catch (err) {
          if (
            err instanceof GitHubProjectError &&
            (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN' || err.code === 'RATE_LIMITED')
          ) {
            throw err;
          }
          failedBatches += 1;
        }
      },
      effectiveSignal,
    );
  } finally {
    scoped?.cleanup();
  }

  return {
    detailsById,
    incomplete: failedBatches > 0 || completedBatches < batches.length,
  };
}

async function resolveUnknownMentionedUsers(
  token: string,
  logins: string[],
  knownUsersByLogin: Map<string, PersonInfo>,
  tracker?: RateLimitTracker,
  signal?: AbortSignal,
  budget?: SyncDeadlineBudget,
): Promise<{ incomplete: boolean }> {
  const now = Date.now();
  const toQuery: string[] = [];

  for (const rawLogin of logins) {
    const login = rawLogin.toLowerCase();
    if (knownUsersByLogin.has(login)) continue;
    const cached = userResolutionCache.get(login);
    if (cached && cached.expiresAt > now) {
      if (cached.person) knownUsersByLogin.set(login, cached.person);
      continue;
    }
    if (!toQuery.includes(login)) {
      toQuery.push(login);
    }
    if (toQuery.length >= 25) break;
  }

  if (toQuery.length === 0) return { incomplete: false };

  if (tracker?.remaining !== null && tracker?.remaining !== undefined && tracker.remaining < 120) {
    return { incomplete: true };
  }

  const scoped = budget
    ? budget.createScopedController(signal, OPTIONAL_MENTIONS_BUDGET_MS, 4_500)
    : null;

  if (scoped && scoped.effectiveBudgetMs < 1_200) {
    scoped.cleanup();
    return { incomplete: true };
  }

  const varDefs = toQuery.map((_, idx) => `$u${idx}: String!`).join(', ');
  const fields = toQuery
    .map((_, idx) => `u${idx}: user(login: $u${idx}) { __typename login name avatarUrl }`)
    .join('\n  ');
  const query = `query ResolveMentionedUsers(${varDefs}) {\n  ${fields}\n}`;
  const variables: Record<string, string> = {};
  toQuery.forEach((login, idx) => {
    variables[`u${idx}`] = login;
  });

  try {
    const data = await githubGraphQL<Record<string, RawUser | null | undefined>>(
      token,
      query,
      variables,
      tracker,
      scoped ? scoped.controller.signal : signal,
      { timeoutMs: OPTIONAL_MENTIONS_BUDGET_MS, maxRetries: 0 },
    );
    const expiresAt = Date.now() + USER_RESOLUTION_TTL_MS;
    for (let idx = 0; idx < toQuery.length; idx += 1) {
      const login = toQuery[idx];
      const rawUser = data?.[`u${idx}`];
      const person = rawUser && !isBotRawUser(rawUser) ? sanitizePerson(rawUser) : null;
      if (userResolutionCache.size >= MAX_USER_CACHE_ENTRIES) {
        const oldestKey = userResolutionCache.keys().next().value;
        if (oldestKey) userResolutionCache.delete(oldestKey);
      }
      userResolutionCache.set(login, { person, expiresAt });
      if (person) {
        knownUsersByLogin.set(login, person);
      }
    }
    return { incomplete: false };
  } catch {
    // Optional enrichment: never fail core sync on timeout or transient error
    return { incomplete: true };
  } finally {
    scoped?.cleanup();
  }
}

interface RawBlockedByIssueNode {
  id: string;
  number: number;
  title: string;
  url?: string | null;
  state: 'OPEN' | 'CLOSED';
  repository?: {
    id: string;
    name: string;
    nameWithOwner?: string | null;
  } | null;
}

const FETCH_NATIVE_BLOCKED_BY_QUERY = `
query FetchIssueBlockedBy($ids: [ID!]!) {
  nodes(ids: $ids) {
    __typename
    ... on Issue {
      id
      blockedBy(first: 10) {
        nodes {
          id
          number
          title
          url
          state
          repository {
            id
            name
            nameWithOwner
          }
        }
      }
    }
  }
}
`;

async function fetchNativeBlockedBy(
  token: string,
  issueIds: string[],
  cacheKey: string,
  tracker?: RateLimitTracker,
  signal?: AbortSignal,
  forceRefresh = false,
  budget?: SyncDeadlineBudget,
): Promise<{ map: Map<string, RawBlockedByIssueNode[]>; incomplete: boolean }> {
  const result = new Map<string, RawBlockedByIssueNode[]>();
  const uniqueIds = Array.from(new Set(issueIds)).filter(Boolean);
  if (uniqueIds.length === 0) return { map: result, incomplete: false };

  const now = Date.now();
  const cached = blockedByCache.get(cacheKey);
  if (cached && cached.expiresAt > now && (!forceRefresh || cached.unsupported)) {
    return { map: cached.map, incomplete: false };
  }

  if (tracker?.remaining !== null && tracker?.remaining !== undefined && tracker.remaining < 150) {
    return { map: cached?.map ?? result, incomplete: true };
  }

  const scoped = budget
    ? budget.createScopedController(signal, OPTIONAL_BLOCKED_BY_BUDGET_MS, 6_000)
    : null;

  if (scoped && scoped.effectiveBudgetMs < 1_500) {
    scoped.cleanup();
    return { map: cached?.map ?? result, incomplete: true };
  }

  const BATCH_SIZE = 25;
  const batches: string[][] = [];
  for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
    batches.push(uniqueIds.slice(i, i + BATCH_SIZE));
  }

  let schemaUnsupported = false;
  let failedBatches = 0;
  let completedBatches = 0;
  const effectiveSignal = scoped ? scoped.controller.signal : signal;

  try {
    await runWithConcurrencyLimit(
      batches,
      2,
      async (batch) => {
        if (schemaUnsupported || effectiveSignal?.aborted) {
          failedBatches += 1;
          return;
        }
        try {
          const data = await githubGraphQL<{
            nodes?: Array<{
              __typename?: string;
              id?: string;
              blockedBy?: { nodes?: Array<RawBlockedByIssueNode | null> | null } | null;
            } | null> | null;
          }>(
            token,
            FETCH_NATIVE_BLOCKED_BY_QUERY,
            { ids: batch },
            tracker,
            effectiveSignal,
            { timeoutMs: OPTIONAL_BLOCKED_BY_BUDGET_MS, maxRetries: 0 },
          );

          for (const node of data.nodes || []) {
            if (!node || node.__typename !== 'Issue' || !node.id) continue;
            const blockers = (node.blockedBy?.nodes || []).filter(
              (b): b is RawBlockedByIssueNode => Boolean(b?.id && typeof b.number === 'number'),
            );
            if (blockers.length > 0) {
              result.set(node.id, blockers);
            }
          }
          completedBatches += 1;
        } catch (err) {
          if (err instanceof GitHubProjectError && /blockedBy|Field .* doesn't exist/i.test(err.message)) {
            schemaUnsupported = true;
          } else {
            failedBatches += 1;
          }
        }
      },
      effectiveSignal,
    );
  } finally {
    scoped?.cleanup();
  }

  const incomplete = !schemaUnsupported && (failedBatches > 0 || completedBatches < batches.length);

  if (schemaUnsupported || !incomplete) {
    if (blockedByCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = blockedByCache.keys().next().value;
      if (oldestKey) blockedByCache.delete(oldestKey);
    }
    blockedByCache.set(cacheKey, {
      map: result,
      expiresAt:
        Date.now() + (schemaUnsupported ? BLOCKED_BY_UNSUPPORTED_TTL_MS : BLOCKED_BY_CACHE_TTL_MS),
      unsupported: schemaUnsupported,
    });
  } else if (completedBatches === 0 && cached) {
    return { map: cached.map, incomplete: true };
  }

  return { map: result, incomplete };
}

async function resolveExternalRefs(
  token: string,
  targets: ExternalRefLookupTarget[],
  tracker?: RateLimitTracker,
  signal?: AbortSignal,
  forceRefresh = false,
  budget?: SyncDeadlineBudget,
): Promise<{ resolvedMap: Map<string, ResolvedExternalRefRecord>; status: SyncEnrichmentStatus }> {
  const now = Date.now();
  const plan = planExternalRefEnrichment(targets, externalRefCache, {
    now,
    forceRefresh,
    maxUncachedLookups: 48,
    forceRefreshFreshnessMs: 60_000,
    remainingBudgetMs: budget ? budget.remainingMs(now) : undefined,
    minBudgetToQueryMs: 4_500,
    rateLimitRemaining: tracker?.remaining ?? null,
    minRateLimitRemaining: 150,
  });

  const resolvedMap = new Map<string, ResolvedExternalRefRecord>(plan.cachedResolved);

  if (plan.toQuery.length === 0) {
    return {
      resolvedMap,
      status: buildSyncEnrichmentStatus({
        totalUniqueTargets: plan.totalUniqueTargets,
        resolvedCount: resolvedMap.size,
        deferredCount: plan.deferredCount,
        failedOrTimedOutQueries: 0,
        skippedForBudgetOrRateLimit: plan.skippedForBudgetOrRateLimit,
      }),
    };
  }

  const scoped = budget
    ? budget.createScopedController(signal, OPTIONAL_EXTERNAL_REFS_BUDGET_MS, 2_500)
    : null;

  if (scoped && scoped.effectiveBudgetMs < 1_500) {
    scoped.cleanup();
    return {
      resolvedMap,
      status: buildSyncEnrichmentStatus({
        totalUniqueTargets: plan.totalUniqueTargets,
        resolvedCount: resolvedMap.size,
        deferredCount: plan.deferredCount + plan.toQuery.length,
        failedOrTimedOutQueries: 0,
        skippedForBudgetOrRateLimit: true,
      }),
    };
  }

  // Smaller batches (12 vs 25) with bounded concurrency (2) avoid heavy multi-repo
  // GraphQL stalls while strictly respecting the dedicated optional enrichment deadline.
  const BATCH_SIZE = 12;
  const batches: Array<typeof plan.toQuery> = [];
  for (let start = 0; start < plan.toQuery.length; start += BATCH_SIZE) {
    batches.push(plan.toQuery.slice(start, start + BATCH_SIZE));
  }

  let failedOrTimedOutQueries = 0;
  let processedQueries = 0;
  const effectiveSignal = scoped ? scoped.controller.signal : signal;

  try {
    await runWithConcurrencyLimit(
      batches,
      2,
      async (batch) => {
        if (effectiveSignal?.aborted) {
          failedOrTimedOutQueries += batch.length;
          return;
        }

        const varDefs = batch
          .map((_, idx) => `$o${idx}: String!, $r${idx}: String!, $n${idx}: Int!`)
          .join(', ');
        const fields = batch
          .map(
            (_, idx) => `q${idx}: repository(owner: $o${idx}, name: $r${idx}) {
    name
    nameWithOwner
    issueOrPullRequest(number: $n${idx}) {
      __typename
      ... on Issue { id number title url state }
      ... on PullRequest { id number title url state }
    }
  }`,
          )
          .join('\n  ');
        const query = `query ResolveExternalPrereqRefs(${varDefs}) {\n  ${fields}\n}`;
        const variables: Record<string, string | number> = {};
        batch.forEach((entry, idx) => {
          variables[`o${idx}`] = entry.owner;
          variables[`r${idx}`] = entry.repoName;
          variables[`n${idx}`] = entry.number;
        });

        try {
          const data = await githubGraphQL<
            Record<
              string,
              | {
                  name?: string;
                  nameWithOwner?: string;
                  issueOrPullRequest?: {
                    __typename?: string;
                    id?: string;
                    number?: number;
                    title?: string;
                    url?: string | null;
                    state?: 'OPEN' | 'CLOSED' | 'MERGED';
                  } | null;
                }
              | null
              | undefined
            >
          >(token, query, variables, tracker, effectiveSignal, {
            timeoutMs: Math.min(4_000, scoped ? scoped.effectiveBudgetMs : OPTIONAL_EXTERNAL_REFS_BUDGET_MS),
            maxRetries: 0,
          });

          const fetchedAtMs = Date.now();
          for (let idx = 0; idx < batch.length; idx += 1) {
            const entry = batch[idx];
            const repoRes = data?.[`q${idx}`];
            const node = repoRes?.issueOrPullRequest;
            let resolved: ResolvedExternalRefRecord | null = null;
            if (
              node &&
              node.id &&
              typeof node.number === 'number' &&
              node.title &&
              (node.__typename === 'Issue' || node.__typename === 'PullRequest')
            ) {
              const nameWithOwner = repoRes?.nameWithOwner || `${entry.owner}/${entry.repoName}`;
              const sanitizedUrl = sanitizeHttpsUrl(node.url);
              resolved = {
                id: node.id,
                kind: node.__typename === 'PullRequest' ? 'pull_request' : 'issue',
                number: node.number,
                title: node.title,
                url: sanitizedUrl,
                state: node.state || 'OPEN',
                owner: extractOwnerFromNameWithOwner(nameWithOwner, sanitizedUrl) || entry.owner,
                repoName: repoRes?.name || entry.repoName,
                nameWithOwner,
              };
            }
            const ttlMs = computeExternalRefTtlMs(resolved, {
              openTtlMs: EXTERNAL_REF_OPEN_TTL_MS,
              terminalTtlMs: EXTERNAL_REF_TERMINAL_TTL_MS,
              negativeTtlMs: EXTERNAL_REF_NEGATIVE_TTL_MS,
            });
            if (externalRefCache.size >= MAX_EXTERNAL_REF_CACHE_ENTRIES) {
              const oldestKey = externalRefCache.keys().next().value;
              if (oldestKey) externalRefCache.delete(oldestKey);
            }
            externalRefCache.set(entry.key, {
              ref: resolved,
              fetchedAtMs,
              expiresAt: fetchedAtMs + ttlMs,
            });
            if (resolved) resolvedMap.set(entry.key, resolved);
          }
          processedQueries += batch.length;
        } catch {
          // Optional enrichment: preserve any other batches and keep failed refs as 'unknown'
          failedOrTimedOutQueries += batch.length;
        }
      },
      effectiveSignal,
    );
  } finally {
    scoped?.cleanup();
  }

  const unscheduledQueries = Math.max(0, plan.toQuery.length - processedQueries - failedOrTimedOutQueries);
  return {
    resolvedMap,
    status: buildSyncEnrichmentStatus({
      totalUniqueTargets: plan.totalUniqueTargets,
      resolvedCount: resolvedMap.size,
      deferredCount: plan.deferredCount + unscheduledQueries,
      failedOrTimedOutQueries,
      skippedForBudgetOrRateLimit: false,
    }),
  };
}

const DEFAULT_BASE_BRANCHES = new Set([
  'main',
  'master',
  'develop',
  'dev',
  'staging',
  'stage',
  'production',
  'prod',
  'release',
  'trunk',
]);

function parseOwnerAndFullName(raw?: RawRepoBase | null): {
  owner: string | null;
  nameWithOwner: string | null;
} {
  if (!raw) return { owner: null, nameWithOwner: null };
  if (raw.nameWithOwner && raw.nameWithOwner.includes('/')) {
    const [owner] = raw.nameWithOwner.split('/');
    return { owner: owner || null, nameWithOwner: raw.nameWithOwner };
  }
  if (raw.url) {
    const m = /github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)/i.exec(raw.url);
    if (m) {
      return { owner: m[1], nameWithOwner: `${m[1]}/${m[2]}` };
    }
  }
  return { owner: null, nameWithOwner: null };
}

function collectPrTextPrerequisites(
  prNode: RawPrNode,
  openPrByRepoAndHeadRef: Map<string, RawPrNode>,
): ExtractedRawPrerequisite[] {
  const collected: ExtractedRawPrerequisite[] = [];
  const prRepoId = prNode.repository?.id || null;
  const { owner: prRepoOwner } = parseOwnerAndFullName(prNode.repository);
  const prRepoName = prNode.repository?.name || null;

  // 1. Stacked PR detection (PR targets another open PR's branch)
  if (prNode.state === 'OPEN' && prNode.repository?.id && prNode.baseRefName) {
    const baseBranch = prNode.baseRefName.trim().toLowerCase();
    if (baseBranch && !DEFAULT_BASE_BRANCHES.has(baseBranch)) {
      const basePr = openPrByRepoAndHeadRef.get(`${prNode.repository.id}:${baseBranch}`);
      if (basePr && basePr.id !== prNode.id) {
        const { owner } = parseOwnerAndFullName(basePr.repository);
        collected.push({
          ref: {
            kind: 'pull_request',
            number: basePr.number,
            owner: owner || prRepoOwner,
            repoName: basePr.repository?.name || prNode.repository.name,
            rawUrl: sanitizeHttpsUrl(basePr.url),
          },
          textLabel: basePr.title,
          statusHint: 'open',
          source: 'pr_stack',
          fromCodeReview: false,
          notedBy: sanitizePerson(prNode.author),
          notedAt: prNode.createdAt,
          sourcePrNumber: prNode.number,
          contextRepoId: prRepoId,
          contextRepoOwner: prRepoOwner,
          contextRepoName: prRepoName,
        });
      }
    }
  }

  // 2. PR description (body)
  if (prNode.body) {
    collected.push(
      ...extractPrerequisitesFromText({
        text: prNode.body,
        source: 'pr_body',
        fromCodeReview: false,
        notedBy: sanitizePerson(prNode.author),
        notedAt: prNode.createdAt,
        sourcePrNumber: prNode.number,
        contextRepoId: prRepoId,
        contextRepoOwner: prRepoOwner,
        contextRepoName: prRepoName,
      }),
    );
  }

  // 3. Code review formal reviews
  for (const r of prNode.reviews?.nodes || []) {
    if (!r || r.state === 'PENDING' || isBotRawUser(r.author) || !r.body) continue;
    collected.push(
      ...extractPrerequisitesFromText({
        text: r.body,
        source: 'code_review',
        fromCodeReview: true,
        notedBy: sanitizePerson(r.author),
        notedAt: r.submittedAt || r.createdAt,
        sourcePrNumber: prNode.number,
        contextRepoId: prRepoId,
        contextRepoOwner: prRepoOwner,
        contextRepoName: prRepoName,
      }),
    );
  }

  // 4. Code review inline review threads (respects isResolved!)
  for (const thread of prNode.reviewThreads?.nodes || []) {
    if (!thread) continue;
    const isResolvedThread = Boolean(thread.isResolved);
    for (const tc of thread.comments?.nodes || []) {
      if (!tc || isBotRawUser(tc.author) || !tc.body) continue;
      collected.push(
        ...extractPrerequisitesFromText({
          text: tc.body,
          source: 'code_review',
          fromCodeReview: true,
          notedBy: sanitizePerson(tc.author),
          notedAt: tc.createdAt,
          sourcePrNumber: prNode.number,
          isResolvedThread,
          contextRepoId: prRepoId,
          contextRepoOwner: prRepoOwner,
          contextRepoName: prRepoName,
        }),
      );
    }
  }

  // 5. PR conversation comments (often where post-review blockers/dependencies are discussed)
  for (const c of prNode.comments?.nodes || []) {
    if (!c || isBotRawUser(c.author) || !c.body) continue;
    collected.push(
      ...extractPrerequisitesFromText({
        text: c.body,
        source: 'code_review',
        fromCodeReview: true,
        notedBy: sanitizePerson(c.author),
        notedAt: c.createdAt,
        sourcePrNumber: prNode.number,
        contextRepoId: prRepoId,
        contextRepoOwner: prRepoOwner,
        contextRepoName: prRepoName,
      }),
    );
  }

  return collected;
}

interface FingerprintPageData {
  node?: {
    id?: string;
    repositories?: {
      nodes?: Array<{
        id?: string;
        pullRequests?: {
          nodes?: Array<{ id?: string; updatedAt?: string } | null> | null;
        } | null;
      } | null> | null;
    } | null;
    items?: {
      pageInfo?: { hasNextPage: boolean; endCursor: string | null } | null;
      nodes?: Array<{
        id?: string;
        updatedAt?: string;
        content?: {
          __typename?: string;
          id?: string;
          state?: string;
          updatedAt?: string;
        } | null;
      } | null> | null;
    } | null;
  } | null;
}

function buildFingerprintString(
  itemEntries: string[],
  prEntries: string[],
): Promise<string> {
  itemEntries.sort();
  prEntries.sort();
  return sha256Hex(`${itemEntries.join('|')}||${prEntries.join('|')}`);
}

async function fetchLightweightProjectFingerprint(
  token: string,
  cacheKey: string,
  ownerLoginOverride?: string,
  signal?: AbortSignal,
  budget?: SyncDeadlineBudget,
): Promise<{ fingerprint: string; tracker: RateLimitTracker } | null> {
  const tracker: RateLimitTracker = { limit: null, remaining: null, used: null, resetAt: null };
  const targetProject = await findTargetProject(
    token,
    cacheKey,
    ownerLoginOverride,
    tracker,
    signal,
    budget,
  );

  const itemEntries: string[] = [];
  const prEntries: string[] = [];
  let cursor: string | null = null;
  let pages = 0;

  while (pages < 8) {
    const page: FingerprintPageData = await githubGraphQL<FingerprintPageData>(
      token,
      PROJECT_FINGERPRINT_QUERY,
      { projectId: targetProject.id, cursor, includeRepos: pages === 0 },
      tracker,
      signal,
      { timeoutMs: 10_000, maxRetries: 1, budget },
    );
    const projectNode = page.node;
    if (!projectNode) return null;

    if (pages === 0) {
      for (const repo of projectNode.repositories?.nodes || []) {
        if (!repo?.id) continue;
        for (const pr of repo.pullRequests?.nodes || []) {
          if (pr?.id) prEntries.push(`${pr.id}:${pr.updatedAt || ''}`);
        }
      }
    }

    for (const item of projectNode.items?.nodes || []) {
      if (!item?.id || !item.content) continue;
      itemEntries.push(
        `${item.id}:${item.updatedAt || ''}:${item.content.id || ''}:${item.content.state || ''}:${item.content.updatedAt || ''}`,
      );
    }

    pages += 1;
    const pageInfo = projectNode.items?.pageInfo;
    if (!pageInfo?.hasNextPage || !pageInfo.endCursor) break;
    cursor = pageInfo.endCursor;
  }

  const fingerprint = await buildFingerprintString(itemEntries, prEntries);
  return { fingerprint, tracker };
}

async function fetchGitHubProjectStatusUncached(
  token: string,
  authMode: 'token' | 'oauth',
  cacheKey: string,
  ownerLoginOverride?: string,
  signal?: AbortSignal,
  forceRefresh = false,
  budget: SyncDeadlineBudget = new SyncDeadlineBudget(OVERALL_SYNC_TIMEOUT_MS),
): Promise<{ result: ProjectStatusResponse; tracker: RateLimitTracker; fingerprint: string }> {
  const tracker: RateLimitTracker = { limit: null, remaining: null, used: null, resetAt: null };
  const targetProject = await findTargetProject(
    token,
    cacheKey,
    ownerLoginOverride,
    tracker,
    signal,
    budget,
  );

  const repoMap = new Map<string, ProjectRepo>();
  const repoMetaById = new Map<string, RepoMeta>();
  const repoMetaByName = new Map<string, RepoMeta>();
  const repoMetaByFullName = new Map<string, RepoMeta>();
  const ambiguousRepoNames = new Set<string>();

  const registerRepo = (raw?: RawRepoBase | null): ProjectRepo => {
    if (!raw || !raw.id) {
      const fallbackId = 'repo:draft';
      const existing = repoMap.get(fallbackId);
      if (existing) return existing;
      const draftRepo: ProjectRepo = {
        id: fallbackId,
        name: 'پیش‌نویس پروژه',
        url: null,
        description: null,
        primaryLanguage: null,
        pendingCount: 0,
        implementationCount: 0,
        reviewCount: 0,
        unassignedCount: 0,
        backlogCount: 0,
        completedCount: 0,
      };
      repoMap.set(fallbackId, draftRepo);
      return draftRepo;
    }

    const { owner, nameWithOwner } = parseOwnerAndFullName(raw);
    const meta: RepoMeta = {
      id: raw.id,
      name: raw.name,
      nameWithOwner,
      owner,
    };
    const lowerName = raw.name.toLowerCase();
    const existingByName = repoMetaByName.get(lowerName);
    if (
      existingByName &&
      existingByName.id !== meta.id &&
      existingByName.owner &&
      meta.owner &&
      existingByName.owner.toLowerCase() !== meta.owner.toLowerCase()
    ) {
      ambiguousRepoNames.add(lowerName);
    }

    const existingMeta = repoMetaById.get(raw.id);
    if (!existingMeta || (!existingMeta.nameWithOwner && meta.nameWithOwner)) {
      repoMetaById.set(raw.id, meta);
      repoMetaByName.set(lowerName, meta);
      if (meta.nameWithOwner) {
        repoMetaByFullName.set(meta.nameWithOwner.toLowerCase(), meta);
      }
    }

    const existing = repoMap.get(raw.id);
    if (existing) return existing;
    const repo: ProjectRepo = {
      id: raw.id,
      name: raw.name,
      url: sanitizeHttpsUrl(raw.url),
      description: raw.description || null,
      primaryLanguage: raw.primaryLanguage
        ? {
            name: raw.primaryLanguage.name,
            color: raw.primaryLanguage.color || null,
          }
        : null,
      pendingCount: 0,
      implementationCount: 0,
      reviewCount: 0,
      unassignedCount: 0,
      backlogCount: 0,
      completedCount: 0,
    };
    repoMap.set(raw.id, repo);
    return repo;
  };

  const rawItems: RawProjectItemNode[] = [];
  const repoOpenPrIds: string[] = [];
  const fpItemEntries: string[] = [];
  const fpPrEntries: string[] = [];
  let cursor: string | null = null;
  let pagesFetched = 0;

  // Fetch project repositories + open PR stubs in parallel with item pagination so page 0 stays light
  const fetchAllItemPages = async () => {
    while (pagesFetched < 15) {
      const page: ProjectDetailsPage = await githubGraphQL<ProjectDetailsPage>(
        token,
        PROJECT_DETAILS_QUERY,
        { projectId: targetProject.id, cursor },
        tracker,
        signal,
        { timeoutMs: CORE_REQUEST_TIMEOUT_MS, maxRetries: 1, budget },
      );

      const projectNode = page.node;
      if (!projectNode) break;

      for (const itemNode of projectNode.items?.nodes || []) {
        if (itemNode && itemNode.content) {
          rawItems.push(itemNode);
        }
      }

      pagesFetched += 1;
      const pageInfo = projectNode.items?.pageInfo;
      if (!pageInfo?.hasNextPage || !pageInfo.endCursor) break;
      cursor = pageInfo.endCursor;
    }
  };

  const syncPhaseStartMs = Date.now();
  const [reposPage] = await Promise.all([
    githubGraphQL<ProjectDetailsPage>(
      token,
      PROJECT_REPOS_QUERY,
      { projectId: targetProject.id },
      tracker,
      signal,
      { timeoutMs: CORE_REQUEST_TIMEOUT_MS, maxRetries: 1, budget },
    ),
    fetchAllItemPages(),
  ]);
  const pagesDoneMs = Date.now();

  const prUpdatedAtById = new Map<string, string>();
  for (const repoNode of reposPage.node?.repositories?.nodes || []) {
    if (!repoNode) continue;
    registerRepo(repoNode);
    for (const prRef of repoNode.pullRequests?.nodes || []) {
      if (prRef?.id) {
        repoOpenPrIds.push(prRef.id);
        if (prRef.updatedAt) prUpdatedAtById.set(prRef.id, prRef.updatedAt);
      }
    }
  }

  // Register repositories from project items too so all nameWithOwner mappings exist early
  for (const item of rawItems) {
    const content = item.content;
    if (!content) continue;
    if (content.__typename === 'Issue' || content.__typename === 'PullRequest') {
      registerRepo(content.repository);
    }
  }

  // Collect open PR IDs and open Issues that need full details (comments/timelines/blockedBy)
  // Closed/done issues keep their core fields + body without expensive comments/timeline scans.
  const initialPrIdsToEnrich = new Set<string>(repoOpenPrIds);
  const openIssueContentIdsForBlockedBy: string[] = [];
  const openIssuesNeedingDetails: Array<{ id: string; updatedAt: string }> = [];
  const openIssueNodeById = new Map<string, RawIssueNode>();
  for (const item of rawItems) {
    const content = item.content;
    if (!content) continue;
    if (content.__typename === 'PullRequest') {
      if (content.state === 'OPEN') {
        initialPrIdsToEnrich.add(content.id);
        if (content.updatedAt) prUpdatedAtById.set(content.id, content.updatedAt);
      }
    } else if (content.__typename === 'Issue') {
      const { status } = extractProjectFields(item);
      if (content.state === 'CLOSED' || isDoneStatus(status)) continue;
      openIssueContentIdsForBlockedBy.push(content.id);
      openIssuesNeedingDetails.push({ id: content.id, updatedAt: content.updatedAt });
      openIssueNodeById.set(content.id, content);
    }
  }

  // Fetch open-issue comments/timelines, open PRs, and native blockedBy ALL IN PARALLEL
  const [openIssueDetailsResult, fullPrById, blockedByResult] = await Promise.all([
    fetchOpenIssueDetailsByIds(
      token,
      openIssuesNeedingDetails,
      tracker,
      signal,
      forceRefresh,
      budget,
    ),
    fetchFullPullRequestsByIds(token, Array.from(initialPrIdsToEnrich), tracker, signal, budget, {
      updatedAtById: prUpdatedAtById,
      forceRefresh,
    }),
    fetchNativeBlockedBy(
      token,
      openIssueContentIdsForBlockedBy,
      cacheKey,
      tracker,
      signal,
      forceRefresh,
      budget,
    ),
  ]);
  const nativeBlockedByMap = blockedByResult.map;

  // Merge fetched comments/timelineItems onto open issues & collect any extra cross-repo open PRs
  const extraPrIdsToEnrich = new Set<string>();
  for (const [issueId, issueNode] of openIssueNodeById.entries()) {
    const detail = openIssueDetailsResult.detailsById.get(issueId);
    if (detail) {
      if (!issueNode.comments?.nodes?.length && detail.comments) {
        issueNode.comments = detail.comments;
      }
      if (!issueNode.timelineItems?.nodes?.length && detail.timelineItems) {
        issueNode.timelineItems = detail.timelineItems;
      }
    }
    for (const ev of issueNode.timelineItems?.nodes || []) {
      if (!ev) continue;
      if (
        ev.__typename === 'ConnectedEvent' &&
        ev.subject?.__typename === 'PullRequest' &&
        ev.subject.state === 'OPEN' &&
        !fullPrById.has(ev.subject.id)
      ) {
        extraPrIdsToEnrich.add(ev.subject.id);
        if (ev.subject.updatedAt) prUpdatedAtById.set(ev.subject.id, ev.subject.updatedAt);
      } else if (
        ev.__typename === 'CrossReferencedEvent' &&
        ev.source?.__typename === 'PullRequest' &&
        ev.source.state === 'OPEN' &&
        !fullPrById.has(ev.source.id)
      ) {
        extraPrIdsToEnrich.add(ev.source.id);
        if (ev.source.updatedAt) prUpdatedAtById.set(ev.source.id, ev.source.updatedAt);
      }
    }
  }

  if (extraPrIdsToEnrich.size > 0 && budget.hasAtLeast(3_500)) {
    try {
      const extraPrs = await fetchFullPullRequestsByIds(
        token,
        Array.from(extraPrIdsToEnrich),
        tracker,
        signal,
        budget,
        { updatedAtById: prUpdatedAtById, forceRefresh },
      );
      for (const [id, pr] of extraPrs.entries()) {
        fullPrById.set(id, pr);
      }
    } catch {
      // Extra cross-repo timeline PRs are non-fatal; stubs from timelineItems remain available
    }
  }
  const parallelEnrichDoneMs = Date.now();

  const allRepoOpenPrs: RawPrNode[] = [];
  for (const prId of repoOpenPrIds) {
    const fullPr = fullPrById.get(prId);
    if (fullPr) {
      allRepoOpenPrs.push(fullPr);
      fpPrEntries.push(`${fullPr.id}:${fullPr.updatedAt || ''}`);
    }
  }
  for (const item of rawItems) {
    const c = item.content;
    if (!c) continue;
    const cState = c.__typename === 'DraftIssue' ? '' : c.state;
    fpItemEntries.push(`${item.id}:${item.updatedAt || ''}:${c.id || ''}:${cState}:${c.updatedAt || ''}`);
  }

  for (const prNode of fullPrById.values()) {
    registerRepo(prNode.repository);
  }

  // Build directory of known project users (by lowercase login) and collect all mentioned logins
  const knownUsersByLogin = new Map<string, PersonInfo>();
  const registerRawUser = (raw: RawUser | null | undefined) => {
    if (!raw?.login || isBotRawUser(raw)) return;
    const person = sanitizePerson(raw);
    if (!person) return;
    const key = raw.login.trim().toLowerCase();
    const existing = knownUsersByLogin.get(key);
    if (!existing || (!existing.avatarUrl && person.avatarUrl)) {
      knownUsersByLogin.set(key, person);
    }
  };

  const mentionedLoginsToResolve = new Set<string>();
  const collectMentionsFromText = (body: string | null | undefined) => {
    for (const login of extractMentionedLogins(body)) {
      mentionedLoginsToResolve.add(login);
    }
  };

  for (const item of rawItems) {
    const content = item.content;
    if (!content) continue;
    if (content.__typename === 'Issue') {
      registerRawUser(content.author);
      for (const a of content.assignees?.nodes || []) registerRawUser(a);
      const { status } = extractProjectFields(item);
      const isClosedOrDone = content.state === 'CLOSED' || isDoneStatus(status);
      for (const c of content.comments?.nodes || []) {
        if (!c) continue;
        registerRawUser(c.author);
        if (!isClosedOrDone && !isBotRawUser(c.author)) {
          collectMentionsFromText(c.body);
        }
      }
    } else if (content.__typename === 'PullRequest') {
      registerRawUser(content.author);
    } else if (content.__typename === 'DraftIssue') {
      for (const a of content.assignees?.nodes || []) registerRawUser(a);
    }
  }

  for (const prNode of fullPrById.values()) {
    registerRawUser(prNode.author);
    for (const a of prNode.assignees?.nodes || []) registerRawUser(a);
    for (const rr of prNode.reviewRequests?.nodes || []) registerRawUser(rr?.requestedReviewer);
    for (const r of prNode.latestOpinionatedReviews?.nodes || []) registerRawUser(r?.author);
    for (const r of prNode.reviews?.nodes || []) {
      if (!r) continue;
      registerRawUser(r.author);
      if (prNode.state === 'OPEN' && r.state !== 'PENDING' && !isBotRawUser(r.author)) {
        collectMentionsFromText(r.body);
      }
    }
    for (const c of prNode.comments?.nodes || []) {
      if (!c) continue;
      registerRawUser(c.author);
      if (prNode.state === 'OPEN' && !isBotRawUser(c.author)) {
        collectMentionsFromText(c.body);
      }
    }
    for (const thread of prNode.reviewThreads?.nodes || []) {
      if (!thread) continue;
      for (const tc of thread.comments?.nodes || []) {
        if (!tc) continue;
        registerRawUser(tc.author);
        if (prNode.state === 'OPEN' && !thread.isResolved && !isBotRawUser(tc.author)) {
          collectMentionsFromText(tc.body);
        }
      }
    }
  }

  let mentionsIncomplete = false;
  if (mentionedLoginsToResolve.size > 0) {
    const mentionRes = await resolveUnknownMentionedUsers(
      token,
      Array.from(mentionedLoginsToResolve),
      knownUsersByLogin,
      tracker,
      signal,
      budget,
    );
    mentionsIncomplete = mentionRes.incomplete;
  }

  const resolveMentionedLogin = (login: string): PersonInfo | null => {
    const key = login.toLowerCase();
    return knownUsersByLogin.get(key) || null;
  };

  // Index all project issues & PRs for cross-referencing (PR description linking + prerequisite resolution)
  const openIssueIdsInProject = new Set<string>();
  const allIssueIdsInProject = new Set<string>();
  const issueIdByRepoKeyAndNum = new Map<string, string>();
  const prIdByRepoKeyAndNum = new Map<string, string>();
  const openPrByRepoAndHeadRef = new Map<string, RawPrNode>();

  const indexRepoKey = (
    map: Map<string, string>,
    repoRaw: RawRepoBase | null | undefined,
    num: number,
    targetId: string,
  ) => {
    if (!repoRaw?.id) return;
    map.set(`${repoRaw.id}#${num}`, targetId);
    if (repoRaw.name) {
      map.set(`name:${repoRaw.name.toLowerCase()}#${num}`, targetId);
    }
    const { nameWithOwner } = parseOwnerAndFullName(repoRaw);
    if (nameWithOwner) {
      map.set(`full:${nameWithOwner.toLowerCase()}#${num}`, targetId);
    }
  };

  const repoLookupCtx = {
    repoMetaById,
    repoMetaByName,
    repoMetaByFullName,
    ambiguousRepoNames,
  };

  const resolveRepoForRef = (
    ref: ParsedGitHubRef,
    defaultRepoId: string,
    fallbackContextRepo?: { owner?: string | null; name?: string | null } | null,
  ): RepoMeta | null => resolveRepoMetaForRef(ref, defaultRepoId, repoLookupCtx, fallbackContextRepo);

  const resolveProjectIssueId = (ref: ParsedGitHubRef, defaultRepoId: string): string | null => {
    if (ref.kind === 'pull_request') return null;
    const repoMeta = resolveRepoForRef(ref, defaultRepoId);
    if (!repoMeta) return null;
    if (repoMeta.id) {
      const direct = issueIdByRepoKeyAndNum.get(`${repoMeta.id}#${ref.number}`);
      if (direct) return direct;
    }
    if (repoMeta.nameWithOwner) {
      const byFull = issueIdByRepoKeyAndNum.get(
        `full:${repoMeta.nameWithOwner.toLowerCase()}#${ref.number}`,
      );
      if (byFull) return byFull;
    }
    // Never fall back to short repo name when an explicit owner did not match or repo name is ambiguous
    if (ref.owner) return null;
    if (ambiguousRepoNames.has(repoMeta.name.toLowerCase())) return null;
    return issueIdByRepoKeyAndNum.get(`name:${repoMeta.name.toLowerCase()}#${ref.number}`) || null;
  };

  const resolveKnownPrId = (
    ref: ParsedGitHubRef,
    defaultRepoId: string,
    fallbackContextRepo?: { owner?: string | null; name?: string | null } | null,
  ): string | null =>
    findPrIdForRef(
      ref,
      defaultRepoId,
      { ...repoLookupCtx, prIdByRepoKeyAndNum },
      fallbackContextRepo,
    );

  const issueContentById = new Map<string, RawIssueNode>();
  const nativeClosingOpenIssueIdsByPrId = new Map<string, Set<string>>();

  for (const item of rawItems) {
    if (item.content?.__typename === 'Issue') {
      const issue = item.content;
      allIssueIdsInProject.add(issue.id);
      issueContentById.set(issue.id, issue);
      indexRepoKey(
        issueIdByRepoKeyAndNum,
        issue.repository,
        issue.number,
        issue.id,
      );
      const { status } = extractProjectFields(item);
      const isOpenInProject = issue.state === 'OPEN' && !isDoneStatus(status);
      if (isOpenInProject) {
        openIssueIdsInProject.add(issue.id);

        // Pre-scan timeline ConnectedEvent / CrossReferencedEvent(willCloseTarget) for open project issues
        const disconnected = new Set<string>();
        for (const ev of issue.timelineItems?.nodes || []) {
          if (!ev) continue;
          if (ev.__typename === 'DisconnectedEvent' && ev.subject?.id) {
            disconnected.add(ev.subject.id);
          } else if (ev.__typename === 'ConnectedEvent' && ev.subject?.__typename === 'PullRequest') {
            disconnected.delete(ev.subject.id);
            const set = nativeClosingOpenIssueIdsByPrId.get(ev.subject.id) || new Set<string>();
            set.add(issue.id);
            nativeClosingOpenIssueIdsByPrId.set(ev.subject.id, set);
          } else if (
            ev.__typename === 'CrossReferencedEvent' &&
            ev.source?.__typename === 'PullRequest' &&
            ev.willCloseTarget === true
          ) {
            const set = nativeClosingOpenIssueIdsByPrId.get(ev.source.id) || new Set<string>();
            set.add(issue.id);
            nativeClosingOpenIssueIdsByPrId.set(ev.source.id, set);
          }
        }
        for (const prId of disconnected) {
          nativeClosingOpenIssueIdsByPrId.get(prId)?.delete(issue.id);
        }
      }
    }
  }

  for (const prNode of fullPrById.values()) {
    indexRepoKey(prIdByRepoKeyAndNum, prNode.repository, prNode.number, prNode.id);
    if (prNode.state === 'OPEN' && prNode.repository?.id && prNode.headRefName) {
      openPrByRepoAndHeadRef.set(
        `${prNode.repository.id}:${prNode.headRefName.trim().toLowerCase()}`,
        prNode,
      );
    }
    for (const ref of prNode.closingIssuesReferences?.nodes || []) {
      if (ref?.id && openIssueIdsInProject.has(ref.id)) {
        const set = nativeClosingOpenIssueIdsByPrId.get(prNode.id) || new Set<string>();
        set.add(ref.id);
        nativeClosingOpenIssueIdsByPrId.set(prNode.id, set);
      }
    }
  }

  // Link PRs to Issues cleanly:
  // If a PR natively closes (or belongs to) a primary open issue in its own repo (e.g., matrica-control#62 -> matrica-control#61)
  // and ALSO references another open issue (e.g., matrica-agent#29), keep the PR owned by its primary issue and record a
  // cross-item dependency (linked_pr_issue) on the referenced issue so reviewers are never duplicated across two issues.
  const closingPrsByIssueId = new Map<string, LinkedPullRequest[]>();
  const descriptionLinkedPrsByIssueId = new Map<string, LinkedPullRequest[]>();
  const primaryOpenIssueIdsByPrId = new Map<string, string[]>();
  const delegatedCrossIssuePrIdsByIssueContentId = new Map<string, Set<string>>();
  const extraRawPrereqsByIssueContentId = new Map<string, ExtractedRawPrerequisite[]>();
  const indexedClosingPrIds = new Set<string>();

  const pushExtraPrereqForIssueContent = (
    targetIssueContentId: string,
    sourceIssue: RawIssueNode,
    source: 'linked_pr_issue' | 'sub_issue',
    notedBy: PersonInfo | null,
    notedAt: string | null,
    sourcePrNumber: number | null,
  ) => {
    if (targetIssueContentId === sourceIssue.id) return;
    const { owner } = parseOwnerAndFullName(sourceIssue.repository);
    const list = extraRawPrereqsByIssueContentId.get(targetIssueContentId) || [];
    list.push({
      ref: {
        kind: 'issue',
        number: sourceIssue.number,
        owner,
        repoName: sourceIssue.repository?.name || null,
        rawUrl: sanitizeHttpsUrl(sourceIssue.url),
      },
      textLabel: sourceIssue.title,
      statusHint: sourceIssue.state === 'CLOSED' ? 'done' : 'open',
      source,
      fromCodeReview: false,
      notedBy,
      notedAt,
      sourcePrNumber,
    });
    extraRawPrereqsByIssueContentId.set(targetIssueContentId, list);
  };

  for (const prNode of fullPrById.values()) {
    if (indexedClosingPrIds.has(prNode.id)) continue;
    indexedClosingPrIds.add(prNode.id);
    const normalized = normalizePr(prNode);
    const prRepoId = prNode.repository?.id || '';
    const prAuthor = sanitizePerson(prNode.author);

    const nativeAllIssueIds = new Set<string>();
    for (const ref of prNode.closingIssuesReferences?.nodes || []) {
      if (ref?.id && allIssueIdsInProject.has(ref.id)) {
        nativeAllIssueIds.add(ref.id);
      }
    }
    const nativeOpenIssueIds = Array.from(nativeClosingOpenIssueIdsByPrId.get(prNode.id) || []);
    for (const id of nativeOpenIssueIds) nativeAllIssueIds.add(id);

    // Parse PR description / title / author comments / branch for task links not formally set in GitHub UI
    const prAuthorLogin = (prNode.author?.login || '').toLowerCase();
    const authorComments = (prNode.comments?.nodes || [])
      .filter(
        (c) =>
          c &&
          !isBotRawUser(c.author) &&
          prAuthorLogin &&
          (c.author?.login || '').toLowerCase() === prAuthorLogin,
      )
      .map((c) => c?.body);

    const descRefs = extractLinkedIssuesFromPrText({
      title: prNode.title,
      body: prNode.body,
      headRefName: prNode.headRefName,
      authorComments,
    });

    const descTargetIssueIds: string[] = [];
    for (const ref of descRefs) {
      const targetIssueId = resolveProjectIssueId(ref, prRepoId);
      if (!targetIssueId || descTargetIssueIds.includes(targetIssueId)) continue;
      descTargetIssueIds.push(targetIssueId);
    }

    const sameRepoNativeOpenIds = nativeOpenIssueIds.filter(
      (id) => issueContentById.get(id)?.repository?.id === prRepoId,
    );
    const sameRepoDescOpenIds = descTargetIssueIds.filter(
      (id) => openIssueIdsInProject.has(id) && issueContentById.get(id)?.repository?.id === prRepoId,
    );

    // Determine primary open issue owner(s) for this PR
    let primaryOpenIds: string[] = [];
    if (sameRepoNativeOpenIds.length > 0) {
      primaryOpenIds = sameRepoNativeOpenIds;
    } else if (nativeOpenIssueIds.length > 0) {
      primaryOpenIds = nativeOpenIssueIds;
    } else if (sameRepoDescOpenIds.length > 0) {
      primaryOpenIds = sameRepoDescOpenIds;
    }

    if (primaryOpenIds.length > 0) {
      primaryOpenIssueIdsByPrId.set(prNode.id, primaryOpenIds);
    }
    const primaryOpenSet = new Set(primaryOpenIds);

    // Attach natively closed issues: primary open issues + any closed issues directly; delegate secondary cross-repo open issues
    for (const issueId of nativeAllIssueIds) {
      if (
        openIssueIdsInProject.has(issueId) &&
        primaryOpenSet.size > 0 &&
        !primaryOpenSet.has(issueId)
      ) {
        const delegated = delegatedCrossIssuePrIdsByIssueContentId.get(issueId) || new Set<string>();
        delegated.add(prNode.id);
        delegatedCrossIssuePrIdsByIssueContentId.set(issueId, delegated);
        for (const primaryId of primaryOpenIds) {
          const primaryIssue = issueContentById.get(primaryId);
          if (primaryIssue) {
            pushExtraPrereqForIssueContent(
              issueId,
              primaryIssue,
              'linked_pr_issue',
              prAuthor,
              prNode.createdAt,
              prNode.number,
            );
          }
        }
        continue;
      }

      const list = closingPrsByIssueId.get(issueId) || [];
      if (!list.some((existing) => existing.id === prNode.id)) {
        list.push({ ...normalized, linkSource: 'github' });
        closingPrsByIssueId.set(issueId, list);
      }
    }

    // Attach description-linked issues or delegate to primary open issue when PR already belongs to another open issue
    for (const targetIssueId of descTargetIssueIds) {
      if (nativeAllIssueIds.has(targetIssueId)) continue;
      if (
        openIssueIdsInProject.has(targetIssueId) &&
        primaryOpenSet.size > 0 &&
        !primaryOpenSet.has(targetIssueId)
      ) {
        const delegated =
          delegatedCrossIssuePrIdsByIssueContentId.get(targetIssueId) || new Set<string>();
        delegated.add(prNode.id);
        delegatedCrossIssuePrIdsByIssueContentId.set(targetIssueId, delegated);
        for (const primaryId of primaryOpenIds) {
          const primaryIssue = issueContentById.get(primaryId);
          if (primaryIssue) {
            pushExtraPrereqForIssueContent(
              targetIssueId,
              primaryIssue,
              'linked_pr_issue',
              prAuthor,
              prNode.createdAt,
              prNode.number,
            );
          }
        }
        continue;
      }

      const list = descriptionLinkedPrsByIssueId.get(targetIssueId) || [];
      if (!list.some((existing) => existing.id === prNode.id)) {
        list.push({ ...normalized, linkSource: 'description' });
        descriptionLinkedPrsByIssueId.set(targetIssueId, list);
      }
    }
  }

  // Also detect PR links pasted in Issue description/comments AND reverse sub-issue/blocking cues
  for (const item of rawItems) {
    if (item.content?.__typename !== 'Issue') continue;
    const issue = item.content;
    const issueRepoId = issue.repository?.id || '';
    const nonBotComments = (issue.comments?.nodes || [])
      .filter((c) => c && !isBotRawUser(c.author))
      .map((c) => c?.body);

    const prRefs = extractLinkedPrsFromIssueText({
      body: issue.body,
      comments: nonBotComments,
    });
    for (const ref of prRefs) {
      const prId = resolveKnownPrId(ref, issueRepoId);
      if (!prId) continue;
      const fullPr = fullPrById.get(prId);
      if (!fullPr) continue;

      const primaryOwners = primaryOpenIssueIdsByPrId.get(fullPr.id) || [];
      if (
        openIssueIdsInProject.has(issue.id) &&
        primaryOwners.length > 0 &&
        !primaryOwners.includes(issue.id)
      ) {
        // Do not attach another open issue's implementation PR here, and do NOT fabricate
        // a blocking dependency solely from a PR mention inside issue prose.
        continue;
      }

      const list = descriptionLinkedPrsByIssueId.get(issue.id) || [];
      if (!list.some((existing) => existing.id === fullPr.id)) {
        list.push({ ...normalizePr(fullPr), linkSource: 'description' });
        descriptionLinkedPrsByIssueId.set(issue.id, list);
      }
    }

    // Reverse dependencies: if THIS issue states "Blocks #29" / "Part of #29" / "برای تکمیل #29",
    // then #29 depends on THIS issue.
    const reverseTargets = extractReverseDependencyTargetsFromIssueText({
      body: issue.body,
      comments: nonBotComments,
    });
    for (const ref of reverseTargets) {
      const parentIssueId = resolveProjectIssueId(ref, issueRepoId);
      if (!parentIssueId || parentIssueId === issue.id) continue;
      pushExtraPrereqForIssueContent(
        parentIssueId,
        issue,
        'sub_issue',
        sanitizePerson(issue.author),
        issue.createdAt,
        null,
      );
    }
  }

  // Process Issues FIRST so every PR linked to an open project issue (natively OR via description) is marked attached
  const issueItems = rawItems.filter((it) => it.content?.__typename === 'Issue');
  const prProjectItems = rawItems.filter((it) => it.content?.__typename === 'PullRequest');
  const draftProjectItems = rawItems.filter((it) => it.content?.__typename === 'DraftIssue');

  const trackedItems: TrackedItem[] = [];
  const attachedOpenPrIds = new Set<string>();
  const rawPrerequisitesByItemId = new Map<string, ExtractedRawPrerequisite[]>();

  for (const item of issueItems) {
    const content = item.content as RawIssueNode;
    const { status: projectStatus, priority, dependencyFieldValues } = extractProjectFields(item);
    const repo = registerRepo(content.repository);
    const assignees = dedupePeople(
      (content.assignees?.nodes || []).map((a) => sanitizePerson(a)),
    );

    const isClosedOrDone = content.state === 'CLOSED' || isDoneStatus(projectStatus);
    const isActiveIssue =
      !isClosedOrDone && !isBacklogStatus(projectStatus) && !isBlockedStatus(projectStatus);

    const connectedPrMap = new Map<string, LinkedPullRequest>();
    const explicitlyDisconnectedPrIds = new Set<string>();
    const delegatedPrIds = delegatedCrossIssuePrIdsByIssueContentId.get(content.id) || new Set<string>();

    for (const ev of content.timelineItems?.nodes || []) {
      if (!ev) continue;
      if (ev.__typename === 'ConnectedEvent' && ev.subject?.__typename === 'PullRequest') {
        explicitlyDisconnectedPrIds.delete(ev.subject.id);
        if (delegatedPrIds.has(ev.subject.id)) continue;
        const fullPr = fullPrById.get(ev.subject.id);
        connectedPrMap.set(ev.subject.id, {
          ...(fullPr ? normalizePr(fullPr) : normalizePrStub(ev.subject)),
          linkSource: 'github',
        });
      } else if (ev.__typename === 'DisconnectedEvent' && ev.subject?.id) {
        explicitlyDisconnectedPrIds.add(ev.subject.id);
        connectedPrMap.delete(ev.subject.id);
      } else if (
        ev.__typename === 'CrossReferencedEvent' &&
        ev.source?.__typename === 'PullRequest'
      ) {
        if (delegatedPrIds.has(ev.source.id)) continue;
        const fullPr = fullPrById.get(ev.source.id);
        const primaryOwners = primaryOpenIssueIdsByPrId.get(ev.source.id) || [];
        // Only delegate a cross-issue dependency when GitHub confirms this PR will actually close
        // the target issue (willCloseTarget === true). Ordinary PR mentions (e.g. "Depends on #84"
        // or "Related to #84") emit CrossReferencedEvent with willCloseTarget !== true and must
        // NEVER fabricate a reverse blocking dependency!
        if (
          ev.willCloseTarget === true &&
          !isClosedOrDone &&
          primaryOwners.length > 0 &&
          !primaryOwners.includes(content.id)
        ) {
          for (const primaryId of primaryOwners) {
            const primaryIssue = issueContentById.get(primaryId);
            if (primaryIssue) {
              pushExtraPrereqForIssueContent(
                content.id,
                primaryIssue,
                'linked_pr_issue',
                sanitizePerson(fullPr?.author || ev.source.author),
                ev.source.createdAt,
                ev.source.number,
              );
            }
          }
          continue;
        }
        const closingRefsCount = fullPr?.closingIssuesReferences?.nodes?.length || 0;
        const isSameRepoOpenDraft =
          isActiveIssue &&
          ev.source.state === 'OPEN' &&
          ev.source.isDraft &&
          ev.source.repository?.id === content.repository?.id &&
          closingRefsCount === 0 &&
          primaryOwners.length === 0;
        if (ev.willCloseTarget === true || isSameRepoOpenDraft) {
          connectedPrMap.set(ev.source.id, {
            ...(fullPr ? normalizePr(fullPr) : normalizePrStub(ev.source)),
            linkSource: 'github',
          });
        }
      }
    }

    for (const pr of closingPrsByIssueId.get(content.id) || []) {
      if (delegatedPrIds.has(pr.id)) continue;
      connectedPrMap.set(pr.id, pr);
    }

    for (const pr of descriptionLinkedPrsByIssueId.get(content.id) || []) {
      if (explicitlyDisconnectedPrIds.has(pr.id) || delegatedPrIds.has(pr.id)) continue;
      if (!connectedPrMap.has(pr.id)) {
        connectedPrMap.set(pr.id, pr);
      }
    }

    const linkedPrs = Array.from(connectedPrMap.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );

    if (!isClosedOrDone) {
      for (const pr of linkedPrs) {
        if (pr.state === 'OPEN') attachedOpenPrIds.add(pr.id);
      }
    }

    const linkedOpenFullPrs: RawPrNode[] = [];
    const allLinkedFullPrs: RawPrNode[] = [];
    for (const pr of linkedPrs) {
      const fullPr = fullPrById.get(pr.id);
      if (fullPr) {
        allLinkedFullPrs.push(fullPr);
        if (!isClosedOrDone && pr.state === 'OPEN') {
          linkedOpenFullPrs.push(fullPr);
        }
      }
    }

    const unansweredMentions = isClosedOrDone
      ? []
      : computeUnansweredMentions(content, linkedOpenFullPrs, resolveMentionedLogin);

    const issueAuthor = sanitizePerson(content.author);
    const issueUrl = sanitizeHttpsUrl(content.url);
    const classification = classifyActiveItem({
      isClosedOrDone,
      repoName: repo.name,
      itemUrl: issueUrl,
      assignees,
      issueAuthor,
      issueNumber: content.number,
      linkedPrs,
      unansweredMentions,
      projectStatus,
      fallbackUpdatedAt: content.updatedAt || item.updatedAt,
    });

    // Collect prerequisites from native blockedBy, project fields, issue body, issue comments, linked PRs, and delegated cross-issue links
    const rawPrereqs: ExtractedRawPrerequisite[] = [];

    for (const blocker of nativeBlockedByMap.get(content.id) || []) {
      const { owner } = parseOwnerAndFullName(blocker.repository);
      rawPrereqs.push({
        ref: {
          kind: 'issue',
          number: blocker.number,
          owner,
          repoName: blocker.repository?.name || repo.name,
          rawUrl: sanitizeHttpsUrl(blocker.url),
        },
        textLabel: blocker.title,
        statusHint: blocker.state === 'CLOSED' ? 'done' : 'open',
        source: 'github_blocked_by',
        fromCodeReview: false,
        notedBy: null,
        notedAt: null,
        sourcePrNumber: null,
      });
    }

    for (const fieldVal of dependencyFieldValues) {
      rawPrereqs.push(
        ...extractPrerequisitesFromText({
          text: fieldVal,
          source: 'project_field',
          fromCodeReview: false,
          treatWholeTextAsPrerequisiteList: true,
        }),
      );
    }

    if (content.body) {
      rawPrereqs.push(
        ...extractPrerequisitesFromText({
          text: content.body,
          source: 'issue_body',
          fromCodeReview: false,
          notedBy: issueAuthor,
          notedAt: content.createdAt,
        }),
      );
    }

    for (const c of content.comments?.nodes || []) {
      if (!c || isBotRawUser(c.author) || !c.body) continue;
      rawPrereqs.push(
        ...extractPrerequisitesFromText({
          text: c.body,
          source: 'issue_comment',
          fromCodeReview: false,
          notedBy: sanitizePerson(c.author),
          notedAt: c.createdAt,
        }),
      );
    }

    for (const fullPr of allLinkedFullPrs) {
      rawPrereqs.push(...collectPrTextPrerequisites(fullPr, openPrByRepoAndHeadRef));
    }

    const isReady = projectStatus?.trim().toLowerCase() === 'ready';
    for (const extra of extraRawPrereqsByIssueContentId.get(content.id) || []) {
      // A PR owned by another issue can reference a Ready issue for context.
      // Keep explicit blockers collected above without treating that link as a blocker.
      if (isReady && extra.source === 'linked_pr_issue') continue;
      rawPrereqs.push(extra);
    }

    rawPrerequisitesByItemId.set(item.id, rawPrereqs);

    trackedItems.push({
      id: item.id,
      kind: 'issue',
      number: content.number,
      title: content.title,
      url: issueUrl,
      repoId: repo.id,
      repoOwner: repoMetaById.get(repo.id)?.owner || null,
      repoName: repo.name,
      projectStatus,
      priority,
      labels: (content.labels?.nodes || [])
        .filter((l): l is { name: string; color: string } => Boolean(l?.name))
        .map((l) => ({ name: l.name, color: l.color })),
      assignees,
      author: issueAuthor,
      linkedPrs,
      prerequisites: [],
      externalWaitingOn: [],
      blockingItems: [],
      ...classification,
      createdAt: content.createdAt,
      updatedAt: content.updatedAt,
    });
  }

  for (const item of prProjectItems) {
    const content = item.content as RawPrStub & { __typename: 'PullRequest' };
    const { status: projectStatus, priority, dependencyFieldValues } = extractProjectFields(item);
    const fullPr = fullPrById.get(content.id);
    const linkedToOpenTrackedIssue =
      attachedOpenPrIds.has(content.id) ||
      (fullPr?.closingIssuesReferences?.nodes || []).some(
        (ref) => ref?.id && openIssueIdsInProject.has(ref.id),
      );
    if (linkedToOpenTrackedIssue) {
      attachedOpenPrIds.add(content.id);
      continue;
    }

    const repo = registerRepo(fullPr?.repository || content.repository);
    const normalizedPr = fullPr ? normalizePr(fullPr) : normalizePrStub(content);
    if (normalizedPr.state === 'OPEN') attachedOpenPrIds.add(normalizedPr.id);

    const assignees = dedupePeople(
      (fullPr?.assignees?.nodes || []).map((a) => sanitizePerson(a)),
    );
    const isClosedOrDone = content.state !== 'OPEN' || isDoneStatus(projectStatus);
    const unansweredMentions =
      isClosedOrDone || !fullPr
        ? []
        : computeUnansweredMentions(null, [fullPr], resolveMentionedLogin);

    const prUrl = sanitizeHttpsUrl(content.url);
    const classification = classifyActiveItem({
      isClosedOrDone,
      repoName: repo.name,
      itemUrl: prUrl,
      assignees: assignees.length > 0 ? assignees : normalizedPr.author ? [normalizedPr.author] : [],
      issueAuthor: normalizedPr.author,
      linkedPrs: [normalizedPr],
      unansweredMentions,
      projectStatus,
      fallbackUpdatedAt: content.updatedAt || item.updatedAt,
    });

    const rawPrereqs: ExtractedRawPrerequisite[] = [];
    for (const fieldVal of dependencyFieldValues) {
      rawPrereqs.push(
        ...extractPrerequisitesFromText({
          text: fieldVal,
          source: 'project_field',
          fromCodeReview: false,
          treatWholeTextAsPrerequisiteList: true,
        }),
      );
    }
    if (fullPr) {
      rawPrereqs.push(...collectPrTextPrerequisites(fullPr, openPrByRepoAndHeadRef));
    }
    rawPrerequisitesByItemId.set(item.id, rawPrereqs);

    trackedItems.push({
      id: item.id,
      kind: 'pull_request',
      number: content.number,
      title: content.title,
      url: prUrl,
      repoId: repo.id,
      repoOwner: repoMetaById.get(repo.id)?.owner || null,
      repoName: repo.name,
      projectStatus,
      priority,
      labels: [],
      assignees,
      author: normalizedPr.author,
      linkedPrs: [normalizedPr],
      prerequisites: [],
      externalWaitingOn: [],
      blockingItems: [],
      ...classification,
      createdAt: content.createdAt,
      updatedAt: content.updatedAt,
    });
  }

  for (const item of draftProjectItems) {
    const content = item.content as RawDraftNode;
    const { status: projectStatus, priority, dependencyFieldValues } = extractProjectFields(item);
    const repo = registerRepo(null);
    const assignees = dedupePeople(
      (content.assignees?.nodes || []).map((a) => sanitizePerson(a)),
    );
    const isClosedOrDone = isDoneStatus(projectStatus);
    const classification = classifyActiveItem({
      isClosedOrDone,
      repoName: repo.name,
      itemUrl: null,
      assignees,
      issueAuthor: null,
      linkedPrs: [],
      unansweredMentions: [],
      projectStatus,
      fallbackUpdatedAt: content.updatedAt || item.updatedAt,
    });

    const rawPrereqs: ExtractedRawPrerequisite[] = [];
    for (const fieldVal of dependencyFieldValues) {
      rawPrereqs.push(
        ...extractPrerequisitesFromText({
          text: fieldVal,
          source: 'project_field',
          fromCodeReview: false,
          treatWholeTextAsPrerequisiteList: true,
        }),
      );
    }
    if (content.body) {
      rawPrereqs.push(
        ...extractPrerequisitesFromText({
          text: content.body,
          source: 'issue_body',
          fromCodeReview: false,
          notedAt: content.createdAt,
        }),
      );
    }
    rawPrerequisitesByItemId.set(item.id, rawPrereqs);

    trackedItems.push({
      id: item.id,
      kind: 'draft',
      number: null,
      title: content.title,
      url: null,
      repoId: repo.id,
      repoOwner: null,
      repoName: repo.name,
      projectStatus,
      priority,
      labels: [],
      assignees,
      author: null,
      linkedPrs: [],
      prerequisites: [],
      externalWaitingOn: [],
      blockingItems: [],
      ...classification,
      createdAt: content.createdAt,
      updatedAt: content.updatedAt,
    });
  }

  // Surface any OPEN Pull Request across connected repositories that wasn't already attached to an open project issue
  for (const prNode of allRepoOpenPrs) {
    if (attachedOpenPrIds.has(prNode.id)) continue;
    attachedOpenPrIds.add(prNode.id);

    const repo = registerRepo(prNode.repository);
    const normalizedPr = normalizePr(prNode);
    const assignees = dedupePeople(
      (prNode.assignees?.nodes || []).map((a) => sanitizePerson(a)),
    );
    const unansweredMentions = computeUnansweredMentions(null, [prNode], resolveMentionedLogin);
    const classification = classifyActiveItem({
      isClosedOrDone: false,
      repoName: repo.name,
      itemUrl: normalizedPr.url,
      assignees: assignees.length > 0 ? assignees : normalizedPr.author ? [normalizedPr.author] : [],
      issueAuthor: normalizedPr.author,
      linkedPrs: [normalizedPr],
      unansweredMentions,
      projectStatus: normalizedPr.isDraft ? 'Draft PR' : 'Open PR',
      fallbackUpdatedAt: prNode.updatedAt,
    });

    const itemId = `repo-pr:${prNode.id}`;
    rawPrerequisitesByItemId.set(
      itemId,
      collectPrTextPrerequisites(prNode, openPrByRepoAndHeadRef),
    );

    trackedItems.push({
      id: itemId,
      kind: 'pull_request',
      number: prNode.number,
      title: prNode.title,
      url: normalizedPr.url,
      repoId: repo.id,
      repoOwner: repoMetaById.get(repo.id)?.owner || null,
      repoName: repo.name,
      projectStatus: normalizedPr.isDraft ? 'Draft PR' : 'Open PR',
      priority: null,
      labels: [],
      assignees,
      author: normalizedPr.author,
      linkedPrs: [normalizedPr],
      prerequisites: [],
      externalWaitingOn: [],
      blockingItems: [],
      ...classification,
      createdAt: prNode.createdAt,
      updatedAt: prNode.updatedAt,
    });
  }

  // Pass 2: Resolve all referenced prerequisites against project items, fetched PRs, and external GitHub refs
  const trackedItemByRepoAndNum = new Map<string, TrackedItem>();
  const trackedItemById = new Map<string, TrackedItem>();
  const owningTrackedItemByPrId = new Map<string, TrackedItem>();
  for (const item of trackedItems) {
    trackedItemById.set(item.id, item);
    for (const pr of item.linkedPrs) {
      if (pr.state === 'OPEN' && item.pendingKind !== 'completed' && !owningTrackedItemByPrId.has(pr.id)) {
        owningTrackedItemByPrId.set(pr.id, item);
      }
    }
    if (item.number === null) continue;
    const repoMeta = repoMetaById.get(item.repoId);
    trackedItemByRepoAndNum.set(`${item.repoId}#${item.number}`, item);
    trackedItemByRepoAndNum.set(`name:${item.repoName.toLowerCase()}#${item.number}`, item);
    if (repoMeta?.nameWithOwner) {
      trackedItemByRepoAndNum.set(
        `full:${repoMeta.nameWithOwner.toLowerCase()}#${item.number}`,
        item,
      );
    }
  }

  const baseResolutionCtx: DependencyResolutionContext = {
    ...repoLookupCtx,
    trackedItems,
    trackedItemById,
    trackedItemByRepoAndNum,
    owningTrackedItemByPrId,
    prIdByRepoKeyAndNum,
    fullPrById,
    resolvedExternalRefs: new Map(),
  };

  // Collect external refs not already present in trackedItems or fullPrById
  // Active (open) items are tagged with higher priority so their prerequisites are enriched first
  const externalLookupTargets: ExternalRefLookupTarget[] = [];
  for (const item of trackedItems) {
    const raws = rawPrerequisitesByItemId.get(item.id) || [];
    const priority: ExternalRefLookupTarget['priority'] =
      item.pendingKind === 'completed' ? 'completed' : 'active';
    for (const raw of raws) {
      if (!raw.ref) continue;
      const effectiveDefaultRepoId = raw.contextRepoId || item.repoId;
      const fallbackContextRepo =
        raw.contextRepoOwner || raw.contextRepoName
          ? { owner: raw.contextRepoOwner ?? null, name: raw.contextRepoName ?? null }
          : null;
      if (resolveTrackedItemForRef(raw.ref, effectiveDefaultRepoId, baseResolutionCtx, fallbackContextRepo)) {
        continue;
      }
      if (resolveKnownPrId(raw.ref, effectiveDefaultRepoId, fallbackContextRepo)) continue;
      const repoMeta = resolveRepoForRef(raw.ref, effectiveDefaultRepoId, fallbackContextRepo);
      if (repoMeta?.owner && repoMeta.name) {
        externalLookupTargets.push({
          owner: repoMeta.owner,
          repoName: repoMeta.name,
          number: raw.ref.number,
          priority,
        });
      }
    }
  }

  const externalRefEnrichment = await resolveExternalRefs(
    token,
    externalLookupTargets,
    tracker,
    signal,
    forceRefresh,
    budget,
  );
  const resolvedExternalRefs = externalRefEnrichment.resolvedMap;
  const enrichmentStatus: SyncEnrichmentStatus = {
    ...externalRefEnrichment.status,
    openIssuesIncomplete: openIssueDetailsResult.incomplete,
    blockedByIncomplete: blockedByResult.incomplete,
    mentionsIncomplete,
  };

  const totalSyncMs = Date.now() - syncPhaseStartMs;
  if (totalSyncMs >= 8_000) {
    console.warn(
      `[github-sync] slow sync total=${totalSyncMs}ms pages=${pagesDoneMs - syncPhaseStartMs}ms(${pagesFetched}p/${rawItems.length}i) parallel=${parallelEnrichDoneMs - pagesDoneMs}ms(openIssues=${openIssuesNeedingDetails.length},prs=${fullPrById.size}) extRefs=${externalRefEnrichment.status.externalRefsResolved}/${externalRefEnrichment.status.externalRefsTotal}`,
    );
  }

  const resolutionCtx: DependencyResolutionContext = {
    ...baseResolutionCtx,
    resolvedExternalRefs,
  };

  for (const item of trackedItems) {
    const raws = rawPrerequisitesByItemId.get(item.id) || [];
    item.prerequisites = resolvePrerequisitesForItem(item, raws, resolutionCtx);
  }

  // Pass 3: Cross-item dependency awareness
  // - Break ONLY contradictory inferred reverse edges (sub_issue / linked_pr_issue)
  // - Preserve genuine explicit circular dependencies and detect actual cycles
  // - Populate blockingItems strictly from confirmed open prerequisites
  // - Compute consistent prerequisiteCounts (total, completed, unresolved, unknown) on every item
  // - Enrich open prerequisites with live waitingOn / pendingKind & compute externalWaitingOn
  resolveCrossItemDependencies(trackedItems);

  const relationFromSource = (
    src: TaskPrerequisite['source'],
  ): ExternalWaitingEntry['relation'] => {
    if (src === 'linked_pr_issue') return 'linked_pr_issue';
    if (src === 'sub_issue') return 'sub_issue';
    return 'prerequisite';
  };

  const formatTargetRef = (
    targetRepo: string,
    currentRepo: string,
    num: number | null,
    kind: 'issue' | 'pull_request',
    targetOwner?: string | null,
    currentOwner?: string | null,
  ) => {
    const ownerDiffers =
      Boolean(targetOwner) &&
      Boolean(currentOwner) &&
      targetOwner!.toLowerCase() !== currentOwner!.toLowerCase();
    const repoLabel = ownerDiffers ? `${targetOwner}/${targetRepo}` : targetRepo;
    const showRepo = ownerDiffers || targetRepo.toLowerCase() !== currentRepo.toLowerCase();
    if (num == null) return repoLabel;
    if (kind === 'pull_request') return showRepo ? `${repoLabel}#${num}` : `PR #${num}`;
    return showRepo ? `${repoLabel}#${num}` : `#${num}`;
  };

  for (const item of trackedItems) {
    if (item.pendingKind === 'completed') continue;

    const externalEntries: ExternalWaitingEntry[] = [];
    const seenExternalKeys = new Set<string>();
    const pushExternal = (entry: ExternalWaitingEntry) => {
      const targetKey = entry.targetCanonicalKey || entry.targetItemId || entry.targetRepoName;
      const key = `${entry.person?.id || 'unassigned'}|${targetKey}|${entry.targetNumber ?? ''}|${entry.prNumber ?? ''}|${entry.pendingKind}`;
      if (seenExternalKeys.has(key)) return;
      seenExternalKeys.add(key);
      externalEntries.push(entry);
    };

    const visitedIds = new Set<string>([item.id]);
    const queue: Array<{
      depItem: TrackedItem;
      relation: ExternalWaitingEntry['relation'];
      depth: number;
    }> = [];

    for (const prereq of item.prerequisites) {
      if (prereq.status !== 'open') continue;

      if (prereq.linkedItemId) {
        const depItem = trackedItemById.get(prereq.linkedItemId);
        if (depItem && depItem.pendingKind !== 'completed') {
          prereq.waitingOn = depItem.waitingOn;
          prereq.pendingKind = depItem.pendingKind;
          if (!visitedIds.has(depItem.id)) {
            visitedIds.add(depItem.id);
            queue.push({
              depItem,
              relation: relationFromSource(prereq.source),
              depth: 1,
            });
          }
          continue;
        }
      }

      // Open PR prerequisite not represented by a linked TrackedItem (e.g., stacked PR outside project)
      if (prereq.refType === 'pull_request' && prereq.refNumber != null) {
        const prId = resolveKnownPrId(
          {
            kind: 'pull_request',
            number: prereq.refNumber,
            owner: prereq.refOwner || null,
            repoName: prereq.refRepoName || null,
            rawUrl: prereq.refUrl || null,
          },
          item.repoId,
        );
        const fullPr = prId ? fullPrById.get(prId) || null : null;
        if (fullPr && fullPr.state === 'OPEN') {
          const normalizedPr = normalizePr(fullPr);
          const prRepoName = normalizedPr.repoName || prereq.refRepoName || item.repoName;
          const prOwner = normalizedPr.repoOwner || prereq.refOwner || null;
          const prCanonicalKey = buildCanonicalResourceKey({
            owner: prOwner,
            repo: prRepoName,
            resourceType: 'pull_request',
            number: fullPr.number,
          });
          const prMentions = computeUnansweredMentions(null, [fullPr], resolveMentionedLogin);
          const prAssignees = dedupePeople(
            (fullPr.assignees?.nodes || []).map((a) => sanitizePerson(a)),
          );
          const prClass = classifyActiveItem({
            isClosedOrDone: false,
            repoName: prRepoName,
            itemUrl: normalizedPr.url,
            assignees: prAssignees.length > 0 ? prAssignees : normalizedPr.author ? [normalizedPr.author] : [],
            issueAuthor: normalizedPr.author,
            linkedPrs: [normalizedPr],
            unansweredMentions: prMentions,
            projectStatus: normalizedPr.isDraft ? 'Draft PR' : 'Open PR',
            fallbackUpdatedAt: fullPr.updatedAt,
          });
          prereq.waitingOn = prClass.waitingOn;
          prereq.pendingKind = prClass.pendingKind;
          const prActions = prClass.actions.length > 0 ? prClass.actions : [];
          if (prActions.length > 0) {
            for (const act of prActions) {
              pushExternal({
                id: `ext:${item.id}:pr:${fullPr.id}:${act.actor?.id || 'unassigned'}:${act.pendingKind}`,
                person: act.actor,
                pendingKind: act.pendingKind,
                pendingCategory: act.pendingCategory,
                summary: act.summary,
                targetKind: 'pull_request',
                targetItemId: null,
                targetOwner: prOwner,
                targetRepoName: prRepoName,
                targetNumber: fullPr.number,
                targetCanonicalKey: prCanonicalKey,
                targetTitle: fullPr.title,
                targetUrl: normalizedPr.url,
                prNumber: fullPr.number,
                prOwner,
                prRepoName,
                prUrl: normalizedPr.url,
                relation: relationFromSource(prereq.source),
                waitingSince: act.waitingSince || fullPr.updatedAt,
              });
            }
          }
        }
      }
    }

    // Traverse open dependent TrackedItems (depth <= 2) to collect the actual actors in other issues/PRs
    while (queue.length > 0) {
      const { depItem, relation, depth } = queue.shift()!;
      const depCanonicalKey =
        depItem.number != null
          ? buildCanonicalResourceKey({
              owner: depItem.repoOwner || null,
              repo: depItem.repoName,
              resourceType: normalizeResourceType(depItem.kind),
              number: depItem.number,
            })
          : null;
      const depActions = depItem.actions || [];
      const concreteActions = depActions.filter(
        (a) =>
          a.actor !== null ||
          a.pendingKind === 'unassigned_review' ||
          a.pendingKind === 'unassigned_implementation',
      );

      if (concreteActions.length > 0) {
        for (const act of concreteActions) {
          pushExternal({
            id: `ext:${item.id}:${depItem.id}:${act.actor?.id || 'unassigned'}:${act.sourceNumber ?? 'none'}:${act.pendingKind}`,
            person: act.actor,
            pendingKind: act.pendingKind,
            pendingCategory: act.pendingCategory,
            summary: act.summary,
            targetKind: depItem.kind === 'pull_request' ? 'pull_request' : 'issue',
            targetItemId: depItem.id,
            targetOwner: depItem.repoOwner || null,
            targetRepoName: depItem.repoName,
            targetNumber: depItem.number,
            targetCanonicalKey: depCanonicalKey,
            targetTitle: depItem.title,
            targetUrl: depItem.url,
            prNumber: act.sourceKind === 'pull_request' ? act.sourceNumber : null,
            prRepoName: act.sourceKind === 'pull_request' ? act.sourceRepoName : null,
            prUrl: act.sourceKind === 'pull_request' ? (act.sourceUrl ?? null) : null,
            relation,
            waitingSince: act.waitingSince || depItem.waitingSince,
          });
        }
      } else if (depItem.waitingOn.length > 0) {
        for (const person of depItem.waitingOn) {
          pushExternal({
            id: `ext:${item.id}:${depItem.id}:${person.id}:${depItem.pendingKind}`,
            person,
            pendingKind: depItem.pendingKind,
            pendingCategory: depItem.pendingCategory,
            summary: depItem.waitingSummary,
            targetKind: depItem.kind === 'pull_request' ? 'pull_request' : 'issue',
            targetItemId: depItem.id,
            targetOwner: depItem.repoOwner || null,
            targetRepoName: depItem.repoName,
            targetNumber: depItem.number,
            targetCanonicalKey: depCanonicalKey,
            targetTitle: depItem.title,
            targetUrl: depItem.url,
            relation,
            waitingSince: depItem.waitingSince,
          });
        }
      } else {
        // Dep item has no direct actors (e.g., backlog/blocked/itself waiting on another issue)
        let enqueuedChild = false;
        if (depth < 2) {
          for (const subPrereq of depItem.prerequisites) {
            if (subPrereq.status !== 'open' || !subPrereq.linkedItemId) continue;
            if (visitedIds.has(subPrereq.linkedItemId)) continue;
            const subItem = trackedItemById.get(subPrereq.linkedItemId);
            if (!subItem || subItem.pendingKind === 'completed') continue;
            visitedIds.add(subItem.id);
            queue.push({ depItem: subItem, relation, depth: depth + 1 });
            enqueuedChild = true;
          }
        }
        if (!enqueuedChild) {
          pushExternal({
            id: `ext:${item.id}:${depItem.id}:unassigned:${depItem.pendingKind}`,
            person: null,
            pendingKind: depItem.pendingKind,
            pendingCategory: depItem.pendingCategory,
            summary: depItem.waitingSummary,
            targetKind: depItem.kind === 'pull_request' ? 'pull_request' : 'issue',
            targetItemId: depItem.id,
            targetOwner: depItem.repoOwner || null,
            targetRepoName: depItem.repoName,
            targetNumber: depItem.number,
            targetCanonicalKey: depCanonicalKey,
            targetTitle: depItem.title,
            targetUrl: depItem.url,
            relation,
            waitingSince: depItem.waitingSince,
          });
        }
      }
    }

    item.externalWaitingOn = externalEntries;

    // If this issue has NO open direct PRs and NO unanswered direct mentions, and is waiting on
    // actions in OTHER issues/PRs (e.g., In review / already has merged PR / blocked / waiting on someone else),
    // reclassify it to waiting_on_external so it neither blames its assignee nor duplicates external actors' queues.
    const hasOpenDirectPr = item.linkedPrs.some((pr) => pr.state === 'OPEN');
    const hasDirectMentions = (item.activeMentions?.length || 0) > 0;
    if (
      item.pendingKind !== 'backlog' &&
      !hasOpenDirectPr &&
      !hasDirectMentions &&
      externalEntries.length > 0
    ) {
      const hasMergedDirectPr = item.linkedPrs.some((pr) => pr.state === 'MERGED');
      const inReview = isInReviewStatus(item.projectStatus);
      const isBlocked = item.pendingKind === 'blocked';
      const assigneeIds = new Set(item.assignees.map((a) => a.id));
      const hasExternalOtherActor = externalEntries.some(
        (e) => e.person && !assigneeIds.has(e.person.id),
      );
      const hasUnassignedExternal = externalEntries.some((e) => !e.person);

      if (hasMergedDirectPr || inReview || isBlocked || hasExternalOtherActor || hasUnassignedExternal) {
        const externalPeople = dedupePeople(externalEntries.map((e) => e.person));
        const targetRefs = Array.from(
          new Set(
            externalEntries.map((e) =>
              formatTargetRef(
                e.targetRepoName,
                item.repoName,
                e.targetNumber,
                e.targetKind,
                e.targetOwner,
                item.repoOwner,
              ),
            ),
          ),
        );
        const targetText = targetRefs.slice(0, 2).join('، ') + (targetRefs.length > 2 ? ` (+${targetRefs.length - 2})` : '');
        const peopleText = externalPeople.map((p) => p.displayName).join('، ');

        item.pendingKind = 'waiting_on_external';
        item.pendingCategory = externalEntries.some((e) => e.pendingCategory === 'code_review')
          ? 'code_review'
          : 'implementation';
        item.waitingOn = [];
        item.actions = [];
        item.requestedBy = [];
        item.requestersWaiting = dedupePeople([
          ...item.assignees,
          item.author,
          ...item.requestersWaiting,
        ]);
        item.waitingSummary =
          externalPeople.length > 0
            ? `منتظر اقدام ${peopleText} در ${targetText}`
            : `منتظر تکمیل ${targetText}`;
        item.requesterContext =
          externalPeople.length > 0
            ? `این ایشو منتظر اقدام ${peopleText} در موارد مرتبط (${targetText}) است`
            : `این ایشو منتظر تکمیل موارد مرتبط (${targetText}) است`;

        let earliestIso = item.waitingSince;
        let earliestMs = new Date(earliestIso).getTime();
        for (const ext of externalEntries) {
          const ms = new Date(ext.waitingSince).getTime();
          if (Number.isFinite(ms) && (!Number.isFinite(earliestMs) || ms < earliestMs)) {
            earliestMs = ms;
            earliestIso = ext.waitingSince;
          }
        }
        item.waitingSince = earliestIso;
      }
    }
  }

  const summary = {
    totalPending: 0,
    activePending: 0,
    implementationPending: 0,
    changesRequested: 0,
    codeReviewPending: 0,
    readyToMerge: 0,
    unassignedPending: 0,
    backlogCount: 0,
    blockedCount: 0,
    completedCount: 0,
  };

  for (const item of trackedItems) {
    const repo = repoMap.get(item.repoId);
    if (item.pendingKind === 'completed') {
      summary.completedCount += 1;
      if (repo) repo.completedCount += 1;
      continue;
    }

    summary.totalPending += 1;

    switch (item.pendingKind) {
      case 'implementation':
        summary.activePending += 1;
        summary.implementationPending += 1;
        if (repo) {
          repo.pendingCount += 1;
          repo.implementationCount += 1;
        }
        break;
      case 'changes_requested':
      case 'commented_awaiting_author':
        summary.activePending += 1;
        summary.changesRequested += 1;
        summary.implementationPending += 1;
        if (repo) {
          repo.pendingCount += 1;
          repo.implementationCount += 1;
        }
        break;
      case 'mentioned_awaiting_response':
      case 'waiting_on_external':
        summary.activePending += 1;
        if (item.pendingCategory === 'code_review') {
          summary.codeReviewPending += 1;
          if (repo) {
            repo.pendingCount += 1;
            repo.reviewCount += 1;
          }
        } else {
          summary.implementationPending += 1;
          if (repo) {
            repo.pendingCount += 1;
            repo.implementationCount += 1;
          }
        }
        break;
      case 'code_review':
        summary.activePending += 1;
        summary.codeReviewPending += 1;
        if (repo) {
          repo.pendingCount += 1;
          repo.reviewCount += 1;
        }
        break;
      case 'ready_to_merge':
        summary.activePending += 1;
        summary.readyToMerge += 1;
        summary.codeReviewPending += 1;
        if (repo) {
          repo.pendingCount += 1;
          repo.reviewCount += 1;
        }
        break;
      case 'unassigned_implementation':
        summary.activePending += 1;
        summary.unassignedPending += 1;
        summary.implementationPending += 1;
        if (repo) {
          repo.pendingCount += 1;
          repo.unassignedCount += 1;
          repo.implementationCount += 1;
        }
        break;
      case 'unassigned_review':
        summary.activePending += 1;
        summary.unassignedPending += 1;
        summary.codeReviewPending += 1;
        if (repo) {
          repo.pendingCount += 1;
          repo.unassignedCount += 1;
          repo.reviewCount += 1;
        }
        break;
      case 'blocked':
        summary.blockedCount += 1;
        if (repo) repo.backlogCount += 1;
        break;
      case 'backlog':
        summary.backlogCount += 1;
        if (repo) repo.backlogCount += 1;
        break;
    }
  }

  trackedItems.sort((a, b) => {
    const rank = (k: PendingKind) => {
      if (k === 'completed') return 3;
      if (k === 'backlog' || k === 'blocked') return 2;
      return 1;
    };
    const rDiff = rank(a.pendingKind) - rank(b.pendingKind);
    if (rDiff !== 0) return rDiff;
    return new Date(a.waitingSince).getTime() - new Date(b.waitingSince).getTime();
  });

  const repositories = Array.from(repoMap.values()).sort((a, b) => {
    if (a.id === 'repo:draft' && b.id !== 'repo:draft') return 1;
    if (b.id === 'repo:draft' && a.id !== 'repo:draft') return -1;
    if (b.pendingCount !== a.pendingCount) return b.pendingCount - a.pendingCount;
    if (b.backlogCount !== a.backlogCount) return b.backlogCount - a.backlogCount;
    return a.name.localeCompare(b.name);
  });

  const safeProjectUrl =
    targetProject.url && !targetProject.url.toLowerCase().includes(HIDDEN_ACCOUNT_LOGIN)
      ? sanitizeHttpsUrl(targetProject.url)
      : null;

  const syncedAtIso = new Date().toISOString();
  const result: ProjectStatusResponse = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    projectTitle: targetProject.title || TARGET_PROJECT_TITLE,
    projectUrl: safeProjectUrl,
    fetchedAt: syncedAtIso,
    lastSuccessfulSyncAt: syncedAtIso,
    authMode,
    repositories,
    items: trackedItems,
    summary,
    rateLimit: {
      limit: tracker.limit,
      remaining: tracker.remaining,
      used: tracker.used,
      resetAt: tracker.resetAt,
    },
    isStale: false,
    staleReason: null,
    enrichmentStatus,
  };

  const fingerprint = await buildFingerprintString(fpItemEntries, fpPrEntries);
  return { result, tracker, fingerprint };
}

export async function fetchGitHubProjectStatus(
  token: string,
  authMode: 'token' | 'oauth',
  forceRefresh = false,
  ownerLoginOverride?: string,
): Promise<ProjectStatusResponse> {
  const cacheKey = await sha256Hex(`${ownerLoginOverride || ''}:${token}`);
  const now = Date.now();
  const rawCached = responseCache.get(cacheKey);
  const cached = rawCached && hasCurrentSnapshotSchema(rawCached.data) ? rawCached : undefined;
  if (rawCached && !cached) {
    responseCache.delete(cacheKey);
  }

  if (cached) {
    if (!forceRefresh && cached.expiresAt > now) {
      return cached.data;
    }
    if (
      forceRefresh &&
      !cached.isStaleFallback &&
      now - cached.fetchedAtMs < MIN_FORCE_REFRESH_INTERVAL_MS
    ) {
      return cached.data;
    }
  }

  const existingInFlight = inFlightRequests.get(cacheKey);
  if (existingInFlight) {
    const inFlightAge = now - existingInFlight.startedAtMs;
    const allowCoalesce =
      inFlightAge < IN_FLIGHT_MAX_AGE_MS && (!forceRefresh || existingInFlight.forceRefresh);
    if (allowCoalesce) {
      return existingInFlight.promise;
    }
    inFlightRequests.delete(cacheKey);
  }

  const syncBudget = new SyncDeadlineBudget(OVERALL_SYNC_TIMEOUT_MS, now);
  const syncController = new AbortController();
  const overallTimeoutId = setTimeout(() => syncController.abort(), OVERALL_SYNC_TIMEOUT_MS);

  let requestPromise: Promise<ProjectStatusResponse> | undefined;
  requestPromise = (async () => {
    try {
      // Fast delta check for background auto-syncs when a recent full snapshot exists
      let fpChanged = false;
      if (
        !forceRefresh &&
        cached &&
        !cached.isStaleFallback &&
        cached.fingerprint &&
        now - cached.fullFetchedAtMs < FULL_SYNC_MAX_AGE_MS
      ) {
        const fpCheck = await fetchLightweightProjectFingerprint(
          token,
          cacheKey,
          ownerLoginOverride,
          syncController.signal,
          syncBudget,
        );
        if (fpCheck && fpCheck.fingerprint === cached.fingerprint) {
          const verifiedAt = Date.now();
          const verifiedIso = new Date(verifiedAt).toISOString();
          const ttlMs =
            fpCheck.tracker.remaining !== null && fpCheck.tracker.remaining < 500
              ? LOW_QUOTA_CACHE_TTL_MS
              : CACHE_TTL_MS;
          const refreshedSnapshot: ProjectStatusResponse = {
            ...cached.data,
            schemaVersion: SNAPSHOT_SCHEMA_VERSION,
            fetchedAt: verifiedIso,
            lastSuccessfulSyncAt: verifiedIso,
            rateLimit: {
              limit: fpCheck.tracker.limit,
              remaining: fpCheck.tracker.remaining,
              used: fpCheck.tracker.used,
              resetAt: fpCheck.tracker.resetAt,
            },
            isStale: false,
            staleReason: null,
          };
          responseCache.set(cacheKey, {
            data: refreshedSnapshot,
            fingerprint: cached.fingerprint,
            fullFetchedAtMs: cached.fullFetchedAtMs,
            fetchedAtMs: verifiedAt,
            expiresAt: verifiedAt + ttlMs,
            isStaleFallback: false,
          });
          return refreshedSnapshot;
        }
        fpChanged = Boolean(fpCheck && fpCheck.fingerprint !== cached.fingerprint);
      }

      const { result, tracker, fingerprint } = await fetchGitHubProjectStatusUncached(
        token,
        authMode,
        cacheKey,
        ownerLoginOverride,
        syncController.signal,
        forceRefresh || fpChanged,
        syncBudget,
      );
      const completedAt = Date.now();
      const ttlMs =
        tracker.remaining !== null && tracker.remaining < 500
          ? LOW_QUOTA_CACHE_TTL_MS
          : CACHE_TTL_MS;

      for (const [k, entry] of responseCache.entries()) {
        if (completedAt - entry.fetchedAtMs > STALE_FALLBACK_MAX_AGE_MS) {
          responseCache.delete(k);
        }
      }
      while (responseCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = responseCache.keys().next().value;
        if (!oldestKey) break;
        responseCache.delete(oldestKey);
      }
      responseCache.set(cacheKey, {
        data: result,
        fingerprint,
        fullFetchedAtMs: completedAt,
        fetchedAtMs: completedAt,
        expiresAt: completedAt + ttlMs,
        isStaleFallback: false,
      });

      return result;
    } catch (err) {
      // Never swallow errors on explicit manual refresh; report the real failure to the user
      if (forceRefresh) {
        throw err;
      }

      const rawStale = responseCache.get(cacheKey);
      const stale = rawStale && hasCurrentSnapshotSchema(rawStale.data) ? rawStale : undefined;
      const isRateLimit = err instanceof GitHubProjectError && err.code === 'RATE_LIMITED';
      const isTransientServer = err instanceof GitHubProjectError && err.status >= 500;

      if (
        (isRateLimit || isTransientServer) &&
        stale &&
        Date.now() - stale.fetchedAtMs < STALE_FALLBACK_MAX_AGE_MS
      ) {
        const resetAtIso =
          (err instanceof GitHubProjectError ? err.resetAt : null) ||
          stale.data.rateLimit?.resetAt ||
          null;
        const resetMs = resetAtIso ? Date.parse(resetAtIso) : NaN;
        const rateBackoffUntil =
          Number.isFinite(resetMs) && resetMs > Date.now()
            ? Math.min(resetMs, Date.now() + 5 * 60_000)
            : Date.now() + LOW_QUOTA_CACHE_TTL_MS;

        const stalePayload: ProjectStatusResponse = {
          ...stale.data,
          schemaVersion: SNAPSHOT_SCHEMA_VERSION,
          lastSuccessfulSyncAt: stale.data.lastSuccessfulSyncAt || stale.data.fetchedAt,
          isStale: true,
          staleReason: err.message,
          rateLimit: {
            limit: stale.data.rateLimit?.limit ?? null,
            remaining: isRateLimit ? 0 : (stale.data.rateLimit?.remaining ?? null),
            used: stale.data.rateLimit?.used ?? null,
            resetAt: resetAtIso,
          },
        };
        stale.data = stalePayload;
        stale.expiresAt = isRateLimit ? rateBackoffUntil : Date.now() + TRANSIENT_ERROR_BACKOFF_MS;
        stale.isStaleFallback = true;
        return stalePayload;
      }
      throw err;
    } finally {
      clearTimeout(overallTimeoutId);
      const current = inFlightRequests.get(cacheKey);
      if (current && current.promise === requestPromise) {
        inFlightRequests.delete(cacheKey);
      }
    }
  })();

  inFlightRequests.set(cacheKey, { promise: requestPromise, startedAtMs: now, forceRefresh });
  return requestPromise;
}
