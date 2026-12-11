import type {
  ActiveMention,
  LinkedPullRequest,
  PendingCategory,
  PendingKind,
  PersonInfo,
  PrReviewSummary,
  ProjectRepo,
  ProjectStatusResponse,
  TaskPrerequisite,
  TrackedItem,
} from '../src/types.ts';
import {
  extractLinkedIssuesFromPrText,
  extractLinkedPrsFromIssueText,
  extractPrerequisitesFromText,
  type ExtractedRawPrerequisite,
  type ParsedGitHubRef,
} from './dependencyParser.ts';

const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql';
const TARGET_PROJECT_TITLE = 'Riton Hackathon ID 2026';
const DEFAULT_OWNER_LOGIN = 'rp194';
const HIDDEN_ACCOUNT_LOGIN = DEFAULT_OWNER_LOGIN.toLowerCase();
const CACHE_TTL_MS = 25_000;
const LOW_QUOTA_CACHE_TTL_MS = 180_000;
const STALE_FALLBACK_MAX_AGE_MS = 4 * 60 * 60 * 1000;
const MIN_FORCE_REFRESH_INTERVAL_MS = 10_000;
const PROJECT_DISCOVERY_TTL_MS = 6 * 60 * 60 * 1000;
const USER_RESOLUTION_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 50;
const MAX_USER_CACHE_ENTRIES = 400;

interface CacheEntry {
  data: ProjectStatusResponse;
  fetchedAtMs: number;
  expiresAt: number;
}

interface ProjectCacheEntry {
  project: RawProjectSummary;
  expiresAt: number;
}

interface ResolvedUserCacheEntry {
  person: PersonInfo | null;
  expiresAt: number;
}

interface ResolvedExternalRefCacheEntry {
  ref: ResolvedExternalRef | null;
  expiresAt: number;
}

interface ResolvedExternalRef {
  id: string;
  kind: 'issue' | 'pull_request';
  number: number;
  title: string;
  url: string | null;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  repoName: string;
  nameWithOwner: string;
}

const EXTERNAL_REF_TTL_MS = 5 * 60 * 1000;
const MAX_EXTERNAL_REF_CACHE_ENTRIES = 300;

const globalCache = globalThis as typeof globalThis & {
  __githubProjectCache?: Map<string, CacheEntry>;
  __githubProjectDiscoveryCache?: Map<string, ProjectCacheEntry>;
  __githubProjectInFlight?: Map<string, Promise<ProjectStatusResponse>>;
  __githubUserResolutionCache?: Map<string, ResolvedUserCacheEntry>;
  __githubExternalRefCache?: Map<string, ResolvedExternalRefCacheEntry>;
};
const responseCache = (globalCache.__githubProjectCache ??= new Map());
const projectDiscoveryCache = (globalCache.__githubProjectDiscoveryCache ??= new Map());
const inFlightRequests = (globalCache.__githubProjectInFlight ??= new Map());
const userResolutionCache = (globalCache.__githubUserResolutionCache ??= new Map());
const externalRefCache = (globalCache.__githubExternalRefCache ??= new Map());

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
    nodes?: Array<{ id: string } | null> | null;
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
        });
      }
    }
  }

  return Array.from(unansweredByPersonId.values()).sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
  );
}

interface RateLimitTracker {
  remaining: number | null;
  resetAt: string | null;
}

