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
  currentRepoOwner?: string | null;
  highlightPersonId?: string | null;
  shortRepoNames?: Map<string, string>;
  onSelectItemById?: (itemId: string) => void;
}

interface GroupedTarget {
  key: string;
  targetItemId: string | null;
  targetKind: 'issue' | 'pull_request';
  targetOwner: string | null;
  targetRepoName: string;
  targetNumber: number | null;
  targetTitle: string;
  targetUrl: string | null;
  prNumber: number | null;
  prOwner: string | null;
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
  currentRepoOwner?: string | null,
): TaskPrerequisite[] {
  if (externalEntries.length === 0) return prerequisites;

  const coveredItemIds = new Set<string>();
  const coveredCanonicalKeys = new Set<string>();
  const coveredOwnerRepoNums = new Set<string>();
  const coveredRepoNumsNoOwner = new Set<string>();

  for (const ext of externalEntries) {
    if (ext.targetItemId) {
      coveredItemIds.add(ext.targetItemId);
    }
    if (ext.targetCanonicalKey) {
      coveredCanonicalKeys.add(ext.targetCanonicalKey.toLowerCase());
    }
    if (ext.targetNumber != null) {
      const repo = (ext.targetRepoName || currentRepoName || '').toLowerCase();
      const owner = (ext.targetOwner || '').toLowerCase();
      if (owner) {
        coveredOwnerRepoNums.add(`${owner}/${repo}#${ext.targetNumber}`);
      } else {
        coveredRepoNumsNoOwner.add(`${repo}#${ext.targetNumber}`);
      }
    }
    if (ext.prNumber != null) {
      const prRepo = (ext.prRepoName || ext.targetRepoName || currentRepoName || '').toLowerCase();
      const prOwner = (ext.prOwner || ext.targetOwner || '').toLowerCase();
      if (prOwner) {
        coveredOwnerRepoNums.add(`${prOwner}/${prRepo}#${ext.prNumber}`);
      } else {
        coveredRepoNumsNoOwner.add(`${prRepo}#${ext.prNumber}`);
      }
    }
  }

  return prerequisites.filter((prereq) => {
    if (prereq.status !== 'open') return true;
    if (prereq.linkedItemId && coveredItemIds.has(prereq.linkedItemId)) {
      return false;
    }
    if (prereq.canonicalKey && coveredCanonicalKeys.has(prereq.canonicalKey.toLowerCase())) {
      return false;
    }
    if (prereq.refNumber != null) {
      const repo = (prereq.refRepoName || currentRepoName || '').toLowerCase();
      const owner = (
        prereq.refOwner ||
        (repo === (currentRepoName || '').toLowerCase() ? currentRepoOwner || '' : '')
      ).toLowerCase();
      if (owner && coveredOwnerRepoNums.has(`${owner}/${repo}#${prereq.refNumber}`)) {
        return false;
      }
      if (!owner && coveredRepoNumsNoOwner.has(`${repo}#${prereq.refNumber}`)) {
        return false;
      }
    }
    return true;
  });
}

