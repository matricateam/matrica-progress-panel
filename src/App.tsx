import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  LogOut,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AuthStatusResponse,
  PersonInfo,
  ProjectStatusResponse,
  TrackedItem,
} from './types';
import { ConnectGitHubView } from './components/ConnectGitHubView';
import { PersonQueueView } from './components/PersonQueueView';
import { WaitingForView } from './components/WaitingForView';
import { RepoMatrixView } from './components/RepoMatrixView';
import { AllItemsTableView } from './components/AllItemsTableView';
import { ItemDetailDrawer } from './components/ItemDetailDrawer';
import {
  NotificationPanel,
  NotificationToasts,
  type AppNotification,
} from './components/NotificationCenter';
import { PersonAvatar } from './components/PersonAvatar';
import { PENDING_KIND_META, formatClockTime } from './utils/formatters';
import {
  DEFAULT_SOUND_PRESET,
  isValidSoundPreset,
  playNotificationChime,
  unlockNotificationAudio,
  type NotificationSoundPreset,
} from './utils/notificationSound';
import { NonJsonResponseError, parseJsonResponse } from './utils/apiClient';

type ViewMode = 'action_by' | 'waiting_for' | 'repos' | 'table';
type ActionFilter = 'active' | 'implementation' | 'code_review' | 'backlog_blocked' | 'all';
type SortMode = 'oldest_waiting' | 'recent_updated' | 'repo';

const AUTO_SYNC_SECONDS = 30;
const AUTH_FETCH_TIMEOUT_MS = 12_000;
const STATUS_FETCH_TIMEOUT_MS = 40_000;
const IN_FLIGHT_WATCHDOG_MS = 48_000;
const SNAPSHOT_STORAGE_KEY = 'riton-last-project-snapshot-v1';
const BASE_TITLE = 'Riton Hackathon ID 2026 — وضعیت موارد در انتظار';

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<{ response: Response; data: T }> {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason);
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const timerId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = await parseJsonResponse<T>(response);
    return { response, data };
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error('Request timed out');
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    throw err;
  } finally {
    window.clearTimeout(timerId);
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }
}

function loadCachedSnapshot(): ProjectStatusResponse | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ProjectStatusResponse;
    if (parsed && Array.isArray(parsed.items) && Array.isArray(parsed.repositories)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveCachedSnapshot(snapshot: ProjectStatusResponse): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
}

interface PersonRosterEntry {
  person: PersonInfo;
  actionCount: number;
  waitingCount: number;
}

function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

