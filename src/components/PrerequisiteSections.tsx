import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock,
  CornerUpLeft,
  GitPullRequest,
  HelpCircle,
  RefreshCw,
} from 'lucide-react';
import type {
  DependentItemRef,
  DownstreamDependentImpact,
  DownstreamImpactSummary,
  ExternalWaitingEntry,
  TrackedItem,
} from '../types';
import {
  buildPrerequisiteSummaryModel,
  formatDependentCountLabel,
  formatFinalPrerequisiteSummary,
  formatRemainingPrerequisitesLabel,
  toPersianDigits,
  type PrerequisiteSummaryModel,
  type UnifiedPrerequisiteItem,
  type UnifiedPrerequisitesResult,
} from '../utils/dependencyPresentation';
import {
  PENDING_KIND_META,
  formatPrerequisiteRef,
  formatPrerequisiteSource,
  formatRelativePersianTime,
  formatRepoRef,
  isSafeExternalUrl,
} from '../utils/formatters';
import { PersonAvatar } from './PersonAvatar';

const INLINE_GROUP_INITIAL_LIMIT = 5;
const DRAWER_GROUP_INITIAL_LIMIT = 6;
const DEPENDENTS_INITIAL_LIMIT = 5;

function statusToneTextClass(tone: UnifiedPrerequisiteItem['actionableStatusTone']): string {
  switch (tone) {
    case 'amber':
      return 'sem-text-amber';
    case 'coral':
      return 'sem-text-coral';
    case 'violet':
      return 'sem-text-violet';
    case 'emerald':
      return 'sem-text-emerald';
    default:
      return 'text-[var(--sem-neutral-fg)]';
  }
}

/**
 * Thin, restrained 3-segment proportional progress indicator showing completed,
 * unresolved, and unknown proportions. Never renders dozens of individual slices.
 */
export function PrerequisiteSegmentedBar({
  summary,
  widthClass = 'w-16 sm:w-20',
}: {
  summary: PrerequisiteSummaryModel;
  widthClass?: string;
}) {
  const { counts, progress } = summary;
  if (counts.total <= 1) return null;

  const ariaLabel = `پیشرفت پیش‌نیازها: ${toPersianDigits(counts.completed)} تکمیل‌شده، ${toPersianDigits(counts.unresolved)} باز، ${toPersianDigits(counts.unknown)} نامشخص از ${toPersianDigits(counts.total)}`;

  return (
    <span
      role="img"
      aria-label={ariaLabel}
      title={ariaLabel}
      className={`inline-flex items-center ${widthClass} h-[4px] rounded-full overflow-hidden bg-[var(--surface-inset)] shrink-0 gap-[1px]`}
    >
      {counts.completed > 0 && (
        <span
          style={{ width: `${progress.completedPct}%` }}
          className="h-full bg-[var(--sem-emerald-fg)] opacity-80 transition-[width] duration-150"
        />
      )}
      {counts.unresolved > 0 && (
        <span
          style={{ width: `${progress.unresolvedPct}%` }}
          className="h-full bg-[var(--sem-amber-fg)] opacity-90 transition-[width] duration-150"
        />
      )}
      {counts.unknown > 0 && (
        <span
          style={{ width: `${progress.unknownPct}%` }}
          className="h-full bg-[var(--sem-neutral-fg)] opacity-50 transition-[width] duration-150"
        />
      )}
    </span>
  );
}

/**
 * Semantic prerequisite summary line used in collapsed rows, compact mode, table cells,
 * and drawer headers. Always renders canonical Phase 1 counts.
 */
export function PrerequisiteSummaryLine({
  summary,
  hasCircular = false,
  compact = false,
  showProgressBar = true,
  className = '',
}: {
  summary: PrerequisiteSummaryModel;
  hasCircular?: boolean;
  compact?: boolean;
  showProgressBar?: boolean;
  className?: string;
}) {
  const segments = compact ? summary.compactSegments : summary.collapsedSegments;
  if (segments.length === 0 && !hasCircular) return null;

  return (
    <span
      className={`inline-flex items-center gap-x-2 gap-y-0.5 flex-wrap leading-5 ${
        compact ? 'text-[12px]' : 'text-[13px]'
      } ${className}`}
    >
      {segments.map((seg, idx) => (
        <span key={seg.kind} className="inline-flex items-center gap-1.5">
          {idx > 0 && (
            <span aria-hidden="true" className="text-[var(--text-faint)] select-none">
              ·
            </span>
          )}
          {seg.kind === 'open' && (
            <span className="inline-flex items-center gap-1 sem-text-amber font-semibold tabular-nums">
              <CircleAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{seg.text}</span>
            </span>
          )}
          {seg.kind === 'unknown' && (
            <span className="inline-flex items-center gap-1 text-[var(--sem-neutral-fg)] font-medium tabular-nums">
              <HelpCircle className="w-3.5 h-3.5 shrink-0 opacity-85" aria-hidden="true" />
              <span>{seg.text}</span>
            </span>
          )}
          {seg.kind === 'done' && (
            <span className="sem-text-emerald font-normal opacity-90 tabular-nums">
              {seg.text}
            </span>
          )}
          {seg.kind === 'all_done' && (
            <span className="inline-flex items-center gap-1 sem-text-emerald font-medium tabular-nums">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 opacity-85" aria-hidden="true" />
              <span>{seg.text}</span>
              {!compact && summary.counts.completed > 1 && (
                <span className="text-[12px] opacity-80">
                  ({toPersianDigits(summary.counts.completed)})
                </span>
              )}
            </span>
          )}
        </span>
      ))}

      {hasCircular && (
        <span className="inline-flex items-center gap-1 text-[12px] font-semibold sem-text-coral whitespace-nowrap">
          {segments.length > 0 && (
            <span aria-hidden="true" className="text-[var(--text-faint)] font-normal select-none">
              ·
            </span>
          )}
          <RefreshCw className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>وابستگی حلقوی</span>
        </span>
      )}

      {showProgressBar && !compact && summary.counts.total > 1 && (
        <PrerequisiteSegmentedBar summary={summary} />
      )}
    </span>
  );
}

