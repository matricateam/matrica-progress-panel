import { ArrowUpLeft, ChevronLeft, GitPullRequest, Layers, Link2, Users } from 'lucide-react';
import type { PersonInfo, TrackedItem } from '../types';
import {
  PENDING_KIND_META,
  formatRelativePersianTime,
  formatRepoRef,
  formatShortDuration,
  getWaitingAgeHours,
  isSafeExternalUrl,
} from '../utils/formatters';
import { PersonAvatar } from './PersonAvatar';
import { TaskPrerequisitesInline } from './TaskPrerequisitesInline';
import {
  ExternalWaitingTrace,
  filterPrerequisitesNotInExternal,
} from './ExternalWaitingTrace';

interface PersonQueueViewProps {
  items: TrackedItem[];
  allPendingItems: TrackedItem[];
  externalDependentItems?: TrackedItem[];
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
  onFocusPerson: (personId: string) => void;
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

function ItemRow({
  item,
  currentPersonId,
  highlightPersonId,
  onSelectItem,
  onSelectItemById,
}: {
  item: TrackedItem;
  currentPersonId?: string;
  highlightPersonId?: string | null;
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

  const prLinks: Array<{ key: string; label: string; url: string | null; title: string }> = [];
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
  const ageHours = getWaitingAgeHours(waitingSince);
  const isStale =
    item.pendingCategory !== 'backlog' &&
    item.pendingCategory !== 'completed' &&
    ageHours >= 48;
  const coWaiting = currentPersonId
    ? item.waitingOn.filter((p) => p.id !== currentPersonId)
    : [];

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelectItem(item)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectItem(item);
          }
        }}
        className="group px-5 py-3.5 flex items-start sm:items-center justify-between gap-4 hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className={`text-xs font-semibold whitespace-nowrap ${meta.textClass}`}>
              {meta.shortLabel}
              {extraShortLabels.length > 0 ? ` + ${extraShortLabels.join('، ')}` : ''}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              /
            </span>
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors break-words">
              {item.title}
            </span>
            {item.number !== null && (
              <span
                dir="ltr"
                className="font-mono text-xs text-slate-400 dark:text-slate-500 tabular-nums shrink-0"
              >
                {item.kind === 'pull_request' ? `PR #${item.number}` : `#${item.number}`}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400">
            <span
              dir="ltr"
              className="font-mono text-slate-700 dark:text-slate-300 font-medium"
            >
              {item.repoName}
            </span>
            {!(effectiveKind === 'waiting_on_external' && (item.externalWaitingOn ?? []).length > 0) && (
              <>
                <span aria-hidden="true">·</span>
                <span>{summaryText}</span>
              </>
            )}
            {item.requestersWaiting.length > 0 && item.pendingKind !== 'backlog' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-600 dark:text-slate-300">
                  شخص منتظر: {item.requestersWaiting.map((r) => r.displayName).join('، ')}
                </span>
              </>
            )}
            {coWaiting.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>همراه با {coWaiting.map((c) => c.displayName).join('، ')}</span>
              </>
            )}
          </div>

          <ExternalWaitingTrace
            entries={item.externalWaitingOn ?? []}
            currentRepoName={item.repoName}
            highlightPersonId={highlightPersonId}
            onSelectItemById={onSelectItemById}
          />

          {(item.blockingItems ?? []).length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
              <span>مورد انتظار برای:</span>
              {item.blockingItems!.slice(0, 3).map((dep) => {
                const depRef = formatRepoRef(dep.repoName, item.repoName, dep.number, dep.kind);
                return onSelectItemById ? (
                  <button
                    key={dep.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectItemById(dep.id);
                    }}
                    dir="ltr"
                    className="font-mono text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 underline underline-offset-2 cursor-pointer"
                    title={dep.title}
                  >
                    {depRef || dep.title}
                  </button>
                ) : (
                  <span key={dep.id} dir="ltr" className="font-mono text-slate-700 dark:text-slate-300">
                    {depRef || dep.title}
                  </span>
                );
              })}
              {item.blockingItems!.length > 3 && (
                <span className="font-mono tabular-nums">+{item.blockingItems!.length - 3}</span>
              )}
            </div>
          )}

          <TaskPrerequisitesInline
            prerequisites={filterPrerequisitesNotInExternal(
              item.prerequisites,
              item.externalWaitingOn ?? [],
              item.repoName,
            )}
            currentRepoName={item.repoName}
            hideWhenEmpty={(item.externalWaitingOn ?? []).length > 0}
            onInspectLinkedItem={onSelectItemById}
          />
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {prLinks.length > 0 && item.kind !== 'pull_request' && (
            <div className="hidden md:flex items-center gap-2">
              {prLinks.slice(0, 2).map((pr) =>
                isSafeExternalUrl(pr.url) ? (
                  <a
                    key={pr.key}
                    href={pr.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 font-mono text-xs text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors tabular-nums whitespace-nowrap"
                    title={pr.title}
                  >
                    <GitPullRequest className="w-3.5 h-3.5" />
                    <span dir="ltr">{pr.label}</span>
                  </a>
                ) : (
                  <span
                    key={pr.key}
                    className="inline-flex items-center gap-1 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap"
                    title={pr.title}
                  >
                    <GitPullRequest className="w-3.5 h-3.5" />
                    <span dir="ltr">{pr.label}</span>
                  </span>
                ),
              )}
              {prLinks.length > 2 && (
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  +{prLinks.length - 2}
                </span>
              )}
            </div>
          )}

          <div
            className={`font-mono text-xs tabular-nums whitespace-nowrap ${
              isStale
                ? 'text-rose-600 dark:text-rose-400 font-medium'
                : 'text-slate-500 dark:text-slate-400'
            }`}
            title={formatRelativePersianTime(waitingSince)}
          >
            {formatShortDuration(waitingSince)}
          </div>

          {isSafeExternalUrl(item.url) ? (
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              aria-label={`باز کردن ${item.title} در گیتهاب`}
              className="p-1.5 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            >
              <ArrowUpLeft className="w-4 h-4" />
            </a>
          ) : (
            <ChevronLeft className="w-4 h-4 text-slate-400" />
          )}
        </div>
      </div>
    </li>
  );
}

