import type {
  CanonicalResourceIdentity,
  GitHubResourceType,
  PersonInfo,
  PrerequisiteSource,
  PrerequisiteStatus,
  RelationshipKind,
} from '../src/types.ts';

export interface ParsedGitHubRef {
  kind: 'issue' | 'pull_request' | 'any';
  number: number;
  owner: string | null;
  repoName: string | null;
  rawUrl: string | null;
  /**
   * Present when `repoName` was extracted from a natural-language repository qualifier
   * near `#N` (e.g. "Dashboard شامل #91", "در ریپو dashboard #91", "Dashboard PR #91").
   * - 'explicit': paired with an explicit repo/inclusion connector or hyphenated repo name
   * - 'adjacent': bare identifier immediately preceding `#N`
   */
  repoQualifierKind?: 'explicit' | 'adjacent';
}

export interface ExtractedRawPrerequisite {
  ref: ParsedGitHubRef | null;
  textLabel: string | null;
  statusHint: PrerequisiteStatus;
  source: PrerequisiteSource;
  fromCodeReview: boolean;
  notedBy: PersonInfo | null;
  notedAt: string | null;
  sourcePrNumber: number | null;
  /** Repository context where the text was authored (e.g. a linked PR in another repo). */
  contextRepoId?: string | null;
  contextRepoOwner?: string | null;
  contextRepoName?: string | null;
}

export interface ExtractedRelationship {
  kind: RelationshipKind;
  ref: ParsedGitHubRef;
  label: string | null;
  source: string;
}

export interface ExtractedPrIssueLinks {
  closingRefs: ParsedGitHubRef[];
  relatedRefs: ParsedGitHubRef[];
  ordinaryRefs: ParsedGitHubRef[];
}

export function normalizeResourceType(
  kind: 'issue' | 'pull_request' | 'any' | 'unknown' | 'draft',
): GitHubResourceType {
  if (kind === 'issue' || kind === 'pull_request') return kind;
  return 'unknown';
}

export function buildCanonicalResourceKey(params: {
  owner?: string | null;
  repo?: string | null;
  resourceType: GitHubResourceType;
  number: number;
}): string {
  const ownerPart = (params.owner || '').trim().toLowerCase() || '_';
  const repoPart = (params.repo || '').trim().toLowerCase() || '_';
  return `${ownerPart}/${repoPart}:${params.resourceType}:${params.number}`;
}

export function buildCanonicalResourceIdentity(params: {
  owner?: string | null;
  repo?: string | null;
  resourceType: GitHubResourceType;
  number: number;
}): CanonicalResourceIdentity {
  const owner = (params.owner || '').trim() || null;
  const repo = (params.repo || '').trim() || null;
  return {
    owner,
    repo,
    resourceType: params.resourceType,
    number: params.number,
    key: buildCanonicalResourceKey({
      owner,
      repo,
      resourceType: params.resourceType,
      number: params.number,
    }),
  };
}

export function buildCanonicalGitHubUrl(params: {
  owner?: string | null;
  repo?: string | null;
  resourceType: GitHubResourceType;
  number: number;
}): string | null {
  const owner = (params.owner || '').trim();
  const repo = (params.repo || '').trim();
  if (!owner || !repo || !Number.isFinite(params.number) || params.number <= 0) return null;
  const seg = params.resourceType === 'pull_request' ? 'pull' : 'issues';
  return `https://github.com/${owner}/${repo}/${seg}/${params.number}`;
}

const PLACEHOLDER_VALUES = new Set([
  '-',
  '--',
  '---',
  '—',
  'none',
  'n/a',
  'na',
  'nil',
  'null',
  'nothing',
  'tbd',
  'todo',
  'ندارد',
  'نداره',
  'هیچ',
  'هیچکدام',
  'هیچ کدام',
  'خیر',
  'موردی نیست',
  'پیش‌نیاز ندارد',
  'پیشنیاز ندارد',
]);

export function stripCodeCommentsAndQuotes(body: string | null | undefined): string {
  if (!body) return '';
  return body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/<pre[\s\S]*?<\/pre>/gi, ' ')
    .replace(/<code[\s\S]*?<\/code>/gi, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/^\s*>.*$/gm, '');
}

/**
 * Expands Markdown reference-style link definitions:
 *   [PR #83][c83]
 *   [c83]: https://github.com/matricateam/matrica-control/pull/83
 * into inline Markdown links [PR #83](https://github.com/matricateam/matrica-control/pull/83)
 * and removes pure definition lines that were resolved so destinations are preserved without duplication.
 */
export function expandMarkdownReferenceLinks(text: string): string {
  if (!text || !text.includes('[')) return text;

  const definitions = new Map<string, string>();
  const defLineRegex =
    /^\s*\[([^\]]+)\]:\s*<?(https?:\/\/[^\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/gm;
  let defMatch: RegExpExecArray | null;
  while ((defMatch = defLineRegex.exec(text)) !== null) {
    const id = defMatch[1].trim().toLowerCase();
    const url = defMatch[2].trim();
    if (id && url && !definitions.has(id)) {
      definitions.set(id, url);
    }
  }

  if (definitions.size === 0) return text;

  const usedIds = new Set<string>();

  // Replace [label][refId] and [refId][]
  let expanded = text.replace(
    /\[((?:\[[^\]]*\]|[^\[\]\r\n])*)\]\[([^\]]*)\]/g,
    (fullMatch, label: string, rawRefId: string) => {
      const refId = (rawRefId.trim() || label.trim()).toLowerCase();
      const dest = definitions.get(refId);
      if (!dest) return fullMatch;
      usedIds.add(refId);
      return `[${label}](${dest})`;
    },
  );

  // Strip definition lines whose destination was expanded (or that are pure GitHub ref defs)
  expanded = expanded.replace(
    /^\s*\[([^\]]+)\]:\s*<?(https?:\/\/[^\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/gm,
    (fullMatch, rawId: string) => {
      const id = rawId.trim().toLowerCase();
      return usedIds.has(id) ? '' : fullMatch;
    },
  );

  return expanded;
}

function cleanDisplayText(raw: string, maxLen = 140): string {
  const cleaned = raw
    .replace(/\[((?:\[[^\]]*\]|[^\[\]\r\n])*)\]\(\s*<?https?:\/\/[^\s)>]+>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g, '$1')
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/^\s*[-*•+]\s*(?:\[[ xX✓✔]\]\s*)?/, '')
    .replace(/^[\s:：\-–—،,;؛.]+/, '')
    .replace(/[\s,،;؛.]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function isBareRefDisplayText(text: string): boolean {
  const normalized = normalizeDigits(text).trim();
  if (!normalized) return true;
  return /^(?:https?:\/\/github\.com\/[^\s]+|(?:[a-zA-Z0-9_.-]+\/)?[a-zA-Z0-9_.-]+#\d{1,6}|(?:pull\s*requests?|prs?|issues?|tasks?|tickets?|cards?|پول[\s‌]?ریکو[ئی]ست|پی[\s‌]?آر|تسک|ایشو|کارت)?\s*#?\d{1,6})$/i.test(
    normalized,
  );
}

function isPlaceholderText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized || normalized.length < 2) return true;
  if (PLACEHOLDER_VALUES.has(normalized)) return true;
  if (/^[\s\-_*•.…—–()[\]{}]+$/.test(normalized)) return true;
  return false;
}

function normalizeDigits(text: string): string {
  return text
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

const GITHUB_ISSUE_PR_URL_EXACT_REGEX =
  /^https?:\/\/(?:www\.)?github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)\/(issues|pull)\/(\d{1,6})(?:\/(?:files|commits|checks|changes))?\/?(?:\?[^\s)\]>]*)?(?:#[^\s)\]>]*)?$/i;

const GITHUB_ISSUE_PR_URL_GLOBAL_REGEX =
  /https?:\/\/(?:www\.)?github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)\/(issues|pull)\/(\d{1,6})(?:\/(?:files|commits|checks|changes))?\/?(?:\?[^\s)\]>]*)?(?:#[^\s)\]>]*)?/gi;

export function parseGitHubIssueOrPrUrl(rawUrl: string): ParsedGitHubRef | null {
  const cleaned = rawUrl.trim().replace(/[.,;:!?)\]>]+$/, '');
  const match = GITHUB_ISSUE_PR_URL_EXACT_REGEX.exec(cleaned);
  if (!match) return null;

  const owner = match[1];
  const repoName = match[2];
  const seg = match[3].toLowerCase();
  const number = Number(match[4]);
  if (!Number.isFinite(number) || number <= 0 || number > 999999) return null;

  const kind: 'issue' | 'pull_request' = seg === 'pull' ? 'pull_request' : 'issue';
  return {
    kind,
    number,
    owner,
    repoName,
    rawUrl: `https://github.com/${owner}/${repoName}/${seg === 'pull' ? 'pull' : 'issues'}/${number}`,
  };
}