function PrerequisiteItemRow({
  entry,
  currentRepoName,
  currentRepoOwner,
  shortRepoNames,
  showSourceMeta = false,
  stacked = false,
  onSelectItemById,
}: {
  entry: UnifiedPrerequisiteItem;
  currentRepoName: string;
  currentRepoOwner?: string | null;
  shortRepoNames?: Map<string, string>;
  showSourceMeta?: boolean;
  stacked?: boolean;
  onSelectItemById?: (itemId: string) => void;
}) {
  const isDone = entry.status === 'done';
  const isOpen = entry.status === 'open';
  const isUnknown = entry.status === 'unknown';

  const refLabel =
    entry.refNumber != null
      ? formatPrerequisiteRef(
          entry.refRepoName,
          currentRepoName,
          entry.refNumber,
          entry.refType === 'pull_request' ? 'pull_request' : 'issue',
          shortRepoNames,
          entry.refOwner,
          currentRepoOwner,
        )
      : null;

  const fullRepoTooltip =
    entry.refRepoName != null
      ? `${entry.refOwner ? `${entry.refOwner}/` : ''}${entry.refRepoName}${
          entry.refNumber != null ? `#${entry.refNumber}` : ''
        }`
      : undefined;

  const canInspectInternal = Boolean(entry.linkedItemId && onSelectItemById);
  const hasSafeUrl = isSafeExternalUrl(entry.refUrl);

  const statusIcon = isDone ? (
    <CheckCircle2 className="w-3.5 h-3.5 sem-text-emerald opacity-85" />
  ) : isOpen ? (
    entry.refType === 'pull_request' ? (
      <GitPullRequest className="w-3.5 h-3.5 sem-text-amber" />
    ) : (
      <CircleAlert className="w-3.5 h-3.5 sem-text-amber" />
    )
  ) : (
    <HelpCircle className="w-3.5 h-3.5 text-[var(--sem-neutral-fg)] opacity-80" />
  );

  const actorDisplayNames = entry.nextActionPeople
    .slice(0, 2)
    .map((p) => p.displayName)
    .join('، ');
  const actorOverflowCount =
    entry.nextActionPeople.length > 2 ? entry.nextActionPeople.length - 2 : 0;

  const actorTooltip =
    entry.nextActionPeople.length > 0
      ? `${entry.nextActionRoleLabel ? `${entry.nextActionRoleLabel}: ` : ''}${entry.nextActionPeople
          .map((p) => p.displayName)
          .join('، ')} — ${entry.actionableStatusLabel}`
      : undefined;

  const renderSupportingMetadata = () => {
    const hasMeta =
      entry.supportingPrs.length > 0 ||
      entry.distinctIssueAssignees.length > 0 ||
      (entry.fromCodeReview && isOpen && !showSourceMeta) ||
      showSourceMeta;
    if (!hasMeta) return null;

    return (
      <div className="flex items-center gap-x-2 gap-y-1 flex-wrap text-[11.5px] text-[var(--text-muted)] leading-5">
        {entry.supportingPrs.map((pr) => {
          const prLabel = formatRepoRef(
            pr.repoName,
            entry.refRepoName || currentRepoName,
            pr.number,
            'pull_request',
            shortRepoNames,
            pr.owner,
            entry.refOwner || currentRepoOwner,
          );
          const prTitleText = pr.title ? `PR پیاده‌سازی: ${pr.title}` : 'PR پیاده‌سازی';
          return (
            <span
              key={pr.key}
              className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
              title={prTitleText}
            >
              <GitPullRequest className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
              <span className="text-[var(--text-muted)]">PR:</span>
              {isSafeExternalUrl(pr.url) ? (
                <a
                  href={pr.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono hover:text-[var(--accent-primary)] underline decoration-[var(--border-strong)] underline-offset-2 transition-colors duration-150"
                >
                  <bdi dir="ltr">{prLabel}</bdi>
                </a>
              ) : (
                <bdi dir="ltr" className="font-mono">
                  {prLabel}
                </bdi>
              )}
            </span>
          );
        })}

        {entry.distinctIssueAssignees.length > 0 && (
          <>
            {entry.supportingPrs.length > 0 && (
              <span aria-hidden="true" className="text-[var(--text-faint)]">
                ·
              </span>
            )}
            <span>
              مسئول ایشو:{' '}
              <span className="text-[var(--text-secondary)]">
                {entry.distinctIssueAssignees.map((p) => p.displayName).join('، ')}
              </span>
            </span>
          </>
        )}

        {entry.fromCodeReview && isOpen && !showSourceMeta && (
          <>
            {(entry.supportingPrs.length > 0 || entry.distinctIssueAssignees.length > 0) && (
              <span aria-hidden="true" className="text-[var(--text-faint)]">
                ·
              </span>
            )}
            <span className="sem-text-violet font-medium">ثبت‌شده در کد ریویو</span>
          </>
        )}

        {showSourceMeta && (
          <>
            {(entry.supportingPrs.length > 0 || entry.distinctIssueAssignees.length > 0) && (
              <span aria-hidden="true" className="text-[var(--text-faint)]">
                ·
              </span>
            )}
            <span className={entry.fromCodeReview ? 'sem-text-violet font-medium' : ''}>
              {formatPrerequisiteSource(
                entry.prerequisite.source,
                entry.prerequisite.sourcePrNumber,
              )}
            </span>
            {entry.prerequisite.notedBy && (
              <>
                <span aria-hidden="true" className="text-[var(--text-faint)]">
                  ·
                </span>
                <span>توسط {entry.prerequisite.notedBy.displayName}</span>
              </>
            )}
            {entry.prerequisite.notedAt && (
              <>
                <span aria-hidden="true" className="text-[var(--text-faint)]">
                  ·
                </span>
                <span>{formatRelativePersianTime(entry.prerequisite.notedAt)}</span>
              </>
            )}
          </>
        )}
      </div>
    );
  };

  const renderTitleNode = (titleClass: string) =>
    canInspectInternal ? (
      <button
        type="button"
        onClick={() => onSelectItemById!(entry.linkedItemId!)}
        className={`text-start break-words transition-colors duration-150 cursor-pointer mp-focus rounded-[4px] ${titleClass} ${
          isDone
            ? 'text-[var(--text-muted)] line-through hover:text-[var(--accent-primary)]'
            : 'font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)]'
        }`}
      >
        {entry.title}
      </button>
    ) : hasSafeUrl ? (
      <a
        href={entry.refUrl!}
        target="_blank"
        rel="noopener noreferrer"
        className={`text-start break-words transition-colors duration-150 mp-focus rounded-[4px] ${titleClass} ${
          isDone
            ? 'text-[var(--text-muted)] line-through hover:text-[var(--accent-primary)]'
            : 'font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)]'
        }`}
      >
        {entry.title}
      </a>
    ) : (
      <span
        className={`break-words ${titleClass} ${
          isDone ? 'text-[var(--text-muted)] line-through' : 'font-medium text-[var(--text-primary)]'
        }`}
      >
        {entry.title}
      </span>
    );

  // Dedicated full-width stacked layout for the Issue Detail Drawer so titles always receive
  // the entire drawer width rather than getting compressed by viewport-based horizontal columns.
  if (stacked) {
    return (
      <li
        data-prereq-layout="drawer-stacked"
        className={`py-3 px-2 -mx-2 rounded-[7px] transition-colors duration-150 ${
          entry.matchesHighlight
            ? 'bg-[var(--sem-violet-bg)]'
            : 'hover:bg-[var(--surface-hover)]/55'
        }`}
      >
        <div className="flex flex-col gap-1.5 min-w-0">
          {/* 1. Repository and issue/PR identifier */}
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="shrink-0" aria-hidden="true">
              {statusIcon}
            </span>
            {refLabel && (
              <bdi
                dir="ltr"
                title={fullRepoTooltip}
                className="font-mono text-[12px] font-medium text-[var(--text-secondary)] tabular-nums"
              >
                {refLabel}
              </bdi>
            )}
            {entry.isCircular && (
              <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold sem-text-coral whitespace-nowrap">
                <RefreshCw className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>وابستگی حلقوی</span>
              </span>
            )}
          </div>

          {/* 2. Full readable prerequisite title (100% available drawer width) */}
          <div className="w-full min-w-0">
            {renderTitleNode('block w-full text-[13.5px] leading-[1.6]')}
          </div>

          {/* 3. Responsible person and supporting context */}
          {isOpen && entry.nextActionPeople.length > 0 && (
            <div className="flex items-center gap-x-2 gap-y-1 flex-wrap text-[12px] pt-0.5">
              <span className="inline-flex items-center gap-1.5" title={actorTooltip}>
                <PersonAvatar person={entry.nextActionPeople[0]} size="xs" />
                {entry.nextActionRoleLabel && (
                  <span className="text-[var(--text-muted)] text-[11.5px]">
                    {entry.nextActionRoleLabel}:
                  </span>
                )}
                <span
                  className={
                    entry.matchesHighlight
                      ? 'font-semibold sem-text-violet'
                      : 'font-medium text-[var(--text-primary)]'
                  }
                >
                  {actorDisplayNames}
                  {actorOverflowCount > 0 ? ` +${toPersianDigits(actorOverflowCount)}` : ''}
                </span>
              </span>
            </div>
          )}

          {renderSupportingMetadata()}

          {/* 4. Actionable status and available links */}
          <div className="flex items-center justify-between gap-2 flex-wrap pt-1 text-[12px]">
            <span
              className={`font-medium whitespace-nowrap ${
                isUnknown
                  ? 'text-[var(--sem-neutral-fg)]'
                  : statusToneTextClass(entry.actionableStatusTone)
              }`}
            >
              {entry.actionableStatusLabel}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {canInspectInternal && (
                <button
                  type="button"
                  onClick={() => onSelectItemById!(entry.linkedItemId!)}
                  className="px-2 py-1 text-[11.5px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] rounded-[6px] transition-colors duration-150 whitespace-nowrap cursor-pointer mp-focus"
                >
                  جزئیات تسک
                </button>
              )}
              {hasSafeUrl && (
                <a
                  href={entry.refUrl!}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`باز کردن ${entry.title} در گیتهاب`}
                  title="باز کردن در گیتهاب"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-elevated)] transition-colors duration-150 whitespace-nowrap mp-focus"
                >
                  <span>گیتهاب</span>
                  <ArrowUpLeft className="w-3.5 h-3.5 shrink-0" />
                </a>
              )}
            </div>
          </div>
        </div>
      </li>
    );
  }

  // Container-aware inline layout: stacks cleanly in narrow containers and aligns horizontally
  // only when the actual container width is >= 680px.
  return (
    <li
      data-prereq-layout="inline-responsive"
      className={`py-2.5 px-2 -mx-2 rounded-[7px] transition-colors duration-150 ${
        entry.matchesHighlight
          ? 'bg-[var(--sem-violet-bg)]'
          : 'hover:bg-[var(--surface-hover)]/55'
      }`}
    >
      <div className="flex flex-col @[680px]:flex-row @[680px]:items-start @[680px]:justify-between gap-2 @[680px]:gap-3">
        {/* Reading side: Status icon + Repo/Number + Naturally wrapping title + Supporting PRs & Assignees */}
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <span className="mt-[3px] shrink-0" aria-hidden="true">
            {statusIcon}
          </span>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-baseline gap-x-2 gap-y-0.5 flex-wrap leading-5">
              {refLabel && (
                <bdi
                  dir="ltr"
                  title={fullRepoTooltip}
                  className="font-mono text-[11.5px] font-medium text-[var(--text-secondary)] tabular-nums shrink-0"
                >
                  {refLabel}
                </bdi>
              )}

              {renderTitleNode('text-[13px] leading-[1.55]')}

              {entry.isCircular && (
                <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold sem-text-coral whitespace-nowrap shrink-0">
                  <RefreshCw className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>وابستگی حلقوی</span>
                </span>
              )}
            </div>

            {renderSupportingMetadata()}
          </div>
        </div>

        {/* Actionable status + Person responsible for next action + Internal/GitHub actions */}
        <div className="flex items-center justify-between @[680px]:justify-end gap-x-2.5 gap-y-1.5 flex-wrap ps-5 @[680px]:ps-0 shrink-0 text-[12px]">
          <div className="flex items-center gap-2 flex-wrap">
            {isOpen && entry.nextActionPeople.length > 0 && (
              <span className="inline-flex items-center gap-1.5" title={actorTooltip}>
                <PersonAvatar person={entry.nextActionPeople[0]} size="xs" />
                {entry.nextActionRoleLabel && (
                  <span className="text-[var(--text-muted)] text-[11.5px]">
                    {entry.nextActionRoleLabel}:
                  </span>
                )}
                <span
                  className={
                    entry.matchesHighlight
                      ? 'font-semibold sem-text-violet'
                      : 'font-medium text-[var(--text-primary)]'
                  }
                >
                  {actorDisplayNames}
                  {actorOverflowCount > 0 ? ` +${toPersianDigits(actorOverflowCount)}` : ''}
                </span>
              </span>
            )}

            {isOpen && entry.nextActionPeople.length > 0 && (
              <span aria-hidden="true" className="text-[var(--text-faint)]">
                ·
              </span>
            )}

            <span
              className={`font-medium whitespace-nowrap ${
                isUnknown
                  ? 'text-[var(--sem-neutral-fg)]'
                  : statusToneTextClass(entry.actionableStatusTone)
              }`}
            >
              {entry.actionableStatusLabel}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {canInspectInternal && (
              <button
                type="button"
                onClick={() => onSelectItemById!(entry.linkedItemId!)}
                className="px-2 py-1 text-[11.5px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] rounded-[6px] transition-colors duration-150 whitespace-nowrap cursor-pointer mp-focus"
              >
                جزئیات تسک
              </button>
            )}
            {hasSafeUrl && (
              <a
                href={entry.refUrl!}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`باز کردن ${entry.title} در گیتهاب`}
                title="باز کردن در گیتهاب"
                className="p-1.5 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-elevated)] transition-colors duration-150 mp-focus"
              >
                <ArrowUpLeft className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

function PrerequisiteStatusGroup({
  title,
  entries,
  tone,
  defaultExpanded,
  initialLimit,
  currentRepoName,
  currentRepoOwner,
  shortRepoNames,
  showSourceMeta,
  stacked,
  onSelectItemById,
}: {
  title: string;
  entries: UnifiedPrerequisiteItem[];
  tone: 'open' | 'unknown' | 'done';
  defaultExpanded: boolean;
  initialLimit: number;
  currentRepoName: string;
  currentRepoOwner?: string | null;
  shortRepoNames?: Map<string, string>;
  showSourceMeta?: boolean;
  stacked?: boolean;
  onSelectItemById?: (itemId: string) => void;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [showAll, setShowAll] = useState(false);

  if (entries.length === 0) return null;

  const visibleEntries = showAll ? entries : entries.slice(0, initialLimit);
  const hiddenCount = entries.length - visibleEntries.length;

  const headerColorClass =
    tone === 'open'
      ? 'sem-text-amber'
      : tone === 'unknown'
        ? 'text-[var(--sem-neutral-fg)]'
        : 'sem-text-emerald';

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-2 py-1.5 px-1.5 -mx-1.5 rounded-[6px] text-start hover:bg-[var(--surface-hover)]/60 transition-colors duration-150 cursor-pointer mp-focus"
      >
        <span className={`inline-flex items-center gap-1.5 text-[12.5px] font-semibold ${headerColorClass}`}>
          {tone === 'open' && <CircleAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
          {tone === 'unknown' && <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
          {tone === 'done' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 opacity-85" aria-hidden="true" />}
          <span>{title}</span>
          <span className="font-normal text-[12px] opacity-85 tabular-nums">
            ({toPersianDigits(entries.length)})
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-150 shrink-0 ${
            expanded ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div className="space-y-1 transition-opacity duration-150">
          <ul className="divide-y divide-[var(--border-subtle)]/80">
            {visibleEntries.map((entry) => (
              <PrerequisiteItemRow
                key={entry.id}
                entry={entry}
                currentRepoName={currentRepoName}
                currentRepoOwner={currentRepoOwner}
                shortRepoNames={shortRepoNames}
                showSourceMeta={showSourceMeta}
                stacked={stacked}
                onSelectItemById={onSelectItemById}
              />
            ))}
          </ul>

          {entries.length > initialLimit && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowAll((prev) => !prev)}
                aria-expanded={showAll}
                className="inline-flex items-center gap-1 px-2 py-1 -ms-2 rounded-[6px] text-[12px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] transition-colors duration-150 cursor-pointer mp-focus"
              >
                <span>
                  {showAll
                    ? 'نمایش کمتر'
                    : `نمایش ${toPersianDigits(hiddenCount)} مورد دیگر`}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                    showAll ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TransitiveExternalNote({
  entries,
  currentRepoName,
  currentRepoOwner,
  shortRepoNames,
  stacked = false,
  onSelectItemById,
}: {
  entries: ExternalWaitingEntry[];
  currentRepoName: string;
  currentRepoOwner?: string | null;
  shortRepoNames?: Map<string, string>;
  stacked?: boolean;
  onSelectItemById?: (itemId: string) => void;
}) {
  if (entries.length === 0) return null;

  return (
    <div className="pt-2 border-t border-[var(--border-subtle)]/80 space-y-1.5">
      <div className="text-[11.5px] font-medium text-[var(--text-muted)]">
        اقدام زنجیره‌ای در پیش‌نیازهای غیرمستقیم:
      </div>
      <ul className="space-y-1.5">
        {entries.map((ext) => {
          const refLabel = formatPrerequisiteRef(
            ext.targetRepoName,
            currentRepoName,
            ext.targetNumber,
            ext.targetKind,
            shortRepoNames,
            ext.targetOwner,
            currentRepoOwner,
          );
          const kindMeta = PENDING_KIND_META[ext.pendingKind];
          return (
            <li
              key={ext.id}
              className={`flex flex-col ${
                stacked ? '' : '@[640px]:flex-row @[640px]:items-center @[640px]:justify-between'
              } gap-1.5 text-[12px] text-[var(--text-secondary)]`}
            >
              <div className="flex items-baseline gap-1.5 flex-wrap min-w-0">
                {refLabel && (
                  <bdi dir="ltr" className="font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                    {refLabel}
                  </bdi>
                )}
                {ext.targetItemId && onSelectItemById ? (
                  <button
                    type="button"
                    onClick={() => onSelectItemById(ext.targetItemId!)}
                    className="text-start hover:text-[var(--accent-primary)] transition-colors break-words cursor-pointer mp-focus rounded-[4px]"
                  >
                    {ext.targetTitle}
                  </button>
                ) : (
                  <span className="break-words">{ext.targetTitle}</span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0 text-[11.5px]">
                {ext.person && (
                  <span className="inline-flex items-center gap-1">
                    <PersonAvatar person={ext.person} size="xs" />
                    <span className="font-medium text-[var(--text-primary)]">
                      {ext.person.displayName}
                    </span>
                  </span>
                )}
                {ext.person && (
                  <span aria-hidden="true" className="text-[var(--text-faint)]">
                    ·
                  </span>
                )}
                <span className={`font-medium ${kindMeta.textClass}`}>{kindMeta.shortLabel}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Structured prerequisite hierarchy shared between expanded issue rows, table expansions,
 * and the issue detail drawer.
 */
export function ExpandedPrerequisitesPanel({
  item,
  unified,
  shortRepoNames,
  variant = 'inline',
  onSelectItemById,
}: {
  item: TrackedItem;
  unified: UnifiedPrerequisitesResult;
  shortRepoNames?: Map<string, string>;
  variant?: 'inline' | 'drawer';
  onSelectItemById?: (itemId: string) => void;
}) {
  const { counts, summary, hasCircular, open, unknown, done, transitiveWaitingEntries } = unified;
  const isDrawer = variant === 'drawer';
  const initialLimit = isDrawer ? DRAWER_GROUP_INITIAL_LIMIT : INLINE_GROUP_INITIAL_LIMIT;

  // Completed group is collapsed by default per spec; if all prerequisites are completed
  // in an explicitly-expanded inline row, opening the sole group avoids an extra click.
  const defaultDoneExpanded = !isDrawer && open.length === 0 && unknown.length === 0;

  return (
    <div className="@container space-y-2.5">
      {/* Section Title & Summary */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <h3
            className={
              isDrawer
                ? 'text-[13px] font-semibold text-[var(--text-primary)]'
                : 'text-[12.5px] font-semibold text-[var(--text-primary)]'
            }
          >
            پیش‌نیازهای این کار
            {counts.total > 0 && (
              <span className="ms-1.5 font-normal text-[var(--text-muted)] tabular-nums">
                ({toPersianDigits(counts.total)})
              </span>
            )}
          </h3>
          {isDrawer && counts.total > 0 && (
            <PrerequisiteSummaryLine
              summary={summary}
              hasCircular={false}
              showProgressBar={counts.total > 1}
              className="text-[12.5px]"
            />
          )}
        </div>
      </div>

      {/* Explicit Circular Dependency Warning */}
      {hasCircular && (
        <div
          role="alert"
          className="px-3 py-2 rounded-[7px] sem-coral text-[12px] flex items-start gap-2 leading-5"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <div className="font-semibold">وابستگی حلقوی</div>
            <p className="text-[11.5px] opacity-90">
              در زنجیره پیش‌نیازهای این مورد چرخه تأییدشده وجود دارد؛ برای رفع بن‌بست ترتیب انجام کارها را بازبینی کنید.
            </p>
            {isDrawer && item.dependencyCycles && item.dependencyCycles.length > 0 && (
              <div className="pt-0.5 space-y-0.5 font-mono text-[11px] opacity-90">
                {item.dependencyCycles.slice(0, 2).map((cycle, idx) => (
                  <div key={idx} className="overflow-x-auto">
                    <bdi dir="ltr">{cycle.join(' → ')}</bdi>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {counts.total === 0 ? (
        isDrawer ? (
          <p className="text-[12.5px] text-[var(--text-muted)] leading-5">
            پیش‌نیازی برای این کار ثبت نشده است.
          </p>
        ) : null
      ) : (
        <div className="space-y-2.5">
          {/* A. Open / Unresolved prerequisites — Expanded by default */}
          <PrerequisiteStatusGroup
            title="در انتظار انجام"
            entries={open}
            tone="open"
            defaultExpanded={true}
            initialLimit={initialLimit}
            currentRepoName={item.repoName}
            currentRepoOwner={item.repoOwner}
            shortRepoNames={shortRepoNames}
            showSourceMeta={isDrawer}
            stacked={isDrawer}
            onSelectItemById={onSelectItemById}
          />

          {/* B. Unknown prerequisites — Separate clearly visible group */}
          <PrerequisiteStatusGroup
            title="وضعیت نامشخص"
            entries={unknown}
            tone="unknown"
            defaultExpanded={true}
            initialLimit={initialLimit}
            currentRepoName={item.repoName}
            currentRepoOwner={item.repoOwner}
            shortRepoNames={shortRepoNames}
            showSourceMeta={isDrawer}
            stacked={isDrawer}
            onSelectItemById={onSelectItemById}
          />

          {/* C. Completed prerequisites — Collapsed by default */}
          <PrerequisiteStatusGroup
            title="تکمیل‌شده"
            entries={done}
            tone="done"
            defaultExpanded={defaultDoneExpanded}
            initialLimit={initialLimit}
            currentRepoName={item.repoName}
            currentRepoOwner={item.repoOwner}
            shortRepoNames={shortRepoNames}
            showSourceMeta={isDrawer}
            stacked={isDrawer}
            onSelectItemById={onSelectItemById}
          />

          {/* Transitive depth-2 actors if any exist outside direct prerequisites */}
          <TransitiveExternalNote
            entries={transitiveWaitingEntries}
            currentRepoName={item.repoName}
            currentRepoOwner={item.repoOwner}
            shortRepoNames={shortRepoNames}
            stacked={isDrawer}
            onSelectItemById={onSelectItemById}
          />
        </div>
      )}
    </div>
  );
}

function buildFallbackImpactFromRefs(
  dependents: DependentItemRef[],
): DownstreamImpactSummary {
  const unknown: DownstreamDependentImpact[] = dependents.map((dep) => ({
    id: dep.id,
    kind: dep.kind,
    number: dep.number,
    owner: dep.owner ?? null,
    repoName: dep.repoName,
    canonicalKey: dep.canonicalKey || `id:${dep.id}`,
    title: dep.title,
    url: dep.url,
    category: 'unknown',
    remainingOpenCount: 0,
    unknownPrerequisiteCount: 0,
    isCircular: Boolean(dep.isCircular),
    canNavigateInternally: true,
    uncertaintyCode: dep.isCircular ? 'circular_dependency' : 'missing_dependent_data',
    uncertaintyReason: dep.isCircular
      ? 'وابستگی حلقوی با این کار'
      : 'اطلاعات کامل پیش‌نیازها در دسترس نیست',
  }));

  return {
    isCurrentItemCompleted: false,
    totalUnresolvedDependents: unknown.length,
    finalPrerequisite: [],
    stillWaiting: [],
    unknown,
    finalPrerequisiteCount: 0,
    stillWaitingCount: 0,
    unknownCount: unknown.length,
  };
}

function DownstreamImpactGroup({
  title,
  entries,
  tone,
  currentRepoName,
  currentRepoOwner,
  shortRepoNames,
  isDrawer,
  onSelectItemById,
}: {
  title: string;
  entries: DownstreamDependentImpact[];
  tone: 'emerald' | 'secondary' | 'neutral';
  currentRepoName: string;
  currentRepoOwner?: string | null;
  shortRepoNames?: Map<string, string>;
  isDrawer: boolean;
  onSelectItemById?: (itemId: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);

  if (entries.length === 0) return null;

  const visibleEntries = showAll ? entries : entries.slice(0, DEPENDENTS_INITIAL_LIMIT);
  const hiddenCount = entries.length - visibleEntries.length;

  const headingToneClass =
    tone === 'emerald'
      ? 'sem-text-emerald opacity-90'
      : tone === 'secondary'
        ? 'text-[var(--text-secondary)]'
        : 'text-[var(--sem-neutral-fg)]';

  return (
    <div className="space-y-1">
      <div
        className={`flex items-center gap-1.5 text-[12px] font-medium leading-5 ${headingToneClass}`}
      >
        {tone === 'emerald' && (
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 opacity-80" aria-hidden="true" />
        )}
        {tone === 'secondary' && (
          <Clock className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
        )}
        {tone === 'neutral' && (
          <HelpCircle className="w-3.5 h-3.5 shrink-0 opacity-80" aria-hidden="true" />
        )}
        <span>{title}</span>
        <span className="font-normal text-[11.5px] opacity-80 tabular-nums">
          ({toPersianDigits(entries.length)})
        </span>
      </div>

      <ul className="divide-y divide-[var(--border-subtle)]/75">
        {visibleEntries.map((dep) => {
          const depRef = formatPrerequisiteRef(
            dep.repoName,
            currentRepoName,
            dep.number,
            dep.kind,
            shortRepoNames,
            dep.owner,
            currentRepoOwner,
          );
          const fullTitleTooltip = `${dep.owner ? `${dep.owner}/` : ''}${dep.repoName}${
            dep.number != null ? `#${dep.number}` : ''
          }`;
          const canInspectInternal = Boolean(dep.canNavigateInternally && onSelectItemById);
          const hasSafeUrl = isSafeExternalUrl(dep.url);
          const remainingLabel =
            dep.category === 'still_waiting' && dep.remainingOpenCount > 0
              ? formatRemainingPrerequisitesLabel(dep.remainingOpenCount)
              : null;

          return (
            <li
              key={dep.canonicalKey || dep.id}
              data-dep-layout={isDrawer ? 'drawer-stacked' : 'inline-responsive'}
              className={`py-2 flex flex-col ${
                isDrawer
                  ? 'gap-1.5'
                  : '@[600px]:flex-row @[600px]:items-center @[600px]:justify-between gap-1.5 @[600px]:gap-3'
              }`}
            >
              <div className="flex flex-col gap-0.5 min-w-0 flex-1 text-[12.5px]">
                <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap leading-5">
                  {depRef && (
                    <bdi
                      dir="ltr"
                      title={fullTitleTooltip}
                      className="font-mono text-[11.5px] text-[var(--text-muted)] tabular-nums shrink-0"
                    >
                      {depRef}
                    </bdi>
                  )}

                  {remainingLabel && (
                    <>
                      {depRef && (
                        <span
                          aria-hidden="true"
                          className="text-[var(--text-faint)] select-none"
                        >
                          ·
                        </span>
                      )}
                      <span className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
                        {remainingLabel}
                      </span>
                    </>
                  )}

                  {dep.isCircular && (
                    <>
                      {(depRef || remainingLabel) && (
                        <span
                          aria-hidden="true"
                          className="text-[var(--text-faint)] select-none"
                        >
                          ·
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold sem-text-coral whitespace-nowrap">
                        <RefreshCw className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>وابستگی حلقوی</span>
                      </span>
                    </>
                  )}

                  {dep.category === 'unknown' && dep.uncertaintyReason && !dep.isCircular && (
                    <>
                      {depRef && (
                        <span
                          aria-hidden="true"
                          className="text-[var(--text-faint)] select-none"
                        >
                          ·
                        </span>
                      )}
                      <span className="text-[11.5px] text-[var(--text-muted)]">
                        {dep.uncertaintyReason}
                      </span>
                    </>
                  )}
                </div>

                {canInspectInternal ? (
                  <button
                    type="button"
                    onClick={() => onSelectItemById!(dep.id)}
                    className={`text-start text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 break-words cursor-pointer mp-focus rounded-[4px] ${
                      isDrawer ? 'block w-full text-[13px] leading-[1.55]' : 'leading-[1.5]'
                    }`}
                  >
                    {dep.title}
                  </button>
                ) : hasSafeUrl ? (
                  <a
                    href={dep.url!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`text-start text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors duration-150 break-words mp-focus rounded-[4px] ${
                      isDrawer ? 'block w-full text-[13px] leading-[1.55]' : 'leading-[1.5]'
                    }`}
                  >
                    {dep.title}
                  </a>
                ) : (
                  <span
                    className={`text-[var(--text-secondary)] break-words ${
                      isDrawer ? 'block w-full text-[13px] leading-[1.55]' : 'leading-[1.5]'
                    }`}
                  >
                    {dep.title}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {canInspectInternal && (
                  <button
                    type="button"
                    onClick={() => onSelectItemById!(dep.id)}
                    className="px-2 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] rounded-[6px] transition-colors duration-150 whitespace-nowrap cursor-pointer mp-focus"
                  >
                    جزئیات تسک
                  </button>
                )}
                {hasSafeUrl && (
                  <a
                    href={dep.url!}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`باز کردن ${dep.title} در گیتهاب`}
                    title="باز کردن در گیتهاب"
                    className={
                      isDrawer
                        ? 'inline-flex items-center gap-1 px-2 py-1 rounded-[6px] text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-elevated)] transition-colors duration-150 whitespace-nowrap mp-focus'
                        : 'p-1.5 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-elevated)] transition-colors duration-150 mp-focus'
                    }
                  >
                    {isDrawer && <span>گیتهاب</span>}
                    <ArrowUpLeft className="w-3.5 h-3.5 shrink-0" />
                  </a>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {entries.length > DEPENDENTS_INITIAL_LIMIT && (
        <div className="pt-0.5">
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            aria-expanded={showAll}
            className="inline-flex items-center gap-1 px-2 py-1 -ms-2 rounded-[6px] text-[12px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] transition-colors duration-150 cursor-pointer mp-focus"
          >
            <span>
              {showAll
                ? 'نمایش کمتر'
                : `نمایش ${toPersianDigits(hiddenCount)} مورد دیگر`}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                showAll ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Quiet, restrained collapsible downstream dependencies section.
 * Collapsed by default; uses a distinct outgoing dependency icon and subtle emerald
 * secondary accents so it never visually competes with unresolved amber prerequisites.
 */
export function DownstreamDependentsSection({
  dependents = [],
  impact,
  currentRepoName,
  currentRepoOwner,
  shortRepoNames,
  variant = 'inline',
  compact = false,
  defaultExpanded = false,
  onSelectItemById,
}: {
  dependents?: DependentItemRef[];
  impact?: DownstreamImpactSummary | null;
  currentRepoName: string;
  currentRepoOwner?: string | null;
  shortRepoNames?: Map<string, string>;
  variant?: 'inline' | 'drawer';
  compact?: boolean;
  defaultExpanded?: boolean;
  onSelectItemById?: (itemId: string) => void;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const resolvedImpact = impact ?? buildFallbackImpactFromRefs(dependents);

  if (
    resolvedImpact.isCurrentItemCompleted ||
    resolvedImpact.totalUnresolvedDependents === 0
  ) {
    return null;
  }

  const isDrawer = variant === 'drawer';
  const countLabel = formatDependentCountLabel(resolvedImpact.totalUnresolvedDependents);
  const confirmedImpactLabel =
    resolvedImpact.finalPrerequisiteCount > 0
      ? formatFinalPrerequisiteSummary(resolvedImpact.finalPrerequisiteCount)
      : '';

  return (
    <div className={`@container ${isDrawer ? 'space-y-2' : 'space-y-1.5'}`}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setExpanded((prev) => !prev);
        }}
        aria-expanded={expanded}
        className={`w-full flex items-center justify-between gap-2 ${
          compact ? 'py-0.5 text-[11.5px]' : isDrawer ? 'py-1 text-[12.5px]' : 'py-1 text-[12px]'
        } px-1.5 -mx-1.5 rounded-[6px] text-start transition-colors duration-150 cursor-pointer mp-focus hover:bg-[var(--surface-hover)]/55 text-[var(--text-muted)] hover:text-[var(--text-secondary)]`}
      >
        <span className="inline-flex items-center gap-x-1.5 gap-y-0.5 flex-wrap min-w-0 leading-5">
          <CornerUpLeft className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
          <span className="font-medium tabular-nums">{countLabel}</span>
          {!compact && confirmedImpactLabel && (
            <>
              <span aria-hidden="true" className="text-[var(--text-faint)] select-none">
                ·
              </span>
              <span className="sem-text-emerald opacity-85 font-normal tabular-nums">
                {confirmedImpactLabel}
              </span>
            </>
          )}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 opacity-75 transition-transform duration-150 ${
            expanded ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="space-y-3 ps-2.5 border-s border-[var(--border-subtle)]"
        >
          <div className="text-[11.5px] font-medium text-[var(--text-faint)]">
            کارهای وابسته به این مورد
          </div>

          <DownstreamImpactGroup
            title="با تکمیل این کار، پیش‌نیاز دیگری ندارند"
            entries={resolvedImpact.finalPrerequisite}
            tone="emerald"
            currentRepoName={currentRepoName}
            currentRepoOwner={currentRepoOwner}
            shortRepoNames={shortRepoNames}
            isDrawer={isDrawer}
            onSelectItemById={onSelectItemById}
          />

          <DownstreamImpactGroup
            title="همچنان منتظر پیش‌نیازهای دیگر"
            entries={resolvedImpact.stillWaiting}
            tone="secondary"
            currentRepoName={currentRepoName}
            currentRepoOwner={currentRepoOwner}
            shortRepoNames={shortRepoNames}
            isDrawer={isDrawer}
            onSelectItemById={onSelectItemById}
          />

          <DownstreamImpactGroup
            title="وضعیت نامشخص"
            entries={resolvedImpact.unknown}
            tone="neutral"
            currentRepoName={currentRepoName}
            currentRepoOwner={currentRepoOwner}
            shortRepoNames={shortRepoNames}
            isDrawer={isDrawer}
            onSelectItemById={onSelectItemById}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Convenience re-export so table cells and hover previews share the exact same model builder.
 */
export { buildPrerequisiteSummaryModel };
