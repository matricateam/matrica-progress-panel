import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  ChevronsDownUp,
  ChevronsUpDown,
  HelpCircle,
  Info,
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
import {
  PENDING_KIND_META,
  buildShortRepoNameMap,
  formatClockTime,
  resolveShortRepoName,
} from './utils/formatters';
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
import { computeProjectDownstreamImpact } from './utils/downstreamImpact';
import {
  FINAL_PREREQ_FILTER_LABEL,
  NO_OPEN_PREREQS_FILTER_LABEL,
  TEAM_IMPACT_SORT_EXPLANATION,
  TEAM_IMPACT_SORT_LABEL,
  buildProjectPrioritizationIndex,
  matchesDependencyFilters,
  sortTrackedItemsByMode,
} from './utils/taskPrioritization';
import { loadCachedSnapshot, saveCachedSnapshot } from './utils/snapshotCache';

const AUTO_SYNC_SECONDS = 30;
const AUTH_FETCH_TIMEOUT_MS = 12_000;
const STATUS_FETCH_TIMEOUT_MS = 40_000;
const IN_FLIGHT_WATCHDOG_MS = 48_000;
const ME_PERSON_STORAGE_KEY = 'riton-me-person-id-v1';
const BASE_TITLE = 'Riton Hackathon ID 2026 — وضعیت موارد در انتظار';

const VIEW_TABS: ReadonlyArray<{ id: ViewMode; label: string; mobileLabel: string }> = [
  { id: 'action_by', label: 'باید اقدام کنند', mobileLabel: 'باید اقدام کنند' },
  { id: 'waiting_for', label: 'منتظر دیگرانند', mobileLabel: 'منتظر دیگرانند' },
  { id: 'repos', label: 'بر اساس ریپو', mobileLabel: 'ریپوها' },
  { id: 'table', label: 'جدول کامل ایشوها', mobileLabel: 'جدول کامل' },
];

