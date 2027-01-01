import { ArrowUpLeft, CheckCircle2, ChevronDown, FolderGit2 } from 'lucide-react';
import type { DownstreamImpactSummary, PersonInfo, ProjectRepo, TrackedItem } from '../types';
import { formatRepoRef, isSafeExternalUrl, resolveShortRepoName } from '../utils/formatters';
import type { DensityMode } from '../utils/itemMeta';
import { IssueCardRow, type PrChipLink } from './IssueCardRow';
import { PersonAvatar } from './PersonAvatar';

interface RepoMatrixViewProps {
  repositories: ProjectRepo[];
  shortRepoNames: Map<string, string>;
  items: TrackedItem[];
  itemsById?: ReadonlyMap<string, TrackedItem>;
  downstreamImpactByItemId?: ReadonlyMap<string, DownstreamImpactSummary>;
  density: DensityMode;
  collapsedGroups: Set<string>;
  onToggleGroup: (groupKey: string) => void;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
  onSelectRepo: (repoId: string) => void;
}

export function RepoMatrixView({
  repositories,
  shortRepoNames,
  items,
  itemsById,
  downstreamImpactByItemId,
  density,
  collapsedGroups,
  onToggleGroup,
  onSelectItem,
  onSelectItemById,
  onSelectRepo,
}: RepoMatrixViewProps) {
  const itemsByRepo = new Map<string, TrackedItem[]>();
  for (const item of items) {
    const list = itemsByRepo.get(item.repoId) || [];
    list.push(item);
    itemsByRepo.set(item.repoId, list);
  }

  return (
    <div className="space-y-4">
      {repositories.map((repo) => {
        const repoItems = itemsByRepo.get(repo.id) || [];
        const groupId = `repo:${repo.id}`;
        const isCollapsed = collapsedGroups.has(groupId);
        const totalRepoItems = repo.pendingCount + repo.backlogCount + repo.completedCount;
        const pct =
          totalRepoItems > 0 ? Math.round((repo.completedCount / totalRepoItems) * 100) : 0;
        const shortLabel = resolveShortRepoName(repo.name, shortRepoNames);

        return (
          <section
            key={repo.id}
            className="mp-panel rounded-[12px] overflow-hidden"
          >
            <div
              className={`px-4 sm:px-5 py-3 bg-[var(--surface-elevated)]/70 flex items-center justify-between gap-4 flex-wrap ${
                !isCollapsed ? 'border-b border-[var(--border-subtle)]' : ''
              }`}
            >
              <div className="min-w-0 flex items-center gap-2.5 flex-1">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? `باز کردن ریپو ${repo.name}` : `بستن ریپو ${repo.name}`}
                  className="p-1 -ms-1 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <FolderGit2 className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2.5 flex-wrap">
                    <h2
                      title={repo.name}
                      className="text-[15.5px] font-[650] font-mono text-[var(--text-primary)] truncate max-w-full"
                    >
                      <bdi dir="ltr">{shortLabel}</bdi>
                    </h2>
                    {shortLabel.toLowerCase() !== repo.name.toLowerCase() && (
                      <bdi
                        dir="ltr"
                        className="hidden sm:inline font-mono text-[11px] text-[var(--text-faint)] truncate"
                      >
                        {repo.name}
                      </bdi>
                    )}
                    {repo.primaryLanguage && (
                      <span className="text-[11.5px] text-[var(--text-muted)]">
                        {repo.primaryLanguage.name}
                      </span>
                    )}
                    {totalRepoItems > 0 && (
                      <bdi
                        dir="ltr"
                        className="font-mono text-[11.5px] tabular-nums sem-text-emerald font-medium"
                      >
                        {pct}% ({repo.completedCount}/{totalRepoItems})
                      </bdi>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)] mt-0.5 tabular-nums flex-wrap">
                    <span className="text-[var(--text-secondary)]">{repo.pendingCount} فعال</span>
                    {repo.reviewCount > 0 && (
                      <>
                        <span aria-hidden="true" className="text-[var(--text-faint)]">·</span>
                        <span className="sem-text-amber font-medium">
                          {repo.reviewCount} <bdi dir="ltr">Code Review</bdi>
                        </span>
                      </>
                    )}
                    {repo.implementationCount > 0 && (
                      <>
                        <span aria-hidden="true" className="text-[var(--text-faint)]">·</span>
                        <span className="text-[var(--text-secondary)]">
                          {repo.implementationCount} پیاده‌سازی
                        </span>
                      </>
                    )}
                    {repo.backlogCount > 0 && (
                      <>
                        <span aria-hidden="true" className="text-[var(--text-faint)]">·</span>
                        <span>{repo.backlogCount} بک‌لاگ/مسدود</span>
                      </>
                    )}
                    {repo.completedCount > 0 && (
                      <>
                        <span aria-hidden="true" className="text-[var(--text-faint)]">·</span>
                        <span>{repo.completedCount} انجام‌شده</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectRepo(repo.id)}
                  className="px-2.5 py-1 rounded-[7px] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-transparent hover:border-[var(--border-subtle)] transition-colors duration-150 whitespace-nowrap cursor-pointer"
                >
                  فیلتر روی این ریپو
                </button>
                {isSafeExternalUrl(repo.url) && (
                  <a
                    href={repo.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`باز کردن ریپازیتوری ${repo.name} در گیتهاب`}
                    className="p-1.5 rounded-[7px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-hover)] transition-colors duration-150"
                  >
                    <ArrowUpLeft className="w-4 h-4" />
                  </a>
                )}
              </div>
            </div>

            {!isCollapsed &&
              (repoItems.length === 0 ? (
                <div className="px-5 py-5 flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
                  <CheckCircle2 className="w-4 h-4 sem-text-emerald shrink-0" />
                  <span>در حال حاضر هیچ مورد در انتظاری مطابق فیلتر فعلی در این ریپازیتوری وجود ندارد.</span>
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {repoItems.map((item) => {
                    const openPr =
                      item.linkedPrs.find((p) => p.state === 'OPEN') || item.linkedPrs[0];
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

                    const uniqueExtPeople: PersonInfo[] = [];
                    const seen = new Set<string>();
                    for (const ext of item.externalWaitingOn ?? []) {
                      if (ext.person && !seen.has(ext.person.id)) {
                        seen.add(ext.person.id);
                        uniqueExtPeople.push(ext.person);
                      }
                    }

                    const endAccessory =
                      item.waitingOn.length > 0 ? (
                        <div className="flex items-center gap-1.5">
                          {item.waitingOn.slice(0, 2).map((person) => (
                            <div key={person.id} className="flex items-center gap-1.5">
                              <PersonAvatar person={person} size="xs" />
                              <span className="text-[12px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
                                {person.displayName}
                              </span>
                            </div>
                          ))}
                          {item.waitingOn.length > 2 && (
                            <bdi dir="ltr" className="font-mono text-xs text-[var(--text-muted)] tabular-nums">
                              +{item.waitingOn.length - 2}
                            </bdi>
                          )}
                        </div>
                      ) : item.pendingKind === 'waiting_on_external' &&
                        uniqueExtPeople.length > 0 ? (
                        <div
                          className="flex items-center gap-1.5"
                          title="منتظر اقدام در ایشوها یا PRهای دیگر"
                        >
                          {uniqueExtPeople.slice(0, 2).map((person) => (
                            <div key={person.id} className="flex items-center gap-1.5">
                              <PersonAvatar person={person} size="xs" />
                              <span className="text-[12px] font-medium sem-text-violet whitespace-nowrap">
                                {person.displayName}
                              </span>
                            </div>
                          ))}
                          {uniqueExtPeople.length > 2 && (
                            <bdi dir="ltr" className="font-mono text-xs sem-text-violet tabular-nums">
                              +{uniqueExtPeople.length - 2}
                            </bdi>
                          )}
                        </div>
                      ) : (
                        <span className="text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                          {item.pendingKind === 'backlog'
                            ? 'بک‌لاگ'
                            : item.pendingKind === 'blocked'
                              ? 'مسدود'
                              : item.pendingKind === 'completed'
                                ? 'انجام‌شده'
                                : 'بدون مسئول'}
                        </span>
                      );

                    return (
                      <IssueCardRow
                        key={item.id}
                        item={item}
                        prLinks={prLinks}
                        shortRepoNames={shortRepoNames}
                        hideRepoInMeta
                        density={density}
                        itemsById={itemsById}
                        downstreamImpact={downstreamImpactByItemId?.get(item.id) ?? null}
                        endAccessory={endAccessory}
                        onSelectItem={onSelectItem}
                        onSelectItemById={onSelectItemById}
                        metadataRow={
                          density === 'detailed' &&
                          !(
                            item.pendingKind === 'waiting_on_external' &&
                            (item.externalWaitingOn ?? []).length > 0
                          ) ? (
                            <span className="truncate max-w-xl">{item.waitingSummary}</span>
                          ) : undefined
                        }
                      />
                    );
                  })}
                </ul>
              ))}
          </section>
        );
      })}
    </div>
  );
}