export function ExternalWaitingTrace({
  entries,
  currentRepoName,
  currentRepoOwner,
  highlightPersonId,
  shortRepoNames,
  onSelectItemById,
}: ExternalWaitingTraceProps) {
  if (entries.length === 0) return null;

  const groupMap = new Map<string, GroupedTarget>();
  for (const ext of entries) {
    const ownerPrefix = ext.targetOwner ? `${ext.targetOwner.toLowerCase()}/` : '';
    const key =
      ext.targetItemId ||
      ext.targetCanonicalKey ||
      `${ext.targetKind}:${ownerPrefix}${ext.targetRepoName.toLowerCase()}#${ext.targetNumber ?? ext.targetTitle}`;
    let group = groupMap.get(key);
    if (!group) {
      group = {
        key,
        targetItemId: ext.targetItemId,
        targetKind: ext.targetKind,
        targetOwner: ext.targetOwner ?? null,
        targetRepoName: ext.targetRepoName,
        targetNumber: ext.targetNumber,
        targetTitle: ext.targetTitle,
        targetUrl: ext.targetUrl,
        prNumber: ext.prNumber ?? null,
        prOwner: ext.prOwner ?? null,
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
      group.prOwner = ext.prOwner ?? null;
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
    <div className="space-y-1">
      <div className="text-[11px] font-medium text-[var(--text-muted)]">
        وابسته به اقدام در:
      </div>

      <div className="space-y-0.5">
        {visible.map((target) => {
          const targetRef = formatRepoRef(
            target.targetRepoName,
            currentRepoName,
            target.targetNumber,
            target.targetKind,
            shortRepoNames,
            target.targetOwner,
            currentRepoOwner,
          );
          const prRef =
            target.prNumber && target.targetKind !== 'pull_request'
              ? formatRepoRef(
                  target.prRepoName ?? target.targetRepoName,
                  currentRepoName,
                  target.prNumber,
                  'pull_request',
                  shortRepoNames,
                  target.prOwner ?? target.targetOwner,
                  currentRepoOwner,
                )
              : null;
          const kindMeta = PENDING_KIND_META[target.pendingKind];

          const targetContent = (
            <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
              {targetRef && (
                <bdi
                  dir="ltr"
                  title={
                    target.targetOwner
                      ? `${target.targetOwner}/${target.targetRepoName}`
                      : target.targetRepoName
                  }
                  className={`font-mono text-[11px] font-semibold shrink-0 tabular-nums ${
                    target.matchesHighlight
                      ? 'sem-text-violet'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {targetRef}
                </bdi>
              )}
              <span className="truncate text-[var(--text-primary)] font-medium">
                {target.targetTitle}
              </span>
            </span>
          );

          return (
            <div
              key={target.key}
              className={`flex items-center justify-between gap-3 py-1 px-2 -mx-2 rounded-[6px] text-xs flex-wrap sm:flex-nowrap transition-colors duration-150 ${
                target.matchesHighlight
                  ? 'bg-[var(--sem-violet-bg)]'
                  : 'hover:bg-[var(--surface-hover)]/70'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <CornerDownLeft
                  className={`w-3.5 h-3.5 shrink-0 ${
                    target.matchesHighlight
                      ? 'sem-text-violet'
                      : 'text-[var(--text-faint)]'
                  }`}
                />
                {target.targetItemId && onSelectItemById ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectItemById(target.targetItemId!);
                    }}
                    className="inline-flex items-center min-w-0 max-w-full hover:text-[var(--accent-primary)] transition-colors text-start cursor-pointer"
                  >
                    {targetContent}
                  </button>
                ) : isSafeExternalUrl(target.targetUrl) ? (
                  <a
                    href={target.targetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center min-w-0 max-w-full hover:text-[var(--accent-primary)] transition-colors"
                  >
                    {targetContent}
                  </a>
                ) : (
                  targetContent
                )}

                {prRef && (
                  <span className="hidden sm:inline-flex items-center gap-1 font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                    <span aria-hidden="true">·</span>
                    <GitPullRequest className="w-3 h-3 shrink-0" />
                    {isSafeExternalUrl(target.prUrl) ? (
                      <a
                        href={target.prUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="hover:text-[var(--accent-primary)]"
                      >
                        <bdi dir="ltr">{prRef}</bdi>
                      </a>
                    ) : (
                      <bdi dir="ltr">{prRef}</bdi>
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
                          ? 'font-semibold sem-text-violet'
                          : 'font-medium text-[var(--text-secondary)]'
                      }
                    >
                      {target.people.slice(0, 2).map((p) => p.displayName).join('، ')}
                      {target.people.length > 2 ? ` +${target.people.length - 2}` : ''}
                    </span>
                  </span>
                ) : (
                  <span className="text-[var(--text-muted)]">بدون مسئول</span>
                )}
                <span aria-hidden="true" className="text-[var(--text-faint)]">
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
          <div className="ps-5 text-[11px] text-[var(--text-muted)] tabular-nums">
            +{remaining} مورد وابسته دیگر
          </div>
        )}
      </div>
    </div>
  );
}
