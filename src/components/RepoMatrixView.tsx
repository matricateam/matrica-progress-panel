import { ArrowUpLeft, CheckCircle2, ChevronDown, FolderGit2 } from 'lucide-react';
import type { PersonInfo, ProjectRepo, TrackedItem } from '../types';
import { formatRepoRef, isSafeExternalUrl } from '../utils/formatters';
import type { DensityMode } from '../utils/itemMeta';
import { IssueCardRow, type PrChipLink } from './IssueCardRow';
import { PersonAvatar } from './PersonAvatar';

interface RepoMatrixViewProps {
  repositories: ProjectRepo[];
  items: TrackedItem[];
  density: DensityMode;
  collapsedGroups: Set<string>;
  onToggleGroup: (groupKey: string) => void;
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
  onSelectRepo: (repoId: string) => void;
}

export function RepoMatrixView({
  repositories,
  items,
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
    <div className="space-y-5">
      {repositories.map((repo) => {
        const repoItems = itemsByRepo.get(repo.id) || [];
        const groupId = `repo:${repo.id}`;
        const isCollapsed = collapsedGroups.has(groupId);
        const totalRepoItems = repo.pendingCount + repo.backlogCount + repo.completedCount;
        const pct =
          totalRepoItems > 0 ? Math.round((repo.completedCount / totalRepoItems) * 100) : 0;

        return (
          <section
            key={repo.id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
          >
            <div
              className={`px-4 sm:px-5 py-3.5 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-between gap-4 flex-wrap ${
                !isCollapsed ? 'border-b border-slate-200 dark:border-slate-800' : ''
              }`}
            >
              <div className="min-w-0 flex items-center gap-3 flex-1">
                <button
                  type="button"
                  onClick={() => onToggleGroup(groupId)}
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? `باز کردن ریپو ${repo.name}` : `بستن ریپو ${repo.name}`}
                  className="p-1 -mr-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      isCollapsed ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                <FolderGit2 className="w-5 h-5 text-slate-500 dark:text-slate-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2
                      dir="ltr"
                      title={repo.name}
                      className="text-sm sm:text-base font-semibold font-mono text-slate-900 dark:text-slate-100 truncate max-w-full"
                    >
                      {repo.name}
                    </h2>
                    {repo.primaryLanguage && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {repo.primaryLanguage.name}
                      </span>
                    )}
                    {totalRepoItems > 0 && (
                      <span
                        dir="ltr"
                        className="font-mono text-[11px] tabular-nums text-emerald-700 dark:text-emerald-400 font-medium"
                      >
                        {pct}% ({repo.completedCount}/{totalRepoItems})
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex-wrap">
                    <span>{repo.pendingCount} مورد فعال</span>
                    {repo.reviewCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 dark:text-amber-400 font-medium">
                          {repo.reviewCount} Code Review
                        </span>
                      </>
                    )}
                    {repo.implementationCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-blue-700 dark:text-blue-400 font-medium">
                          {repo.implementationCount} پیاده‌سازی
                        </span>
                      </>
                    )}
                    {repo.backlogCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{repo.backlogCount} بک‌لاگ/مسدود</span>
                      </>
                    )}
                    {repo.completedCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{repo.completedCount} انجام‌شده</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectRepo(repo.id)}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors whitespace-nowrap cursor-pointer"
                >
                  فیلتر روی این ریپو
                </button>
                {isSafeExternalUrl(repo.url) && (
                  <a
                    href={repo.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`باز کردن ریپازیتوری ${repo.name} در گیتهاب`}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
                  >
                    <ArrowUpLeft className="w-4 h-4" />
                  </a>
                )}
              </div>
            </div>

            {!isCollapsed &&
              (repoItems.length === 0 ? (
                <div className="px-5 py-6 flex items-center gap-2.5 text-sm text-slate-500 dark:text-slate-400">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>در حال حاضر هیچ مورد در انتظاری مطابق فیلتر فعلی در این ریپازیتوری وجود ندارد.</span>
                </div>
              ) : (
                <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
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
                              <span className="text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                                {person.displayName}
                              </span>
                            </div>
                          ))}
                          {item.waitingOn.length > 2 && (
                            <span className="font-mono text-xs text-slate-500 tabular-nums">
                              +{item.waitingOn.length - 2}
                            </span>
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
                              <span className="text-xs font-medium text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
                                {person.displayName}
                              </span>
                            </div>
                          ))}
                          {uniqueExtPeople.length > 2 && (
                            <span className="font-mono text-xs text-indigo-600 dark:text-indigo-400 tabular-nums">
                              +{uniqueExtPeople.length - 2}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap">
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
                        density={density}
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
