import type { SyncEnrichmentStatus } from '../src/types.ts';
import type { ResolvedExternalRefRecord } from './dependencyResolver.ts';

/**
 * Snapshot schema version for Phase 1 canonical dependency identity & counts.
 * Increment whenever cached snapshot structure or relationship semantics change
 * so pre-upgrade cached snapshots are never silently rendered as current data.
 */
export const SNAPSHOT_SCHEMA_VERSION = 2;

export interface ExternalRefCacheRecord {
  ref: ResolvedExternalRefRecord | null;
  fetchedAtMs: number;
  expiresAt: number;
}

export interface ExternalRefLookupTarget {
  owner: string;
  repoName: string;
  number: number;
  priority?: 'active' | 'completed';
}

export interface PlannedExternalRefQuery {
  key: string;
  owner: string;
  repoName: string;
  number: number;
}

export interface ExternalRefEnrichmentPlan {
  totalUniqueTargets: number;
  cachedResolved: Map<string, ResolvedExternalRefRecord>;
  toQuery: PlannedExternalRefQuery[];
  deferredCount: number;
  skippedForBudgetOrRateLimit: boolean;
}

export class SyncDeadlineBudget {
  readonly startedAtMs: number;
  readonly totalBudgetMs: number;
  readonly deadlineMs: number;

  constructor(totalBudgetMs: number, startedAtMs = Date.now()) {
    this.startedAtMs = startedAtMs;
    this.totalBudgetMs = Math.max(0, totalBudgetMs);
    this.deadlineMs = this.startedAtMs + this.totalBudgetMs;
  }

  elapsedMs(now = Date.now()): number {
    return Math.max(0, now - this.startedAtMs);
  }

  remainingMs(now = Date.now()): number {
    return Math.max(0, this.deadlineMs - now);
  }

  hasAtLeast(minMs: number, now = Date.now()): boolean {
    return this.remainingMs(now) >= minMs;
  }

  /**
   * Computes a clamped per-request timeout that never exceeds the remaining sync budget.
   */
  clampTimeoutMs(preferredTimeoutMs: number, reserveMs = 500, now = Date.now()): number {
    const available = Math.max(0, this.remainingMs(now) - reserveMs);
    return Math.min(preferredTimeoutMs, available);
  }

  /**
   * Creates a scoped AbortController for optional enrichment work so that slow or
   * unresponsive enrichment calls time out early and NEVER exhaust the overall sync budget.
   */
  createScopedController(
    parentSignal: AbortSignal | undefined,
    maxDurationMs: number,
    reserveMs: number,
  ): { controller: AbortController; effectiveBudgetMs: number; cleanup: () => void } {
    const controller = new AbortController();
    const availableForScope = Math.max(0, this.remainingMs() - reserveMs);
    const effectiveBudgetMs = Math.min(maxDurationMs, availableForScope);

    if (parentSignal?.aborted || effectiveBudgetMs <= 0) {
      controller.abort(new Error('Optional enrichment budget exhausted'));
      return {
        controller,
        effectiveBudgetMs: 0,
        cleanup: () => {},
      };
    }

    const onParentAbort = () => {
      controller.abort(parentSignal?.reason);
    };
    parentSignal?.addEventListener('abort', onParentAbort, { once: true });

    const timerId = setTimeout(() => {
      controller.abort(new Error('Optional enrichment timed out'));
    }, effectiveBudgetMs);

    return {
      controller,
      effectiveBudgetMs,
      cleanup: () => {
        clearTimeout(timerId);
        parentSignal?.removeEventListener('abort', onParentAbort);
      },
    };
  }
}

/**
 * Executes async work over an array with a bounded concurrency limit.
 * Stops scheduling new items immediately if the abort signal is triggered.
 */
