import { AnimatePresence, motion } from 'motion/react';
import { Bell, BellOff, Check, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import type { TrackedItem } from '../types';
import { formatClockTime } from '../utils/formatters';
import {
  NOTIFICATION_SOUND_PRESETS,
  type NotificationSoundPreset,
} from '../utils/notificationSound';

export interface AppNotification {
  id: string;
  itemId: string;
  title: string;
  detail: string;
  repoName: string;
  createdAt: string;
  read: boolean;
}

interface NotificationToastsProps {
  toasts: AppNotification[];
  onDismiss: (id: string) => void;
  onInspect: (itemId: string) => void;
}

export function NotificationToasts({
  toasts,
  onDismiss,
  onInspect,
}: NotificationToastsProps) {
  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 left-4 z-40 flex flex-col gap-2.5 w-[min(380px,calc(100vw-2rem))] pointer-events-none"
    >
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-4 flex items-start gap-3"
          >
            <div className="mt-0.5 text-blue-600 dark:text-blue-400 shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">
                  {toast.title}
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                  {formatClockTime(toast.createdAt)}
                </span>
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-200 leading-5 break-words">
                {toast.detail}
              </p>
              <div className="pt-1 flex items-center justify-between gap-2 text-[11px]">
                <span dir="ltr" className="font-mono text-slate-500 dark:text-slate-400 truncate">
                  {toast.repoName}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onInspect(toast.itemId);
                    onDismiss(toast.id);
                  }}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
                >
                  مشاهده جزئیات
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="بستن اعلان"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

interface NotificationPanelProps {
  open: boolean;
  notifications: AppNotification[];
  soundEnabled: boolean;
  soundPreset: NotificationSoundPreset;
  browserPermission: NotificationPermission | 'unsupported';
  browserNotifyEnabled: boolean;
  osNotifyNote: string | null;
  onToggleSound: () => void;
  onChangeSoundPreset: (preset: NotificationSoundPreset) => void;
  onToggleBrowserNotify: () => void;
  onTestNotification: () => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onInspect: (itemId: string) => void;
  onClose: () => void;
  itemsById: Map<string, TrackedItem>;
}

export function NotificationPanel({
  open,
  notifications,
  soundEnabled,
  soundPreset,
  browserPermission,
  browserNotifyEnabled,
  osNotifyNote,
  onToggleSound,
  onChangeSoundPreset,
  onToggleBrowserNotify,
  onTestNotification,
  onMarkAllRead,
  onClearAll,
  onInspect,
  onClose,
  itemsById,
}: NotificationPanelProps) {
  if (!open) return null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
          <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <span>اعلان‌های موارد جدید ({notifications.length})</span>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={onToggleSound}
            className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer whitespace-nowrap"
          >
            {soundEnabled ? (
              <>
                <Volume2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>صدای اعلان روشن</span>
              </>
            ) : (
              <>
                <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                <span>صدای اعلان خاموش</span>
              </>
            )}
          </button>

          {soundEnabled && (
            <select
              aria-label="انتخاب صدای اعلان"
              value={soundPreset}
              onChange={(e) => onChangeSoundPreset(e.target.value as NotificationSoundPreset)}
              className="px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 cursor-pointer"
            >
              {NOTIFICATION_SOUND_PRESETS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  آهنگ: {opt.label}
                </option>
              ))}
            </select>
          )}

          {browserPermission !== 'unsupported' && (
            <button
              type="button"
              onClick={onToggleBrowserNotify}
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer whitespace-nowrap"
            >
              {browserNotifyEnabled && browserPermission === 'granted' ? (
                <>
                  <Bell className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>اعلان سیستم‌عامل فعال</span>
                </>
              ) : (
                <>
                  <BellOff className="w-3.5 h-3.5" />
                  <span>
                    {browserPermission === 'denied'
                      ? 'اعلان سیستم‌عامل مسدود است'
                      : 'فعال‌سازی اعلان سیستم‌عامل'}
                  </span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onTestNotification}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
          >
            تست صدا و اعلان
          </button>

          {notifications.some((n) => !n.read) && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              <span>خوانده شد</span>
            </button>
          )}

          {notifications.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>پاک کردن</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="بستن بخش اعلان‌ها"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {osNotifyNote && (
        <div className="px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 border-b border-amber-200/70 dark:border-amber-900/50">
          {osNotifyNote}
        </div>
      )}

      {notifications.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400 leading-6">
          هنوز مورد جدیدی در بروزرسانی‌های ۳۰ ثانیه‌ای ثبت نشده است. به‌محض اضافه شدن ایشو، PR یا ثبت کامنت/Approve جدید، اعلان همراه با صدا در صفحه و (در صورت فعال بودن) در نوتیفیکیشن سیستم‌عامل نمایش داده می‌شود.
        </div>
      ) : (
        <ul className="divide-y divide-slate-200/80 dark:divide-slate-800/80 max-h-64 overflow-y-auto">
          {notifications.map((n) => {
            const exists = itemsById.has(n.itemId);
            return (
              <li
                key={n.id}
                onClick={() => {
                  if (exists) onInspect(n.itemId);
                }}
                className={`px-4 py-3 flex items-start justify-between gap-4 text-xs transition-colors ${
                  exists ? 'hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer' : ''
                } ${!n.read ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''}`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {n.title}
                  </div>
                  <div className="text-slate-600 dark:text-slate-300 leading-5">
                    {n.detail}
                  </div>
                  <div dir="ltr" className="font-mono text-[11px] text-slate-400">
                    {n.repoName}
                  </div>
                </div>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                  {formatClockTime(n.createdAt)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
