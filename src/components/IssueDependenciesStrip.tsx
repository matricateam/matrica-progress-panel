import { useMemo, useState } from 'react';
import { ChevronDown, CornerUpLeft } from 'lucide-react';
import type { DownstreamImpactSummary, TrackedItem } from '../types';
import {
  buildUnifiedPrerequisites,
  formatDependentCountLabel,
  formatFinalPrerequisiteSummary,
} from '../utils/dependencyPresentation';
import { computeDownstreamImpactForItem } from '../utils/downstreamImpact';
import type { DensityMode } from '../utils/itemMeta';
import {
  DownstreamDependentsSection,
  ExpandedPrerequisitesPanel,
  PrerequisiteSummaryLine,
} from './PrerequisiteSections';

interface IssueDependenciesStripProps {
  item: TrackedItem;
  density?: DensityMode;
  itemsById?: ReadonlyMap<string, TrackedItem>;
  downstreamImpact?: DownstreamImpactSummary | null;
  highlightPersonId?: string | null;
  shortRepoNames?: Map<string, string>;
  onSelectItemById?: (itemId: string) => void;
  defaultExpanded?: boolean;
  defaultDownstreamExpanded?: boolean;
}

export function IssueDependenciesStrip({
  item,
  density = 'detailed',
  itemsById,
  downstreamImpact,
  highlightPersonId,
  shortRepoNames,
  onSelectItemById,
  defaultExpanded = false,
  defaultDownstreamExpanded = false,
}: IssueDependenciesStripProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const unified = useMemo(
    () => buildUnifiedPrerequisites(item, { itemsById, highlightPersonId }),
    [item, itemsById, highlightPersonId],
  );

  const resolvedImpact = useMemo(() => {
    if (downstreamImpact !== undefined && downstreamImpact !== null) {
      return downstreamImpact;
    }
    const dataset = itemsById ? Array.from(itemsById.values()) : [];
    return computeDownstreamImpactForItem(item, dataset);
  }, [downstreamImpact, item, itemsById]);

  const blockingItems = item.blockingItems ?? [];
  const blockingCount = resolvedImpact.totalUnresolvedDependents;
  const hasPrereqs = unified.counts.total > 0;
  const isCompact = density === 'compact';

  if (!hasPrereqs && blockingCount === 0) {
    return null;
  }

  // Case 1: Only downstream dependencies (no prerequisites) — keep accessible and quiet, no empty prerequisite placeholder
  if (!hasPrereqs && blockingCount > 0) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className={isCompact ? 'pt-0.5' : 'pt-1'}
      >
        <DownstreamDependentsSection
          dependents={blockingItems}
          impact={resolvedImpact}
          currentRepoName={item.repoName}
          currentRepoOwner={item.repoOwner}
          shortRepoNames={shortRepoNames}
          variant="inline"
          compact={isCompact}
          defaultExpanded={defaultDownstreamExpanded}
          onSelectItemById={onSelectItemById}
        />
      </div>
    );
  }

  // Case 2: Has prerequisites (with optional downstream dependencies shown separately underneath)
  const dependentSummaryLabel =
    blockingCount > 0 ? formatDependentCountLabel(blockingCount) : '';
  const confirmedImpactLabel =
    resolvedImpact.finalPrerequisiteCount > 0
      ? formatFinalPrerequisiteSummary(resolvedImpact.finalPrerequisiteCount)
      : '';

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={isCompact ? 'pt-0.5' : 'pt-1'}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-label={`${unified.summary.ariaSummary}${
            expanded ? ' — بستن جزئیات پیش‌نیازها' : ' — مشاهده جزئیات پیش‌نیازها'
          }`}
          className={`group/dep inline-flex items-center gap-x-2 gap-y-0.5 flex-wrap max-w-full rounded-[6px] text-start transition-colors duration-150 cursor-pointer mp-focus ${
            isCompact
              ? 'py-0.5 px-1.5 -ms-1.5 hover:bg-[var(--surface-elevated)]'
              : 'py-1 px-2 -ms-2 hover:bg-[var(--surface-elevated)]'
          }`}
        >
          <PrerequisiteSummaryLine
            summary={unified.summary}
            hasCircular={unified.hasCircular}
            compact={isCompact}
            showProgressBar={!isCompact}
          />

          {!expanded && !isCompact && dependentSummaryLabel && (
            <span className="inline-flex items-center gap-1.5 flex-wrap text-[12px] text-[var(--text-muted)] font-normal">
              <span aria-hidden="true" className="text-[var(--text-faint)]">
                ·
              </span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <CornerUpLeft className="w-3 h-3 shrink-0 opacity-70" aria-hidden="true" />
                <span className="tabular-nums">{dependentSummaryLabel}</span>
              </span>
              {confirmedImpactLabel && (
                <>
                  <span aria-hidden="true" className="text-[var(--text-faint)]">
                    ·
                  </span>
                  <span className="sem-text-emerald opacity-85 font-normal tabular-nums whitespace-nowrap">
                    {confirmedImpactLabel}
                  </span>
                </>
              )}
            </span>
          )}

          <ChevronDown
            className={`w-3.5 h-3.5 text-[var(--text-muted)] group-hover/dep:text-[var(--text-primary)] shrink-0 transition-transform duration-150 ${
              expanded ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>
      </div>

      {expanded && (
        <div className="mt-2 pt-2.5 border-t border-[var(--border-subtle)] space-y-3 transition-opacity duration-150">
          <ExpandedPrerequisitesPanel
            item={item}
            unified={unified}
            shortRepoNames={shortRepoNames}
            variant="inline"
            onSelectItemById={onSelectItemById}
          />

          {blockingCount > 0 && (
            <div className="pt-2 border-t border-[var(--border-subtle)]/80">
              <DownstreamDependentsSection
                dependents={blockingItems}
                impact={resolvedImpact}
                currentRepoName={item.repoName}
                currentRepoOwner={item.repoOwner}
                shortRepoNames={shortRepoNames}
                variant="inline"
                compact={isCompact}
                defaultExpanded={defaultDownstreamExpanded}
                onSelectItemById={onSelectItemById}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
