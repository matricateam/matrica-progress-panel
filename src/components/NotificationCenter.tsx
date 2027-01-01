import { useEffect, useRef } from 'react';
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
      className="fixed bottom-4 start-4 z-40 flex flex-col gap-2.5 w-[min(380px,calc(100vw-2rem))] pointer-events-none"
    >
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-auto mp-popover rounded-[12px] p-3.5 flex items-start gap-3"
          >
            <div className="mt-0.5 text-[var(--accent-primary)] shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--accent-primary)]">
                  {toast.title}
                </span>
                <bdi dir="ltr" className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                  {formatClockTime(toast.createdAt)}
                </bdi>
              </div>
              <p className="text-xs text-[var(--text-primary)] leading-5 break-words">
                {toast.detail}
              </p>
              <div className="pt-1 flex items-center justify-between gap-2 text-[11px]">
                <bdi dir="ltr" className="font-mono text-[var(--text-muted)] truncate">
                  {toast.repoName}
                </bdi>
                <button
                  type="button"
                  onClick={() => {
                    onInspect(toast.itemId);
                    onDismiss(toast.id);
                  }}
                  className="font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap cursor-pointer"
                >
                  مشاهده جزئیات
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="بستن اعلان"
              className="p-1 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

interface NotificationPopoverProps {
  open: boolean;
  anchorRef?: React.RefObject<HTMLElement | null>;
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

export function NotificationPopover({
  open,
  anchorRef,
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
}: NotificationPopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    const handlePointerDown = (e: MouseEvent | PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [open, onClose, anchorRef]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={panelRef}
          role="dialog"
          aria-label="تنظیمات صدا و اعلان‌ها"
          initial={{ opacity: 0, y: -6, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -6, scale: 0.985 }}
          transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
          className="absolute end-0 top-full mt-2 z-50 w-[min(410px,calc(100vw-1.5rem))] mp-popover rounded-[12px] overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/70 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <Bell className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>اعلان‌ها و صدا ({notifications.length})</span>
            </div>
            <div className="flex items-center gap-2">
              {notifications.some((n) => !n.read) && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>خوانده شد</span>
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAll}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:sem-text-coral cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>پاک کردن</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="بستن اعلان‌ها"
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-[6px] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Non-intrusive OS Notification Prompt when not yet granted */}
          {browserPermission === 'default' && (
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--accent-primary-soft)] flex items-center justify-between gap-3">
              <p className="text-[11.5px] leading-5 text-[var(--text-secondary)]">
                برای دریافت نوتیفیکیشن سیستم‌عامل هنگام کار در تب دیگر، اعلان مرورگر را فعال کنید.
              </p>
              <button
                type="button"
                onClick={onToggleBrowserNotify}
                className="px-2.5 py-1.5 text-[11.5px] font-medium rounded-[7px] bg-[var(--accent-primary)] text-white dark:text-[#0B1017] hover:bg-[var(--accent-primary-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                فعال‌سازی
              </button>
            </div>
          )}

          {/* Sound & OS Notification Controls */}
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <button
                type="button"
                onClick={onToggleSound}
                className="inline-flex items-center gap-1.5 text-[var(--text-primary)] hover:text-[var(--accent-primary)] font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                {soundEnabled ? (
                  <>
                    <Volume2 className="w-4 h-4 sem-text-emerald" />
                    <span>صدای اعلان روشن</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="w-4 h-4 text-[var(--text-muted)]" />
                    <span>صدای اعلان خاموش</span>
                  </>
                )}
              </button>

              {soundEnabled && (
                <select
                  aria-label="انتخاب صدای اعلان"
                  value={soundPreset}
                  onChange={(e) => onChangeSoundPreset(e.target.value as NotificationSoundPreset)}
                  className="px-2 py-1 text-xs rounded-[6px] mp-input cursor-pointer"
                >
                  {NOTIFICATION_SOUND_PRESETS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      آهنگ: {opt.label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-[var(--border-subtle)]">
              {browserPermission !== 'unsupported' ? (
                <button
                  type="button"
                  onClick={onToggleBrowserNotify}
                  className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {browserNotifyEnabled && browserPermission === 'granted' ? (
                    <>
                      <Bell className="w-3.5 h-3.5 sem-text-emerald" />
                      <span>اعلان سیستم‌عامل فعال</span>
                    </>
                  ) : (
                    <>
                      <BellOff className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      <span>
                        {browserPermission === 'denied'
                          ? 'اعلان سیستم‌عامل مسدود است'
                          : 'فعال‌سازی اعلان سیستم‌عامل'}
                      </span>
                    </>
                  )}
                </button>
              ) : (
                <span className="text-[var(--text-muted)]">اعلان سیستم‌عامل پشتیبانی نمی‌شود</span>
              )}

              <button
                type="button"
                onClick={onTestNotification}
                className="font-medium text-[var(--accent-primary)] hover:underline cursor-pointer whitespace-nowrap"
              >
                تست صدا و اعلان
              </button>
            </div>
          </div>

          {osNotifyNote && (
            <div className="px-4 py-2.5 text-xs sem-text-amber bg-[var(--sem-amber-bg)] border-b border-[var(--sem-amber-border)] leading-5">
              {osNotifyNote}
            </div>
          )}

          {/* Notification History List */}
          {notifications.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[var(--text-muted)] leading-6">
              هنوز مورد جدیدی در بروزرسانی‌های ۳۰ ثانیه‌ای ثبت نشده است. به‌محض اضافه شدن ایشو، PR یا ثبت کامنت/Approve جدید، اینجا مطلع می‌شوید.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)] max-h-72 overflow-y-auto">
              {notifications.map((n) => {
                const exists = itemsById.has(n.itemId);
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      disabled={!exists}
                      onClick={() => {
                        if (exists) {
                          onInspect(n.itemId);
                          onClose();
                        }
                      }}
                      className={`w-full text-start px-4 py-3 flex items-start justify-between gap-3 text-xs transition-colors ${
                        exists
                          ? 'hover:bg-[var(--surface-hover)]/70 cursor-pointer'
                          : 'opacity-65 cursor-default'
                      } ${!n.read ? 'bg-[var(--accent-primary-soft)]' : ''}`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-[var(--text-primary)]">
                          {n.title}
                        </div>
                        <div className="text-[var(--text-secondary)] leading-5 break-words">
                          {n.detail}
                        </div>
                        <div className="font-mono text-[11px] text-[var(--text-muted)]">
                          <bdi dir="ltr">{n.repoName}</bdi>
                        </div>
                      </div>
                      <bdi dir="ltr" className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                        {formatClockTime(n.createdAt)}
                      </bdi>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