export async function runWithConcurrencyLimit<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<Array<R | undefined>> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(Math.floor(concurrency), items.length));
  const results: Array<R | undefined> = new Array(items.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (true) {
      if (signal?.aborted) return;
      const current = nextIndex;
      if (current >= items.length) return;
      nextIndex += 1;
      results[current] = await worker(items[current], current);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

/**
 * Determines whether a GitHub GraphQL HTTP/transport error is transient and safe
 * to retry once for idempotent read queries.
 * Never retries auth failures (401/403), missing resources (404), rate limits (429),
 * or cancellations caused by the parent sync deadline.
 */
export function isRetryableGitHubError(params: {
  httpStatus?: number | null;
  code?: string | null;
  isNetworkError?: boolean;
  isPerRequestTimeout?: boolean;
  parentSignalAborted?: boolean;
}): boolean {
  if (params.parentSignalAborted) return false;
  if (
    params.code === 'UNAUTHORIZED' ||
    params.code === 'FORBIDDEN' ||
    params.code === 'RATE_LIMITED' ||
    params.code === 'PROJECT_NOT_FOUND'
  ) {
    return false;
  }
  if (params.isNetworkError || params.isPerRequestTimeout) return true;
  const status = params.httpStatus ?? 0;
  return status === 502 || status === 503 || status === 504;
}

export function isTerminalExternalRef(ref: ResolvedExternalRefRecord | null): boolean {
  if (!ref) return false;
  return ref.state === 'CLOSED' || ref.state === 'MERGED';
}

export function computeExternalRefTtlMs(
  ref: ResolvedExternalRefRecord | null,
  options?: {
    openTtlMs?: number;
    terminalTtlMs?: number;
    negativeTtlMs?: number;
  },
): number {
  const openTtlMs = options?.openTtlMs ?? 5 * 60 * 1000;
  const terminalTtlMs = options?.terminalTtlMs ?? 60 * 60 * 1000;
  const negativeTtlMs = options?.negativeTtlMs ?? 2 * 60 * 1000;

  if (!ref) return negativeTtlMs;
  return isTerminalExternalRef(ref) ? terminalTtlMs : openTtlMs;
}

/**
 * Partitions external reference lookup targets into cache hits, budgeted network queries,
 * and deferred lookups while prioritizing active (open) items over completed items.
 *
 * Key properties:
 * - Closed/merged external refs are reused from cache even during manual refresh.
 * - Recently fetched open refs (< forceRefreshFreshnessMs) are reused on manual refresh
 *   to avoid thundering-herd retries.
 * - When remaining sync budget or rate-limit headroom is low, network enrichment is
 *   cleanly skipped so core project synchronization succeeds and unresolved refs stay `unknown`.
 */
export function planExternalRefEnrichment(
  targets: readonly ExternalRefLookupTarget[],
  cache: ReadonlyMap<string, ExternalRefCacheRecord>,
  options: {
    now?: number;
    forceRefresh?: boolean;
    maxUncachedLookups?: number;
    forceRefreshFreshnessMs?: number;
    remainingBudgetMs?: number;
    minBudgetToQueryMs?: number;
    rateLimitRemaining?: number | null;
    minRateLimitRemaining?: number;
  } = {},
): ExternalRefEnrichmentPlan {
  const now = options.now ?? Date.now();
  const forceRefresh = Boolean(options.forceRefresh);
  const maxUncachedLookups = options.maxUncachedLookups ?? 48;
  const forceRefreshFreshnessMs = options.forceRefreshFreshnessMs ?? 60_000;
  const minBudgetToQueryMs = options.minBudgetToQueryMs ?? 4_500;
  const minRateLimitRemaining = options.minRateLimitRemaining ?? 150;

  // Prioritize active/open items before completed items
  const prioritized = [...targets].sort((a, b) => {
    const rankA = a.priority === 'completed' ? 1 : 0;
    const rankB = b.priority === 'completed' ? 1 : 0;
    return rankA - rankB;
  });

  const seenKeys = new Set<string>();
  const cachedResolved = new Map<string, ResolvedExternalRefRecord>();
  const uncachedCandidates: PlannedExternalRefQuery[] = [];

  for (const target of prioritized) {
    const owner = target.owner.trim();
    const repoName = target.repoName.trim();
    if (!owner || !repoName || !Number.isFinite(target.number) || target.number <= 0) continue;

    const key = `${owner.toLowerCase()}/${repoName.toLowerCase()}#${target.number}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const cached = cache.get(key);
    if (cached && cached.expiresAt > now) {
      const canReuseOnForceRefresh =
        isTerminalExternalRef(cached.ref) ||
        now - cached.fetchedAtMs < forceRefreshFreshnessMs;
      if (!forceRefresh || canReuseOnForceRefresh) {
        if (cached.ref) {
          cachedResolved.set(key, cached.ref);
        }
        continue;
      }
    }

    uncachedCandidates.push({ key, owner, repoName, number: target.number });
  }

  const lowBudget =
    typeof options.remainingBudgetMs === 'number' &&
    options.remainingBudgetMs < minBudgetToQueryMs;
  const lowRateLimit =
    typeof options.rateLimitRemaining === 'number' &&
    options.rateLimitRemaining < minRateLimitRemaining;

  if (uncachedCandidates.length === 0) {
    return {
      totalUniqueTargets: seenKeys.size,
      cachedResolved,
      toQuery: [],
      deferredCount: 0,
      skippedForBudgetOrRateLimit: false,
    };
  }

  if (lowBudget || lowRateLimit) {
    return {
      totalUniqueTargets: seenKeys.size,
      cachedResolved,
      toQuery: [],
      deferredCount: uncachedCandidates.length,
      skippedForBudgetOrRateLimit: true,
    };
  }

  const toQuery = uncachedCandidates.slice(0, maxUncachedLookups);
  const deferredCount = Math.max(0, uncachedCandidates.length - toQuery.length);

  return {
    totalUniqueTargets: seenKeys.size,
    cachedResolved,
    toQuery,
    deferredCount,
    skippedForBudgetOrRateLimit: false,
  };
}

export function buildSyncEnrichmentStatus(params: {
  totalUniqueTargets: number;
  resolvedCount: number;
  deferredCount: number;
  failedOrTimedOutQueries: number;
  skippedForBudgetOrRateLimit: boolean;
  blockedByIncomplete?: boolean;
  mentionsIncomplete?: boolean;
}): SyncEnrichmentStatus {
  const unresolvedCount = Math.max(0, params.totalUniqueTargets - params.resolvedCount);
  const externalRefsIncomplete =
    params.skippedForBudgetOrRateLimit ||
    params.deferredCount > 0 ||
    params.failedOrTimedOutQueries > 0;

  return {
    externalRefsTotal: params.totalUniqueTargets,
    externalRefsResolved: params.resolvedCount,
    externalRefsUnresolved: unresolvedCount,
    externalRefsIncomplete,
    blockedByIncomplete: Boolean(params.blockedByIncomplete),
    mentionsIncomplete: Boolean(params.mentionsIncomplete),
  };
}

export function hasCurrentSnapshotSchema(
  snapshot: { schemaVersion?: number } | null | undefined,
): boolean {
  return Boolean(snapshot && snapshot.schemaVersion === SNAPSHOT_SCHEMA_VERSION);
}
