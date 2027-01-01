import type { ReactNode } from 'react';
import { AlertTriangle, ArrowUpLeft, Clock, GitPullRequest } from 'lucide-react';
import type { DownstreamImpactSummary, PendingKind, TrackedItem } from '../types';
import {
  PENDING_KIND_META,
  formatRelativePersianTime,
  isSafeExternalUrl,
  resolveShortRepoName,
} from '../utils/formatters';
import {
  extractItemMeta,
  getSlaBadgeInfo,
  type DensityMode,
} from '../utils/itemMeta';
import { IssueDependenciesStrip } from './IssueDependenciesStrip';

export interface PrChipLink {
  key: string;
  label: string;
  url: string | null;
  title: string;
}

interface IssueCardRowProps {
  item: TrackedItem;
  effectiveKind?: PendingKind;
  extraShortLabels?: string[];
  waitingSince?: string;
  prLinks?: PrChipLink[];
  metadataRow?: ReactNode;
  endAccessory?: ReactNode;
  density: DensityMode;
  itemsById?: ReadonlyMap<string, TrackedItem>;
  downstreamImpact?: DownstreamImpactSummary | null;
  highlightPersonId?: string | null;
  shortRepoNames?: Map<string, string>;
  hideRepoInMeta?: boolean;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
}

export function PriorityChips({
  item,
  inline = false,
}: {
  item: TrackedItem;
  inline?: boolean;
}) {
  const { priority, isBug } = extractItemMeta(item);
  if (!priority && !isBug) return null;

  return (
    <>
      {priority && (
        <bdi
          dir="ltr"
          className={`inline-flex items-center font-mono leading-none shrink-0 tabular-nums ${
            priority === 'P0'
              ? 'px-1.5 py-[3px] rounded-[5px] text-[10.5px] font-bold sem-coral-solid'
              : priority === 'P1'
                ? inline
                  ? 'text-[11.5px] font-semibold sem-text-amber'
                  : 'px-1.5 py-[2px] rounded-[5px] text-[10.5px] font-semibold sem-amber'
                : inline
                  ? 'text-[11.5px] font-medium text-[var(--text-muted)]'
                  : 'px-1.5 py-[2px] rounded-[5px] text-[10.5px] font-medium sem-neutral'
          }`}
        >
          {priority}
        </bdi>
      )}
      {isBug && (
        <span
          className={
            inline
              ? 'text-[11.5px] font-medium sem-text-coral shrink-0'
              : 'inline-flex items-center px-1.5 py-[2px] rounded-[5px] text-[10.5px] font-medium leading-none shrink-0 sem-coral'
          }
        >
          باگ
        </span>
      )}
    </>
  );
}

