import { ChevronDown, Layers, Link2, Users } from 'lucide-react';
import type { DownstreamImpactSummary, PersonInfo, TrackedItem } from '../types';
import { PENDING_KIND_META, formatRepoRef, resolveShortRepoName } from '../utils/formatters';
import type { DensityMode, SortMode } from '../utils/itemMeta';
import {
  sortTrackedItemsByMode,
  type ProjectPrioritizationIndex,
} from '../utils/taskPrioritization';
import { IssueCardRow, type PrChipLink } from './IssueCardRow';
import { PersonAvatar } from './PersonAvatar';

interface PersonQueueViewProps {
  items: TrackedItem[];
  allPendingItems: TrackedItem[];
  itemsById?: ReadonlyMap<string, TrackedItem>;
  downstreamImpactByItemId?: ReadonlyMap<string, DownstreamImpactSummary>;
  prioritizationIndex?: ProjectPrioritizationIndex;
  sortMode?: SortMode;
  externalDependentItems?: TrackedItem[];
  shortRepoNames: Map<string, string>;
  density: DensityMode;
  currentMeId: string | null;
  collapsedGroups: Set<string>;
  onToggleGroup: (groupKey: string) => void;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
  onToggleFocusPerson: (personId: string) => void;
  onViewPersonWaitingFor: (personId: string) => void;
  selectedPersonId: string | null;
}

interface PersonGroup {
  key: string;
  person: PersonInfo;
  reviewItems: TrackedItem[];
  implementationItems: TrackedItem[];
  otherItems: TrackedItem[];
}

