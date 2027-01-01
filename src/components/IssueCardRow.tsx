import type { ReactNode } from 'react';
import { AlertTriangle, ArrowUpLeft, Clock, GitPullRequest } from 'lucide-react';
import type { PendingKind, TrackedItem } from '../types';
import {
  PENDING_KIND_META,
  formatRelativePersianTime,
  isSafeExternalUrl,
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
  highlightPersonId?: string | null;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
}

export function PriorityChips({ item }: { item: TrackedItem }) {
  const { priority, isBug } = extractItemMeta(item);
  if (!priority && !isBug) return null;

  return (
    <>
      {priority && (
        <span
          dir="ltr"
          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold leading-none shrink-0 ${
            priority === 'P0'
              ? 'bg-rose-600 text-white dark:bg-rose-500'
              : priority === 'P1'
                ? 'bg-orange-100 text-orange-800 ring-1 ring-inset ring-orange-600/20 dark:bg-orange-500/20 dark:text-orange-300 dark:ring-orange-400/25'
                : 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-500/20 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700'
          }`}
        >
          {priority}
        </span>
      )}
      {isBug && (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none shrink-0 bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25">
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
  highlightPersonId,
  onSelectItem,
  onSelectItemById,
}: IssueCardRowProps) {
  const resolvedKind = effectiveKind ?? item.pendingKind;
  const meta = PENDING_KIND_META[resolvedKind];
  const resolvedSince = waitingSince || item.waitingSince;
  const sla = getSlaBadgeInfo(resolvedSince, item.pendingCategory, resolvedKind);
  const isCompact = density === 'compact';

  const handleArticleClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('a, button, input, select, textarea')) return;
    onSelectItem(item);
  };

  return (
    <li>
      <article
        onClick={handleArticleClick}
        className={`group px-4 sm:px-5 ${
          isCompact ? 'py-2.5' : 'py-3.5'
        } flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-4 hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors cursor-pointer`}
      >
        <div className="min-w-0 flex-1 space-y-1.5">
          {/* Tier 1: Status pill, priority/type chips, bold title button, issue #number */}
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold leading-4 whitespace-nowrap shrink-0 ${meta.badgeClass}`}
              title={meta.description}
            >
              {meta.shortLabel}
              {extraShortLabels.length > 0 ? ` + ${extraShortLabels.join('، ')}` : ''}
            </span>

            <PriorityChips item={item} />

            <button
              type="button"
              onClick={() => onSelectItem(item)}
              className="text-right text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors break-words focus-visible:outline-none focus-visible:underline cursor-pointer"
            >
              {item.title}
            </button>

            {item.number !== null && (
              <span
                dir="ltr"
                className="font-mono text-xs text-slate-400 dark:text-slate-500 tabular-nums shrink-0"
              >
                {item.kind === 'pull_request' ? `PR #${item.number}` : `#${item.number}`}
              </span>
            )}
          </div>

          {/* Tier 2: Concise metadata row */}
          {metadataRow && (
            <div
              className={`flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400 ${
                isCompact ? 'leading-4' : 'leading-5'
              }`}
            >
              {metadataRow}
            </div>
          )}

          {/* Tier 3: Collapsible dependencies strip (only when present, hidden in compact unless user expands) */}
          {!isCompact && (
            <IssueDependenciesStrip
              item={item}
              highlightPersonId={highlightPersonId}
              onSelectItemById={onSelectItemById}
            />
          )}
        </div>

        {/* End cluster: Optional actor/accessory, PR link chip, SLA wait-time badge, GitHub link */}
        <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pt-0.5">
          <div className="flex items-center gap-2 flex-wrap">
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
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] bg-slate-100/90 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-300 ring-1 ring-inset ring-slate-200/80 dark:ring-slate-700 transition-colors tabular-nums whitespace-nowrap"
                      title={pr.title}
                    >
                      <GitPullRequest className="w-3 h-3 shrink-0" />
                      <span dir="ltr">{pr.label}</span>
                    </a>
                  ) : (
                    <span
                      key={pr.key}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] bg-slate-100/90 dark:bg-slate-800 text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap"
                      title={pr.title}
                    >
                      <GitPullRequest className="w-3 h-3 shrink-0" />
                      <span dir="ltr">{pr.label}</span>
                    </span>
                  ),
                )}
                {prLinks.length > (isCompact ? 1 : 2) && (
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    +{prLinks.length - (isCompact ? 1 : 2)}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] tabular-nums whitespace-nowrap ${sla.badgeClass}`}
              title={`${sla.label} · ${formatRelativePersianTime(resolvedSince)}`}
            >
              {sla.tier === 'urgent' ? (
                <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : (
                <Clock className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
              )}
              <span dir="ltr">{sla.durationText}</span>
            </span>

            {isSafeExternalUrl(item.url) && (
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`باز کردن ${item.title} در گیتهاب`}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <ArrowUpLeft className="w-4 h-4" />
              </a>
            )}
          </div>
        </div>
      </article>
    </li>
  );
}
