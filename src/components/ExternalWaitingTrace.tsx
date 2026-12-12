import { CornerDownLeft, GitPullRequest } from 'lucide-react';
import type {
  ExternalWaitingEntry,
  PendingKind,
  PersonInfo,
  TaskPrerequisite,
} from '../types';
import {
  PENDING_KIND_META,
  formatRepoRef,
  isSafeExternalUrl,
} from '../utils/formatters';
import { PersonAvatar } from './PersonAvatar';

interface ExternalWaitingTraceProps {
  entries: ExternalWaitingEntry[];
  currentRepoName: string;
  highlightPersonId?: string | null;
  onSelectItemById?: (itemId: string) => void;
}

interface GroupedTarget {
  key: string;
  targetItemId: string | null;
  targetKind: 'issue' | 'pull_request';
  targetRepoName: string;
  targetNumber: number | null;
  targetTitle: string;
  targetUrl: string | null;
  prNumber: number | null;
  prRepoName: string | null;
  prUrl: string | null;
  pendingKind: PendingKind;
  people: PersonInfo[];
  hasUnassigned: boolean;
  matchesHighlight: boolean;
}

export function filterPrerequisitesNotInExternal(
  prerequisites: TaskPrerequisite[] = [],
  externalEntries: ExternalWaitingEntry[] = [],
  currentRepoName?: string,
): TaskPrerequisite[] {
  if (externalEntries.length === 0) return prerequisites;

  const coveredItemIds = new Set<string>();
  const coveredRefs = new Set<string>();

  for (const ext of externalEntries) {
    if (ext.targetItemId) {
      coveredItemIds.add(ext.targetItemId);
    }
    if (ext.targetNumber != null) {
      const repo = (ext.targetRepoName || currentRepoName || '').toLowerCase();
      coveredRefs.add(`${repo}#${ext.targetNumber}`);
    }
    if (ext.prNumber != null) {
      const prRepo = (ext.prRepoName || ext.targetRepoName || currentRepoName || '').toLowerCase();
      coveredRefs.add(`${prRepo}#${ext.prNumber}`);
    }
  }

  return prerequisites.filter((prereq) => {
    if (prereq.status !== 'open') return true;
    if (prereq.linkedItemId && coveredItemIds.has(prereq.linkedItemId)) {
      return false;
    }
    if (prereq.refNumber != null) {
      const repo = (prereq.refRepoName || currentRepoName || '').toLowerCase();
      if (coveredRefs.has(`${repo}#${prereq.refNumber}`)) {
        return false;
      }
    }
    return true;
  });
}