function detectNewNotifications(
  previousItems: TrackedItem[],
  nextItems: TrackedItem[],
): AppNotification[] {
  const prevMap = new Map<string, TrackedItem>();
  for (const item of previousItems) {
    prevMap.set(item.id, item);
  }

  const nowIso = new Date().toISOString();
  const created: AppNotification[] = [];

  for (const item of nextItems) {
    if (item.pendingKind === 'completed') continue;

    const prev = prevMap.get(item.id);
    const meta = PENDING_KIND_META[item.pendingKind];
    const externalActorNames = Array.from(
      new Set(
        (item.externalWaitingOn ?? [])
          .map((e) => e.person?.displayName)
          .filter((name): name is string => Boolean(name)),
      ),
    );
    const actorsText =
      item.waitingOn.length > 0
        ? `منتظر اقدام ${item.waitingOn.map((p) => p.displayName).join('، ')}`
        : item.pendingKind === 'waiting_on_external' && externalActorNames.length > 0
          ? `منتظر اقدام ${externalActorNames.join('، ')} در موارد دیگر`
          : meta.label;
    const refLabel =
      item.number !== null
        ? item.kind === 'pull_request'
          ? `PR #${item.number}`
          : `#${item.number}`
        : '';

    if (!prev) {
      created.push({
        id: `${item.id}-new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        itemId: item.id,
        title: `مورد جدید · ${meta.label}`,
        detail: `${refLabel ? `${refLabel} ` : ''}${item.title} (${actorsText})`,
        repoName: item.repoName,
        createdAt: nowIso,
        read: false,
      });
      continue;
    }

    const prevActorsKey = prev.waitingOn.map((p) => p.id).sort().join(',');
    const nextActorsKey = item.waitingOn.map((p) => p.id).sort().join(',');
    const statusChanged = prev.pendingKind !== item.pendingKind;
    const actorsChanged = prevActorsKey !== nextActorsKey && item.waitingOn.length > 0;

    if (statusChanged || actorsChanged) {
      created.push({
        id: `${item.id}-chg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        itemId: item.id,
        title: statusChanged ? `تغییر وضعیت به ${meta.label}` : `تغییر مسئول اقدام · ${meta.shortLabel}`,
        detail: `${refLabel ? `${refLabel} ` : ''}${item.title} (${actorsText})`,
        repoName: item.repoName,
        createdAt: nowIso,
        read: false,
      });
    }
  }

  return created;
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('riton-theme') === 'dark';
  });

  const [viewMode, setViewMode] = useState<ViewMode>('action_by');
  const [actionFilter, setActionFilter] = useState<ActionFilter>('active');
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('oldest_waiting');
  const [showCompleted, setShowCompleted] = useState(false);
  const [selectedItem, setSelectedItem] = useState<TrackedItem | null>(null);

  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [data, setData] = useState<ProjectStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [rateLimitResetAt, setRateLimitResetAt] = useState<string | null>(null);
  const [forceOAuthView, setForceOAuthView] = useState(false);

  // 30-second auto-sync state
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(true);
  const [secondsUntilSync, setSecondsUntilSync] = useState(AUTO_SYNC_SECONDS);

  // Sound + OS Notifications state
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [activeToasts, setActiveToasts] = useState<AppNotification[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem('riton-sound-enabled') !== '0';
  });
  const [soundPreset, setSoundPreset] = useState<NotificationSoundPreset>(() => {
    if (typeof window === 'undefined') return DEFAULT_SOUND_PRESET;
    const saved = window.localStorage.getItem('riton-sound-preset');
    return isValidSoundPreset(saved) ? saved : DEFAULT_SOUND_PRESET;
  });
  const [browserPermission, setBrowserPermission] = useState<NotificationPermission | 'unsupported'>(
    getBrowserNotificationPermission,
  );
  const [browserNotifyEnabled, setBrowserNotifyEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem('riton-browser-notify') !== '0';
  });
  const [osNotifyNote, setOsNotifyNote] = useState<string | null>(null);
  const [osBannerDismissed, setOsBannerDismissed] = useState(false);

  const prevItemsRef = useRef<TrackedItem[] | null>(null);
  const inFlightRef = useRef(false);
  const inFlightStartedAtRef = useRef<number>(0);
  const activeControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef<number>(0);
  const consecutiveFailuresRef = useRef<number>(0);
  const isAuthenticatedRef = useRef<boolean>(false);
  const itemsByIdRef = useRef<Map<string, TrackedItem>>(new Map());
  const nextSyncAtRef = useRef<number>(Date.now() + AUTO_SYNC_SECONDS * 1000);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    window.localStorage.setItem('riton-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  // Unlock browser audio context cleanly on first user interaction
  useEffect(() => {
    const handleFirstGesture = () => {
      unlockNotificationAudio();
    };
    window.addEventListener('pointerdown', handleFirstGesture, { once: true });
    window.addEventListener('keydown', handleFirstGesture, { once: true });
    return () => {
      window.removeEventListener('pointerdown', handleFirstGesture);
      window.removeEventListener('keydown', handleFirstGesture);
    };
  }, []);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  useEffect(() => {
    document.title = unreadCount > 0 ? `(${unreadCount} جدید) ${BASE_TITLE}` : BASE_TITLE;
  }, [unreadCount]);

  const sendOsNotification = useCallback(
    (title: string, body: string, itemId?: string, forceEvenWhenFocused = false) => {
      if (
        !browserNotifyEnabled ||
        typeof window === 'undefined' ||
        !('Notification' in window) ||
        window.Notification.permission !== 'granted'
      ) {
        return false;
      }

      const isAwayFromTab = document.hidden || !document.hasFocus();
      if (!forceEvenWhenFocused && !isAwayFromTab) {
        return false;
      }

      try {
        const osNotif = new window.Notification(title, {
          body,
          tag: itemId ? `riton-${itemId}` : 'riton-hackathon-pending-update',
          silent: false,
        });
        osNotif.onclick = () => {
          window.focus();
          if (itemId) {
            const target = itemsByIdRef.current.get(itemId);
            if (target) setSelectedItem(target);
          }
          osNotif.close();
        };
        return true;
      } catch {
        return false;
      }
    },
    [browserNotifyEnabled],
  );

  const fireNotifications = useCallback(
    (newAlerts: AppNotification[]) => {
      if (newAlerts.length === 0) return;

      setNotifications((prev) => [...newAlerts, ...prev].slice(0, 50));
      setActiveToasts((prev) => [...newAlerts, ...prev].slice(0, 4));

      if (soundEnabled) {
        void playNotificationChime(soundPreset);
      }

      const toastIds = new Set(newAlerts.map((n) => n.id));
      window.setTimeout(() => {
        setActiveToasts((prev) => prev.filter((t) => !toastIds.has(t.id)));
      }, 12_000);

      const first = newAlerts[0];
      const body =
        newAlerts.length === 1
          ? `${first.detail} — ${first.repoName}`
          : `${first.detail} و ${newAlerts.length - 1} مورد جدید دیگر`;
      sendOsNotification(first.title, body, first.itemId, false);
    },
    [soundEnabled, soundPreset, sendOsNotification],
  );

  const fireNotificationsRef = useRef(fireNotifications);
  useEffect(() => {
    fireNotificationsRef.current = fireNotifications;
  }, [fireNotifications]);

  const loadProjectStatus = useCallback(
    async (options: { forceRefresh?: boolean; silent?: boolean } = {}) => {
      const { forceRefresh = false, silent = false } = options;

      const activeAborted = Boolean(activeControllerRef.current?.signal.aborted);
      if (inFlightRef.current && !activeAborted) {
        const ageMs = Date.now() - inFlightStartedAtRef.current;
        if (!forceRefresh && ageMs < IN_FLIGHT_WATCHDOG_MS) {
          return;
        }
        // Manual refresh or stalled background sync: abort the stale request and start fresh
        activeControllerRef.current?.abort();
        activeControllerRef.current = null;
      }

      const reqId = ++requestSeqRef.current;
      const isLatest = () => requestSeqRef.current === reqId;
      const controller = new AbortController();
      activeControllerRef.current = controller;
      inFlightRef.current = true;
      inFlightStartedAtRef.current = Date.now();

      if (!silent) {
        if (forceRefresh) setRefreshing(true);
        else setLoading(true);
        setErrorCode(null);
        setErrorMessage(null);
      }

      try {
        // Skip redundant /api/auth/status round-trip once authenticated; /api/project-status returns 401 if session expires
        if (!isAuthenticatedRef.current) {
          const { response: authRes, data: authJson } =
            await fetchJsonWithTimeout<AuthStatusResponse>(
              '/api/auth/status',
              AUTH_FETCH_TIMEOUT_MS,
              controller.signal,
            );
          if (!isLatest()) return;
          if (!authRes.ok) {
            throw new NonJsonResponseError(authRes.status, false);
          }
          setAuthStatus(authJson);
          isAuthenticatedRef.current = Boolean(authJson.authenticated);

          if (!authJson.authenticated) {
            setData(null);
            prevItemsRef.current = null;
            setErrorCode('NEEDS_AUTH');
            return;
          }
        }

        const endpoint = forceRefresh ? '/api/project-status?refresh=1' : '/api/project-status';
        const { response: resp, data: payload } = await fetchJsonWithTimeout<
          ProjectStatusResponse & {
            code?: string;
            error?: string;
            resetAt?: string | null;
            oauthConfigured?: boolean;
          }
        >(endpoint, STATUS_FETCH_TIMEOUT_MS, controller.signal);
        if (!isLatest()) return;

        if (!resp.ok) {
          if (payload.code === 'NEEDS_AUTH' || payload.code === 'UNAUTHORIZED') {
            isAuthenticatedRef.current = false;
            setAuthStatus((prev) => ({
              authenticated: false,
              authMode: 'none',
              oauthConfigured: Boolean(payload.oauthConfigured ?? prev?.oauthConfigured),
            }));
            setData(null);
            prevItemsRef.current = null;
            setErrorCode(payload.code);
            setErrorMessage(payload.error || null);
            return;
          }

          if (payload.code === 'RATE_LIMITED') {
            const fallbackResetIso = payload.resetAt || new Date(Date.now() + 60_000).toISOString();
            setRateLimitResetAt(fallbackResetIso);
            const resetMs = new Date(fallbackResetIso).getTime();
            if (Number.isFinite(resetMs) && resetMs > Date.now()) {
              const waitSeconds = Math.ceil((resetMs - Date.now()) / 1000);
              nextSyncAtRef.current = resetMs;
              setSecondsUntilSync(waitSeconds);
            }
            setErrorCode('RATE_LIMITED');
            setErrorMessage(payload.error || 'سهمیه درخواست‌های گیتهاب موقتاً تکمیل شده است.');
            setData((current) => {
              if (current) return current;
              const cached = loadCachedSnapshot();
              if (cached) prevItemsRef.current = cached.items;
              return cached;
            });
            return;
          }

          consecutiveFailuresRef.current += 1;
          const retrySeconds = Math.min(60, AUTO_SYNC_SECONDS + consecutiveFailuresRef.current * 10);
          nextSyncAtRef.current = Date.now() + retrySeconds * 1000;
          setSecondsUntilSync(retrySeconds);

          if (!silent || consecutiveFailuresRef.current >= 2) {
            setErrorCode(payload.code || 'API_ERROR');
            setErrorMessage(
              payload.error ||
                'خطا در دریافت اطلاعات از گیتهاب. همگام‌سازی خودکار مجدداً تلاش می‌کند.',
            );
          }
          return;
        }

        isAuthenticatedRef.current = true;

        if (prevItemsRef.current !== null) {
          const detected = detectNewNotifications(prevItemsRef.current, payload.items);
          if (detected.length > 0) {
            fireNotificationsRef.current(detected);
          }
        }
        prevItemsRef.current = payload.items;

        if (payload.isStale) {
          consecutiveFailuresRef.current += 1;
          const isRateLimited = payload.rateLimit?.remaining === 0;
          if (isRateLimited && payload.rateLimit?.resetAt) {
            setRateLimitResetAt(payload.rateLimit.resetAt);
            const resetMs = new Date(payload.rateLimit.resetAt).getTime();
            if (Number.isFinite(resetMs) && resetMs > Date.now()) {
              nextSyncAtRef.current = resetMs;
              setSecondsUntilSync(Math.ceil((resetMs - Date.now()) / 1000));
            }
          } else {
            const retrySeconds = Math.min(60, AUTO_SYNC_SECONDS + consecutiveFailuresRef.current * 10);
            nextSyncAtRef.current = Date.now() + retrySeconds * 1000;
            setSecondsUntilSync(retrySeconds);
          }
          setErrorCode(isRateLimited ? 'RATE_LIMITED' : 'API_ERROR');
          setErrorMessage(
            payload.staleReason ||
              'دریافت اطلاعات تازه از گیتهاب ناموفق بود؛ آخرین وضعیت ذخیره‌شده نمایش داده می‌شود.',
          );
        } else {
          consecutiveFailuresRef.current = 0;
          saveCachedSnapshot(payload);
          setErrorCode(null);
          setErrorMessage(null);
          setRateLimitResetAt(null);
          nextSyncAtRef.current = Date.now() + AUTO_SYNC_SECONDS * 1000;
          setSecondsUntilSync(AUTO_SYNC_SECONDS);
        }

        setData(payload);
        setForceOAuthView(false);

        setSelectedItem((current) => {
          if (!current) return null;
          return payload.items.find((it) => it.id === current.id) || current;
        });
      } catch (err) {
        // Ignore aborts caused by a newer request superseding this one or component unmount
        if (!isLatest() || controller.signal.aborted) {
          return;
        }

        consecutiveFailuresRef.current += 1;
        const retrySeconds = Math.min(60, AUTO_SYNC_SECONDS + consecutiveFailuresRef.current * 10);
        nextSyncAtRef.current = Date.now() + retrySeconds * 1000;
        setSecondsUntilSync(retrySeconds);

        const isTimeout = err instanceof Error && err.name === 'TimeoutError';
        const message =
          err instanceof NonJsonResponseError
            ? err.message
            : isTimeout
              ? 'پاسخ گیتهاب بیش از حد طول کشید. همگام‌سازی خودکار مجدداً تلاش می‌کند.'
              : 'امکان ارتباط با سرور وجود ندارد. همگام‌سازی خودکار مجدداً تلاش می‌کند.';

        if (!silent || consecutiveFailuresRef.current >= 2) {
          setErrorCode(err instanceof NonJsonResponseError ? 'API_ERROR' : 'NETWORK_ERROR');
          setErrorMessage(message);
        }

        if (!silent) {
          setData((current) => {
            if (current) return current;
            const cached = loadCachedSnapshot();
            if (cached) prevItemsRef.current = cached.items;
            return cached;
          });
        }
      } finally {
        if (isLatest()) {
          inFlightRef.current = false;
          activeControllerRef.current = null;
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    loadProjectStatus({ forceRefresh: false, silent: false });
    return () => {
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      inFlightRef.current = false;
    };
  }, [loadProjectStatus]);

  // Stall watchdog & wake/reconnect recovery: active unless explicitly unauthenticated
  const canAutoRecover = authStatus === null || authStatus.authenticated;

  useEffect(() => {
    if (!canAutoRecover) return;

    const clearStalledInFlight = () => {
      const now = Date.now();
      if (inFlightRef.current && now - inFlightStartedAtRef.current >= IN_FLIGHT_WATCHDOG_MS) {
        activeControllerRef.current?.abort();
        activeControllerRef.current = null;
        inFlightRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    };

    const watchdogTimer = window.setInterval(clearStalledInFlight, 2000);

    const handleWakeOrReconnect = () => {
      clearStalledInFlight();
      if (autoSyncEnabled) {
        if (consecutiveFailuresRef.current > 0 || !navigator.onLine) {
          nextSyncAtRef.current = Math.min(nextSyncAtRef.current, Date.now());
        }
        const now = Date.now();
        if (rateLimitResetAt) {
          const resetMs = new Date(rateLimitResetAt).getTime();
          if (Number.isFinite(resetMs) && now < resetMs) return;
          setRateLimitResetAt(null);
        }
        if (!inFlightRef.current && nextSyncAtRef.current <= now) {
          nextSyncAtRef.current = now + AUTO_SYNC_SECONDS * 1000;
          setSecondsUntilSync(AUTO_SYNC_SECONDS);
          void loadProjectStatus({ forceRefresh: false, silent: true });
        }
      }
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        handleWakeOrReconnect();
      }
    };

    const handleOnline = () => {
      nextSyncAtRef.current = Date.now();
      handleWakeOrReconnect();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWakeOrReconnect);
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearInterval(watchdogTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWakeOrReconnect);
      window.removeEventListener('online', handleOnline);
    };
  }, [canAutoRecover, autoSyncEnabled, rateLimitResetAt, loadProjectStatus]);

  // 30-second wall-clock automatic sync timer
  useEffect(() => {
    if (!autoSyncEnabled || !canAutoRecover) return;

    const tick = () => {
      const now = Date.now();

      if (inFlightRef.current && now - inFlightStartedAtRef.current >= IN_FLIGHT_WATCHDOG_MS) {
        activeControllerRef.current?.abort();
        activeControllerRef.current = null;
        inFlightRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }

      if (rateLimitResetAt) {
        const resetMs = new Date(rateLimitResetAt).getTime();
        if (Number.isFinite(resetMs) && now < resetMs) {
          setSecondsUntilSync(Math.ceil((resetMs - now) / 1000));
          return;
        }
        // Rate-limit window has passed — clear pause and sync immediately
        setRateLimitResetAt(null);
        nextSyncAtRef.current = now;
      }

      const remainingMs = nextSyncAtRef.current - now;
      if (remainingMs <= 0) {
        if (!inFlightRef.current) {
          nextSyncAtRef.current = now + AUTO_SYNC_SECONDS * 1000;
          setSecondsUntilSync(AUTO_SYNC_SECONDS);
          void loadProjectStatus({ forceRefresh: false, silent: true });
        } else {
          setSecondsUntilSync(0);
        }
      } else {
        setSecondsUntilSync(Math.ceil(remainingMs / 1000));
      }
    };

    const timer = window.setInterval(tick, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [autoSyncEnabled, canAutoRecover, rateLimitResetAt, loadProjectStatus]);

  const handleToggleSound = () => {
    unlockNotificationAudio();
    setSoundEnabled((prev) => {
      const next = !prev;
      window.localStorage.setItem('riton-sound-enabled', next ? '1' : '0');
      if (next) void playNotificationChime(soundPreset);
      return next;
    });
  };

  const handleChangeSoundPreset = (nextPreset: NotificationSoundPreset) => {
    unlockNotificationAudio();
    setSoundPreset(nextPreset);
    window.localStorage.setItem('riton-sound-preset', nextPreset);
    if (soundEnabled) {
      void playNotificationChime(nextPreset);
    }
  };

  const handleToggleBrowserNotify = async () => {
    unlockNotificationAudio();
    setOsNotifyNote(null);

    if (typeof window === 'undefined' || !('Notification' in window)) {
      setOsNotifyNote('مرورگر فعلی از نوتیفیکیشن سیستم‌عامل پشتیبانی نمی‌کند.');
      return;
    }

    if (window.Notification.permission === 'granted') {
      const next = !browserNotifyEnabled;
      setBrowserNotifyEnabled(next);
      window.localStorage.setItem('riton-browser-notify', next ? '1' : '0');
      return;
    }

    if (window.Notification.permission === 'denied') {
      setBrowserPermission('denied');
      setOsNotifyNote(
        'دسترسی اعلان در مرورگر مسدود است. از تنظیمات مرورگر (آیکون قفل کنار آدرس) اعلان را Allow کنید یا صفحه را در تب مستقل باز کنید.',
      );
      return;
    }

    try {
      const result = await window.Notification.requestPermission();
      setBrowserPermission(result);
      if (result === 'granted') {
        setBrowserNotifyEnabled(true);
        window.localStorage.setItem('riton-browser-notify', '1');
        setOsBannerDismissed(true);
        if (soundEnabled) void playNotificationChime(soundPreset);
        sendOsNotification(
          'اعلان سیستم‌عامل فعال شد',
          'هر زمان در تب یا پنجره دیگری باشید و مورد جدیدی در پروژه ثبت شود، اینجا مطلع می‌شوید.',
          undefined,
          true,
        );
      } else {
        setOsNotifyNote(
          'مرورگر مجوز اعلان سیستم‌عامل را در این قاب تایید نکرد. برای اعلان سیستم‌عامل، صفحه را در یک تب مستقل باز کنید و مجوز اعلان را فعال نمایید.',
        );
      }
    } catch {
      setOsNotifyNote(
        'در محیط پیش‌نمایش داخلی ممکن است مرورگر اجازه نوتیفیکیشن سیستم‌عامل را محدود کند. برای اعلان سیستم‌عامل صفحه را در تب مستقل باز کنید.',
      );
    }
  };

  const handleTestNotification = async () => {
    unlockNotificationAudio();
    setOsNotifyNote(null);

    if (soundEnabled) {
      await playNotificationChime(soundPreset);
    }

    const testAlert: AppNotification = {
      id: `test-${Date.now()}`,
      itemId: data?.items[0]?.id || '',
      title: 'تست اعلان و صدا',
      detail: 'اعلان صوتی و درون‌صفحه‌ای با موفقیت فعال است.',
      repoName: data?.projectTitle || 'Riton Hackathon ID 2026',
      createdAt: new Date().toISOString(),
      read: true,
    };

    setActiveToasts((prev) => [testAlert, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setActiveToasts((prev) => prev.filter((t) => t.id !== testAlert.id));
    }, 6000);

    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (window.Notification.permission === 'default') {
        await handleToggleBrowserNotify();
        return;
      }
      if (window.Notification.permission === 'granted' && browserNotifyEnabled) {
        sendOsNotification(
          'تست اعلان سیستم‌عامل · Riton Hackathon ID 2026',
          'هنگامی که در تب یا پنجره دیگری باشید، موارد جدید به‌همین شکل در سیستم‌عامل نمایش داده می‌شوند.',
          undefined,
          true,
        );
      } else if (window.Notification.permission === 'denied') {
        setOsNotifyNote(
          'صدای اعلان تست شد، اما دسترسی اعلان سیستم‌عامل در مرورگر مسدود است. برای فعال‌سازی آن را در تب مستقل مرورگر Allow کنید.',
        );
      }
    }
  };

  const handleLogout = async () => {
    activeControllerRef.current?.abort();
    activeControllerRef.current = null;
    inFlightRef.current = false;
    isAuthenticatedRef.current = false;
    consecutiveFailuresRef.current = 0;
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
    } finally {
      setData(null);
      prevItemsRef.current = null;
      setSelectedItem(null);
      loadProjectStatus({ forceRefresh: false, silent: false });
    }
  };

  const itemsById = useMemo(() => {
    const map = new Map<string, TrackedItem>();
    for (const item of data?.items || []) {
      map.set(item.id, item);
    }
    itemsByIdRef.current = map;
    return map;
  }, [data]);

  const peopleRoster = useMemo<PersonRosterEntry[]>(() => {
    if (!data) return [];
    const map = new Map<string, PersonRosterEntry>();

    const ensure = (person: PersonInfo) => {
      let entry = map.get(person.id);
      if (!entry) {
        entry = { person, actionCount: 0, waitingCount: 0 };
        map.set(person.id, entry);
      }
      return entry;
    };

    for (const item of data.items) {
      if (item.pendingKind === 'completed') continue;
      for (const actor of item.waitingOn) {
        ensure(actor).actionCount += 1;
      }
      if (item.pendingKind !== 'backlog') {
        for (const requester of item.requestersWaiting) {
          ensure(requester).waitingCount += 1;
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (b.actionCount !== a.actionCount) return b.actionCount - a.actionCount;
      if (b.waitingCount !== a.waitingCount) return b.waitingCount - a.waitingCount;
      return a.person.displayName.localeCompare(b.person.displayName);
    });
  }, [data]);

  const matchesCommonFilters = useCallback(
    (item: TrackedItem) => {
      if (!showCompleted && item.pendingKind === 'completed') return false;
      if (selectedRepoId && item.repoId !== selectedRepoId) return false;

      if (item.pendingKind !== 'completed') {
        if (actionFilter === 'active') {
          if (item.pendingKind === 'backlog' || item.pendingKind === 'blocked') {
            return false;
          }
        } else if (actionFilter === 'implementation') {
          const hasImplAction = (item.actions ?? []).some(
            (a) => a.pendingCategory === 'implementation',
          );
          if (
            !hasImplAction &&
            item.pendingKind !== 'implementation' &&
            item.pendingKind !== 'changes_requested' &&
            item.pendingKind !== 'commented_awaiting_author' &&
            item.pendingKind !== 'unassigned_implementation' &&
            !(
              (item.pendingKind === 'mentioned_awaiting_response' ||
                item.pendingKind === 'waiting_on_external') &&
              item.pendingCategory === 'implementation'
            )
          ) {
            return false;
          }
        } else if (actionFilter === 'code_review') {
          const hasReviewAction = (item.actions ?? []).some(
            (a) => a.pendingCategory === 'code_review',
          );
          if (
            !hasReviewAction &&
            item.pendingKind !== 'code_review' &&
            item.pendingKind !== 'ready_to_merge' &&
            item.pendingKind !== 'unassigned_review' &&
            !(
              (item.pendingKind === 'mentioned_awaiting_response' ||
                item.pendingKind === 'waiting_on_external') &&
              item.pendingCategory === 'code_review'
            )
          ) {
            return false;
          }
        } else if (actionFilter === 'backlog_blocked') {
          if (item.pendingKind !== 'backlog' && item.pendingKind !== 'blocked') {
            return false;
          }
        }
      }

      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const haystack = [
          item.title,
          item.number !== null ? `#${item.number}` : '',
          item.repoName,
          item.projectStatus || '',
          item.waitingSummary,
          item.requesterContext || '',
          ...item.waitingOn.map((p) => `${p.displayName} ${p.handle || ''}`),
          ...item.requestersWaiting.map((p) => `${p.displayName} ${p.handle || ''}`),
          ...item.assignees.map((p) => `${p.displayName} ${p.handle || ''}`),
          ...item.linkedPrs.map((pr) => `${pr.repoName || ''} #${pr.number} ${pr.title}`),
          ...(item.prerequisites ?? []).map(
            (pr) => `${pr.refRepoName || ''} ${pr.refNumber != null ? `#${pr.refNumber}` : ''} ${pr.label}`,
          ),
          ...(item.externalWaitingOn ?? []).map(
            (ext) =>
              `${ext.person ? `${ext.person.displayName} ${ext.person.handle || ''}` : ''} ${ext.targetRepoName} ${ext.targetNumber != null ? `#${ext.targetNumber}` : ''} ${ext.targetTitle}`,
          ),
          ...(item.blockingItems ?? []).map(
            (dep) => `${dep.repoName} ${dep.number != null ? `#${dep.number}` : ''} ${dep.title}`,
          ),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    },
    [showCompleted, selectedRepoId, actionFilter, searchQuery],
  );

  const sortTrackedItems = useCallback(
    (list: TrackedItem[]) =>
      [...list].sort((a, b) => {
        if (a.pendingKind === 'completed' && b.pendingKind !== 'completed') return 1;
        if (a.pendingKind !== 'completed' && b.pendingKind === 'completed') return -1;

        if (sortMode === 'recent_updated') {
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        }
        if (sortMode === 'repo') {
          const repoCmp = a.repoName.localeCompare(b.repoName);
          if (repoCmp !== 0) return repoCmp;
        }
        return new Date(a.waitingSince).getTime() - new Date(b.waitingSince).getTime();
      }),
    [sortMode],
  );

  const filteredItems = useMemo<TrackedItem[]>(() => {
    if (!data) return [];

    const matches = data.items.filter((item) => {
      if (!matchesCommonFilters(item)) return false;

      if (selectedPersonId) {
        if (viewMode === 'waiting_for') {
          if (!item.requestersWaiting.some((p) => p.id === selectedPersonId)) return false;
        } else if (viewMode === 'action_by') {
          if (!item.waitingOn.some((p) => p.id === selectedPersonId)) return false;
        } else {
          const involved =
            item.waitingOn.some((p) => p.id === selectedPersonId) ||
            item.requestersWaiting.some((p) => p.id === selectedPersonId) ||
            Boolean(item.externalWaitingOn?.some((ext) => ext.person?.id === selectedPersonId));
          if (!involved) return false;
        }
      }

      return true;
    });

    return sortTrackedItems(matches);
  }, [data, matchesCommonFilters, selectedPersonId, viewMode, sortTrackedItems]);

  const externalDependentItemsForPerson = useMemo<TrackedItem[]>(() => {
    if (!data || !selectedPersonId || viewMode !== 'action_by') return [];
    const matches = data.items.filter((item) => {
      if (item.pendingKind === 'completed') return false;
      if (!matchesCommonFilters(item)) return false;
      if (item.waitingOn.some((p) => p.id === selectedPersonId)) return false;
      return Boolean(item.externalWaitingOn?.some((ext) => ext.person?.id === selectedPersonId));
    });
    return sortTrackedItems(matches);
  }, [data, selectedPersonId, viewMode, matchesCommonFilters, sortTrackedItems]);

  const visibleRepos = useMemo(() => {
    if (!data) return [];
    if (selectedRepoId) {
      return data.repositories.filter((r) => r.id === selectedRepoId);
    }
    return data.repositories;
  }, [data, selectedRepoId]);

  const hasActiveFilters = Boolean(
    selectedRepoId ||
      selectedPersonId ||
      actionFilter !== 'active' ||
      searchQuery.trim() !== '' ||
      showCompleted,
  );

  const resetFilters = () => {
    setSelectedRepoId(null);
    setSelectedPersonId(null);
    setActionFilter('active');
    setSearchQuery('');
    setShowCompleted(false);
  };

  const handleInspectNotification = (itemId: string) => {
    const found = itemsById.get(itemId);
    if (found) setSelectedItem(found);
    setNotifications((prev) =>
      prev.map((n) => (n.itemId === itemId ? { ...n, read: true } : n)),
    );
  };

  const needsAuth =
    forceOAuthView || errorCode === 'NEEDS_AUTH' || errorCode === 'UNAUTHORIZED';
  const backlogBlockedTotal = (data?.summary.backlogCount || 0) + (data?.summary.blockedCount || 0);
  const showOsPromptBar =
    Boolean(data) && browserPermission === 'default' && !osBannerDismissed;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Top Bar: Strict 3-Zone Contract */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <span
            dir="ltr"
            className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0"
          >
            {data?.projectTitle || 'Riton Hackathon ID 2026'}
          </span>

          <nav
            aria-label="نمای نمایش"
            className="hidden md:flex items-center gap-6 text-sm font-medium h-full"
          >
            {(
              [
                { id: 'action_by', label: 'باید اقدام کنند' },
                { id: 'waiting_for', label: 'منتظر دیگرانند' },
                { id: 'repos', label: 'بر اساس ریپو' },
                { id: 'table', label: 'جدول کامل ایشوها' },
              ] as const
            ).map((tab) => {
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewMode(tab.id)}
                  className={`h-full inline-flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-blue-600 text-slate-900 dark:text-white'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => loadProjectStatus({ forceRefresh: true, silent: false })}
              disabled={refreshing || loading}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'در حال بروزرسانی...' : 'بروزرسانی'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto">
        {loading && !data ? (
          <div className="p-6 max-w-6xl mx-auto space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-20 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
                />
              ))}
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-14 px-5 flex items-center justify-between animate-pulse">
                  <div className="h-4 w-72 bg-slate-200 dark:bg-slate-800 rounded" />
                  <div className="h-4 w-24 bg-slate-200 dark:bg-slate-800 rounded" />
                </div>
              ))}
            </div>
          </div>
        ) : needsAuth ? (
          <ConnectGitHubView
            oauthConfigured={Boolean(authStatus?.oauthConfigured)}
            errorMessage={errorCode === 'UNAUTHORIZED' ? errorMessage : null}
            onConnected={() => {
              setForceOAuthView(false);
              loadProjectStatus({ forceRefresh: true, silent: false });
            }}
            onRetry={() => {
              setForceOAuthView(false);
              loadProjectStatus({ forceRefresh: true, silent: false });
            }}
          />
        ) : errorMessage && !data ? (
          <div className="max-w-2xl mx-auto py-16 px-6">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-4">
              <div className="flex items-center gap-2.5 text-rose-700 dark:text-rose-400 font-semibold">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <h1>خطا در دریافت اطلاعات پروژه</h1>
              </div>
              <p className="text-sm leading-7 text-slate-600 dark:text-slate-400">{errorMessage}</p>
              {rateLimitResetAt && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  زمان ریست سهمیه گیتهاب: <span className="font-mono">{formatClockTime(rateLimitResetAt)}</span>
                </p>
              )}
              <div className="pt-2 flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={() => loadProjectStatus({ forceRefresh: true, silent: false })}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
                >
                  تلاش مجدد
                </button>
                {errorCode === 'RATE_LIMITED' &&
                  authStatus?.oauthConfigured &&
                  authStatus.authMode === 'token' && (
                    <button
                      type="button"
                      onClick={() => setForceOAuthView(true)}
                      className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                    >
                      ورود با حساب گیتهاب خودتان (OAuth)
                    </button>
                  )}
                {authStatus?.authMode === 'oauth' && (
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                  >
                    قطع اتصال
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : data ? (
          <div className="flex flex-col lg:flex-row min-h-[calc(100vh-3.5rem)]">
            {/* Sidebar */}
            <aside className="w-full lg:w-[276px] shrink-0 border-b lg:border-b-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-5 flex flex-col justify-between gap-6">
              <div className="space-y-6">
                <section aria-label="ریپازیتوری‌های متصل">
                  <div className="px-2 pb-2 flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>ریپازیتوری‌های متصل</span>
                    <span className="font-mono tabular-nums">{data.repositories.length}</span>
                  </div>
                  <div className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => setSelectedRepoId(null)}
                      className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                        selectedRepoId === null
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white font-semibold'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <span>همه ریپازیتوری‌ها</span>
                      <span className="font-mono tabular-nums">{data.summary.activePending}</span>
                    </button>

                    {data.repositories.map((repo) => {
                      const active = selectedRepoId === repo.id;
                      return (
                        <button
                          key={repo.id}
                          type="button"
                          onClick={() => setSelectedRepoId(active ? null : repo.id)}
                          className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <span dir="ltr" className="font-mono truncate">
                            {repo.name}
                          </span>
                          <span
                            className={`font-mono tabular-nums shrink-0 ${
                              repo.pendingCount > 0
                                ? 'text-slate-700 dark:text-slate-200 font-medium'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {repo.pendingCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section
                  aria-label="اعضای تیم"
                  className="pt-4 border-t border-slate-200 dark:border-slate-800"
                >
                  <div className="px-2 pb-2 flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span>اعضای تیم</span>
                    <span className="text-[11px] font-normal text-slate-400">اقدام / منتظر</span>
                  </div>

                  {peopleRoster.length === 0 ? (
                    <p className="px-2 text-xs text-slate-400 dark:text-slate-500">
                      موردی منتظر شخص خاصی نیست.
                    </p>
                  ) : (
                    <div className="space-y-0.5 max-h-72 overflow-y-auto">
                      {peopleRoster.map((entry) => {
                        const active = selectedPersonId === entry.person.id;
                        return (
                          <button
                            key={entry.person.id}
                            type="button"
                            onClick={() =>
                              setSelectedPersonId(active ? null : entry.person.id)
                            }
                            className={`w-full px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              active
                                ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <PersonAvatar person={entry.person} size="xs" />
                              <span className="truncate">{entry.person.displayName}</span>
                            </div>
                            <span
                              className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0"
                              title={`${entry.actionCount} مورد باید اقدام کند · خودش منتظر ${entry.waitingCount} مورد است`}
                            >
                              {entry.actionCount} / {entry.waitingCount}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Sidebar Footer: Auto-Sync, Sound & Theme */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs text-slate-500 dark:text-slate-400">
                <div className="px-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-slate-700 dark:text-slate-300 font-medium">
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
                    onClick={() => {
                      const next = !autoSyncEnabled;
                      if (next) {
                        const fetchedMs = data?.fetchedAt ? new Date(data.fetchedAt).getTime() : 0;
                        const isDue = !Number.isFinite(fetchedMs) || Date.now() - fetchedMs >= 25_000;
                        nextSyncAtRef.current = isDue
                          ? Date.now()
                          : Date.now() + AUTO_SYNC_SECONDS * 1000;
                        setSecondsUntilSync(isDue ? 0 : AUTO_SYNC_SECONDS);
                      }
                      setAutoSyncEnabled(next);
                    }}
                    aria-label={autoSyncEnabled ? 'توقف بروزرسانی خودکار' : 'شروع بروزرسانی خودکار'}
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                  >
                    {autoSyncEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
                  <button
                    type="button"
                    onClick={handleToggleSound}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {soundEnabled ? (
                      <Volume2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                    )}
                    <span>{soundEnabled ? 'صدا روشن' : 'بی‌صدا'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDarkMode((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                    <span>{darkMode ? 'روشن' : 'تیره'}</span>
                  </button>

                  {data.authMode === 'oauth' && (
                    <button
                      type="button"
                      onClick={handleLogout}
                      aria-label="خروج"
                      className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </aside>

            {/* Primary Viewport */}
            <div className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 space-y-6">
              {/* Mobile View Switcher */}
              <div className="grid grid-cols-4 md:hidden gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-lg">
                {(
                  [
                    { id: 'action_by', label: 'باید اقدام کنند' },
                    { id: 'waiting_for', label: 'منتظرند' },
                    { id: 'repos', label: 'ریپوها' },
                    { id: 'table', label: 'جدول' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setViewMode(tab.id)}
                    className={`py-1.5 px-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer truncate ${
                      viewMode === tab.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Clean 1-click OS Notification Opt-In Bar (only shown until granted or dismissed) */}
              {showOsPromptBar && (
                <div className="px-4 py-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-between gap-4 flex-wrap text-xs">
                  <div className="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
                    <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>
                      برای دریافت نوتیفیکیشن سیستم‌عامل و صدا هنگام کار در تب یا پنجره دیگر، اعلان مرورگر را فعال کنید.
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={handleToggleBrowserNotify}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      فعال‌سازی اعلان سیستم‌عامل
                    </button>
                    <button
                      type="button"
                      onClick={() => setOsBannerDismissed(true)}
                      aria-label="بستن"
                      className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="px-4 py-3 text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-lg flex items-center justify-between gap-4"
                >
                  <span>{errorMessage}</span>
                  <button
                    type="button"
                    onClick={() => loadProjectStatus({ forceRefresh: true, silent: false })}
                    className="font-semibold underline whitespace-nowrap cursor-pointer"
                  >
                    تلاش مجدد
                  </button>
                </div>
              )}

              {/* Summary Strip */}
              <section
                aria-label="خلاصه وضعیت موارد در انتظار"
                className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
              >
                <div className="bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">موارد در انتظار اقدام</div>
                  <div className="mt-1.5 flex items-baseline gap-2 flex-wrap">
                    <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                      {data.summary.activePending}
                    </span>
                    <span className="text-xs text-slate-400 dark:text-slate-500">
                      در {data.repositories.length} ریپازیتوری
                    </span>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">منتظر پیاده‌سازی / اصلاح</div>
                  <div className="mt-1.5 flex items-baseline gap-2 flex-wrap">
                    <span className="text-2xl font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                      {data.summary.implementationPending}
                    </span>
                    {data.summary.changesRequested > 0 && (
                      <span className="text-xs text-rose-600 dark:text-rose-400 tabular-nums">
                        {data.summary.changesRequested} پس از ریویو
                      </span>
                    )}
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">منتظر Code Review</div>
                  <div className="mt-1.5 flex items-baseline gap-2 flex-wrap">
                    <span className="text-2xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {data.summary.codeReviewPending}
                    </span>
                    {data.summary.readyToMerge > 0 && (
                      <span className="text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {data.summary.readyToMerge} آماده Merge
                      </span>
                    )}
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 p-4 sm:p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">بک‌لاگ و مسدود</div>
                  <div className="mt-1.5 flex items-baseline gap-2 flex-wrap">
                    <span className="text-2xl font-bold font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {backlogBlockedTotal}
                    </span>
                    <span className="text-xs text-slate-400 dark:text-slate-500">
                      آخرین همگام‌سازی {formatClockTime(data.fetchedAt, true)}
                    </span>
                  </div>
                </div>
              </section>

              {/* Workspace Filter, Search & Notification Toolbar */}
              <section className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-lg overflow-x-auto">
                  {(
                    [
                      { id: 'active', label: `فعال‌ها (${data.summary.activePending})` },
                      { id: 'code_review', label: `Code Review (${data.summary.codeReviewPending})` },
                      { id: 'implementation', label: `پیاده‌سازی و اصلاح (${data.summary.implementationPending})` },
                      { id: 'backlog_blocked', label: `بک‌لاگ و مسدود (${backlogBlockedTotal})` },
                      { id: 'all', label: `همه (${data.summary.totalPending})` },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setActionFilter(opt.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                        actionFilter === opt.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
                  <div className="relative flex-1 sm:w-52">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="جستجوی ایشو، فرد یا ریپو..."
                      className="w-full pr-9 pl-8 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="پاک کردن جستجو"
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <select
                    aria-label="مرتب‌سازی"
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value as SortMode)}
                    className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 cursor-pointer"
                  >
                    <option value="oldest_waiting">قدیمی‌ترین انتظار</option>
                    <option value="recent_updated">جدیدترین تغییر</option>
                    <option value="repo">بر اساس ریپازیتوری</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => setNotificationsOpen((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                      notificationsOpen || unreadCount > 0
                        ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Bell className="w-3.5 h-3.5" />
                    <span>اعلان‌ها{unreadCount > 0 ? ` (${unreadCount})` : ''}</span>
                  </button>

                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 select-none whitespace-nowrap cursor-pointer px-1">
                    <input
                      type="checkbox"
                      checked={showCompleted}
                      onChange={(e) => setShowCompleted(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="tabular-nums">انجام‌شده ({data.summary.completedCount})</span>
                  </label>
                </div>
              </section>

              {/* Notification History, Sound & OS Settings Panel */}
              <NotificationPanel
                open={notificationsOpen}
                notifications={notifications}
                soundEnabled={soundEnabled}
                soundPreset={soundPreset}
                browserPermission={browserPermission}
                browserNotifyEnabled={browserNotifyEnabled}
                osNotifyNote={osNotifyNote}
                onToggleSound={handleToggleSound}
                onChangeSoundPreset={handleChangeSoundPreset}
                onToggleBrowserNotify={handleToggleBrowserNotify}
                onTestNotification={handleTestNotification}
                onMarkAllRead={() =>
                  setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
                }
                onClearAll={() => {
                  setNotifications([]);
                  setActiveToasts([]);
                }}
                onInspect={handleInspectNotification}
                onClose={() => setNotificationsOpen(false)}
                itemsById={itemsById}
              />

              {(selectedRepoId || selectedPersonId) && (
                <div className="flex items-center justify-between gap-4 text-xs text-slate-600 dark:text-slate-400 px-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span>فیلتر فعال:</span>
                    {selectedRepoId && (
                      <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {data.repositories.find((r) => r.id === selectedRepoId)?.name}
                      </span>
                    )}
                    {selectedRepoId && selectedPersonId && <span aria-hidden="true">·</span>}
                    {selectedPersonId && (
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {peopleRoster.find((p) => p.person.id === selectedPersonId)?.person.displayName}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="text-blue-600 dark:text-blue-400 hover:underline font-medium whitespace-nowrap cursor-pointer"
                  >
                    پاک کردن فیلترها
                  </button>
                </div>
              )}

              {/* Active View Body */}
              {filteredItems.length === 0 &&
              externalDependentItemsForPerson.length === 0 &&
              viewMode !== 'repos' ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl py-16 px-6 text-center space-y-3">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {hasActiveFilters
                      ? 'هیچ موردی با فیلتر فعلی پیدا نشد'
                      : 'هیچ مورد فعال در انتظاری وجود ندارد'}
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    {hasActiveFilters
                      ? 'فیلترها یا عبارت جستجو را تغییر دهید تا سایر ایشوهای پروژه نمایش داده شوند.'
                      : 'در حال حاضر هیچ ایشو یا کد ریویوی فعالی در انتظار اقدام نیست.'}
                  </p>
                  {hasActiveFilters && (
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 rounded-lg transition-colors cursor-pointer"
                      >
                        بازگشت به نمای فعال‌ها
                      </button>
                    </div>
                  )}
                </div>
              ) : viewMode === 'action_by' ? (
                <PersonQueueView
                  items={filteredItems}
                  allPendingItems={data.items}
                  externalDependentItems={externalDependentItemsForPerson}
                  onSelectItem={setSelectedItem}
                  onSelectItemById={(id) => {
                    const found = itemsById.get(id);
                    if (found) setSelectedItem(found);
                  }}
                  onFocusPerson={(pid) => setSelectedPersonId(pid)}
                  onViewPersonWaitingFor={(pid) => {
                    setSelectedPersonId(pid);
                    setViewMode('waiting_for');
                  }}
                  selectedPersonId={selectedPersonId}
                />
              ) : viewMode === 'waiting_for' ? (
                <WaitingForView
                  items={filteredItems}
                  onSelectItem={setSelectedItem}
                  onSelectItemById={(id) => {
                    const found = itemsById.get(id);
                    if (found) setSelectedItem(found);
                  }}
                  onFocusPerson={(pid) => setSelectedPersonId(pid)}
                  selectedPersonId={selectedPersonId}
                />
              ) : viewMode === 'repos' ? (
                <RepoMatrixView
                  repositories={visibleRepos}
                  items={filteredItems}
                  onSelectItem={setSelectedItem}
                  onSelectItemById={(id) => {
                    const found = itemsById.get(id);
                    if (found) setSelectedItem(found);
                  }}
                  onSelectRepo={(rid) => {
                    setSelectedRepoId(rid);
                    setViewMode('action_by');
                  }}
                />
              ) : (
                <AllItemsTableView
                  items={filteredItems}
                  onSelectItem={setSelectedItem}
                  onSelectItemById={(id) => {
                    const found = itemsById.get(id);
                    if (found) setSelectedItem(found);
                  }}
                />
              )}
            </div>
          </div>
        ) : null}
      </main>

      <NotificationToasts
        toasts={activeToasts}
        onDismiss={(id) => setActiveToasts((prev) => prev.filter((t) => t.id !== id))}
        onInspect={handleInspectNotification}
      />

      <ItemDetailDrawer
        item={selectedItem}
        onClose={() => setSelectedItem(null)}
        onSelectItemById={(id) => {
          const found = itemsById.get(id);
          if (found) setSelectedItem(found);
        }}
      />
    </div>
  );
}
