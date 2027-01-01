import type { PendingKind } from '../types';

export interface PendingKindMeta {
  label: string;
  shortLabel: string;
  textClass: string;
  badgeClass: string;
  description: string;
  isUrgent?: boolean;
}

export const PENDING_KIND_META: Record<PendingKind, PendingKindMeta> = {
  code_review: {
    label: 'منتظر Code Review',
    shortLabel: 'Code Review',
    textClass: 'sem-text-amber',
    badgeClass: 'sem-amber',
    description: 'PR آماده بررسی است و منتظر تایید یا نظر ریویوئر است.',
  },
  changes_requested: {
    label: 'نیاز به اصلاح کد',
    shortLabel: 'نیاز به اصلاح',
    textClass: 'sem-text-coral',
    badgeClass: 'sem-coral',
    description: 'در Code Review درخواست تغییر ثبت شده و منتظر اصلاح توسعه‌دهنده است.',
    isUrgent: true,
  },
  commented_awaiting_author: {
    label: 'منتظر اقدام پس از کامنت',
    shortLabel: 'پاسخ به کامنت',
    textClass: 'sem-text-violet',
    badgeClass: 'sem-violet',
    description: 'ریویوئر روی PR کامنت ثبت کرده و منتظر اقدام بعدی ایجادکننده PR است.',
  },
  mentioned_awaiting_response: {
    label: 'منتظر پاسخ به منشن',
    shortLabel: 'منشن شده',
    textClass: 'sem-text-violet',
    badgeClass: 'sem-violet',
    description: 'در کامنت ایشو یا PR فردی منشن شده و هنوز پاسخی ثبت نکرده است.',
  },
  implementation: {
    label: 'منتظر پیاده‌سازی',
    shortLabel: 'پیاده‌سازی',
    textClass: 'sem-text-neutral',
    badgeClass: 'sem-neutral',
    description: 'ایشو به توسعه‌دهنده واگذار شده و هنوز PR آماده بررسی ارسال نشده است.',
  },
  ready_to_merge: {
    label: 'آماده Merge',
    shortLabel: 'آماده Merge',
    textClass: 'sem-text-emerald',
    badgeClass: 'sem-emerald',
    description: 'PR تایید شده و منتظر Merge نهایی است.',
  },
  waiting_on_external: {
    label: 'منتظر تکمیل پیش‌نیاز',
    shortLabel: 'منتظر پیش‌نیاز',
    textClass: 'sem-text-violet',
    badgeClass: 'sem-violet',
    description: 'تکمیل این ایشو منتظر انجام پیش‌نیازها و اقدام دیگران در ایشوها یا Pull Requestهای دیگر است.',
  },
  unassigned_implementation: {
    label: 'بدون مسئول پیاده‌سازی',
    shortLabel: 'بدون مسئول',
    textClass: 'sem-text-neutral',
    badgeClass: 'sem-neutral',
    description: 'ایشو باز است اما هیچ شخصی به آن Assign نشده است.',
  },
  unassigned_review: {
    label: 'نیاز به تعیین Reviewer',
    shortLabel: 'بدون Reviewer',
    textClass: 'sem-text-amber',
    badgeClass: 'sem-amber',
    description: 'PR باز و آماده بررسی است اما هنوز ریویوئری درخواست نشده است.',
  },
  blocked: {
    label: 'مسدود (Blocked)',
    shortLabel: 'مسدود',
    textClass: 'sem-text-coral',
    badgeClass: 'sem-coral',
    description: 'این مورد در برد پروژه در وضعیت Blocked قرار دارد.',
    isUrgent: true,
  },
  backlog: {
    label: 'بک‌لاگ',
    shortLabel: 'بک‌لاگ',
    textClass: 'sem-text-neutral',
    badgeClass: 'sem-neutral',
    description: 'در صف بک‌لاگ قرار دارد و هنوز برای پیاده‌سازی واگذار نشده است.',
  },
  completed: {
    label: 'تکمیل‌شده',
    shortLabel: 'تکمیل‌شده',
    textClass: 'sem-text-emerald',
    badgeClass: 'sem-emerald',
    description: 'ایشو یا PR بسته و تکمیل شده است.',
  },
};

