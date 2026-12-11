import { ArrowUpLeft, GitPullRequest } from 'lucide-react';
import type { TrackedItem } from '../types';
import {
  PENDING_KIND_META,
  formatRelativePersianTime,
  formatShortDuration,
  getWaitingAgeHours,
  isSafeExternalUrl,
} from '../utils/formatters';
import { PersonAvatar } from './PersonAvatar';
import { TaskPrerequisitesInline } from './TaskPrerequisitesInline';

interface AllItemsTableViewProps {
  items: TrackedItem[];
  onSelectItem: (item: TrackedItem) => void;
  onSelectItemById?: (itemId: string) => void;
}

export function AllItemsTableView({
  items,
  onSelectItem,
  onSelectItemById,
}: AllItemsTableViewProps) {
  return (
    <div className="space-y-3">
      <div className="px-1 text-xs text-slate-500 dark:text-slate-400">
        نمای جدولی کامل با تفکیک <strong className="font-semibold text-slate-800 dark:text-slate-200">مسئول اقدام فعلی</strong> و <strong className="font-semibold text-slate-800 dark:text-slate-200">شخص منتظر نتیجه</strong> برای هر ایشو و PR.
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-semibold whitespace-nowrap">ایشو / PR</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">ریپازیتوری</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">نوع انتظار</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">منتظر اقدام چه کسی</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">چه کسی منتظر است</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">پیش‌نیازها</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">PR مرتبط</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap text-left">مدت انتظار</th>
                <th className="py-3 px-3 font-semibold whitespace-nowrap w-10" aria-label="لینک" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-sm">
              {items.map((item) => {
                const meta = PENDING_KIND_META[item.pendingKind];
                const openPr = item.linkedPrs.find((p) => p.state === 'OPEN') || item.linkedPrs[0];
                const isStale =
                  item.pendingCategory !== 'backlog' &&
                  item.pendingKind !== 'completed' &&
                  getWaitingAgeHours(item.waitingSince) >= 48;

                return (
                  <tr
                    key={item.id}
                    onClick={() => onSelectItem(item)}
                    className="hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 max-w-sm">
                      <div className="flex items-center gap-2 min-w-0">
                        {item.number !== null && (
                          <span
                            dir="ltr"
                            className="font-mono text-xs text-slate-400 tabular-nums shrink-0"
                          >
                            {item.kind === 'pull_request' ? `PR #${item.number}` : `#${item.number}`}
                          </span>
                        )}
                        <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.title}
                        </span>
                      </div>
                      {item.projectStatus && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {item.projectStatus}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <span dir="ltr" className="font-mono text-xs text-slate-700 dark:text-slate-300">
                        {item.repoName}
                      </span>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className={`text-xs font-semibold ${meta.textClass}`}>
                        {meta.label}
                      </span>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      {item.waitingOn.length > 0 ? (
                        <div className="flex items-center gap-2">
                          <PersonAvatar person={item.waitingOn[0]} size="xs" />
                          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                            {item.waitingOn.map((p) => p.displayName).join('، ')}
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500">
                          {item.pendingKind === 'completed'
                            ? '—'
                            : item.pendingKind === 'unassigned_review'
                              ? 'تعیین نشده (Reviewer)'
                              : 'تعیین نشده'}
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      {item.requestersWaiting.length > 0 ? (
                        <div className="flex items-center gap-2">
                          <PersonAvatar person={item.requestersWaiting[0]} size="xs" />
                          <span className="text-xs text-slate-700 dark:text-slate-300">
                            {item.requestersWaiting.map((p) => p.displayName).join('، ')}
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      <TaskPrerequisitesInline
                        prerequisites={item.prerequisites}
                        currentRepoName={item.repoName}
                        variant="table"
                        onInspectLinkedItem={onSelectItemById}
                      />
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      {openPr ? (
                        isSafeExternalUrl(openPr.url) ? (
                          <a
                            href={openPr.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 font-mono text-xs text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 tabular-nums"
                          >
                            <GitPullRequest className="w-3.5 h-3.5" />
                            <span dir="ltr">#{openPr.number}</span>
                          </a>
                        ) : (
                          <span dir="ltr" className="font-mono text-xs text-slate-500 tabular-nums">
                            #{openPr.number}
                          </span>
                        )
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap text-left">
                      <span
                        className={`font-mono text-xs tabular-nums ${
                          isStale
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                        title={formatRelativePersianTime(item.waitingSince)}
                      >
                        {formatShortDuration(item.waitingSince)}
                      </span>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap text-left">
                      {isSafeExternalUrl(item.url) && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`باز کردن ${item.title} در گیتهاب`}
                          className="inline-flex p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                        >
                          <ArrowUpLeft className="w-4 h-4" />
                        </a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
