import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpLeft,
  Check,
  CheckCircle2,
  Circle,
  CircleAlert,
  Clock,
  GitPullRequest,
  ListChecks,
  X,
} from 'lucide-react';
import type { TrackedItem } from '../types';
import {
  PENDING_KIND_META,
  formatPrerequisiteSource,
  formatRelativePersianTime,
  isSafeExternalUrl,
} from '../utils/formatters';
import { PersonAvatar } from './PersonAvatar';

interface ItemDetailDrawerProps {
  item: TrackedItem | null;
  onClose: () => void;
  onSelectItemById?: (itemId: string) => void;
}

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
  useEffect(() => {
    if (!item) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [item, onClose]);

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
            className="fixed inset-0 bg-slate-950/35 dark:bg-slate-950/65"
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={item.title}
            initial={{ x: '-100%', opacity: 0.9 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '-100%', opacity: 0.9 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-lg h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 min-w-0">
                <span dir="ltr" className="font-mono font-medium text-slate-700 dark:text-slate-300 truncate">
                  {item.repoName}
                </span>
                {item.number !== null && (
                  <>
                    <span aria-hidden="true">/</span>
                    <span dir="ltr" className="font-mono tabular-nums">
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
                  type="button"
                  onClick={onClose}
                  aria-label="بستن جزئیات"
                  className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
              <div className="space-y-2">
                <div className={`text-xs font-semibold ${PENDING_KIND_META[item.pendingKind].textClass}`}>
                  {PENDING_KIND_META[item.pendingKind].label}
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50 leading-snug">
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
                {item.waitingOn.length > 0 ? (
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
                        <span className={`text-xs font-medium ${PENDING_KIND_META[item.pendingKind].textClass}`}>
                          {PENDING_KIND_META[item.pendingKind].shortLabel}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {item.pendingKind === 'unassigned_review'
                      ? 'PR باز و آماده بررسی است ولی هنوز ریویوئری مشخص نشده است.'
                      : item.pendingKind === 'blocked'
                        ? 'این ایشو در وضعیت Blocked است و منتظر رفع مانع است.'
                        : item.pendingKind === 'backlog'
                          ? 'این ایشو در صف Backlog است و هنوز به فردی واگذار نشده است.'
                          : item.pendingKind === 'completed'
                            ? 'این مورد تکمیل شده است.'
                            : 'هنوز شخصی برای پیاده‌سازی این ایشو Assign نشده است.'}
                  </p>
                )}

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
                            {m.mentionedBy && (
                              <span> توسط {m.mentionedBy.displayName}</span>
                            )}
                            <span className="text-slate-400 dark:text-slate-500">
                              {' '}
                              ({m.source === 'pull_request' && m.prNumber
                                ? `کامنت PR #${m.prNumber}`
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

              {/* Task Prerequisites & Dependencies (including post-Code-Review dependencies) */}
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
                          {idx > 0 && <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>}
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
                                <span dir="ltr" className="font-mono text-xs text-slate-500 tabular-nums">
                                  #{pr.number}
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