export function PersonQueueView({
  items,
  allPendingItems,
  externalDependentItems = [],
  onSelectItem,
  onSelectItemById,
  onFocusPerson,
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

  const personGroups = Array.from(groupMap.values()).sort((a, b) => {
    const totalA = a.reviewItems.length + a.implementationItems.length + a.otherItems.length;
    const totalB = b.reviewItems.length + b.implementationItems.length + b.otherItems.length;
    if (totalB !== totalA) return totalB - totalA;
    return a.person.displayName.localeCompare(b.person.displayName);
  });

  return (
    <div className="space-y-6">
      <div className="px-1 text-xs text-slate-500 dark:text-slate-400">
        این نما نشان می‌دهد <strong className="font-semibold text-slate-800 dark:text-slate-200">چه موارد و ایشوهایی الان منتظر اقدام هر عضو تیم هستند</strong> (پیاده‌سازی، اصلاح کد، Code Review، Merge و منشن در کامنت).
      </div>

      {personGroups.map((group) => {
        const totalCount =
          group.reviewItems.length + group.implementationItems.length + group.otherItems.length;
        const hasBothBuckets =
          group.reviewItems.length > 0 && group.implementationItems.length > 0;
        const waitingOnOthersCount = waitingForCountByPerson.get(group.person.id) || 0;

        return (
          <section
            key={group.key}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
          >
            <div className="px-5 py-4 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex-wrap">
              <div className="flex items-center gap-3 min-w-0">
                <PersonAvatar person={group.person} size="md" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {group.person.displayName}
                    </h2>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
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
                          خودش منتظر {waitingOnOthersCount} مورد دیگر است
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {!selectedPersonId && (
                <button
                  type="button"
                  onClick={() => onFocusPerson(group.person.id)}
                  className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  فقط موارد این فرد
                </button>
              )}
            </div>

            {group.reviewItems.length > 0 && (
              <div>
                {hasBothBuckets && (
                  <div className="px-5 py-2 text-xs font-semibold text-amber-800 dark:text-amber-400 bg-amber-50/40 dark:bg-amber-950/20 border-b border-slate-200/80 dark:border-slate-800/80">
                    منتظر Code Review و Merge ({group.reviewItems.length})
                  </div>
                )}
                <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                  {group.reviewItems.map((item) => (
                    <ItemRow
                      key={`${group.key}-${item.id}`}
                      item={item}
                      currentPersonId={group.person.id}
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
                  <div className="px-5 py-2 text-xs font-semibold text-blue-800 dark:text-blue-400 bg-blue-50/40 dark:bg-blue-950/20 border-b border-slate-200/80 dark:border-slate-800/80">
                    منتظر پیاده‌سازی و اصلاح کد ({group.implementationItems.length})
                  </div>
                )}
                <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                  {group.implementationItems.map((item) => (
                    <ItemRow
                      key={`${group.key}-${item.id}`}
                      item={item}
                      currentPersonId={group.person.id}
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
                  <ItemRow
                    key={`${group.key}-${item.id}`}
                    item={item}
                    currentPersonId={group.person.id}
                    onSelectItem={onSelectItem}
                    onSelectItemById={onSelectItemById}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {selectedPersonId && externalDependentItems.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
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
              <ItemRow
                key={`ext-dep-${item.id}`}
                item={item}
                highlightPersonId={selectedPersonId}
                onSelectItem={onSelectItem}
                onSelectItemById={onSelectItemById}
              />
            ))}
          </ul>
        </section>
      )}

      {!selectedPersonId && externalWaitingItems.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400 border border-indigo-200/80 dark:border-indigo-900/60">
                <Link2 className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  منتظر تکمیل پیش‌نیاز در موارد دیگر
                </h2>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {externalWaitingItems.length} مورد بدون اقدام مستقیم که پیشرفت آن‌ها به تکمیل ایشوها یا PRهای دیگر وابسته است
                </div>
              </div>
            </div>
          </div>
          <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {externalWaitingItems.map((item) => (
              <ItemRow
                key={`ext-wait-${item.id}`}
                item={item}
                onSelectItem={onSelectItem}
                onSelectItemById={onSelectItemById}
              />
            ))}
          </ul>
        </section>
      )}

      {!selectedPersonId && activeUnassignedItems.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200/80 dark:border-amber-900/60">
                <Users className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  نیاز به تعیین Reviewer یا مسئول
                </h2>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {activeUnassignedItems.length} مورد فعال بدون اقدام‌کننده مشخص
                </div>
              </div>
            </div>
          </div>
          <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {activeUnassignedItems.map((item) => (
              <ItemRow
                key={`unassigned-${item.id}`}
                item={item}
                onSelectItem={onSelectItem}
                onSelectItemById={onSelectItemById}
              />
            ))}
          </ul>
        </section>
      )}

      {!selectedPersonId && backlogOrBlockedItems.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="flex items-center gap-2.5 min-w-0">
              <Layers className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                بک‌لاگ و موارد مسدود
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {backlogOrBlockedItems.length} مورد
            </span>
          </div>
          <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {backlogOrBlockedItems.map((item) => (
              <ItemRow
                key={`backlog-${item.id}`}
                item={item}
                onSelectItem={onSelectItem}
                onSelectItemById={onSelectItemById}
              />
            ))}
          </ul>
        </section>
      )}

      {completedItems.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
              موارد تکمیل‌شده
            </h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {completedItems.length} مورد
            </span>
          </div>
          <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {completedItems.map((item) => (
              <li
                key={item.id}
                onClick={() => onSelectItem(item)}
                className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer text-sm"
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  <span className="text-slate-500 dark:text-slate-400 line-through truncate">
                    {item.title}
                  </span>
                  {item.number !== null && (
                    <span dir="ltr" className="font-mono text-xs text-slate-400 tabular-nums">
                      #{item.number}
                    </span>
                  )}
                </div>
                <span dir="ltr" className="font-mono text-xs text-slate-500 shrink-0">
                  {item.repoName}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
