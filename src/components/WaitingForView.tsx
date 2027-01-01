import { CheckCircle2, ChevronDown } from 'lucide-react';
import type { DownstreamImpactSummary, PersonInfo, TrackedItem } from '../types';
import { formatRepoRef } from '../utils/formatters';
import type { DensityMode } from '../utils/itemMeta';
import { IssueCardRow, type PrChipLink } from './IssueCardRow';
import { PersonAvatar } from './PersonAvatar';

interface WaitingForViewProps {
  items: TrackedItem[];
  itemsById?: ReadonlyMap<string, TrackedItem>;
  downstreamImpactByItemId?: ReadonlyMap<string, DownstreamImpactSummary>;
  shortRepoNames: Map<string, string>;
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
      return isCurrentMe ? 'شما Approve کردید' : `Approve توسط ${name}`;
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
  itemsById,
  downstreamImpact,
  shortRepoNames,
  density,
  onSelectItem,
  onSelectItemById,
}: {
  item: TrackedItem;
  person: PersonInfo;
  isCurrentMe: boolean;
  itemsById?: ReadonlyMap<string, TrackedItem>;
  downstreamImpact?: DownstreamImpactSummary | null;
  shortRepoNames: Map<string, string>;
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
            label: formatRepoRef(
              openPr.repoName,
              item.repoName,
              openPr.number,
              'pull_request',
              shortRepoNames,
            ),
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
        <span className="text-[12px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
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
          <div className="text-[12px] font-medium sem-text-violet whitespace-nowrap">
            {firstExternalPerson.displayName}
          </div>
          <div className="text-[10px] text-[var(--text-muted)] whitespace-nowrap">در پیش‌نیاز</div>
        </div>
      </div>
    ) : null;

  return (
    <IssueCardRow
      item={item}
      prLinks={prLinks}
      shortRepoNames={shortRepoNames}
      density={density}
      itemsById={itemsById}
      downstreamImpact={downstreamImpact}
      endAccessory={endAccessory}
      onSelectItem={onSelectItem}
      onSelectItemById={onSelectItemById}
      metadataRow={
        <>
          <span className="text-[var(--text-secondary)] font-medium">{roleNote}</span>
          {!isCompact && (
            <>
              <span aria-hidden="true" className="text-[var(--text-faint)]">
                ·
              </span>
              <span className="text-[var(--text-muted)] truncate max-w-md">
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
  itemsById,
  downstreamImpactByItemId,
  shortRepoNames,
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
      <div className="mp-panel rounded-[12px] py-14 px-6 text-center space-y-2.5">
        <CheckCircle2 className="w-7 h-7 sem-text-emerald mx-auto" />
        <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
          هیچ فردی منتظر اقدام شخص دیگری نیست
        </h2>
        <p className="text-[13px] text-[var(--text-muted)] max-w-md mx-auto">
          در حال حاضر مطابق فیلتر فعلی، موردی وجود ندارد که صاحب ایشو/PR یا ریویوئر منتظر گام بعدی فرد دیگری باشد.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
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
            className={`mp-panel rounded-[12px] overflow-hidden transition-colors duration-150 ${
              isMe ? '!border-[var(--accent-primary-border)]' : ''
            }`}
          >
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
                      منتظر {total} مورد
                    </span>
                    <span aria-hidden="true" className="hidden sm:inline text-[var(--text-faint)]">
                      ·
                    </span>
                    <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-muted)] tabular-nums flex-wrap">
                      {group.ownWorkWaiting.length > 0 && (
                        <span className="sem-text-amber font-medium">
                          {group.ownWorkWaiting.length} کار بازشده
                        </span>
                      )}
                      {hasBoth && (
                        <span aria-hidden="true" className="text-[var(--text-faint)]">
                          ·
                        </span>
                      )}
                      {group.reviewedWaitingOnAuthor.length > 0 && (
                        <span className="sem-text-emerald font-medium">
                          {group.reviewedWaitingOnAuthor.length} پیگیری پس از ریویو/منشن
                        </span>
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
                {group.ownWorkWaiting.length > 0 && (
                  <div>
                    {hasBoth && (
                      <div className="px-4 sm:px-5 py-1.5 text-[11.5px] font-medium sem-text-amber bg-[var(--sem-amber-bg)]/55 border-b border-[var(--border-subtle)]">
                        ایشوها و PRهای بازشده منتظر اقدام دیگران ({group.ownWorkWaiting.length})
                      </div>
                    )}
                    <ul className="divide-y divide-[var(--border-subtle)]">
                      {group.ownWorkWaiting.map((item) => (
                        <WaitingItemRow
                          key={`${group.person.id}-own-${item.id}`}
                          item={item}
                          person={group.person}
                          isCurrentMe={isMe}
                          itemsById={itemsById}
                          downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                          shortRepoNames={shortRepoNames}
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
                        ? 'border-t border-[var(--border-subtle)]'
                        : ''
                    }
                  >
                    {hasBoth && (
                      <div className="px-4 sm:px-5 py-1.5 text-[11.5px] font-medium sem-text-emerald bg-[var(--sem-emerald-bg)]/55 border-b border-[var(--border-subtle)]">
                        پس از کامنت، منشن یا Approve منتظر اقدام بعدی ({group.reviewedWaitingOnAuthor.length})
                      </div>
                    )}
                    <ul className="divide-y divide-[var(--border-subtle)]">
                      {group.reviewedWaitingOnAuthor.map((item) => (
                        <WaitingItemRow
                          key={`${group.person.id}-rev-${item.id}`}
                          item={item}
                          person={group.person}
                          isCurrentMe={isMe}
                          itemsById={itemsById}
                          downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                          shortRepoNames={shortRepoNames}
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
