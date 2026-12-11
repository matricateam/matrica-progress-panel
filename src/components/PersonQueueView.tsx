import { ArrowUpLeft, ChevronLeft, GitPullRequest, Layers, Users } from 'lucide-react';
import type { PersonInfo, TrackedItem } from '../types';
import {
  PENDING_KIND_META,
  formatRelativePersianTime,
  formatShortDuration,
  getWaitingAgeHours,
  isSafeExternalUrl,
} from '../utils/formatters';
import { PersonAvatar } from './PersonAvatar';
import { TaskPrerequisitesInline } from './TaskPrerequisitesInline';

interface PersonQueueViewProps {
  items: TrackedItem[];
  allPendingItems: TrackedItem[];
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
  onSelectItem,
  onSelectItemById,
}: {
  item: TrackedItem;
  currentPersonId?: string;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
}) {
  const meta = PENDING_KIND_META[item.pendingKind];
  const openPr = item.linkedPrs.find((p) => p.state === 'OPEN') || item.linkedPrs[0];
  const ageHours = getWaitingAgeHours(item.waitingSince);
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
            <span aria-hidden="true">·</span>
            <span>{item.waitingSummary}</span>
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

          <TaskPrerequisitesInline
            prerequisites={item.prerequisites}
            currentRepoName={item.repoName}
            onInspectLinkedItem={onSelectItemById}
          />
        </div>

        <div className="flex items-center gap-4 shrink-0">
          {openPr && item.kind !== 'pull_request' && isSafeExternalUrl(openPr.url) && (
            <a
              href={openPr.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="hidden md:inline-flex items-center gap-1 font-mono text-xs text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors tabular-nums whitespace-nowrap"
              title={openPr.title}
            >
              <GitPullRequest className="w-3.5 h-3.5" />
              <span dir="ltr">PR #{openPr.number}</span>
            </a>
          )}

          <div
            className={`font-mono text-xs tabular-nums whitespace-nowrap ${
              isStale
                ? 'text-rose-600 dark:text-rose-400 font-medium'
                : 'text-slate-500 dark:text-slate-400'
            }`}
            title={formatRelativePersianTime(item.waitingSince)}
          >
            {formatShortDuration(item.waitingSince)}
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
  const activeUnassignedItems: TrackedItem[] = [];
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

    if (item.waitingOn.length === 0) {
      activeUnassignedItems.push(item);
      continue;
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
      if (item.pendingCategory === 'code_review') {
        group.reviewItems.push(item);
      } else if (item.pendingCategory === 'implementation') {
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
