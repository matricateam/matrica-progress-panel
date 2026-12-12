import { ArrowUpLeft, CheckCircle2, Clock, GitPullRequest } from 'lucide-react';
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

interface WaitingForViewProps {
  items: TrackedItem[];
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
  onFocusPerson: (personId: string) => void;
  selectedPersonId: string | null;
}

interface WaitingGroup {
  person: PersonInfo;
  ownWorkWaiting: TrackedItem[];
  reviewedWaitingOnAuthor: TrackedItem[];
}

function getRoleNoteForPerson(item: TrackedItem, personId: string): string {
  const isMentioner = Boolean(
    item.activeMentions?.some((m) => m.mentionedBy?.id === personId),
  );
  const isReviewerWhoActed = item.requestedBy.some((p) => p.id === personId);
  if (isReviewerWhoActed) {
    if (item.pendingKind === 'ready_to_merge') return 'شما Approve کردید';
    if (item.pendingKind === 'changes_requested') return 'شما درخواست اصلاح دادید';
    if (item.pendingKind === 'commented_awaiting_author') return 'شما کامنت گذاشتید';
    if (item.pendingKind === 'mentioned_awaiting_response') return 'شما منشن کردید';
  }
  if (isMentioner) return 'شما منشن کردید';
  const openPr = item.linkedPrs.find((p) => p.state === 'OPEN');
  if (openPr?.author?.id === personId) return `PR #${openPr.number} شما`;
  if (item.assignees.some((a) => a.id === personId)) return 'ایشوی شما';
  if (item.author?.id === personId) return 'صاحب ایشو';
  return 'منتظر نتیجه';
}

function WaitingItemRow({
  item,
  personId,
  onSelectItem,
  onSelectItemById,
}: {
  item: TrackedItem;
  personId: string;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
}) {
  const meta = PENDING_KIND_META[item.pendingKind];
  const openPr = item.linkedPrs.find((p) => p.state === 'OPEN') || item.linkedPrs[0];
  const isStale =
    item.pendingCategory !== 'backlog' && getWaitingAgeHours(item.waitingSince) >= 48;
  const roleNote = getRoleNoteForPerson(item, personId);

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
                className="font-mono text-xs text-slate-400 tabular-nums shrink-0"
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
            <span className="text-slate-600 dark:text-slate-300 font-medium">{roleNote}</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-700 dark:text-slate-200">
              {item.requesterContext ||
                (item.waitingOn.length > 0
                  ? `منتظر اقدام ${item.waitingOn.map((p) => p.displayName).join('، ')}`
                  : 'منتظر تعیین مسئول / Reviewer')}
            </span>
            {openPr && item.kind !== 'pull_request' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <GitPullRequest className="w-3 h-3" />
                  <span dir="ltr">
                    {formatRepoRef(openPr.repoName, item.repoName, openPr.number, 'pull_request')}
                  </span>
                </span>
              </>
            )}
          </div>

          <ExternalWaitingTrace
            entries={item.externalWaitingOn ?? []}
            currentRepoName={item.repoName}
            onSelectItemById={onSelectItemById}
          />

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

        <div className="flex items-center gap-4 shrink-0">
          {item.waitingOn.length > 0 ? (
            <div className="hidden sm:flex items-center gap-1.5" title="شخصی که باید اقدام کند">
              <PersonAvatar person={item.waitingOn[0]} size="xs" />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                {item.waitingOn[0].displayName}
                {item.waitingOn.length > 1 ? ` +${item.waitingOn.length - 1}` : ''}
              </span>
            </div>
          ) : (() => {
            const firstExternalPerson = (item.externalWaitingOn ?? []).find((e) => e.person)?.person;
            if (!firstExternalPerson) return null;
            return (
              <div
                className="hidden sm:flex items-center gap-1.5"
                title="شخصی که باید در پیش‌نیازهای مرتبط اقدام کند"
              >
                <PersonAvatar person={firstExternalPerson} size="xs" />
                <div className="leading-tight">
                  <div className="text-xs font-medium text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
                    {firstExternalPerson.displayName}
                  </div>
                  <div className="text-[10px] text-slate-400 whitespace-nowrap">
                    در پیش‌نیاز
                  </div>
                </div>
              </div>
            );
          })()}

          <div
            className={`inline-flex items-center gap-1 font-mono text-xs tabular-nums whitespace-nowrap ${
              isStale
                ? 'text-rose-600 dark:text-rose-400 font-medium'
                : 'text-slate-500 dark:text-slate-400'
            }`}
            title={formatRelativePersianTime(item.waitingSince)}
          >
            <Clock className="w-3 h-3" />
            <span>{formatShortDuration(item.waitingSince)}</span>
          </div>

          {isSafeExternalUrl(item.url) && (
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
          )}
        </div>
      </div>
    </li>
  );
}

