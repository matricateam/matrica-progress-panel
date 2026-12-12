import type {
  PersonInfo,
  PrerequisiteSource,
  PrerequisiteStatus,
} from '../src/types.ts';

export interface ParsedGitHubRef {
  kind: 'issue' | 'pull_request' | 'any';
  number: number;
  owner: string | null;
  repoName: string | null;
  rawUrl: string | null;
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

function cleanDisplayText(raw: string, maxLen = 140): string {
  const cleaned = raw
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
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

export function extractGitHubRefs(text: string): ParsedGitHubRef[] {
  if (!text) return [];
  const normalizedInput = normalizeDigits(text);
  const results: ParsedGitHubRef[] = [];
  const seen = new Set<string>();

  const pushRef = (ref: ParsedGitHubRef) => {
    if (!Number.isFinite(ref.number) || ref.number <= 0 || ref.number > 999999) return;
    const key = `${(ref.owner || '').toLowerCase()}/${(ref.repoName || '').toLowerCase()}#${ref.number}:${ref.kind}`;
    // Avoid duplicating an 'any' ref when we already captured exact 'issue' or 'pull_request' for same repo+number
    const baseKey = `${(ref.owner || '').toLowerCase()}/${(ref.repoName || '').toLowerCase()}#${ref.number}`;
    if (ref.kind === 'any') {
      if (
        seen.has(`${baseKey}:issue`) ||
        seen.has(`${baseKey}:pull_request`) ||
        seen.has(`${baseKey}:any`)
      ) {
        return;
      }
    }
    if (seen.has(key)) return;
    seen.add(key);
    results.push(ref);
  };

  // 1. Full GitHub issue / PR URLs
  let working = normalizedInput.replace(
    /https?:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)\/(issues|pull)\/(\d{1,6})(?:[#?][^\s)\]]*)?/gi,
    (fullMatch, owner: string, repoName: string, seg: string, numStr: string) => {
      pushRef({
        kind: seg.toLowerCase() === 'pull' ? 'pull_request' : 'issue',
        number: Number(numStr),
        owner,
        repoName,
        rawUrl: fullMatch.replace(/[.,;:!?)\]]+$/, ''),
      });
      return ' ';
    },
  );

  // 2. Cross-repo owner/repo#123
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

  // 3. Cross-repo short form repo-name#123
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

  // 4. Explicit PR mentions: "PR #12", "PR 12", "pull request #12", "پول ریکوست #12"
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

  // 5. Explicit Issue/Task mentions: "issue #12", "task 12", "تسک 12", "ایشو #12"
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

  // 6. Standard #123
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

  return results;
}

const DEPENDENCY_HEADER_REGEX =
  /^(?:#{1,6}\s*|(?:\*\*|__)\s*)?(?:pre-?requisites?|prereqs?|dependenc(?:y|ies)|blocked\s+by|blockers?|depends?\s+on|waiting\s+(?:on|for)|required\s+(?:before|tasks?|issues?|prs?)|پیش[\s‌]?نیاز(?:ها|های\s+انجام(?:\s+تسک)?)?|وابستگی(?:‌ها|ها)?|موانع|بلاکر(?:ها)?|مسدود\s+توسط|بلاک\s+شده\s+(?:توسط|روی))\s*(?:\*\*|__)?\s*(?:[:：\-–—]\s*(.*))?$/i;

const LINK_SECTION_HEADER_REGEX =
  /^(?:#{1,6}\s*|(?:\*\*|__)\s*)?(?:related\s+(?:issues?|tasks?|tickets?|cards?)|linked\s+(?:issues?|tasks?|cards?)|closing\s+issues?|issues?|tasks?|tickets?|references?|تسک(?:‌های)?\s*(?:مرتبط|مربوط)?|ایشو(?:های)?\s*(?:مرتبط|مربوط)?|لینک\s*(?:تسک|ایشو))\s*(?:\*\*|__)?\s*(?:[:：\-–—]\s*(.*))?$/i;

const GENERIC_HEADING_REGEX = /^(?:#{1,6}\s+\S|(?:\*\*|__)[^*_]{2,50}(?:\*\*|__)\s*[:：]?\s*$)/;

const DEPENDENCY_INLINE_CUE_REGEX =
  /(?:\b(?:depends?\s+on|dependent\s+on|blocked\s+by|blocking\s+on|requires?|waiting\s+(?:on|for)|pre-?requisites?|prereqs?|after\s+merging|once\s+(?:we\s+merge|merging)|must\s+(?:merge|finish|complete)\s+first|should\s+(?:merge|be\s+merged)\s+(?:before|first))\b|پیش[\s‌]?نیاز(?:ش|ها|های)?|وابسته\s+به|وابستگی(?:\s+به)?|بلاک(?:\s+شده)?\s*(?:توسط|روی|به|از)|مسدود(?:\s+شده)?\s*(?:توسط|روی|به)|نیازمند(?:\s+(?:تکمیل|انجام|مرج))?|منتظر(?:\s+(?:تکمیل|انجام|مرج))?|بعد\s+از(?:\s+(?:تکمیل|انجام|مرج))?|پس\s+از(?:\s+(?:تکمیل|انجام|مرج))?|تا\s+وقتی|اول\s+باید|ابتدا\s+باید|قبل\s+از\s+(?:مرج|انجام|ادامه|شروع))/i;

const DEPENDENCY_SUFFIX_CUE_REGEX =
  /(?:needs?\s+to\s+be\s+(?:merged|done|completed|closed)|must\s+be\s+(?:merged|done|completed|closed)|should\s+(?:merge|be\s+merged)\s+first|blocks?\s+this|is\s+a\s+pre-?req(?:uisite)?|is\s+required\s+first|باید\s+(?:اول\s+|ابتدا\s+)?(?:مرج|انجام|تکمیل|بسته)\s+(?:بشه|بشود|شود|شه)|مرج\s+(?:بشه|بشود|شود)|انجام\s+(?:بشه|بشود|شود)|تکمیل\s+(?:بشه|بشود|شود)|بلاک\s+کرده|پیش[\s‌]?نیاز(?:شه|ش\s+هست|ه|است))/i;

const PR_TASK_LINK_KEYWORD_REGEX =
  /(?:\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|relates?(?:\s+to)?|related(?:\s+to)?|ref(?:s|erences?)?|link(?:s|ed)?(?:\s+to)?|connect(?:s|ed)?(?:\s+to)?|implement(?:s|ed)?|address(?:es|ed)?|complete(?:s|d)?|part\s+of|for\s+(?:issue|task)|task|issue|ticket|card|story|tracking)\b|مربوط\s+به|مرتبط\s+با|وصل\s+(?:به|می‌شه\s+به|میشه\s+به|است\s+به)|متصل\s+به|لینک\s+(?:به|شده\s+به)|تسک|ایشو|کارت|برای\s+(?:تسک|ایشو|کارت)?|بستن|حل|رفع|انجام|پیاده‌سازی|پیاده\s+سازی|تکمیل)/i;

const NON_LINK_EXCLUSION_REGEX =
  /(?:\b(?:similar\s+to|duplicate\s+of|replaces?|instead\s+of|supersedes?|follow[\s-]?up\s+to|unlike|compared\s+to)\b|مشابه|تکراری|جایگزین|به\s+جای)/i;

const REVERSE_DEPENDENCY_HEADER_REGEX =
  /^(?:#{1,6}\s*|(?:\*\*|__)\s*)?(?:blocks?|blocking|unblocks?|parent(?:\s+(?:issue|task|epic))?|part\s+of|sub-?task\s+of|needed\s+for|required\s+(?:for|by)|بلاک[\s‌]?کننده|مسدود[\s‌]?کننده|ایشو(?:ی)?\s+والد|تسک\s+والد|والد|بخشی\s+از|زیرتسک(?:\s+ایشو)?|برای\s+تکمیل)\s*(?:\*\*|__)?\s*(?:[:：\-–—]\s*(.*))?$/i;

const REVERSE_DEPENDENCY_INLINE_REGEX =
  /(?:\b(?:blocks?|blocking(?!\s+on)|unblocks?|part\s+of|sub-?task\s+of|child\s+of|parent(?:\s+(?:issue|task|epic))?\s*[:：]|needed\s+for|required\s+(?:for|by)|contributes?\s+to|tracked\s+(?:in|by))\b|بلاک[\s‌]?کننده(?:\s+ایشو|\s+تسک)?|مسدود[\s‌]?کننده(?:\s+ایشو|\s+تسک)?|بخشی\s+از(?:\s+ایشو|\s+تسک)?|زیرتسک(?:\s+ایشو|\s+تسک)?|زیرمجموعه(?:\s+ایشو|\s+تسک)?|برای\s+تکمیل(?:\s+ایشو|\s+تسک)?|این\s+(?:ایشو|تسک)\s+پیش[\s‌]?نیاز|ایشو(?:ی)?\s+والد\s*[:：]|والد\s*[:：])/i;

const CHECKBOX_LINE_REGEX = /^\s*[-*•+]\s*\[([ xX✓✔])\]\s*(.+)$/;
const BULLET_LINE_REGEX = /^\s*(?:[-*•+]|\d+[.)])\s+(.+)$/;

const TEXT_PREREQ_CLAUSE_PATTERNS: RegExp[] = [
  /(?:blocked\s+by|depends?\s+on|pre-?requisites?\s*[:\-]|prereqs?\s*[:\-]|dependenc(?:y|ies)\s*[:\-]|waiting\s+(?:on|for)|must\s+wait\s+for)\s+([^.\n;؛!?]{5,180})/i,
  /before\s+merging\s*,?\s*(?:we\s+|this\s+)?(?:need\s+to|must|should)\s+([^.\n;؛!?]{5,180})/i,
  /(?:پیش[\s‌]?نیاز(?:ش|ها|های\s+(?:انجام\s+)?(?:این\s+)?(?:تسک|کار|ایشو|PR))?\s*(?:اینه\s+که|این\s+است\s+که|[:：\-–—])?\s*|وابسته\s+به\s+|وابستگی\s*[:：\-–—]\s*|بلاک(?:\s+شده)?\s+(?:روی|توسط|به)\s+|مسدود(?:\s+شده)?\s+(?:روی|توسط)\s+)([^.\n;؛!?]{5,180})/i,
  /(?:قبل\s+از\s+(?:مرج|ادامه|انجام|شروع)(?:\s+این\s+(?:تسک|کار|PR|ایشو))?\s+(?:باید|لازمه|لازم\s+است)\s+|(?:اول|ابتدا)\s+باید\s+)([^.\n;؛!?]{5,180})/i,
];

function dedupeRefs(refs: ParsedGitHubRef[]): ParsedGitHubRef[] {
  const seen = new Set<string>();
  const out: ParsedGitHubRef[] = [];
  for (const r of refs) {
    const key = `${(r.owner || '').toLowerCase()}/${(r.repoName || '').toLowerCase()}#${r.number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/**
 * Extracts issue references that a Pull Request implements/connects to from its
 * description, title, branch name, or author comments — even when GitHub's
 * native Development link / closingIssuesReferences was not set.
 */
export function extractLinkedIssuesFromPrText(params: {
  title: string;
  body?: string | null;
  headRefName?: string | null;
  authorComments?: Array<string | null | undefined>;
}): ParsedGitHubRef[] {
  const found: ParsedGitHubRef[] = [];

  const collectFromSegment = (segment: string, allowBareRef: boolean) => {
    const trimmed = segment.trim();
    if (!trimmed) return;
    if (NON_LINK_EXCLUSION_REGEX.test(trimmed)) return;

    // If a line starts with a link and later mentions a dependency (e.g., "Related to #10, depends on #8"),
    // slice only the part BEFORE the dependency cue for task linking.
    let candidateSegment = trimmed;
    const depMatch = DEPENDENCY_INLINE_CUE_REGEX.exec(trimmed);
    if (depMatch) {
      if (depMatch.index <= 2) return;
      candidateSegment = trimmed.slice(0, depMatch.index).trim();
      if (!candidateSegment) return;
    }

    const refs = extractGitHubRefs(candidateSegment).filter((r) => r.kind !== 'pull_request');
    if (refs.length === 0) return;

    const hasExplicitIssueUrl = refs.some((r) => r.kind === 'issue' && Boolean(r.rawUrl));
    const hasExplicitIssueKeyword = PR_TASK_LINK_KEYWORD_REGEX.test(candidateSegment);
    const isBareRefLine =
      /^(?:[-*•+]\s*)?(?:https?:\/\/github\.com\/[^\s]+|[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+#\d+|[a-zA-Z][a-zA-Z0-9_.-]*#\d+|#\d+)(?:[\s,،]+(?:https?:\/\/github\.com\/[^\s]+|#\d+))*$/.test(
        candidateSegment,
      );

    if (allowBareRef || hasExplicitIssueUrl || hasExplicitIssueKeyword || isBareRefLine) {
      found.push(...refs);
    }
  };

  // 1. PR description (body)
  const cleanedBody = stripCodeCommentsAndQuotes(params.body);
  if (cleanedBody) {
    const lines = cleanedBody.split(/\r?\n/);
    let currentSection: 'none' | 'link' | 'dependency' | 'other' = 'none';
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

      const depHeaderMatch = DEPENDENCY_HEADER_REGEX.exec(line);
      if (depHeaderMatch) {
        currentSection = 'dependency';
        continue;
      }

      const linkHeaderMatch = LINK_SECTION_HEADER_REGEX.exec(line);
      if (linkHeaderMatch) {
        currentSection = 'link';
        if (linkHeaderMatch[1]) {
          collectFromSegment(linkHeaderMatch[1], true);
        }
        continue;
      }

      if (GENERIC_HEADING_REGEX.test(line)) {
        currentSection = 'other';
        continue;
      }

      if (currentSection === 'dependency') {
        continue;
      }

      collectFromSegment(line, currentSection === 'link');
    }
  }

  // 2. PR title (e.g. "[#12] Add auth", "Fix login (#12)", "Task 12: ...", "تسک 12 ...")
  if (params.title) {
    const title = params.title.trim();
    if (!DEPENDENCY_INLINE_CUE_REGEX.test(title) && !NON_LINK_EXCLUSION_REGEX.test(title)) {
      const titleRefs = extractGitHubRefs(title).filter((r) => r.kind !== 'pull_request');
      found.push(...titleRefs);
    }
  }

  // 3. PR author comments (if author clarified which task the PR belongs to in a comment)
  for (const commentBody of params.authorComments || []) {
    const cleaned = stripCodeCommentsAndQuotes(commentBody);
    if (!cleaned) continue;
    for (const rawLine of cleaned.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (DEPENDENCY_HEADER_REGEX.test(line)) break;
      // Require explicit keyword or direct GitHub issue URL in comments to avoid noise
      const refs = extractGitHubRefs(line).filter((r) => r.kind !== 'pull_request');
      if (refs.length === 0) continue;
      if (DEPENDENCY_INLINE_CUE_REGEX.test(line) || NON_LINK_EXCLUSION_REGEX.test(line)) continue;
      if (PR_TASK_LINK_KEYWORD_REGEX.test(line) || refs.some((r) => Boolean(r.rawUrl))) {
        found.push(...refs);
      }
    }
  }

  // 4. Branch name fallback ONLY if no issue references were found in body/title/comments
  if (found.length === 0 && params.headRefName) {
    const branch = params.headRefName.trim();
    const explicitBranchMatch =
      /(?:^|\/)(?:issue|task|ticket|gh)[-_/#]?(\d{1,5})(?:[-_/]|$)/i.exec(branch) ||
      /(?:^|\/)#?(\d{1,5})-[a-zA-Z]/.exec(branch);
    if (explicitBranchMatch) {
      const num = Number(explicitBranchMatch[1]);
      if (Number.isFinite(num) && num > 0 && (num < 2020 || num > 2035)) {
        found.push({
          kind: 'issue',
          number: num,
          owner: null,
          repoName: null,
          rawUrl: null,
        });
      }
    }
  }

  return dedupeRefs(found);
}

/**
 * Extracts explicit PR references pasted inside an Issue's description or comments
 * (e.g., when someone wrote "PR: #45" or pasted the PR URL without sidebar linking).
 */
export function extractLinkedPrsFromIssueText(params: {
  body?: string | null;
  comments?: Array<string | null | undefined>;
}): ParsedGitHubRef[] {
  const found: ParsedGitHubRef[] = [];

  const scanText = (rawText: string | null | undefined) => {
    const cleaned = stripCodeCommentsAndQuotes(rawText);
    if (!cleaned) return;
    let inDepSection = false;
    let blankRun = 0;

    for (const rawLine of cleaned.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) {
        blankRun += 1;
        if (blankRun >= 2) inDepSection = false;
        continue;
      }
      blankRun = 0;

      if (DEPENDENCY_HEADER_REGEX.test(line)) {
        inDepSection = true;
        continue;
      }
      if (GENERIC_HEADING_REGEX.test(line)) {
        inDepSection = false;
        continue;
      }
      if (inDepSection) continue;
      if (DEPENDENCY_INLINE_CUE_REGEX.test(line) || DEPENDENCY_SUFFIX_CUE_REGEX.test(line)) {
        continue;
      }
      if (NON_LINK_EXCLUSION_REGEX.test(line)) continue;

      const prRefs = extractGitHubRefs(line).filter((r) => r.kind === 'pull_request');
      if (prRefs.length > 0) {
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
 * Extracts task prerequisites & dependencies (both issue/PR references and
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
  } = params;

  const cleaned = stripCodeCommentsAndQuotes(text);
  if (!cleaned.trim()) return [];

  const results: ExtractedRawPrerequisite[] = [];

  const pushEntry = (
    ref: ParsedGitHubRef | null,
    textLabel: string | null,
    statusHint: PrerequisiteStatus,
  ) => {
    const finalStatus: PrerequisiteStatus = isResolvedThread ? 'done' : statusHint;
    if (!ref && (!textLabel || isPlaceholderText(textLabel))) return;
    results.push({
      ref,
      textLabel: textLabel && !isPlaceholderText(textLabel) ? textLabel : null,
      statusHint: finalStatus,
      source,
      fromCodeReview,
      notedBy,
      notedAt,
      sourcePrNumber,
    });
  };

  const parsePrerequisiteLine = (rawItem: string, checkboxState: 'open' | 'done' | null) => {
    const trimmed = rawItem.trim();
    if (!trimmed || isPlaceholderText(trimmed)) return;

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
        // Split inline comma/Persian-comma separated items if no long prose
        const inlineRefs = extractGitHubRefs(inlineRemainder);
        if (inlineRefs.length > 0) {
          for (const ref of inlineRefs) {
            pushEntry(
              ref,
              inlineRefs.length === 1 ? cleanDisplayText(inlineRemainder, 120) : null,
              fromCodeReview ? 'open' : 'unknown',
            );
          }
        } else {
          parsePrerequisiteLine(inlineRemainder, null);
        }
      }
      continue;
    }

    // Check if another section heading ends the dependency section
    if (GENERIC_HEADING_REGEX.test(line) || LINK_SECTION_HEADER_REGEX.test(line)) {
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

    // 3. Outside a section -> check for inline dependency cues (especially important for Comments & Code Reviews!)
    const checkboxMatch = CHECKBOX_LINE_REGEX.exec(line);
    const checkboxStatus: 'open' | 'done' | null = checkboxMatch
      ? checkboxMatch[1].trim() !== ''
        ? 'done'
        : 'open'
      : null;
    const effectiveLine = checkboxMatch ? checkboxMatch[2].trim() : line;

    const prefixCueMatch = DEPENDENCY_INLINE_CUE_REGEX.exec(effectiveLine);
    const suffixCueMatch = DEPENDENCY_SUFFIX_CUE_REGEX.exec(effectiveLine);

    // Avoid misreading reverse-blocking lines ("Blocks #29", "Part of #29", "این ایشو پیش‌نیاز #29 است")
    // as forward prerequisites of the current issue.
    if (REVERSE_DEPENDENCY_INLINE_REGEX.test(effectiveLine) && !suffixCueMatch) {
      continue;
    }

    if (prefixCueMatch || suffixCueMatch) {
      // Narrow to the dependency clause when a prefix cue appears after a non-dependency prefix (e.g. "Fixes #10, depends on #8")
      const refScanSegment =
        prefixCueMatch && !suffixCueMatch
          ? effectiveLine.slice(prefixCueMatch.index)
          : effectiveLine;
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
        const m = pattern.exec(effectiveLine);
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
 * Extracts parent / target issues that THIS issue blocks, contributes to, or is a sub-task of
 * (e.g., "Blocks matrica-agent#29", "Part of #29", "برای تکمیل matrica-agent#29").
 * When Issue B declares this toward Issue A, Issue A is waiting on Issue B.
 */
export function extractReverseDependencyTargetsFromIssueText(params: {
  body?: string | null;
  comments?: Array<string | null | undefined>;
}): ParsedGitHubRef[] {
  const found: ParsedGitHubRef[] = [];

  const scan = (rawText: string | null | undefined) => {
    const cleaned = stripCodeCommentsAndQuotes(rawText);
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
        if (revHeaderMatch[1]) {
          const refs = extractGitHubRefs(revHeaderMatch[1]).filter(
            (r) => r.kind !== 'pull_request',
          );
          found.push(...refs);
        }
        continue;
      }

      if (GENERIC_HEADING_REGEX.test(line) || LINK_SECTION_HEADER_REGEX.test(line)) {
        inReverseSection = false;
        continue;
      }

      if (NON_LINK_EXCLUSION_REGEX.test(line)) continue;

      if (inReverseSection) {
        const refs = extractGitHubRefs(line).filter((r) => r.kind !== 'pull_request');
        found.push(...refs);
        continue;
      }

      const revInlineMatch = REVERSE_DEPENDENCY_INLINE_REGEX.exec(line);
      if (revInlineMatch) {
        const slice = line.slice(revInlineMatch.index);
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