function parseResetAtHeader(headerVal: string | null): string | null {
  if (!headerVal) return null;
  const epochSeconds = Number(headerVal);
  if (!Number.isFinite(epochSeconds) || epochSeconds <= 0) return null;
  return new Date(epochSeconds * 1000).toISOString();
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

async function githubGraphQL<T>(
  token: string,
  query: string,
  variables: Record<string, unknown>,
  tracker?: RateLimitTracker,
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25_000);
  let response: Response;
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
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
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
  }

  const remainingHeader = response.headers.get('x-ratelimit-remaining');
  const resetAt = parseResetAtHeader(response.headers.get('x-ratelimit-reset'));
  if (tracker) {
    if (remainingHeader !== null) {
      const parsedRemaining = Number(remainingHeader);
      if (Number.isFinite(parsedRemaining)) {
        tracker.remaining =
          tracker.remaining === null ? parsedRemaining : Math.min(tracker.remaining, parsedRemaining);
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

  if (response.status === 429 || (response.status === 403 && remainingHeader === '0')) {
    throw new GitHubProjectError(
      'RATE_LIMITED',
      buildRateLimitMessage(resetAt),
      429,
      resetAt || undefined,
    );
  }

  if (response.status === 403) {
    throw new GitHubProjectError(
      'FORBIDDEN',
      'دسترسی کافی برای خواندن پروژه گیتهاب وجود ندارد. مطمئن شوید دسترسی read:project و repo فعال است.',
      403,
    );
  }

  const rawText = await response.text();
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

const PROJECT_DETAILS_QUERY = `
${PR_STUB_FRAGMENT}
query ProjectDetails($projectId: ID!, $cursor: String, $includeRepos: Boolean!) {
  node(id: $projectId) {
    ... on ProjectV2 {
      id
      title
      url
      repositories(first: 30) @include(if: $includeRepos) {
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
          pullRequests(first: 20, states: OPEN) {
            nodes {
              id
            }
          }
        }
      }
      items(first: 50, after: $cursor) {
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
                        ...PrStubFields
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
                        ...PrStubFields
                      }
                    }
                  }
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
  return {
    id: stub.id,
    number: stub.number,
    title: stub.title,
    url: sanitizeHttpsUrl(stub.url),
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

  return {
    id: raw.id,
    number: raw.number,
    title: raw.title,
    url: sanitizeHttpsUrl(raw.url),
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

function formatMentionSourceLabel(
  mentions: ActiveMention[],
  issueNumber?: number | null,
): string {
  const prNumbers = Array.from(
    new Set(
      mentions
        .filter((m) => m.source === 'pull_request' && typeof m.prNumber === 'number')
        .map((m) => m.prNumber as number),
    ),
  );
  const hasIssueMention = mentions.some((m) => m.source === 'issue');

  if (prNumbers.length > 0 && hasIssueMention) {
    const prText = prNumbers.map((n) => `#${n}`).join('، ');
    return `در کامنت ایشو و PR ${prText}`;
  }
  if (prNumbers.length > 0) {
    const prText = prNumbers.map((n) => `#${n}`).join('، ');
    return `در کامنت PR ${prText}`;
  }
  if (hasIssueMention) {
    return issueNumber ? `در کامنت ایشو #${issueNumber}` : 'در کامنت ایشو';
  }
  return 'در کامنت';
}

function classifyActiveItem(params: {
  isClosedOrDone: boolean;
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
  waitingSince: string;
} {
  const {
    isClosedOrDone,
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
    const sourceLabel = formatMentionSourceLabel(mentions, issueNumber);
    const mentionedNames = mentionedPeople.map((p) => p.displayName).join('، ');
    const mentionerNames = mentioners.map((p) => p.displayName).join('، ');
    const byPart = mentionerNames ? ` توسط ${mentionerNames}` : '';
    const requestersWaiting = excludeSelf([...mentioners, ...baseRequesters], mentionedPeople);
    const latestAt = mentions[0]?.at || fallbackUpdatedAt;

    return {
      pendingKind: 'mentioned_awaiting_response' as const,
      pendingCategory: category,
      waitingOn: mentionedPeople,
      requestersWaiting,
      requestedBy: mentioners,
      waitingSummary: `منشن${byPart} ${sourceLabel} · منتظر پاسخ ${mentionedNames}`,
      requesterContext: `پس از منشن ${sourceLabel}، منتظر پاسخ ${mentionedNames}`,
      activeMentions: unansweredMentions,
      waitingSince: latestAt,
    };
  };

  const openPrs = linkedPrs.filter((pr) => pr.state === 'OPEN');
  const readyPrs = openPrs.filter((pr) => !pr.isDraft);
  const draftPrs = openPrs.filter((pr) => pr.isDraft);

  if (readyPrs.length > 0) {
    // Helper: non-author reviewers who commented AFTER the PR's latest commit & author's latest reply
    const getUnansweredCommenters = (pr: LinkedPullRequest): { commenters: PersonInfo[]; latestAt: string } => {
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

    // 1. Check reviewers explicitly requested who haven't commented after latest commit yet
    const pendingReviewersByPr = readyPrs.map((pr) => {
      const { commenters } = getUnansweredCommenters(pr);
      const commentedIds = new Set(commenters.map((c) => c.id));
      const stillPending = pr.requestedReviewers.filter((r) => !commentedIds.has(r.id));
      return { pr, stillPending };
    });

    const prsAwaitingReview = pendingReviewersByPr.filter((x) => x.stillPending.length > 0);
    if (prsAwaitingReview.length > 0) {
      const reviewers = dedupePeople(prsAwaitingReview.flatMap((x) => x.stillPending));
      const reviewerIds = new Set(reviewers.map((r) => r.id));
      const extraMentions = unansweredMentions.filter((m) => !reviewerIds.has(m.mentioned.id));
      const extraMentioned = dedupePeople(extraMentions.map((m) => m.mentioned));
      const waitingOn = dedupePeople([...reviewers, ...extraMentioned]);

      const primaryPr = prsAwaitingReview[0].pr;
      const prNums = prsAwaitingReview.map((x) => `#${x.pr.number}`).join('، ');
      const authorSuffix = primaryPr.author ? ` از ${primaryPr.author.displayName}` : '';
      const reviewerNames = reviewers.map((r) => r.displayName).join('، ');
      const extraMentionedNames = extraMentioned.map((p) => p.displayName).join('، ');
      const mentionSuffix = extraMentioned.length > 0 ? ` · منشن برای ${extraMentionedNames}` : '';
      const mentionContextSuffix =
        extraMentioned.length > 0 ? ` و منتظر پاسخ ${extraMentionedNames} به منشن` : '';

      const requestersWaiting = excludeSelf(
        [
          ...prsAwaitingReview.map((x) => x.pr.author),
          ...assignees,
          issueAuthor,
          ...extraMentions.map((m) => m.mentionedBy),
        ],
        waitingOn,
      );
      return {
        pendingKind: 'code_review',
        pendingCategory: 'code_review',
        waitingOn,
        requestersWaiting,
        requestedBy: [],
        waitingSummary: `منتظر Code Review روی PR ${prNums}${authorSuffix}${mentionSuffix}`,
        requesterContext: `PR ${prNums} منتظر Code Review از ${reviewerNames} است${mentionContextSuffix}`,
        activeMentions: unansweredMentions,
        waitingSince: primaryPr.updatedAt || fallbackUpdatedAt,
      };
    }

    // 2. Changes Requested -> PR author must fix; reviewer who requested changes is waiting on PR author
    const prsWithChangesRequested = readyPrs.filter(
      (pr) =>
        pr.reviewDecision === 'CHANGES_REQUESTED' ||
        pr.reviews.some(
          (rev) => rev.state === 'CHANGES_REQUESTED' && rev.reviewer?.id !== pr.author?.id,
        ),
    );
    if (prsWithChangesRequested.length > 0) {
      const authors = dedupePeople([
        ...prsWithChangesRequested.map((pr) => pr.author),
        ...assignees,
      ]);
      const requesters = dedupePeople(
        prsWithChangesRequested.flatMap((pr) =>
          pr.reviews
            .filter((rev) => rev.state === 'CHANGES_REQUESTED' && rev.reviewer?.id !== pr.author?.id)
            .map((rev) => rev.reviewer),
        ),
      );

      const authorIds = new Set(authors.map((a) => a.id));
      const extraMentions = unansweredMentions.filter((m) => !authorIds.has(m.mentioned.id));
      // If the PR author/assignee explicitly mentioned someone else for input/unblocking, hand focus to the mentioned person
      if (
        extraMentions.length > 0 &&
        extraMentions.some((m) => m.mentionedBy && authorIds.has(m.mentionedBy.id))
      ) {
        return buildMentionClassification(
          extraMentions,
          [...authors, ...requesters, issueAuthor],
          'code_review',
        );
      }

      const extraMentioned = dedupePeople(extraMentions.map((m) => m.mentioned));
      const waitingOn = dedupePeople([...authors, ...extraMentioned]);
      const prNums = prsWithChangesRequested.map((pr) => `#${pr.number}`).join('، ');
      const authorNames = authors.map((a) => a.displayName).join('، ');
      const extraMentionedNames = extraMentioned.map((p) => p.displayName).join('، ');
      const reqByText =
        requesters.length > 0 ? ` (درخواست ${requesters.map((r) => r.displayName).join('، ')})` : '';
      const mentionSuffix = extraMentioned.length > 0 ? ` · منشن برای ${extraMentionedNames}` : '';
      const requestersWaiting = excludeSelf(
        [...requesters, issueAuthor, ...extraMentions.map((m) => m.mentionedBy)],
        waitingOn,
      );
      return {
        pendingKind: 'changes_requested',
        pendingCategory: 'implementation',
        waitingOn,
        requestersWaiting,
        requestedBy: requesters,
        waitingSummary: `نیاز به اصلاح کد روی PR ${prNums}${reqByText}${mentionSuffix}`,
        requesterContext: `پس از درخواست اصلاح، منتظر اقدام بعدی ${authorNames} روی PR ${prNums}${
          extraMentioned.length > 0 ? ` و پاسخ ${extraMentionedNames} به منشن` : ''
        }`,
        activeMentions: unansweredMentions,
        waitingSince: prsWithChangesRequested[0].updatedAt || fallbackUpdatedAt,
      };
    }

    // 3. Approved -> PR author must Merge; reviewer who approved is waiting on PR author's next action
    const approvedPrs = readyPrs.filter(
      (pr) =>
        pr.reviewDecision === 'APPROVED' ||
        (pr.reviews.some((rev) => rev.state === 'APPROVED' && rev.reviewer?.id !== pr.author?.id) &&
          !pr.reviews.some((rev) => rev.state === 'CHANGES_REQUESTED')),
    );
    if (approvedPrs.length > 0) {
      const primaryPr = approvedPrs[0];
      const mergers = dedupePeople([
        ...approvedPrs.map((pr) => pr.author),
        ...assignees,
      ]);
      const approvers = dedupePeople(
        approvedPrs.flatMap((pr) =>
          pr.reviews
            .filter((rev) => rev.state === 'APPROVED' && rev.reviewer?.id !== pr.author?.id)
            .map((rev) => rev.reviewer),
        ),
      );

      const mergerIds = new Set(mergers.map((m) => m.id));
      const extraMentions = unansweredMentions.filter((m) => !mergerIds.has(m.mentioned.id));
      const latestApprovalMs = approvedPrs.reduce((max, pr) => {
        for (const rev of pr.reviews) {
          if (rev.state === 'APPROVED' && rev.reviewer?.id !== pr.author?.id) {
            const ms = new Date(rev.submittedAt).getTime();
            if (Number.isFinite(ms) && ms > max) max = ms;
          }
        }
        return max;
      }, 0);

      // If someone mentioned another person AFTER the approval, surface the mention directly
      const postApprovalMentions = extraMentions.filter(
        (m) => new Date(m.at).getTime() >= latestApprovalMs,
      );
      if (postApprovalMentions.length > 0) {
        return buildMentionClassification(
          postApprovalMentions,
          [...mergers, ...approvers, issueAuthor],
          'code_review',
        );
      }

      const extraMentioned = dedupePeople(extraMentions.map((m) => m.mentioned));
      const waitingOn = dedupePeople([...mergers, ...extraMentioned]);
      const prNums = approvedPrs.map((pr) => `#${pr.number}`).join('، ');
      const mergerNames = mergers.map((m) => m.displayName).join('، ');
      const extraMentionedNames = extraMentioned.map((p) => p.displayName).join('، ');
      const approvedText =
        approvers.length > 0 ? `تایید شده توسط ${approvers.map((a) => a.displayName).join('، ')} · ` : '';
      const mentionSuffix = extraMentioned.length > 0 ? ` · منشن برای ${extraMentionedNames}` : '';
      const requestersWaiting = excludeSelf(
        [...approvers, issueAuthor, ...extraMentions.map((m) => m.mentionedBy)],
        waitingOn,
      );
      return {
        pendingKind: 'ready_to_merge',
        pendingCategory: 'code_review',
        waitingOn,
        requestersWaiting,
        requestedBy: approvers,
        waitingSummary: `${approvedText}منتظر Merge توسط ${mergerNames} برای PR ${prNums}${mentionSuffix}`,
        requesterContext: `پس از Approve، منتظر اقدام بعدی (Merge) از ${mergerNames} روی PR ${prNums}${
          extraMentioned.length > 0 ? ` و پاسخ ${extraMentionedNames} به منشن` : ''
        }`,
        activeMentions: unansweredMentions,
        waitingSince: primaryPr.updatedAt || fallbackUpdatedAt,
      };
    }

    // 4. Explicit unanswered @mention in a PR or linked Issue comment -> waiting on the mentioned person(s)
    if (unansweredMentions.length > 0) {
      const hasPrMention = unansweredMentions.some((m) => m.source === 'pull_request');
      return buildMentionClassification(
        unansweredMentions,
        [...readyPrs.map((pr) => pr.author), ...assignees, issueAuthor],
        hasPrMention ? 'code_review' : 'implementation',
      );
    }

    // 4b. Reviewer left a COMMENTED review / comment after latest commit -> PR author must take next action; reviewer is waiting!
    const commentedPrs = readyPrs
      .map((pr) => ({ pr, ...getUnansweredCommenters(pr) }))
      .filter((x) => x.commenters.length > 0);
    if (commentedPrs.length > 0) {
      const primary = commentedPrs[0];
      const authors = dedupePeople([
        ...commentedPrs.map((x) => x.pr.author),
        ...assignees,
      ]);
      const commenters = dedupePeople(commentedPrs.flatMap((x) => x.commenters));
      const prNums = commentedPrs.map((x) => `#${x.pr.number}`).join('، ');
      const authorNames = authors.map((a) => a.displayName).join('، ');
      const commenterNames = commenters.map((c) => c.displayName).join('، ');
      const requestersWaiting = excludeSelf([...commenters, issueAuthor], authors);
      return {
        pendingKind: 'commented_awaiting_author',
        pendingCategory: 'implementation',
        waitingOn: authors,
        requestersWaiting,
        requestedBy: commenters,
        waitingSummary: `کامنت از ${commenterNames} روی PR ${prNums} · منتظر اقدام بعدی ${authorNames}`,
        requesterContext: `پس از ثبت کامنت، منتظر اقدام بعدی ${authorNames} روی PR ${prNums}`,
        activeMentions: [],
        waitingSince: primary.latestAt || fallbackUpdatedAt,
      };
    }

    // 4.5 Previous reviewer commented and PR author already responded/pushed -> back to that reviewer for Code Review
    const previousReviewers = dedupePeople(
      readyPrs.flatMap((pr) =>
        pr.reviews
          .filter((rev) => rev.state === 'COMMENTED' && rev.reviewer && rev.reviewer.id !== pr.author?.id)
          .map((rev) => rev.reviewer),
      ),
    );
    if (previousReviewers.length > 0) {
      const primaryPr = readyPrs[0];
      const reviewerNames = previousReviewers.map((r) => r.displayName).join('، ');
      const authorSuffix = primaryPr.author ? ` از ${primaryPr.author.displayName}` : '';
      const requestersWaiting = excludeSelf(
        [...readyPrs.map((pr) => pr.author), ...assignees, issueAuthor],
        previousReviewers,
      );
      return {
        pendingKind: 'code_review',
        pendingCategory: 'code_review',
        waitingOn: previousReviewers,
        requestersWaiting,
        requestedBy: [],
        waitingSummary: `پاسخ ثبت شده · منتظر ادامه Code Review روی PR #${primaryPr.number}${authorSuffix}`,
        requesterContext: `PR #${primaryPr.number} پس از پاسخ، منتظر ادامه Code Review از ${reviewerNames} است`,
        activeMentions: [],
        waitingSince: primaryPr.updatedAt || fallbackUpdatedAt,
      };
    }

    // 5. Open ready PR with no reviewer requested and no review yet
    const primaryPr = readyPrs[0];
    const authorSuffix = primaryPr.author ? ` از ${primaryPr.author.displayName}` : '';
    const requestersWaiting = dedupePeople([
      ...readyPrs.map((pr) => pr.author),
      ...assignees,
      issueAuthor,
    ]);
    return {
      pendingKind: 'unassigned_review',
      pendingCategory: 'code_review',
      waitingOn: [],
      requestersWaiting,
      requestedBy: [],
      waitingSummary: `PR #${primaryPr.number}${authorSuffix} آماده بررسی است اما هنوز Reviewer تعیین نشده`,
      requesterContext: `PR #${primaryPr.number} منتظر تعیین Reviewer برای Code Review است`,
      activeMentions: [],
      waitingSince: primaryPr.updatedAt || fallbackUpdatedAt,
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
      waitingSince: fallbackUpdatedAt,
    };
  }

  const implementers = dedupePeople([
    ...assignees,
    ...draftPrs.map((pr) => pr.author),
  ]);

  if (implementers.length > 0) {
    const implNames = implementers.map((i) => i.displayName).join('، ');
    const draftNote =
      draftPrs.length > 0
        ? `در حال پیاده‌سازی · Draft PR #${draftPrs[0].number}`
        : projectStatus
          ? `منتظر پیاده‌سازی · ${projectStatus}`
          : 'منتظر پیاده‌سازی و ارسال PR';
    const requestersWaiting = excludeSelf([issueAuthor], implementers);
    return {
      pendingKind: 'implementation',
      pendingCategory: 'implementation',
      waitingOn: implementers,
      requestersWaiting,
      requestedBy: [],
      waitingSummary: draftNote,
      requesterContext: `ایشو منتظر پیاده‌سازی و ارسال PR توسط ${implNames} است`,
      activeMentions: [],
      waitingSince: draftPrs[0]?.updatedAt || fallbackUpdatedAt,
    };
  }

  if (isBacklogStatus(projectStatus)) {
    return {
      pendingKind: 'backlog',
      pendingCategory: 'backlog',
      waitingOn: [],
      requestersWaiting: dedupePeople([issueAuthor]),
      requestedBy: [],
      waitingSummary: `در صف ${projectStatus} · هنوز به فردی واگذار نشده`,
      requesterContext: `ایشو در صف ${projectStatus} منتظر واگذاری به مسئول پیاده‌سازی است`,
      activeMentions: [],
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
): Promise<Map<string, RawPrNode>> {
  const result = new Map<string, RawPrNode>();
  const uniqueIds = Array.from(new Set(ids)).filter(Boolean);
  const BATCH_SIZE = 25;

  for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + BATCH_SIZE);
    const data = await githubGraphQL<PullRequestsByIdsData>(
      token,
      FETCH_PRS_BY_IDS_QUERY,
      { ids: batch },
      tracker,
    );
    for (const node of data.nodes || []) {
      if (node && node.id && node.__typename === 'PullRequest') {
        result.set(node.id, node);
      }
    }
  }

  return result;
}

async function resolveUnknownMentionedUsers(
  token: string,
  logins: string[],
  knownUsersByLogin: Map<string, PersonInfo>,
  tracker?: RateLimitTracker,
): Promise<void> {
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

  if (toQuery.length === 0) return;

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
  } catch {
    // Gracefully skip unknown mention resolution on transient GraphQL errors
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
  tracker?: RateLimitTracker,
): Promise<Map<string, RawBlockedByIssueNode[]>> {
  const result = new Map<string, RawBlockedByIssueNode[]>();
  const uniqueIds = Array.from(new Set(issueIds)).filter(Boolean);
  if (uniqueIds.length === 0) return result;

  const BATCH_SIZE = 25;
  for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + BATCH_SIZE);
    try {
      const data = await githubGraphQL<{
        nodes?: Array<{
          __typename?: string;
          id?: string;
          blockedBy?: { nodes?: Array<RawBlockedByIssueNode | null> | null } | null;
        } | null> | null;
      }>(token, FETCH_NATIVE_BLOCKED_BY_QUERY, { ids: batch }, tracker);

      for (const node of data.nodes || []) {
        if (!node || node.__typename !== 'Issue' || !node.id) continue;
        const blockers = (node.blockedBy?.nodes || []).filter(
          (b): b is RawBlockedByIssueNode => Boolean(b?.id && typeof b.number === 'number'),
        );
        if (blockers.length > 0) {
          result.set(node.id, blockers);
        }
      }
    } catch {
      // Gracefully skip if GitHub GraphQL schema/scopes do not expose blockedBy
      break;
    }
  }

  return result;
}

async function resolveExternalRefs(
  token: string,
  targets: Array<{ owner: string; repoName: string; number: number }>,
  tracker?: RateLimitTracker,
): Promise<Map<string, ResolvedExternalRef>> {
  const resolvedMap = new Map<string, ResolvedExternalRef>();
  const now = Date.now();
  const toQuery: Array<{ key: string; owner: string; repoName: string; number: number }> = [];
  const seenKeys = new Set<string>();

  for (const t of targets) {
    const owner = t.owner.trim();
    const repoName = t.repoName.trim();
    if (!owner || !repoName || !Number.isFinite(t.number) || t.number <= 0) continue;
    const key = `${owner.toLowerCase()}/${repoName.toLowerCase()}#${t.number}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const cached = externalRefCache.get(key);
    if (cached && cached.expiresAt > now) {
      if (cached.ref) resolvedMap.set(key, cached.ref);
      continue;
    }
    toQuery.push({ key, owner, repoName, number: t.number });
    if (toQuery.length >= 25) break;
  }

  if (toQuery.length === 0) return resolvedMap;

  const varDefs = toQuery
    .map((_, idx) => `$o${idx}: String!, $r${idx}: String!, $n${idx}: Int!`)
    .join(', ');
  const fields = toQuery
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
  toQuery.forEach((entry, idx) => {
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
    >(token, query, variables, tracker);

    const expiresAt = Date.now() + EXTERNAL_REF_TTL_MS;
    for (let idx = 0; idx < toQuery.length; idx += 1) {
      const entry = toQuery[idx];
      const repoRes = data?.[`q${idx}`];
      const node = repoRes?.issueOrPullRequest;
      let resolved: ResolvedExternalRef | null = null;
      if (
        node &&
        node.id &&
        typeof node.number === 'number' &&
        node.title &&
        (node.__typename === 'Issue' || node.__typename === 'PullRequest')
      ) {
        resolved = {
          id: node.id,
          kind: node.__typename === 'PullRequest' ? 'pull_request' : 'issue',
          number: node.number,
          title: node.title,
          url: sanitizeHttpsUrl(node.url),
          state: node.state || 'OPEN',
          repoName: repoRes?.name || entry.repoName,
          nameWithOwner: repoRes?.nameWithOwner || `${entry.owner}/${entry.repoName}`,
        };
      }
      if (externalRefCache.size >= MAX_EXTERNAL_REF_CACHE_ENTRIES) {
        const oldestKey = externalRefCache.keys().next().value;
        if (oldestKey) externalRefCache.delete(oldestKey);
      }
      externalRefCache.set(entry.key, { ref: resolved, expiresAt });
      if (resolved) resolvedMap.set(entry.key, resolved);
    }
  } catch {
    // Gracefully skip external ref resolution on GraphQL errors
  }

  return resolvedMap;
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

interface RepoMeta {
  id: string;
  name: string;
  nameWithOwner: string | null;
  owner: string | null;
}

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
            owner,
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
      }),
    );
  }

  return collected;
}

async function fetchGitHubProjectStatusUncached(
  token: string,
  authMode: 'token' | 'oauth',
  cacheKey: string,
  ownerLoginOverride?: string,
): Promise<{ result: ProjectStatusResponse; tracker: RateLimitTracker }> {
  const tracker: RateLimitTracker = { remaining: null, resetAt: null };
  const targetProject = await findTargetProject(token, cacheKey, ownerLoginOverride, tracker);

  const repoMap = new Map<string, ProjectRepo>();
  const repoMetaById = new Map<string, RepoMeta>();
  const repoMetaByName = new Map<string, RepoMeta>();
  const repoMetaByFullName = new Map<string, RepoMeta>();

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
    const existingMeta = repoMetaById.get(raw.id);
    if (!existingMeta || (!existingMeta.nameWithOwner && meta.nameWithOwner)) {
      repoMetaById.set(raw.id, meta);
      repoMetaByName.set(raw.name.toLowerCase(), meta);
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
  let cursor: string | null = null;
  let pagesFetched = 0;

  while (pagesFetched < 5) {
    const page: ProjectDetailsPage = await githubGraphQL<ProjectDetailsPage>(
      token,
      PROJECT_DETAILS_QUERY,
      { projectId: targetProject.id, cursor, includeRepos: pagesFetched === 0 },
      tracker,
    );

    const projectNode = page.node;
    if (!projectNode) break;

    if (pagesFetched === 0) {
      for (const repoNode of projectNode.repositories?.nodes || []) {
        if (!repoNode) continue;
        registerRepo(repoNode);
        for (const prRef of repoNode.pullRequests?.nodes || []) {
          if (prRef?.id) repoOpenPrIds.push(prRef.id);
        }
      }
    }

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

  // Register repositories from project items too so all nameWithOwner mappings exist early
  for (const item of rawItems) {
    const content = item.content;
    if (!content) continue;
    if (content.__typename === 'Issue' || content.__typename === 'PullRequest') {
      registerRepo(content.repository);
    }
  }

  // Collect all unique OPEN PR IDs that need full review/commit/body/closing-ref details
  const prIdsToEnrich = new Set<string>(repoOpenPrIds);
  const openIssueContentIdsForBlockedBy: string[] = [];
  for (const item of rawItems) {
    const content = item.content;
    if (!content) continue;
    if (content.__typename === 'PullRequest') {
      if (content.state === 'OPEN') prIdsToEnrich.add(content.id);
    } else if (content.__typename === 'Issue') {
      const { status } = extractProjectFields(item);
      if (content.state === 'CLOSED' || isDoneStatus(status)) continue;
      openIssueContentIdsForBlockedBy.push(content.id);
      for (const ev of content.timelineItems?.nodes || []) {
        if (!ev) continue;
        if (
          ev.__typename === 'ConnectedEvent' &&
          ev.subject?.__typename === 'PullRequest' &&
          ev.subject.state === 'OPEN'
        ) {
          prIdsToEnrich.add(ev.subject.id);
        } else if (
          ev.__typename === 'CrossReferencedEvent' &&
          ev.source?.__typename === 'PullRequest' &&
          ev.source.state === 'OPEN'
        ) {
          prIdsToEnrich.add(ev.source.id);
        }
      }
    }
  }

  const [fullPrById, nativeBlockedByMap] = await Promise.all([
    fetchFullPullRequestsByIds(token, Array.from(prIdsToEnrich), tracker),
    fetchNativeBlockedBy(token, openIssueContentIdsForBlockedBy, tracker),
  ]);

  const allRepoOpenPrs: RawPrNode[] = [];
  for (const prId of repoOpenPrIds) {
    const fullPr = fullPrById.get(prId);
    if (fullPr) allRepoOpenPrs.push(fullPr);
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

  if (mentionedLoginsToResolve.size > 0) {
    await resolveUnknownMentionedUsers(
      token,
      Array.from(mentionedLoginsToResolve),
      knownUsersByLogin,
      tracker,
    );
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

  const resolveRepoForRef = (ref: ParsedGitHubRef, defaultRepoId: string): RepoMeta | null => {
    if (ref.owner && ref.repoName) {
      const fullKey = `${ref.owner}/${ref.repoName}`.toLowerCase();
      const known = repoMetaByFullName.get(fullKey);
      if (known) return known;
      return {
        id: '',
        name: ref.repoName,
        nameWithOwner: `${ref.owner}/${ref.repoName}`,
        owner: ref.owner,
      };
    }
    if (ref.repoName) {
      return repoMetaByName.get(ref.repoName.toLowerCase()) || null;
    }
    return repoMetaById.get(defaultRepoId) || null;
  };

  const resolveProjectIssueId = (ref: ParsedGitHubRef, defaultRepoId: string): string | null => {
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
    return issueIdByRepoKeyAndNum.get(`name:${repoMeta.name.toLowerCase()}#${ref.number}`) || null;
  };

  const resolveKnownPrId = (ref: ParsedGitHubRef, defaultRepoId: string): string | null => {
    const repoMeta = resolveRepoForRef(ref, defaultRepoId);
    if (!repoMeta) return null;
    if (repoMeta.id) {
      const direct = prIdByRepoKeyAndNum.get(`${repoMeta.id}#${ref.number}`);
      if (direct) return direct;
    }
    if (repoMeta.nameWithOwner) {
      const byFull = prIdByRepoKeyAndNum.get(
        `full:${repoMeta.nameWithOwner.toLowerCase()}#${ref.number}`,
      );
      if (byFull) return byFull;
    }
    return prIdByRepoKeyAndNum.get(`name:${repoMeta.name.toLowerCase()}#${ref.number}`) || null;
  };

  for (const item of rawItems) {
    if (item.content?.__typename === 'Issue') {
      allIssueIdsInProject.add(item.content.id);
      indexRepoKey(
        issueIdByRepoKeyAndNum,
        item.content.repository,
        item.content.number,
        item.content.id,
      );
      const { status } = extractProjectFields(item);
      if (item.content.state === 'OPEN' && !isDoneStatus(status)) {
        openIssueIdsInProject.add(item.content.id);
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
  }

  // Link PRs to Issues via: (1) GitHub native closingIssuesReferences, (2) PR description/title/author comments/branch, (3) Issue description/comments
  const closingPrsByIssueId = new Map<string, LinkedPullRequest[]>();
  const descriptionLinkedPrsByIssueId = new Map<string, LinkedPullRequest[]>();
  const indexedClosingPrIds = new Set<string>();

  for (const prNode of fullPrById.values()) {
    if (indexedClosingPrIds.has(prNode.id)) continue;
    indexedClosingPrIds.add(prNode.id);
    const normalized = normalizePr(prNode);

    const nativeLinkedIssueIds = new Set<string>();
    for (const ref of prNode.closingIssuesReferences?.nodes || []) {
      if (ref?.id && allIssueIdsInProject.has(ref.id)) {
        nativeLinkedIssueIds.add(ref.id);
        const list = closingPrsByIssueId.get(ref.id) || [];
        list.push({ ...normalized, linkSource: 'github' });
        closingPrsByIssueId.set(ref.id, list);
      }
    }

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

    const prRepoId = prNode.repository?.id || '';
    for (const ref of descRefs) {
      const targetIssueId = resolveProjectIssueId(ref, prRepoId);
      if (!targetIssueId || nativeLinkedIssueIds.has(targetIssueId)) continue;
      const list = descriptionLinkedPrsByIssueId.get(targetIssueId) || [];
      if (!list.some((existing) => existing.id === prNode.id)) {
        list.push({ ...normalized, linkSource: 'description' });
        descriptionLinkedPrsByIssueId.set(targetIssueId, list);
      }
    }
  }

  // Also detect PR links pasted in Issue description or Issue comments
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
      const list = descriptionLinkedPrsByIssueId.get(issue.id) || [];
      if (!list.some((existing) => existing.id === fullPr.id)) {
        list.push({ ...normalizePr(fullPr), linkSource: 'description' });
        descriptionLinkedPrsByIssueId.set(issue.id, list);
      }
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

    for (const ev of content.timelineItems?.nodes || []) {
      if (!ev) continue;
      if (ev.__typename === 'ConnectedEvent' && ev.subject?.__typename === 'PullRequest') {
        explicitlyDisconnectedPrIds.delete(ev.subject.id);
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
        const fullPr = fullPrById.get(ev.source.id);
        const closingRefsCount = fullPr?.closingIssuesReferences?.nodes?.length || 0;
        const isSameRepoOpenDraft =
          isActiveIssue &&
          ev.source.state === 'OPEN' &&
          ev.source.isDraft &&
          ev.source.repository?.id === content.repository?.id &&
          closingRefsCount === 0;
        if (ev.willCloseTarget === true || isSameRepoOpenDraft) {
          connectedPrMap.set(ev.source.id, {
            ...(fullPr ? normalizePr(fullPr) : normalizePrStub(ev.source)),
            linkSource: 'github',
          });
        }
      }
    }

    for (const pr of closingPrsByIssueId.get(content.id) || []) {
      connectedPrMap.set(pr.id, pr);
    }

    for (const pr of descriptionLinkedPrsByIssueId.get(content.id) || []) {
      if (explicitlyDisconnectedPrIds.has(pr.id)) continue;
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
    const classification = classifyActiveItem({
      isClosedOrDone,
      assignees,
      issueAuthor,
      issueNumber: content.number,
      linkedPrs,
      unansweredMentions,
      projectStatus,
      fallbackUpdatedAt: content.updatedAt || item.updatedAt,
    });

    // Collect prerequisites from native blockedBy, project fields, issue body, issue comments, and all linked PRs (including code reviews!)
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

    rawPrerequisitesByItemId.set(item.id, rawPrereqs);

    trackedItems.push({
      id: item.id,
      kind: 'issue',
      number: content.number,
      title: content.title,
      url: sanitizeHttpsUrl(content.url),
      repoId: repo.id,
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

    const classification = classifyActiveItem({
      isClosedOrDone,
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
      url: sanitizeHttpsUrl(content.url),
      repoId: repo.id,
      repoName: repo.name,
      projectStatus,
      priority,
      labels: [],
      assignees,
      author: normalizedPr.author,
      linkedPrs: [normalizedPr],
      prerequisites: [],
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
      repoName: repo.name,
      projectStatus,
      priority,
      labels: [],
      assignees,
      author: null,
      linkedPrs: [],
      prerequisites: [],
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
      repoName: repo.name,
      projectStatus: normalizedPr.isDraft ? 'Draft PR' : 'Open PR',
      priority: null,
      labels: [],
      assignees,
      author: normalizedPr.author,
      linkedPrs: [normalizedPr],
      prerequisites: [],
      ...classification,
      createdAt: prNode.createdAt,
      updatedAt: prNode.updatedAt,
    });
  }

  // Pass 2: Resolve all referenced prerequisites against project items, fetched PRs, and external GitHub refs
  const trackedItemByRepoAndNum = new Map<string, TrackedItem>();
  for (const item of trackedItems) {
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

  const findTrackedItemForRef = (ref: ParsedGitHubRef, defaultRepoId: string): TrackedItem | null => {
    const repoMeta = resolveRepoForRef(ref, defaultRepoId);
    if (!repoMeta) return null;
    if (repoMeta.id) {
      const direct = trackedItemByRepoAndNum.get(`${repoMeta.id}#${ref.number}`);
      if (direct) return direct;
    }
    if (repoMeta.nameWithOwner) {
      const byFull = trackedItemByRepoAndNum.get(
        `full:${repoMeta.nameWithOwner.toLowerCase()}#${ref.number}`,
      );
      if (byFull) return byFull;
    }
    return trackedItemByRepoAndNum.get(`name:${repoMeta.name.toLowerCase()}#${ref.number}`) || null;
  };

  // Collect external refs not already present in trackedItems or fullPrById
  const externalLookupTargets: Array<{ owner: string; repoName: string; number: number }> = [];
  for (const item of trackedItems) {
    const raws = rawPrerequisitesByItemId.get(item.id) || [];
    for (const raw of raws) {
      if (!raw.ref) continue;
      if (findTrackedItemForRef(raw.ref, item.repoId)) continue;
      if (resolveKnownPrId(raw.ref, item.repoId)) continue;
      const repoMeta = resolveRepoForRef(raw.ref, item.repoId);
      if (repoMeta?.owner && repoMeta.name) {
        externalLookupTargets.push({
          owner: repoMeta.owner,
          repoName: repoMeta.name,
          number: raw.ref.number,
        });
      }
    }
  }

  const resolvedExternalRefs = await resolveExternalRefs(token, externalLookupTargets, tracker);

  const sourcePriority = (src: TaskPrerequisite['source']): number => {
    switch (src) {
      case 'github_blocked_by':
        return 6;
      case 'code_review':
        return 5;
      case 'pr_stack':
        return 4;
      case 'project_field':
        return 3;
      case 'issue_body':
        return 2;
      case 'pr_body':
        return 2;
      case 'issue_comment':
        return 1;
    }
  };

  const statusRank = (status: TaskPrerequisite['status']): number => {
    if (status === 'open') return 0;
    if (status === 'unknown') return 1;
    return 2;
  };

  for (const item of trackedItems) {
    const raws = rawPrerequisitesByItemId.get(item.id) || [];
    if (raws.length === 0) continue;

    const linkedPrNumberSet = new Set(
      item.linkedPrs.map((pr) => `${(pr.repoName || item.repoName).toLowerCase()}#${pr.number}`),
    );
    const deduped = new Map<string, TaskPrerequisite>();

    for (const raw of raws) {
      if (raw.ref) {
        const repoMeta = resolveRepoForRef(raw.ref, item.repoId);
        // Ignore unresolvable cross-repo shorthand like "foo#12" where foo is not a known repo
        if (!repoMeta && raw.ref.repoName && !raw.ref.owner) continue;

        const targetRepoName = repoMeta?.name || raw.ref.repoName || item.repoName;
        const targetRepoLower = targetRepoName.toLowerCase();

        // Skip self-reference to this item or to an implementing PR already attached to this item
        if (
          item.number !== null &&
          raw.ref.number === item.number &&
          targetRepoLower === item.repoName.toLowerCase()
        ) {
          continue;
        }
        if (linkedPrNumberSet.has(`${targetRepoLower}#${raw.ref.number}`)) {
          continue;
        }

        const matchedTracked = findTrackedItemForRef(raw.ref, item.repoId);
        const matchedPrId = !matchedTracked ? resolveKnownPrId(raw.ref, item.repoId) : null;
        const matchedPr = matchedPrId ? fullPrById.get(matchedPrId) || null : null;
        const extKey =
          repoMeta?.owner && targetRepoName
            ? `${repoMeta.owner.toLowerCase()}/${targetRepoLower}#${raw.ref.number}`
            : null;
        const matchedExternal =
          !matchedTracked && !matchedPr && extKey ? resolvedExternalRefs.get(extKey) || null : null;

        let refType: 'issue' | 'pull_request' =
          raw.ref.kind === 'pull_request' ? 'pull_request' : 'issue';
        let label = raw.textLabel || `${refType === 'pull_request' ? 'PR ' : ''}#${raw.ref.number}`;
        let refUrl = sanitizeHttpsUrl(raw.ref.rawUrl);
        let status: TaskPrerequisite['status'] = raw.statusHint;
        let linkedItemId: string | null = null;
        let resolvedRepoName = targetRepoName;

        if (matchedTracked) {
          refType = matchedTracked.kind === 'pull_request' ? 'pull_request' : 'issue';
          label = matchedTracked.title;
          refUrl = matchedTracked.url;
          status = matchedTracked.pendingKind === 'completed' ? 'done' : 'open';
          linkedItemId = matchedTracked.id;
          resolvedRepoName = matchedTracked.repoName;
        } else if (matchedPr) {
          refType = 'pull_request';
          label = matchedPr.title;
          refUrl = sanitizeHttpsUrl(matchedPr.url);
          status = matchedPr.state === 'OPEN' ? 'open' : 'done';
          resolvedRepoName = matchedPr.repository?.name || targetRepoName;
        } else if (matchedExternal) {
          refType = matchedExternal.kind;
          label = matchedExternal.title;
          refUrl = matchedExternal.url;
          status = matchedExternal.state === 'OPEN' ? 'open' : 'done';
          resolvedRepoName = matchedExternal.repoName;
        } else if (repoMeta?.nameWithOwner && !refUrl) {
          const seg = refType === 'pull_request' ? 'pull' : 'issues';
          refUrl = sanitizeHttpsUrl(
            `https://github.com/${repoMeta.nameWithOwner}/${seg}/${raw.ref.number}`,
          );
        }

        const key = `ref:${resolvedRepoName.toLowerCase()}#${raw.ref.number}`;
        const candidate: TaskPrerequisite = {
          id: `${item.id}:${key}`,
          label,
          refType,
          refNumber: raw.ref.number,
          refRepoName: resolvedRepoName,
          refUrl,
          linkedItemId,
          status,
          source: raw.source,
          fromCodeReview: raw.fromCodeReview,
          notedBy: raw.notedBy,
          notedAt: raw.notedAt,
          sourcePrNumber: raw.sourcePrNumber,
        };

        const existing = deduped.get(key);
        if (!existing) {
          deduped.set(key, candidate);
        } else {
          const preferNext = sourcePriority(candidate.source) > sourcePriority(existing.source);
          deduped.set(key, {
            ...(preferNext ? candidate : existing),
            fromCodeReview: existing.fromCodeReview || candidate.fromCodeReview,
            linkedItemId: existing.linkedItemId || candidate.linkedItemId,
            refUrl: existing.refUrl || candidate.refUrl,
            notedBy: candidate.fromCodeReview
              ? candidate.notedBy || existing.notedBy
              : existing.notedBy || candidate.notedBy,
            notedAt: candidate.fromCodeReview
              ? candidate.notedAt || existing.notedAt
              : existing.notedAt || candidate.notedAt,
            sourcePrNumber: existing.sourcePrNumber ?? candidate.sourcePrNumber,
          });
        }
      } else if (raw.textLabel) {
        const normalizedTextKey = `text:${raw.textLabel
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim()}`;
        if (normalizedTextKey.length <= 6) continue;

        const candidate: TaskPrerequisite = {
          id: `${item.id}:${normalizedTextKey.slice(0, 64)}`,
          label: raw.textLabel,
          refType: 'text',
          refNumber: null,
          refRepoName: null,
          refUrl: null,
          linkedItemId: null,
          status: raw.statusHint,
          source: raw.source,
          fromCodeReview: raw.fromCodeReview,
          notedBy: raw.notedBy,
          notedAt: raw.notedAt,
          sourcePrNumber: raw.sourcePrNumber,
        };

        const existing = deduped.get(normalizedTextKey);
        if (!existing) {
          deduped.set(normalizedTextKey, candidate);
        } else {
          deduped.set(normalizedTextKey, {
            ...existing,
            fromCodeReview: existing.fromCodeReview || candidate.fromCodeReview,
            status:
              existing.status === 'done' || candidate.status === 'done'
                ? 'done'
                : existing.status === 'open' || candidate.status === 'open'
                  ? 'open'
                  : 'unknown',
          });
        }
      }
    }

    item.prerequisites = Array.from(deduped.values()).sort((a, b) => {
      const sDiff = statusRank(a.status) - statusRank(b.status);
      if (sDiff !== 0) return sDiff;
      if (a.fromCodeReview !== b.fromCodeReview) return a.fromCodeReview ? -1 : 1;
      return sourcePriority(b.source) - sourcePriority(a.source);
    });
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

  const result: ProjectStatusResponse = {
    projectTitle: targetProject.title || TARGET_PROJECT_TITLE,
    projectUrl: safeProjectUrl,
    fetchedAt: new Date().toISOString(),
    authMode,
    repositories,
    items: trackedItems,
    summary,
  };

  return { result, tracker };
}

export async function fetchGitHubProjectStatus(
  token: string,
  authMode: 'token' | 'oauth',
  forceRefresh = false,
  ownerLoginOverride?: string,
): Promise<ProjectStatusResponse> {
  const cacheKey = await sha256Hex(`${ownerLoginOverride || ''}:${token}`);
  const now = Date.now();
  const cached = responseCache.get(cacheKey);

  if (cached) {
    if (!forceRefresh && cached.expiresAt > now) {
      return cached.data;
    }
    if (forceRefresh && now - cached.fetchedAtMs < MIN_FORCE_REFRESH_INTERVAL_MS) {
      return cached.data;
    }
  }

  const existingInFlight = inFlightRequests.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const requestPromise = (async () => {
    try {
      const { result, tracker } = await fetchGitHubProjectStatusUncached(
        token,
        authMode,
        cacheKey,
        ownerLoginOverride,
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
        fetchedAtMs: completedAt,
        expiresAt: completedAt + ttlMs,
      });

      return result;
    } catch (err) {
      const stale = responseCache.get(cacheKey);
      const isRecoverable =
        err instanceof GitHubProjectError &&
        (err.code === 'RATE_LIMITED' || err.status >= 500);

      if (
        isRecoverable &&
        stale &&
        Date.now() - stale.fetchedAtMs < STALE_FALLBACK_MAX_AGE_MS
      ) {
        stale.expiresAt = Date.now() + LOW_QUOTA_CACHE_TTL_MS;
        return stale.data;
      }
      throw err;
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, requestPromise);
  return requestPromise;
}
