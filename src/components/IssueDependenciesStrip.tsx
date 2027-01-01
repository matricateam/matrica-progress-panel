import { useState } from 'react';
import { ChevronDown, GitBranch, Link2 } from 'lucide-react';
import type { TrackedItem } from '../types';
import { formatRepoRef } from '../utils/formatters';
import {
  ExternalWaitingTrace,
  filterPrerequisitesNotInExternal,
} from './ExternalWaitingTrace';
import { TaskPrerequisitesInline } from './TaskPrerequisitesInline';

interface IssueDependenciesStripProps {
  item: TrackedItem;
  highlightPersonId?: string | null;
  shortRepoNames?: Map<string, string>;
  onSelectItemById?: (itemId: string) => void;
  defaultExpanded?: boolean;
}

export function IssueDependenciesStrip({
  item,
  highlightPersonId,
  shortRepoNames,
  onSelectItemById,
  defaultExpanded = false,
}: IssueDependenciesStripProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const externalEntries = item.externalWaitingOn ?? [];
  const blockingItems = item.blockingItems ?? [];
  const remainingPrereqs = filterPrerequisitesNotInExternal(
    item.prerequisites,
    externalEntries,
    item.repoName,
  );

  const uniqueExternalTargets = new Set(
    externalEntries.map(
      (ext) =>
        ext.targetItemId ||
        `${ext.targetKind}:${ext.targetRepoName.toLowerCase()}#${ext.targetNumber ?? ext.targetTitle}`,
    ),
  );
  const openRemainingPrereqsCount = remainingPrereqs.filter((p) => p.status !== 'done').length;
  const dependsOnCount = uniqueExternalTargets.size + openRemainingPrereqsCount;
  const donePrereqsCount = remainingPrereqs.filter((p) => p.status === 'done').length;
  const blockingCount = blockingItems.length;

  const hasAny =
    externalEntries.length > 0 || remainingPrereqs.length > 0 || blockingCount > 0;
  if (!hasAny) return null;

  const parts: string[] = [];
  if (dependsOnCount > 0) {
    parts.push(`وابسته به ${dependsOnCount} مورد`);
  } else if (donePrereqsCount > 0) {
    parts.push(`${donePrereqsCount} پیش‌نیاز انجام‌شده`);
  }
  if (blockingCount > 0) {
    parts.push(`مسدودکننده ${blockingCount} مورد`);
  }

  return (
    <div className="pt-0.5">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setExpanded((prev) => !prev);
        }}
        aria-expanded={expanded}
        className="inline-flex items-center gap-1.5 px-1.5 py-0.5 -ms-1.5 rounded-[6px] text-[11.5px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] transition-colors duration-150 cursor-pointer"
      >
        {dependsOnCount > 0 ? (
          <Link2 className="w-3 h-3 sem-text-violet shrink-0" />
        ) : (
          <GitBranch className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
        )}
        <span className="tabular-nums">{parts.join(' · ')}</span>
        <ChevronDown
          className={`w-3 h-3 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      {expanded && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-1.5 ps-3 border-s border-[var(--border-default)] space-y-2"
        >
          <ExternalWaitingTrace
            entries={externalEntries}
            currentRepoName={item.repoName}
            highlightPersonId={highlightPersonId}
            shortRepoNames={shortRepoNames}
            onSelectItemById={onSelectItemById}
          />

          {blockingCount > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap text-[11.5px] text-[var(--text-muted)]">
              <span>مسدودکننده:</span>
              {blockingItems.slice(0, 5).map((dep) => {
                const depRef = formatRepoRef(
                  dep.repoName,
                  item.repoName,
                  dep.number,
                  dep.kind,
                  shortRepoNames,
                );
                return onSelectItemById ? (
                  <button
                    key={dep.id}
                    type="button"
                    onClick={() => onSelectItemById(dep.id)}
                    className="font-mono text-[var(--text-secondary)] hover:text-[var(--accent-primary)] underline underline-offset-2 cursor-pointer"
                    title={`${dep.repoName} — ${dep.title}`}
                  >
                    <bdi dir="ltr">{depRef || dep.title}</bdi>
                  </button>
                ) : (
                  <bdi
                    key={dep.id}
                    dir="ltr"
                    className="font-mono text-[var(--text-secondary)]"
                  >
                    {depRef || dep.title}
                  </bdi>
                );
              })}
              {blockingItems.length > 5 && (
                <bdi dir="ltr" className="font-mono tabular-nums">
                  +{blockingItems.length - 5}
                </bdi>
              )}
            </div>
          )}

          {remainingPrereqs.length > 0 && (
            <TaskPrerequisitesInline
              prerequisites={remainingPrereqs}
              currentRepoName={item.repoName}
              shortRepoNames={shortRepoNames}
              hideWhenEmpty
              onInspectLinkedItem={onSelectItemById}
            />
          )}
        </div>
      )}
    </div>
  );
}