function isCompatibleKind(
  a: ParsedGitHubRef['kind'],
  b: ParsedGitHubRef['kind'],
): boolean {
  return a === 'any' || b === 'any' || a === b;
}

function mergeParsedRef(existing: ParsedGitHubRef, incoming: ParsedGitHubRef): ParsedGitHubRef {
  const mergedRepoName = existing.repoName || incoming.repoName;
  const mergedQualifierKind =
    existing.repoName && !existing.repoQualifierKind
      ? undefined
      : incoming.repoName && !incoming.repoQualifierKind
        ? undefined
        : existing.repoQualifierKind || incoming.repoQualifierKind;

  return {
    kind:
      existing.kind !== 'any'
        ? existing.kind
        : incoming.kind !== 'any'
          ? incoming.kind
          : 'any',
    number: existing.number,
    owner: existing.owner || incoming.owner,
    repoName: mergedRepoName,
    rawUrl: existing.rawUrl || incoming.rawUrl,
    ...(mergedQualifierKind ? { repoQualifierKind: mergedQualifierKind } : {}),
  };
}

function dedupeRefs(refs: ParsedGitHubRef[]): ParsedGitHubRef[] {
  const out: ParsedGitHubRef[] = [];

  for (const ref of refs) {
    if (!Number.isFinite(ref.number) || ref.number <= 0 || ref.number > 999999) continue;

    const ownerLower = (ref.owner || '').toLowerCase();
    const repoLower = (ref.repoName || '').toLowerCase();

    const matchIndex = out.findIndex((existing) => {
      if (existing.number !== ref.number) return false;
      const existingOwner = (existing.owner || '').toLowerCase();
      const existingRepo = (existing.repoName || '').toLowerCase();

      // Exact owner + repo match (both known or both missing)
      if (existingOwner === ownerLower && existingRepo === repoLower) {
        return isCompatibleKind(existing.kind, ref.kind);
      }

      // Same repo name where one specifies owner and the other omits owner (e.g. matrica-control#83 + matricateam/matrica-control/pull/83)
      if (
        existingRepo &&
        repoLower &&
        existingRepo === repoLower &&
        (!existingOwner || !ownerLower)
      ) {
        return isCompatibleKind(existing.kind, ref.kind);
      }

      return false;
    });

    if (matchIndex >= 0) {
      out[matchIndex] = mergeParsedRef(out[matchIndex], ref);
    } else {
      out.push(ref);
    }
  }

  return out;
}

const NON_REPO_QUALIFIER_WORDS = new Set([
  'a', 'an', 'the', 'in', 'on', 'of', 'to', 'for', 'by', 'at', 'as', 'is', 'are', 'was', 'were',
  'be', 'been', 'or', 'and', 'not', 'no', 'nor', 'from', 'with', 'into', 'onto', 'after', 'before',
  'until', 'while', 'when', 'once', 'then', 'also', 'only', 'just', 'about', 'over', 'under',
  'per', 'via', 'without', 'never', 'longer', 'yes', 'ok', 'this', 'that', 'these', 'those',
  'it', 'its', 'we', 'our', 'they', 'their', 'here', 'there', 'above', 'below', 'both', 'all',
  'any', 'each', 'every', 'some', 'more', 'most', 'other', 'another', 'same', 'new', 'old',
  'first', 'second', 'third', 'next', 'prev', 'previous', 'current',
  'see', 'ref', 'refs', 'reference', 'references', 'note', 'notes', 'context', 'check', 'checked',
  'merge', 'merged', 'merging', 'close', 'closes', 'closed', 'fix', 'fixes', 'fixed',
  'resolve', 'resolves', 'resolved', 'implement', 'implements', 'implemented',
  'address', 'addresses', 'addressed', 'complete', 'completes', 'completed', 'finish', 'finished',
  'block', 'blocks', 'blocked', 'blocking', 'unblock', 'unblocks', 'blocker', 'blockers',
  'depend', 'depends', 'dependent', 'dependency', 'dependencies',
  'require', 'requires', 'required', 'need', 'needs', 'needed', 'wait', 'waits', 'waiting',
  'must', 'should', 'prereq', 'prereqs', 'prerequisite', 'prerequisites',
  'related', 'relates', 'similar', 'duplicate', 'replace', 'replaces', 'instead',
  'supersede', 'supersedes', 'follow', 'followup', 'unlike', 'compared',
  'part', 'parts', 'sub', 'subtask', 'child', 'parent', 'epic', 'milestone', 'tracked', 'tracking',
  'pr', 'prs', 'pull', 'pullrequest', 'pullrequests', 'issue', 'issues', 'task', 'tasks',
  'ticket', 'tickets', 'card', 'cards', 'item', 'items', 'bug', 'bugs', 'feature', 'features',
  'gh', 'github', 'commit', 'commits', 'branch', 'branches', 'review', 'reviews', 'reviewed',
  'comment', 'comments', 'mention', 'mentions', 'mentioned', 'approve', 'approved', 'approval',
  'step', 'steps', 'phase', 'phases', 'stage', 'stages', 'section', 'sections',
  'version', 'ver', 'release', 'sprint', 'week', 'day', 'repo', 'repository', 'project', 'board',
  'including', 'include', 'includes', 'contains', 'containing', 'number', 'num', 'id',
  'link', 'linked', 'links', 'draft', 'open', 'opened', 'pending', 'ready', 'todo', 'wip', 'done',
]);

