import { CheckCircle2, Circle, CircleAlert, GitPullRequest, ListChecks } from 'lucide-react';
import type { TaskPrerequisite } from '../types';
import { isSafeExternalUrl } from '../utils/formatters';

interface TaskPrerequisitesInlineProps {
  prerequisites?: TaskPrerequisite[];
  currentRepoName?: string;
  variant?: 'row' | 'table';
  hideWhenEmpty?: boolean;
  onInspectLinkedItem?: (itemId: string) => void;
}

export function TaskPrerequisitesInline({
  prerequisites = [],
  currentRepoName,
  variant = 'row',
  hideWhenEmpty = false,
  onInspectLinkedItem,
}: TaskPrerequisitesInlineProps) {
  const openCount = prerequisites.filter((p) => p.status === 'open').length;
  const reviewCount = prerequisites.filter((p) => p.fromCodeReview && p.status !== 'done').length;

  if (variant === 'table') {
    if (prerequisites.length === 0) {
      return <span className="text-xs text-slate-400 dark:text-slate-500">ندارد</span>;
    }

    const visible = prerequisites.slice(0, 2);
    const remaining = prerequisites.length - visible.length;

    return (
      <div className="space-y-1 max-w-[260px]">
        {visible.map((prereq) => {
          const isDone = prereq.status === 'done';
          const isOpen = prereq.status === 'open';
          const showRepo =
            prereq.refRepoName &&
            currentRepoName &&
            prereq.refRepoName.toLowerCase() !== currentRepoName.toLowerCase();
          const refLabel =
            prereq.refNumber != null
              ? `${showRepo ? `${prereq.refRepoName}` : ''}${prereq.refType === 'pull_request' ? 'PR #' : '#'}${prereq.refNumber}`
              : null;

          return (
            <div
              key={prereq.id}
              className={`flex items-center gap-1.5 text-xs min-w-0 ${
                isDone
                  ? 'text-slate-400 dark:text-slate-500 line-through'
                  : 'text-slate-700 dark:text-slate-200'
              }`}
              title={prereq.label}
            >
              {isDone ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : isOpen ? (
                <CircleAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <Circle className="w-3 h-3 text-slate-400 shrink-0" />
              )}
              {refLabel && (
                <span dir="ltr" className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                  {refLabel}
                </span>
              )}
              <span className="truncate">{prereq.label}</span>
              {prereq.fromCodeReview && !isDone && (
                <span className="text-[10px] font-medium text-violet-700 dark:text-violet-400 shrink-0">
                  (کد ریویو)
                </span>
              )}
              {isOpen && prereq.waitingOn && prereq.waitingOn.length > 0 && (
                <span className="text-[10px] font-medium text-indigo-700 dark:text-indigo-400 shrink-0 whitespace-nowrap">
                  (منتظر {prereq.waitingOn.slice(0, 2).map((p) => p.displayName).join('، ')}
                  {prereq.waitingOn.length > 2 ? ` +${prereq.waitingOn.length - 2}` : ''})
                </span>
              )}
            </div>
          );
        })}
        {remaining > 0 && (
          <div className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
            +{remaining} پیش‌نیاز دیگر
          </div>
        )}
      </div>
    );
  }

  // Row variant (shown on every task card/row across PersonQueueView, WaitingForView, RepoMatrixView)
  if (prerequisites.length === 0) {
    if (hideWhenEmpty) return null;
    return (
      <div className="pt-1 flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
        <ListChecks className="w-3.5 h-3.5 shrink-0 opacity-70" />
        <span>پیش‌نیازها: موردی ثبت نشده</span>
      </div>
    );
  }

  const visible = prerequisites.slice(0, 3);
  const remaining = prerequisites.length - visible.length;

  return (
    <div className="mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800/80 flex items-start gap-2 flex-wrap text-xs">
      <div
        className={`inline-flex items-center gap-1 font-medium whitespace-nowrap shrink-0 ${
          openCount > 0
            ? 'text-amber-700 dark:text-amber-400'
            : prerequisites.every((p) => p.status === 'done')
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-slate-600 dark:text-slate-300'
        }`}
      >
        <ListChecks className="w-3.5 h-3.5 shrink-0" />
        <span>
          پیش‌نیازها
          {prerequisites.length > 1 ? ` (${prerequisites.length})` : ''}
          {reviewCount > 0 ? ' · از کد ریویو' : ''}:
        </span>
      </div>

      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap min-w-0 flex-1">
        {visible.map((prereq) => {
          const isDone = prereq.status === 'done';
          const isOpen = prereq.status === 'open';
          const showRepo =
            prereq.refRepoName &&
            currentRepoName &&
            prereq.refRepoName.toLowerCase() !== currentRepoName.toLowerCase();
          const refLabel =
            prereq.refNumber != null
              ? `${showRepo ? `${prereq.refRepoName}` : ''}${prereq.refType === 'pull_request' ? 'PR #' : '#'}${prereq.refNumber}`
              : null;

          const inner = (
            <span
              className={`inline-flex items-center gap-1 min-w-0 max-w-full ${
                isDone
                  ? 'text-slate-400 dark:text-slate-500 line-through'
                  : 'text-slate-700 dark:text-slate-200'
              }`}
              title={prereq.label}
            >
              {isDone ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : isOpen ? (
                prereq.refType === 'pull_request' ? (
                  <GitPullRequest className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <CircleAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                )
              ) : (
                <Circle className="w-3 h-3 text-slate-400 shrink-0" />
              )}

              {refLabel && (
                <span
                  dir="ltr"
                  className="font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0"
                >
                  {refLabel}
                </span>
              )}

              <span className="truncate max-w-[230px] sm:max-w-[300px]">{prereq.label}</span>

              {prereq.fromCodeReview && !isDone && (
                <span className="text-[11px] font-medium text-violet-700 dark:text-violet-400 shrink-0 whitespace-nowrap">
                  (از کد ریویو)
                </span>
              )}

              {isOpen && prereq.waitingOn && prereq.waitingOn.length > 0 && (
                <span className="text-[11px] font-medium text-indigo-700 dark:text-indigo-400 shrink-0 whitespace-nowrap">
                  (منتظر {prereq.waitingOn.slice(0, 2).map((p) => p.displayName).join('، ')}
                  {prereq.waitingOn.length > 2 ? ` +${prereq.waitingOn.length - 2}` : ''})
                </span>
              )}
            </span>
          );

          if (prereq.linkedItemId && onInspectLinkedItem) {
            return (
              <button
                key={prereq.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onInspectLinkedItem(prereq.linkedItemId!);
                }}
                className="inline-flex items-center hover:text-blue-600 dark:hover:text-blue-400 transition-colors text-right cursor-pointer max-w-full"
              >
                {inner}
              </button>
            );
          }

          if (isSafeExternalUrl(prereq.refUrl)) {
            return (
              <a
                key={prereq.id}
                href={prereq.refUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-w-full"
              >
                {inner}
              </a>
            );
          }

          return (
            <span key={prereq.id} className="inline-flex items-center max-w-full">
              {inner}
            </span>
          );
        })}

        {remaining > 0 && (
          <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap">
            +{remaining} مورد دیگر
          </span>
        )}
      </div>
    </div>
  );
}
