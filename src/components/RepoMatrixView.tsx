import { ArrowUpLeft, CheckCircle2, FolderGit2, GitPullRequest } from 'lucide-react';
import type { PersonInfo, ProjectRepo, TrackedItem } from '../types';
import {
  PENDING_KIND_META,
  formatRelativePersianTime,
  formatRepoRef,
  formatShortDuration,
  isSafeExternalUrl,
} from '../utils/formatters';
import { PersonAvatar } from './PersonAvatar';
import { TaskPrerequisitesInline } from './TaskPrerequisitesInline';
import {
  ExternalWaitingTrace,
  filterPrerequisitesNotInExternal,
} from './ExternalWaitingTrace';

interface RepoMatrixViewProps {
  repositories: ProjectRepo[];
  items: TrackedItem[];
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
  onSelectRepo: (repoId: string) => void;
}

export function RepoMatrixView({
  repositories,
  items,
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
    <div className="space-y-6">
      {repositories.map((repo) => {
        const repoItems = itemsByRepo.get(repo.id) || [];

        return (
          <section
            key={repo.id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-between gap-4 flex-wrap">
              <div className="min-w-0 flex items-center gap-3">
                <FolderGit2 className="w-5 h-5 text-slate-500 dark:text-slate-400 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2
                      dir="ltr"
                      className="text-base font-semibold font-mono text-slate-900 dark:text-slate-100"
                    >
                      {repo.name}
                    </h2>
                    {repo.primaryLanguage && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {repo.primaryLanguage.name}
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

              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectRepo(repo.id)}
                  className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors whitespace-nowrap cursor-pointer"
                >
                  فیلتر روی این ریپو
                </button>
                {isSafeExternalUrl(repo.url) && (
                  <a
                    href={repo.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`باز کردن ریپازیتوری ${repo.name} در گیتهاب`}
                    className="p-1.5 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                  >
                    <ArrowUpLeft className="w-4 h-4" />
                  </a>
                )}
              </div>
            </div>

            {repoItems.length === 0 ? (
              <div className="px-5 py-6 flex items-center gap-2.5 text-sm text-slate-500 dark:text-slate-400">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>در حال حاضر هیچ مورد در انتظاری مطابق فیلتر فعلی در این ریپازیتوری وجود ندارد.</span>
              </div>
            ) : (
              <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {repoItems.map((item) => {
                  const meta = PENDING_KIND_META[item.pendingKind];
                  const openPr = item.linkedPrs.find((p) => p.state === 'OPEN') || item.linkedPrs[0];

                  return (
                    <li
                      key={item.id}
                      onClick={() => onSelectItem(item)}
                      className="px-5 py-3.5 flex items-start sm:items-center justify-between gap-4 hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className={`text-xs font-semibold whitespace-nowrap ${meta.textClass}`}>
                            {meta.shortLabel}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            /
                          </span>
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 break-words">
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
                        {!(item.pendingKind === 'waiting_on_external' && (item.externalWaitingOn ?? []).length > 0) && (
                          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 flex-wrap">
                            <span>{item.waitingSummary}</span>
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
                        )}

                        <ExternalWaitingTrace
                          entries={item.externalWaitingOn ?? []}
                          currentRepoName={item.repoName}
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

                      <div className="flex items-center gap-4 shrink-0">
                        <div className="flex items-center gap-2">
                          {item.waitingOn.length > 0 ? (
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
                            (item.externalWaitingOn ?? []).length > 0 ? (() => {
                            const uniqueExtPeople: PersonInfo[] = [];
                            const seen = new Set<string>();
                            for (const ext of item.externalWaitingOn!) {
                              if (ext.person && !seen.has(ext.person.id)) {
                                seen.add(ext.person.id);
                                uniqueExtPeople.push(ext.person);
                              }
                            }
                            if (uniqueExtPeople.length === 0) {
                              return (
                                <span className="text-xs font-medium text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
                                  منتظر موارد دیگر
                                </span>
                              );
                            }
                            return (
                              <div className="flex items-center gap-1.5" title="منتظر اقدام در ایشوها یا PRهای دیگر">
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
                            );
                          })() : (
                            <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap">
                              {item.pendingKind === 'backlog'
                                ? 'بک‌لاگ'
                                : item.pendingKind === 'blocked'
                                  ? 'مسدود'
                                  : 'بدون مسئول'}
                            </span>
                          )}
                        </div>

                        <span
                          className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap"
                          title={formatRelativePersianTime(item.waitingSince)}
                        >
                          {formatShortDuration(item.waitingSince)}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
