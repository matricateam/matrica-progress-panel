import type { ProjectStatusResponse, TrackedItem } from '../types';
import {
  PENDING_KIND_META,
  formatClockTime,
  formatShortDuration,
  getWaitingAgeHours,
} from './formatters';

export type ViewMode = 'action_by' | 'waiting_for' | 'repos' | 'table';
export type ActionFilter = 'active' | 'code_review' | 'implementation' | 'backlog_blocked' | 'all';
export type SortMode = 'oldest_waiting' | 'recent_updated' | 'priority' | 'repo';
export type PriorityFilter = 'all' | 'P0' | 'P1' | 'P2' | 'bug';
export type DensityMode = 'detailed' | 'compact';

export type PriorityLevel = 'P0' | 'P1' | 'P2' | null;

export interface ItemExtractedMeta {
  priority: PriorityLevel;
  priorityRank: number; // 0 = P0, 1 = P1, 2 = P2, 99 = none
  isBug: boolean;
}

export function extractItemMeta(item: TrackedItem): ItemExtractedMeta {
  const priorityStr = (item.priority || '').trim().toLowerCase();
  const labelNames = item.labels.map((l) => l.name.trim().toLowerCase());
  const titleLower = item.title.toLowerCase();
  const combined = `${priorityStr} ${labelNames.join(' ')} ${titleLower}`;

  let priority: PriorityLevel = null;
  let priorityRank = 99;

  if (
    /\bp0\b/.test(combined) ||
    priorityStr === 'urgent' ||
    priorityStr === 'critical' ||
    priorityStr === 'blocker' ||
    labelNames.some((l) => l === 'p0' || l === 'priority: p0' || l === 'critical' || l === 'urgent')
  ) {
    priority = 'P0';
    priorityRank = 0;
  } else if (
    /\bp1\b/.test(combined) ||
    priorityStr === 'high' ||
    labelNames.some((l) => l === 'p1' || l === 'priority: p1' || l === 'high')
  ) {
    priority = 'P1';
    priorityRank = 1;
  } else if (
    /\bp2\b/.test(combined) ||
    priorityStr === 'medium' ||
    labelNames.some((l) => l === 'p2' || l === 'priority: p2' || l === 'medium')
  ) {
    priority = 'P2';
    priorityRank = 2;
  }

  const isBug =
    labelNames.some((l) => l.includes('bug') || l.includes('باگ') || l === 'defect' || l === 'hotfix') ||
    /(^|\s|\[)(bug|fix|hotfix)(\s|\]|:)/i.test(item.title) ||
    item.title.includes('باگ');

  return { priority, priorityRank, isBug };
}

export type SlaTier = 'neutral' | 'warning' | 'urgent';

export interface SlaBadgeInfo {
  tier: SlaTier;
  durationText: string;
  badgeClass: string;
  label: string;
}

export function getSlaBadgeInfo(
  waitingSince: string,
  pendingCategory: TrackedItem['pendingCategory'],
  pendingKind: TrackedItem['pendingKind'],
): SlaBadgeInfo {
  const durationText = formatShortDuration(waitingSince);
  const hours = getWaitingAgeHours(waitingSince);

  if (pendingCategory === 'completed' || pendingCategory === 'backlog' || pendingKind === 'backlog') {
    return {
      tier: 'neutral',
      durationText,
      badgeClass:
        'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/15 dark:bg-slate-800/80 dark:text-slate-400 dark:ring-slate-700',
      label: `مدت زمان: ${durationText}`,
    };
  }

  if (hours >= 24) {
    return {
      tier: 'urgent',
      durationText,
      badgeClass:
        'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/25 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/30 font-semibold',
      label: `فوری (بیش از ۲۴ ساعت): ${durationText}`,
    };
  }

  if (hours >= 4) {
    return {
      tier: 'warning',
      durationText,
      badgeClass:
        'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25 font-medium',
      label: `هشدار (۴ تا ۲۴ ساعت): ${durationText}`,
    };
  }

  return {
    tier: 'neutral',
    durationText,
    badgeClass:
      'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/15 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
    label: `عادی (کمتر از ۴ ساعت): ${durationText}`,
  };
}

