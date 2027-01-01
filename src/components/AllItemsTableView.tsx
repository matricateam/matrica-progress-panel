import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpLeft,
  CheckCircle2,
  Circle,
  CircleAlert,
  Clock,
  GitPullRequest,
  Link2,
} from 'lucide-react';
import type { PersonInfo, TrackedItem } from '../types';
import {
  PENDING_KIND_META,
  formatRelativePersianTime,
  formatRepoRef,
  formatShortDuration,
  getWaitingAgeHours,
  isSafeExternalUrl,
} from '../utils/formatters';
import {
  extractItemMeta,
  getSlaBadgeInfo,
  type DensityMode,
} from '../utils/itemMeta';
import { IssueCardRow, PriorityChips, type PrChipLink } from './IssueCardRow';
import { PersonAvatar } from './PersonAvatar';

interface AllItemsTableViewProps {
  items: TrackedItem[];
  density: DensityMode;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
}

type TableSortKey = 'priority' | 'wait' | 'repo';
type SortDirection = 'asc' | 'desc';

interface HoverPreviewState {
  item: TrackedItem;
  top: number | null;
  bottom: number | null;
  left: number;
  width: number;
  placement: 'below' | 'above';
}

function TableRowHoverPreview({ preview }: { preview: HoverPreviewState | null }) {
  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {preview && (
        <motion.div
          key={preview.item.id}
          role="tooltip"
          aria-hidden="true"
          initial={{ opacity: 0, y: preview.placement === 'below' ? -4 : 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: preview.placement === 'below' ? -4 : 4 }}
          transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
          style={{
            position: 'fixed',
            left: preview.left,
            width: preview.width,
            ...(preview.top !== null ? { top: preview.top } : {}),
            ...(preview.bottom !== null ? { bottom: preview.bottom } : {}),
          }}
          className="pointer-events-none z-40 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm shadow-xl shadow-slate-900/12 dark:shadow-black/60 overflow-hidden"
        >
          <HoverPreviewBody item={preview.item} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function HoverPreviewBody({ item }: { item: TrackedItem }) {
  const meta = PENDING_KIND_META[item.pendingKind];
  const sla = getSlaBadgeInfo(item.waitingSince, item.pendingCategory, item.pendingKind);

  const directActions = (item.actions ?? []).filter(
    (act) =>
      act.actor !== null ||
      act.pendingKind === 'unassigned_review' ||
      act.pendingKind === 'unassigned_implementation',
  );
  const externalEntries = item.externalWaitingOn ?? [];
  const openPrs = item.linkedPrs.filter((p) => p.state === 'OPEN');
  const displayPrs = openPrs.length > 0 ? openPrs : item.linkedPrs;

  return (
    <div dir="rtl" className="text-right">
      <div className="px-4 py-3 border-b border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <PriorityChips item={item} />
            {item.number !== null && (
              <span
                dir="ltr"
                className="font-mono text-xs text-slate-400 dark:text-slate-400 tabular-nums shrink-0"
              >
                {item.kind === 'pull_request' ? `PR #${item.number}` : `#${item.number}`}
              </span>
            )}
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
              {item.title}
            </span>
          </div>
          <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400">
            <span dir="ltr" className="font-mono text-slate-700 dark:text-slate-300 font-medium">
              {item.repoName}
            </span>
            {item.projectStatus && (
              <>
                <span aria-hidden="true">·</span>
                <span>{item.projectStatus}</span>
              </>
            )}
            {item.waitingSummary && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-600 dark:text-slate-300">{item.waitingSummary}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 pt-0.5">
          <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap ${meta.badgeClass}`}>
            {meta.label}
          </span>
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] tabular-nums whitespace-nowrap ${sla.badgeClass}`}>
            <Clock className="w-3 h-3" />
            <span dir="ltr">{formatShortDuration(item.waitingSince)}</span>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-12 divide-x divide-slate-200/70 dark:divide-slate-800 text-xs">
        <div className="col-span-3 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            مسئول اقدام
          </div>
          {directActions.length > 0 ? (
            <ul className="space-y-1.5">
              {directActions.slice(0, 3).map((act) => (
                <li key={act.id} className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {act.actor && <PersonAvatar person={act.actor} size="xs" />}
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {act.actor ? act.actor.displayName : 'تعیین نشده'}
                    </span>
                  </div>
                  <span className={`text-[11px] font-medium shrink-0 ${PENDING_KIND_META[act.pendingKind].textClass}`}>
                    {PENDING_KIND_META[act.pendingKind].shortLabel}
                  </span>
                </li>
              ))}
            </ul>
          ) : item.waitingOn.length > 0 ? (
            <ul className="space-y-1.5">
              {item.waitingOn.slice(0, 3).map((person) => (
                <li key={person.id} className="flex items-center gap-1.5">
                  <PersonAvatar person={person} size="xs" />
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {person.displayName}
                  </span>
                </li>
              ))}
            </ul>
          ) : externalEntries.length > 0 ? (
            <ul className="space-y-1.5">
              {externalEntries.slice(0, 3).map((ext) => (
                <li key={ext.id} className="flex items-center gap-1.5 min-w-0">
                  {ext.person && <PersonAvatar person={ext.person} size="xs" />}
                  <span className="font-medium text-indigo-700 dark:text-indigo-400 truncate">
                    {ext.person ? ext.person.displayName : 'تعیین‌نشده'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-slate-400">—</div>
          )}
        </div>

        <div className="col-span-2 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            منتظر نتیجه
          </div>
          {item.requestersWaiting.length > 0 ? (
            <div className="space-y-1.5">
              {item.requestersWaiting.slice(0, 3).map((person) => (
                <div key={person.id} className="flex items-center gap-1.5 min-w-0">
                  <PersonAvatar person={person} size="xs" />
                  <span className="text-slate-700 dark:text-slate-200 font-medium truncate">
                    {person.displayName}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-slate-400">—</div>
          )}
        </div>

        <div className="col-span-4 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            پیش‌نیازها و وابستگی‌ها
          </div>
          {item.prerequisites.length > 0 ? (
            <ul className="space-y-1.5">
              {item.prerequisites.slice(0, 3).map((prereq) => {
                const isDone = prereq.status === 'done';
                const isOpen = prereq.status === 'open';
                return (
                  <li key={prereq.id} className="flex items-start gap-1.5 min-w-0">
                    {isDone ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : isOpen ? (
                      <CircleAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <Circle className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <span className={`truncate ${isDone ? 'text-slate-400 line-through' : 'text-slate-700 dark:text-slate-200'}`}>
                      {prereq.label}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="text-slate-400">پیش‌نیازی ثبت نشده</div>
          )}

          {(item.blockingItems ?? []).length > 0 && (
            <div className="pt-1 border-t border-slate-200/70 dark:border-slate-800 flex items-center gap-1.5 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
              <Link2 className="w-3 h-3 shrink-0" />
              <span>مسدودکننده {item.blockingItems!.length} مورد</span>
            </div>
          )}
        </div>

        <div className="col-span-3 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            PR مرتبط
          </div>
          {displayPrs.length > 0 ? (
            <ul className="space-y-1.5">
              {displayPrs.slice(0, 2).map((pr) => (
                <li key={pr.id} className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-1 font-mono text-slate-700 dark:text-slate-200 font-medium">
                    <GitPullRequest className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span dir="ltr">
                      {formatRepoRef(pr.repoName, item.repoName, pr.number, 'pull_request')}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {pr.title}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-slate-400">—</div>
          )}
        </div>
      </div>
    </div>
  );
}

export function AllItemsTableView({
  items,
  density,
  onSelectItem,
  onSelectItemById,
}: AllItemsTableViewProps) {
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const [hoverPreview, setHoverPreview] = useState<HoverPreviewState | null>(null);
  const [sortKey, setSortKey] = useState<TableSortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDirection>('asc');

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const hidePreview = useCallback(() => {
    clearHoverTimer();
    setHoverPreview(null);
  }, [clearHoverTimer]);

  useEffect(() => {
    const handleDismiss = () => hidePreview();
    window.addEventListener('scroll', handleDismiss, { passive: true, capture: true });
    window.addEventListener('resize', handleDismiss);
    return () => {
      window.removeEventListener('scroll', handleDismiss, { capture: true });
      window.removeEventListener('resize', handleDismiss);
      clearHoverTimer();
    };
  }, [hidePreview, clearHoverTimer]);

  const handleSortHeader = (key: TableSortKey) => {
    if (sortKey === key) {
      if (sortDir === 'asc') {
        setSortDir('desc');
      } else {
        setSortKey(null);
      }
    } else {
      setSortKey(key);
      // Wait duration defaults to longest waiting first (desc hours = oldest timestamp)
      setSortDir(key === 'wait' ? 'desc' : 'asc');
    }
  };

  const sortedItems = useMemo(() => {
    if (!sortKey) return items;
    const copy = [...items];
    copy.sort((a, b) => {
      if (a.pendingKind === 'completed' && b.pendingKind !== 'completed') return 1;
      if (a.pendingKind !== 'completed' && b.pendingKind === 'completed') return -1;

      let cmp = 0;
      if (sortKey === 'priority') {
        const metaA = extractItemMeta(a);
        const metaB = extractItemMeta(b);
        cmp = metaA.priorityRank - metaB.priorityRank;
        if (cmp === 0 && metaA.isBug !== metaB.isBug) {
          cmp = metaA.isBug ? -1 : 1;
        }
        if (cmp === 0) {
          cmp = new Date(a.waitingSince).getTime() - new Date(b.waitingSince).getTime();
        }
      } else if (sortKey === 'wait') {
        cmp = getWaitingAgeHours(a.waitingSince) - getWaitingAgeHours(b.waitingSince);
      } else if (sortKey === 'repo') {
        cmp = a.repoName.localeCompare(b.repoName);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [items, sortKey, sortDir]);

  const handleRowMouseEnter = (item: TrackedItem, rowEl: HTMLTableRowElement) => {
    if (typeof window === 'undefined' || window.innerWidth < 1024) return;
    clearHoverTimer();
    const rowRect = rowEl.getBoundingClientRect();
    const containerRect = tableContainerRef.current?.getBoundingClientRect();

    const viewportWidth = window.innerWidth;
    const width = containerRect
      ? Math.min(containerRect.width, viewportWidth - 32)
      : Math.min(1100, viewportWidth - 32);
    const left = containerRect
      ? Math.max(16, Math.min(containerRect.left, viewportWidth - width - 16))
      : Math.max(16, (viewportWidth - width) / 2);

    const spaceBelow = window.innerHeight - rowRect.bottom;
    const spaceAbove = rowRect.top;
    const placeAbove = spaceBelow < 240 && spaceAbove > spaceBelow;

    const nextPreview: HoverPreviewState = {
      item,
      left,
      width,
      placement: placeAbove ? 'above' : 'below',
      top: placeAbove ? null : Math.min(window.innerHeight - 16, rowRect.bottom + 8),
      bottom: placeAbove ? Math.max(16, window.innerHeight - rowRect.top + 8) : null,
    };

    if (hoverPreview) {
      setHoverPreview(nextPreview);
    } else {
      hoverTimerRef.current = window.setTimeout(() => {
        setHoverPreview(nextPreview);
      }, 180);
    }
  };

  const renderSortIcon = (key: TableSortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="w-3 h-3 opacity-45 shrink-0" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
    );
  };

  const cellPadY = density === 'compact' ? 'py-2' : 'py-3';

  return (
    <div className="space-y-3">
      <div className="px-1 flex items-center justify-between gap-3 flex-wrap text-xs text-slate-500 dark:text-slate-400">
        <span>
          نمای جدولی کامل با تفکیک{' '}
          <strong className="font-semibold text-slate-800 dark:text-slate-200">
            مسئول اقدام
          </strong>{' '}
          و{' '}
          <strong className="font-semibold text-slate-800 dark:text-slate-200">
            شخص منتظر نتیجه
          </strong>{' '}
          — برای مرتب‌سازی روی سرستون‌های اولویت، ریپو یا مدت انتظار کلیک کنید.
        </span>
        <span className="font-mono tabular-nums text-slate-400">
          {sortedItems.length} مورد
        </span>
      </div>

      {/* Mobile Card-List Fallback (< 768px) */}
      <div className="md:hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
          {sortedItems.map((item) => {
            const openPr =
              item.linkedPrs.find((p) => p.state === 'OPEN') || item.linkedPrs[0];
            const prLinks: PrChipLink[] =
              openPr && item.kind !== 'pull_request'
                ? [
                    {
                      key: `${(openPr.repoName || item.repoName).toLowerCase()}#${openPr.number}`,
                      label: formatRepoRef(
                        openPr.repoName,
                        item.repoName,
                        openPr.number,
                        'pull_request',
                      ),
                      url: openPr.url,
                      title: openPr.title,
                    },
                  ]
                : [];

            return (
              <IssueCardRow
                key={`mobile-tbl-${item.id}`}
                item={item}
                prLinks={prLinks}
                density={density}
                onSelectItem={onSelectItem}
                onSelectItemById={onSelectItemById}
                metadataRow={
                  <>
                    <span
                      dir="ltr"
                      className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium"
                    >
                      {item.repoName}
                    </span>
                    {item.waitingOn.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 font-medium">
                          <PersonAvatar person={item.waitingOn[0]} size="xs" />
                          <span>{item.waitingOn.map((p) => p.displayName).join('، ')}</span>
                        </span>
                      </>
                    )}
                    {item.requestersWaiting.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          منتظر: {item.requestersWaiting.map((p) => p.displayName).join('، ')}
                        </span>
                      </>
                    )}
                  </>
                }
              />
            );
          })}
        </ul>
      </div>

      {/* Desktop & Tablet Table (>= 768px) — 7 purposeful columns, sticky first column */}
      <div
        ref={tableContainerRef}
        onMouseLeave={hidePreview}
        className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'priority'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="sticky right-0 z-20 bg-slate-50 dark:bg-slate-900 py-3 px-4 font-semibold whitespace-nowrap min-w-[240px] max-w-[340px] shadow-[-1px_0_0_0_rgba(148,163,184,0.18)]"
                >
                  <button
                    type="button"
                    onClick={() => handleSortHeader('priority')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
                    title="مرتب‌سازی بر اساس اولویت (P0 / P1 / باگ)"
                  >
                    <span>ایشو / اولویت</span>
                    {renderSortIcon('priority')}
                  </button>
                </th>
                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'repo'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-3 px-3 font-semibold whitespace-nowrap min-w-[125px] max-w-[170px]"
                >
                  <button
                    type="button"
                    onClick={() => handleSortHeader('repo')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
                  >
                    <span>ریپازیتوری</span>
                    {renderSortIcon('repo')}
                  </button>
                </th>
                <th scope="col" className="py-3 px-3 font-semibold whitespace-nowrap">
                  وضعیت
                </th>
                <th scope="col" className="py-3 px-3 font-semibold whitespace-nowrap min-w-[130px] max-w-[180px]">
                  مسئول اقدام
                </th>
                <th scope="col" className="py-3 px-3 font-semibold whitespace-nowrap min-w-[115px] max-w-[155px]">
                  منتظر نتیجه
                </th>
                <th scope="col" className="py-3 px-3 font-semibold whitespace-nowrap min-w-[110px] max-w-[155px]">
                  PR و وابستگی
                </th>
                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'wait'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="py-3 px-4 font-semibold whitespace-nowrap text-left"
                >
                  <button
                    type="button"
                    onClick={() => handleSortHeader('wait')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer mr-auto"
                    title="مرتب‌سازی بر اساس مدت انتظار"
                  >
                    <span>مدت انتظار</span>
                    {renderSortIcon('wait')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody
              onMouseLeave={hidePreview}
              className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-sm"
            >
              {sortedItems.map((item) => {
                const meta = PENDING_KIND_META[item.pendingKind];
                const sla = getSlaBadgeInfo(
                  item.waitingSince,
                  item.pendingCategory,
                  item.pendingKind,
                );
                const openPrs = item.linkedPrs.filter((p) => p.state === 'OPEN');
                const visiblePrs = openPrs.length > 0 ? openPrs : item.linkedPrs.slice(0, 1);

                const externalEntries = item.externalWaitingOn ?? [];
                const uniqueExtPeople: PersonInfo[] = [];
                const seenExtIds = new Set<string>();
                for (const ext of externalEntries) {
                  if (ext.person && !seenExtIds.has(ext.person.id)) {
                    seenExtIds.add(ext.person.id);
                    uniqueExtPeople.push(ext.person);
                  }
                }

                const openPrereqCount = item.prerequisites.filter((p) => p.status === 'open').length;
                const blockingCount = (item.blockingItems ?? []).length;

                return (
                  <tr
                    key={item.id}
                    onMouseEnter={(e) => handleRowMouseEnter(item, e.currentTarget)}
                    onClick={(e) => {
                      const target = e.target as HTMLElement | null;
                      if (target?.closest('a, button')) return;
                      hidePreview();
                      onSelectItem(item);
                    }}
                    className="group hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    {/* Col 1 (Sticky): Issue / Priority / Title + GitHub Link */}
                    <td
                      className={`sticky right-0 z-10 bg-white dark:bg-slate-900 group-hover:bg-slate-50 dark:group-hover:bg-slate-800/90 ${cellPadY} px-4 min-w-[240px] max-w-[340px] shadow-[-1px_0_0_0_rgba(148,163,184,0.14)]`}
                    >
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <PriorityChips item={item} />
                            {item.number !== null && (
                              <span
                                dir="ltr"
                                className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0"
                              >
                                {item.kind === 'pull_request' ? `PR #${item.number}` : `#${item.number}`}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                hidePreview();
                                onSelectItem(item);
                              }}
                              className="text-right text-[13px] font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 truncate max-w-full cursor-pointer focus-visible:outline-none focus-visible:underline"
                              title={item.title}
                            >
                              {item.title}
                            </button>
                          </div>
                          {item.projectStatus && density === 'detailed' && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                              {item.projectStatus}
                            </div>
                          )}
                        </div>
                        {isSafeExternalUrl(item.url) && (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`باز کردن ${item.title} در گیتهاب`}
                            className="p-1 rounded text-slate-400 opacity-70 group-hover:opacity-100 hover:text-slate-800 dark:hover:text-slate-200 transition-all shrink-0"
                          >
                            <ArrowUpLeft className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </td>

                    {/* Col 2: Repository (LTR clean truncation) */}
                    <td className={`${cellPadY} px-3 min-w-[125px] max-w-[170px]`}>
                      <div
                        dir="ltr"
                        title={item.repoName}
                        className="font-mono text-xs text-slate-700 dark:text-slate-300 truncate text-left"
                      >
                        {item.repoName}
                      </div>
                    </td>

                    {/* Col 3: Status Pill */}
                    <td className={`${cellPadY} px-3 whitespace-nowrap`}>
                      <span
                        title={meta.label}
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${meta.badgeClass}`}
                      >
                        {meta.shortLabel}
                      </span>
                    </td>

                    {/* Col 4: Actor (Waiting On) */}
                    <td className={`${cellPadY} px-3 min-w-[130px] max-w-[180px]`}>
                      {item.waitingOn.length > 0 ? (
                        <div className="flex items-center gap-1.5 min-w-0">
                          <PersonAvatar person={item.waitingOn[0]} size="xs" />
                          <span
                            className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate"
                            title={item.waitingOn.map((p) => p.displayName).join('، ')}
                          >
                            {item.waitingOn[0].displayName}
                            {item.waitingOn.length > 1 ? ` +${item.waitingOn.length - 1}` : ''}
                          </span>
                        </div>
                      ) : externalEntries.length > 0 ? (
                        <div className="flex items-center gap-1.5 min-w-0">
                          {uniqueExtPeople[0] && (
                            <PersonAvatar person={uniqueExtPeople[0]} size="xs" />
                          )}
                          <span
                            className="text-xs font-medium text-indigo-700 dark:text-indigo-400 truncate"
                            title={
                              uniqueExtPeople.length > 0
                                ? `در پیش‌نیاز: ${uniqueExtPeople.map((p) => p.displayName).join('، ')}`
                                : 'منتظر موارد دیگر'
                            }
                          >
                            {uniqueExtPeople[0]
                              ? `${uniqueExtPeople[0].displayName}${uniqueExtPeople.length > 1 ? ` +${uniqueExtPeople.length - 1}` : ''}`
                              : 'در پیش‌نیاز'}
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500">
                          {item.pendingKind === 'completed'
                            ? '—'
                            : item.pendingKind === 'unassigned_review'
                              ? 'بدون Reviewer'
                              : 'بدون مسئول'}
                        </span>
                      )}
                    </td>

                    {/* Col 5: Requester */}
                    <td className={`${cellPadY} px-3 min-w-[115px] max-w-[155px]`}>
                      {item.requestersWaiting.length > 0 ? (
                        <div className="flex items-center gap-1.5 min-w-0">
                          <PersonAvatar person={item.requestersWaiting[0]} size="xs" />
                          <span
                            className="text-xs text-slate-700 dark:text-slate-300 truncate"
                            title={item.requestersWaiting.map((p) => p.displayName).join('، ')}
                          >
                            {item.requestersWaiting[0].displayName}
                            {item.requestersWaiting.length > 1
                              ? ` +${item.requestersWaiting.length - 1}`
                              : ''}
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>

                    {/* Col 6: Consolidated PR & Dependencies */}
                    <td className={`${cellPadY} px-3 min-w-[110px] max-w-[155px]`}>
                      <div className="flex flex-col gap-1 min-w-0">
                        {visiblePrs.length > 0 && (
                          <div className="flex items-center gap-1.5 min-w-0">
                            {(() => {
                              const pr = visiblePrs[0];
                              const prLabel = formatRepoRef(
                                pr.repoName,
                                item.repoName,
                                pr.number,
                                'pull_request',
                              );
                              return isSafeExternalUrl(pr.url) ? (
                                <a
                                  href={pr.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 tabular-nums truncate"
                                  title={pr.title}
                                >
                                  <GitPullRequest className="w-3 h-3 shrink-0 text-slate-400" />
                                  <span dir="ltr" className="truncate">
                                    {prLabel}
                                  </span>
                                </a>
                              ) : (
                                <span
                                  dir="ltr"
                                  className="font-mono text-[11px] text-slate-500 tabular-nums truncate"
                                >
                                  {prLabel}
                                </span>
                              );
                            })()}
                            {visiblePrs.length > 1 && (
                              <span className="font-mono text-[10px] text-slate-400 shrink-0 tabular-nums">
                                +{visiblePrs.length - 1}
                              </span>
                            )}
                          </div>
                        )}

                        {(openPrereqCount > 0 || blockingCount > 0) && (
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                            <Link2 className="w-3 h-3 text-indigo-500 dark:text-indigo-400 shrink-0" />
                            <span>
                              {openPrereqCount > 0 ? `${openPrereqCount} پیش‌نیاز` : ''}
                              {openPrereqCount > 0 && blockingCount > 0 ? ' · ' : ''}
                              {blockingCount > 0 ? `${blockingCount} وابسته` : ''}
                            </span>
                          </div>
                        )}

                        {visiblePrs.length === 0 &&
                          openPrereqCount === 0 &&
                          blockingCount === 0 && (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                      </div>
                    </td>

                    {/* Col 7: SLA Wait Duration */}
                    <td className={`${cellPadY} px-4 whitespace-nowrap text-left`}>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] tabular-nums ${sla.badgeClass}`}
                        title={`${sla.label} · ${formatRelativePersianTime(item.waitingSince)}`}
                      >
                        {sla.tier === 'urgent' ? (
                          <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <Clock className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
                        )}
                        <span dir="ltr">{sla.durationText}</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <TableRowHoverPreview preview={hoverPreview} />
    </div>
  );
}
