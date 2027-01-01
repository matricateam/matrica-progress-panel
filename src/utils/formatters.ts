import type { PendingKind } from '../types';

export interface PendingKindMeta {
  label: string;
  shortLabel: string;
  textClass: string;
  badgeClass: string;
  description: string;
}

export const PENDING_KIND_META: Record<PendingKind, PendingKindMeta> = {
  code_review: {
    label: 'منتظر Code Review',
    shortLabel: 'Code Review',
    textClass: 'text-amber-700 dark:text-amber-400',
    badgeClass:
      'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25',
    description: 'PR آماده بررسی است و منتظر تایید یا نظر ریویوئر است.',
  },
  changes_requested: {
    label: 'نیاز به اصلاح کد',
    shortLabel: 'نیاز به اصلاح',
    textClass: 'text-rose-700 dark:text-rose-400',
    badgeClass:
      'bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25',
    description: 'در Code Review درخواست تغییر ثبت شده و منتظر اصلاح توسعه‌دهنده است.',
  },
  commented_awaiting_author: {
    label: 'منتظر اقدام پس از کامنت',
    shortLabel: 'پاسخ به کامنت',
    textClass: 'text-orange-700 dark:text-orange-400',
    badgeClass:
      'bg-orange-50 text-orange-800 ring-1 ring-inset ring-orange-600/20 dark:bg-orange-500/15 dark:text-orange-300 dark:ring-orange-400/25',
    description: 'ریویوئر روی PR کامنت ثبت کرده و منتظر اقدام بعدی ایجادکننده PR است.',
  },
  mentioned_awaiting_response: {
    label: 'منتظر پاسخ به منشن',
    shortLabel: 'منشن شده',
    textClass: 'text-violet-700 dark:text-violet-400',
    badgeClass:
      'bg-violet-50 text-violet-800 ring-1 ring-inset ring-violet-600/20 dark:bg-violet-500/15 dark:text-violet-300 dark:ring-violet-400/25',
    description: 'در کامنت ایشو یا PR فردی منشن شده و هنوز پاسخی ثبت نکرده است.',
  },
  implementation: {
    label: 'منتظر پیاده‌سازی',
    shortLabel: 'پیاده‌سازی',
    textClass: 'text-blue-700 dark:text-blue-400',
    badgeClass:
      'bg-blue-50 text-blue-800 ring-1 ring-inset ring-blue-600/20 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-400/25',
    description: 'ایشو به توسعه‌دهنده واگذار شده و هنوز PR آماده بررسی ارسال نشده است.',
  },
  ready_to_merge: {
    label: 'آماده Merge',
    shortLabel: 'آماده Merge',
    textClass: 'text-emerald-700 dark:text-emerald-400',
    badgeClass:
      'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25',
    description: 'PR تایید شده و منتظر Merge نهایی است.',
  },
  waiting_on_external: {
    label: 'منتظر تکمیل پیش‌نیاز',
    shortLabel: 'منتظر پیش‌نیاز',
    textClass: 'text-indigo-700 dark:text-indigo-400',
    badgeClass:
      'bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-400/25',
    description: 'تکمیل این ایشو منتظر انجام پیش‌نیازها و اقدام دیگران در ایشوها یا Pull Requestهای دیگر است.',
  },
  unassigned_implementation: {
    label: 'بدون مسئول پیاده‌سازی',
    shortLabel: 'بدون مسئول',
    textClass: 'text-slate-600 dark:text-slate-400',
    badgeClass:
      'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-500/20 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-600/40',
    description: 'ایشو باز است اما هیچ شخصی به آن Assign نشده است.',
  },
  unassigned_review: {
    label: 'نیاز به تعیین Reviewer',
    shortLabel: 'بدون Reviewer',
    textClass: 'text-amber-800 dark:text-amber-300',
    badgeClass:
      'bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-600/25 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30',
    description: 'PR باز و آماده بررسی است اما هنوز ریویوئری درخواست نشده است.',
  },
  blocked: {
    label: 'مسدود (Blocked)',
    shortLabel: 'مسدود',
    textClass: 'text-rose-700 dark:text-rose-400',
    badgeClass:
      'bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25',
    description: 'این مورد در برد پروژه در وضعیت Blocked قرار دارد.',
  },
  backlog: {
    label: 'بک‌لاگ',
    shortLabel: 'بک‌لاگ',
    textClass: 'text-slate-600 dark:text-slate-400',
    badgeClass:
      'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/15 dark:bg-slate-800/80 dark:text-slate-400 dark:ring-slate-700',
    description: 'در صف بک‌لاگ قرار دارد و هنوز برای پیاده‌سازی واگذار نشده است.',
  },
  completed: {
    label: 'تکمیل‌شده',
    shortLabel: 'تکمیل‌شده',
    textClass: 'text-emerald-700 dark:text-emerald-400',
    badgeClass:
      'bg-emerald-50/80 text-emerald-700 ring-1 ring-inset ring-emerald-600/15 dark:bg-emerald-500/10 dark:text-emerald-400 dark:ring-emerald-500/20',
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

export function formatRepoRef(
  targetRepoName: string | null | undefined,
  currentRepoName: string | null | undefined,
  number: number | null | undefined,
  kind: 'issue' | 'pull_request' | 'draft' = 'issue',
): string {
  const showRepo =
    Boolean(targetRepoName) &&
    (!currentRepoName || targetRepoName!.toLowerCase() !== currentRepoName.toLowerCase());
  const repoPrefix = showRepo ? `${targetRepoName}` : '';
  if (number == null) return repoPrefix;
  if (kind === 'pull_request') {
    return showRepo ? `${repoPrefix}#${number}` : `PR #${number}`;
  }
  return `${repoPrefix}#${number}`;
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
