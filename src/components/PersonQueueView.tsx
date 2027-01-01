import { ChevronDown, Layers, Link2, Users } from 'lucide-react';
import type { PersonInfo, TrackedItem } from '../types';
import { PENDING_KIND_META, formatRepoRef } from '../utils/formatters';
import type { DensityMode } from '../utils/itemMeta';
import { IssueCardRow, type PrChipLink } from './IssueCardRow';
import { PersonAvatar } from './PersonAvatar';

interface PersonQueueViewProps {
  items: TrackedItem[];
  allPendingItems: TrackedItem[];
  externalDependentItems?: TrackedItem[];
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
  highlightPersonId,
  density,
  onSelectItem,
  onSelectItemById,
}: {
  item: TrackedItem;
  currentPersonId?: string;
  highlightPersonId?: string | null;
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
            label: formatRepoRef(act.sourceRepoName, item.repoName, act.sourceNumber, 'pull_request'),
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
          label: formatRepoRef(pr.repoName, item.repoName, pr.number, 'pull_request'),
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

  return (
    <IssueCardRow
      item={item}
      effectiveKind={effectiveKind}
      extraShortLabels={extraShortLabels}
      waitingSince={waitingSince}
      prLinks={prLinks}
      density={density}
      highlightPersonId={highlightPersonId}
      onSelectItem={onSelectItem}
      onSelectItemById={onSelectItemById}
      metadataRow={
        <>
          <span
            dir="ltr"
            className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100/90 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 font-medium"
          >
            {item.repoName}
          </span>

          {!isCompact &&
            !(effectiveKind === 'waiting_on_external' && (item.externalWaitingOn ?? []).length > 0) && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate max-w-md">{summaryText}</span>
              </>
            )}

          {item.requestersWaiting.length > 0 && item.pendingKind !== 'backlog' && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <PersonAvatar person={item.requestersWaiting[0]} size="xs" />
                <span>
                  منتظر: {item.requestersWaiting.map((r) => r.displayName).join('، ')}
                </span>
              </span>
            </>
          )}

          {!isCompact && coWaiting.length > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>همراه با {coWaiting.map((c) => c.displayName).join('، ')}</span>
            </>
          )}
        </>
      }
    />
  );
}