export function formatRelativePersianTime(isoDate: string): string {
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return '—';
  const diffMs = Math.max(0, Date.now() - ts);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'هم‌اکنون';
  if (minutes < 60) return `${minutes} دقیقه پیش`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ساعت پیش`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} روز پیش`;
  const months = Math.floor(days / 30);
  return `${months} ماه پیش`;
}

export function formatShortDuration(isoDate: string): string {
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return '—';
  const diffMs = Math.max(0, Date.now() - ts);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function formatClockTime(isoDate: string, includeSeconds = false): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('fa-IR', {
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' } : {}),
  });
}

export function isSafeExternalUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getWaitingAgeHours(isoDate: string): number {
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return 0;
  return Math.max(0, (Date.now() - ts) / 3_600_000);
}

/**
 * Computes concise, unambiguous display labels for repositories by stripping
 * shared org/project prefixes (e.g. "matrica-dashboard" -> "Dashboard")
 * only when the shortened labels do not collide.
 * Full repository names are always preserved for tooltips and detail views.
 */
export function buildShortRepoNameMap(
  repositories: ReadonlyArray<{ id: string; name: string }>,
): Map<string, string> {
  const result = new Map<string, string>();
  if (repositories.length === 0) return result;

  // Step 1: Strip owner/ prefix if all repos share or have one
  const strippedOwner = repositories.map((repo) => {
    const slashIdx = repo.name.lastIndexOf('/');
    const base = slashIdx >= 0 ? repo.name.slice(slashIdx + 1) : repo.name;
    return { id: repo.id, full: repo.name, base };
  });

  // Step 2: Detect dominant dash/underscore prefix across >= 2 repos (or >= 50%)
  const prefixCounts = new Map<string, number>();
  for (const r of strippedOwner) {
    const match = r.base.match(/^([a-z0-9]+[-_])/i);
    if (match) {
      const p = match[1].toLowerCase();
      prefixCounts.set(p, (prefixCounts.get(p) || 0) + 1);
    }
  }

  let dominantPrefix: string | null = null;
  let dominantCount = 0;
  for (const [prefix, count] of prefixCounts.entries()) {
    if (count > dominantCount && count >= 2) {
      dominantPrefix = prefix;
      dominantCount = count;
    }
  }

  const formatSegment = (raw: string): string => {
    const trimmed = raw.replace(/^[-_]+|[-_]+$/g, '');
    if (!trimmed) return raw;
    // Title-case clean lowercase identifiers (e.g. "dashboard" -> "Dashboard", "control-plane" -> "Control Plane" or "control-plane")
    if (/^[a-z0-9]+$/.test(trimmed)) {
      if (trimmed.length <= 3 && /^(api|cli|sdk|ui|db|ops|k8s|ci|cd|ai|ml|web)$/i.test(trimmed)) {
        return trimmed.toUpperCase();
      }
      return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
    }
    if (/^[a-z0-9]+([-_][a-z0-9]+)+$/.test(trimmed)) {
      return trimmed
        .split(/[-_]/)
        .map((part) =>
          part.length <= 3 && /^(api|cli|sdk|ui|db|ops|k8s|web)$/i.test(part)
            ? part.toUpperCase()
            : part.charAt(0).toUpperCase() + part.slice(1),
        )
        .join('-');
    }
    return trimmed;
  };

  const candidates = strippedOwner.map((r) => {
    let candidate = r.base;
    if (dominantPrefix && r.base.toLowerCase().startsWith(dominantPrefix)) {
      const remainder = r.base.slice(dominantPrefix.length);
      if (remainder.length >= 2) {
        candidate = formatSegment(remainder);
      }
    } else if (strippedOwner.length > 1) {
      candidate = formatSegment(r.base);
    }
    return { ...r, candidate };
  });

  // Step 3: Verify uniqueness (avoid ambiguity)
  const seenCounts = new Map<string, number>();
  for (const c of candidates) {
    const k = c.candidate.toLowerCase();
    seenCounts.set(k, (seenCounts.get(k) || 0) + 1);
  }

  for (const c of candidates) {
    const isUnique = (seenCounts.get(c.candidate.toLowerCase()) || 0) === 1;
    const display = isUnique ? c.candidate : c.base;
    result.set(c.id, display);
    result.set(c.full.toLowerCase(), display);
  }

  return result;
}