function PersonItemRow({
  item,
  currentPersonId,
  itemsById,
  downstreamImpact,
  highlightPersonId,
  shortRepoNames,
  density,
  onSelectItem,
  onSelectItemById,
}: {
  item: TrackedItem;
  currentPersonId?: string;
  itemsById?: ReadonlyMap<string, TrackedItem>;
  downstreamImpact?: DownstreamImpactSummary | null;
  highlightPersonId?: string | null;
  shortRepoNames: Map<string, string>;
  density: DensityMode;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
}) {
  const personActions = currentPersonId
    ? (item.actions ?? []).filter((a) => a.actor?.id === currentPersonId)
    : [];
  const primaryAction = personActions[0] ?? null;
  const effectiveKind = primaryAction?.pendingKind ?? item.pendingKind;
  const meta = PENDING_KIND_META[effectiveKind];

  const extraShortLabels =
    personActions.length > 1
      ? Array.from(
          new Set(
            personActions
              .slice(1)
              .map((a) => PENDING_KIND_META[a.pendingKind].shortLabel)
              .filter((lbl) => lbl !== meta.shortLabel),
          ),
        )
      : [];

  const summaryText =
    personActions.length === 1
      ? primaryAction!.summary
      : personActions.length > 1
        ? Array.from(new Set(personActions.map((a) => a.summary))).join(' · ')
        : item.waitingSummary;

  const prLinks: PrChipLink[] = [];
  const seenPrKey = new Set<string>();
  if (personActions.length > 0) {
    for (const act of personActions) {
      if (act.sourceKind === 'pull_request' && act.sourceNumber != null) {
        const key = `${act.sourceRepoName.toLowerCase()}#${act.sourceNumber}`;
        if (!seenPrKey.has(key)) {
          seenPrKey.add(key);
          prLinks.push({
            key,
            label: formatRepoRef(
              act.sourceRepoName,
              item.repoName,
              act.sourceNumber,
              'pull_request',
              shortRepoNames,
            ),
            url: act.sourceUrl ?? null,
            title: act.sourceTitle || act.summary,
          });
        }
      }
    }
  }
  if (prLinks.length === 0 && item.kind !== 'pull_request') {
    const openPrs = item.linkedPrs.filter((p) => p.state === 'OPEN');
    const sourcePrs = openPrs.length > 0 ? openPrs : item.linkedPrs.slice(0, 1);
    for (const pr of sourcePrs) {
      const key = `${(pr.repoName || item.repoName).toLowerCase()}#${pr.number}`;
      if (!seenPrKey.has(key)) {
        seenPrKey.add(key);
        prLinks.push({
          key,
          label: formatRepoRef(
            pr.repoName,
            item.repoName,
            pr.number,
            'pull_request',
            shortRepoNames,
          ),
          url: pr.url,
          title: pr.title,
        });
      }
    }
  }

  const waitingSince = primaryAction?.waitingSince || item.waitingSince;
  const coWaiting = currentPersonId
    ? item.waitingOn.filter((p) => p.id !== currentPersonId)
    : [];
  const isCompact = density === 'compact';

  // Avoid repeating generic status text already visually communicated by the action badge
  const isRedundantSummary =
    !summaryText ||
    summaryText.trim() === meta.label ||
    summaryText.trim() === meta.shortLabel ||
    (effectiveKind === 'waiting_on_external' && (item.externalWaitingOn ?? []).length > 0);

  const hasMetaParts =
    (!isCompact && !isRedundantSummary) ||
    (item.requestersWaiting.length > 0 && item.pendingKind !== 'backlog') ||
    (!isCompact && coWaiting.length > 0);

  return (
    <IssueCardRow
      item={item}
      effectiveKind={effectiveKind}
      extraShortLabels={extraShortLabels}
      waitingSince={waitingSince}
      prLinks={prLinks}
      shortRepoNames={shortRepoNames}
      density={density}
      itemsById={itemsById}
      downstreamImpact={downstreamImpact}
      highlightPersonId={highlightPersonId}
      onSelectItem={onSelectItem}
      onSelectItemById={onSelectItemById}
      metadataRow={
        hasMetaParts ? (
          <>
            {item.requestersWaiting.length > 0 && item.pendingKind !== 'backlog' && (
              <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                <PersonAvatar person={item.requestersWaiting[0]} size="xs" />
                <span>
                  منتظر: {item.requestersWaiting.map((r) => r.displayName).join('، ')}
                </span>
              </span>
            )}

            {!isCompact && !isRedundantSummary && (
              <>
                {item.requestersWaiting.length > 0 && item.pendingKind !== 'backlog' && (
                  <span aria-hidden="true" className="text-[var(--text-faint)]">
                    ·
                  </span>
                )}
                <span className="truncate max-w-md text-[var(--text-muted)]">{summaryText}</span>
              </>
            )}

            {!isCompact && coWaiting.length > 0 && (
              <>
                <span aria-hidden="true" className="text-[var(--text-faint)]">
                  ·
                </span>
                <span>همراه با {coWaiting.map((c) => c.displayName).join('، ')}</span>
              </>
            )}
          </>
        ) : undefined
      }
    />
  );
}