export function ExternalWaitingTrace({
  entries,
  currentRepoName,
  highlightPersonId,
  onSelectItemById,
}: ExternalWaitingTraceProps) {
  if (entries.length === 0) return null;

  const groupMap = new Map<string, GroupedTarget>();
  for (const ext of entries) {
    const key =
      ext.targetItemId ||
      `${ext.targetKind}:${ext.targetRepoName.toLowerCase()}#${ext.targetNumber ?? ext.targetTitle}`;
    let group = groupMap.get(key);
    if (!group) {
      group = {
        key,
        targetItemId: ext.targetItemId,
        targetKind: ext.targetKind,
        targetRepoName: ext.targetRepoName,
        targetNumber: ext.targetNumber,
        targetTitle: ext.targetTitle,
        targetUrl: ext.targetUrl,
        prNumber: ext.prNumber ?? null,
        prRepoName: ext.prRepoName ?? null,
        prUrl: ext.prUrl ?? null,
        pendingKind: ext.pendingKind,
        people: [],
        hasUnassigned: false,
        matchesHighlight: false,
      };
      groupMap.set(key, group);
    }

    if (ext.person) {
      if (!group.people.some((p) => p.id === ext.person!.id)) {
        group.people.push(ext.person);
      }
      if (highlightPersonId && ext.person.id === highlightPersonId) {
        group.matchesHighlight = true;
        group.pendingKind = ext.pendingKind;
      }
    } else {
      group.hasUnassigned = true;
    }

    if (!group.prNumber && ext.prNumber) {
      group.prNumber = ext.prNumber;
      group.prRepoName = ext.prRepoName ?? null;
      group.prUrl = ext.prUrl ?? null;
    }
  }

  const grouped = Array.from(groupMap.values()).sort((a, b) => {
    if (a.matchesHighlight !== b.matchesHighlight) {
      return a.matchesHighlight ? -1 : 1;
    }
    return 0;
  });

  const visible = grouped.slice(0, 3);
  const remaining = grouped.length - visible.length;

  return (
    <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-1">
      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
        وابسته به اقدام در:
      </div>

      <div className="space-y-1">
        {visible.map((target) => {
          const targetRef = formatRepoRef(
            target.targetRepoName,
            currentRepoName,
            target.targetNumber,
            target.targetKind,
          );
          const prRef =
            target.prNumber && target.targetKind !== 'pull_request'
              ? formatRepoRef(
                  target.prRepoName ?? target.targetRepoName,
                  currentRepoName,
                  target.prNumber,
                  'pull_request',
                )
              : null;
          const kindMeta = PENDING_KIND_META[target.pendingKind];

          const targetContent = (
            <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
              {targetRef && (
                <span
                  dir="ltr"
                  className={`font-mono text-[11px] font-semibold shrink-0 tabular-nums ${
                    target.matchesHighlight
                      ? 'text-indigo-700 dark:text-indigo-300'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {targetRef}
                </span>
              )}
              <span className="truncate text-slate-800 dark:text-slate-200 font-medium">
                {target.targetTitle}
              </span>
            </span>
          );

          return (
            <div
              key={target.key}
              className={`flex items-center justify-between gap-3 py-1 px-2 -mx-2 rounded-md text-xs flex-wrap sm:flex-nowrap ${
                target.matchesHighlight
                  ? 'bg-indigo-50/80 dark:bg-indigo-950/40'
                  : 'hover:bg-slate-100/70 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <CornerDownLeft
                  className={`w-3.5 h-3.5 shrink-0 ${
                    target.matchesHighlight
                      ? 'text-indigo-600 dark:text-indigo-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                {target.targetItemId && onSelectItemById ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectItemById(target.targetItemId!);
                    }}
                    className="inline-flex items-center min-w-0 max-w-full hover:text-blue-600 dark:hover:text-blue-400 transition-colors text-right cursor-pointer"
                  >
                    {targetContent}
                  </button>
                ) : isSafeExternalUrl(target.targetUrl) ? (
                  <a
                    href={target.targetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center min-w-0 max-w-full hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                  >
                    {targetContent}
                  </a>
                ) : (
                  targetContent
                )}

                {prRef && (
                  <span className="hidden sm:inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                    <span aria-hidden="true">·</span>
                    <GitPullRequest className="w-3 h-3 shrink-0" />
                    {isSafeExternalUrl(target.prUrl) ? (
                      <a
                        href={target.prUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        dir="ltr"
                        className="hover:text-blue-600 dark:hover:text-blue-400"
                      >
                        {prRef}
                      </a>
                    ) : (
                      <span dir="ltr">{prRef}</span>
                    )}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0 text-[11px] whitespace-nowrap">
                {target.people.length > 0 ? (
                  <span className="inline-flex items-center gap-1.5">
                    <PersonAvatar person={target.people[0]} size="xs" />
                    <span
                      className={
                        target.matchesHighlight
                          ? 'font-semibold text-indigo-700 dark:text-indigo-300'
                          : 'font-medium text-slate-700 dark:text-slate-200'
                      }
                    >
                      {target.people.slice(0, 2).map((p) => p.displayName).join('، ')}
                      {target.people.length > 2 ? ` +${target.people.length - 2}` : ''}
                    </span>
                  </span>
                ) : (
                  <span className="text-slate-500 dark:text-slate-400">بدون مسئول</span>
                )}
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <span className={`font-medium ${kindMeta.textClass}`}>
                  {kindMeta.shortLabel}
                </span>
              </div>
            </div>
          );
        })}

        {remaining > 0 && (
          <div className="pr-5 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
            +{remaining} مورد وابسته دیگر
          </div>
        )}
      </div>
    </div>
  );
}