export interface UrlFilterState {
  viewMode: ViewMode;
  actionFilter: ActionFilter;
  selectedRepoId: string | null;
  selectedPersonId: string | null;
  searchQuery: string;
  sortMode: SortMode;
  priorityFilter: PriorityFilter;
  showCompleted: boolean;
  density: DensityMode;
  itemId: string | null;
}

const VALID_VIEWS: ReadonlySet<string> = new Set(['action_by', 'waiting_for', 'repos', 'table']);
const VALID_STAGES: ReadonlySet<string> = new Set([
  'active',
  'code_review',
  'implementation',
  'backlog_blocked',
  'all',
]);
const VALID_SORTS: ReadonlySet<string> = new Set([
  'oldest_waiting',
  'recent_updated',
  'priority',
  'repo',
]);
const VALID_PRIORITIES: ReadonlySet<string> = new Set(['all', 'P0', 'P1', 'P2', 'bug']);
const VALID_DENSITIES: ReadonlySet<string> = new Set(['detailed', 'compact']);

export function readUrlFilterState(): UrlFilterState {
  if (typeof window === 'undefined') {
    return {
      viewMode: 'action_by',
      actionFilter: 'active',
      selectedRepoId: null,
      selectedPersonId: null,
      searchQuery: '',
      sortMode: 'oldest_waiting',
      priorityFilter: 'all',
      showCompleted: false,
      density: 'detailed',
      itemId: null,
    };
  }

  const params = new URLSearchParams(window.location.search);
  const rawView = params.get('tab');
  const rawStage = params.get('stage');
  const rawSort = params.get('sort');
  const rawPriority = params.get('priority');
  const rawDensity = params.get('density');

  return {
    viewMode: rawView && VALID_VIEWS.has(rawView) ? (rawView as ViewMode) : 'action_by',
    actionFilter:
      rawStage && VALID_STAGES.has(rawStage) ? (rawStage as ActionFilter) : 'active',
    selectedRepoId: params.get('repo') || null,
    selectedPersonId: params.get('person') || null,
    searchQuery: params.get('q') || '',
    sortMode: rawSort && VALID_SORTS.has(rawSort) ? (rawSort as SortMode) : 'oldest_waiting',
    priorityFilter:
      rawPriority && VALID_PRIORITIES.has(rawPriority)
        ? (rawPriority as PriorityFilter)
        : 'all',
    showCompleted: params.get('completed') === '1',
    density: rawDensity && VALID_DENSITIES.has(rawDensity) ? (rawDensity as DensityMode) : 'detailed',
    itemId: params.get('item') || null,
  };
}

export function writeUrlFilterState(state: UrlFilterState): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams();
  if (state.viewMode !== 'action_by') params.set('tab', state.viewMode);
  if (state.actionFilter !== 'active') params.set('stage', state.actionFilter);
  if (state.selectedRepoId) params.set('repo', state.selectedRepoId);
  if (state.selectedPersonId) params.set('person', state.selectedPersonId);
  if (state.searchQuery.trim()) params.set('q', state.searchQuery.trim());
  if (state.sortMode !== 'oldest_waiting') params.set('sort', state.sortMode);
  if (state.priorityFilter !== 'all') params.set('priority', state.priorityFilter);
  if (state.showCompleted) params.set('completed', '1');
  if (state.density !== 'detailed') params.set('density', state.density);
  if (state.itemId) params.set('item', state.itemId);

  const query = params.toString();
  const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextUrl !== currentUrl) {
    window.history.replaceState(null, '', nextUrl);
  }
}