export function PersonQueueView({
  items,
  allPendingItems,
  itemsById,
  downstreamImpactByItemId,
  prioritizationIndex,
  sortMode,
  externalDependentItems = [],
  shortRepoNames,
  density,
  currentMeId,
  collapsedGroups,
  onToggleGroup,
  onSelectItem,
  onSelectItemById,
  onToggleFocusPerson,
  onViewPersonWaitingFor,
  selectedPersonId,
}: PersonQueueViewProps) {
  const waitingForCountByPerson = new Map<string, number>();
  for (const item of allPendingItems) {
    if (item.pendingKind === 'completed' || item.pendingKind === 'backlog') continue;
    for (const requester of item.requestersWaiting) {
      waitingForCountByPerson.set(
        requester.id,
        (waitingForCountByPerson.get(requester.id) || 0) + 1,
      );
    }
  }

  const groupMap = new Map<string, PersonGroup>();
  const externalWaitingItems: TrackedItem[] = [];
  const activeUnassignedItems: TrackedItem[] = [];
  const activeUnassignedIds = new Set<string>();
  const backlogOrBlockedItems: TrackedItem[] = [];
  const completedItems: TrackedItem[] = [];

  for (const item of items) {
    if (item.pendingKind === 'completed') {
      completedItems.push(item);
      continue;
    }

    if (
      (item.pendingKind === 'backlog' || item.pendingKind === 'blocked') &&
      item.waitingOn.length === 0
    ) {
      backlogOrBlockedItems.push(item);
      continue;
    }

    if (item.pendingKind === 'waiting_on_external' && item.waitingOn.length === 0) {
      externalWaitingItems.push(item);
      continue;
    }

    if (item.waitingOn.length === 0) {
      if (!activeUnassignedIds.has(item.id)) {
        activeUnassignedIds.add(item.id);
        activeUnassignedItems.push(item);
      }
      continue;
    }

    if (
      !selectedPersonId &&
      item.actions?.some(
        (a) =>
          a.actor === null &&
          (a.pendingKind === 'unassigned_review' || a.pendingKind === 'unassigned_implementation'),
      ) &&
      !activeUnassignedIds.has(item.id)
    ) {
      activeUnassignedIds.add(item.id);
      activeUnassignedItems.push(item);
    }

    for (const person of item.waitingOn) {
      if (selectedPersonId && person.id !== selectedPersonId) {
        continue;
      }
      let group = groupMap.get(person.id);
      if (!group) {
        group = {
          key: person.id,
          person,
          reviewItems: [],
          implementationItems: [],
          otherItems: [],
        };
        groupMap.set(person.id, group);
      }

      const personActions = (item.actions ?? []).filter((a) => a.actor?.id === person.id);
      const personCategory =
        personActions.length > 0
          ? personActions.some((a) => a.pendingCategory === 'code_review')
            ? 'code_review'
            : personActions.some((a) => a.pendingCategory === 'implementation')
              ? 'implementation'
              : personActions[0].pendingCategory
          : item.pendingCategory;

      if (personCategory === 'code_review') {
        group.reviewItems.push(item);
      } else if (personCategory === 'implementation') {
        group.implementationItems.push(item);
      } else {
        group.otherItems.push(item);
      }
    }
  }

  if (sortMode === 'team_impact' && prioritizationIndex) {
    for (const group of groupMap.values()) {
      const actorOpts = { actorId: group.person.id };
      group.reviewItems = sortTrackedItemsByMode(
        group.reviewItems,
        'team_impact',
        prioritizationIndex,
        actorOpts,
      );
      group.implementationItems = sortTrackedItemsByMode(
        group.implementationItems,
        'team_impact',
        prioritizationIndex,
        actorOpts,
      );
      group.otherItems = sortTrackedItemsByMode(
        group.otherItems,
        'team_impact',
        prioritizationIndex,
        actorOpts,
      );
    }
  }

  const personGroups = Array.from(groupMap.values()).sort((a, b) => {
    if (currentMeId) {
      if (a.person.id === currentMeId && b.person.id !== currentMeId) return -1;
      if (b.person.id === currentMeId && a.person.id !== currentMeId) return 1;
    }
    const totalA = a.reviewItems.length + a.implementationItems.length + a.otherItems.length;
    const totalB = b.reviewItems.length + b.implementationItems.length + b.otherItems.length;
    if (totalB !== totalA) return totalB - totalA;
    return a.person.displayName.localeCompare(b.person.displayName);
  });

  return (
    <div className="space-y-4">
      {personGroups.map((group) => {
        const totalCount =
          group.reviewItems.length + group.implementationItems.length + group.otherItems.length;
        const hasBothBuckets =
          group.reviewItems.length > 0 && group.implementationItems.length > 0;
        const waitingOnOthersCount = waitingForCountByPerson.get(group.person.id) || 0;
        const groupId = `action:${group.key}`;
        const isCollapsed = collapsedGroups.has(groupId);
        const isMe = currentMeId === group.person.id;
        const isFocused = selectedPersonId === group.person.id;

        return (
          <section
            key={group.key}
            className={`mp-panel rounded-[12px] overflow-hidden transition-colors duration-150 ${
              isMe ? '!border-[var(--accent-primary-border)]' : ''
            }`}
          >
            {/* Team Section Header */}
            <div
              className={`px-4 sm:px-5 py-3 flex items-center justify-between gap-3 flex-wrap ${
                !isCollapsed ? 'border-b border-[var(--border-subtle)]' : ''
              } ${
                isMe
                  ? 'bg-[var(--accent-primary-soft)]'
                  : 'bg-[var(--surface-elevated)]/70'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label={
                    isCollapsed
                      ? `باز کردن بخش ${group.person.displayName}`
                      : `بستن بخش ${group.person.displayName}`
                  }
                  className="p-1 -ms-1 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <PersonAvatar person={group.person} size="md" />
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <h2 className="text-[16px] font-[650] text-[var(--text-primary)] truncate leading-snug">
                      {group.person.displayName}
                    </h2>
                    {isMe && (
                      <span className="text-[11px] font-medium text-[var(--accent-primary)]">
                        شما
                      </span>
                    )}
                    <span className="text-[12.5px] font-medium text-[var(--text-secondary)] tabular-nums">
                      {totalCount} اقدام
                    </span>
                    <span aria-hidden="true" className="hidden sm:inline text-[var(--text-faint)]">
                      ·
                    </span>
                    <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-muted)] tabular-nums flex-wrap">
                      {group.reviewItems.length > 0 && (
                        <span className="sem-text-amber font-medium">
                          {group.reviewItems.length} ریویو
                        </span>
                      )}
                      {group.reviewItems.length > 0 && group.implementationItems.length > 0 && (
                        <span aria-hidden="true" className="text-[var(--text-faint)]">
                          ·
                        </span>
                      )}
                      {group.implementationItems.length > 0 && (
                        <span className="text-[var(--text-secondary)]">
                          {group.implementationItems.length} پیاده‌سازی
                        </span>
                      )}
                      {waitingOnOthersCount > 0 && (
                        <>
                          <span aria-hidden="true" className="text-[var(--text-faint)]">
                            ·
                          </span>
                          <button
                            type="button"
                            onClick={() => onViewPersonWaitingFor(group.person.id)}
                            className="text-[var(--text-muted)] hover:text-[var(--accent-primary)] underline underline-offset-4 decoration-[var(--border-strong)] hover:decoration-[var(--accent-primary)] transition-colors cursor-pointer"
                          >
                            منتظر {waitingOnOthersCount} مورد
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onToggleFocusPerson(group.person.id)}
                aria-pressed={isFocused}
                className={`px-2.5 py-1 rounded-[7px] text-[12px] font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  isFocused
                    ? 'bg-[var(--accent-primary)] text-white dark:text-[#0B1017] hover:bg-[var(--accent-primary-hover)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-transparent hover:border-[var(--border-subtle)]'
                }`}
              >
                {isFocused ? 'نمایش همه' : 'فقط این فرد'}
              </button>
            </div>

            {!isCollapsed && (
              <>
                {group.reviewItems.length > 0 && (
                  <div>
                    {hasBothBuckets && (
                      <div className="px-4 sm:px-5 py-1.5 text-[11.5px] font-medium sem-text-amber bg-[var(--sem-amber-bg)]/55 border-b border-[var(--border-subtle)]">
                        منتظر <bdi dir="ltr">Code Review</bdi> و <bdi dir="ltr">Merge</bdi> ({group.reviewItems.length})
                      </div>
                    )}
                    <ul className="divide-y divide-[var(--border-subtle)]">
                      {group.reviewItems.map((item) => (
                        <PersonItemRow
                          key={`${group.key}-${item.id}`}
                          item={item}
                          currentPersonId={group.person.id}
                          shortRepoNames={shortRepoNames}
                          density={density}
                          itemsById={itemsById}
                          downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                          onSelectItem={onSelectItem}
                          onSelectItemById={onSelectItemById}
                        />
                      ))}
                    </ul>
                  </div>
                )}

                {group.implementationItems.length > 0 && (
                  <div
                    className={
                      group.reviewItems.length > 0
                        ? 'border-t border-[var(--border-subtle)]'
                        : ''
                    }
                  >
                    {hasBothBuckets && (
                      <div className="px-4 sm:px-5 py-1.5 text-[11.5px] font-medium text-[var(--text-secondary)] bg-[var(--surface-elevated)]/45 border-b border-[var(--border-subtle)]">
                        منتظر پیاده‌سازی و اصلاح کد ({group.implementationItems.length})
                      </div>
                    )}
                    <ul className="divide-y divide-[var(--border-subtle)]">
                      {group.implementationItems.map((item) => (
                        <PersonItemRow
                          key={`${group.key}-${item.id}`}
                          item={item}
                          currentPersonId={group.person.id}
                          shortRepoNames={shortRepoNames}
                          density={density}
                          itemsById={itemsById}
                          downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                          onSelectItem={onSelectItem}
                          onSelectItemById={onSelectItemById}
                        />
                      ))}
                    </ul>
                  </div>
                )}

                {group.otherItems.length > 0 && (
                  <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                    {group.otherItems.map((item) => (
                      <PersonItemRow
                        key={`${group.key}-${item.id}`}
                        item={item}
                        currentPersonId={group.person.id}
                        shortRepoNames={shortRepoNames}
                        density={density}
                        itemsById={itemsById}
                        downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                        onSelectItem={onSelectItem}
                        onSelectItemById={onSelectItemById}
                      />
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        );
      })}

      {selectedPersonId && externalDependentItems.length > 0 && (
        <section className="mp-panel rounded-[12px] overflow-hidden">
          <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/70">
            <div className="flex items-center gap-2.5 min-w-0">
              <Link2 className="w-4 h-4 sem-text-violet shrink-0" />
              <div className="min-w-0">
                <h2 className="text-[14.5px] font-semibold text-[var(--text-primary)]">
                  ایشوهای دیگری که منتظر اقدام این فرد هستند
                </h2>
                <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                  {externalDependentItems.length} ایشو وابسته به تکمیل پیش‌نیازهای این فرد
                </div>
              </div>
            </div>
          </div>
          <ul className="divide-y divide-[var(--border-subtle)]">
            {externalDependentItems.map((item) => (
              <PersonItemRow
                key={`ext-dep-${item.id}`}
                item={item}
                highlightPersonId={selectedPersonId}
                shortRepoNames={shortRepoNames}
                density={density}
                itemsById={itemsById}
                downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                onSelectItem={onSelectItem}
                onSelectItemById={onSelectItemById}
              />
            ))}
          </ul>
        </section>
      )}

      {!selectedPersonId && externalWaitingItems.length > 0 && (() => {
        const groupId = 'action:__external__';
        const isCollapsed = collapsedGroups.has(groupId);
        return (
          <section className="mp-panel rounded-[12px] overflow-hidden">
            <div
              className={`px-4 sm:px-5 py-3 flex items-center justify-between gap-4 bg-[var(--surface-elevated)]/70 ${
                !isCollapsed ? 'border-b border-[var(--border-subtle)]' : ''
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label="باز یا بسته کردن موارد منتظر پیش‌نیاز"
                  className="p-1 -ms-1 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <Link2 className="w-4 h-4 sem-text-violet shrink-0" />
                <div className="flex items-baseline gap-2 flex-wrap min-w-0">
                  <h2 className="text-[14.5px] font-semibold text-[var(--text-primary)]">
                    منتظر تکمیل پیش‌نیاز در موارد دیگر
                  </h2>
                  <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                    {externalWaitingItems.length} مورد
                  </span>
                </div>
              </div>
            </div>
            {!isCollapsed && (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {externalWaitingItems.map((item) => (
                  <PersonItemRow
                    key={`ext-wait-${item.id}`}
                    item={item}
                    shortRepoNames={shortRepoNames}
                    density={density}
                    itemsById={itemsById}
                    downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                    onSelectItem={onSelectItem}
                    onSelectItemById={onSelectItemById}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })()}

      {!selectedPersonId && activeUnassignedItems.length > 0 && (() => {
        const groupId = 'action:__unassigned__';
        const isCollapsed = collapsedGroups.has(groupId);
        return (
          <section className="mp-panel rounded-[12px] overflow-hidden">
            <div
              className={`px-4 sm:px-5 py-3 flex items-center justify-between gap-4 bg-[var(--surface-elevated)]/70 ${
                !isCollapsed ? 'border-b border-[var(--border-subtle)]' : ''
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label="باز یا بسته کردن موارد بدون مسئول"
                  className="p-1 -ms-1 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <Users className="w-4 h-4 sem-text-amber shrink-0" />
                <div className="flex items-baseline gap-2 flex-wrap min-w-0">
                  <h2 className="text-[14.5px] font-semibold text-[var(--text-primary)]">
                    نیاز به تعیین Reviewer یا مسئول
                  </h2>
                  <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                    {activeUnassignedItems.length} مورد
                  </span>
                </div>
              </div>
            </div>
            {!isCollapsed && (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {activeUnassignedItems.map((item) => (
                  <PersonItemRow
                    key={`unassigned-${item.id}`}
                    item={item}
                    shortRepoNames={shortRepoNames}
                    density={density}
                    itemsById={itemsById}
                    downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                    onSelectItem={onSelectItem}
                    onSelectItemById={onSelectItemById}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })()}

      {!selectedPersonId && backlogOrBlockedItems.length > 0 && (() => {
        const groupId = 'action:__backlog__';
        const isCollapsed = collapsedGroups.has(groupId);
        return (
          <section className="mp-panel rounded-[12px] overflow-hidden">
            <div
              className={`px-4 sm:px-5 py-3 flex items-center justify-between gap-4 bg-[var(--surface-elevated)]/70 ${
                !isCollapsed ? 'border-b border-[var(--border-subtle)]' : ''
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label="باز یا بسته کردن بک‌لاگ و موارد مسدود"
                  className="p-1 -ms-1 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <Layers className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                <h2 className="text-[14px] font-semibold text-[var(--text-secondary)]">
                  بک‌لاگ و موارد مسدود
                </h2>
              </div>
              <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">
                {backlogOrBlockedItems.length} مورد
              </span>
            </div>
            {!isCollapsed && (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {backlogOrBlockedItems.map((item) => (
                  <PersonItemRow
                    key={`backlog-${item.id}`}
                    item={item}
                    shortRepoNames={shortRepoNames}
                    density={density}
                    itemsById={itemsById}
                    downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                    onSelectItem={onSelectItem}
                    onSelectItemById={onSelectItemById}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })()}

      {completedItems.length > 0 && (() => {
        const groupId = 'action:__completed__';
        const isCollapsed = collapsedGroups.has(groupId);
        return (
          <section className="mp-panel rounded-[12px] overflow-hidden">
            <div
              className={`px-4 sm:px-5 py-3 bg-[var(--surface-elevated)]/70 flex items-center justify-between ${
                !isCollapsed ? 'border-b border-[var(--border-subtle)]' : ''
              }`}
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label="باز یا بسته کردن موارد تکمیل‌شده"
                  className="p-1 -ms-1 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <h2 className="text-[14px] font-semibold text-[var(--text-secondary)]">
                  موارد تکمیل‌شده
                </h2>
              </div>
              <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">
                {completedItems.length} مورد
              </span>
            </div>
            {!isCollapsed && (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {completedItems.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onSelectItem(item)}
                      className="w-full text-start px-4 sm:px-5 py-2.5 flex items-center justify-between gap-4 hover:bg-[var(--surface-hover)]/65 transition-colors cursor-pointer text-[13.5px]"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="text-[var(--text-muted)] line-through truncate">
                          {item.title}
                        </span>
                        {item.number !== null && (
                          <bdi dir="ltr" className="font-mono text-xs text-[var(--text-faint)] tabular-nums shrink-0">
                            #{item.number}
                          </bdi>
                        )}
                      </div>
                      <bdi
                        dir="ltr"
                        title={item.repoName}
                        className="font-mono text-xs text-[var(--text-muted)] shrink-0"
                      >
                        {resolveShortRepoName(item.repoName, shortRepoNames)}
                      </bdi>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })()}
    </div>
  );
}