export function resolveShortRepoName(
  repoName: string,
  shortNameMap?: Map<string, string>,
): string {
  if (!repoName) return '';
  if (shortNameMap) {
    const hit = shortNameMap.get(repoName.toLowerCase());
    if (hit) return hit;
  }
  const slashIdx = repoName.lastIndexOf('/');
  return slashIdx >= 0 ? repoName.slice(slashIdx + 1) : repoName;
}

export function formatRepoRef(
  targetRepoName: string | null | undefined,
  currentRepoName: string | null | undefined,
  number: number | null | undefined,
  kind: 'issue' | 'pull_request' | 'draft' = 'issue',
  shortNameMap?: Map<string, string>,
  targetOwner?: string | null,
  currentOwner?: string | null,
): string {
  const ownerDiffers =
    Boolean(targetOwner) &&
    Boolean(currentOwner) &&
    targetOwner!.toLowerCase() !== currentOwner!.toLowerCase();
  const showRepo =
    Boolean(targetRepoName) &&
    (ownerDiffers ||
      !currentRepoName ||
      targetRepoName!.toLowerCase() !== currentRepoName.toLowerCase());
  const repoPrefix = showRepo
    ? ownerDiffers
      ? `${targetOwner}/${targetRepoName!}`
      : resolveShortRepoName(targetRepoName!, shortNameMap)
    : '';
  if (number == null) return repoPrefix;
  if (kind === 'pull_request') {
    return showRepo ? `${repoPrefix}#${number}` : `PR #${number}`;
  }
  return `${repoPrefix}#${number}`;
}

/**
 * Formats a prerequisite or dependent identifier with its repository label ALWAYS included,
 * even when belonging to the current repository (e.g. "Infra #23", "Dashboard PR #91").
 */
export function formatPrerequisiteRef(
  targetRepoName: string | null | undefined,
  currentRepoName: string | null | undefined,
  number: number | null | undefined,
  kind: 'issue' | 'pull_request' | 'draft' = 'issue',
  shortNameMap?: Map<string, string>,
  targetOwner?: string | null,
  currentOwner?: string | null,
): string {
  const effectiveRepo = targetRepoName || currentRepoName || null;
  const ownerDiffers =
    Boolean(targetOwner) &&
    Boolean(currentOwner) &&
    targetOwner!.toLowerCase() !== currentOwner!.toLowerCase();

  const repoLabel = effectiveRepo
    ? ownerDiffers
      ? `${targetOwner}/${effectiveRepo}`
      : resolveShortRepoName(effectiveRepo, shortNameMap)
    : '';

  if (number == null) return repoLabel;
  const numberToken = kind === 'pull_request' ? `PR #${number}` : `#${number}`;
  return repoLabel ? `${repoLabel} ${numberToken}` : numberToken;
}

export function formatPrerequisiteSource(
  source: import('../types').PrerequisiteSource,
  sourcePrNumber?: number | null,
): string {
  switch (source) {
    case 'github_blocked_by':
      return 'بلاکر ثبت‌شده در گیتهاب';
    case 'code_review':
      return sourcePrNumber ? `کد ریویو PR #${sourcePrNumber}` : 'کد ریویو';
    case 'pr_stack':
      return sourcePrNumber ? `برنچ پایه PR #${sourcePrNumber}` : 'برنچ پایه PR';
    case 'pr_body':
      return sourcePrNumber ? `توضیحات PR #${sourcePrNumber}` : 'توضیحات PR';
    case 'issue_body':
      return 'توضیحات ایشو';
    case 'issue_comment':
      return 'کامنت ایشو';
    case 'project_field':
      return 'فیلد پروژه';
    case 'linked_pr_issue':
      return sourcePrNumber ? `PR مرتبط #${sourcePrNumber}` : 'PR در ایشوی دیگر';
    case 'sub_issue':
      return 'ایشوی زیرمجموعه / مرتبط';
  }
}