export function WaitingForView({
  items,
  onSelectItem,
  onSelectItemById,
  onFocusPerson,
  selectedPersonId,
}: WaitingForViewProps) {
  const groupMap = new Map<string, WaitingGroup>();

  for (const item of items) {
    if (item.pendingKind === 'completed') continue;

    for (const requester of item.requestersWaiting) {
      if (selectedPersonId && requester.id !== selectedPersonId) continue;

      let group = groupMap.get(requester.id);
      if (!group) {
        group = {
          person: requester,
          ownWorkWaiting: [],
          reviewedWaitingOnAuthor: [],
        };
        groupMap.set(requester.id, group);
      }

      const actedAsReviewer =
        (item.requestedBy.some((r) => r.id === requester.id) &&
          (item.pendingKind === 'ready_to_merge' ||
            item.pendingKind === 'changes_requested' ||
            item.pendingKind === 'commented_awaiting_author' ||
            item.pendingKind === 'mentioned_awaiting_response')) ||
        Boolean(item.activeMentions?.some((m) => m.mentionedBy?.id === requester.id));

      if (actedAsReviewer) {
        group.reviewedWaitingOnAuthor.push(item);
      } else {
        group.ownWorkWaiting.push(item);
      }
    }
  }

  const groups = Array.from(groupMap.values()).sort((a, b) => {
    const totalA = a.ownWorkWaiting.length + a.reviewedWaitingOnAuthor.length;
    const totalB = b.ownWorkWaiting.length + b.reviewedWaitingOnAuthor.length;
    if (totalB !== totalA) return totalB - totalA;
    return a.person.displayName.localeCompare(b.person.displayName);
  });

  if (groups.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl py-16 px-6 text-center space-y-3">
        <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          هیچ فردی منتظر اقدام شخص دیگری نیست
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          در حال حاضر مطابق فیلتر فعلی، موردی وجود ندارد که صاحب ایشو/PR یا ریویوئر منتظر گام بعدی فرد دیگری باشد.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="px-1 text-xs text-slate-500 dark:text-slate-400">
        این نما مشخص می‌کند <strong className="font-semibold text-slate-800 dark:text-slate-200">هر صاحب ایشو/PR منتظر چه کسی است</strong> و <strong className="font-semibold text-slate-800 dark:text-slate-200">هر ریویور پس از کامنت یا Approve منتظر اقدام بعدی کدام ایجادکننده PR است</strong>.
      </div>

      {groups.map((group) => {
        const total = group.ownWorkWaiting.length + group.reviewedWaitingOnAuthor.length;
        const hasBoth =
          group.ownWorkWaiting.length > 0 && group.reviewedWaitingOnAuthor.length > 0;

        return (
          <section
            key={group.person.id}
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
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      منتظر انجام {total} مورد است
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex-wrap">
                    {group.ownWorkWaiting.length > 0 && (
                      <span className="text-amber-700 dark:text-amber-400 font-medium">
                        {group.ownWorkWaiting.length} ایشو / PR بازشده منتظر دیگران
                      </span>
                    )}
                    {hasBoth && <span aria-hidden="true">·</span>}
                    {group.reviewedWaitingOnAuthor.length > 0 && (
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                        {group.reviewedWaitingOnAuthor.length} مورد پس از کامنت، منشن یا Approve منتظر اقدام بعدی
                      </span>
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
                  فیلتر روی این فرد
                </button>
              )}
            </div>

            {group.ownWorkWaiting.length > 0 && (
              <div>
                {hasBoth && (
                  <div className="px-5 py-2 text-xs font-semibold text-amber-800 dark:text-amber-400 bg-amber-50/40 dark:bg-amber-950/20 border-b border-slate-200/80 dark:border-slate-800/80">
                    ایشوها و PRهای بازشده منتظر اقدام دیگران ({group.ownWorkWaiting.length})
                  </div>
                )}
                <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                  {group.ownWorkWaiting.map((item) => (
                    <WaitingItemRow
                      key={`${group.person.id}-own-${item.id}`}
                      item={item}
                      personId={group.person.id}
                      onSelectItem={onSelectItem}
                      onSelectItemById={onSelectItemById}
                    />
                  ))}
                </ul>
              </div>
            )}

            {group.reviewedWaitingOnAuthor.length > 0 && (
              <div
                className={
                  group.ownWorkWaiting.length > 0
                    ? 'border-t border-slate-200 dark:border-slate-800'
                    : ''
                }
              >
                {hasBoth && (
                  <div className="px-5 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20 border-b border-slate-200/80 dark:border-slate-800/80">
                    پس از کامنت، منشن یا Approve منتظر اقدام بعدی ({group.reviewedWaitingOnAuthor.length})
                  </div>
                )}
                <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                  {group.reviewedWaitingOnAuthor.map((item) => (
                    <WaitingItemRow
                      key={`${group.person.id}-rev-${item.id}`}
                      item={item}
                      personId={group.person.id}
                      onSelectItem={onSelectItem}
                      onSelectItemById={onSelectItemById}
                    />
                  ))}
                </ul>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
