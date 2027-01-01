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
  onSelectItemById?: (itemId: string) => void;
  defaultExpanded?: boolean;
}

export function IssueDependenciesStrip({
  item,
  highlightPersonId,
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

  // Deduplicate external target keys so the count accurately reflects unique items depended on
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
    <div className="pt-1">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setExpanded((prev) => !prev);
        }}
        aria-expanded={expanded}
        className="inline-flex items-center gap-1.5 px-2 py-0.5 -mr-1 rounded-md text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
      >
        {dependsOnCount > 0 ? (
          <Link2 className="w-3 h-3 text-indigo-500 dark:text-indigo-400 shrink-0" />
        ) : (
          <GitBranch className="w-3 h-3 text-slate-400 shrink-0" />
        )}
        <span className="tabular-nums">{parts.join(' · ')}</span>
        <ChevronDown
          className={`w-3 h-3 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      {expanded && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-1.5 pr-3 border-r border-slate-200 dark:border-slate-800 space-y-2"
        >
          <ExternalWaitingTrace
            entries={externalEntries}
            currentRepoName={item.repoName}
            highlightPersonId={highlightPersonId}
            onSelectItemById={onSelectItemById}
          />

          {blockingCount > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
              <span>مسدودکننده:</span>
              {blockingItems.slice(0, 5).map((dep) => {
                const depRef = formatRepoRef(dep.repoName, item.repoName, dep.number, dep.kind);
                return onSelectItemById ? (
                  <button
                    key={dep.id}
                    type="button"
                    onClick={() => onSelectItemById(dep.id)}
                    dir="ltr"
                    className="font-mono text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 underline underline-offset-2 cursor-pointer"
                    title={dep.title}
                  >
                    {depRef || dep.title}
                  </button>
                ) : (
                  <span
                    key={dep.id}
                    dir="ltr"
                    className="font-mono text-slate-700 dark:text-slate-300"
                  >
                    {depRef || dep.title}
                  </span>
                );
              })}
              {blockingItems.length > 5 && (
                <span className="font-mono tabular-nums">+{blockingItems.length - 5}</span>
              )}
            </div>
          )}

          {remainingPrereqs.length > 0 && (
            <TaskPrerequisitesInline
              prerequisites={remainingPrereqs}
              currentRepoName={item.repoName}
              hideWhenEmpty
              onInspectLinkedItem={onSelectItemById}
            />
          )}
        </div>
      )}
    </div>
  );
}
