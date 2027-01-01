import { useEffect, useId, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  LogOut,
  Moon,
  Pause,
  Play,
  Sun,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { PersonInfo, ProjectRepo } from '../types';
import { PersonAvatar } from './PersonAvatar';

export interface PersonRosterEntry {
  person: PersonInfo;
  actionCount: number;
  waitingCount: number;
}

interface DashboardSidebarContentProps {
  repositories: ProjectRepo[];
  totalActivePending: number;
  peopleRoster: PersonRosterEntry[];
  selectedRepoId: string | null;
  selectedPersonId: string | null;
  currentMeId: string | null;
  onSelectRepo: (repoId: string | null) => void;
  onSelectPerson: (personId: string | null) => void;
  onChangeCurrentMe: (personId: string | null) => void;
  showMobileControls?: boolean;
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
  totalActivePending,
  peopleRoster,
  selectedRepoId,
  selectedPersonId,
  currentMeId,
  onSelectRepo,
  onSelectPerson,
  onChangeCurrentMe,
  showMobileControls = false,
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
  // Pin "currentMeId" to the top of the roster for quick access
  const sortedRoster = currentMeId
    ? [...peopleRoster].sort((a, b) => {
        if (a.person.id === currentMeId) return -1;
        if (b.person.id === currentMeId) return 1;
        return 0;
      })
    : peopleRoster;

  return (
    <div className="flex flex-col justify-between gap-6 h-full">
      <div className="space-y-6">
        {/* Mobile-only "من کی‌ام؟" selector inside drawer */}
        {showMobileControls && peopleRoster.length > 0 && (
          <section
            aria-label="هویت من"
            className="pb-4 border-b border-slate-200 dark:border-slate-800 space-y-2"
          >
            <label
              htmlFor="mobile-me-select"
              className="px-1 flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300"
            >
              <UserCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>من کی‌ام؟</span>
            </label>
            <select
              id="mobile-me-select"
              value={currentMeId || ''}
              onChange={(e) => onChangeCurrentMe(e.target.value || null)}
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 cursor-pointer"
            >
              <option value="">انتخاب عضو تیم...</option>
              {peopleRoster.map((entry) => (
                <option key={entry.person.id} value={entry.person.id}>
                  {entry.person.displayName}
                </option>
              ))}
            </select>
          </section>
        )}

        {/* Connected Repositories */}
        <section aria-label="ریپازیتوری‌های متصل">
          <div className="px-2 pb-2 flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>ریپازیتوری‌های متصل</span>
            <span className="font-mono tabular-nums">{repositories.length}</span>
          </div>

          <div className="space-y-1">
            <button
              type="button"
              onClick={() => onSelectRepo(null)}
              className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                selectedRepoId === null
                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
              }`}
            >
              <span>همه ریپازیتوری‌ها</span>
              <span className="font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700/70 text-slate-700 dark:text-slate-200">
                {totalActivePending}
              </span>
            </button>

            {repositories.map((repo) => {
              const active = selectedRepoId === repo.id;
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
                  className={`w-full px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer text-right space-y-1.5 ${
                    active
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 ring-1 ring-inset ring-blue-500/20'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span
                      dir="ltr"
                      className={`font-mono text-[11.5px] truncate min-w-0 flex-1 text-left ${
                        active ? 'font-semibold' : 'font-medium'
                      }`}
                    >
                      {repo.name}
                    </span>
                    <span
                      className={`font-mono tabular-nums text-[11px] shrink-0 px-1.5 py-0.5 rounded ${
                        repo.pendingCount > 0
                          ? active
                            ? 'bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 font-semibold'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {repo.pendingCount}
                    </span>
                  </div>

                  {totalRepoItems > 0 && (
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-1 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            completionPct === 100
                              ? 'bg-emerald-500 dark:bg-emerald-400'
                              : active
                                ? 'bg-blue-600 dark:bg-blue-400'
                                : 'bg-slate-400 dark:bg-slate-500'
                          }`}
                          style={{ width: `${completionPct}%` }}
                        />
                      </div>
                      <span
                        dir="ltr"
                        className="font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-500 shrink-0"
                      >
                        {repo.completedCount}/{totalRepoItems}
                      </span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Team Members with Unambiguous Aligned Columns (اقدام | منتظر) */}
        <section
          aria-label="اعضای تیم"
          className="pt-4 border-t border-slate-200 dark:border-slate-800"
        >
          <div className="px-2 pb-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>اعضای تیم</span>
            <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-medium text-slate-400 dark:text-slate-500">
              <span className="w-8 text-center" title="تعداد مواردی که باید اقدام کند">
                اقدام
              </span>
              <span className="w-8 text-center" title="تعداد مواردی که خودش منتظر دیگران است">
                منتظر
              </span>
            </div>
          </div>

          {sortedRoster.length === 0 ? (
            <p className="px-2 text-xs text-slate-400 dark:text-slate-500">
              موردی منتظر شخص خاصی نیست.
            </p>
          ) : (
            <div className="space-y-0.5 max-h-[340px] overflow-y-auto">
              {sortedRoster.map((entry) => {
                const active = selectedPersonId === entry.person.id;
                const isMe = currentMeId === entry.person.id;

                return (
                  <button
                    key={entry.person.id}
                    type="button"
                    onClick={() => onSelectPerson(active ? null : entry.person.id)}
                    className={`w-full px-2 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold ring-1 ring-inset ring-blue-500/20'
                        : isMe
                          ? 'bg-blue-50/40 dark:bg-blue-950/20 text-slate-900 dark:text-slate-100 hover:bg-blue-50/80 dark:hover:bg-blue-950/40'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <PersonAvatar person={entry.person} size="xs" />
                      <span className="truncate">{entry.person.displayName}</span>
                      {isMe && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300 shrink-0">
                          شما
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px] tabular-nums">
                      <span
                        title={`${entry.actionCount} مورد منتظر اقدام ${entry.person.displayName}`}
                        className={`w-8 py-0.5 rounded text-center ${
                          entry.actionCount > 0
                            ? 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25 font-semibold'
                            : 'text-slate-300 dark:text-slate-600'
                        }`}
                      >
                        {entry.actionCount}
                      </span>
                      <span
                        title={`${entry.person.displayName} منتظر ${entry.waitingCount} مورد دیگر است`}
                        className={`w-8 py-0.5 rounded text-center ${
                          entry.waitingCount > 0
                            ? 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-500/15 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700 font-medium'
                            : 'text-slate-300 dark:text-slate-600'
                        }`}
                      >
                        {entry.waitingCount}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Mobile Drawer Footer Controls */}
      {showMobileControls && (
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs text-slate-600 dark:text-slate-300">
          {onToggleAutoSync && (
            <div className="flex items-center justify-between gap-2 px-1">
              <div>
                <div className="font-medium text-slate-800 dark:text-slate-200">
                  بروزرسانی خودکار (۳۰ ثانیه)
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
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
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {autoSyncEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
            {onToggleSound && (
              <button
                type="button"
                onClick={onToggleSound}
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-400" />
                )}
                <span>{soundEnabled ? 'صدا روشن' : 'بی‌صدا'}</span>
              </button>
            )}

            {onToggleDarkMode && (
              <button
                type="button"
                onClick={onToggleDarkMode}
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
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
                className="p-2 rounded-lg text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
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
        <div className="fixed inset-0 z-50 flex justify-start lg:hidden">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-slate-950/45 dark:bg-slate-950/70 backdrop-blur-[1px]"
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-[min(320px,88vw)] h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <h2
                id={titleId}
                className="text-sm font-bold text-slate-900 dark:text-slate-100"
              >
                فیلترها و تنظیمات
              </h2>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                aria-label="بستن منوی فیلترها"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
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