const VIEW_HELP_COPY: Record<ViewMode, { title: string; body: string }> = {
  action_by: {
    title: 'نمای «باید اقدام کنند»',
    body: 'در این نما، ایشوها و Pull Requestهای فعال بر اساس شخصی که هم‌اکنون باید اقدام بعدی (کدنویسی، اصلاح، ریویو یا Merge) را انجام دهد دسته‌بندی شده‌اند.',
  },
  waiting_for: {
    title: 'نمای «منتظر دیگرانند»',
    body: 'در این نما می‌توانید ببینید هر عضو تیم برای پیشبرد کار خود منتظر اقدام چه کسانی (ریویو، تایید، پاسخ منشن یا رفع وابستگی) است.',
  },
  repos: {
    title: 'نمای «بر اساس ریپو»',
    body: 'وضعیت پیشرفت، تعداد کارهای فعال، بک‌لاگ و موارد انجام‌شده هر ریپازیتوری پروژه به تفکیک نمایش داده می‌شود.',
  },
  table: {
    title: 'نمای «جدول کامل ایشوها»',
    body: 'نمای جدولی یکپارچه از تمام موارد منطبق با فیلترها؛ با نگه‌داشتن نشانگر روی هر عنوان یا کلیک روی ردیف، پیش‌نمایش و جزئیات کامل نمایش داده می‌شود.',
  },
};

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
    if (typeof window === 'undefined') return true;
    const saved = window.localStorage.getItem('riton-theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return true;
  });

  // URL-synced workspace filters
  const [viewMode, setViewMode] = useState<ViewMode>(initialUrl.viewMode);
  const [actionFilter, setActionFilter] = useState<ActionFilter>(initialUrl.actionFilter);
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(initialUrl.selectedRepoId);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(initialUrl.selectedPersonId);
  const [searchQuery, setSearchQuery] = useState(initialUrl.searchQuery);
  const [sortMode, setSortMode] = useState<SortMode>(initialUrl.sortMode);
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>(initialUrl.priorityFilter);
  const [filterNoOpenPrereqs, setFilterNoOpenPrereqs] = useState<boolean>(
    initialUrl.noOpenPrerequisites,
  );
  const [filterFinalPrereq, setFilterFinalPrereq] = useState<boolean>(
    initialUrl.onlyFinalPrerequisite,
  );
  const [showCompleted, setShowCompleted] = useState(initialUrl.showCompleted);
  const [density, setDensity] = useState<DensityMode>(initialUrl.density);
  const [pendingUrlItemId, setPendingUrlItemId] = useState<string | null>(initialUrl.itemId);
  const [selectedItem, setSelectedItem] = useState<TrackedItem | null>(null);

  // Persistent "من کی‌ام؟" teammate identity
  const [currentMeId, setCurrentMeId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(ME_PERSON_STORAGE_KEY) || null;
  });

  // Mobile drawer, summary disclosure, contextual view help, collapsible groups & standup feedback
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileSummaryExpanded, setMobileSummaryExpanded] = useState(false);
  const [viewHelpOpen, setViewHelpOpen] = useState(false);
  const viewHelpRef = useRef<HTMLDivElement | null>(null);
  const [sortHelpOpen, setSortHelpOpen] = useState(false);
  const sortHelpRef = useRef<HTMLDivElement | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [standupCopied, setStandupCopied] = useState(false);

  // Data, Stale-While-Revalidate, and loading state
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [data, setData] = useState<ProjectStatusResponse | null>(initialSnapshot);
  const [isShowingCachedSnapshot, setIsShowingCachedSnapshot] = useState<boolean>(
    () => Boolean(initialSnapshot),
  );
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

  const prevItemsRef = useRef<TrackedItem[] | null>(initialSnapshot ? initialSnapshot.items : null);
  const isShowingCachedSnapshotRef = useRef<boolean>(Boolean(initialSnapshot));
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

  useEffect(() => {
    if (!viewHelpOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewHelpOpen(false);
    };
    const handlePointer = (e: PointerEvent) => {
      if (viewHelpRef.current && !viewHelpRef.current.contains(e.target as Node)) {
        setViewHelpOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('pointerdown', handlePointer);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('pointerdown', handlePointer);
    };
  }, [viewHelpOpen]);

  useEffect(() => {
    if (sortMode !== 'team_impact') setSortHelpOpen(false);
  }, [sortMode]);

  useEffect(() => {
    if (!sortHelpOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSortHelpOpen(false);
    };
    const handlePointer = (e: PointerEvent) => {
      if (sortHelpRef.current && !sortHelpRef.current.contains(e.target as Node)) {
        setSortHelpOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('pointerdown', handlePointer);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('pointerdown', handlePointer);
    };
  }, [sortHelpOpen]);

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
      noOpenPrerequisites: filterNoOpenPrereqs,
      onlyFinalPrerequisite: filterFinalPrereq,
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
    filterNoOpenPrereqs,
    filterFinalPrereq,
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
      setFilterNoOpenPrereqs(next.noOpenPrerequisites);
      setFilterFinalPrereq(next.onlyFinalPrerequisite);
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
            setIsShowingCachedSnapshot(false);
            isShowingCachedSnapshotRef.current = false;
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
            setIsShowingCachedSnapshot(false);
            isShowingCachedSnapshotRef.current = false;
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
            const fallbackSnapshot = prevItemsRef.current !== null ? null : loadCachedSnapshot();
            if (fallbackSnapshot) {
              prevItemsRef.current = fallbackSnapshot.items;
              setData(fallbackSnapshot);
            }
            if (prevItemsRef.current !== null || fallbackSnapshot) {
              setIsShowingCachedSnapshot(true);
              isShowingCachedSnapshotRef.current = true;
            }
            return;
          }

          consecutiveFailuresRef.current += 1;
          const retrySeconds = Math.min(60, AUTO_SYNC_SECONDS + consecutiveFailuresRef.current * 10);
          nextSyncAtRef.current = Date.now() + retrySeconds * 1000;
          setSecondsUntilSync(retrySeconds);

          const fallbackSnapshot = prevItemsRef.current !== null ? null : loadCachedSnapshot();
          if (fallbackSnapshot) {
            prevItemsRef.current = fallbackSnapshot.items;
            setData(fallbackSnapshot);
          }
          if (prevItemsRef.current !== null || fallbackSnapshot) {
            setIsShowingCachedSnapshot(true);
            isShowingCachedSnapshotRef.current = true;
          }

          if (!silent || isShowingCachedSnapshotRef.current || consecutiveFailuresRef.current >= 2) {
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
          setIsShowingCachedSnapshot(true);
          isShowingCachedSnapshotRef.current = true;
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
          setIsShowingCachedSnapshot(false);
          isShowingCachedSnapshotRef.current = false;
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

        const fallbackSnapshot = prevItemsRef.current !== null ? null : loadCachedSnapshot();
        if (fallbackSnapshot) {
          prevItemsRef.current = fallbackSnapshot.items;
          setData(fallbackSnapshot);
        }
        if (prevItemsRef.current !== null || fallbackSnapshot) {
          setIsShowingCachedSnapshot(true);
          isShowingCachedSnapshotRef.current = true;
        }

        if (!silent || isShowingCachedSnapshotRef.current || consecutiveFailuresRef.current >= 2) {
          setErrorCode(err instanceof NonJsonResponseError ? 'API_ERROR' : 'NETWORK_ERROR');
          setErrorMessage(message);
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

  // Compute downstream impact and Phase 4 prioritization/prerequisite metrics strictly across
  // the complete available project dataset, independently of active UI filters, selected repos,
  // selected users, or completed-item visibility.
  const dependencyAnalysisContext = useMemo(
    () => ({
      isStale: Boolean(data?.isStale || isShowingCachedSnapshot),
      staleReason: data?.staleReason ?? null,
      enrichmentStatus: data?.enrichmentStatus ?? null,
    }),
    [data?.isStale, data?.staleReason, data?.enrichmentStatus, isShowingCachedSnapshot],
  );

  const downstreamImpactByItemId = useMemo(
    () => computeProjectDownstreamImpact(data?.items || [], dependencyAnalysisContext),
    [data?.items, dependencyAnalysisContext],
  );

  const prioritizationIndex = useMemo(
    () =>
      buildProjectPrioritizationIndex(
        data?.items || [],
        dependencyAnalysisContext,
        downstreamImpactByItemId,
      ),
    [data?.items, dependencyAnalysisContext, downstreamImpactByItemId],
  );

  const shortRepoNames = useMemo(
    () => buildShortRepoNameMap(data?.repositories || []),
    [data?.repositories],
  );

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

      if (
        (filterNoOpenPrereqs || filterFinalPrereq) &&
        !matchesDependencyFilters(
          item,
          {
            noOpenPrerequisites: filterNoOpenPrereqs,
            onlyFinalPrerequisite: filterFinalPrereq,
          },
          prioritizationIndex,
        )
      ) {
        return false;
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
    [
      showCompleted,
      selectedRepoId,
      priorityFilter,
      actionFilter,
      filterNoOpenPrereqs,
      filterFinalPrereq,
      prioritizationIndex,
      searchQuery,
    ],
  );

  const sortTrackedItems = useCallback(
    (list: TrackedItem[]) => sortTrackedItemsByMode(list, sortMode, prioritizationIndex),
    [sortMode, prioritizationIndex],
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
    (filterNoOpenPrereqs ? 1 : 0) +
    (filterFinalPrereq ? 1 : 0) +
    (searchQuery.trim() !== '' ? 1 : 0) +
    (showCompleted ? 1 : 0);

  const hasActiveFilters = activeFilterCount > 0;

  const resetFilters = () => {
    setSelectedRepoId(null);
    setSelectedPersonId(null);
    setActionFilter('active');
    setPriorityFilter('all');
    setFilterNoOpenPrereqs(false);
    setFilterFinalPrereq(false);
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

  const isOnlyMyTasksActive = Boolean(currentMeId && selectedPersonId === currentMeId);
  const canCollapseGroups = viewMode !== 'table' && currentGroupKeys.length > 1;
  const needsOsNotificationPrompt = Boolean(data) && browserPermission === 'default';
  const activeViewHelp = VIEW_HELP_COPY[viewMode];

  const stageTiles = data
    ? ([
        {
          id: 'active' as const,
          title: 'همه فعال‌ها',
          mobileTitle: 'فعال‌ها',
          count: data.summary.activePending,
          countClass: 'text-[var(--text-primary)]',
          sub: `در ${data.repositories.length} ریپازیتوری`,
          subClass: 'text-[var(--text-muted)]',
          barClass: 'bg-[var(--accent-primary)]',
        },
        {
          id: 'code_review' as const,
          title: 'منتظر Code Review',
          mobileTitle: 'ریویو',
          count: data.summary.codeReviewPending,
          countClass: 'sem-text-amber',
          sub:
            data.summary.readyToMerge > 0
              ? `${data.summary.readyToMerge} آماده Merge`
              : 'بررسی و تایید PRها',
          subClass:
            data.summary.readyToMerge > 0
              ? 'sem-text-emerald font-medium'
              : 'text-[var(--text-muted)]',
          barClass: 'bg-[var(--sem-amber-fg)]',
        },
        {
          id: 'implementation' as const,
          title: 'پیاده‌سازی و اصلاح',
          mobileTitle: 'پیاده‌سازی',
          count: data.summary.implementationPending,
          countClass: 'sem-text-blue',
          sub:
            data.summary.changesRequested > 0
              ? `${data.summary.changesRequested} نیاز به اصلاح`
              : 'کدنویسی و رفع کامنت‌ها',
          subClass:
            data.summary.changesRequested > 0
              ? 'sem-text-coral font-medium'
              : 'text-[var(--text-muted)]',
          barClass: 'bg-[var(--accent-primary)]',
        },
        {
          id: 'backlog_blocked' as const,
          title: 'بک‌لاگ و مسدود',
          mobileTitle: 'بک‌لاگ',
          count: backlogBlockedTotal,
          countClass: 'text-[var(--text-secondary)]',
          sub:
            data.summary.blockedCount > 0
              ? `${data.summary.blockedCount} مورد مسدود`
              : 'در صف انتظار',
          subClass:
            data.summary.blockedCount > 0
              ? 'sem-text-coral font-medium'
              : 'text-[var(--text-muted)]',
          barClass: 'bg-[var(--text-secondary)]',
        },
      ] as const)
    : [];

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip text-[var(--text-primary)]">
      {/* Compact Application Header (48px mobile / 56px desktop) */}
      <header className="sticky top-0 z-30 bg-[var(--surface-header)] backdrop-blur-md border-b border-[var(--border-subtle)]">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-12 sm:h-14 flex items-center justify-between gap-3">
          {/* Start Zone (Right in RTL): Product / Project Title */}
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="text-[14.5px] sm:text-[16px] font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap truncate">
              <bdi dir="ltr">{data?.projectTitle || 'Riton Hackathon ID 2026'}</bdi>
            </h1>
          </div>

          {/* Center Zone (Desktop >= 1024px): 4 Primary Views */}
          {data && (
            <nav
              aria-label="نمای نمایش"
              className="hidden lg:flex items-center gap-1 xl:gap-1.5 h-full"
            >
              {VIEW_TABS.map((tab) => {
                const active = viewMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setViewMode(tab.id)}
                    className={`relative h-full px-3 inline-flex items-center text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'text-[var(--text-primary)] font-semibold'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] font-medium'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-2 bottom-0 h-[2px] rounded-t-full bg-[var(--accent-primary)]"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          )}

          {/* End Zone (Left in RTL): Quiet Utility Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Persistent "من کی‌ام؟" Selector (sm+) */}
            {data && peopleRoster.length > 0 && (
              <div className="hidden sm:flex items-center">
                <label htmlFor="header-me-select" className="sr-only">
                  من کی‌ام؟
                </label>
                <div className="relative flex items-center">
                  <UserCheck
                    className={`w-3.5 h-3.5 absolute start-2.5 pointer-events-none ${
                      currentMeId ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <select
                    id="header-me-select"
                    value={currentMeId || ''}
                    onChange={(e) => handleChangeCurrentMe(e.target.value || null)}
                    title="انتخاب نام شما برای پین شدن در بالای لیست و فیلتر سریع"
                    className={`ps-7 pe-2.5 h-8 text-xs rounded-[8px] border transition-colors cursor-pointer max-w-[136px] truncate focus:outline-none ${
                      currentMeId
                        ? 'bg-[var(--accent-primary-soft)] border-[var(--sem-blue-border)] text-[var(--accent-primary)] font-medium'
                        : 'mp-input text-[var(--text-secondary)]'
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

            {/* Quiet Sync Status or Cached/Stale Warning Retry */}
            {data && (errorMessage || data.isStale || isShowingCachedSnapshot) ? (
              <button
                type="button"
                onClick={() => loadProjectStatus({ forceRefresh: true, silent: false })}
                title={
                  errorMessage ||
                  data.staleReason ||
                  `در حال نمایش داده کش‌شده (آخرین همگام‌سازی موفق: ${formatClockTime(data.lastSuccessfulSyncAt || data.fetchedAt, true)})`
                }
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] text-[11.5px] font-medium sem-amber border transition-colors cursor-pointer whitespace-nowrap tabular-nums"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">داده کش‌شده</span>
                <span className="hidden md:inline opacity-60" aria-hidden="true">
                  ·
                </span>
                <bdi dir="ltr" className="font-mono text-[11px]">
                  {formatClockTime(data.lastSuccessfulSyncAt || data.fetchedAt, true)}
                </bdi>
                <span className="hidden xl:inline opacity-60" aria-hidden="true">
                  ·
                </span>
                <span className="hidden xl:inline">تلاش مجدد</span>
              </button>
            ) : data ? (
              <button
                type="button"
                onClick={handleToggleAutoSync}
                title={
                  autoSyncEnabled
                    ? `آخرین همگام‌سازی موفق: ${formatClockTime(data.lastSuccessfulSyncAt || data.fetchedAt, true)} · بروزرسانی بعدی در ${secondsUntilSync} ثانیه · کلیک برای توقف`
                    : `بروزرسانی خودکار متوقف است · آخرین همگام‌سازی موفق: ${formatClockTime(data.lastSuccessfulSyncAt || data.fetchedAt, true)} · کلیک برای شروع مجدد`
                }
                className="hidden md:inline-flex items-center gap-1.5 h-8 px-2 rounded-[8px] text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]/70 transition-colors cursor-pointer whitespace-nowrap tabular-nums"
              >
                {autoSyncEnabled ? (
                  <Pause className="w-3 h-3 text-[var(--text-faint)]" />
                ) : (
                  <Play className="w-3 h-3 sem-text-amber" />
                )}
                <bdi dir="ltr" className="font-mono text-[var(--text-secondary)]">
                  {formatClockTime(data.lastSuccessfulSyncAt || data.fetchedAt)}
                </bdi>
                <span className="text-[var(--border-strong)]" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-[11px] min-w-[26px] text-start">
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
                  title={
                    needsOsNotificationPrompt
                      ? 'اعلان‌ها و صدا (فعال‌سازی نوتیفیکیشن سیستم‌عامل در دسترس است)'
                      : 'اعلان‌ها و تنظیمات صدا'
                  }
                  className={`relative h-8 w-8 inline-flex items-center justify-center rounded-[8px] border transition-colors cursor-pointer ${
                    notificationsOpen || unreadCount > 0
                      ? 'bg-[var(--accent-primary-soft)] border-[var(--sem-blue-border)] text-[var(--accent-primary)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]/80'
                  }`}
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 ? (
                    <span className="absolute -top-1 -start-1 min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--accent-primary)] text-white dark:text-[#0B1017] font-mono text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  ) : needsOsNotificationPrompt ? (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 start-1.5 w-1.5 h-1.5 rounded-full bg-[var(--accent-primary)]"
                    />
                  ) : null}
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
              className="h-8 w-8 inline-flex items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]/80 transition-colors cursor-pointer"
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
                className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:sem-text-coral hover:bg-[var(--sem-coral-bg)] transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}

            {/* Manual Refresh Button */}
            <button
              type="button"
              onClick={() => loadProjectStatus({ forceRefresh: true, silent: false })}
              disabled={refreshing || loading}
              aria-label={refreshing ? 'در حال بروزرسانی' : 'بروزرسانی داده‌ها'}
              title="بروزرسانی دستی از گیتهاب"
              className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 sm:px-3 text-xs font-medium rounded-[8px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-white dark:text-[#0B1017] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">
                {refreshing ? 'بروزرسانی...' : 'بروزرسانی'}
              </span>
            </button>
          </div>
        </div>

        {/* Compact Mobile & Tablet View Tabs (< 1024px) */}
        {data && (
          <nav
            aria-label="نمای نمایش موبایل"
            className="lg:hidden border-t border-[var(--border-subtle)] px-2"
          >
            <div className="grid grid-cols-4">
              {VIEW_TABS.map((tab) => {
                const active = viewMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setViewMode(tab.id)}
                    className={`relative h-[38px] px-1 text-[11.5px] transition-colors cursor-pointer truncate ${
                      active
                        ? 'text-[var(--text-primary)] font-semibold'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] font-medium'
                    }`}
                  >
                    {tab.mobileLabel}
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-2.5 bottom-0 h-[2px] rounded-t-full bg-[var(--accent-primary)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </header>

      {/* Main Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto">
        {loading && !data ? (
          <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
            {slowLoadingSeconds >= 5 && (
              <div className="px-4 py-3 rounded-[10px] sem-blue border text-xs flex items-center justify-between gap-4">
                <span>
                  دریافت اطلاعات زنده از GitHub Projects بیش از ۵ ثانیه طول کشیده است؛ در حال بارگذاری ریپازیتوری‌ها و وضعیت Pull Requestها...
                </span>
                <span className="font-mono tabular-nums shrink-0 opacity-80">
                  {slowLoadingSeconds}s
                </span>
              </div>
            )}
            <div className="mp-panel rounded-[12px] overflow-hidden animate-pulse">
              <div className="h-10 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60" />
              <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-[var(--border-subtle)]">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-16 p-3.5 space-y-2">
                    <div className="h-3 w-20 rounded bg-[var(--surface-hover)]" />
                    <div className="h-5 w-12 rounded bg-[var(--surface-hover)]" />
                  </div>
                ))}
              </div>
            </div>
            <div className="mp-panel rounded-[12px] divide-y divide-[var(--border-subtle)]">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-14 px-5 flex items-center justify-between animate-pulse">
                  <div className="h-3.5 w-72 max-w-[60%] bg-[var(--surface-hover)] rounded" />
                  <div className="h-3.5 w-24 bg-[var(--surface-hover)] rounded" />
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
          <div className="max-w-2xl mx-auto py-16 px-5">
            <div className="mp-panel rounded-[12px] p-7 space-y-4">
              <div className="flex items-center gap-2.5 sem-text-coral font-semibold text-sm">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <h2>خطا در دریافت اطلاعات پروژه</h2>
              </div>
              <p className="text-[13.5px] leading-7 text-[var(--text-secondary)]">
                {errorMessage}
              </p>
              {rateLimitResetAt && (
                <p className="text-xs text-[var(--text-muted)]">
                  زمان ریست سهمیه گیتهاب:{' '}
                  <bdi dir="ltr" className="font-mono">
                    {formatClockTime(rateLimitResetAt)}
                  </bdi>
                </p>
              )}
              <div className="pt-2 flex items-center gap-2.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => loadProjectStatus({ forceRefresh: true, silent: false })}
                  className="px-4 py-2 text-xs font-medium rounded-[8px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-white dark:text-[#0B1017] transition-colors cursor-pointer"
                >
                  تلاش مجدد
                </button>
                {errorCode === 'RATE_LIMITED' &&
                  authStatus?.oauthConfigured &&
                  authStatus.authMode === 'token' && (
                    <button
                      type="button"
                      onClick={() => setForceOAuthView(true)}
                      className="px-4 py-2 text-xs font-medium rounded-[8px] mp-control cursor-pointer"
                    >
                      ورود با حساب گیتهاب خودتان (OAuth)
                    </button>
                  )}
                {authStatus?.authMode === 'oauth' && (
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="px-4 py-2 text-xs font-medium rounded-[8px] mp-control cursor-pointer"
                  >
                    قطع اتصال
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : data ? (
          <div className="flex lg:flex-row min-h-[calc(100vh-3.5rem)]">
            {/* Desktop RTL Right Sidebar (>= 1024px) */}
            <aside className="hidden lg:block w-[256px] xl:w-[268px] shrink-0 border-e border-[var(--border-subtle)] bg-[var(--surface-sidebar)] backdrop-blur-xs">
              <div className="sticky top-14 max-h-[calc(100vh-3.5rem)] overflow-y-auto px-3 py-4">
                <DashboardSidebarContent
                  repositories={data.repositories}
                  shortRepoNames={shortRepoNames}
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

            {/* Mobile Bottom Sheet / Tablet Drawer (< 1024px) */}
            <MobileFilterDrawer
              open={mobileDrawerOpen}
              onClose={() => setMobileDrawerOpen(false)}
              repositories={data.repositories}
              shortRepoNames={shortRepoNames}
              totalActivePending={data.summary.activePending}
              peopleRoster={peopleRoster}
              selectedRepoId={selectedRepoId}
              selectedPersonId={selectedPersonId}
              currentMeId={currentMeId}
              onSelectRepo={setSelectedRepoId}
              onSelectPerson={setSelectedPersonId}
              onChangeCurrentMe={handleChangeCurrentMe}
              priorityFilter={priorityFilter}
              onChangePriorityFilter={setPriorityFilter}
              sortMode={sortMode}
              onChangeSortMode={setSortMode}
              filterNoOpenPrereqs={filterNoOpenPrereqs}
              onToggleFilterNoOpenPrereqs={() => setFilterNoOpenPrereqs((prev) => !prev)}
              filterFinalPrereq={filterFinalPrereq}
              onToggleFilterFinalPrereq={() => setFilterFinalPrereq((prev) => !prev)}
              density={density}
              onChangeDensity={setDensity}
              showCompleted={showCompleted}
              completedCount={data.summary.completedCount}
              onToggleShowCompleted={() => setShowCompleted((prev) => !prev)}
              canCollapseGroups={canCollapseGroups}
              allGroupsCollapsed={allGroupsCollapsed}
              onCollapseOrExpandAll={handleCollapseOrExpandAll}
              standupCopied={standupCopied}
              onCopyStandup={handleCopyStandup}
              hasActiveFilters={hasActiveFilters}
              onResetFilters={resetFilters}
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

            {/* Primary Content Column */}
            <div className="flex-1 min-w-0 px-3 sm:px-5 lg:px-6 py-3 sm:py-3.5 space-y-3">
              {/* Explicit Cached / Stale Snapshot Notice */}
              {(errorMessage || data.isStale || isShowingCachedSnapshot) && (
                <div
                  role="status"
                  aria-live="polite"
                  className="px-3.5 py-2.5 rounded-[10px] sem-amber border text-xs flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span className="font-semibold shrink-0">
                      {errorMessage || data.isStale
                        ? 'نمایش داده کش‌شده (قدیمی)'
                        : 'نمایش آخرین وضعیت ذخیره‌شده تا تکمیل همگام‌سازی'}
                    </span>
                    <span className="text-[11.5px] opacity-90">
                      آخرین همگام‌سازی موفق:{' '}
                      <bdi dir="ltr" className="font-mono font-semibold tabular-nums">
                        {formatClockTime(data.lastSuccessfulSyncAt || data.fetchedAt, true)}
                      </bdi>
                    </span>
                    {(errorMessage || data.staleReason) && (
                      <span className="text-[11.5px] opacity-90">
                        — {errorMessage || data.staleReason}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => loadProjectStatus({ forceRefresh: true, silent: false })}
                    disabled={refreshing || loading}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[7px] text-[11.5px] font-medium border border-current/25 hover:bg-current/10 disabled:opacity-60 transition-colors cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
                    <span>{refreshing ? 'در حال تلاش...' : 'تلاش مجدد'}</span>
                  </button>
                </div>
              )}

              {/* Cohesive Unified Progress + Stage Summary Surface */}
              <section
                aria-label="خلاصه وضعیت و فیلتر مرحله"
                className="mp-panel rounded-[12px] overflow-visible"
              >
                {/* Slim Overall Progress Header Row */}
                <div className="px-3 sm:px-4 py-2 border-b border-[var(--border-subtle)] flex items-center gap-3">
                  <div className="flex items-center gap-2 text-xs shrink-0">
                    <span className="font-semibold text-[var(--text-primary)]">
                      پیشرفت کلی
                    </span>
                    <bdi
                      dir="ltr"
                      className="font-mono text-[12px] tabular-nums sem-text-emerald font-semibold"
                    >
                      {overallProgressPct}%
                    </bdi>
                  </div>

                  {totalProjectItems > 0 && (
                    <div
                      role="progressbar"
                      aria-valuenow={overallProgressPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="درصد تکمیل پروژه"
                      className="flex-1 min-w-[64px] h-[4px] rounded-full bg-[var(--surface-inset)] overflow-hidden"
                    >
                      <div
                        className="h-full rounded-full bg-[var(--accent-secondary)] transition-all duration-300"
                        style={{ width: `${overallProgressPct}%` }}
                      />
                    </div>
                  )}

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11.5px] font-mono tabular-nums text-[var(--text-muted)]">
                      <span className="hidden sm:inline">
                        {data.summary.completedCount} انجام‌شده از {totalProjectItems}
                      </span>
                      <bdi dir="ltr" className="sm:hidden">
                        {data.summary.completedCount}/{totalProjectItems}
                      </bdi>
                    </span>

                    {/* Mobile Collapsible Detail Disclosure */}
                    <button
                      type="button"
                      onClick={() => setMobileSummaryExpanded((prev) => !prev)}
                      aria-expanded={mobileSummaryExpanded}
                      aria-label={mobileSummaryExpanded ? 'بستن جزئیات خلاصه' : 'نمایش جزئیات خلاصه'}
                      className="md:hidden p-1 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                    >
                      {mobileSummaryExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {/* Desktop Contextual View Help Control */}
                    <div ref={viewHelpRef} className="relative hidden md:block">
                      <button
                        type="button"
                        onClick={() => setViewHelpOpen((prev) => !prev)}
                        aria-expanded={viewHelpOpen}
                        aria-label="راهنمای نمای فعلی"
                        title="راهنمای نمای فعلی"
                        className={`p-1 rounded-[6px] transition-colors cursor-pointer ${
                          viewHelpOpen
                            ? 'text-[var(--accent-primary)] bg-[var(--accent-primary-soft)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        <HelpCircle className="w-3.5 h-3.5" />
                      </button>

                      {viewHelpOpen && (
                        <div
                          role="dialog"
                          aria-label={activeViewHelp.title}
                          className="absolute end-0 top-full mt-2 z-40 w-[300px] mp-popover rounded-[10px] p-3.5 space-y-1.5 text-start"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[var(--text-primary)]">
                              {activeViewHelp.title}
                            </span>
                            <button
                              type="button"
                              onClick={() => setViewHelpOpen(false)}
                              aria-label="بستن راهنما"
                              className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <p className="text-[12px] leading-5 text-[var(--text-secondary)]">
                            {activeViewHelp.body}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Desktop & Tablet Cohesive 4-Segment Stage Filter Bar */}
                <div className="hidden md:grid md:grid-cols-4 divide-x divide-[var(--border-subtle)] rounded-b-[11px] overflow-hidden">
                  {stageTiles.map((tile) => {
                    const isActive = actionFilter === tile.id;
                    return (
                      <button
                        key={tile.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() =>
                          setActionFilter(isActive && tile.id !== 'active' ? 'active' : tile.id)
                        }
                        className={`relative text-start px-4 py-2.5 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-primary)] ${
                          isActive
                            ? 'bg-[var(--accent-primary-soft)]'
                            : 'hover:bg-[var(--surface-hover)]/55'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[12px] truncate ${
                              isActive
                                ? 'font-semibold text-[var(--text-primary)]'
                                : 'font-medium text-[var(--text-secondary)]'
                            }`}
                          >
                            {tile.title}
                          </span>
                        </div>
                        <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                          <span
                            className={`text-[21px] leading-tight font-bold font-mono tabular-nums ${tile.countClass}`}
                          >
                            {tile.count}
                          </span>
                          <span className={`text-[11px] truncate tabular-nums ${tile.subClass}`}>
                            {tile.sub}
                          </span>
                        </div>
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className={`absolute inset-x-0 bottom-0 h-[2px] ${tile.barClass}`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Mobile Compact Single-Row Stage Strip (< 768px) */}
                <div
                  className={`grid grid-cols-4 divide-x divide-[var(--border-subtle)] md:hidden overflow-hidden ${
                    mobileSummaryExpanded ? '' : 'rounded-b-[11px]'
                  }`}
                >
                  {stageTiles.map((tile) => {
                    const isActive = actionFilter === tile.id;
                    return (
                      <button
                        key={tile.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() =>
                          setActionFilter(isActive && tile.id !== 'active' ? 'active' : tile.id)
                        }
                        className={`relative py-2 px-1 text-center transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[var(--accent-primary-soft)]'
                            : 'hover:bg-[var(--surface-hover)]/50'
                        }`}
                      >
                        <div
                          className={`text-[15px] leading-tight font-bold font-mono tabular-nums ${tile.countClass}`}
                        >
                          {tile.count}
                        </div>
                        <div
                          className={`mt-0.5 text-[10.5px] truncate ${
                            isActive
                              ? 'font-semibold text-[var(--text-primary)]'
                              : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {tile.mobileTitle}
                        </div>
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className={`absolute inset-x-1 bottom-0 h-[2px] rounded-t-full ${tile.barClass}`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Mobile Expandable Details */}
                {mobileSummaryExpanded && (
                  <div className="md:hidden px-3 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)]/50 space-y-2 text-[11.5px]">
                    <div className="flex items-center justify-between gap-2 flex-wrap tabular-nums">
                      <span className="sem-text-emerald font-medium">
                        {data.summary.readyToMerge} آماده Merge
                      </span>
                      <span className="sem-text-coral font-medium">
                        {data.summary.changesRequested} نیاز به اصلاح
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        {data.summary.blockedCount} مسدود
                      </span>
                    </div>
                    <p className="text-[11px] leading-5 text-[var(--text-muted)]">
                      {activeViewHelp.body}
                    </p>
                  </div>
                )}
              </section>

              {/* Mobile Compact Search + Bottom Sheet Trigger (< 768px) */}
              <section
                aria-label="جستجو و باز کردن فیلترها"
                className="flex md:hidden items-center gap-2"
              >
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="جستجوی ایشو، فرد یا ریپو..."
                    className="w-full h-9 ps-8 pe-8 text-xs rounded-[8px] mp-input"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="پاک کردن جستجو"
                      className="absolute end-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {currentMeId && (
                  <button
                    type="button"
                    aria-pressed={isOnlyMyTasksActive}
                    onClick={() =>
                      setSelectedPersonId(isOnlyMyTasksActive ? null : currentMeId)
                    }
                    className={`h-9 px-2.5 inline-flex items-center gap-1 text-xs font-medium rounded-[8px] border transition-colors shrink-0 cursor-pointer ${
                      isOnlyMyTasksActive
                        ? 'bg-[var(--accent-primary)] text-white dark:text-[#0B1017] border-transparent'
                        : 'mp-control'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>من</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(true)}
                  aria-label="باز کردن فیلترها و تنظیمات"
                  className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-[8px] mp-control shrink-0 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>فیلترها</span>
                  {activeFilterCount > 0 && (
                    <span className="inline-flex items-center justify-center min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--accent-primary)] text-white dark:text-[#0B1017] font-mono text-[10px] font-bold tabular-nums">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
              </section>

              {/* Desktop & Tablet Unified Search & Filter Toolbar (>= 768px) */}
              <section
                aria-label="ابزار جستجو، فیلتر و نمایش"
                className="hidden md:flex items-center gap-2 flex-wrap"
              >
                {/* Search Input */}
                <div className="relative flex-1 min-w-[180px] max-w-[260px]">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="جستجوی ایشو، فرد یا ریپو..."
                    className="w-full h-9 ps-8 pe-8 text-xs rounded-[8px] mp-input"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="پاک کردن جستجو"
                      className="absolute end-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Tablet Filter Drawer Trigger (md to lg only, where sidebar is hidden) */}
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(true)}
                  className="lg:hidden h-9 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-[8px] mp-control shrink-0 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>ریپوها و تیم</span>
                  {(selectedRepoId || selectedPersonId) && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-primary)]" />
                  )}
                </button>

                {/* 1-Click "فقط کارهای من" */}
                {currentMeId && (
                  <button
                    type="button"
                    aria-pressed={isOnlyMyTasksActive}
                    onClick={() =>
                      setSelectedPersonId(isOnlyMyTasksActive ? null : currentMeId)
                    }
                    className={`h-9 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium rounded-[8px] border transition-colors whitespace-nowrap cursor-pointer ${
                      isOnlyMyTasksActive
                        ? 'bg-[var(--accent-primary)] text-white dark:text-[#0B1017] border-transparent'
                        : 'mp-control'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>کارهای من</span>
                  </button>
                )}

                {/* Priority Filter */}
                <select
                  aria-label="فیلتر اولویت و نوع"
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value as PriorityFilter)}
                  className="h-9 px-2.5 text-xs rounded-[8px] mp-input cursor-pointer"
                >
                  <option value="all">همه اولویت‌ها</option>
                  <option value="P0">فقط P0 (بحرانی)</option>
                  <option value="P1">فقط P1 (بالا)</option>
                  <option value="P2">فقط P2 (متوسط)</option>
                  <option value="bug">فقط باگ‌ها</option>
                </select>

                {/* Sort Select + Quiet Contextual Explanation for Impact Mode */}
                <div ref={sortHelpRef} className="relative inline-flex items-center gap-1">
                  <select
                    aria-label="مرتب‌سازی"
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value as SortMode)}
                    title={sortMode === 'team_impact' ? TEAM_IMPACT_SORT_EXPLANATION : undefined}
                    className="h-9 px-2.5 text-xs rounded-[8px] mp-input cursor-pointer"
                  >
                    <option value="oldest_waiting">قدیمی‌ترین انتظار</option>
                    <option value="team_impact" title={TEAM_IMPACT_SORT_EXPLANATION}>
                      {TEAM_IMPACT_SORT_LABEL}
                    </option>
                    <option value="priority">اولویت (P0 اول)</option>
                    <option value="recent_updated">جدیدترین تغییر</option>
                    <option value="repo">بر اساس ریپازیتوری</option>
                  </select>

                  {sortMode === 'team_impact' && (
                    <>
                      <button
                        type="button"
                        onClick={() => setSortHelpOpen((prev) => !prev)}
                        aria-expanded={sortHelpOpen}
                        aria-label="توضیح مرتب‌سازی بر اساس تأثیر بر پیشرفت تیم"
                        title={TEAM_IMPACT_SORT_EXPLANATION}
                        className={`h-9 w-8 inline-flex items-center justify-center rounded-[8px] border transition-colors cursor-pointer shrink-0 ${
                          sortHelpOpen
                            ? 'bg-[var(--accent-primary-soft)] border-[var(--sem-blue-border)] text-[var(--accent-primary)]'
                            : 'mp-control text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Info className="w-3.5 h-3.5" />
                      </button>

                      {sortHelpOpen && (
                        <div
                          role="tooltip"
                          className="absolute start-0 top-full mt-1.5 z-40 w-[280px] mp-popover rounded-[10px] px-3 py-2.5 text-start"
                        >
                          <p className="text-[11.5px] leading-5 text-[var(--text-secondary)]">
                            {TEAM_IMPACT_SORT_EXPLANATION}
                          </p>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Optional Dependency Filters */}
                <button
                  type="button"
                  aria-pressed={filterNoOpenPrereqs}
                  onClick={() => setFilterNoOpenPrereqs((prev) => !prev)}
                  title="نمایش کارهایی که پیش‌نیاز باز یا نامشخص ندارند و اطلاعات وابستگی آن‌ها کامل است"
                  className={`h-9 inline-flex items-center px-2.5 text-xs font-medium rounded-[8px] border transition-colors whitespace-nowrap cursor-pointer ${
                    filterNoOpenPrereqs
                      ? 'bg-[var(--accent-primary-soft)] border-[var(--sem-blue-border)] text-[var(--accent-primary)]'
                      : 'mp-control'
                  }`}
                >
                  {NO_OPEN_PREREQS_FILTER_LABEL}
                </button>

                <button
                  type="button"
                  aria-pressed={filterFinalPrereq}
                  onClick={() => setFilterFinalPrereq((prev) => !prev)}
                  title="نمایش کارهایی که آخرین پیش‌نیاز تأییدشده حداقل یک کار وابسته دیگر هستند"
                  className={`h-9 inline-flex items-center px-2.5 text-xs font-medium rounded-[8px] border transition-colors whitespace-nowrap cursor-pointer ${
                    filterFinalPrereq
                      ? 'bg-[var(--accent-primary-soft)] border-[var(--sem-blue-border)] text-[var(--accent-primary)]'
                      : 'mp-control'
                  }`}
                >
                  {FINAL_PREREQ_FILTER_LABEL}
                </button>

                {/* Density Segmented Control */}
                <div
                  role="group"
                  aria-label="تراکم نمایش"
                  className="h-9 inline-flex items-center p-0.5 rounded-[8px] bg-[var(--surface-inset)] border border-[var(--border-subtle)]"
                >
                  <button
                    type="button"
                    aria-pressed={density === 'detailed'}
                    onClick={() => setDensity('detailed')}
                    title="نمای کامل"
                    className={`h-full inline-flex items-center gap-1 px-2 text-xs font-medium rounded-[6px] transition-colors cursor-pointer whitespace-nowrap ${
                      density === 'detailed'
                        ? 'bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <LayoutList className="w-3.5 h-3.5" />
                    <span className="hidden xl:inline">کامل</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={density === 'compact'}
                    onClick={() => setDensity('compact')}
                    title="نمای فشرده"
                    className={`h-full inline-flex items-center gap-1 px-2 text-xs font-medium rounded-[6px] transition-colors cursor-pointer whitespace-nowrap ${
                      density === 'compact'
                        ? 'bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Rows3 className="w-3.5 h-3.5" />
                    <span className="hidden xl:inline">فشرده</span>
                  </button>
                </div>

                {/* Show Completed Switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={showCompleted}
                  onClick={() => setShowCompleted((prev) => !prev)}
                  className={`h-9 inline-flex items-center gap-2 px-2.5 text-xs font-medium rounded-[8px] border transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                    showCompleted ? 'sem-emerald' : 'mp-control'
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
                  <span>انجام‌شده‌ها ({data.summary.completedCount})</span>
                </button>

                {/* End-Aligned Secondary Actions Group */}
                <div className="ms-auto flex items-center gap-1.5">
                  {canCollapseGroups && (
                    <button
                      type="button"
                      onClick={handleCollapseOrExpandAll}
                      aria-label={allGroupsCollapsed ? 'باز کردن همه بخش‌ها' : 'بستن همه بخش‌ها'}
                      title={allGroupsCollapsed ? 'باز کردن همه بخش‌ها' : 'بستن همه بخش‌ها'}
                      className="h-9 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium rounded-[8px] mp-control whitespace-nowrap cursor-pointer"
                    >
                      {allGroupsCollapsed ? (
                        <>
                          <ChevronsUpDown className="w-3.5 h-3.5" />
                          <span className="hidden 2xl:inline">باز کردن همه</span>
                        </>
                      ) : (
                        <>
                          <ChevronsDownUp className="w-3.5 h-3.5" />
                          <span className="hidden 2xl:inline">بستن همه</span>
                        </>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleCopyStandup}
                    aria-label="کپی خلاصه استندآپ"
                    title="کپی خلاصه وضعیت تیم برای استندآپ (Markdown)"
                    className={`h-9 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium rounded-[8px] border transition-colors whitespace-nowrap cursor-pointer ${
                      standupCopied ? 'sem-emerald' : 'mp-control'
                    }`}
                  >
                    {standupCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>کپی شد</span>
                      </>
                    ) : (
                      <>
                        <ClipboardCopy className="w-3.5 h-3.5" />
                        <span className="hidden xl:inline">خلاصه استندآپ</span>
                      </>
                    )}
                  </button>
                </div>
              </section>

              {/* Quiet Active Filters Strip */}
              {hasActiveFilters && (
                <div className="px-3 py-1.5 rounded-[8px] bg-[var(--surface-elevated)]/70 border border-[var(--border-subtle)] flex items-center justify-between gap-2.5 flex-wrap text-xs text-[var(--text-secondary)]">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11.5px] font-medium text-[var(--text-muted)]">
                      فیلترهای فعال:
                    </span>
                    {actionFilter !== 'active' && (
                      <button
                        type="button"
                        onClick={() => setActionFilter('active')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--surface-primary)] border border-[var(--border-default)] text-[var(--text-primary)] cursor-pointer hover:border-[var(--sem-coral-border)] transition-colors"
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
                        <X className="w-3 h-3 text-[var(--text-muted)]" />
                      </button>
                    )}
                    {selectedRepoId && (
                      <button
                        type="button"
                        onClick={() => setSelectedRepoId(null)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--surface-primary)] border border-[var(--border-default)] text-[var(--text-primary)] cursor-pointer hover:border-[var(--sem-coral-border)] transition-colors"
                      >
                        <bdi dir="ltr" className="font-mono">
                          {resolveShortRepoName(
                            data.repositories.find((r) => r.id === selectedRepoId)?.name || '',
                            shortRepoNames,
                          )}
                        </bdi>
                        <X className="w-3 h-3 text-[var(--text-muted)]" />
                      </button>
                    )}
                    {selectedPersonId && (
                      <button
                        type="button"
                        onClick={() => setSelectedPersonId(null)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--surface-primary)] border border-[var(--border-default)] text-[var(--text-primary)] cursor-pointer hover:border-[var(--sem-coral-border)] transition-colors"
                      >
                        <span>
                          {peopleRoster.find((p) => p.person.id === selectedPersonId)?.person
                            .displayName || 'فرد انتخاب‌شده'}
                        </span>
                        <X className="w-3 h-3 text-[var(--text-muted)]" />
                      </button>
                    )}
                    {priorityFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setPriorityFilter('all')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--surface-primary)] border border-[var(--border-default)] text-[var(--text-primary)] cursor-pointer hover:border-[var(--sem-coral-border)] transition-colors"
                      >
                        <span>{priorityFilter === 'bug' ? 'باگ' : priorityFilter}</span>
                        <X className="w-3 h-3 text-[var(--text-muted)]" />
                      </button>
                    )}
                    {filterNoOpenPrereqs && (
                      <button
                        type="button"
                        onClick={() => setFilterNoOpenPrereqs(false)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--surface-primary)] border border-[var(--border-default)] text-[var(--text-primary)] cursor-pointer hover:border-[var(--sem-coral-border)] transition-colors"
                      >
                        <span>{NO_OPEN_PREREQS_FILTER_LABEL}</span>
                        <X className="w-3 h-3 text-[var(--text-muted)]" />
                      </button>
                    )}
                    {filterFinalPrereq && (
                      <button
                        type="button"
                        onClick={() => setFilterFinalPrereq(false)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--surface-primary)] border border-[var(--border-default)] text-[var(--text-primary)] cursor-pointer hover:border-[var(--sem-coral-border)] transition-colors"
                      >
                        <span>{FINAL_PREREQ_FILTER_LABEL}</span>
                        <X className="w-3 h-3 text-[var(--text-muted)]" />
                      </button>
                    )}
                    {searchQuery.trim() !== '' && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--surface-primary)] border border-[var(--border-default)] text-[var(--text-primary)] cursor-pointer hover:border-[var(--sem-coral-border)] transition-colors"
                      >
                        <span>جستجو: «{searchQuery.trim()}»</span>
                        <X className="w-3 h-3 text-[var(--text-muted)]" />
                      </button>
                    )}
                    {showCompleted && (
                      <button
                        type="button"
                        onClick={() => setShowCompleted(false)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--surface-primary)] border border-[var(--border-default)] text-[var(--text-primary)] cursor-pointer hover:border-[var(--sem-coral-border)] transition-colors"
                      >
                        <span>شامل انجام‌شده‌ها</span>
                        <X className="w-3 h-3 text-[var(--text-muted)]" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="text-[11.5px] text-[var(--accent-primary)] hover:underline font-medium whitespace-nowrap cursor-pointer"
                  >
                    پاک کردن همه
                  </button>
                </div>
              )}

              {/* Primary Actionable Views */}
              {filteredItems.length === 0 &&
              externalDependentItemsForPerson.length === 0 &&
              viewMode !== 'repos' ? (
                <div className="mp-panel rounded-[12px] py-14 px-6 text-center space-y-2.5">
                  <CheckCircle2 className="w-7 h-7 sem-text-emerald mx-auto" />
                  <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                    {hasActiveFilters
                      ? 'هیچ موردی با فیلتر فعلی پیدا نشد'
                      : 'هیچ مورد فعال در انتظاری وجود ندارد'}
                  </h2>
                  <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto leading-6">
                    {hasActiveFilters
                      ? 'فیلترها یا عبارت جستجو را تغییر دهید تا سایر ایشوهای پروژه نمایش داده شوند.'
                      : 'در حال حاضر هیچ ایشو یا کد ریویوی فعالی در انتظار اقدام نیست.'}
                  </p>
                  {hasActiveFilters && (
                    <div className="pt-1.5">
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="px-4 py-2 text-xs font-medium rounded-[8px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-white dark:text-[#0B1017] transition-colors cursor-pointer"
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
                  itemsById={itemsById}
                  downstreamImpactByItemId={downstreamImpactByItemId}
                  prioritizationIndex={prioritizationIndex}
                  sortMode={sortMode}
                  externalDependentItems={externalDependentItemsForPerson}
                  shortRepoNames={shortRepoNames}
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
                  itemsById={itemsById}
                  downstreamImpactByItemId={downstreamImpactByItemId}
                  shortRepoNames={shortRepoNames}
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
                  itemsById={itemsById}
                  downstreamImpactByItemId={downstreamImpactByItemId}
                  shortRepoNames={shortRepoNames}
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
                  itemsById={itemsById}
                  downstreamImpactByItemId={downstreamImpactByItemId}
                  sortMode={sortMode}
                  shortRepoNames={shortRepoNames}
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
        itemsById={itemsById}
        downstreamImpact={
          selectedItem ? downstreamImpactByItemId.get(selectedItem.id) ?? null : null
        }
        shortRepoNames={shortRepoNames}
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