export function PersonQueueView({
  items,
  allPendingItems,
  externalDependentItems = [],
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

  // Pin currentMeId at the top, then sort by workload descending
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
    <div className="space-y-5">
      <div className="px-1 text-xs text-slate-500 dark:text-slate-400">
        این نما نشان می‌دهد{' '}
        <strong className="font-semibold text-slate-800 dark:text-slate-200">
          چه موارد و ایشوهایی الان منتظر اقدام هر عضو تیم هستند
        </strong>{' '}
        (پیاده‌سازی، اصلاح کد، Code Review، Merge و منشن در کامنت).
      </div>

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
            className={`bg-white dark:bg-slate-900 border rounded-xl overflow-hidden transition-colors ${
              isMe
                ? 'border-blue-300 dark:border-blue-800/80 ring-1 ring-blue-500/10'
                : 'border-slate-200 dark:border-slate-800'
            }`}
          >
            <div
              className={`px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 flex-wrap ${
                !isCollapsed ? 'border-b border-slate-200 dark:border-slate-800' : ''
              } ${
                isMe
                  ? 'bg-blue-50/40 dark:bg-blue-950/25'
                  : 'bg-slate-50/70 dark:bg-slate-900/60'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? `باز کردن بخش ${group.person.displayName}` : `بستن بخش ${group.person.displayName}`}
                  className="p-1 -mr-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <PersonAvatar person={group.person} size="md" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {group.person.displayName}
                    </h2>
                    {isMe && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">
                        شما
                      </span>
                    )}
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      باید اقدام کند روی {totalCount} مورد
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex-wrap">
                    {group.reviewItems.length > 0 && (
                      <span className="text-amber-700 dark:text-amber-400 font-medium">
                        {group.reviewItems.length} Code Review / Merge
                      </span>
                    )}
                    {group.reviewItems.length > 0 && group.implementationItems.length > 0 && (
                      <span aria-hidden="true">·</span>
                    )}
                    {group.implementationItems.length > 0 && (
                      <span className="text-blue-700 dark:text-blue-400 font-medium">
                        {group.implementationItems.length} پیاده‌سازی
                      </span>
                    )}
                    {waitingOnOthersCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => onViewPersonWaitingFor(group.person.id)}
                          className="text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 underline underline-offset-2 cursor-pointer"
                        >
                          {isMe ? 'خودتان' : 'خودش'} منتظر {waitingOnOthersCount} مورد دیگر{' '}
                          {isMe ? 'هستید' : 'است'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onToggleFocusPerson(group.person.id)}
                aria-pressed={isFocused}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isFocused
                    ? 'bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400'
                    : 'text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-300 hover:text-blue-600 dark:hover:text-blue-400'
                }`}
              >
                {isFocused ? 'فیلتر فعال · نمایش همه' : 'فقط موارد این فرد'}
              </button>
            </div>

            {!isCollapsed && (
              <>
                {group.reviewItems.length > 0 && (
                  <div>
                    {hasBothBuckets && (
                      <div className="px-4 sm:px-5 py-2 text-xs font-semibold text-amber-800 dark:text-amber-400 bg-amber-50/40 dark:bg-amber-950/20 border-b border-slate-200/80 dark:border-slate-800/80">
                        منتظر Code Review و Merge ({group.reviewItems.length})
                      </div>
                    )}
                    <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                      {group.reviewItems.map((item) => (
                        <PersonItemRow
                          key={`${group.key}-${item.id}`}
                          item={item}
                          currentPersonId={group.person.id}
                          density={density}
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
                        ? 'border-t border-slate-200 dark:border-slate-800'
                        : ''
                    }
                  >
                    {hasBothBuckets && (
                      <div className="px-4 sm:px-5 py-2 text-xs font-semibold text-blue-800 dark:text-blue-400 bg-blue-50/40 dark:bg-blue-950/20 border-b border-slate-200/80 dark:border-slate-800/80">
                        منتظر پیاده‌سازی و اصلاح کد ({group.implementationItems.length})
                      </div>
                    )}
                    <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                      {group.implementationItems.map((item) => (
                        <PersonItemRow
                          key={`${group.key}-${item.id}`}
                          item={item}
                          currentPersonId={group.person.id}
                          density={density}
                          onSelectItem={onSelectItem}
                          onSelectItemById={onSelectItemById}
                        />
                      ))}
                    </ul>
                  </div>
                )}

                {group.otherItems.length > 0 && (
                  <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80 border-t border-slate-200 dark:border-slate-800">
                    {group.otherItems.map((item) => (
                      <PersonItemRow
                        key={`${group.key}-${item.id}`}
                        item={item}
                        currentPersonId={group.person.id}
                        density={density}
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
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400 border border-indigo-200/80 dark:border-indigo-900/60">
                <Link2 className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  لیست ایشوهای دیگر که منتظر اقدام این فرد هستند
                </h2>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {externalDependentItems.length} ایشو که پیشرفت آن‌ها به تکمیل پیش‌نیازهای این فرد وابسته است
                </div>
              </div>
            </div>
          </div>
          <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {externalDependentItems.map((item) => (
              <PersonItemRow
                key={`ext-dep-${item.id}`}
                item={item}
                highlightPersonId={selectedPersonId}
                density={density}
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
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div
              className={`px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 bg-slate-50/70 dark:bg-slate-900/60 ${
                !isCollapsed ? 'border-b border-slate-200 dark:border-slate-800' : ''
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label="باز یا بسته کردن موارد منتظر پیش‌نیاز"
                  className="p-1 -mr-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <span className="w-8 h-8 rounded-full shrink-0 inline-flex items-center justify-center bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400 border border-indigo-200/80 dark:border-indigo-900/60">
                  <Link2 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                    منتظر تکمیل پیش‌نیاز در موارد دیگر
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {externalWaitingItems.length} مورد بدون اقدام مستقیم وابسته به ایشوها یا PRهای دیگر
                  </div>
                </div>
              </div>
            </div>
            {!isCollapsed && (
              <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {externalWaitingItems.map((item) => (
                  <PersonItemRow
                    key={`ext-wait-${item.id}`}
                    item={item}
                    density={density}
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
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div
              className={`px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 bg-slate-50/70 dark:bg-slate-900/60 ${
                !isCollapsed ? 'border-b border-slate-200 dark:border-slate-800' : ''
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label="باز یا بسته کردن موارد بدون مسئول"
                  className="p-1 -mr-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <span className="w-8 h-8 rounded-full shrink-0 inline-flex items-center justify-center bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200/80 dark:border-amber-900/60">
                  <Users className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                    نیاز به تعیین Reviewer یا مسئول
                  </h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {activeUnassignedItems.length} مورد فعال بدون اقدام‌کننده مشخص
                  </div>
                </div>
              </div>
            </div>
            {!isCollapsed && (
              <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {activeUnassignedItems.map((item) => (
                  <PersonItemRow
                    key={`unassigned-${item.id}`}
                    item={item}
                    density={density}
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
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div
              className={`px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 bg-slate-50/70 dark:bg-slate-900/60 ${
                !isCollapsed ? 'border-b border-slate-200 dark:border-slate-800' : ''
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label="باز یا بسته کردن بک‌لاگ و موارد مسدود"
                  className="p-1 -mr-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <Layers className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  بک‌لاگ و موارد مسدود
                </h2>
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {backlogOrBlockedItems.length} مورد
              </span>
            </div>
            {!isCollapsed && (
              <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {backlogOrBlockedItems.map((item) => (
                  <PersonItemRow
                    key={`backlog-${item.id}`}
                    item={item}
                    density={density}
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
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div
              className={`px-4 sm:px-5 py-3.5 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-between ${
                !isCollapsed ? 'border-b border-slate-200 dark:border-slate-800' : ''
              }`}
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label="باز یا بسته کردن موارد تکمیل‌شده"
                  className="p-1 -mr-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  موارد تکمیل‌شده
                </h2>
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {completedItems.length} مورد
              </span>
            </div>
            {!isCollapsed && (
              <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {completedItems.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onSelectItem(item)}
                      className="w-full text-right px-4 sm:px-5 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer text-sm"
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span className="text-slate-500 dark:text-slate-400 line-through truncate">
                          {item.title}
                        </span>
                        {item.number !== null && (
                          <span dir="ltr" className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                            #{item.number}
                          </span>
                        )}
                      </div>
                      <span dir="ltr" className="font-mono text-xs text-slate-500 shrink-0">
                        {item.repoName}
                      </span>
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
