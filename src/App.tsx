import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ChevronsDownUp,
  ChevronsUpDown,
  LayoutList,
  LogOut,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Rows3,
  Search,
  SlidersHorizontal,
  Sun,
  UserCheck,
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
  NotificationPopover,
  NotificationToasts,
  type AppNotification,
} from './components/NotificationCenter';
import {
  DashboardSidebarContent,
  MobileFilterDrawer,
  type PersonRosterEntry,
} from './components/DashboardSidebar';
import { PENDING_KIND_META, formatClockTime } from './utils/formatters';
import {
  extractItemMeta,
  generateStandupMarkdown,
  readUrlFilterState,
  writeUrlFilterState,
  type ActionFilter,
  type DensityMode,
  type PriorityFilter,
  type SortMode,
  type ViewMode,
} from './utils/itemMeta';
import {
  DEFAULT_SOUND_PRESET,
  isValidSoundPreset,
  playNotificationChime,
  unlockNotificationAudio,
  type NotificationSoundPreset,
} from './utils/notificationSound';
import { NonJsonResponseError, parseJsonResponse } from './utils/apiClient';

const AUTO_SYNC_SECONDS = 30;
const AUTH_FETCH_TIMEOUT_MS = 12_000;
const STATUS_FETCH_TIMEOUT_MS = 40_000;
const IN_FLIGHT_WATCHDOG_MS = 48_000;
const SNAPSHOT_STORAGE_KEY = 'riton-last-project-snapshot-v1';
const ME_PERSON_STORAGE_KEY = 'riton-me-person-id-v1';
const BASE_TITLE = 'Riton Hackathon ID 2026 — وضعیت موارد در انتظار';

