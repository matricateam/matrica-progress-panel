import { useEffect, useId, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCopy,
  LayoutList,
  LogOut,
  Moon,
  Pause,
  Play,
  Rows3,
  Sun,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { PersonInfo, ProjectRepo } from '../types';
import { resolveShortRepoName } from '../utils/formatters';
import type { DensityMode, PriorityFilter, SortMode } from '../utils/itemMeta';
import {
  FINAL_PREREQ_FILTER_LABEL,
  NO_OPEN_PREREQS_FILTER_LABEL,
  TEAM_IMPACT_SORT_EXPLANATION,
  TEAM_IMPACT_SORT_LABEL,
} from '../utils/taskPrioritization';
import { PersonAvatar } from './PersonAvatar';

export interface PersonRosterEntry {
  person: PersonInfo;
  actionCount: number;
  waitingCount: number;
}

interface DashboardSidebarContentProps {
  repositories: ProjectRepo[];
  shortRepoNames: Map<string, string>;
  totalActivePending: number;
  peopleRoster: PersonRosterEntry[];
  selectedRepoId: string | null;
  selectedPersonId: string | null;
  currentMeId: string | null;
  onSelectRepo: (repoId: string | null) => void;
  onSelectPerson: (personId: string | null) => void;
  onChangeCurrentMe: (personId: string | null) => void;
  showMobileControls?: boolean;
  // Secondary mobile filter & view controls (rendered inside bottom sheet / mobile drawer)
  priorityFilter?: PriorityFilter;
  onChangePriorityFilter?: (next: PriorityFilter) => void;
  sortMode?: SortMode;
  onChangeSortMode?: (next: SortMode) => void;
  filterNoOpenPrereqs?: boolean;
  onToggleFilterNoOpenPrereqs?: () => void;
  filterFinalPrereq?: boolean;
  onToggleFilterFinalPrereq?: () => void;
  density?: DensityMode;
  onChangeDensity?: (next: DensityMode) => void;
  showCompleted?: boolean;
  completedCount?: number;
  onToggleShowCompleted?: () => void;
  canCollapseGroups?: boolean;
  allGroupsCollapsed?: boolean;
  onCollapseOrExpandAll?: () => void;
  standupCopied?: boolean;
  onCopyStandup?: () => void;
  hasActiveFilters?: boolean;
  onResetFilters?: () => void;
  // Utility controls
  autoSyncEnabled?: boolean;
  secondsUntilSync?: number;
  onToggleAutoSync?: () => void;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  darkMode?: boolean;
  onToggleDarkMode?: () => void;
  authMode?: 'token' | 'oauth';
  onLogout?: () => void;
}

export function DashboardSidebarContent({
  repositories,
  shortRepoNames,
  totalActivePending,
  peopleRoster,
  selectedRepoId,
  selectedPersonId,
  currentMeId,
  onSelectRepo,
  onSelectPerson,
  onChangeCurrentMe,
  showMobileControls = false,
  priorityFilter = 'all',
  onChangePriorityFilter,
  sortMode = 'oldest_waiting',
  onChangeSortMode,
  filterNoOpenPrereqs = false,
  onToggleFilterNoOpenPrereqs,
  filterFinalPrereq = false,
  onToggleFilterFinalPrereq,
  density = 'detailed',
  onChangeDensity,
  showCompleted = false,
  completedCount = 0,
  onToggleShowCompleted,
  canCollapseGroups = false,
  allGroupsCollapsed = false,
  onCollapseOrExpandAll,
  standupCopied = false,
  onCopyStandup,
  hasActiveFilters = false,
  onResetFilters,
  autoSyncEnabled = true,
  secondsUntilSync = 30,
  onToggleAutoSync,
  soundEnabled = true,
  onToggleSound,
  darkMode = false,
  onToggleDarkMode,
  authMode,
  onLogout,
}: DashboardSidebarContentProps) {
  const sortedRoster = currentMeId
    ? [...peopleRoster].sort((a, b) => {
        if (a.person.id === currentMeId) return -1;
        if (b.person.id === currentMeId) return 1;
        return 0;
      })
    : peopleRoster;

  return (
    <div className="flex flex-col justify-between gap-6 h-full">
      <div className="space-y-5">
        {/* Mobile-only Identity & Secondary Filters inside Bottom Sheet */}
        {showMobileControls && (
          <section
            aria-label="فیلترهای پیشرفته و تنظیمات نمایش"
            className="pb-4 border-b border-[var(--border-subtle)] space-y-3.5"
          >
            {peopleRoster.length > 0 && (
              <div className="space-y-1.5">
                <label
                  htmlFor="mobile-me-select"
                  className="px-0.5 flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  <UserCheck className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>هویت من (پین در بالای لیست)</span>
                </label>
                <select
                  id="mobile-me-select"
                  value={currentMeId || ''}
                  onChange={(e) => onChangeCurrentMe(e.target.value || null)}
                  className="w-full px-3 py-2 text-[13px] rounded-[8px] mp-input cursor-pointer"
                >
                  <option value="">انتخاب عضو تیم...</option>
                  {peopleRoster.map((entry) => (
                    <option key={entry.person.id} value={entry.person.id}>
                      {entry.person.displayName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              {onChangePriorityFilter && (
                <div className="space-y-1">
                  <label
                    htmlFor="mobile-priority-select"
                    className="block px-0.5 text-[11.5px] font-medium text-[var(--text-muted)]"
                  >
                    اولویت و نوع
                  </label>
                  <select
                    id="mobile-priority-select"
                    value={priorityFilter}
                    onChange={(e) => onChangePriorityFilter(e.target.value as PriorityFilter)}
                    className="w-full px-2.5 py-2 text-xs rounded-[8px] mp-input cursor-pointer"
                  >
                    <option value="all">همه اولویت‌ها</option>
                    <option value="P0">فقط P0 (بحرانی)</option>
                    <option value="P1">فقط P1 (بالا)</option>
                    <option value="P2">فقط P2 (متوسط)</option>
                    <option value="bug">فقط باگ‌ها</option>
                  </select>
                </div>
              )}

              {onChangeSortMode && (
                <div className="space-y-1">
                  <label
                    htmlFor="mobile-sort-select"
                    className="block px-0.5 text-[11.5px] font-medium text-[var(--text-muted)]"
                  >
                    مرتب‌سازی
                  </label>
                  <select
                    id="mobile-sort-select"
                    value={sortMode}
                    onChange={(e) => onChangeSortMode(e.target.value as SortMode)}
                    title={sortMode === 'team_impact' ? TEAM_IMPACT_SORT_EXPLANATION : undefined}
                    className="w-full px-2.5 py-2 text-xs rounded-[8px] mp-input cursor-pointer"
                  >
                    <option value="oldest_waiting">قدیمی‌ترین انتظار</option>
                    <option value="team_impact" title={TEAM_IMPACT_SORT_EXPLANATION}>
                      {TEAM_IMPACT_SORT_LABEL}
                    </option>
                    <option value="priority">اولویت (P0 اول)</option>
                    <option value="recent_updated">جدیدترین تغییر</option>
                    <option value="repo">بر اساس ریپازیتوری</option>
                  </select>
                </div>
              )}
            </div>

            {sortMode === 'team_impact' && (
              <p className="px-0.5 text-[11px] leading-4 text-[var(--text-muted)]">
                {TEAM_IMPACT_SORT_EXPLANATION}
              </p>
            )}

            {(onToggleFilterNoOpenPrereqs || onToggleFilterFinalPrereq) && (
              <div className="space-y-1.5">
                <span className="block px-0.5 text-[11.5px] font-medium text-[var(--text-muted)]">
                  فیلتر وابستگی‌ها
                </span>
                <div className="flex items-center gap-2 flex-wrap">
                  {onToggleFilterNoOpenPrereqs && (
                    <button
                      type="button"
                      aria-pressed={filterNoOpenPrereqs}
                      onClick={onToggleFilterNoOpenPrereqs}
                      title="نمایش کارهایی که پیش‌نیاز باز یا نامشخص ندارند و اطلاعات وابستگی آن‌ها کامل است"
                      className={`inline-flex items-center px-2.5 py-1.5 text-xs font-medium rounded-[8px] border transition-colors cursor-pointer whitespace-nowrap ${
                        filterNoOpenPrereqs
                          ? 'bg-[var(--accent-primary-soft)] border-[var(--sem-blue-border)] text-[var(--accent-primary)]'
                          : 'mp-control'
                      }`}
                    >
                      {NO_OPEN_PREREQS_FILTER_LABEL}
                    </button>
                  )}
                  {onToggleFilterFinalPrereq && (
                    <button
                      type="button"
                      aria-pressed={filterFinalPrereq}
                      onClick={onToggleFilterFinalPrereq}
                      title="نمایش کارهایی که آخرین پیش‌نیاز تأییدشده حداقل یک کار وابسته دیگر هستند"
                      className={`inline-flex items-center px-2.5 py-1.5 text-xs font-medium rounded-[8px] border transition-colors cursor-pointer whitespace-nowrap ${
                        filterFinalPrereq
                          ? 'bg-[var(--accent-primary-soft)] border-[var(--sem-blue-border)] text-[var(--accent-primary)]'
                          : 'mp-control'
                      }`}
                    >
                      {FINAL_PREREQ_FILTER_LABEL}
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 flex-wrap">
              {onChangeDensity && (
                <div
                  role="group"
                  aria-label="تراکم نمایش"
                  className="inline-flex items-center p-0.5 rounded-[8px] bg-[var(--surface-inset)] border border-[var(--border-subtle)]"
                >
                  <button
                    type="button"
                    aria-pressed={density === 'detailed'}
                    onClick={() => onChangeDensity('detailed')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-[6px] transition-colors cursor-pointer ${
                      density === 'detailed'
                        ? 'bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <LayoutList className="w-3.5 h-3.5" />
                    <span>کامل</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={density === 'compact'}
                    onClick={() => onChangeDensity('compact')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-[6px] transition-colors cursor-pointer ${
                      density === 'compact'
                        ? 'bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Rows3 className="w-3.5 h-3.5" />
                    <span>فشرده</span>
                  </button>
                </div>
              )}

              {onToggleShowCompleted && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={showCompleted}
                  onClick={onToggleShowCompleted}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-[8px] border transition-colors cursor-pointer tabular-nums ${
                    showCompleted
                      ? 'sem-emerald'
                      : 'mp-control'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                      showCompleted ? 'bg-[var(--accent-secondary)]' : 'bg-[var(--border-strong)]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 rounded-full bg-white transition-transform ${
                        showCompleted ? '-translate-x-3.5' : '-translate-x-0.5'
                      }`}
                    />
                  </span>
                  <span>انجام‌شده‌ها ({completedCount})</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {onCopyStandup && (
                <button
                  type="button"
                  onClick={onCopyStandup}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-[8px] border transition-colors cursor-pointer whitespace-nowrap ${
                    standupCopied ? 'sem-emerald' : 'mp-control'
                  }`}
                >
                  {standupCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>خلاصه کپی شد</span>
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-3.5 h-3.5" />
                      <span>کپی خلاصه استندآپ</span>
                    </>
                  )}
                </button>
              )}

              {canCollapseGroups && onCollapseOrExpandAll && (
                <button
                  type="button"
                  onClick={onCollapseOrExpandAll}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-[8px] mp-control cursor-pointer whitespace-nowrap"
                >
                  {allGroupsCollapsed ? (
                    <>
                      <ChevronsUpDown className="w-3.5 h-3.5" />
                      <span>باز کردن همه</span>
                    </>
                  ) : (
                    <>
                      <ChevronsDownUp className="w-3.5 h-3.5" />
                      <span>بستن همه</span>
                    </>
                  )}
                </button>
              )}

              {hasActiveFilters && onResetFilters && (
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="w-full py-1.5 text-xs font-medium text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  پاک کردن همه فیلترها
                </button>
              )}
            </div>
          </section>
        )}

        {/* Connected Repositories */}
        <section aria-label="ریپازیتوری‌ها">
          <div className="px-2 pb-2 flex items-center justify-between text-[12px] font-medium text-[var(--text-muted)]">
            <span>ریپازیتوری‌ها</span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--text-faint)]">
              {repositories.length}
            </span>
          </div>

          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => onSelectRepo(null)}
              className={`w-full px-2.5 py-2 rounded-[8px] text-[12.5px] flex items-center justify-between gap-2 transition-colors duration-150 cursor-pointer ${
                selectedRepoId === null
                  ? 'bg-[var(--accent-primary-soft)] text-[var(--text-primary)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]/70 hover:text-[var(--text-primary)]'
              }`}
            >
              <span>همه ریپازیتوری‌ها</span>
              <span
                className={`font-mono tabular-nums text-[11.5px] ${
                  selectedRepoId === null
                    ? 'text-[var(--accent-primary)] font-semibold'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {totalActivePending}
              </span>
            </button>

            {repositories.map((repo) => {
              const active = selectedRepoId === repo.id;
              const shortLabel = resolveShortRepoName(repo.name, shortRepoNames);
              const totalRepoItems =
                repo.pendingCount + repo.backlogCount + repo.completedCount;
              const completionPct =
                totalRepoItems > 0
                  ? Math.round((repo.completedCount / totalRepoItems) * 100)
                  : 0;

              return (
                <button
                  key={repo.id}
                  type="button"
                  onClick={() => onSelectRepo(active ? null : repo.id)}
                  title={`${repo.name} — ${repo.pendingCount} فعال · ${repo.completedCount} از ${totalRepoItems} انجام‌شده (${completionPct}%)`}
                  className={`group w-full px-2.5 py-2 rounded-[8px] text-[12.5px] transition-colors duration-150 cursor-pointer text-start space-y-1.5 ${
                    active
                      ? 'bg-[var(--accent-primary-soft)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]/70 hover:text-[var(--text-primary)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <bdi
                      dir="ltr"
                      className={`font-mono text-[12px] truncate min-w-0 flex-1 text-left ${
                        active
                          ? 'text-[var(--accent-primary)] font-semibold'
                          : 'font-medium text-[var(--text-primary)]/90 group-hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {shortLabel}
                    </bdi>
                    <span
                      className={`font-mono tabular-nums text-[11.5px] shrink-0 min-w-[20px] text-left ${
                        repo.pendingCount > 0
                          ? active
                            ? 'text-[var(--accent-primary)] font-semibold'
                            : 'text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-faint)]'
                      }`}
                    >
                      {repo.pendingCount}
                    </span>
                  </div>

                  {totalRepoItems > 0 && (
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-[3px] rounded-full bg-[var(--border-subtle)] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-200 ${
                            completionPct === 100
                              ? 'bg-[var(--accent-secondary)]'
                              : active
                                ? 'bg-[var(--accent-primary)]'
                                : 'bg-[var(--text-muted)]/60 group-hover:bg-[var(--text-secondary)]/70'
                          }`}
                          style={{ width: `${completionPct}%` }}
                        />
                      </div>
                      <bdi
                        dir="ltr"
                        className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)] shrink-0 min-w-[30px] text-left"
                      >
                        {repo.completedCount}/{totalRepoItems}
                      </bdi>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Team Members — Clean Aligned Columns */}
        <section
          aria-label="اعضای تیم"
          className="pt-4 border-t border-[var(--border-subtle)]"
        >
          <div className="px-2 pb-2 flex items-center justify-between gap-2 text-[12px] font-medium text-[var(--text-muted)]">
            <span>اعضای تیم</span>
            <div className="flex items-center gap-2 shrink-0 text-[10.5px] text-[var(--text-faint)]">
              <span className="w-7 text-center" title="تعداد مواردی که باید اقدام کند">
                اقدام
              </span>
              <span className="w-7 text-center" title="تعداد مواردی که خودش منتظر دیگران است">
                منتظر
              </span>
            </div>
          </div>

          {sortedRoster.length === 0 ? (
            <p className="px-2 text-xs text-[var(--text-muted)]">
              موردی منتظر شخص خاصی نیست.
            </p>
          ) : (
            <div className="space-y-0.5 max-h-[360px] overflow-y-auto">
              {sortedRoster.map((entry) => {
                const active = selectedPersonId === entry.person.id;
                const isMe = currentMeId === entry.person.id;

                return (
                  <button
                    key={entry.person.id}
                    type="button"
                    onClick={() => onSelectPerson(active ? null : entry.person.id)}
                    className={`w-full px-2 py-1.5 rounded-[8px] text-[12.5px] flex items-center justify-between gap-2 transition-colors duration-150 cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] font-semibold'
                        : isMe
                          ? 'bg-[var(--surface-elevated)]/70 text-[var(--text-primary)] hover:bg-[var(--surface-hover)]/80'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]/70 hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <PersonAvatar person={entry.person} size="xs" />
                      <span className="truncate">{entry.person.displayName}</span>
                      {isMe && (
                        <span className="text-[10.5px] font-medium text-[var(--accent-primary)] shrink-0">
                          (شما)
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 font-mono text-[11.5px] tabular-nums">
                      <span
                        title={`${entry.actionCount} مورد منتظر اقدام ${entry.person.displayName}`}
                        className={`w-7 text-center ${
                          entry.actionCount > 0
                            ? 'sem-text-amber font-semibold'
                            : 'text-[var(--text-faint)]'
                        }`}
                      >
                        {entry.actionCount > 0 ? entry.actionCount : '–'}
                      </span>
                      <span
                        title={`${entry.person.displayName} منتظر ${entry.waitingCount} مورد دیگر است`}
                        className={`w-7 text-center ${
                          entry.waitingCount > 0
                            ? 'text-[var(--text-secondary)]'
                            : 'text-[var(--text-faint)]'
                        }`}
                      >
                        {entry.waitingCount > 0 ? entry.waitingCount : '–'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Mobile Sheet Footer Controls */}
      {showMobileControls && (
        <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3 text-xs text-[var(--text-secondary)]">
          {onToggleAutoSync && (
            <div className="flex items-center justify-between gap-2 px-1">
              <div>
                <div className="font-medium text-[var(--text-primary)]">
                  بروزرسانی خودکار (۳۰ ثانیه)
                </div>
                <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
                  {autoSyncEnabled
                    ? secondsUntilSync > 0
                      ? `همگام‌سازی بعدی: ${secondsUntilSync} ثانیه`
                      : 'در حال همگام‌سازی...'
                    : 'متوقف شده'}
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleAutoSync}
                aria-label={autoSyncEnabled ? 'توقف بروزرسانی خودکار' : 'شروع بروزرسانی خودکار'}
                className="p-2 rounded-[8px] mp-control cursor-pointer"
              >
                {autoSyncEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
            {onToggleSound && (
              <button
                type="button"
                onClick={onToggleSound}
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-[8px] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
              >
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4 sem-text-emerald" />
                ) : (
                  <VolumeX className="w-4 h-4 text-[var(--text-muted)]" />
                )}
                <span>{soundEnabled ? 'صدا روشن' : 'بی‌صدا'}</span>
              </button>
            )}

            {onToggleDarkMode && (
              <button
                type="button"
                onClick={onToggleDarkMode}
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-[8px] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                <span>{darkMode ? 'تم روشن' : 'تم تیره'}</span>
              </button>
            )}

            {authMode === 'oauth' && onLogout && (
              <button
                type="button"
                onClick={onLogout}
                aria-label="خروج از حساب"
                className="p-2 rounded-[8px] text-[var(--text-muted)] hover:sem-text-coral hover:bg-[var(--sem-coral-bg)] cursor-pointer transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface MobileFilterDrawerProps extends DashboardSidebarContentProps {
  open: boolean;
  onClose: () => void;
}

export function MobileFilterDrawer({
  open,
  onClose,
  onSelectRepo,
  onSelectPerson,
  ...rest
}: MobileFilterDrawerProps) {
  const titleId = useId();
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => closeBtnRef.current?.focus(), 30);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-start lg:hidden">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={{ y: '100%', opacity: 0.96 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0.96 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full sm:w-[min(350px,88vw)] max-h-[86vh] sm:max-h-none sm:h-full rounded-t-[16px] sm:rounded-none bg-[var(--surface-popover)] border-t sm:border-t-0 sm:border-e border-[var(--border-default)] shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Mobile Sheet Handle */}
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
              <span className="w-9 h-1 rounded-full bg-[var(--border-strong)]" aria-hidden="true" />
            </div>

            <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <h2
                id={titleId}
                className="text-[14px] font-semibold text-[var(--text-primary)]"
              >
                فیلترها، ریپوها و تنظیمات
              </h2>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                aria-label="بستن منوی فیلترها"
                className="p-1.5 rounded-[8px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              <DashboardSidebarContent
                {...rest}
                showMobileControls
                onSelectRepo={(rid) => {
                  onSelectRepo(rid);
                  onClose();
                }}
                onSelectPerson={(pid) => {
                  onSelectPerson(pid);
                  onClose();
                }}
              />
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
