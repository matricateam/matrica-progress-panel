import { CheckCircle2, ChevronDown } from 'lucide-react';
import type { PersonInfo, TrackedItem } from '../types';
import { formatRepoRef } from '../utils/formatters';
import type { DensityMode } from '../utils/itemMeta';
import { IssueCardRow, type PrChipLink } from './IssueCardRow';
import { PersonAvatar } from './PersonAvatar';

interface WaitingForViewProps {
  items: TrackedItem[];
  density: DensityMode;
  currentMeId: string | null;
  collapsedGroups: Set<string>;
  onToggleGroup: (groupKey: string) => void;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
  onToggleFocusPerson: (personId: string) => void;
  selectedPersonId: string | null;
}

interface WaitingGroup {
  person: PersonInfo;
  ownWorkWaiting: TrackedItem[];
  reviewedWaitingOnAuthor: TrackedItem[];
}

function getRoleNoteForPerson(
  item: TrackedItem,
  person: PersonInfo,
  isCurrentMe: boolean,
): string {
  const name = person.displayName;
  const isMentioner = Boolean(
    item.activeMentions?.some((m) => m.mentionedBy?.id === person.id),
  );
  const isReviewerWhoActed = item.requestedBy.some((p) => p.id === person.id);
  if (isReviewerWhoActed) {
    if (item.pendingKind === 'ready_to_merge') {
      return isCurrentMe ? 'شما Approve کردید' : `تایید (Approve) توسط ${name}`;
    }
    if (item.pendingKind === 'changes_requested') {
      return isCurrentMe ? 'شما درخواست اصلاح دادید' : `درخواست اصلاح توسط ${name}`;
    }
    if (item.pendingKind === 'commented_awaiting_author') {
      return isCurrentMe ? 'شما کامنت گذاشتید' : `کامنت توسط ${name}`;
    }
    if (item.pendingKind === 'mentioned_awaiting_response') {
      return isCurrentMe ? 'شما منشن کردید' : `منشن توسط ${name}`;
    }
  }
  if (isMentioner) {
    return isCurrentMe ? 'شما منشن کردید' : `منشن توسط ${name}`;
  }
  const openPr = item.linkedPrs.find((p) => p.state === 'OPEN');
  if (openPr?.author?.id === person.id) {
    return isCurrentMe ? `PR #${openPr.number} شما` : `PR #${openPr.number} از ${name}`;
  }
  if (item.assignees.some((a) => a.id === person.id)) {
    return isCurrentMe ? 'ایشوی شما' : `ایشوی ${name}`;
  }
  if (item.author?.id === person.id) {
    return isCurrentMe ? 'ایجادشده توسط شما' : `ایجادشده توسط ${name}`;
  }
  return 'منتظر نتیجه';
}

function WaitingItemRow({
  item,
  person,
  isCurrentMe,
  density,
  onSelectItem,
  onSelectItemById,
}: {
  item: TrackedItem;
  person: PersonInfo;
  isCurrentMe: boolean;
  density: DensityMode;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
}) {
  const openPr = item.linkedPrs.find((p) => p.state === 'OPEN') || item.linkedPrs[0];
  const roleNote = getRoleNoteForPerson(item, person, isCurrentMe);
  const isCompact = density === 'compact';

  const prLinks: PrChipLink[] =
    openPr && item.kind !== 'pull_request'
      ? [
          {
            key: `${(openPr.repoName || item.repoName).toLowerCase()}#${openPr.number}`,
            label: formatRepoRef(openPr.repoName, item.repoName, openPr.number, 'pull_request'),
            url: openPr.url,
            title: openPr.title,
          },
        ]
      : [];

  const firstExternalPerson =
    item.waitingOn.length === 0
      ? (item.externalWaitingOn ?? []).find((e) => e.person)?.person
      : null;

  const endAccessory =
    item.waitingOn.length > 0 ? (
      <div className="hidden sm:flex items-center gap-1.5" title="شخصی که باید اقدام کند">
        <PersonAvatar person={item.waitingOn[0]} size="xs" />
        <span className="text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
          {item.waitingOn[0].displayName}
          {item.waitingOn.length > 1 ? ` +${item.waitingOn.length - 1}` : ''}
        </span>
      </div>
    ) : firstExternalPerson ? (
      <div
        className="hidden sm:flex items-center gap-1.5"
        title="شخصی که باید در پیش‌نیازهای مرتبط اقدام کند"
      >
        <PersonAvatar person={firstExternalPerson} size="xs" />
        <div className="leading-tight">
          <div className="text-xs font-medium text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
            {firstExternalPerson.displayName}
          </div>
          <div className="text-[10px] text-slate-400 whitespace-nowrap">در پیش‌نیاز</div>
        </div>
      </div>
    ) : null;

  return (
    <IssueCardRow
      item={item}
      prLinks={prLinks}
      density={density}
      endAccessory={endAccessory}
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
          <span aria-hidden="true">·</span>
          <span className="text-slate-600 dark:text-slate-300 font-medium">{roleNote}</span>
          {!isCompact && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-slate-700 dark:text-slate-200 truncate max-w-md">
                {item.requesterContext ||
                  (item.waitingOn.length > 0
                    ? `منتظر اقدام ${item.waitingOn.map((p) => p.displayName).join('، ')}`
                    : 'منتظر تعیین مسئول / Reviewer')}
              </span>
            </>
          )}
        </>
      }
    />
  );
}