export function IssueCardRow({
  item,
  effectiveKind,
  extraShortLabels = [],
  waitingSince,
  prLinks = [],
  metadataRow,
  endAccessory,
  density,
  itemsById,
  downstreamImpact,
  highlightPersonId,
  shortRepoNames,
  hideRepoInMeta = false,
  onSelectItem,
  onSelectItemById,
}: IssueCardRowProps) {
  const resolvedKind = effectiveKind ?? item.pendingKind;
  const meta = PENDING_KIND_META[resolvedKind];
  const resolvedSince = waitingSince || item.waitingSince;
  const sla = getSlaBadgeInfo(resolvedSince, item.pendingCategory, resolvedKind);
  const { priority, isBug } = extractItemMeta(item);
  const isCompact = density === 'compact';
  const isCritical = priority === 'P0' || resolvedKind === 'blocked';
  const displayRepo = resolveShortRepoName(item.repoName, shortRepoNames);

  const handleArticleClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('a, button, input, select, textarea')) return;
    onSelectItem(item);
  };

  const refText =
    item.number !== null
      ? item.kind === 'pull_request'
        ? `PR #${item.number}`
        : `#${item.number}`
      : null;

  return (
    <li>
      <article
        onClick={handleArticleClick}
        className={`group px-4 sm:px-5 ${
          isCompact ? 'py-2' : 'py-3'
        } flex flex-col gap-1 transition-colors duration-150 cursor-pointer hover:bg-[var(--surface-hover)]/65 ${
          isCritical ? 'bg-[var(--sem-coral-bg)]/35' : ''
        }`}
      >
        {/* Top Band: Title & Essential Metadata + End Actions & Timing */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
          {/* Main Reading Column */}
          <div className="min-w-0 flex-1 space-y-1">
            {/* Primary Row: Urgent marker (only P0) + Issue Title + Required Action */}
            <div className="flex items-start sm:items-baseline justify-between sm:justify-start gap-2 flex-wrap">
              <div className="flex items-baseline gap-2 flex-wrap min-w-0">
                {priority === 'P0' && (
                  <bdi
                    dir="ltr"
                    className="inline-flex items-center px-1.5 py-[2.5px] rounded-[5px] text-[10px] font-mono font-bold leading-none shrink-0 sem-coral-solid translate-y-[-1px]"
                  >
                    P0
                  </bdi>
                )}

                <button
                  type="button"
                  onClick={() => onSelectItem(item)}
                  className={`text-start ${
                    isCompact ? 'text-[13.5px]' : 'text-[14.5px]'
                  } font-[550] leading-[1.55] text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] transition-colors duration-150 break-words focus-visible:outline-none focus-visible:underline cursor-pointer`}
                >
                  {item.title}
                </button>

                <span
                  className={`inline-flex items-center px-1.5 py-[1.5px] rounded-[5px] text-[11px] font-medium leading-4 whitespace-nowrap shrink-0 ${meta.badgeClass}`}
                  title={meta.description}
                >
                  {meta.shortLabel}
                  {extraShortLabels.length > 0 ? ` + ${extraShortLabels.join('، ')}` : ''}
                </span>
              </div>
            </div>

            {/* Secondary Row: Quiet unboxed metadata separated by typographic dots */}
            <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[12px] text-[var(--text-muted)] leading-5">
              {(!hideRepoInMeta || refText) && (
                <bdi
                  dir="ltr"
                  title={item.repoName}
                  className="font-mono text-[11.5px] text-[var(--text-secondary)] tabular-nums shrink-0"
                >
                  {!hideRepoInMeta ? displayRepo : ''}
                  {!hideRepoInMeta && refText ? ' ' : ''}
                  {refText}
                </bdi>
              )}

              {priority && priority !== 'P0' && (
                <>
                  <span aria-hidden="true" className="text-[var(--text-faint)]">
                    ·
                  </span>
                  <bdi
                    dir="ltr"
                    className={`font-mono text-[11px] font-semibold ${
                      priority === 'P1' ? 'sem-text-amber' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {priority}
                  </bdi>
                </>
              )}

              {isBug && (
                <>
                  <span aria-hidden="true" className="text-[var(--text-faint)]">
                    ·
                  </span>
                  <span className="text-[11.5px] font-medium sem-text-coral">باگ</span>
                </>
              )}

              {metadataRow && (
                <>
                  {(!hideRepoInMeta || refText || (priority && priority !== 'P0') || isBug) && (
                    <span aria-hidden="true" className="text-[var(--text-faint)]">
                      ·
                    </span>
                  )}
                  {metadataRow}
                </>
              )}
            </div>
          </div>

          {/* Aligned End Action & Timing Cluster */}
          <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            {endAccessory}

            {prLinks.length > 0 && item.kind !== 'pull_request' && (
              <div className="flex items-center gap-1.5">
                {prLinks.slice(0, isCompact ? 1 : 2).map((pr) =>
                  isSafeExternalUrl(pr.url) ? (
                    <a
                      key={pr.key}
                      href={pr.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[6px] font-mono text-[11.5px] text-[var(--text-secondary)] bg-[var(--surface-elevated)] hover:text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] border border-[var(--border-subtle)] transition-colors duration-150 tabular-nums whitespace-nowrap"
                      title={pr.title}
                    >
                      <GitPullRequest className="w-3 h-3 shrink-0 opacity-75" />
                      <bdi dir="ltr">{pr.label}</bdi>
                    </a>
                  ) : (
                    <span
                      key={pr.key}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[6px] font-mono text-[11.5px] text-[var(--text-muted)] bg-[var(--surface-elevated)] border border-[var(--border-subtle)] tabular-nums whitespace-nowrap"
                      title={pr.title}
                    >
                      <GitPullRequest className="w-3 h-3 shrink-0 opacity-70" />
                      <bdi dir="ltr">{pr.label}</bdi>
                    </span>
                  ),
                )}
                {prLinks.length > (isCompact ? 1 : 2) && (
                  <bdi dir="ltr" className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                    +{prLinks.length - (isCompact ? 1 : 2)}
                  </bdi>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={`inline-flex items-center justify-end gap-1 font-mono text-[11.5px] tabular-nums whitespace-nowrap ${
                sla.tier === 'urgent'
                  ? `px-1.5 py-[2px] rounded-[5px] ${sla.badgeClass}`
                  : `min-w-[44px] ${sla.badgeClass}`
              }`}
              title={`${sla.label} · ${formatRelativePersianTime(resolvedSince)}`}
            >
              {sla.tier === 'urgent' ? (
                <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : (
                <Clock className="w-3 h-3 shrink-0 opacity-65" aria-hidden="true" />
              )}
              <bdi dir="ltr">{sla.durationText}</bdi>
            </span>

            {isSafeExternalUrl(item.url) && (
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`باز کردن ${item.title} در گیتهاب`}
                title="باز کردن در گیتهاب"
                className="p-1.5 rounded-[6px] text-[var(--text-faint)] group-hover:text-[var(--text-secondary)] hover:!text-[var(--accent-primary)] hover:bg-[var(--surface-elevated)] transition-colors duration-150"
              >
                <ArrowUpLeft className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
          </div>
        </div>

        {/* Supporting Row: Prerequisite summary & progressive disclosure (also accessible in compact mode) */}
        <IssueDependenciesStrip
          item={item}
          density={density}
          itemsById={itemsById}
          downstreamImpact={downstreamImpact}
          highlightPersonId={highlightPersonId}
          shortRepoNames={shortRepoNames}
          onSelectItemById={onSelectItemById}
        />
      </article>
    </li>
  );
}
