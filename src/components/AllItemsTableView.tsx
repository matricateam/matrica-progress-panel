import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpLeft,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock,
  CornerUpLeft,
  GitPullRequest,
  HelpCircle,
  RefreshCw,
} from 'lucide-react';
import type { DownstreamImpactSummary, PersonInfo, TrackedItem } from '../types';
import {
  buildUnifiedPrerequisites,
  formatDependentCountLabel,
  formatFinalPrerequisiteSummary,
} from '../utils/dependencyPresentation';
import { computeDownstreamImpactForItem } from '../utils/downstreamImpact';
import {
  PENDING_KIND_META,
  formatRelativePersianTime,
  formatRepoRef,
  formatShortDuration,
  getWaitingAgeHours,
  isSafeExternalUrl,
  resolveShortRepoName,
} from '../utils/formatters';
import {
  extractItemMeta,
  getSlaBadgeInfo,
  type DensityMode,
  type SortMode,
} from '../utils/itemMeta';
import { IssueCardRow, PriorityChips, type PrChipLink } from './IssueCardRow';
import { PersonAvatar } from './PersonAvatar';
import {
  DownstreamDependentsSection,
  ExpandedPrerequisitesPanel,
  PrerequisiteSegmentedBar,
  PrerequisiteSummaryLine,
} from './PrerequisiteSections';

