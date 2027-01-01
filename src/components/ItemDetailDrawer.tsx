import { useEffect, useId, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpLeft,
  Check,
  CheckCircle2,
  Circle,
  CircleAlert,
  Clock,
  GitPullRequest,
  Link2,
  ListChecks,
  Users,
  X,
} from 'lucide-react';
import type { TrackedItem } from '../types';
import {
  PENDING_KIND_META,
  formatPrerequisiteSource,
  formatRelativePersianTime,
  formatRepoRef,
  isSafeExternalUrl,
} from '../utils/formatters';
import { getSlaBadgeInfo } from '../utils/itemMeta';
import { PriorityChips } from './IssueCardRow';
import { PersonAvatar } from './PersonAvatar';

interface ItemDetailDrawerProps {
  item: TrackedItem | null;
  onClose: () => void;
  onSelectItemById?: (itemId: string) => void;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function reviewStateLabel(state: string): { label: string; colorClass: string } {
  switch (state) {
    case 'APPROVED':
      return { label: 'تایید شده', colorClass: 'text-emerald-700 dark:text-emerald-400' };
    case 'CHANGES_REQUESTED':
      return { label: 'درخواست اصلاح', colorClass: 'text-rose-700 dark:text-rose-400' };
    case 'COMMENTED':
      return { label: 'کامنت گذاشته', colorClass: 'text-slate-600 dark:text-slate-400' };
    default:
      return { label: state, colorClass: 'text-slate-500 dark:text-slate-400' };
  }
}

export function ItemDetailDrawer({
  item,
  onClose,
  onSelectItemById,
}: ItemDetailDrawerProps) {
  const titleId = useId();
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!item) return;

    previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 30);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && drawerRef.current) {
        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !drawerRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !drawerRef.current.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      previouslyFocusedRef.current?.focus?.();
    };
  }, [item, onClose]);

  const sla = item
    ? getSlaBadgeInfo(item.waitingSince, item.pendingCategory, item.pendingKind)
    : null;

  return (
    <AnimatePresence>
      {item && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-slate-950/40 dark:bg-slate-950/70 backdrop-blur-[1px]"
          />

          <motion.aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={{ x: '-100%', opacity: 0.92 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '-100%', opacity: 0.92 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-lg h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 min-w-0">
                <span
                  dir="ltr"
                  className="font-mono font-medium text-slate-700 dark:text-slate-300 truncate"
                  title={item.repoName}
                >
                  {item.repoName}
                </span>
                {item.number !== null && (
                  <>
                    <span aria-hidden="true">/</span>
                    <span dir="ltr" className="font-mono tabular-nums shrink-0">
                      {item.kind === 'pull_request' ? `PR #${item.number}` : `#${item.number}`}
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isSafeExternalUrl(item.url) && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <span>باز کردن در گیتهاب</span>
                    <ArrowUpLeft className="w-3.5 h-3.5" />
                  </a>
                )}
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={onClose}
                  aria-label="بستن جزئیات"
                  className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-6 space-y-6">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold ${PENDING_KIND_META[item.pendingKind].badgeClass}`}
                  >
                    {PENDING_KIND_META[item.pendingKind].label}
                  </span>
                  <PriorityChips item={item} />
                  {sla && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] tabular-nums ${sla.badgeClass}`}
                      title={sla.label}
                    >
                      {sla.tier === 'urgent' ? (
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                      ) : (
                        <Clock className="w-3 h-3 shrink-0 opacity-75" />
                      )}
                      <span dir="ltr">{sla.durationText}</span>
                    </span>
                  )}
                </div>

                <h2
                  id={titleId}
                  className="text-lg font-bold text-slate-900 dark:text-slate-50 leading-snug"
                >
                  {item.title}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-6">
                  {item.waitingSummary}
                </p>
              </div>

              <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  منتظر اقدام چه کسی؟ (مسئول گام بعدی)
                </h3>
                {(() => {
                  const directActions = (item.actions ?? []).filter(
                    (act) =>
                      act.actor !== null ||
                      act.pendingKind === 'unassigned_review' ||
                      act.pendingKind === 'unassigned_implementation',
                  );

                  if (directActions.length > 0) {
                    return (
                      <ul className="space-y-3">
                        {directActions.map((act) => {
                          const actMeta = PENDING_KIND_META[act.pendingKind];
                          const sourceRef =
                            act.sourceNumber != null
                              ? formatRepoRef(
                                  act.sourceRepoName,
                                  item.repoName,
                                  act.sourceNumber,
                                  act.sourceKind === 'pull_request' ? 'pull_request' : 'issue',
                                )
                              : null;
                          const showSourceRef =
                            Boolean(sourceRef) &&
                            (act.sourceKind === 'pull_request' ||
                              act.sourceRepoName.toLowerCase() !== item.repoName.toLowerCase() ||
                              act.sourceNumber !== item.number);

                          return (
                            <li key={act.id} className="flex items-start justify-between gap-3">
                              <div className="flex items-start gap-2.5 min-w-0">
                                {act.actor ? (
                                  <PersonAvatar person={act.actor} size="sm" />
                                ) : (
                                  <span className="w-7 h-7 rounded-full shrink-0 inline-flex items-center justify-center bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200/80 dark:border-amber-900/60">
                                    <Users className="w-3.5 h-3.5" />
                                  </span>
                                )}
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                      {act.actor
                                        ? act.actor.displayName
                                        : act.pendingKind === 'unassigned_review'
                                          ? 'Reviewer تعیین نشده'
                                          : 'مسئول تعیین نشده'}
                                    </span>
                                    {showSourceRef &&
                                      sourceRef &&
                                      (isSafeExternalUrl(act.sourceUrl) ? (
                                        <a
                                          href={act.sourceUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          dir="ltr"
                                          className="font-mono text-[11px] text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                                        >
                                          {sourceRef}
                                        </a>
                                      ) : (
                                        <span
                                          dir="ltr"
                                          className="font-mono text-[11px] text-slate-500 dark:text-slate-400"
                                        >
                                          {sourceRef}
                                        </span>
                                      ))}
                                  </div>
                                  {act.actor?.handle && (
                                    <div dir="ltr" className="font-mono text-xs text-slate-500">
                                      {act.actor.handle}
                                    </div>
                                  )}
                                  {directActions.length > 1 && (
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-4">
                                      {act.summary}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 ${actMeta.badgeClass}`}
                              >
                                {actMeta.shortLabel}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    );
                  }

                  if (item.waitingOn.length > 0) {
                    return (
                      <ul className="space-y-2.5">
                        {item.waitingOn.map((person) => (
                          <li key={person.id} className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <PersonAvatar person={person} size="sm" />
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {person.displayName}
                                </div>
                                {person.handle && (
                                  <div dir="ltr" className="font-mono text-xs text-slate-500">
                                    {person.handle}
                                  </div>
                                )}
                              </div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${PENDING_KIND_META[item.pendingKind].badgeClass}`}
                            >
                              {PENDING_KIND_META[item.pendingKind].shortLabel}
                            </span>
                          </li>
                        ))}
                      </ul>
                    );
                  }

                  return (
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-6">
                      {item.pendingKind === 'waiting_on_external'
                        ? 'این ایشو در حال حاضر اقدام مستقیم جداگانه‌ای ندارد و تکمیل آن منتظر اقدام دیگران روی ایشوها یا Pull Requestهای مرتبط دیگر است.'
                        : item.pendingKind === 'unassigned_review'
                          ? 'PR باز و آماده بررسی است ولی هنوز ریویوئری مشخص نشده است.'
                          : item.pendingKind === 'blocked'
                            ? 'این ایشو در وضعیت Blocked است و منتظر رفع مانع است.'
                            : item.pendingKind === 'backlog'
                              ? 'این ایشو در صف Backlog است و فعلاً اقدام فعالی برای آن ثبت نشده است.'
                              : item.pendingKind === 'completed'
                                ? 'این مورد تکمیل شده است.'
                                : 'هنوز شخصی برای پیاده‌سازی این ایشو Assign نشده است.'}
                    </p>
                  );
                })()}

                {item.requestedBy.length > 0 && (
                  <div
                    className={`pt-2 text-xs ${
                      item.pendingKind === 'ready_to_merge'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : item.pendingKind === 'mentioned_awaiting_response'
                          ? 'text-violet-700 dark:text-violet-400'
                          : item.pendingKind === 'commented_awaiting_author'
                            ? 'text-blue-700 dark:text-blue-400'
                            : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {item.pendingKind === 'ready_to_merge'
                      ? 'تایید (Approve) توسط: '
                      : item.pendingKind === 'mentioned_awaiting_response'
                        ? 'منشن توسط: '
                        : item.pendingKind === 'commented_awaiting_author'
                          ? 'کامنت / بازخورد توسط: '
                          : 'درخواست اصلاح توسط: '}
                    {item.requestedBy.map((p) => p.displayName).join('، ')}
                  </div>
                )}

                {item.activeMentions && item.activeMentions.length > 0 && (
                  <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800/70 space-y-2">
                    <div className="text-xs font-semibold text-violet-700 dark:text-violet-400">
                      منشن‌های بی‌پاسخ در کامنت ({item.activeMentions.length})
                    </div>
                    <ul className="space-y-1.5">
                      {item.activeMentions.map((m, idx) => (
                        <li
                          key={`${m.mentioned.id}-${m.at}-${idx}`}
                          className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              {m.mentioned.displayName}
                            </span>
                            {m.mentionedBy && <span> توسط {m.mentionedBy.displayName}</span>}
                            <span className="text-slate-400 dark:text-slate-500">
                              {' '}
                              (
                              {m.source === 'pull_request' && m.prNumber
                                ? `کامنت ${formatRepoRef(m.prRepoName, item.repoName, m.prNumber, 'pull_request')}`
                                : 'کامنت ایشو'}
                              )
                            </span>
                          </div>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            {formatRelativePersianTime(m.at)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {(item.externalWaitingOn ?? []).length > 0 && (
                <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="space-y-1">
                    <h3 className="text-xs font-semibold text-indigo-700 dark:text-indigo-400 inline-flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5" />
                      <span>وابسته به اقدام در موارد دیگر ({item.externalWaitingOn!.length})</span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-5">
                      تکمیل این مورد منتظر انجام پیش‌نیازها توسط افراد زیر در ایشوها یا Pull Requestهای دیگر است.
                    </p>
                  </div>

                  <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80 border-t border-b border-slate-200 dark:border-slate-800">
                    {item.externalWaitingOn!.map((ext) => {
                      const extMeta = PENDING_KIND_META[ext.pendingKind];
                      const targetRef = formatRepoRef(
                        ext.targetRepoName,
                        item.repoName,
                        ext.targetNumber,
                        ext.targetKind,
                      );
                      const prRef =
                        ext.prNumber && ext.targetKind !== 'pull_request'
                          ? formatRepoRef(
                              ext.prRepoName ?? ext.targetRepoName,
                              item.repoName,
                              ext.prNumber,
                              'pull_request',
                            )
                          : null;

                      return (
                        <li key={ext.id} className="py-3 flex items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5 min-w-0">
                            {ext.person ? (
                              <PersonAvatar person={ext.person} size="sm" />
                            ) : (
                              <span className="w-7 h-7 rounded-full shrink-0 inline-flex items-center justify-center bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200/80 dark:border-amber-900/60">
                                <Users className="w-3.5 h-3.5" />
                              </span>
                            )}
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                  {ext.person ? ext.person.displayName : 'بدون مسئول / Reviewer'}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${extMeta.badgeClass}`}
                                >
                                  {extMeta.shortLabel}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap text-xs text-slate-600 dark:text-slate-300">
                                {targetRef && (
                                  <span
                                    dir="ltr"
                                    className="font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0"
                                  >
                                    {targetRef}
                                  </span>
                                )}
                                <span className="break-words">{ext.targetTitle}</span>
                              </div>
                              {prRef && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                                  <GitPullRequest className="w-3 h-3 shrink-0" />
                                  {isSafeExternalUrl(ext.prUrl) ? (
                                    <a
                                      href={ext.prUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      dir="ltr"
                                      className="font-mono hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                                    >
                                      {prRef}
                                    </a>
                                  ) : (
                                    <span dir="ltr" className="font-mono">
                                      {prRef}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {ext.targetItemId && onSelectItemById && (
                              <button
                                type="button"
                                onClick={() => onSelectItemById(ext.targetItemId!)}
                                className="px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                              >
                                مشاهده تسک
                              </button>
                            )}
                            {isSafeExternalUrl(ext.targetUrl) && (
                              <a
                                href={ext.targetUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
                                aria-label={`باز کردن ${ext.targetTitle} در گیتهاب`}
                              >
                                <ArrowUpLeft className="w-4 h-4" />
                              </a>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {(item.blockingItems ?? []).length > 0 && (
                <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    ایشوهایی که منتظر این مورد هستند ({item.blockingItems!.length})
                  </h3>
                  <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80 border-t border-b border-slate-200 dark:border-slate-800">
                    {item.blockingItems!.map((dep) => {
                      const depRef = formatRepoRef(dep.repoName, item.repoName, dep.number, dep.kind);
                      return (
                        <li key={dep.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2 min-w-0 text-xs">
                            {depRef && (
                              <span
                                dir="ltr"
                                className="font-mono font-medium text-slate-500 dark:text-slate-400 shrink-0"
                              >
                                {depRef}
                              </span>
                            )}
                            <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                              {dep.title}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {onSelectItemById && (
                              <button
                                type="button"
                                onClick={() => onSelectItemById(dep.id)}
                                className="px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                              >
                                مشاهده تسک
                              </button>
                            )}
                            {isSafeExternalUrl(dep.url) && (
                              <a
                                href={dep.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
                                aria-label={`باز کردن ${dep.title} در گیتهاب`}
                              >
                                <ArrowUpLeft className="w-4 h-4" />
                              </a>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {item.requestersWaiting.length > 0 && (
                <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    چه کسی منتظر انجام این مورد است؟
                  </h3>
                  {item.requesterContext && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-5">
                      {item.requesterContext}
                    </p>
                  )}
                  <ul className="space-y-2">
                    {item.requestersWaiting.map((person) => (
                      <li key={person.id} className="flex items-center gap-2.5 min-w-0">
                        <PersonAvatar person={person} size="sm" />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {person.displayName}
                          </div>
                          {person.handle && (
                            <div dir="ltr" className="font-mono text-xs text-slate-500">
                              {person.handle}
                            </div>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                    <ListChecks className="w-3.5 h-3.5" />
                    <span>پیش‌نیازهای انجام تسک ({(item.prerequisites ?? []).length})</span>
                  </h3>
                  {(item.prerequisites ?? []).some((p) => p.fromCodeReview) && (
                    <span className="text-[11px] font-medium text-violet-700 dark:text-violet-400">
                      شامل وابستگی از کد ریویو
                    </span>
                  )}
                </div>

                {(item.prerequisites ?? []).length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-5">
                    پیش‌نیازی در توضیحات ایشو، Pull Request، کامنت‌ها یا کد ریویو برای این تسک ثبت نشده است.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80 border-t border-b border-slate-200 dark:border-slate-800">
                    {(item.prerequisites ?? []).map((prereq) => {
                      const isDone = prereq.status === 'done';
                      const isOpen = prereq.status === 'open';
                      const showRepo =
                        prereq.refRepoName &&
                        prereq.refRepoName.toLowerCase() !== item.repoName.toLowerCase();
                      const refLabel =
                        prereq.refNumber != null
                          ? `${showRepo ? `${prereq.refRepoName}` : ''}${prereq.refType === 'pull_request' ? 'PR #' : '#'}${prereq.refNumber}`
                          : null;

                      return (
                        <li key={prereq.id} className="py-3 space-y-1.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-2 min-w-0">
                              {isDone ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                              ) : isOpen ? (
                                <CircleAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                              ) : (
                                <Circle className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-1" />
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap text-sm">
                                  {refLabel && (
                                    <span
                                      dir="ltr"
                                      className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0"
                                    >
                                      {refLabel}
                                    </span>
                                  )}
                                  <span
                                    className={`font-medium break-words ${
                                      isDone
                                        ? 'text-slate-400 dark:text-slate-500 line-through'
                                        : 'text-slate-900 dark:text-slate-100'
                                    }`}
                                  >
                                    {prereq.label}
                                  </span>
                                </div>
                                <div className="mt-1 flex items-center gap-2 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
                                  <span
                                    className={
                                      isDone
                                        ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                        : isOpen
                                          ? 'text-amber-700 dark:text-amber-400 font-medium'
                                          : 'text-slate-500 dark:text-slate-400'
                                    }
                                  >
                                    {isDone ? 'انجام شده' : isOpen ? 'باز (پیش‌نیاز فعال)' : 'ثبت‌شده در متن'}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span
                                    className={
                                      prereq.fromCodeReview
                                        ? 'text-violet-700 dark:text-violet-400 font-medium'
                                        : ''
                                    }
                                  >
                                    {formatPrerequisiteSource(prereq.source, prereq.sourcePrNumber)}
                                  </span>
                                  {prereq.notedBy && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>توسط {prereq.notedBy.displayName}</span>
                                    </>
                                  )}
                                  {prereq.notedAt && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>{formatRelativePersianTime(prereq.notedAt)}</span>
                                    </>
                                  )}
                                  {isOpen && prereq.waitingOn && prereq.waitingOn.length > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-indigo-700 dark:text-indigo-400 font-medium">
                                        منتظر {prereq.waitingOn.map((p) => p.displayName).join('، ')}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {prereq.linkedItemId && onSelectItemById && (
                                <button
                                  type="button"
                                  onClick={() => onSelectItemById(prereq.linkedItemId!)}
                                  className="px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                                >
                                  مشاهده تسک
                                </button>
                              )}
                              {isSafeExternalUrl(prereq.refUrl) && (
                                <a
                                  href={prereq.refUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
                                  aria-label={`باز کردن پیش‌نیاز ${prereq.label} در گیتهاب`}
                                >
                                  <ArrowUpLeft className="w-4 h-4" />
                                </a>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="pt-5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-4 text-sm">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">وضعیت در پروژه</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {item.projectStatus || 'تعریف‌نشده'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">آخرین تغییر</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    <span>{formatRelativePersianTime(item.waitingSince)}</span>
                  </div>
                </div>
                {item.priority && (
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">اولویت</div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {item.priority}
                    </div>
                  </div>
                )}
                {item.assignees.length > 0 && (
                  <div className="col-span-2">
                    <div className="text-xs text-slate-500 dark:text-slate-400 mb-1.5">مسئولان ایشو (Assignees)</div>
                    <div className="flex items-center gap-3 flex-wrap">
                      {item.assignees.map((assignee) => (
                        <div key={assignee.id} className="flex items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200">
                          <PersonAvatar person={assignee} size="xs" />
                          <span>{assignee.displayName}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {item.labels.length > 0 && (
                  <div className="col-span-2">
                    <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">برچسب‌ها</div>
                    <div className="flex items-center gap-2 flex-wrap text-xs text-slate-700 dark:text-slate-300">
                      {item.labels.map((label, idx) => (
                        <span key={label.name} className="inline-flex items-center gap-1.5">
                          {idx > 0 && (
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                              ·
                            </span>
                          )}
                          <span>{label.name}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Pull Requestهای مرتبط ({item.linkedPrs.length})
                </h3>
                {item.linkedPrs.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    هنوز Pull Request متصلی برای این ایشو ثبت نشده است.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-b border-slate-200 dark:border-slate-800">
                    {item.linkedPrs.map((pr) => {
                      const requestedReviewerIds = new Set(pr.requestedReviewers.map((r) => r.id));
                      const visibleReviews = pr.reviews.filter(
                        (rev) => !rev.reviewer || !requestedReviewerIds.has(rev.reviewer.id),
                      );
                      return (
                        <div key={pr.id} className="py-3.5 space-y-2">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                                <GitPullRequest className="w-4 h-4 text-slate-500 shrink-0" />
                                <span dir="ltr" className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                                  {formatRepoRef(pr.repoName, item.repoName, pr.number, 'pull_request')}
                                </span>
                                <span className="truncate">{pr.title}</span>
                              </div>
                              <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400 mt-1">
                                <span>{pr.isDraft ? 'پیش‌نویس (Draft)' : pr.state}</span>
                                {pr.author && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>نویسنده: {pr.author.displayName}</span>
                                  </>
                                )}
                                {pr.linkSource === 'description' && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-blue-600 dark:text-blue-400 font-medium">
                                      متصل‌شده از توضیحات
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                            {isSafeExternalUrl(pr.url) && (
                              <a
                                href={pr.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 shrink-0"
                                aria-label={`باز کردن PR #${pr.number}`}
                              >
                                <ArrowUpLeft className="w-4 h-4" />
                              </a>
                            )}
                          </div>

                          {pr.requestedReviewers.length > 0 && (
                            <div className="text-xs text-amber-700 dark:text-amber-400">
                              در انتظار ریویو از:{' '}
                              {pr.requestedReviewers.map((r) => r.displayName).join('، ')}
                            </div>
                          )}

                          {visibleReviews.length > 0 && (
                            <ul className="space-y-1 pt-1">
                              {visibleReviews.map((rev, i) => {
                                const st = reviewStateLabel(rev.state);
                                return (
                                  <li
                                    key={`${pr.id}-rev-${i}`}
                                    className="flex items-center justify-between text-xs"
                                  >
                                    <span className="text-slate-700 dark:text-slate-300">
                                      {rev.reviewer?.displayName || 'کاربر'}
                                    </span>
                                    <span className={`font-medium inline-flex items-center gap-1 ${st.colorClass}`}>
                                      {rev.state === 'APPROVED' && <Check className="w-3 h-3" />}
                                      {st.label}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