export function extractGitHubRefs(text: string): ParsedGitHubRef[] {
  if (!text) return [];
  const normalizedInput = normalizeDigits(expandMarkdownReferenceLinks(text));
  const results: ParsedGitHubRef[] = [];

  const pushRef = (ref: ParsedGitHubRef) => {
    if (!Number.isFinite(ref.number) || ref.number <= 0 || ref.number > 999999) return;
    results.push(ref);
  };

  // 1. Markdown links: [visible label](destination)
  // Prefer the actual Markdown link destination over its visible label.
  // When destination is a GitHub issue/PR URL, consume the ENTIRE Markdown link so
  // the visible label (e.g., "[#83]", "[PR #83]", "[matrica-infra#83]") is NEVER re-parsed.
  let working = normalizedInput.replace(
    /\[((?:\[[^\]]*\]|[^\[\]\r\n])*)\]\(\s*<?(https?:\/\/[^\s)>"']+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/gi,
    (_fullMatch, label: string, destUrl: string) => {
      const parsed = parseGitHubIssueOrPrUrl(destUrl);
      if (parsed) {
        pushRef(parsed);
        return ' ';
      }
      // Non-GitHub URL: preserve visible label text, strip URL so URL fragments aren't parsed
      return ` ${label} `;
    },
  );

  // 2. HTML anchor links: <a href="destination">label</a>
  working = working.replace(
    /<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi,
    (_fullMatch, doubleQuoted: string | undefined, singleQuoted: string | undefined, innerHtml: string) => {
      const href = (doubleQuoted || singleQuoted || '').trim();
      const parsed = parseGitHubIssueOrPrUrl(href);
      if (parsed) {
        pushRef(parsed);
        return ' ';
      }
      return ` ${innerHtml} `;
    },
  );

  // 3. Bare full GitHub issue / PR URLs
  // Capture into indexed placeholders first so immediately adjacent redundant labels
  // like "PR #83 (https://github.com/org/repo/pull/83)" or "PR #83: https://..." do not emit duplicates.
  const urlRefs: ParsedGitHubRef[] = [];
  working = working.replace(GITHUB_ISSUE_PR_URL_GLOBAL_REGEX, (fullMatch) => {
    const parsed = parseGitHubIssueOrPrUrl(fullMatch);
    if (!parsed) return fullMatch;
    const idx = urlRefs.length;
    urlRefs.push(parsed);
    pushRef(parsed);
    return ` __GHREF_${idx}__ `;
  });

  if (urlRefs.length > 0) {
    // Strip adjacent prefix label directly bound to the URL via "(url)", ": url", or "- url" when number matches
    working = working.replace(
      /(?:(?:([a-zA-Z0-9_.-]+)\/)?([a-zA-Z][a-zA-Z0-9_.-]{1,60})#|(?:pull\s*requests?|prs?|issues?|tasks?|tickets?|cards?|پول[\s‌]?ریکو[ئی]ست|پی[\s‌]?آر|تسک|ایشو|کارت)\s*#?|#)(\d{1,6})\s*(?:\(\s*<?\s*__GHREF_(\d+)__\s*>?\s*\)|[:：\-–—]\s*<?\s*__GHREF_(\d+)__\s*>?)/gi,
      (
        fullMatch,
        prefixOwner: string | undefined,
        prefixRepo: string | undefined,
        numStr: string,
        parenIdx: string | undefined,
        sepIdx: string | undefined,
      ) => {
        const refIdx = Number(parenIdx ?? sepIdx);
        const urlRef = urlRefs[refIdx];
        if (!urlRef || Number(numStr) !== urlRef.number) return fullMatch;
        if (prefixOwner && urlRef.owner && prefixOwner.toLowerCase() !== urlRef.owner.toLowerCase()) {
          return fullMatch;
        }
        if (
          prefixRepo &&
          urlRef.repoName &&
          prefixRepo.toLowerCase() !== urlRef.repoName.toLowerCase() &&
          !/^(?:pr|pull|issue|task|ticket|card|gh)$/i.test(prefixRepo)
        ) {
          return fullMatch;
        }
        return ' ';
      },
    );

    // Strip adjacent parenthetical suffix directly after URL when number matches: "<url> (PR #83)"
    working = working.replace(
      /<?\s*__GHREF_(\d+)__\s*>?\s*\(\s*(?:(?:([a-zA-Z0-9_.-]+)\/)?([a-zA-Z][a-zA-Z0-9_.-]{1,60})#|(?:pull\s*requests?|prs?|issues?|tasks?|tickets?|cards?|پول[\s‌]?ریکو[ئی]ست|پی[\s‌]?آر|تسک|ایشو|کارت)\s*#?|#)(\d{1,6})\s*\)/gi,
      (
        fullMatch,
        refIdxStr: string,
        suffixOwner: string | undefined,
        suffixRepo: string | undefined,
        numStr: string,
      ) => {
        const urlRef = urlRefs[Number(refIdxStr)];
        if (!urlRef || Number(numStr) !== urlRef.number) return fullMatch;
        if (suffixOwner && urlRef.owner && suffixOwner.toLowerCase() !== urlRef.owner.toLowerCase()) {
          return fullMatch;
        }
        if (
          suffixRepo &&
          urlRef.repoName &&
          suffixRepo.toLowerCase() !== urlRef.repoName.toLowerCase() &&
          !/^(?:pr|pull|issue|task|ticket|card|gh)$/i.test(suffixRepo)
        ) {
          return fullMatch;
        }
        return ' ';
      },
    );

    working = working.replace(/<?\s*__GHREF_\d+__\s*>?/g, ' ');
  }

  // Strip remaining non-GitHub URLs so fragments like https://example.com/page#42 never match #42
  working = working.replace(/https?:\/\/[^\s)\]>]+/gi, ' ');

  // 4. Cross-repo owner/repo#123
  working = working.replace(
    /(?<![a-zA-Z0-9_./:-])([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)#(\d{1,6})(?![a-zA-Z0-9_])/g,
    (_m, owner: string, repoName: string, numStr: string) => {
      pushRef({
        kind: 'any',
        number: Number(numStr),
        owner,
        repoName,
        rawUrl: null,
      });
      return ' ';
    },
  );

  // 5. Cross-repo short form repo-name#123
  working = working.replace(
    /(?<![a-zA-Z0-9_./:-])([a-zA-Z][a-zA-Z0-9_.-]{1,60})#(\d{1,6})(?![a-zA-Z0-9_])/g,
    (_m, repoName: string, numStr: string) => {
      const lower = repoName.toLowerCase();
      if (lower === 'pr' || lower === 'pull') {
        pushRef({
          kind: 'pull_request',
          number: Number(numStr),
          owner: null,
          repoName: null,
          rawUrl: null,
        });
        return ' ';
      }
      if (
        lower === 'issue' ||
        lower === 'task' ||
        lower === 'ticket' ||
        lower === 'card' ||
        lower === 'gh'
      ) {
        pushRef({
          kind: 'issue',
          number: Number(numStr),
          owner: null,
          repoName: null,
          rawUrl: null,
        });
        return ' ';
      }
      pushRef({
        kind: 'any',
        number: Number(numStr),
        owner: null,
        repoName,
        rawUrl: null,
      });
      return ' ';
    },
  );

  // 5b. Natural-language repository-qualified references:
  // Examples:
  // - "پس از تأیید و ادغام، Dashboard شامل #91 لازم است."
  // - "در ریپو matrica-dashboard #91" / "ریپوی Dashboard شماره #91"
  // - "Dashboard PR #91" / "matrica-dashboard pull request #91"
  // - "Dashboard (#91)" / "Dashboard: #91" / "Dashboard - #91" / "Dashboard شامل #91 و #92"
  working = working.replace(
    /(?<![a-zA-Z0-9_./:-])(?:(ریپوی|ریپو|ریپازیتوری|مخزن|repository|repo)\s+)?([a-zA-Z][a-zA-Z0-9_.-]{1,60})(?:(\s+(?:شامل|شماره|بخش|مورد|موارد|با)\s*|\s*[:：\-–—(]\s*)|\s+)(?:(pull\s*requests?|prs?|پول[\s‌]?ریکو[ئی]ست|پی[\s‌]?آر)|(issues?|tasks?|tickets?|cards?|تسک|ایشو|کارت))?\s*(?:شماره\s*)?(#)?(\d{1,6})(?![a-zA-Z0-9_])((?:\s*(?:و|,|،|&|and)\s*(?:(?:pull\s*requests?|prs?|پول[\s‌]?ریکو[ئی]ست|پی[\s‌]?آر|issues?|tasks?|tickets?|cards?|تسک|ایشو|کارت)\s*)?#\d{1,6}(?![a-zA-Z0-9_]))*)/gi,
    (
      fullMatch,
      leadingRepoKeyword: string | undefined,
      candidateRepo: string,
      explicitConnector: string | undefined,
      prKindToken: string | undefined,
      issueKindToken: string | undefined,
      hashSign: string | undefined,
      numStr: string,
      chainedRefs: string | undefined,
    ) => {
      const lowerRepo = candidateRepo.toLowerCase();
      if (NON_REPO_QUALIFIER_WORDS.has(lowerRepo)) {
        return fullMatch;
      }

      const hasExplicitKind = Boolean(prKindToken || issueKindToken);
      const hasExplicitNumberCue = Boolean(
        hashSign === '#' ||
          hasExplicitKind ||
          (leadingRepoKeyword && explicitConnector && /شماره/.test(explicitConnector)),
      );
      if (!hasExplicitNumberCue) {
        return fullMatch;
      }

      const kind: ParsedGitHubRef['kind'] = prKindToken
        ? 'pull_request'
        : issueKindToken
          ? 'issue'
          : 'any';
      const repoQualifierKind: 'explicit' | 'adjacent' =
        leadingRepoKeyword ||
        explicitConnector ||
        hasExplicitKind ||
        candidateRepo.includes('-') ||
        candidateRepo.includes('_')
          ? 'explicit'
          : 'adjacent';

      pushRef({
        kind,
        number: Number(numStr),
        owner: null,
        repoName: candidateRepo,
        rawUrl: null,
        repoQualifierKind,
      });

      if (chainedRefs) {
        const chainedRegex =
          /(?:(pull\s*requests?|prs?|پول[\s‌]?ریکو[ئی]ست|پی[\s‌]?آر)|(issues?|tasks?|tickets?|cards?|تسک|ایشو|کارت))?\s*#(\d{1,6})/gi;
        let chainMatch: RegExpExecArray | null;
        while ((chainMatch = chainedRegex.exec(chainedRefs)) !== null) {
          const chainKind: ParsedGitHubRef['kind'] = chainMatch[1]
            ? 'pull_request'
            : chainMatch[2]
              ? 'issue'
              : kind;
          pushRef({
            kind: chainKind,
            number: Number(chainMatch[3]),
            owner: null,
            repoName: candidateRepo,
            rawUrl: null,
            repoQualifierKind,
          });
        }
      }

      return ' ';
    },
  );

  // 6. Explicit PR mentions: "PR #12", "PR 12", "pull request #12", "پول ریکوست #12"
  working = working.replace(
    /(?:^|[\s([،,؛;:\-–—])(?:pull\s*requests?|prs?|پول[\s‌]?ریکو[ئی]ست|پی[\s‌]?آر)\s*#?(\d{1,6})(?![a-zA-Z0-9_])/gi,
    (_m, numStr: string) => {
      pushRef({
        kind: 'pull_request',
        number: Number(numStr),
        owner: null,
        repoName: null,
        rawUrl: null,
      });
      return ' ';
    },
  );

  // 7. Explicit Issue/Task mentions: "issue #12", "task 12", "تسک 12", "ایشو #12"
  working = working.replace(
    /(?:^|[\s([،,؛;:\-–—])(?:issues?|tasks?|tickets?|cards?|تسک|ایشو|کارت)\s*(?:شماره\s*)?#?(\d{1,6})(?![a-zA-Z0-9_])/gi,
    (_m, numStr: string) => {
      pushRef({
        kind: 'issue',
        number: Number(numStr),
        owner: null,
        repoName: null,
        rawUrl: null,
      });
      return ' ';
    },
  );

  // 8. Standard #123
  const hashRegex = /(?<![a-zA-Z0-9_./&#-])#(\d{1,6})(?![a-zA-Z0-9_])/g;
  let match: RegExpExecArray | null;
  while ((match = hashRegex.exec(working)) !== null) {
    pushRef({
      kind: 'any',
      number: Number(match[1]),
      owner: null,
      repoName: null,
      rawUrl: null,
    });
  }

  return dedupeRefs(results);
}

const DEPENDENCY_HEADER_REGEX =
  /^(?:#{1,6}\s*|(?:\*\*|__)\s*)?(?:pre-?requisites?|prereqs?|dependenc(?:y|ies)|blocked\s+by|blockers?|depends?\s+on|waiting\s+(?:on|for)|required\s+(?:before|tasks?|issues?|prs?)|پیش[\s‌]?نیاز(?:ها|های\s+انجام(?:\s+تسک)?)?|وابستگی(?:‌ها|ها)?|موانع|بلاکر(?:ها)?|مسدود\s+توسط|بلاک\s+شده\s+(?:توسط|روی))\s*(?:\*\*|__)?\s*(?:[:：\-–—]\s*(.*))?$/i;

const REVERSE_DEPENDENCY_HEADER_REGEX =
  /^(?:#{1,6}\s*|(?:\*\*|__)\s*)?(?:blocks?|blocking|unblocks?|dependents?|dependent\s+(?:issues?|tasks?)|parent(?:\s+(?:issue|task|epic))?|part\s+of|sub-?task\s+of|needed\s+for|required\s+(?:for|by)|بلاک[\s‌]?کننده|مسدود[\s‌]?کننده|ایشو(?:ی)?\s+والد|تسک\s+والد|والد|بخشی\s+از|زیرتسک(?:\s+ایشو)?|برای\s+تکمیل)\s*(?:\*\*|__)?\s*(?:[:：\-–—]\s*(.*))?$/i;

const RELATED_SECTION_HEADER_REGEX =
  /^(?:#{1,6}\s*|(?:\*\*|__)\s*)?(?:related(?:\s+(?:issues?|tasks?|tickets?|cards?|prs?|links?|work))?|see\s+also|references?|context|mentions?|تسک(?:‌های)?\s*مرتبط|ایشو(?:های)?\s*مرتبط|موارد\s+مرتبط|ارجاعات)\s*(?:\*\*|__)?\s*(?:[:：\-–—]\s*(.*))?$/i;

const IMPLEMENTATION_LINK_SECTION_HEADER_REGEX =
  /^(?:#{1,6}\s*|(?:\*\*|__)\s*)?(?:closing\s+issues?|linked\s+(?:issues?|tasks?|cards?|prs?|pull\s+requests?)|implements?|fixes|closes|resolves|pull\s+requests?|prs?|implementation\s+prs?|issues?|tasks?|tickets?|لینک\s*(?:تسک|ایشو|PR|پول[\s‌]?ریکو[ئی]ست)|تسک(?:‌های)?\s*مربوط|ایشو(?:های)?\s*مربوط)\s*(?:\*\*|__)?\s*(?:[:：\-–—]\s*(.*))?$/i;

const GENERIC_HEADING_REGEX =
  /^(?:#{1,6}\s+\S|(?:\*\*|__)[^*_]{2,50}(?:\*\*|__)\s*[:：]?\s*$|(?:description|summary|notes?|background|overview|changes|testing|acceptance\s+criteria|out\s+of\s+scope|non-?goals?|implementation|توضیحات|خلاصه|نکات)\s*[:：]\s*$)/i;

const DEPENDENCY_INLINE_CUE_REGEX =
  /(?:\b(?:depends?\s+on|dependent\s+on|blocked\s+by|blocking\s+on|requires?|waiting\s+(?:on|for)|pre-?requisites?|prereqs?|after\s+merging|once\s+(?:we\s+merge|merging)|must\s+(?:merge|finish|complete)\s+first|should\s+(?:merge|be\s+merged)\s+(?:before|first))\b|پیش[\s‌]?نیاز(?:ش|ها|های)?|وابسته\s+به|وابستگی(?:\s+به)?|بلاک(?:\s+شده)?\s*(?:توسط|روی|به|از)|مسدود(?:\s+شده)?\s*(?:توسط|روی|به)|نیازمند(?:\s+(?:تکمیل|انجام|مرج))?|منتظر(?:\s+(?:تکمیل|انجام|مرج))?|بعد\s+از(?:\s+(?:تکمیل|انجام|مرج))?|پس\s+از(?:\s+(?:تکمیل|انجام|مرج))?|تا\s+وقتی|اول\s+باید|ابتدا\s+باید|قبل\s+از\s+(?:مرج|انجام|ادامه|شروع))/i;

const DEPENDENCY_SUFFIX_CUE_REGEX =
  /(?:needs?\s+to\s+be\s+(?:merged|done|completed|closed)|must\s+be\s+(?:merged|done|completed|closed)|should\s+(?:merge|be\s+merged)\s+first|blocks?\s+this|is\s+a\s+pre-?req(?:uisite)?|is\s+required\s+first|باید\s+(?:اول\s+|ابتدا\s+)?(?:مرج|انجام|تکمیل|بسته)\s+(?:بشه|بشود|شود|شه)|مرج\s+(?:بشه|بشود|شود)|انجام\s+(?:بشه|بشود|شود)|تکمیل\s+(?:بشه|بشود|شود)|بلاک\s+کرده|پیش[\s‌]?نیاز(?:شه|ش\s+هست|ه|است))/i;

const NEGATED_DEPENDENCY_REGEX =
  /(?:\b(?:does\s+not|doesn't|do\s+not|don't|not|no\s+longer|never|without)\s+(?:depend(?:s|ing)?\s+on|blocked\s+by|blocking\s+on|require(?:s|d)?|wait(?:s|ing)?\s+(?:on|for)|need(?:s|ed)?)|\bnot\s+a\s+pre-?req(?:uisite)?\b|\bno\s+pre-?req(?:uisite)?s?\b|وابسته\s+نیست|پیش[\s‌]?نیاز\s+نیست|بلاک\s+نیست|مسدود\s+نیست|نیازی\s+به\s+.*\s+ندارد)/i;

const NEGATED_REVERSE_DEPENDENCY_REGEX =
  /(?:\b(?:does\s+not|doesn't|do\s+not|don't|not|no\s+longer|never)\s+(?:block(?:s|ing)?|unblock(?:s)?|required\s+(?:for|by)|needed\s+for|part\s+of|sub-?task\s+of)\b|بلاک\s+نمی[\s‌]?کند|مسدود\s+نمی[\s‌]?کند)/i;

/** Strict closing / implementing PR-to-issue keywords (excludes ordinary references & "related to"). */
const PR_CLOSING_KEYWORD_REGEX =
  /(?:\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|implement(?:s|ed)?|address(?:es|ed)?|complete(?:s|d)?|for\s+(?:issue|task|ticket)|(?:issue|task|ticket|card)\s*[:：])\b|بستن|حل|رفع|پیاده[\s‌]?سازی|تکمیل|برای\s+(?:تسک|ایشو|کارت)|لینک\s+(?:به|شده\s+به)|وصل\s+(?:به|می‌شه\s+به|میشه\s+به|است\s+به)|متصل\s+به|مربوط\s+به\s+(?:تسک|ایشو|کارت))/i;

/** Strict implementation PR link keywords inside an Issue body/comment. */
const ISSUE_IMPLEMENTATION_PR_CUE_REGEX =
  /(?:\b(?:implemented\s+(?:in|by)|fixed\s+(?:in|by)|resolved\s+(?:in|by)|closed\s+(?:in|by)|addressed\s+(?:in|by)|linked\s+pr|implementation\s+pr|pull\s*request\s*[:：]|pr\s*[:：])\b|پیاده[\s‌]?سازی\s+در|لینک\s+(?:PR|پول[\s‌]?ریکو[ئی]ست)|پول[\s‌]?ریکو[ئی]ست\s*[:：]|پی[\s‌]?آر\s*[:：])/i;

/** Explicit related-issue cues (distinct from blocking dependencies and implementation links). */
const RELATED_CUE_REGEX =
  /(?:\b(?:relates?\s+to|related(?:\s+(?:to|issues?|tasks?|prs?|work))?|see\s+also|similar\s+to|duplicate\s+of|replaces?|instead\s+of|supersedes?|follow[\s-]?up\s+(?:to|for|of)|unlike|compared\s+to)\b|مرتبط\s+با|مشابه|تکراری|جایگزین|به\s+جای)/i;

const ORDINARY_REFERENCE_CUE_REGEX =
  /(?:\b(?:see|ref(?:s|erences?)?|mentions?|mentioned\s+in|context|for\s+context|for\s+reference|note)\b|ارجاع\s+به|نگاه\s+کنید\s+به)/i;

const NON_LINK_EXCLUSION_REGEX =
  /(?:\b(?:similar\s+to|duplicate\s+of|replaces?|instead\s+of|supersedes?|follow[\s-]?up\s+to|unlike|compared\s+to)\b|مشابه|تکراری|جایگزین|به\s+جای)/i;

const REVERSE_DEPENDENCY_INLINE_REGEX =
  /(?:\b(?:blocks?|blocking(?!\s+on)|unblocks?|part\s+of|sub-?task\s+of|child\s+of|parent(?:\s+(?:issue|task|epic))?\s*[:：]|needed\s+for|required\s+(?:for|by)|contributes?\s+to|tracked\s+(?:in|by))\b|بلاک[\s‌]?کننده(?:\s+ایشو|\s+تسک)?|مسدود[\s‌]?کننده(?:\s+ایشو|\s+تسک)?|بخشی\s+از(?:\s+ایشو|\s+تسک)?|زیرتسک(?:\s+ایشو|\s+تسک)?|زیرمجموعه(?:\s+ایشو|\s+تسک)?|برای\s+تکمیل(?:\s+ایشو|\s+تسک)?|این\s+(?:ایشو|تسک)\s+پیش[\s‌]?نیاز|ایشو(?:ی)?\s+والد\s*[:：]|والد\s*[:：])/i;

const REVERSE_BROAD_STRUCTURAL_CUE_REGEX =
  /^(?:part\s+of|sub-?task\s+of|child\s+of|contributes?\s+to|tracked\s+(?:in|by)|بخشی\s+از|زیرتسک|زیرمجموعه)\b/i;

const CHECKBOX_LINE_REGEX = /^\s*[-*•+]\s*\[([ xX✓✔])\]\s*(.+)$/;
const BULLET_LINE_REGEX = /^\s*(?:[-*•+]|\d+[.)])\s+(.+)$/;

const TEXT_PREREQ_CLAUSE_PATTERNS: RegExp[] = [
  /(?:blocked\s+by|depends?\s+on|pre-?requisites?\s*[:\-]|prereqs?\s*[:\-]|dependenc(?:y|ies)\s*[:\-]|waiting\s+(?:on|for)|must\s+wait\s+for)\s+([^.\n;؛!?]{5,180})/i,
  /before\s+merging\s*,?\s*(?:we\s+|this\s+)?(?:need\s+to|must|should)\s+([^.\n;؛!?]{5,180})/i,
  /(?:پیش[\s‌]?نیاز(?:ش|ها|های\s+(?:انجام\s+)?(?:این\s+)?(?:تسک|کار|ایشو|PR))?\s*(?:اینه\s+که|این\s+است\s+که|[:：\-–—])?\s*|وابسته\s+به\s+|وابستگی\s*[:：\-–—]\s*|بلاک(?:\s+شده)?\s+(?:روی|توسط|به)\s+|مسدود(?:\s+شده)?\s+(?:روی|توسط)\s+)([^.\n;؛!?]{5,180})/i,
  /(?:قبل\s+از\s+(?:مرج|ادامه|انجام|شروع)(?:\s+این\s+(?:تسک|کار|PR|ایشو))?\s+(?:باید|لازمه|لازم\s+است)\s+|(?:اول|ابتدا)\s+باید\s+)([^.\n;؛!?]{5,180})/i,
];

function splitClausesPreservingUrls(line: string): string[] {
  // Split on semicolons or sentence-ending period followed by whitespace (never inside URLs like github.com)
  return line
    .split(/(?:\s*[;؛]\s*|\.\s+)/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function sliceBeforeStopBoundary(text: string, stopRegex: RegExp): string {
  const m = stopRegex.exec(text);
  if (!m) return text;
  return text.slice(0, m.index).trim();
}

function isBareRefOnlyLine(segment: string): boolean {
  const trimmed = segment.trim().replace(/^[-*•+]\s*(?:\[[ xX✓✔]\]\s*)?/, '').trim();
  if (!trimmed) return false;
  const withoutMarkdown = trimmed.replace(
    /\[((?:\[[^\]]*\]|[^\[\]\r\n])*)\]\(\s*<?https?:\/\/[^\s)>]+>?\s*\)/g,
    'REF',
  );
  return /^(?:REF|https?:\/\/github\.com\/[^\s]+|[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+#\d+|[a-zA-Z][a-zA-Z0-9_.-]*#\d+|#\d+)(?:[\s,،]+(?:REF|https?:\/\/github\.com\/[^\s]+|[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+#\d+|[a-zA-Z][a-zA-Z0-9_.-]*#\d+|#\d+))*$/.test(
    withoutMarkdown,
  );
}

/**
 * Extracts issue references from a Pull Request, clearly separating:
 * - closingRefs: explicit closing/implementing issue links
 * - relatedRefs: explicitly related issues (e.g. "Related to #84", "## Related Issues")
 * - ordinaryRefs: plain prose references without implementation or dependency intent
 */
export function extractLinkedIssuesWithClassificationFromPrText(params: {
  title: string;
  body?: string | null;
  headRefName?: string | null;
  authorComments?: Array<string | null | undefined>;
}): ExtractedPrIssueLinks {
  const closingFound: ParsedGitHubRef[] = [];
  const relatedFound: ParsedGitHubRef[] = [];
  const ordinaryFound: ParsedGitHubRef[] = [];

  const classifySegment = (
    segment: string,
    section: 'none' | 'impl' | 'related' | 'dependency' | 'reverse' | 'other',
  ) => {
    const trimmed = segment.trim();
    if (!trimmed) return;
    if (section === 'dependency' || section === 'reverse') return;

    for (const clause of splitClausesPreservingUrls(trimmed)) {
      // Slice before any forward dependency cue on the same clause (e.g. "Fixes #10, depends on #8")
      let candidate = clause;
      const depMatch = DEPENDENCY_INLINE_CUE_REGEX.exec(clause);
      if (depMatch) {
        if (depMatch.index <= 2) continue;
        candidate = clause.slice(0, depMatch.index).trim();
        if (!candidate) continue;
      }

      const refs = extractGitHubRefs(candidate).filter((r) => r.kind !== 'pull_request');
      if (refs.length === 0) continue;

      if (section === 'related' || RELATED_CUE_REGEX.test(candidate) || NON_LINK_EXCLUSION_REGEX.test(candidate)) {
        relatedFound.push(...refs);
        continue;
      }

      const hasExplicitClosingKeyword = PR_CLOSING_KEYWORD_REGEX.test(candidate);
      const isBareLine = isBareRefOnlyLine(candidate);

      if (section === 'impl') {
        if (hasExplicitClosingKeyword || isBareLine) {
          closingFound.push(...refs);
        } else {
          ordinaryFound.push(...refs);
        }
        continue;
      }

      if (hasExplicitClosingKeyword) {
        closingFound.push(...refs);
        continue;
      }

      if (section === 'none' && isBareLine) {
        closingFound.push(...refs);
        continue;
      }

      ordinaryFound.push(...refs);
    }
  };

  // 1. PR description (body)
  const cleanedBody = expandMarkdownReferenceLinks(stripCodeCommentsAndQuotes(params.body));
  if (cleanedBody) {
    const lines = cleanedBody.split(/\r?\n/);
    let currentSection: 'none' | 'impl' | 'related' | 'dependency' | 'reverse' | 'other' = 'none';
    let blankRun = 0;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        blankRun += 1;
        if (blankRun >= 2 && currentSection !== 'none') {
          currentSection = 'none';
        }
        continue;
      }
      blankRun = 0;

      if (DEPENDENCY_HEADER_REGEX.test(line)) {
        currentSection = 'dependency';
        continue;
      }

      if (REVERSE_DEPENDENCY_HEADER_REGEX.test(line)) {
        currentSection = 'reverse';
        continue;
      }

      const relatedHeaderMatch = RELATED_SECTION_HEADER_REGEX.exec(line);
      if (relatedHeaderMatch) {
        currentSection = 'related';
        if (relatedHeaderMatch[1]) {
          classifySegment(relatedHeaderMatch[1], 'related');
        }
        continue;
      }

      const implHeaderMatch = IMPLEMENTATION_LINK_SECTION_HEADER_REGEX.exec(line);
      if (implHeaderMatch) {
        currentSection = 'impl';
        if (implHeaderMatch[1]) {
          classifySegment(implHeaderMatch[1], 'impl');
        }
        continue;
      }

      if (GENERIC_HEADING_REGEX.test(line)) {
        currentSection = 'other';
        continue;
      }

      classifySegment(line, currentSection);
    }
  }

  // 2. PR title (e.g. "[#12] Add auth", "Fix login (#12)", "Task 12: ...", "تسک 12 ...")
  if (params.title) {
    const title = params.title.trim();
    if (
      !DEPENDENCY_INLINE_CUE_REGEX.test(title) &&
      !NON_LINK_EXCLUSION_REGEX.test(title) &&
      !RELATED_CUE_REGEX.test(title)
    ) {
      const titleRefs = extractGitHubRefs(title).filter((r) => r.kind !== 'pull_request');
      closingFound.push(...titleRefs);
    }
  }

  // 3. PR author comments (only explicit closing/implementing cues, never related/ordinary mentions)
  for (const commentBody of params.authorComments || []) {
    const cleaned = expandMarkdownReferenceLinks(stripCodeCommentsAndQuotes(commentBody));
    if (!cleaned) continue;
    let inDepSection = false;
    for (const rawLine of cleaned.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (DEPENDENCY_HEADER_REGEX.test(line) || REVERSE_DEPENDENCY_HEADER_REGEX.test(line)) {
        inDepSection = true;
        continue;
      }
      if (GENERIC_HEADING_REGEX.test(line)) {
        inDepSection = false;
        continue;
      }
      if (inDepSection) continue;
      if (DEPENDENCY_INLINE_CUE_REGEX.test(line)) continue;

      const refs = extractGitHubRefs(line).filter((r) => r.kind !== 'pull_request');
      if (refs.length === 0) continue;

      if (RELATED_CUE_REGEX.test(line) || NON_LINK_EXCLUSION_REGEX.test(line)) {
        relatedFound.push(...refs);
        continue;
      }
      if (PR_CLOSING_KEYWORD_REGEX.test(line)) {
        closingFound.push(...refs);
      } else {
        ordinaryFound.push(...refs);
      }
    }
  }

  // 4. Branch name fallback ONLY if no closing issue references were found in body/title/comments
  if (closingFound.length === 0 && params.headRefName) {
    const branch = params.headRefName.trim();
    const explicitBranchMatch =
      /(?:^|\/)(?:issue|task|ticket|gh)[-_/#]?(\d{1,5})(?:[-_/]|$)/i.exec(branch) ||
      /(?:^|\/)#?(\d{1,5})-[a-zA-Z]/.exec(branch);
    if (explicitBranchMatch) {
      const num = Number(explicitBranchMatch[1]);
      if (Number.isFinite(num) && num > 0 && (num < 2020 || num > 2035)) {
        closingFound.push({
          kind: 'issue',
          number: num,
          owner: null,
          repoName: null,
          rawUrl: null,
        });
      }
    }
  }

  const closingRefs = dedupeRefs(closingFound);
  const closingKeys = new Set(
    closingRefs.map(
      (r) => `${(r.owner || '').toLowerCase()}/${(r.repoName || '').toLowerCase()}#${r.number}`,
    ),
  );
  const relatedRefs = dedupeRefs(relatedFound).filter(
    (r) => !closingKeys.has(`${(r.owner || '').toLowerCase()}/${(r.repoName || '').toLowerCase()}#${r.number}`),
  );
  const relatedKeys = new Set(
    relatedRefs.map(
      (r) => `${(r.owner || '').toLowerCase()}/${(r.repoName || '').toLowerCase()}#${r.number}`,
    ),
  );
  const ordinaryRefs = dedupeRefs(ordinaryFound).filter((r) => {
    const k = `${(r.owner || '').toLowerCase()}/${(r.repoName || '').toLowerCase()}#${r.number}`;
    return !closingKeys.has(k) && !relatedKeys.has(k);
  });

  return { closingRefs, relatedRefs, ordinaryRefs };
}

/**
 * Extracts issue references that a Pull Request explicitly implements/closes from its
 * description, title, branch name, or author comments — excluding related issues,
 * ordinary references, and dependencies.
 */
export function extractLinkedIssuesFromPrText(params: {
  title: string;
  body?: string | null;
  headRefName?: string | null;
  authorComments?: Array<string | null | undefined>;
}): ParsedGitHubRef[] {
  return extractLinkedIssuesWithClassificationFromPrText(params).closingRefs;
}

/**
 * Extracts explicit implementation PR references pasted inside an Issue's description or comments
 * (e.g., "PR: #45", "Implemented in https://github.com/org/repo/pull/45", or under a "Linked PRs:" heading).
 * Ordinary references, related PR mentions, and dependency PR links are NOT treated as implementation PRs.
 */
export function extractLinkedPrsFromIssueText(params: {
  body?: string | null;
  comments?: Array<string | null | undefined>;
}): ParsedGitHubRef[] {
  const found: ParsedGitHubRef[] = [];

  const scanText = (rawText: string | null | undefined) => {
    const cleaned = expandMarkdownReferenceLinks(stripCodeCommentsAndQuotes(rawText));
    if (!cleaned) return;
    let currentSection: 'none' | 'impl' | 'dependency' | 'reverse' | 'related' | 'other' = 'none';
    let blankRun = 0;

    for (const rawLine of cleaned.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) {
        blankRun += 1;
        if (blankRun >= 2) currentSection = 'none';
        continue;
      }
      blankRun = 0;

      if (DEPENDENCY_HEADER_REGEX.test(line)) {
        currentSection = 'dependency';
        continue;
      }
      if (REVERSE_DEPENDENCY_HEADER_REGEX.test(line)) {
        currentSection = 'reverse';
        continue;
      }
      if (RELATED_SECTION_HEADER_REGEX.test(line)) {
        currentSection = 'related';
        continue;
      }
      const implHeaderMatch = IMPLEMENTATION_LINK_SECTION_HEADER_REGEX.exec(line);
      if (implHeaderMatch) {
        currentSection = 'impl';
        if (implHeaderMatch[1]) {
          const inlinePrs = extractGitHubRefs(implHeaderMatch[1]).filter(
            (r) => r.kind === 'pull_request',
          );
          found.push(...inlinePrs);
        }
        continue;
      }
      if (GENERIC_HEADING_REGEX.test(line)) {
        currentSection = 'other';
        continue;
      }

      if (
        currentSection === 'dependency' ||
        currentSection === 'reverse' ||
        currentSection === 'related'
      ) {
        continue;
      }

      if (
        DEPENDENCY_INLINE_CUE_REGEX.test(line) ||
        DEPENDENCY_SUFFIX_CUE_REGEX.test(line) ||
        REVERSE_DEPENDENCY_INLINE_REGEX.test(line) ||
        RELATED_CUE_REGEX.test(line) ||
        NON_LINK_EXCLUSION_REGEX.test(line)
      ) {
        continue;
      }

      const prRefs = extractGitHubRefs(line).filter((r) => r.kind === 'pull_request');
      if (prRefs.length === 0) continue;

      const hasExplicitPrImplCue = ISSUE_IMPLEMENTATION_PR_CUE_REGEX.test(line);
      const isOrdinaryRef = ORDINARY_REFERENCE_CUE_REGEX.test(line);

      if (currentSection === 'impl' && !isOrdinaryRef) {
        found.push(...prRefs);
      } else if (hasExplicitPrImplCue) {
        found.push(...prRefs);
      }
    }
  };

  scanText(params.body);
  for (const comment of params.comments || []) {
    scanText(comment);
  }

  return dedupeRefs(found);
}

/**
 * Extracts confirmed task prerequisites & dependencies (both issue/PR references and
 * descriptive prerequisites) from an issue body, comment, PR body, code review,
 * or custom GitHub Project field.
 */
export function extractPrerequisitesFromText(params: {
  text: string | null | undefined;
  source: PrerequisiteSource;
  fromCodeReview: boolean;
  notedBy?: PersonInfo | null;
  notedAt?: string | null;
  sourcePrNumber?: number | null;
  isResolvedThread?: boolean;
  treatWholeTextAsPrerequisiteList?: boolean;
  contextRepoId?: string | null;
  contextRepoOwner?: string | null;
  contextRepoName?: string | null;
}): ExtractedRawPrerequisite[] {
  const {
    text,
    source,
    fromCodeReview,
    notedBy = null,
    notedAt = null,
    sourcePrNumber = null,
    isResolvedThread = false,
    treatWholeTextAsPrerequisiteList = false,
    contextRepoId = null,
    contextRepoOwner = null,
    contextRepoName = null,
  } = params;

  const cleaned = expandMarkdownReferenceLinks(stripCodeCommentsAndQuotes(text));
  if (!cleaned.trim()) return [];

  const results: ExtractedRawPrerequisite[] = [];

  const pushEntry = (
    ref: ParsedGitHubRef | null,
    textLabel: string | null,
    statusHint: PrerequisiteStatus,
  ) => {
    const finalStatus: PrerequisiteStatus = isResolvedThread ? 'done' : statusHint;
    const normalizedLabel =
      textLabel && !isPlaceholderText(textLabel) && !(ref && isBareRefDisplayText(textLabel))
        ? textLabel
        : null;
    if (!ref && !normalizedLabel) return;
    results.push({
      ref,
      textLabel: normalizedLabel,
      statusHint: finalStatus,
      source,
      fromCodeReview,
      notedBy,
      notedAt,
      sourcePrNumber,
      contextRepoId,
      contextRepoOwner,
      contextRepoName,
    });
  };

  const parsePrerequisiteLine = (rawItem: string, checkboxState: 'open' | 'done' | null) => {
    const trimmed = rawItem.trim();
    if (!trimmed || isPlaceholderText(trimmed)) return;
    if (NEGATED_DEPENDENCY_REGEX.test(trimmed)) return;
    if (NON_LINK_EXCLUSION_REGEX.test(trimmed)) return;

    // Inside a dependency section, if a line explicitly declares "Related: #99" or "Blocks: #99", skip it
    if (
      /^(?:related(?:\s+to)?|see\s+also|blocks?|blocking(?!\s+on)|unblocks?|part\s+of|sub-?task\s+of)\s*[:：]/i.test(
        trimmed,
      )
    ) {
      return;
    }

    const refs = extractGitHubRefs(trimmed);
    const defaultStatus: PrerequisiteStatus =
      checkboxState ?? (fromCodeReview ? 'open' : 'unknown');

    if (refs.length > 0) {
      const cleanedDesc = cleanDisplayText(trimmed, 120);
      for (const ref of refs) {
        pushEntry(ref, refs.length === 1 ? cleanedDesc : null, defaultStatus);
      }
      return;
    }

    const label = cleanDisplayText(trimmed, 140);
    if (label && !isPlaceholderText(label) && label.length >= 3) {
      pushEntry(null, label, defaultStatus);
    }
  };

  if (treatWholeTextAsPrerequisiteList) {
    const parts = cleaned
      .split(/\r?\n|[;؛،]/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      parsePrerequisiteLine(part, null);
    }
    return results;
  }

  const lines = cleaned.split(/\r?\n/);
  let inDepSection = false;
  let blankRun = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      blankRun += 1;
      if (blankRun >= 2) {
        inDepSection = false;
      }
      continue;
    }
    blankRun = 0;

    // 1. Check if this line opens a Prerequisites / Dependencies section
    const depHeaderMatch = DEPENDENCY_HEADER_REGEX.exec(line);
    if (depHeaderMatch) {
      inDepSection = true;
      const inlineRemainder = (depHeaderMatch[1] || '').trim();
      if (inlineRemainder && !isPlaceholderText(inlineRemainder)) {
        parsePrerequisiteLine(inlineRemainder, null);
      }
      continue;
    }

    // Check if another section heading (including Blocks:, Related:, Linked PRs:, etc.) ends the dependency section
    if (
      REVERSE_DEPENDENCY_HEADER_REGEX.test(line) ||
      RELATED_SECTION_HEADER_REGEX.test(line) ||
      IMPLEMENTATION_LINK_SECTION_HEADER_REGEX.test(line) ||
      GENERIC_HEADING_REGEX.test(line)
    ) {
      inDepSection = false;
      continue;
    }

    // 2. Inside a dedicated Prerequisite/Dependency section -> every bullet/checkbox/line is a prerequisite
    if (inDepSection) {
      const cbMatch = CHECKBOX_LINE_REGEX.exec(line);
      if (cbMatch) {
        const isChecked = cbMatch[1].trim() !== '';
        parsePrerequisiteLine(cbMatch[2], isChecked ? 'done' : 'open');
        continue;
      }
      const bulletMatch = BULLET_LINE_REGEX.exec(line);
      if (bulletMatch) {
        parsePrerequisiteLine(bulletMatch[1], null);
        continue;
      }
      parsePrerequisiteLine(line, null);
      continue;
    }

    // 3. Outside a section -> inspect clauses for inline forward dependency cues
    const checkboxMatch = CHECKBOX_LINE_REGEX.exec(line);
    const checkboxStatus: 'open' | 'done' | null = checkboxMatch
      ? checkboxMatch[1].trim() !== ''
        ? 'done'
        : 'open'
      : null;
    const effectiveLine = checkboxMatch ? checkboxMatch[2].trim() : line;

    for (const clause of splitClausesPreservingUrls(effectiveLine)) {
      if (NEGATED_DEPENDENCY_REGEX.test(clause)) continue;

      const prefixCueMatch = DEPENDENCY_INLINE_CUE_REGEX.exec(clause);
      const suffixCueMatch = DEPENDENCY_SUFFIX_CUE_REGEX.exec(clause);

      if (!prefixCueMatch && !suffixCueMatch) continue;

      // Avoid misreading reverse-blocking clauses ("Blocks #29", "Part of #29", "این ایشو پیش‌نیاز #29 است")
      // as forward prerequisites of the current issue, unless an explicit forward cue appears AFTER the reverse cue.
      const revMatch = REVERSE_DEPENDENCY_INLINE_REGEX.exec(clause);
      if (revMatch && !suffixCueMatch) {
        if (!prefixCueMatch || prefixCueMatch.index < revMatch.index) {
          continue;
        }
      }

      // Narrow to the dependency clause and stop before any trailing non-dependency / related / reverse cue
      let refScanSegment =
        prefixCueMatch && !suffixCueMatch
          ? clause.slice(prefixCueMatch.index)
          : clause;

      if (prefixCueMatch && !suffixCueMatch) {
        const afterCueStart = prefixCueMatch[0].length;
        const tail = refScanSegment.slice(afterCueStart);
        const stopMatch =
          /(?:\b(?:related(?:\s+to)?|relates?\s+to|see\s+also|blocks?|blocking(?!\s+on)|unblocks?|part\s+of|sub-?task\s+of|follow[\s-]?up|note\s*:|ref(?:erences?)?\s*:)\b|مرتبط\s+با|بلاک[\s‌]?کننده)/i.exec(
            tail,
          );
        if (stopMatch) {
          refScanSegment = refScanSegment.slice(0, afterCueStart + stopMatch.index).trim();
        }
      }

      const refs = extractGitHubRefs(refScanSegment);

      if (refs.length > 0) {
        const cleanedLine = cleanDisplayText(refScanSegment, 120);
        for (const ref of refs) {
          pushEntry(
            ref,
            refs.length === 1 ? cleanedLine : null,
            checkboxStatus ?? (fromCodeReview ? 'open' : 'unknown'),
          );
        }
        continue;
      }

      // No #ref or URL in the dependency sentence -> extract descriptive text prerequisite
      for (const pattern of TEXT_PREREQ_CLAUSE_PATTERNS) {
        const m = pattern.exec(clause);
        if (m && m[1]) {
          const phrase = cleanDisplayText(m[1], 140);
          if (phrase && phrase.length >= 5 && !isPlaceholderText(phrase)) {
            pushEntry(null, phrase, checkboxStatus ?? (fromCodeReview ? 'open' : 'unknown'));
            break;
          }
        }
      }
    }
  }

  return results;
}

/**
 * Extracts parent / target issues that THIS issue explicitly blocks, contributes to, or is a sub-task of
 * (e.g., "Blocks matrica-agent#29", "Part of #29", "برای تکمیل matrica-agent#29").
 * When Issue B explicitly declares this toward Issue A, Issue A depends on Issue B.
 */
export function extractReverseDependencyTargetsFromIssueText(params: {
  body?: string | null;
  comments?: Array<string | null | undefined>;
}): ParsedGitHubRef[] {
  const found: ParsedGitHubRef[] = [];

  const scan = (rawText: string | null | undefined) => {
    const cleaned = expandMarkdownReferenceLinks(stripCodeCommentsAndQuotes(rawText));
    if (!cleaned) return;

    let inReverseSection = false;
    let blankRun = 0;

    for (const rawLine of cleaned.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) {
        blankRun += 1;
        if (blankRun >= 2) inReverseSection = false;
        continue;
      }
      blankRun = 0;

      if (DEPENDENCY_HEADER_REGEX.test(line)) {
        inReverseSection = false;
        continue;
      }

      const revHeaderMatch = REVERSE_DEPENDENCY_HEADER_REGEX.exec(line);
      if (revHeaderMatch) {
        inReverseSection = true;
        if (revHeaderMatch[1] && !NEGATED_REVERSE_DEPENDENCY_REGEX.test(revHeaderMatch[1])) {
          const refs = extractGitHubRefs(revHeaderMatch[1]).filter(
            (r) => r.kind !== 'pull_request',
          );
          found.push(...refs);
        }
        continue;
      }

      if (
        GENERIC_HEADING_REGEX.test(line) ||
        RELATED_SECTION_HEADER_REGEX.test(line) ||
        IMPLEMENTATION_LINK_SECTION_HEADER_REGEX.test(line)
      ) {
        inReverseSection = false;
        continue;
      }

      if (NON_LINK_EXCLUSION_REGEX.test(line)) continue;

      if (inReverseSection) {
        if (NEGATED_REVERSE_DEPENDENCY_REGEX.test(line)) continue;
        const refs = extractGitHubRefs(line).filter((r) => r.kind !== 'pull_request');
        found.push(...refs);
        continue;
      }

      for (const clause of splitClausesPreservingUrls(line)) {
        if (NEGATED_REVERSE_DEPENDENCY_REGEX.test(clause)) continue;
        const revInlineMatch = REVERSE_DEPENDENCY_INLINE_REGEX.exec(clause);
        if (!revInlineMatch) continue;

        let slice = clause.slice(revInlineMatch.index);
        // Stop before any forward dependency cue or related/reference cue so
        // "Part of the gateway refactor, depends on #84" never reverses #84!
        const cueLen = revInlineMatch[0].length;
        const afterCue = sliceBeforeStopBoundary(
          slice.slice(cueLen),
          new RegExp(
            `${DEPENDENCY_INLINE_CUE_REGEX.source}|${RELATED_CUE_REGEX.source}|${NON_LINK_EXCLUSION_REGEX.source}|\\bsee\\b`,
            'i',
          ),
        );

        // For broad structural phrases like "part of ...", require the target ref to follow closely
        // (e.g. "part of #29", "part of epic #29", "part of matrica-agent#29", "part of https://...")
        // so prose like "part of the auth flow, check #84" is not misread as a blocking dependency.
        if (REVERSE_BROAD_STRUCTURAL_CUE_REGEX.test(revInlineMatch[0])) {
          const trimmedAfter = afterCue.trim();
          const leadingWords = trimmedAfter
            .replace(/^(?:the\s+)?(?:epic|issue|task|ticket|milestone|ایشو|تسک)?\s*[:：\-–—]?\s*/i, '')
            .trim();
          if (
            !/^(?:\[|https?:\/\/|<a\b|[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+#|[a-zA-Z][a-zA-Z0-9_.-]*#|#|\d)/.test(
              leadingWords,
            )
          ) {
            continue;
          }
        }

        slice = `${revInlineMatch[0]}${afterCue}`;
        const refs = extractGitHubRefs(slice).filter((r) => r.kind !== 'pull_request');
        found.push(...refs);
      }
    }
  };

  scan(params.body);
  for (const comment of params.comments || []) {
    scan(comment);
  }

  return dedupeRefs(found);
}

/**
 * Classifies all GitHub issue/PR references mentioned in text into the 6 distinct
 * relationship categories so ordinary mentions and related issues are never conflated
 * with confirmed blocking prerequisites or implementation PRs.
 */
export function extractRelationshipsFromText(params: {
  text: string | null | undefined;
  subjectKind: 'issue' | 'pull_request';
  source: string;
}): ExtractedRelationship[] {
  const cleaned = expandMarkdownReferenceLinks(stripCodeCommentsAndQuotes(params.text));
  if (!cleaned.trim()) return [];

  const relationships: ExtractedRelationship[] = [];
  const seenKeys = new Set<string>();

  const refSignature = (r: ParsedGitHubRef) =>
    `${(r.owner || '').toLowerCase()}/${(r.repoName || '').toLowerCase()}:${normalizeResourceType(r.kind)}:${r.number}`;

  const pushRel = (kind: RelationshipKind, ref: ParsedGitHubRef, label: string | null) => {
    const key = `${kind}|${refSignature(ref)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    relationships.push({
      kind,
      ref,
      label: label && !isBareRefDisplayText(label) && !isPlaceholderText(label) ? label : null,
      source: params.source,
    });
  };

  // 1. Confirmed prerequisites
  const prereqs = extractPrerequisitesFromText({
    text: cleaned,
    source: params.subjectKind === 'pull_request' ? 'pr_body' : 'issue_body',
    fromCodeReview: false,
  });
  const claimedRefKeys = new Set<string>();
  for (const p of prereqs) {
    if (!p.ref) continue;
    pushRel('confirmed_prerequisite', p.ref, p.textLabel);
    claimedRefKeys.add(refSignature(p.ref));
  }

  // 2. Dependent issues (reverse blocking targets)
  if (params.subjectKind === 'issue') {
    const reverseRefs = extractReverseDependencyTargetsFromIssueText({ body: cleaned });
    for (const ref of reverseRefs) {
      pushRel('dependent_issue', ref, null);
      claimedRefKeys.add(refSignature(ref));
    }

    // 3. Implementation PRs
    const implPrs = extractLinkedPrsFromIssueText({ body: cleaned });
    for (const ref of implPrs) {
      pushRel('implementation_pr', ref, null);
      claimedRefKeys.add(refSignature(ref));
    }
  } else {
    const prLinks = extractLinkedIssuesWithClassificationFromPrText({
      title: '',
      body: cleaned,
    });
    for (const ref of prLinks.closingRefs) {
      pushRel('implementation_pr', ref, null);
      claimedRefKeys.add(refSignature(ref));
    }
    for (const ref of prLinks.relatedRefs) {
      if (!claimedRefKeys.has(refSignature(ref))) {
        pushRel('related_issue', ref, null);
        claimedRefKeys.add(refSignature(ref));
      }
    }
  }

  // 4. Scan remaining lines for related issues, ordinary references, and unknown relationships
  let currentSection: 'none' | 'related' | 'dependency' | 'reverse' | 'impl' | 'other' = 'none';
  let blankRun = 0;

  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      blankRun += 1;
      if (blankRun >= 2) currentSection = 'none';
      continue;
    }
    blankRun = 0;

    if (DEPENDENCY_HEADER_REGEX.test(line)) {
      currentSection = 'dependency';
      continue;
    }
    if (REVERSE_DEPENDENCY_HEADER_REGEX.test(line)) {
      currentSection = 'reverse';
      continue;
    }
    const relatedMatch = RELATED_SECTION_HEADER_REGEX.exec(line);
    if (relatedMatch) {
      currentSection = 'related';
      if (relatedMatch[1]) {
        for (const ref of extractGitHubRefs(relatedMatch[1])) {
          if (!claimedRefKeys.has(refSignature(ref))) {
            pushRel('related_issue', ref, cleanDisplayText(relatedMatch[1], 120));
            claimedRefKeys.add(refSignature(ref));
          }
        }
      }
      continue;
    }
    if (IMPLEMENTATION_LINK_SECTION_HEADER_REGEX.test(line)) {
      currentSection = 'impl';
      continue;
    }
    if (GENERIC_HEADING_REGEX.test(line)) {
      currentSection = 'other';
      continue;
    }

    const lineRefs = extractGitHubRefs(line);
    for (const ref of lineRefs) {
      const sig = refSignature(ref);
      if (claimedRefKeys.has(sig)) continue;
      claimedRefKeys.add(sig);

      const lineLabel = lineRefs.length === 1 ? cleanDisplayText(line, 120) : null;
      if (currentSection === 'related' || RELATED_CUE_REGEX.test(line)) {
        pushRel('related_issue', ref, lineLabel);
      } else if (
        ORDINARY_REFERENCE_CUE_REGEX.test(line) ||
        currentSection === 'other' ||
        currentSection === 'none'
      ) {
        // Distinguish ordinary references (known/structured context) from unknown relationships
        // (e.g., negated/ambiguous dependency statements or unresolved bare shorthand in ambiguous lines)
        if (NEGATED_DEPENDENCY_REGEX.test(line) || NEGATED_REVERSE_DEPENDENCY_REGEX.test(line)) {
          pushRel('ordinary_reference', ref, lineLabel);
        } else if (ref.owner === null && ref.repoName !== null && ref.kind === 'any') {
          pushRel('unknown_relationship', ref, lineLabel);
        } else {
          pushRel('ordinary_reference', ref, lineLabel);
        }
      } else {
        pushRel('unknown_relationship', ref, lineLabel);
      }
    }
  }

  return relationships;
}