export function generateStandupMarkdown(data: ProjectStatusResponse): string {
  const totalAll = data.summary.totalPending + data.summary.completedCount;
  const pct = totalAll > 0 ? Math.round((data.summary.completedCount / totalAll) * 100) : 0;
  const timeStr = formatClockTime(data.fetchedAt);

  const activeItems = data.items.filter(
    (it) => it.pendingKind !== 'completed' && it.pendingKind !== 'backlog',
  );
  const urgentItems = activeItems
    .filter((it) => getWaitingAgeHours(it.waitingSince) >= 24)
    .sort((a, b) => new Date(a.waitingSince).getTime() - new Date(b.waitingSince).getTime());

  const reviewItems = activeItems.filter(
    (it) =>
      it.pendingKind === 'code_review' ||
      it.pendingKind === 'unassigned_review' ||
      it.pendingKind === 'ready_to_merge',
  );

  const blockedItems = data.items.filter(
    (it) => it.pendingKind === 'blocked' || it.pendingKind === 'waiting_on_external',
  );

  const formatLine = (it: TrackedItem) => {
    const ref = it.number != null ? `${it.repoName}#${it.number}` : it.repoName;
    const actors =
      it.waitingOn.length > 0
        ? it.waitingOn.map((p) => p.displayName).join('، ')
        : 'بدون مسئول';
    const meta = PENDING_KIND_META[it.pendingKind].shortLabel;
    const dur = formatShortDuration(it.waitingSince);
    const { priority } = extractItemMeta(it);
    const prioPrefix = priority ? `[${priority}] ` : '';
    return `- ${prioPrefix}**${it.title}** (\`${ref}\`) — ${meta} · مسئول: ${actors} · انتظار: ${dur}`;
  };

  const lines: string[] = [
    `## خلاصه استندآپ — ${data.projectTitle} (ساعت ${timeStr})`,
    `پیشرفت کل: **${data.summary.completedCount} از ${totalAll}** (${pct}%) · فعال: **${data.summary.activePending}** · کد ریویو: **${data.summary.codeReviewPending}** · پیاده‌سازی/اصلاح: **${data.summary.implementationPending}**`,
    '',
  ];

  if (urgentItems.length > 0) {
    lines.push(`### موارد فوری (بیش از ۲۴ ساعت در انتظار — ${urgentItems.length} مورد)`);
    for (const it of urgentItems.slice(0, 8)) {
      lines.push(formatLine(it));
    }
    if (urgentItems.length > 8) lines.push(`- ... و ${urgentItems.length - 8} مورد دیگر`);
    lines.push('');
  }

  if (reviewItems.length > 0) {
    lines.push(`### منتظر Code Review و آماده Merge (${reviewItems.length} مورد)`);
    for (const it of reviewItems.slice(0, 8)) {
      lines.push(formatLine(it));
    }
    if (reviewItems.length > 8) lines.push(`- ... و ${reviewItems.length - 8} مورد دیگر`);
    lines.push('');
  }

  if (blockedItems.length > 0) {
    lines.push(`### مسدود و منتظر پیش‌نیاز (${blockedItems.length} مورد)`);
    for (const it of blockedItems.slice(0, 6)) {
      lines.push(formatLine(it));
    }
    if (blockedItems.length > 6) lines.push(`- ... و ${blockedItems.length - 6} مورد دیگر`);
    lines.push('');
  }

  // Per-person summary
  const byPerson = new Map<string, { name: string; count: number; review: number; impl: number }>();
  for (const it of activeItems) {
    for (const p of it.waitingOn) {
      const existing = byPerson.get(p.id) || { name: p.displayName, count: 0, review: 0, impl: 0 };
      existing.count += 1;
      if (it.pendingCategory === 'code_review') existing.review += 1;
      else if (it.pendingCategory === 'implementation') existing.impl += 1;
      byPerson.set(p.id, existing);
    }
  }

  const personList = Array.from(byPerson.values()).sort((a, b) => b.count - a.count);
  if (personList.length > 0) {
    lines.push('### بار کاری فعلی اعضای تیم');
    for (const p of personList) {
      lines.push(`- **${p.name}**: ${p.count} مورد (${p.review} ریویو · ${p.impl} پیاده‌سازی/اصلاح)`);
    }
  }

  return lines.join('\n').trim();
}