interface AllItemsTableViewProps {
  items: TrackedItem[];
  itemsById?: ReadonlyMap<string, TrackedItem>;
  downstreamImpactByItemId?: ReadonlyMap<string, DownstreamImpactSummary>;
  sortMode?: SortMode;
  shortRepoNames: Map<string, string>;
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

function TableRowHoverPreview({
  preview,
  shortRepoNames,
  downstreamImpactByItemId,
  itemsById,
}: {
  preview: HoverPreviewState | null;
  shortRepoNames: Map<string, string>;
  downstreamImpactByItemId?: ReadonlyMap<string, DownstreamImpactSummary>;
  itemsById?: ReadonlyMap<string, TrackedItem>;
}) {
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
          className="pointer-events-none z-40 rounded-[12px] mp-popover overflow-hidden"
        >
          <HoverPreviewBody
            item={preview.item}
            shortRepoNames={shortRepoNames}
            downstreamImpact={downstreamImpactByItemId?.get(preview.item.id) ?? null}
            itemsById={itemsById}
          />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function HoverPreviewBody({
  item,
  shortRepoNames,
  downstreamImpact,
  itemsById,
}: {
  item: TrackedItem;
  shortRepoNames: Map<string, string>;
  downstreamImpact?: DownstreamImpactSummary | null;
  itemsById?: ReadonlyMap<string, TrackedItem>;
}) {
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
    <div dir="rtl" className="text-start">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/70 flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <PriorityChips item={item} />
            {item.number !== null && (
              <bdi
                dir="ltr"
                className="font-mono text-xs text-[var(--text-muted)] tabular-nums shrink-0"
              >
                {item.kind === 'pull_request' ? `PR #${item.number}` : `#${item.number}`}
              </bdi>
            )}
            <span className="text-[14px] font-[600] text-[var(--text-primary)] leading-snug">
              {item.title}
            </span>
          </div>
          <div className="flex items-center gap-2 flex-wrap text-xs text-[var(--text-muted)]">
            <bdi dir="ltr" className="font-mono text-[var(--text-secondary)] font-medium">
              {item.repoName}
            </bdi>
            {item.projectStatus && (
              <>
                <span aria-hidden="true">·</span>
                <span>{item.projectStatus}</span>
              </>
            )}
            {item.waitingSummary && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--text-secondary)]">{item.waitingSummary}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 pt-0.5">
          <span className={`px-2 py-0.5 rounded-[6px] text-[11px] font-medium whitespace-nowrap ${meta.badgeClass}`}>
            {meta.label}
          </span>
          <span
            className={`inline-flex items-center gap-1 font-mono text-[11px] tabular-nums whitespace-nowrap ${
              sla.tier === 'urgent' ? `px-2 py-0.5 rounded-[6px] ${sla.badgeClass}` : sla.badgeClass
            }`}
          >
            <Clock className="w-3 h-3" />
            <bdi dir="ltr">{formatShortDuration(item.waitingSince)}</bdi>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-12 divide-x divide-[var(--border-subtle)] text-xs">
        <div className="col-span-3 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-[var(--text-muted)]">
            مسئول اقدام
          </div>
          {directActions.length > 0 ? (
            <ul className="space-y-1.5">
              {directActions.slice(0, 3).map((act) => (
                <li key={act.id} className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {act.actor && <PersonAvatar person={act.actor} size="xs" />}
                    <span className="font-medium text-[var(--text-primary)] truncate">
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
                  <span className="font-medium text-[var(--text-primary)] truncate">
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
                  <span className="font-medium sem-text-violet truncate">
                    {ext.person ? ext.person.displayName : 'تعیین‌نشده'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-[var(--text-faint)]">—</div>
          )}
        </div>

        <div className="col-span-2 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-[var(--text-muted)]">
            منتظر نتیجه
          </div>
          {item.requestersWaiting.length > 0 ? (
            <div className="space-y-1.5">
              {item.requestersWaiting.slice(0, 3).map((person) => (
                <div key={person.id} className="flex items-center gap-1.5 min-w-0">
                  <PersonAvatar person={person} size="xs" />
                  <span className="text-[var(--text-secondary)] font-medium truncate">
                    {person.displayName}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[var(--text-faint)]">—</div>
          )}
        </div>

        <div className="col-span-4 p-3.5 space-y-2">
          {(() => {
            const unified = buildUnifiedPrerequisites(item, { itemsById });
            const impact =
              downstreamImpact ??
              computeDownstreamImpactForItem(item, itemsById ? Array.from(itemsById.values()) : []);
            const blockingCount = impact.totalUnresolvedDependents;
            const confirmedImpactLabel =
              impact.finalPrerequisiteCount > 0
                ? formatFinalPrerequisiteSummary(impact.finalPrerequisiteCount)
                : '';
            const previewList = [...unified.open, ...unified.unknown, ...unified.done].slice(0, 3);
            return (
              <>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                    پیش‌نیازهای این کار
                  </div>
                  {unified.counts.total > 0 && (
                    <PrerequisiteSummaryLine
                      summary={unified.summary}
                      hasCircular={unified.hasCircular}
                      compact
                      showProgressBar={false}
                      className="text-[11px]"
                    />
                  )}
                </div>

                {previewList.length > 0 ? (
                  <ul className="space-y-1.5">
                    {previewList.map((entry) => {
                      const isDone = entry.status === 'done';
                      const isOpen = entry.status === 'open';
                      return (
                        <li key={entry.id} className="flex items-start gap-1.5 min-w-0">
                          {isDone ? (
                            <CheckCircle2 className="w-3.5 h-3.5 sem-text-emerald shrink-0 mt-0.5" />
                          ) : isOpen ? (
                            <CircleAlert className="w-3.5 h-3.5 sem-text-amber shrink-0 mt-0.5" />
                          ) : (
                            <HelpCircle className="w-3.5 h-3.5 text-[var(--sem-neutral-fg)] shrink-0 mt-0.5" />
                          )}
                          <span
                            className={`truncate ${
                              isDone
                                ? 'text-[var(--text-muted)] line-through'
                                : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {entry.title}
                          </span>
                          {entry.isCircular && (
                            <RefreshCw className="w-3 h-3 sem-text-coral shrink-0 mt-0.5" />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="text-[var(--text-faint)]">—</div>
                )}

                {blockingCount > 0 && (
                  <div className="pt-1 border-t border-[var(--border-subtle)] flex items-center gap-1.5 flex-wrap text-[11px] text-[var(--text-muted)]">
                    <CornerUpLeft className="w-3 h-3 shrink-0 opacity-75" />
                    <span className="tabular-nums">{formatDependentCountLabel(blockingCount)}</span>
                    {confirmedImpactLabel && (
                      <>
                        <span aria-hidden="true" className="text-[var(--text-faint)]">
                          ·
                        </span>
                        <span className="sem-text-emerald opacity-85 tabular-nums">
                          {confirmedImpactLabel}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </>
            );
          })()}
        </div>

        <div className="col-span-3 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-[var(--text-muted)]">
            PR مرتبط
          </div>
          {displayPrs.length > 0 ? (
            <ul className="space-y-1.5">
              {displayPrs.slice(0, 2).map((pr) => (
                <li key={pr.id} className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-1 font-mono text-[var(--text-primary)] font-medium">
                    <GitPullRequest className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    <bdi dir="ltr">
                      {formatRepoRef(pr.repoName, item.repoName, pr.number, 'pull_request', shortRepoNames)}
                    </bdi>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">
                    {pr.title}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-[var(--text-faint)]">—</div>
          )}
        </div>
      </div>
    </div>
  );
}

export function AllItemsTableView({
  items,
  itemsById,
  downstreamImpactByItemId,
  sortMode,
  shortRepoNames,
  density,
  onSelectItem,
  onSelectItemById,
}: AllItemsTableViewProps) {
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const [hoverPreview, setHoverPreview] = useState<HoverPreviewState | null>(null);
  const [sortKey, setSortKey] = useState<TableSortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [expandedRowIds, setExpandedRowIds] = useState<Set<string>>(() => new Set());

  // Keep table ordering synchronized whenever the global sorting dropdown changes
  useEffect(() => {
    setSortKey(null);
  }, [sortMode]);

  const toggleExpandedRow = useCallback((itemId: string) => {
    setExpandedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }, []);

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
      <ArrowUp className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
    );
  };

  const cellPadY = density === 'compact' ? 'py-2' : 'py-2.5';

  return (
    <div className="space-y-3">
      {/* Mobile Card-List Fallback (< 768px) */}
      <div className="md:hidden mp-panel rounded-[12px] overflow-hidden">
        <ul className="divide-y divide-[var(--border-subtle)]">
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
                        shortRepoNames,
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
                shortRepoNames={shortRepoNames}
                density={density}
                itemsById={itemsById}
                downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                onSelectItem={onSelectItem}
                onSelectItemById={onSelectItemById}
                metadataRow={
                  item.waitingOn.length > 0 || item.requestersWaiting.length > 0 ? (
                    <>
                      {item.waitingOn.length > 0 && (
                        <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] font-medium">
                          <PersonAvatar person={item.waitingOn[0]} size="xs" />
                          <span>{item.waitingOn.map((p) => p.displayName).join('، ')}</span>
                        </span>
                      )}
                      {item.waitingOn.length > 0 && item.requestersWaiting.length > 0 && (
                        <span aria-hidden="true" className="text-[var(--text-faint)]">
                          ·
                        </span>
                      )}
                      {item.requestersWaiting.length > 0 && (
                        <span>
                          منتظر: {item.requestersWaiting.map((p) => p.displayName).join('، ')}
                        </span>
                      )}
                    </>
                  ) : undefined
                }
              />
            );
          })}
        </ul>
      </div>

      {/* Desktop & Tablet Table (>= 768px) */}
      <div
        ref={tableContainerRef}
        onMouseLeave={hidePreview}
        className="hidden md:block mp-panel rounded-[12px] overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/80 text-[12px] font-medium text-[var(--text-muted)]">
                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'priority'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="sticky start-0 z-20 bg-[var(--surface-elevated)] py-2.5 px-3 font-medium whitespace-nowrap w-[236px] xl:w-[290px] shadow-[-1px_0_0_0_var(--border-subtle)]"
                >
                  <button
                    type="button"
                    onClick={() => handleSortHeader('priority')}
                    className="inline-flex items-center gap-1.5 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                    title="مرتب‌سازی بر اساس اولویت (P0 / P1 / باگ)"
                  >
                    <span>ایشو / اولویت ({sortedItems.length})</span>
                    {renderSortIcon('priority')}
                  </button>
                </th>
                <th
                  scope="col"
                  className="py-2.5 px-2.5 font-medium whitespace-nowrap min-w-[148px] max-w-[205px]"
                >
                  پیش‌نیازها و PR
                </th>
                <th scope="col" className="py-2.5 px-2.5 font-medium whitespace-nowrap">
                  وضعیت
                </th>
                <th
                  scope="col"
                  className="py-2.5 px-2.5 font-medium whitespace-nowrap min-w-[108px] max-w-[148px]"
                >
                  مسئول اقدام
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
                  className="py-2.5 px-2.5 font-medium whitespace-nowrap min-w-[82px] max-w-[118px]"
                >
                  <button
                    type="button"
                    onClick={() => handleSortHeader('repo')}
                    className="inline-flex items-center gap-1.5 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    <span>ریپازیتوری</span>
                    {renderSortIcon('repo')}
                  </button>
                </th>
                <th
                  scope="col"
                  className="py-2.5 px-2.5 font-medium whitespace-nowrap min-w-[96px] max-w-[132px]"
                >
                  منتظر نتیجه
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
                  className="py-2.5 px-3 font-medium whitespace-nowrap text-end"
                >
                  <button
                    type="button"
                    onClick={() => handleSortHeader('wait')}
                    className="inline-flex items-center gap-1.5 hover:text-[var(--text-primary)] transition-colors cursor-pointer ms-auto"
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
              className="divide-y divide-[var(--border-subtle)] text-[13.5px]"
            >
              {sortedItems.map((item) => {
                const meta = PENDING_KIND_META[item.pendingKind];
                const sla = getSlaBadgeInfo(
                  item.waitingSince,
                  item.pendingCategory,
                  item.pendingKind,
                );
                const { priority } = extractItemMeta(item);
                const isCritical = priority === 'P0' || item.pendingKind === 'blocked';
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

                const unified = buildUnifiedPrerequisites(item, { itemsById });
                const prereqCounts = unified.counts;
                const blockingItems = item.blockingItems ?? [];
                const impact =
                  downstreamImpactByItemId?.get(item.id) ??
                  computeDownstreamImpactForItem(
                    item,
                    itemsById ? Array.from(itemsById.values()) : [],
                  );
                const blockingCount = impact.totalUnresolvedDependents;
                const confirmedImpactLabel =
                  impact.finalPrerequisiteCount > 0
                    ? formatFinalPrerequisiteSummary(impact.finalPrerequisiteCount)
                    : '';
                const hasAnyDeps = prereqCounts.total > 0 || blockingCount > 0;
                const isRowExpanded = expandedRowIds.has(item.id);
                const displayRepo = resolveShortRepoName(item.repoName, shortRepoNames);

                return (
                  <Fragment key={item.id}>
                    <tr
                      onMouseEnter={(e) => handleRowMouseEnter(item, e.currentTarget)}
                      onClick={(e) => {
                        const target = e.target as HTMLElement | null;
                        if (target?.closest('a, button')) return;
                        hidePreview();
                        onSelectItem(item);
                      }}
                      className={`group hover:bg-[var(--surface-hover)]/65 transition-colors duration-150 cursor-pointer ${
                        isCritical ? 'bg-[var(--sem-coral-bg)]/30' : ''
                      }`}
                    >
                    {/* Col 1 (Sticky): Issue / Priority / Title + GitHub Link */}
                    <td
                      className={`sticky start-0 z-10 bg-[var(--surface-primary)] group-hover:bg-[var(--surface-hover)] ${cellPadY} px-3 w-[236px] xl:w-[290px] shadow-[-1px_0_0_0_var(--border-subtle)] transition-colors duration-150`}
                    >
                      <div className="flex items-start justify-between gap-1.5 min-w-0 max-w-[212px] xl:max-w-[266px]">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-1.5 min-w-0">
                            <PriorityChips item={item} inline />
                            {item.number !== null && (
                              <bdi
                                dir="ltr"
                                className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums shrink-0"
                              >
                                {item.kind === 'pull_request' ? `PR #${item.number}` : `#${item.number}`}
                              </bdi>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                hidePreview();
                                onSelectItem(item);
                              }}
                              className="text-start text-[13.5px] font-[550] text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] truncate min-w-0 flex-1 cursor-pointer focus-visible:outline-none focus-visible:underline"
                              title={item.title}
                            >
                              {item.title}
                            </button>
                          </div>
                          {item.projectStatus && density === 'detailed' && (
                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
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
                            className="p-1 rounded-[6px] text-[var(--text-faint)] opacity-70 group-hover:opacity-100 hover:text-[var(--accent-primary)] transition-all shrink-0"
                          >
                            <ArrowUpLeft className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </td>

                    {/* Col 2: Prerequisites (primary, directly next to issue title) & PR / Downstream Dependents */}
                    <td className={`${cellPadY} px-2.5 min-w-[148px] max-w-[205px]`}>
                      <div className="flex flex-col gap-1 min-w-0 max-w-[180px] xl:max-w-[205px]">
                        {hasAnyDeps && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              hidePreview();
                              toggleExpandedRow(item.id);
                            }}
                            aria-expanded={isRowExpanded}
                            className="inline-flex flex-col items-start gap-1 py-0.5 px-1.5 -ms-1.5 rounded-[6px] text-start hover:bg-[var(--surface-elevated)] transition-colors duration-150 cursor-pointer mp-focus max-w-full"
                          >
                            {prereqCounts.total > 0 ? (
                              <>
                                <span className="inline-flex items-center gap-1 max-w-full">
                                  <PrerequisiteSummaryLine
                                    summary={unified.summary}
                                    hasCircular={unified.hasCircular}
                                    compact={density === 'compact'}
                                    showProgressBar={false}
                                    className="text-[12px]"
                                  />
                                  <ChevronDown
                                    className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform duration-150 ${
                                      isRowExpanded ? 'rotate-180' : ''
                                    }`}
                                    aria-hidden="true"
                                  />
                                </span>
                                {density !== 'compact' && prereqCounts.total > 1 && (
                                  <PrerequisiteSegmentedBar summary={unified.summary} widthClass="w-16" />
                                )}
                              </>
                            ) : (
                              <span className="inline-flex flex-col items-start gap-0.5 text-[11.5px] text-[var(--text-muted)]">
                                <span className="inline-flex items-center gap-1.5">
                                  <CornerUpLeft className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
                                  <span className="tabular-nums">
                                    {formatDependentCountLabel(blockingCount)}
                                  </span>
                                  <ChevronDown
                                    className={`w-3 h-3 shrink-0 opacity-75 transition-transform duration-150 ${
                                      isRowExpanded ? 'rotate-180' : ''
                                    }`}
                                    aria-hidden="true"
                                  />
                                </span>
                                {density !== 'compact' && confirmedImpactLabel && (
                                  <span className="text-[11px] sem-text-emerald opacity-85 font-normal tabular-nums ps-4">
                                    {confirmedImpactLabel}
                                  </span>
                                )}
                              </span>
                            )}
                          </button>
                        )}

                        {prereqCounts.total > 0 && blockingCount > 0 && (
                          <div className="flex flex-col gap-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                            <span className="inline-flex items-center gap-1 whitespace-nowrap">
                              <CornerUpLeft className="w-3 h-3 shrink-0 opacity-70" aria-hidden="true" />
                              <span>{formatDependentCountLabel(blockingCount)}</span>
                            </span>
                            {density !== 'compact' && confirmedImpactLabel && (
                              <span className="sem-text-emerald opacity-85 font-normal ps-4 truncate">
                                {confirmedImpactLabel}
                              </span>
                            )}
                          </div>
                        )}

                        {visiblePrs.length > 0 && (
                          <div className="flex items-center gap-1.5 min-w-0">
                            {(() => {
                              const pr = visiblePrs[0];
                              const prLabel = formatRepoRef(
                                pr.repoName,
                                item.repoName,
                                pr.number,
                                'pull_request',
                                shortRepoNames,
                              );
                              return isSafeExternalUrl(pr.url) ? (
                                <a
                                  href={pr.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-mono text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] tabular-nums truncate"
                                  title={pr.title}
                                >
                                  <GitPullRequest className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
                                  <bdi dir="ltr" className="truncate">
                                    {prLabel}
                                  </bdi>
                                </a>
                              ) : (
                                <bdi
                                  dir="ltr"
                                  className="font-mono text-[11.5px] text-[var(--text-muted)] tabular-nums truncate"
                                >
                                  {prLabel}
                                </bdi>
                              );
                            })()}
                            {visiblePrs.length > 1 && (
                              <bdi dir="ltr" className="font-mono text-[10.5px] text-[var(--text-muted)] shrink-0 tabular-nums">
                                +{visiblePrs.length - 1}
                              </bdi>
                            )}
                          </div>
                        )}

                        {visiblePrs.length === 0 && !hasAnyDeps && (
                          <span className="text-xs text-[var(--text-faint)]">—</span>
                        )}
                      </div>
                    </td>

                    {/* Col 3: Status */}
                    <td className={`${cellPadY} px-2.5 whitespace-nowrap`}>
                      <span
                        title={meta.label}
                        className={`inline-flex items-center px-1.5 py-[2px] rounded-[5px] text-[11px] font-medium ${meta.badgeClass}`}
                      >
                        {meta.shortLabel}
                      </span>
                    </td>

                    {/* Col 4: Actor */}
                    <td className={`${cellPadY} px-2.5 min-w-[108px] max-w-[148px]`}>
                      <div className="max-w-[116px] xl:max-w-[144px]">
                        {item.waitingOn.length > 0 ? (
                          <div className="flex items-center gap-1.5 min-w-0">
                            <PersonAvatar person={item.waitingOn[0]} size="xs" />
                            <span
                              className="text-[12.5px] font-medium text-[var(--text-primary)] truncate"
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
                              className="text-[12.5px] font-medium sem-text-violet truncate"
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
                          <span className="text-xs text-[var(--text-muted)]">
                            {item.pendingKind === 'completed'
                              ? '—'
                              : item.pendingKind === 'unassigned_review'
                                ? 'بدون Reviewer'
                                : 'بدون مسئول'}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Col 5: Repository */}
                    <td className={`${cellPadY} px-2.5 min-w-[82px] max-w-[118px]`}>
                      <div
                        title={item.repoName}
                        className="font-mono text-[12px] text-[var(--text-secondary)] truncate text-left max-w-[88px] xl:max-w-[114px]"
                      >
                        <bdi dir="ltr">{displayRepo}</bdi>
                      </div>
                    </td>

                    {/* Col 6: Requester */}
                    <td className={`${cellPadY} px-2.5 min-w-[96px] max-w-[132px]`}>
                      <div className="max-w-[100px] xl:max-w-[128px]">
                        {item.requestersWaiting.length > 0 ? (
                          <div className="flex items-center gap-1.5 min-w-0">
                            <PersonAvatar person={item.requestersWaiting[0]} size="xs" />
                            <span
                              className="text-[12.5px] text-[var(--text-secondary)] truncate"
                              title={item.requestersWaiting.map((p) => p.displayName).join('، ')}
                            >
                              {item.requestersWaiting[0].displayName}
                              {item.requestersWaiting.length > 1
                                ? ` +${item.requestersWaiting.length - 1}`
                                : ''}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--text-faint)]">—</span>
                        )}
                      </div>
                    </td>

                    {/* Col 7: SLA Wait Duration */}
                    <td className={`${cellPadY} px-3 whitespace-nowrap text-end`}>
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[11.5px] tabular-nums ${
                          sla.tier === 'urgent'
                            ? `px-1.5 py-[2px] rounded-[5px] ${sla.badgeClass}`
                            : sla.badgeClass
                        }`}
                        title={`${sla.label} · ${formatRelativePersianTime(item.waitingSince)}`}
                      >
                        {sla.tier === 'urgent' ? (
                          <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <Clock className="w-3 h-3 shrink-0 opacity-65" aria-hidden="true" />
                        )}
                        <bdi dir="ltr">{sla.durationText}</bdi>
                      </span>
                    </td>
                  </tr>

                  {isRowExpanded && hasAnyDeps && (
                    <tr className="bg-[var(--surface-elevated)]/45">
                      <td colSpan={7} className="px-5 py-3.5">
                        <div className="space-y-3 max-w-4xl">
                          {prereqCounts.total > 0 && (
                            <ExpandedPrerequisitesPanel
                              item={item}
                              unified={unified}
                              shortRepoNames={shortRepoNames}
                              variant="inline"
                              onSelectItemById={onSelectItemById}
                            />
                          )}
                          {blockingCount > 0 && (
                            <div
                              className={
                                prereqCounts.total > 0
                                  ? 'pt-2 border-t border-[var(--border-subtle)]/80'
                                  : ''
                              }
                            >
                              <DownstreamDependentsSection
                                dependents={blockingItems}
                                impact={impact}
                                currentRepoName={item.repoName}
                                currentRepoOwner={item.repoOwner}
                                shortRepoNames={shortRepoNames}
                                variant="inline"
                                compact={density === 'compact'}
                                onSelectItemById={onSelectItemById}
                              />
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <TableRowHoverPreview
        preview={hoverPreview}
        shortRepoNames={shortRepoNames}
        downstreamImpactByItemId={downstreamImpactByItemId}
        itemsById={itemsById}
      />
    </div>
  );
}