export function WaitingForView({
  items,
  density,
  currentMeId,
  collapsedGroups,
  onToggleGroup,
  onSelectItem,
  onSelectItemById,
  onToggleFocusPerson,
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
    if (currentMeId) {
      if (a.person.id === currentMeId && b.person.id !== currentMeId) return -1;
      if (b.person.id === currentMeId && a.person.id !== currentMeId) return 1;
    }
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
    <div className="space-y-5">
      <div className="px-1 text-xs text-slate-500 dark:text-slate-400">
        این نما مشخص می‌کند{' '}
        <strong className="font-semibold text-slate-800 dark:text-slate-200">
          هر صاحب ایشو/PR منتظر چه کسی است
        </strong>{' '}
        و{' '}
        <strong className="font-semibold text-slate-800 dark:text-slate-200">
          هر ریویوئر پس از کامنت یا Approve منتظر اقدام بعدی کدام ایجادکننده PR است
        </strong>
        .
      </div>

      {groups.map((group) => {
        const total = group.ownWorkWaiting.length + group.reviewedWaitingOnAuthor.length;
        const hasBoth =
          group.ownWorkWaiting.length > 0 && group.reviewedWaitingOnAuthor.length > 0;
        const groupId = `waiting:${group.person.id}`;
        const isCollapsed = collapsedGroups.has(groupId);
        const isMe = currentMeId === group.person.id;
        const isFocused = selectedPersonId === group.person.id;

        return (
          <section
            key={group.person.id}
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
                {group.ownWorkWaiting.length > 0 && (
                  <div>
                    {hasBoth && (
                      <div className="px-4 sm:px-5 py-2 text-xs font-semibold text-amber-800 dark:text-amber-400 bg-amber-50/40 dark:bg-amber-950/20 border-b border-slate-200/80 dark:border-slate-800/80">
                        ایشوها و PRهای بازشده منتظر اقدام دیگران ({group.ownWorkWaiting.length})
                      </div>
                    )}
                    <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                      {group.ownWorkWaiting.map((item) => (
                        <WaitingItemRow
                          key={`${group.person.id}-own-${item.id}`}
                          item={item}
                          person={group.person}
                          isCurrentMe={isMe}
                          density={density}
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
                      <div className="px-4 sm:px-5 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20 border-b border-slate-200/80 dark:border-slate-800/80">
                        پس از کامنت، منشن یا Approve منتظر اقدام بعدی ({group.reviewedWaitingOnAuthor.length})
                      </div>
                    )}
                    <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                      {group.reviewedWaitingOnAuthor.map((item) => (
                        <WaitingItemRow
                          key={`${group.person.id}-rev-${item.id}`}
                          item={item}
                          person={group.person}
                          isCurrentMe={isMe}
                          density={density}
                          onSelectItem={onSelectItem}
                          onSelectItemById={onSelectItemById}
                        />
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
