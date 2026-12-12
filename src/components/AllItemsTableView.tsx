import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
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
import { PersonAvatar } from './PersonAvatar';
import { TaskPrerequisitesInline } from './TaskPrerequisitesInline';

interface AllItemsTableViewProps {
  items: TrackedItem[];
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
}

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
          className="pointer-events-none z-40 rounded-xl border border-slate-200/70 dark:border-slate-600/50 ring-1 ring-white/50 dark:ring-white/10 bg-white/60 dark:bg-slate-900/45 backdrop-blur-xs shadow-xl shadow-slate-900/10 dark:shadow-2xl dark:shadow-black/65 overflow-hidden"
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
  const isStale =
    item.pendingCategory !== 'backlog' &&
    item.pendingKind !== 'completed' &&
    getWaitingAgeHours(item.waitingSince) >= 48;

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
      {/* Header row styled like the table header/row */}
      <div className="px-4 py-3 border-b border-slate-200/60 dark:border-slate-700/50 bg-slate-50/25 dark:bg-slate-950/20 flex items-start justify-between gap-6">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-baseline gap-2 flex-wrap">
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
            {item.priority && (
              <>
                <span aria-hidden="true">·</span>
                <span>اولویت: {item.priority}</span>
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

        <div className="flex items-center gap-4 shrink-0 pt-0.5">
          <span className={`text-xs font-semibold whitespace-nowrap ${meta.textClass}`}>
            {meta.label}
          </span>
          <span
            className={`inline-flex items-center gap-1 font-mono text-xs tabular-nums whitespace-nowrap ${
              isStale
                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Clock className="w-3 h-3" />
            <span>{formatShortDuration(item.waitingSince)}</span>
            <span className="font-sans text-[11px] opacity-80">
              ({formatRelativePersianTime(item.waitingSince)})
            </span>
          </span>
        </div>
      </div>

      {/* Wide multi-column strip mirroring the table columns */}
      <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-200/60 dark:divide-slate-700/50 text-xs">
        {/* Column: منتظر اقدام چه کسی */}
        <div className="md:col-span-3 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            منتظر اقدام چه کسی
          </div>
          {directActions.length > 0 ? (
            <ul className="space-y-1.5">
              {directActions.slice(0, 4).map((act) => {
                const actMeta = PENDING_KIND_META[act.pendingKind];
                const srcRef =
                  act.sourceKind === 'pull_request' && act.sourceNumber != null
                    ? formatRepoRef(
                        act.sourceRepoName,
                        item.repoName,
                        act.sourceNumber,
                        'pull_request',
                      )
                    : null;
                return (
                  <li key={act.id} className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {act.actor && <PersonAvatar person={act.actor} size="xs" />}
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {act.actor ? act.actor.displayName : 'تعیین نشده'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {srcRef && (
                        <span dir="ltr" className="font-mono text-[11px] text-slate-400">
                          {srcRef}
                        </span>
                      )}
                      <span className={`text-[11px] font-medium ${actMeta.textClass}`}>
                        {actMeta.shortLabel}
                      </span>
                    </div>
                  </li>
                );
              })}
              {directActions.length > 4 && (
                <li className="text-[11px] text-slate-400 tabular-nums">
                  +{directActions.length - 4} مورد دیگر
                </li>
              )}
            </ul>
          ) : item.waitingOn.length > 0 ? (
            <ul className="space-y-1.5">
              {item.waitingOn.slice(0, 4).map((person) => (
                <li key={person.id} className="flex items-center gap-1.5">
                  <PersonAvatar person={person} size="xs" />
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {person.displayName}
                  </span>
                </li>
              ))}
            </ul>
          ) : externalEntries.length > 0 ? (
            <ul className="space-y-1.5">
              {externalEntries.slice(0, 3).map((ext) => {
                const ref = formatRepoRef(
                  ext.targetRepoName,
                  item.repoName,
                  ext.targetNumber,
                  ext.targetKind,
                );
                return (
                  <li key={ext.id} className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {ext.person && <PersonAvatar person={ext.person} size="xs" />}
                      <span className="font-medium text-indigo-700 dark:text-indigo-400 truncate">
                        {ext.person ? ext.person.displayName : 'تعیین‌نشده'}
                      </span>
                    </div>
                    {ref && (
                      <span dir="ltr" className="font-mono text-[11px] text-slate-400 shrink-0">
                        {ref}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="text-slate-400 dark:text-slate-500">
              {item.pendingKind === 'completed'
                ? 'تکمیل شده'
                : item.pendingKind === 'unassigned_review'
                  ? 'تعیین نشده (Reviewer)'
                  : 'تعیین نشده'}
            </div>
          )}
        </div>

        {/* Column: چه کسی منتظر است */}
        <div className="md:col-span-2 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            چه کسی منتظر است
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
              {item.requestersWaiting.length > 3 && (
                <div className="text-[11px] text-slate-400 tabular-nums">
                  +{item.requestersWaiting.length - 3} نفر دیگر
                </div>
              )}
              {item.requesterContext && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-4">
                  {item.requesterContext}
                </div>
              )}
            </div>
          ) : (
            <div className="text-slate-400 dark:text-slate-500">—</div>
          )}
        </div>

        {/* Column: پیش‌نیازها و وابستگی‌ها */}
        <div className="md:col-span-4 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            پیش‌نیازها و وابستگی‌ها
          </div>
          {item.prerequisites.length > 0 ? (
            <ul className="space-y-1.5">
              {item.prerequisites.slice(0, 4).map((prereq) => {
                const isDone = prereq.status === 'done';
                const isOpen = prereq.status === 'open';
                const refLabel =
                  prereq.refNumber != null
                    ? formatRepoRef(
                        prereq.refRepoName,
                        item.repoName,
                        prereq.refNumber,
                        prereq.refType === 'pull_request' ? 'pull_request' : 'issue',
                      )
                    : null;

                return (
                  <li key={prereq.id} className="flex items-start justify-between gap-2 min-w-0">
                    <div
                      className={`flex items-start gap-1.5 min-w-0 ${
                        isDone
                          ? 'text-slate-400 dark:text-slate-500 line-through'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      ) : isOpen ? (
                        <CircleAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      ) : (
                        <Circle className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 leading-4">
                        {refLabel && (
                          <span dir="ltr" className="font-mono text-[11px] text-slate-500 dark:text-slate-400 ml-1.5">
                            {refLabel}
                          </span>
                        )}
                        <span className="break-words">{prereq.label}</span>
                      </div>
                    </div>
                    {isOpen && prereq.waitingOn && prereq.waitingOn.length > 0 && (
                      <span className="text-[11px] font-medium text-indigo-700 dark:text-indigo-400 shrink-0 whitespace-nowrap">
                        منتظر {prereq.waitingOn.slice(0, 2).map((p) => p.displayName).join('، ')}
                      </span>
                    )}
                  </li>
                );
              })}
              {item.prerequisites.length > 4 && (
                <li className="text-[11px] text-slate-400 tabular-nums">
                  +{item.prerequisites.length - 4} پیش‌نیاز دیگر
                </li>
              )}
            </ul>
          ) : (
            <div className="text-slate-400 dark:text-slate-500">پیش‌نیازی ثبت نشده</div>
          )}

          {(item.blockingItems ?? []).length > 0 && (
            <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70 flex items-center gap-1.5 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
              <Link2 className="w-3 h-3 shrink-0" />
              <span>مورد انتظار برای:</span>
              {item.blockingItems!.slice(0, 4).map((dep, idx) => (
                <span key={dep.id} dir="ltr" className="font-mono text-slate-700 dark:text-slate-300">
                  {idx > 0 ? '، ' : ''}
                  {formatRepoRef(dep.repoName, item.repoName, dep.number, dep.kind) || dep.title}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Column: PR مرتبط */}
        <div className="md:col-span-3 p-3.5 space-y-2">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            PR مرتبط
          </div>
          {displayPrs.length > 0 ? (
            <ul className="space-y-1.5">
              {displayPrs.slice(0, 3).map((pr) => {
                const prLabel = formatRepoRef(
                  pr.repoName,
                  item.repoName,
                  pr.number,
                  'pull_request',
                );
                const stateLabel = pr.isDraft
                  ? 'Draft'
                  : pr.state === 'MERGED'
                    ? 'Merged'
                    : pr.state === 'CLOSED'
                      ? 'Closed'
                      : 'Open';
                const stateClass =
                  pr.state === 'MERGED'
                    ? 'text-violet-700 dark:text-violet-400'
                    : pr.state === 'OPEN'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-400';

                return (
                  <li key={pr.id} className="space-y-0.5 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 font-mono text-slate-700 dark:text-slate-200 font-medium">
                        <GitPullRequest className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span dir="ltr">{prLabel}</span>
                      </span>
                      <span className={`font-mono text-[10px] font-medium ${stateClass}`}>
                        {stateLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {pr.title}
                    </div>
                  </li>
                );
              })}
              {displayPrs.length > 3 && (
                <li className="text-[11px] text-slate-400 tabular-nums">
                  +{displayPrs.length - 3} PR دیگر
                </li>
              )}
            </ul>
          ) : (
            <div className="text-slate-400 dark:text-slate-500">—</div>
          )}
        </div>
      </div>
    </div>
  );
}

export function AllItemsTableView({
  items,
  onSelectItem,
  onSelectItemById,
}: AllItemsTableViewProps) {
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const [hoverPreview, setHoverPreview] = useState<HoverPreviewState | null>(null);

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

  const handleRowMouseEnter = (item: TrackedItem, rowEl: HTMLTableRowElement) => {
    clearHoverTimer();
    const rowRect = rowEl.getBoundingClientRect();
    const containerRect = tableContainerRef.current?.getBoundingClientRect();

    const viewportWidth = window.innerWidth;
    const width = containerRect
      ? Math.min(containerRect.width, viewportWidth - 32)
      : Math.min(1140, viewportWidth - 32);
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
      }, 150);
    }
  };

  return (
    <div className="space-y-3">
      <div className="px-1 text-xs text-slate-500 dark:text-slate-400">
        نمای جدولی کامل با تفکیک <strong className="font-semibold text-slate-800 dark:text-slate-200">مسئول اقدام فعلی</strong> و <strong className="font-semibold text-slate-800 dark:text-slate-200">شخص منتظر نتیجه</strong> برای هر ایشو و PR.
      </div>

      <div
        ref={tableContainerRef}
        onMouseLeave={hidePreview}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-semibold whitespace-nowrap">ایشو / PR</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">ریپازیتوری</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">نوع انتظار</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">منتظر اقدام چه کسی</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">چه کسی منتظر است</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">پیش‌نیازها</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">PR مرتبط</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap text-left">مدت انتظار</th>
                <th className="py-3 px-3 font-semibold whitespace-nowrap w-10" aria-label="لینک" />
              </tr>
            </thead>
            <tbody
              onMouseLeave={hidePreview}
              className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-sm"
            >
              {items.map((item) => {
                const meta = PENDING_KIND_META[item.pendingKind];
                const openPrs = item.linkedPrs.filter((p) => p.state === 'OPEN');
                const visiblePrs = openPrs.length > 0 ? openPrs : item.linkedPrs.slice(0, 1);
                const isStale =
                  item.pendingCategory !== 'backlog' &&
                  item.pendingKind !== 'completed' &&
                  getWaitingAgeHours(item.waitingSince) >= 48;

                const externalEntries = item.externalWaitingOn ?? [];
                const uniqueExtPeople: PersonInfo[] = [];
                const seenExtIds = new Set<string>();
                for (const ext of externalEntries) {
                  if (ext.person && !seenExtIds.has(ext.person.id)) {
                    seenExtIds.add(ext.person.id);
                    uniqueExtPeople.push(ext.person);
                  }
                }

                return (
                  <tr
                    key={item.id}
                    onMouseEnter={(e) => handleRowMouseEnter(item, e.currentTarget)}
                    onClick={() => {
                      hidePreview();
                      onSelectItem(item);
                    }}
                    className="hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 max-w-sm">
                      <div className="flex items-center gap-2 min-w-0">
                        {item.number !== null && (
                          <span
                            dir="ltr"
                            className="font-mono text-xs text-slate-400 tabular-nums shrink-0"
                          >
                            {item.kind === 'pull_request' ? `PR #${item.number}` : `#${item.number}`}
                          </span>
                        )}
                        <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.title}
                        </span>
                      </div>
                      {item.projectStatus && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {item.projectStatus}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <span dir="ltr" className="font-mono text-xs text-slate-700 dark:text-slate-300">
                        {item.repoName}
                      </span>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className={`text-xs font-semibold ${meta.textClass}`}>
                        {meta.label}
                      </span>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      {item.waitingOn.length > 0 ? (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <PersonAvatar person={item.waitingOn[0]} size="xs" />
                            <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                              {item.waitingOn.map((p) => p.displayName).join('، ')}
                            </span>
                          </div>
                          {uniqueExtPeople.length > 0 && (
                            <div className="text-[11px] text-indigo-700 dark:text-indigo-400">
                              و در موارد دیگر: {uniqueExtPeople.slice(0, 2).map((p) => p.displayName).join('، ')}
                              {uniqueExtPeople.length > 2 ? ` +${uniqueExtPeople.length - 2}` : ''}
                            </div>
                          )}
                        </div>
                      ) : externalEntries.length > 0 ? (
                        <div className="space-y-0.5">
                          {uniqueExtPeople.length > 0 ? (
                            <div className="flex items-center gap-2">
                              <PersonAvatar person={uniqueExtPeople[0]} size="xs" />
                              <span className="text-xs font-medium text-indigo-700 dark:text-indigo-400">
                                {uniqueExtPeople.slice(0, 2).map((p) => p.displayName).join('، ')}
                                {uniqueExtPeople.length > 2 ? ` +${uniqueExtPeople.length - 2}` : ''}
                              </span>
                            </div>
                          ) : (
                            <span className="text-xs font-medium text-indigo-700 dark:text-indigo-400">
                              تعیین‌نشده در موارد دیگر
                            </span>
                          )}
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                            <span>در</span>
                            {externalEntries.slice(0, 2).map((ext, i) => {
                              const ref = formatRepoRef(
                                ext.targetRepoName,
                                item.repoName,
                                ext.targetNumber,
                                ext.targetKind,
                              );
                              return (
                                <span key={ext.id} dir="ltr" className="font-mono">
                                  {i > 0 ? '، ' : ''}
                                  {ref || ext.targetTitle}
                                </span>
                              );
                            })}
                            {externalEntries.length > 2 && (
                              <span className="font-mono tabular-nums">+{externalEntries.length - 2}</span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500">
                          {item.pendingKind === 'completed'
                            ? '—'
                            : item.pendingKind === 'unassigned_review'
                              ? 'تعیین نشده (Reviewer)'
                              : 'تعیین نشده'}
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      {item.requestersWaiting.length > 0 ? (
                        <div className="flex items-center gap-2">
                          <PersonAvatar person={item.requestersWaiting[0]} size="xs" />
                          <span className="text-xs text-slate-700 dark:text-slate-300">
                            {item.requestersWaiting.map((p) => p.displayName).join('، ')}
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      <TaskPrerequisitesInline
                        prerequisites={item.prerequisites}
                        currentRepoName={item.repoName}
                        variant="table"
                        onInspectLinkedItem={onSelectItemById}
                      />
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      {visiblePrs.length > 0 ? (
                        <div className="flex flex-col gap-1">
                          {visiblePrs.slice(0, 2).map((pr) => {
                            const prLabel = formatRepoRef(
                              pr.repoName,
                              item.repoName,
                              pr.number,
                              'pull_request',
                            );
                            return isSafeExternalUrl(pr.url) ? (
                              <a
                                key={pr.id}
                                href={pr.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 font-mono text-xs text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 tabular-nums"
                                title={pr.title}
                              >
                                <GitPullRequest className="w-3.5 h-3.5 shrink-0" />
                                <span dir="ltr">{prLabel}</span>
                              </a>
                            ) : (
                              <span
                                key={pr.id}
                                dir="ltr"
                                className="font-mono text-xs text-slate-500 tabular-nums"
                              >
                                {prLabel}
                              </span>
                            );
                          })}
                          {visiblePrs.length > 2 && (
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                              +{visiblePrs.length - 2} PR دیگر
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap text-left">
                      <span
                        className={`font-mono text-xs tabular-nums ${
                          isStale
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                        title={formatRelativePersianTime(item.waitingSince)}
                      >
                        {formatShortDuration(item.waitingSince)}
                      </span>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap text-left">
                      {isSafeExternalUrl(item.url) && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`باز کردن ${item.title} در گیتهاب`}
                          className="inline-flex p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                        >
                          <ArrowUpLeft className="w-4 h-4" />
                        </a>
                      )}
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
