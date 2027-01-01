import { CheckCircle2, Circle, CircleAlert, GitPullRequest, ListChecks } from 'lucide-react';
import type { TaskPrerequisite } from '../types';
import { formatRepoRef, isSafeExternalUrl } from '../utils/formatters';

interface TaskPrerequisitesInlineProps {
  prerequisites?: TaskPrerequisite[];
  currentRepoName?: string;
  currentRepoOwner?: string | null;
  shortRepoNames?: Map<string, string>;
  hasExternalTrace?: boolean;
  variant?: 'row' | 'table';
  hideWhenEmpty?: boolean;
  onInspectLinkedItem?: (itemId: string) => void;
}

export function TaskPrerequisitesInline({
  prerequisites = [],
  currentRepoName,
  currentRepoOwner,
  shortRepoNames,
  hasExternalTrace = false,
  variant = 'row',
  hideWhenEmpty = false,
  onInspectLinkedItem,
}: TaskPrerequisitesInlineProps) {
  const openCount = prerequisites.filter((p) => p.status === 'open').length;
  const reviewCount = prerequisites.filter((p) => p.fromCodeReview && p.status !== 'done').length;

  if (variant === 'table') {
    if (prerequisites.length === 0) {
      return <span className="text-xs text-[var(--text-muted)]">ندارد</span>;
    }

    const visible = prerequisites.slice(0, 2);
    const remaining = prerequisites.length - visible.length;

    return (
      <div className="space-y-1 max-w-[260px]">
        {visible.map((prereq) => {
          const isDone = prereq.status === 'done';
          const isOpen = prereq.status === 'open';
          const refLabel =
            prereq.refNumber != null
              ? formatRepoRef(
                  prereq.refRepoName,
                  currentRepoName,
                  prereq.refNumber,
                  prereq.refType === 'pull_request' ? 'pull_request' : 'issue',
                  shortRepoNames,
                  prereq.refOwner,
                  currentRepoOwner,
                )
              : null;

          return (
            <div
              key={prereq.id}
              className={`flex items-center gap-1.5 text-xs min-w-0 ${
                isDone
                  ? 'text-[var(--text-muted)] line-through'
                  : 'text-[var(--text-secondary)]'
              }`}
              title={prereq.label}
            >
              {isDone ? (
                <CheckCircle2 className="w-3.5 h-3.5 sem-text-emerald shrink-0" />
              ) : isOpen ? (
                <CircleAlert className="w-3.5 h-3.5 sem-text-amber shrink-0" />
              ) : (
                <Circle className="w-3 h-3 text-[var(--text-faint)] shrink-0" />
              )}
              {refLabel && (
                <bdi dir="ltr" className="font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                  {refLabel}
                </bdi>
              )}
              <span className="truncate">{prereq.label}</span>
              {prereq.fromCodeReview && !isDone && (
                <span className="text-[10.5px] font-medium sem-text-violet shrink-0">
                  (کد ریویو)
                </span>
              )}
              {isOpen && prereq.waitingOn && prereq.waitingOn.length > 0 && (
                <span className="text-[10.5px] font-medium sem-text-violet shrink-0 whitespace-nowrap">
                  (منتظر {prereq.waitingOn.slice(0, 2).map((p) => p.displayName).join('، ')}
                  {prereq.waitingOn.length > 2 ? ` +${prereq.waitingOn.length - 2}` : ''})
                </span>
              )}
            </div>
          );
        })}
        {remaining > 0 && (
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
            +{remaining} پیش‌نیاز دیگر
          </div>
        )}
      </div>
    );
  }

  if (prerequisites.length === 0) {
    if (hideWhenEmpty) return null;
    return (
      <div className="pt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
        <ListChecks className="w-3.5 h-3.5 shrink-0 opacity-70" />
        <span>پیش‌نیازها: موردی ثبت نشده</span>
      </div>
    );
  }

  const visible = prerequisites.slice(0, 3);
  const remaining = prerequisites.length - visible.length;

  return (
    <div className="pt-1.5 border-t border-[var(--border-subtle)] flex items-start gap-2 flex-wrap text-xs">
      <div
        className={`inline-flex items-center gap-1 font-medium whitespace-nowrap shrink-0 ${
          openCount > 0
            ? 'sem-text-amber'
            : prerequisites.every((p) => p.status === 'done')
              ? 'sem-text-emerald'
              : 'text-[var(--text-secondary)]'
        }`}
      >
        <ListChecks className="w-3.5 h-3.5 shrink-0" />
        <span>
          {hasExternalTrace ? 'سایر پیش‌نیازها' : 'پیش‌نیازها'}
          {prerequisites.length > 1 ? ` (${prerequisites.length})` : ''}
          {reviewCount > 0 ? ' · از کد ریویو' : ''}:
        </span>
      </div>

      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap min-w-0 flex-1">
        {visible.map((prereq) => {
          const isDone = prereq.status === 'done';
          const isOpen = prereq.status === 'open';
          const refLabel =
            prereq.refNumber != null
              ? formatRepoRef(
                  prereq.refRepoName,
                  currentRepoName,
                  prereq.refNumber,
                  prereq.refType === 'pull_request' ? 'pull_request' : 'issue',
                  shortRepoNames,
                  prereq.refOwner,
                  currentRepoOwner,
                )
              : null;

          const inner = (
            <span
              className={`inline-flex items-center gap-1 min-w-0 max-w-full ${
                isDone
                  ? 'text-[var(--text-muted)] line-through'
                  : 'text-[var(--text-secondary)]'
              }`}
              title={prereq.label}
            >
              {isDone ? (
                <CheckCircle2 className="w-3.5 h-3.5 sem-text-emerald shrink-0" />
              ) : isOpen ? (
                prereq.refType === 'pull_request' ? (
                  <GitPullRequest className="w-3.5 h-3.5 sem-text-amber shrink-0" />
                ) : (
                  <CircleAlert className="w-3.5 h-3.5 sem-text-amber shrink-0" />
                )
              ) : (
                <Circle className="w-3 h-3 text-[var(--text-faint)] shrink-0" />
              )}

              {refLabel && (
                <bdi dir="ltr" className="font-mono text-[11px] font-medium text-[var(--text-muted)] shrink-0">
                  {refLabel}
                </bdi>
              )}

              <span className="truncate max-w-[230px] sm:max-w-[300px]">{prereq.label}</span>

              {prereq.fromCodeReview && !isDone && (
                <span className="text-[11px] font-medium sem-text-violet shrink-0 whitespace-nowrap">
                  (از کد ریویو)
                </span>
              )}

              {isOpen && prereq.waitingOn && prereq.waitingOn.length > 0 && (
                <span className="text-[11px] font-medium sem-text-violet shrink-0 whitespace-nowrap">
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
                className="inline-flex items-center hover:text-[var(--accent-primary)] transition-colors text-start cursor-pointer max-w-full"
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
                className="inline-flex items-center hover:text-[var(--accent-primary)] transition-colors max-w-full"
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
          <span className="text-[11px] text-[var(--text-muted)] tabular-nums whitespace-nowrap">
            +{remaining} مورد دیگر
          </span>
        )}
      </div>
    </div>
  );
}