const VIEW_TABS: ReadonlyArray<{ id: ViewMode; label: string; mobileLabel: string }> = [
  { id: 'action_by', label: 'باید اقدام کنند', mobileLabel: 'باید اقدام کنند' },
  { id: 'waiting_for', label: 'منتظر دیگرانند', mobileLabel: 'منتظر دیگرانند' },
  { id: 'repos', label: 'بر اساس ریپو', mobileLabel: 'ریپوها' },
  { id: 'table', label: 'جدول کامل ایشوها', mobileLabel: 'جدول کامل' },
];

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
        title: statusChanged
          ? `تغییر وضعیت به ${meta.label}`
          : `تغییر مسئول اقدام · ${meta.shortLabel}`,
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
  const initialUrl = useMemo(() => readUrlFilterState(), []);
  const initialSnapshot = useMemo(() => loadCachedSnapshot(), []);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('riton-theme') === 'dark';
  });

  // URL-synced workspace filters
  const [viewMode, setViewMode] = useState<ViewMode>(initialUrl.viewMode);
  const [actionFilter, setActionFilter] = useState<ActionFilter>(initialUrl.actionFilter);
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(initialUrl.selectedRepoId);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(initialUrl.selectedPersonId);
  const [searchQuery, setSearchQuery] = useState(initialUrl.searchQuery);
  const [sortMode, setSortMode] = useState<SortMode>(initialUrl.sortMode);
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>(initialUrl.priorityFilter);
  const [showCompleted, setShowCompleted] = useState(initialUrl.showCompleted);
  const [density, setDensity] = useState<DensityMode>(initialUrl.density);
  const [pendingUrlItemId, setPendingUrlItemId] = useState<string | null>(initialUrl.itemId);
  const [selectedItem, setSelectedItem] = useState<TrackedItem | null>(null);

  // Persistent "من کی‌ام؟" teammate identity
  const [currentMeId, setCurrentMeId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(ME_PERSON_STORAGE_KEY) || null;
  });

  // Mobile drawer & collapsible groups & standup copy feedback
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [standupCopied, setStandupCopied] = useState(false);

  // Data, Stale-While-Revalidate, and loading state
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [data, setData] = useState<ProjectStatusResponse | null>(initialSnapshot);
  const [loading, setLoading] = useState(!initialSnapshot);
  const [slowLoadingSeconds, setSlowLoadingSeconds] = useState(0);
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
  const notifButtonRef = useRef<HTMLButtonElement | null>(null);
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

  const prevItemsRef = useRef<TrackedItem[] | null>(initialSnapshot ? initialSnapshot.items : null);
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

  const handleChangeCurrentMe = useCallback((personId: string | null) => {
    setCurrentMeId(personId);
    if (typeof window !== 'undefined') {
      if (personId) window.localStorage.setItem(ME_PERSON_STORAGE_KEY, personId);
      else window.localStorage.removeItem(ME_PERSON_STORAGE_KEY);
    }
  }, []);

  // Sync workspace state to URL query parameters
  useEffect(() => {
    writeUrlFilterState({
      viewMode,
      actionFilter,
      selectedRepoId,
      selectedPersonId,
      searchQuery,
      sortMode,
      priorityFilter,
      showCompleted,
      density,
      itemId: selectedItem?.id ?? pendingUrlItemId,
    });
  }, [
    viewMode,
    actionFilter,
    selectedRepoId,
    selectedPersonId,
    searchQuery,
    sortMode,
    priorityFilter,
    showCompleted,
    density,
    selectedItem,
    pendingUrlItemId,
  ]);

  // Listen for browser back/forward navigation
  useEffect(() => {
    const handlePopState = () => {
      const next = readUrlFilterState();
      setViewMode(next.viewMode);
      setActionFilter(next.actionFilter);
      setSelectedRepoId(next.selectedRepoId);
      setSelectedPersonId(next.selectedPersonId);
      setSearchQuery(next.searchQuery);
      setSortMode(next.sortMode);
      setPriorityFilter(next.priorityFilter);
      setShowCompleted(next.showCompleted);
      setDensity(next.density);
      if (next.itemId) {
        const found = itemsByIdRef.current.get(next.itemId);
        if (found) setSelectedItem(found);
        else setPendingUrlItemId(next.itemId);
      } else {
        setSelectedItem(null);
        setPendingUrlItemId(null);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Track slow initial load (> 5 seconds) when no snapshot is cached
  useEffect(() => {
    if (!loading || data) {
      setSlowLoadingSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setSlowLoadingSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading, data]);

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
        if (forceRefresh || prevItemsRef.current !== null) setRefreshing(true);
        else setLoading(true);
        setErrorCode(null);
        setErrorMessage(null);
      }

      try {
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
    loadProjectStatus({ forceRefresh: false, silent: Boolean(initialSnapshot) });
    return () => {
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      inFlightRef.current = false;
    };
  }, [loadProjectStatus, initialSnapshot]);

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
      if (!document.hidden) handleWakeOrReconnect();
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
    return () => window.clearInterval(timer);
  }, [autoSyncEnabled, canAutoRecover, rateLimitResetAt, loadProjectStatus]);

  const handleToggleAutoSync = () => {
    const next = !autoSyncEnabled;
    if (next) {
      const fetchedMs = data?.fetchedAt ? new Date(data.fetchedAt).getTime() : 0;
      const isDue = !Number.isFinite(fetchedMs) || Date.now() - fetchedMs >= 25_000;
      nextSyncAtRef.current = isDue ? Date.now() : Date.now() + AUTO_SYNC_SECONDS * 1000;
      setSecondsUntilSync(isDue ? 0 : AUTO_SYNC_SECONDS);
    }
    setAutoSyncEnabled(next);
  };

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

  // Open URL-referenced item drawer once data arrives
  useEffect(() => {
    if (!pendingUrlItemId || !data) return;
    const found = itemsById.get(pendingUrlItemId);
    if (found) {
      setSelectedItem(found);
    }
    setPendingUrlItemId(null);
  }, [pendingUrlItemId, data, itemsById]);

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

      if (priorityFilter !== 'all') {
        const extracted = extractItemMeta(item);
        if (priorityFilter === 'bug') {
          if (!extracted.isBug) return false;
        } else if (extracted.priority !== priorityFilter) {
          return false;
        }
      }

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
          item.priority || '',
          item.waitingSummary,
          item.requesterContext || '',
          ...item.labels.map((l) => l.name),
          ...item.waitingOn.map((p) => `${p.displayName} ${p.handle || ''}`),
          ...item.requestersWaiting.map((p) => `${p.displayName} ${p.handle || ''}`),
          ...item.assignees.map((p) => `${p.displayName} ${p.handle || ''}`),
          ...item.linkedPrs.map((pr) => `${pr.repoName || ''} #${pr.number} ${pr.title}`),
          ...(item.prerequisites ?? []).map(
            (pr) =>
              `${pr.refRepoName || ''} ${pr.refNumber != null ? `#${pr.refNumber}` : ''} ${pr.label}`,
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
    [showCompleted, selectedRepoId, priorityFilter, actionFilter, searchQuery],
  );

  const sortTrackedItems = useCallback(
    (list: TrackedItem[]) =>
      [...list].sort((a, b) => {
        if (a.pendingKind === 'completed' && b.pendingKind !== 'completed') return 1;
        if (a.pendingKind !== 'completed' && b.pendingKind === 'completed') return -1;

        if (sortMode === 'priority') {
          const metaA = extractItemMeta(a);
          const metaB = extractItemMeta(b);
          if (metaA.priorityRank !== metaB.priorityRank) {
            return metaA.priorityRank - metaB.priorityRank;
          }
          if (metaA.isBug !== metaB.isBug) {
            return metaA.isBug ? -1 : 1;
          }
        }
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

  // Collect all active group keys for Collapse/Expand All
  const currentGroupKeys = useMemo(() => {
    if (viewMode === 'repos') {
      return visibleRepos.map((r) => `repo:${r.id}`);
    }
    if (viewMode === 'waiting_for') {
      const ids = new Set<string>();
      for (const item of filteredItems) {
        if (item.pendingKind === 'completed') continue;
        for (const req of item.requestersWaiting) {
          if (!selectedPersonId || req.id === selectedPersonId) {
            ids.add(`waiting:${req.id}`);
          }
        }
      }
      return Array.from(ids);
    }
    if (viewMode === 'action_by') {
      const ids = new Set<string>();
      for (const item of filteredItems) {
        if (item.pendingKind === 'completed') {
          ids.add('action:__completed__');
          continue;
        }
        if (
          (item.pendingKind === 'backlog' || item.pendingKind === 'blocked') &&
          item.waitingOn.length === 0
        ) {
          ids.add('action:__backlog__');
          continue;
        }
        if (item.pendingKind === 'waiting_on_external' && item.waitingOn.length === 0) {
          ids.add('action:__external__');
          continue;
        }
        if (item.waitingOn.length === 0) {
          ids.add('action:__unassigned__');
          continue;
        }
        for (const p of item.waitingOn) {
          if (!selectedPersonId || p.id === selectedPersonId) {
            ids.add(`action:${p.id}`);
          }
        }
      }
      return Array.from(ids);
    }
    return [];
  }, [viewMode, visibleRepos, filteredItems, selectedPersonId]);

  const allGroupsCollapsed =
    currentGroupKeys.length > 0 && currentGroupKeys.every((k) => collapsedGroups.has(k));

  const handleToggleGroup = useCallback((key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleCollapseOrExpandAll = () => {
    if (allGroupsCollapsed) {
      setCollapsedGroups((prev) => {
        const next = new Set(prev);
        for (const k of currentGroupKeys) next.delete(k);
        return next;
      });
    } else {
      setCollapsedGroups((prev) => {
        const next = new Set(prev);
        for (const k of currentGroupKeys) next.add(k);
        return next;
      });
    }
  };

  const handleCopyStandup = async () => {
    if (!data) return;
    const markdown = generateStandupMarkdown(data);
    try {
      await navigator.clipboard.writeText(markdown);
      setStandupCopied(true);
      window.setTimeout(() => setStandupCopied(false), 2200);
    } catch {
      // Fallback copy via temporary textarea
      try {
        const ta = document.createElement('textarea');
        ta.value = markdown;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setStandupCopied(true);
        window.setTimeout(() => setStandupCopied(false), 2200);
      } catch {
        // Clipboard unavailable
      }
    }
  };

  const activeFilterCount =
    (selectedRepoId ? 1 : 0) +
    (selectedPersonId ? 1 : 0) +
    (actionFilter !== 'active' ? 1 : 0) +
    (priorityFilter !== 'all' ? 1 : 0) +
    (searchQuery.trim() !== '' ? 1 : 0) +
    (showCompleted ? 1 : 0);

  const hasActiveFilters = activeFilterCount > 0;

  const resetFilters = () => {
    setSelectedRepoId(null);
    setSelectedPersonId(null);
    setActionFilter('active');
    setPriorityFilter('all');
    setSearchQuery('');
    setShowCompleted(false);
  };

  const handleToggleFocusPerson = useCallback((pid: string) => {
    setSelectedPersonId((prev) => (prev === pid ? null : pid));
  }, []);

  const handleViewPersonWaitingFor = useCallback((pid: string) => {
    setSelectedPersonId(pid);
    setViewMode('waiting_for');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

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
  const totalProjectItems = data
    ? data.summary.totalPending + data.summary.completedCount
    : 0;
  const overallProgressPct =
    totalProjectItems > 0 && data
      ? Math.round((data.summary.completedCount / totalProjectItems) * 100)
      : 0;
  const showOsPromptBar =
    Boolean(data) && browserPermission === 'default' && !osBannerDismissed;

  const isOnlyMyTasksActive = Boolean(currentMeId && selectedPersonId === currentMeId);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-3">
          {/* Right Zone (Start in RTL): Mobile Filter Trigger + H1 Project Title */}
          <div className="flex items-center gap-2.5 min-w-0">
            {data && (
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="فیلترها و تنظیمات"
                className="lg:hidden relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden xs:inline sm:inline">فیلترها و تنظیمات</span>
                {activeFilterCount > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-white font-mono text-[10px] font-bold tabular-nums">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            )}

            <h1
              dir="ltr"
              className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap truncate"
            >
              {data?.projectTitle || 'Riton Hackathon ID 2026'}
            </h1>
          </div>

          {/* Center Zone (Desktop Only >= 1024px): View Tabs */}
          <nav
            aria-label="نمای نمایش"
            className="hidden lg:flex items-center gap-5 xl:gap-6 text-sm font-medium h-full"
          >
            {VIEW_TABS.map((tab) => {
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setViewMode(tab.id)}
                  className={`h-full inline-flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-blue-600 dark:border-blue-400 text-slate-900 dark:text-white font-semibold'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Left Zone (End in RTL): Compact Utility Cluster */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Persistent "من کی‌ام؟" Selector (sm+) */}
            {data && peopleRoster.length > 0 && (
              <div className="hidden sm:flex items-center">
                <label htmlFor="header-me-select" className="sr-only">
                  من کی‌ام؟
                </label>
                <div className="relative flex items-center">
                  <UserCheck
                    className={`w-3.5 h-3.5 absolute right-2.5 pointer-events-none ${
                      currentMeId
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-400'
                    }`}
                  />
                  <select
                    id="header-me-select"
                    value={currentMeId || ''}
                    onChange={(e) => handleChangeCurrentMe(e.target.value || null)}
                    title="انتخاب نام شما برای پین شدن در بالای لیست و فیلتر سریع"
                    className={`pr-7 pl-2.5 py-1.5 text-xs rounded-lg border transition-colors cursor-pointer max-w-[138px] truncate focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                      currentMeId
                        ? 'bg-blue-50/70 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200 font-medium'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <option value="">من کی‌ام؟</option>
                    {peopleRoster.map((entry) => (
                      <option key={entry.person.id} value={entry.person.id}>
                        {entry.person.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Background Sync Status / Non-intrusive Retry Badge */}
            {data && errorMessage ? (
              <button
                type="button"
                onClick={() => loadProjectStatus({ forceRefresh: true, silent: false })}
                title={errorMessage}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">خطای همگام‌سازی · تلاش مجدد</span>
                <span className="md:hidden">تلاش مجدد</span>
              </button>
            ) : data ? (
              <button
                type="button"
                onClick={handleToggleAutoSync}
                title={
                  autoSyncEnabled
                    ? `آخرین همگام‌سازی: ${formatClockTime(data.fetchedAt, true)} · کلیک برای توقف بروزرسانی خودکار`
                    : `بروزرسانی خودکار متوقف است · کلیک برای شروع مجدد`
                }
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap tabular-nums"
              >
                {autoSyncEnabled ? (
                  <Pause className="w-3 h-3 text-slate-400" />
                ) : (
                  <Play className="w-3 h-3 text-amber-500" />
                )}
                <span className="font-mono">{formatClockTime(data.fetchedAt)}</span>
                <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                  ·
                </span>
                <span className="text-slate-400 dark:text-slate-500 font-mono">
                  {autoSyncEnabled ? `${secondsUntilSync}s` : 'متوقف'}
                </span>
              </button>
            ) : null}

            {/* Notifications & Sound Popover Trigger */}
            {data && (
              <div className="relative">
                <button
                  ref={notifButtonRef}
                  type="button"
                  onClick={() => setNotificationsOpen((prev) => !prev)}
                  aria-expanded={notificationsOpen}
                  aria-haspopup="dialog"
                  aria-label={`اعلان‌ها و صدا${unreadCount > 0 ? ` (${unreadCount} خوانده‌نشده)` : ''}`}
                  className={`relative p-2 rounded-lg border transition-colors cursor-pointer ${
                    notificationsOpen || unreadCount > 0
                      ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -left-1 min-w-[17px] h-[17px] px-1 rounded-full bg-blue-600 text-white font-mono text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                <NotificationPopover
                  open={notificationsOpen}
                  anchorRef={notifButtonRef}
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
              </div>
            )}

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              aria-label={darkMode ? 'تغییر به تم روشن' : 'تغییر به تم تیره'}
              title={darkMode ? 'تم روشن' : 'تم تیره'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* OAuth Logout (Desktop) */}
            {data?.authMode === 'oauth' && (
              <button
                type="button"
                onClick={handleLogout}
                aria-label="خروج از حساب گیتهاب"
                title="خروج از حساب گیتهاب"
                className="hidden sm:inline-flex p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}

            {/* Primary Refresh Button */}
            <button
              type="button"
              onClick={() => loadProjectStatus({ forceRefresh: true, silent: false })}
              disabled={refreshing || loading}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">
                {refreshing ? 'در حال بروزرسانی...' : 'بروزرسانی'}
              </span>
            </button>
          </div>
        </div>

        {/* Single Clean Mobile & Tablet Navigation Bar (< 1024px) — Zero Duplication */}
        {data && (
          <nav
            aria-label="نمای نمایش موبایل"
            className="lg:hidden border-t border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900 px-3"
          >
            <div className="grid grid-cols-4 gap-1">
              {VIEW_TABS.map((tab) => {
                const active = viewMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setViewMode(tab.id)}
                    className={`py-2.5 px-1 text-xs font-medium border-b-2 transition-colors cursor-pointer truncate ${
                      active
                        ? 'border-blue-600 dark:border-blue-400 text-blue-700 dark:text-blue-300 font-semibold'
                        : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {tab.mobileLabel}
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto">
        {loading && !data ? (
          <div className="p-6 max-w-6xl mx-auto space-y-6">
            {slowLoadingSeconds >= 5 && (
              <div className="px-4 py-3 rounded-xl bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-900/60 text-xs text-blue-800 dark:text-blue-200 flex items-center justify-between gap-4">
                <span>
                  دریافت اطلاعات زنده از GitHub Projects بیش از ۵ ثانیه طول کشیده است؛ در حال بارگذاری ریپازیتوری‌ها و وضعیت Pull Requestها...
                </span>
                <span className="font-mono tabular-nums shrink-0 opacity-80">
                  {slowLoadingSeconds}s
                </span>
              </div>
            )}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-24 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
                />
              ))}
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-14 px-5 flex items-center justify-between animate-pulse">
                  <div className="h-4 w-72 max-w-[60%] bg-slate-200 dark:bg-slate-800 rounded" />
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
                <h2>خطا در دریافت اطلاعات پروژه</h2>
              </div>
              <p className="text-sm leading-7 text-slate-600 dark:text-slate-400">{errorMessage}</p>
              {rateLimitResetAt && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  زمان ریست سهمیه گیتهاب:{' '}
                  <span className="font-mono">{formatClockTime(rateLimitResetAt)}</span>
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
          <div className="flex lg:flex-row min-h-[calc(100vh-3.5rem)]">
            {/* Desktop Sticky Sidebar (1024px+ intact, never stacks above main) */}
            <aside className="hidden lg:block w-[276px] xl:w-[292px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="sticky top-14 max-h-[calc(100vh-3.5rem)] overflow-y-auto px-3.5 py-5">
                <DashboardSidebarContent
                  repositories={data.repositories}
                  totalActivePending={data.summary.activePending}
                  peopleRoster={peopleRoster}
                  selectedRepoId={selectedRepoId}
                  selectedPersonId={selectedPersonId}
                  currentMeId={currentMeId}
                  onSelectRepo={setSelectedRepoId}
                  onSelectPerson={setSelectedPersonId}
                  onChangeCurrentMe={handleChangeCurrentMe}
                />
              </div>
            </aside>

            {/* Mobile Slide-Over Sidebar Drawer (< 1024px) */}
            <MobileFilterDrawer
              open={mobileDrawerOpen}
              onClose={() => setMobileDrawerOpen(false)}
              repositories={data.repositories}
              totalActivePending={data.summary.activePending}
              peopleRoster={peopleRoster}
              selectedRepoId={selectedRepoId}
              selectedPersonId={selectedPersonId}
              currentMeId={currentMeId}
              onSelectRepo={setSelectedRepoId}
              onSelectPerson={setSelectedPersonId}
              onChangeCurrentMe={handleChangeCurrentMe}
              autoSyncEnabled={autoSyncEnabled}
              secondsUntilSync={secondsUntilSync}
              onToggleAutoSync={handleToggleAutoSync}
              soundEnabled={soundEnabled}
              onToggleSound={handleToggleSound}
              darkMode={darkMode}
              onToggleDarkMode={() => setDarkMode((prev) => !prev)}
              authMode={data.authMode}
              onLogout={handleLogout}
            />

            {/* Primary Viewport */}
            <div className="flex-1 min-w-0 px-3.5 sm:px-6 lg:px-7 py-5 space-y-5">
              {/* Clean 1-click OS Notification Opt-In Bar */}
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

              {/* Overall Hackathon Progress Bar + Interactive 4-Tile KPI Filter Strip (Deduplicated) */}
              <section aria-label="خلاصه وضعیت و فیلتر مرحله" className="space-y-3">
                {/* Subtle Overall Progress Bar */}
                {totalProjectItems > 0 && (
                  <div className="px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center gap-4 flex-wrap">
                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 shrink-0">
                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                        پیشرفت کلی هکاتون
                      </span>
                      <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                        {overallProgressPct}%
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuenow={overallProgressPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="درصد تکمیل پروژه"
                      className="flex-1 min-w-[140px] h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
                    >
                      <div
                        className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
                        style={{ width: `${overallProgressPct}%` }}
                      />
                    </div>
                    <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {data.summary.completedCount} انجام‌شده از {totalProjectItems} مورد
                    </div>
                  </div>
                )}

                {/* Interactive KPI Filter Tiles */}
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                  {(
                    [
                      {
                        id: 'active' as const,
                        title: 'همه فعال‌ها',
                        count: data.summary.activePending,
                        countClass: 'text-slate-900 dark:text-slate-50',
                        sub: `در ${data.repositories.length} ریپازیتوری`,
                        subClass: 'text-slate-500 dark:text-slate-400',
                        ringClass: 'ring-blue-600 dark:ring-blue-400 border-blue-600 dark:border-blue-400',
                      },
                      {
                        id: 'code_review' as const,
                        title: 'منتظر Code Review',
                        count: data.summary.codeReviewPending,
                        countClass: 'text-amber-700 dark:text-amber-400',
                        sub:
                          data.summary.readyToMerge > 0
                            ? `${data.summary.readyToMerge} آماده Merge`
                            : 'بررسی و تایید PRها',
                        subClass:
                          data.summary.readyToMerge > 0
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400',
                        ringClass: 'ring-amber-600 dark:ring-amber-400 border-amber-500 dark:border-amber-400',
                      },
                      {
                        id: 'implementation' as const,
                        title: 'منتظر پیاده‌سازی / اصلاح',
                        count: data.summary.implementationPending,
                        countClass: 'text-blue-700 dark:text-blue-400',
                        sub:
                          data.summary.changesRequested > 0
                            ? `${data.summary.changesRequested} نیاز به اصلاح پس از ریویو`
                            : 'کدنویسی و رفع کامنت‌ها',
                        subClass:
                          data.summary.changesRequested > 0
                            ? 'text-rose-600 dark:text-rose-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400',
                        ringClass: 'ring-blue-600 dark:ring-blue-400 border-blue-600 dark:border-blue-400',
                      },
                      {
                        id: 'backlog_blocked' as const,
                        title: 'بک‌لاگ و مسدود',
                        count: backlogBlockedTotal,
                        countClass: 'text-slate-700 dark:text-slate-200',
                        sub:
                          data.summary.blockedCount > 0
                            ? `${data.summary.blockedCount} مورد مسدود (Blocked)`
                            : 'در صف انتظار',
                        subClass:
                          data.summary.blockedCount > 0
                            ? 'text-rose-600 dark:text-rose-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400',
                        ringClass: 'ring-slate-600 dark:ring-slate-400 border-slate-500 dark:border-slate-400',
                      },
                    ] as const
                  ).map((tile) => {
                    const isActive = actionFilter === tile.id;
                    return (
                      <button
                        key={tile.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() =>
                          setActionFilter(
                            isActive && tile.id !== 'active' ? 'active' : tile.id,
                          )
                        }
                        className={`text-right p-4 rounded-xl border bg-white dark:bg-slate-900 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                          isActive
                            ? `ring-1 ${tile.ringClass} shadow-xs`
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                            {tile.title}
                          </span>
                          {isActive && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                              فیلتر فعال
                            </span>
                          )}
                        </div>
                        <div className="mt-2 flex items-baseline gap-2.5 flex-wrap">
                          <span
                            className={`text-2xl font-bold font-mono tabular-nums ${tile.countClass}`}
                          >
                            {tile.count}
                          </span>
                          <span className={`text-[11px] tabular-nums ${tile.subClass}`}>
                            {tile.sub}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Wrapping Flex Toolbar (Zero Horizontal Scrollbars) */}
              <section
                aria-label="ابزار جستجو، فیلتر و نمایش"
                className="flex flex-wrap items-center gap-2.5"
              >
                {/* Search Input */}
                <div className="relative min-w-[200px] flex-1 sm:max-w-[270px]">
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

                {/* 1-Click "فقط کارهای من" Filter when "من کی‌ام؟" is selected */}
                {currentMeId && (
                  <button
                    type="button"
                    aria-pressed={isOnlyMyTasksActive}
                    onClick={() =>
                      setSelectedPersonId(isOnlyMyTasksActive ? null : currentMeId)
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      isOnlyMyTasksActive
                        ? 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:border-blue-500'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-blue-300 hover:text-blue-600 dark:hover:text-blue-400'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>فقط کارهای من</span>
                  </button>
                )}

                {/* Priority / Type Filter */}
                <select
                  aria-label="فیلتر اولویت و نوع"
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value as PriorityFilter)}
                  className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 cursor-pointer"
                >
                  <option value="all">همه اولویت‌ها</option>
                  <option value="P0">فقط P0 (بحرانی)</option>
                  <option value="P1">فقط P1 (بالا)</option>
                  <option value="P2">فقط P2 (متوسط)</option>
                  <option value="bug">فقط باگ‌ها</option>
                </select>

                {/* Sort Dropdown */}
                <select
                  aria-label="مرتب‌سازی"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 cursor-pointer"
                >
                  <option value="oldest_waiting">قدیمی‌ترین انتظار</option>
                  <option value="priority">اولویت (P0 اول)</option>
                  <option value="recent_updated">جدیدترین تغییر</option>
                  <option value="repo">بر اساس ریپازیتوری</option>
                </select>

                {/* Density Toggle (فشرده / کامل) */}
                <div
                  role="group"
                  aria-label="تراکم نمایش"
                  className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg border border-slate-200/80 dark:border-slate-700/60"
                >
                  <button
                    type="button"
                    aria-pressed={density === 'detailed'}
                    onClick={() => setDensity('detailed')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      density === 'detailed'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <LayoutList className="w-3.5 h-3.5" />
                    <span>کامل</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={density === 'compact'}
                    onClick={() => setDensity('compact')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      density === 'compact'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Rows3 className="w-3.5 h-3.5" />
                    <span>فشرده</span>
                  </button>
                </div>

                {/* Collapse / Expand All Groups */}
                {viewMode !== 'table' && currentGroupKeys.length > 1 && (
                  <button
                    type="button"
                    onClick={handleCollapseOrExpandAll}
                    className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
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

                {/* Modern Dark-Mode-Ready Pill Switch for نمایش انجام‌شده‌ها */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={showCompleted}
                  onClick={() => setShowCompleted((prev) => !prev)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                    showCompleted
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                      showCompleted
                        ? 'bg-emerald-600 dark:bg-emerald-500'
                        : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
                        showCompleted ? '-translate-x-3.5' : '-translate-x-0.5'
                      }`}
                    />
                  </span>
                  <span>نمایش انجام‌شده‌ها ({data.summary.completedCount})</span>
                </button>

                {/* Copy Standup Summary Button */}
                <button
                  type="button"
                  onClick={handleCopyStandup}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer mr-auto ${
                    standupCopied
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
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
              </section>

              {/* Active Filters Summary Bar */}
              {hasActiveFilters && (
                <div className="px-3.5 py-2 rounded-lg bg-slate-100/80 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap text-xs text-slate-600 dark:text-slate-400">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      فیلترهای فعال:
                    </span>
                    {actionFilter !== 'active' && (
                      <button
                        type="button"
                        onClick={() => setActionFilter('active')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer hover:border-rose-300"
                      >
                        <span>
                          {actionFilter === 'code_review'
                            ? 'Code Review'
                            : actionFilter === 'implementation'
                              ? 'پیاده‌سازی / اصلاح'
                              : actionFilter === 'backlog_blocked'
                                ? 'بک‌لاگ و مسدود'
                                : 'همه'}
                        </span>
                        <X className="w-3 h-3 text-slate-400" />
                      </button>
                    )}
                    {selectedRepoId && (
                      <button
                        type="button"
                        onClick={() => setSelectedRepoId(null)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer hover:border-rose-300"
                      >
                        <span dir="ltr" className="font-mono">
                          {data.repositories.find((r) => r.id === selectedRepoId)?.name}
                        </span>
                        <X className="w-3 h-3 text-slate-400" />
                      </button>
                    )}
                    {selectedPersonId && (
                      <button
                        type="button"
                        onClick={() => setSelectedPersonId(null)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer hover:border-rose-300"
                      >
                        <span>
                          {peopleRoster.find((p) => p.person.id === selectedPersonId)?.person
                            .displayName || 'فرد انتخاب‌شده'}
                        </span>
                        <X className="w-3 h-3 text-slate-400" />
                      </button>
                    )}
                    {priorityFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setPriorityFilter('all')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer hover:border-rose-300"
                      >
                        <span>{priorityFilter === 'bug' ? 'باگ' : priorityFilter}</span>
                        <X className="w-3 h-3 text-slate-400" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="text-blue-600 dark:text-blue-400 hover:underline font-medium whitespace-nowrap cursor-pointer"
                  >
                    پاک کردن همه فیلترها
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
                  density={density}
                  currentMeId={currentMeId}
                  collapsedGroups={collapsedGroups}
                  onToggleGroup={handleToggleGroup}
                  onSelectItem={setSelectedItem}
                  onSelectItemById={(id) => {
                    const found = itemsById.get(id);
                    if (found) setSelectedItem(found);
                  }}
                  onToggleFocusPerson={handleToggleFocusPerson}
                  onViewPersonWaitingFor={handleViewPersonWaitingFor}
                  selectedPersonId={selectedPersonId}
                />
              ) : viewMode === 'waiting_for' ? (
                <WaitingForView
                  items={filteredItems}
                  density={density}
                  currentMeId={currentMeId}
                  collapsedGroups={collapsedGroups}
                  onToggleGroup={handleToggleGroup}
                  onSelectItem={setSelectedItem}
                  onSelectItemById={(id) => {
                    const found = itemsById.get(id);
                    if (found) setSelectedItem(found);
                  }}
                  onToggleFocusPerson={handleToggleFocusPerson}
                  selectedPersonId={selectedPersonId}
                />
              ) : viewMode === 'repos' ? (
                <RepoMatrixView
                  repositories={visibleRepos}
                  items={filteredItems}
                  density={density}
                  collapsedGroups={collapsedGroups}
                  onToggleGroup={handleToggleGroup}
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
                  density={density}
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
        onClose={() => {
          setSelectedItem(null);
          setPendingUrlItemId(null);
        }}
        onSelectItemById={(id) => {
          const found = itemsById.get(id);
          if (found) setSelectedItem(found);
        }}
      />
    </div>
  );
}
