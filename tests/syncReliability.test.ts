import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SNAPSHOT_SCHEMA_VERSION,
  SyncDeadlineBudget,
  computeExternalRefTtlMs,
  isRetryableGitHubError,
  planExternalRefEnrichment,
  runWithConcurrencyLimit,
  type ExternalRefCacheRecord,
} from '../server/syncReliability.ts';
import {
  GitHubProjectError,
  fetchGitHubProjectStatus,
} from '../server/githubProject.ts';
import {
  LEGACY_SNAPSHOT_STORAGE_KEYS,
  SNAPSHOT_STORAGE_KEY,
  loadCachedSnapshot,
  parseAndValidateCachedSnapshot,
  saveCachedSnapshot,
  type StorageLike,
} from '../src/utils/snapshotCache.ts';
import type { ProjectStatusResponse } from '../src/types.ts';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  store: Map<string, string>;
} {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

function makeSampleSnapshot(overrides: Partial<ProjectStatusResponse> = {}): ProjectStatusResponse {
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    projectTitle: 'Riton Hackathon ID 2026',
    projectUrl: 'https://github.com/orgs/matricateam/projects/1',
    fetchedAt: '2026-04-01T18:00:00.000Z',
    lastSuccessfulSyncAt: '2026-04-01T18:00:00.000Z',
    authMode: 'token',
    repositories: [],
    items: [],
    summary: {
      totalPending: 0,
      activePending: 0,
      implementationPending: 0,
      changesRequested: 0,
      codeReviewPending: 0,
      readyToMerge: 0,
      unassignedPending: 0,
      backlogCount: 0,
      blockedCount: 0,
      completedCount: 0,
    },
    isStale: false,
    staleReason: null,
    ...overrides,
  };
}

test('snapshotCache rejects and cleans up legacy pre-Phase-1 v1 snapshots', () => {
  const legacyPrePhase1 = {
    // Missing schemaVersion, contains old buggy matrica-infra/pull/83 snapshot data
    projectTitle: 'Riton Hackathon ID 2026',
    projectUrl: null,
    fetchedAt: '2026-04-01T21:30:32.000Z',
    authMode: 'token',
    repositories: [],
    items: [
      {
        id: 'issue:infra-13',
        kind: 'issue',
        number: 13,
        repoName: 'matrica-infra',
        prerequisites: [
          {
            id: 'legacy-1',
            label: 'PR #83',
            refType: 'pull_request',
            refNumber: 83,
            refRepoName: 'matrica-infra',
            refUrl: 'https://github.com/matricateam/matrica-infra/pull/83',
            status: 'unknown',
            source: 'issue_body',
          },
        ],
      },
    ],
    summary: {
      totalPending: 1,
      activePending: 1,
      implementationPending: 1,
      changesRequested: 0,
      codeReviewPending: 0,
      readyToMerge: 0,
      unassignedPending: 0,
      backlogCount: 0,
      blockedCount: 0,
      completedCount: 0,
    },
  };

  const storage = createMemoryStorage({
    [LEGACY_SNAPSHOT_STORAGE_KEYS[0]]: JSON.stringify(legacyPrePhase1),
  });

  const loaded = loadCachedSnapshot(storage);
  assert.equal(loaded, null, 'Pre-Phase-1 v1 snapshot must never load as current data');
  assert.equal(
    storage.store.has(LEGACY_SNAPSHOT_STORAGE_KEYS[0]),
    false,
    'Legacy v1 snapshot key must be cleaned up',
  );
});

test('snapshotCache rejects incompatible schemaVersion under v2 key and preserves valid v2 snapshots', () => {
  const storage = createMemoryStorage({
    [SNAPSHOT_STORAGE_KEY]: JSON.stringify({
      ...makeSampleSnapshot(),
      schemaVersion: 1,
    }),
  });

  assert.equal(loadCachedSnapshot(storage), null);
  assert.equal(storage.store.has(SNAPSHOT_STORAGE_KEY), false);

  const valid = makeSampleSnapshot();
  assert.equal(saveCachedSnapshot(valid, storage), true);
  const loaded = loadCachedSnapshot(storage);
  assert.ok(loaded);
  assert.equal(loaded.schemaVersion, SNAPSHOT_SCHEMA_VERSION);
  assert.equal(loaded.lastSuccessfulSyncAt, valid.lastSuccessfulSyncAt);

  // Stale fallback payloads must never overwrite a clean cached v2 snapshot
  const stale = makeSampleSnapshot({
    fetchedAt: '2026-04-01T19:00:00.000Z',
    isStale: true,
    staleReason: 'timeout',
  });
  assert.equal(saveCachedSnapshot(stale, storage), false);
  const stillClean = parseAndValidateCachedSnapshot(storage.getItem(SNAPSHOT_STORAGE_KEY));
  assert.equal(stillClean?.fetchedAt, valid.fetchedAt);
});

test('planExternalRefEnrichment reuses terminal refs on forceRefresh, prioritizes active items, and skips under low budget or rate limit', () => {
  const now = 1_700_000_000_000;
  const cache = new Map<string, ExternalRefCacheRecord>([
    [
      'matricateam/matrica-control#83',
      {
        ref: {
          id: 'PR_83',
          kind: 'pull_request',
          number: 83,
          title: 'Merged control PR',
          url: 'https://github.com/matricateam/matrica-control/pull/83',
          state: 'MERGED',
          owner: 'matricateam',
          repoName: 'matrica-control',
          nameWithOwner: 'matricateam/matrica-control',
        },
        fetchedAtMs: now - 10 * 60_000,
        expiresAt: now + 50 * 60_000,
      },
    ],
    [
      'matricateam/matrica-gateway#54',
      {
        ref: {
          id: 'PR_54',
          kind: 'pull_request',
          number: 54,
          title: 'Recent open gateway PR',
          url: 'https://github.com/matricateam/matrica-gateway/pull/54',
          state: 'OPEN',
          owner: 'matricateam',
          repoName: 'matrica-gateway',
          nameWithOwner: 'matricateam/matrica-gateway',
        },
        fetchedAtMs: now - 20_000,
        expiresAt: now + 4 * 60_000,
      },
    ],
    [
      'matricateam/matrica-control#36',
      {
        ref: {
          id: 'ISSUE_36',
          kind: 'issue',
          number: 36,
          title: 'Older open issue',
          url: 'https://github.com/matricateam/matrica-control/issues/36',
          state: 'OPEN',
          owner: 'matricateam',
          repoName: 'matrica-control',
          nameWithOwner: 'matricateam/matrica-control',
        },
        fetchedAtMs: now - 120_000,
        expiresAt: now + 3 * 60_000,
      },
    ],
  ]);

  const targets = [
    { owner: 'matricateam', repoName: 'matrica-old', number: 1, priority: 'completed' as const },
    { owner: 'matricateam', repoName: 'matrica-control', number: 83, priority: 'active' as const },
    { owner: 'matricateam', repoName: 'matrica-gateway', number: 54, priority: 'active' as const },
    { owner: 'matricateam', repoName: 'matrica-control', number: 36, priority: 'active' as const },
    { owner: 'matricateam', repoName: 'matrica-control', number: 99, priority: 'active' as const },
  ];

  // On forceRefresh: MERGED (#83) and very recent OPEN (#54, 20s old) are reused;
  // older OPEN (#36) and uncached (#99, #1) are queued with active items ahead of completed items.
  const forcePlan = planExternalRefEnrichment(targets, cache, {
    now,
    forceRefresh: true,
    maxUncachedLookups: 2,
    forceRefreshFreshnessMs: 60_000,
    remainingBudgetMs: 15_000,
    rateLimitRemaining: 2000,
  });

  assert.equal(forcePlan.cachedResolved.has('matricateam/matrica-control#83'), true);
  assert.equal(forcePlan.cachedResolved.has('matricateam/matrica-gateway#54'), true);
  assert.deepEqual(
    forcePlan.toQuery.map((q) => q.key),
    ['matricateam/matrica-control#36', 'matricateam/matrica-control#99'],
  );
  assert.equal(forcePlan.deferredCount, 1);
  assert.equal(forcePlan.skippedForBudgetOrRateLimit, false);

  // Under low remaining budget, uncached queries are cleanly skipped while cache hits are preserved
  const lowBudgetPlan = planExternalRefEnrichment(targets, cache, {
    now,
    forceRefresh: true,
    remainingBudgetMs: 3_000,
    minBudgetToQueryMs: 4_500,
    rateLimitRemaining: 2000,
  });
  assert.equal(lowBudgetPlan.toQuery.length, 0);
  assert.equal(lowBudgetPlan.skippedForBudgetOrRateLimit, true);
  assert.equal(lowBudgetPlan.deferredCount, 3);
  assert.equal(lowBudgetPlan.cachedResolved.size, 2);

  // Under low rate-limit headroom, uncached queries are also skipped
  const lowRatePlan = planExternalRefEnrichment(targets, cache, {
    now,
    forceRefresh: false,
    remainingBudgetMs: 20_000,
    rateLimitRemaining: 80,
    minRateLimitRemaining: 150,
  });
  assert.equal(lowRatePlan.toQuery.length, 0);
  assert.equal(lowRatePlan.skippedForBudgetOrRateLimit, true);

  // Terminal external refs receive a longer TTL than open refs
  assert.ok(
    computeExternalRefTtlMs(cache.get('matricateam/matrica-control#83')!.ref) >
      computeExternalRefTtlMs(cache.get('matricateam/matrica-gateway#54')!.ref),
  );
});

test('SyncDeadlineBudget scopes optional enrichment without aborting parent signal, and runWithConcurrencyLimit bounds parallelism', async () => {
  const parent = new AbortController();
  const budget = new SyncDeadlineBudget(20_000);
  const scoped = budget.createScopedController(parent.signal, 40, 2_000);
  assert.equal(scoped.effectiveBudgetMs, 40);

  await new Promise((r) => setTimeout(r, 70));
  assert.equal(scoped.controller.signal.aborted, true);
  assert.equal(parent.signal.aborted, false, 'Scoped optional timeout must never abort core sync');
  scoped.cleanup();

  // Bounded concurrency check
  let active = 0;
  let maxObserved = 0;
  const items = [1, 2, 3, 4, 5, 6];
  const outputs = await runWithConcurrencyLimit(items, 2, async (n) => {
    active += 1;
    maxObserved = Math.max(maxObserved, active);
    await new Promise((r) => setTimeout(r, 15));
    active -= 1;
    return n * 10;
  });
  assert.equal(maxObserved, 2);
  assert.deepEqual(outputs, [10, 20, 30, 40, 50, 60]);

  // Retry predicate check
  assert.equal(isRetryableGitHubError({ httpStatus: 502 }), true);
  assert.equal(isRetryableGitHubError({ httpStatus: 504 }), true);
  assert.equal(isRetryableGitHubError({ isNetworkError: true }), true);
  assert.equal(isRetryableGitHubError({ httpStatus: 401, code: 'UNAUTHORIZED' }), false);
  assert.equal(isRetryableGitHubError({ httpStatus: 429, code: 'RATE_LIMITED' }), false);
  assert.equal(isRetryableGitHubError({ httpStatus: 502, parentSignalAborted: true }), false);
});

test('fetchGitHubProjectStatus decouples heavy timelines from ProjectDetails, skips closed issues, succeeds when optional enrichments fail, recovers on transient 502, and resolves Gateway#55/Control#84 cleanly', async () => {
  const originalFetch = globalThis.fetch;
  let projectDetailsAttempts = 0;
  const openIssueDetailsRequestedIds: string[] = [];
  let mode: 'normal_with_enrichment_failures' | 'all_504' = 'normal_with_enrichment_failures';

  const makeGraphqlResponse = (data: unknown, status = 200) =>
    new Response(JSON.stringify({ data }), {
      status,
      headers: {
        'content-type': 'application/json',
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '4800',
        'x-ratelimit-used': '200',
      },
    });

  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as {
      query?: string;
      variables?: { ids?: string[] };
    };
    const query = body.query || '';

    if (mode === 'all_504') {
      return new Response('Gateway Timeout', { status: 504 });
    }

    if (query.includes('DiscoverProjects')) {
      return makeGraphqlResponse({
        ownerUser: {
          projectsV2: {
            nodes: [
              {
                id: 'PVT_fixture_1',
                title: 'Riton Hackathon ID 2026',
                url: 'https://github.com/orgs/matricateam/projects/1',
              },
            ],
          },
        },
        viewer: { projectsV2: { nodes: [] }, organizations: { nodes: [] } },
      });
    }

    if (query.includes('ProjectRepos')) {
      return makeGraphqlResponse({
        node: {
          id: 'PVT_fixture_1',
          repositories: {
            nodes: [
              {
                id: 'R_infra',
                name: 'matrica-infra',
                nameWithOwner: 'matricateam/matrica-infra',
                url: 'https://github.com/matricateam/matrica-infra',
                pullRequests: { nodes: [] },
              },
              {
                id: 'R_control',
                name: 'matrica-control',
                nameWithOwner: 'matricateam/matrica-control',
                url: 'https://github.com/matricateam/matrica-control',
                pullRequests: { nodes: [] },
              },
              {
                id: 'R_gateway',
                name: 'matrica-gateway',
                nameWithOwner: 'matricateam/matrica-gateway',
                url: 'https://github.com/matricateam/matrica-gateway',
                pullRequests: { nodes: [] },
              },
            ],
          },
        },
      });
    }

    if (query.includes('ProjectDetails')) {
      assert.equal(
        query.includes('timelineItems'),
        false,
        'ProjectDetails must stay lightweight and never query timelineItems inline',
      );
      assert.equal(
        query.includes('comments('),
        false,
        'ProjectDetails must stay lightweight and never query comments inline',
      );
      projectDetailsAttempts += 1;
      // Inject a transient 502 on the very first attempt to verify bounded core retry
      if (projectDetailsAttempts === 1) {
        return new Response('Bad Gateway', { status: 502 });
      }
      return makeGraphqlResponse({
        node: {
          id: 'PVT_fixture_1',
          title: 'Riton Hackathon ID 2026',
          url: 'https://github.com/orgs/matricateam/projects/1',
          items: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                id: 'PVTI_infra_13',
                createdAt: '2026-03-20T10:00:00Z',
                updatedAt: '2026-04-01T12:00:00Z',
                fieldValues: {
                  nodes: [
                    {
                      __typename: 'ProjectV2ItemFieldSingleSelectValue',
                      name: 'In Progress',
                      field: { name: 'Status' },
                    },
                  ],
                },
                content: {
                  __typename: 'Issue',
                  id: 'I_infra_13',
                  number: 13,
                  title: 'Deploy control and gateway pipeline',
                  body: [
                    '## Prerequisites',
                    '- [PR #83](https://github.com/matricateam/matrica-control/pull/83)',
                    '- https://github.com/matricateam/matrica-gateway/pull/54',
                    '- [#36](https://github.com/matricateam/matrica-control/issues/36)',
                  ].join('\n'),
                  url: 'https://github.com/matricateam/matrica-infra/issues/13',
                  state: 'OPEN',
                  createdAt: '2026-03-20T10:00:00Z',
                  updatedAt: '2026-04-01T12:00:00Z',
                  author: { __typename: 'User', login: 'alice', name: 'Alice' },
                  repository: {
                    id: 'R_infra',
                    name: 'matrica-infra',
                    nameWithOwner: 'matricateam/matrica-infra',
                    url: 'https://github.com/matricateam/matrica-infra',
                  },
                  assignees: { nodes: [] },
                  labels: { nodes: [] },
                },
              },
              {
                id: 'PVTI_gateway_55',
                createdAt: '2026-03-21T10:00:00Z',
                updatedAt: '2026-04-01T12:00:00Z',
                fieldValues: {
                  nodes: [
                    {
                      __typename: 'ProjectV2ItemFieldSingleSelectValue',
                      name: 'In Progress',
                      field: { name: 'Status' },
                    },
                  ],
                },
                content: {
                  __typename: 'Issue',
                  id: 'I_gateway_55',
                  number: 55,
                  title: 'Gateway routing depends on control contract',
                  body: 'Blocked by https://github.com/matricateam/matrica-control/issues/84',
                  url: 'https://github.com/matricateam/matrica-gateway/issues/55',
                  state: 'OPEN',
                  createdAt: '2026-03-21T10:00:00Z',
                  updatedAt: '2026-04-01T12:00:00Z',
                  author: { __typename: 'User', login: 'bob', name: 'Bob' },
                  repository: {
                    id: 'R_gateway',
                    name: 'matrica-gateway',
                    nameWithOwner: 'matricateam/matrica-gateway',
                    url: 'https://github.com/matricateam/matrica-gateway',
                  },
                  assignees: { nodes: [] },
                  labels: { nodes: [] },
                },
              },
              {
                id: 'PVTI_control_84',
                createdAt: '2026-03-21T10:00:00Z',
                updatedAt: '2026-04-01T12:00:00Z',
                fieldValues: {
                  nodes: [
                    {
                      __typename: 'ProjectV2ItemFieldSingleSelectValue',
                      name: 'In Progress',
                      field: { name: 'Status' },
                    },
                  ],
                },
                content: {
                  __typename: 'Issue',
                  id: 'I_control_84',
                  number: 84,
                  title: 'Control plane contract',
                  body: [
                    'Blocks https://github.com/matricateam/matrica-gateway/issues/55',
                    'Related: https://github.com/matricateam/matrica-gateway/issues/55',
                  ].join('\n'),
                  url: 'https://github.com/matricateam/matrica-control/issues/84',
                  state: 'OPEN',
                  createdAt: '2026-03-21T10:00:00Z',
                  updatedAt: '2026-04-01T12:00:00Z',
                  author: { __typename: 'User', login: 'carol', name: 'Carol' },
                  repository: {
                    id: 'R_control',
                    name: 'matrica-control',
                    nameWithOwner: 'matricateam/matrica-control',
                    url: 'https://github.com/matricateam/matrica-control',
                  },
                  assignees: { nodes: [] },
                  labels: { nodes: [] },
                },
              },
              {
                id: 'PVTI_closed_99',
                createdAt: '2026-03-10T10:00:00Z',
                updatedAt: '2026-03-15T12:00:00Z',
                fieldValues: {
                  nodes: [
                    {
                      __typename: 'ProjectV2ItemFieldSingleSelectValue',
                      name: 'Done',
                      field: { name: 'Status' },
                    },
                  ],
                },
                content: {
                  __typename: 'Issue',
                  id: 'I_closed_99',
                  number: 99,
                  title: 'Already completed historical issue',
                  body: 'Finished work',
                  url: 'https://github.com/matricateam/matrica-infra/issues/99',
                  state: 'CLOSED',
                  createdAt: '2026-03-10T10:00:00Z',
                  updatedAt: '2026-03-15T12:00:00Z',
                  author: { __typename: 'User', login: 'alice', name: 'Alice' },
                  repository: {
                    id: 'R_infra',
                    name: 'matrica-infra',
                    nameWithOwner: 'matricateam/matrica-infra',
                    url: 'https://github.com/matricateam/matrica-infra',
                  },
                  assignees: { nodes: [] },
                  labels: { nodes: [] },
                },
              },
            ],
          },
        },
      });
    }

    // Optional enrichments fail with 504 -> must NEVER prevent core sync from succeeding
    if (query.includes('FetchOpenIssueDetails')) {
      openIssueDetailsRequestedIds.push(...(body.variables?.ids || []));
      return new Response('Gateway Timeout', { status: 504 });
    }
    if (query.includes('FetchIssueBlockedBy')) {
      return new Response('Gateway Timeout', { status: 504 });
    }
    if (query.includes('ResolveExternalPrereqRefs')) {
      return new Response('Gateway Timeout', { status: 504 });
    }

    return makeGraphqlResponse({});
  }) as typeof fetch;

  try {
    const token = `fixture-sync-token-${Date.now()}`;
    const fresh = await fetchGitHubProjectStatus(token, 'token', true, 'matricateam');

    // 1. Core sync succeeded after recovering from transient 502 despite optional enrichment 504s
    assert.equal(projectDetailsAttempts, 2);
    assert.equal(fresh.schemaVersion, SNAPSHOT_SCHEMA_VERSION);
    assert.equal(fresh.isStale, false);
    assert.ok(fresh.lastSuccessfulSyncAt);
    assert.equal(fresh.enrichmentStatus?.openIssuesIncomplete, true);
    assert.equal(fresh.enrichmentStatus?.externalRefsIncomplete, true);
    assert.equal(fresh.enrichmentStatus?.blockedByIncomplete, true);

    // Closed/done issue must never be queried for heavy comments/timelineItems
    assert.equal(openIssueDetailsRequestedIds.includes('I_closed_99'), false);
    assert.equal(openIssueDetailsRequestedIds.includes('I_infra_13'), true);

    // 2. matrica-infra#13 preserves exact cross-repo URLs and keeps un-enriched external refs as 'unknown'
    const infra13 = fresh.items.find((it) => it.repoName === 'matrica-infra' && it.number === 13);
    assert.ok(infra13);
    assert.equal(infra13.prerequisites.length, 3);
    assert.deepEqual(infra13.prerequisiteCounts, {
      total: 3,
      completed: 0,
      unresolved: 0,
      unknown: 3,
    });

    const urls = infra13.prerequisites.map((p) => p.refUrl).sort();
    assert.deepEqual(urls, [
      'https://github.com/matricateam/matrica-control/issues/36',
      'https://github.com/matricateam/matrica-control/pull/83',
      'https://github.com/matricateam/matrica-gateway/pull/54',
    ]);
    for (const prereq of infra13.prerequisites) {
      assert.notEqual(
        prereq.refRepoName,
        'matrica-infra',
        `Cross-repo prerequisite ${prereq.refUrl} must never be linked to matrica-infra`,
      );
      assert.equal(prereq.status, 'unknown');
    }

    // 3. Gateway#55 depends on Control#84, and Control#84 is NOT simultaneously a dependent of Gateway#55
    const gateway55 = fresh.items.find((it) => it.repoName === 'matrica-gateway' && it.number === 55);
    const control84 = fresh.items.find((it) => it.repoName === 'matrica-control' && it.number === 84);
    assert.ok(gateway55 && control84);

    assert.equal(
      gateway55.prerequisites.some((p) => p.refRepoName === 'matrica-control' && p.refNumber === 84),
      true,
    );
    assert.equal(
      (gateway55.blockingItems ?? []).some((d) => d.repoName === 'matrica-control' && d.number === 84),
      false,
      'Gateway#55 must not list Control#84 as a dependent when Control#84 only blocks/relates to Gateway#55',
    );
    assert.equal(
      (control84.blockingItems ?? []).some((d) => d.repoName === 'matrica-gateway' && d.number === 55),
      true,
    );
    assert.equal(
      control84.prerequisites.some((p) => p.refRepoName === 'matrica-gateway' && p.refNumber === 55),
      false,
    );

    // 4. Subsequent transient failure preserves last usable v2 snapshot for background sync,
    // while explicit forceRefresh surfaces the error cleanly
    mode = 'all_504';
    const cacheMap = (globalThis as { __githubProjectCache?: Map<string, { expiresAt: number; fullFetchedAtMs: number }> }).__githubProjectCache;
    if (cacheMap) {
      for (const entry of cacheMap.values()) {
        entry.expiresAt = 0;
        entry.fullFetchedAtMs = 0;
      }
    }

    const staleFallback = await fetchGitHubProjectStatus(token, 'token', false, 'matricateam');
    assert.equal(staleFallback.isStale, true);
    assert.equal(staleFallback.schemaVersion, SNAPSHOT_SCHEMA_VERSION);
    assert.equal(staleFallback.lastSuccessfulSyncAt, fresh.lastSuccessfulSyncAt);
    assert.ok(staleFallback.staleReason);
    assert.equal(staleFallback.items.length, fresh.items.length);

    await assert.rejects(
      () => fetchGitHubProjectStatus(token, 'token', true, 'matricateam'),
      (err: unknown) => err instanceof GitHubProjectError && err.status >= 500,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchGitHubProjectStatus merges open-issue comments and connected PR timeline details from FetchOpenIssueDetails', async () => {
  const originalFetch = globalThis.fetch;
  const requestedOpenIssueIds: string[] = [];
  const requestedPrIds: string[] = [];

  const makeGraphqlResponse = (data: unknown) =>
    new Response(JSON.stringify({ data }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '4900',
        'x-ratelimit-used': '100',
      },
    });

  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as {
      query?: string;
      variables?: { ids?: string[] };
    };
    const query = body.query || '';

    if (query.includes('DiscoverProjects')) {
      return makeGraphqlResponse({
        ownerUser: {
          projectsV2: {
            nodes: [
              {
                id: 'PVT_fixture_2',
                title: 'Riton Hackathon ID 2026',
                url: 'https://github.com/orgs/matricateam/projects/1',
              },
            ],
          },
        },
        viewer: { projectsV2: { nodes: [] }, organizations: { nodes: [] } },
      });
    }

    if (query.includes('ProjectRepos')) {
      return makeGraphqlResponse({
        node: {
          id: 'PVT_fixture_2',
          repositories: {
            nodes: [
              {
                id: 'R_infra',
                name: 'matrica-infra',
                nameWithOwner: 'matricateam/matrica-infra',
                url: 'https://github.com/matricateam/matrica-infra',
                pullRequests: { nodes: [] },
              },
            ],
          },
        },
      });
    }

    if (query.includes('ProjectDetails')) {
      return makeGraphqlResponse({
        node: {
          id: 'PVT_fixture_2',
          title: 'Riton Hackathon ID 2026',
          url: 'https://github.com/orgs/matricateam/projects/1',
          items: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                id: 'PVTI_open_20',
                createdAt: '2026-03-22T10:00:00Z',
                updatedAt: '2026-04-02T12:00:00Z',
                fieldValues: {
                  nodes: [
                    {
                      __typename: 'ProjectV2ItemFieldSingleSelectValue',
                      name: 'In Progress',
                      field: { name: 'Status' },
                    },
                  ],
                },
                content: {
                  __typename: 'Issue',
                  id: 'I_open_20',
                  number: 20,
                  title: 'Implement telemetry collector',
                  body: 'Core implementation task',
                  url: 'https://github.com/matricateam/matrica-infra/issues/20',
                  state: 'OPEN',
                  createdAt: '2026-03-22T10:00:00Z',
                  updatedAt: '2026-04-02T12:00:00Z',
                  author: { __typename: 'User', login: 'alice', name: 'Alice' },
                  repository: {
                    id: 'R_infra',
                    name: 'matrica-infra',
                    nameWithOwner: 'matricateam/matrica-infra',
                    url: 'https://github.com/matricateam/matrica-infra',
                  },
                  assignees: { nodes: [] },
                  labels: { nodes: [] },
                },
              },
              {
                id: 'PVTI_done_21',
                createdAt: '2026-03-10T10:00:00Z',
                updatedAt: '2026-03-12T12:00:00Z',
                fieldValues: {
                  nodes: [
                    {
                      __typename: 'ProjectV2ItemFieldSingleSelectValue',
                      name: 'Done',
                      field: { name: 'Status' },
                    },
                  ],
                },
                content: {
                  __typename: 'Issue',
                  id: 'I_done_21',
                  number: 21,
                  title: 'Done issue skipped by detail batch',
                  body: '',
                  url: 'https://github.com/matricateam/matrica-infra/issues/21',
                  state: 'CLOSED',
                  createdAt: '2026-03-10T10:00:00Z',
                  updatedAt: '2026-03-12T12:00:00Z',
                  author: { __typename: 'User', login: 'alice', name: 'Alice' },
                  repository: {
                    id: 'R_infra',
                    name: 'matrica-infra',
                    nameWithOwner: 'matricateam/matrica-infra',
                    url: 'https://github.com/matricateam/matrica-infra',
                  },
                  assignees: { nodes: [] },
                  labels: { nodes: [] },
                },
              },
            ],
          },
        },
      });
    }

    if (query.includes('FetchOpenIssueDetails')) {
      requestedOpenIssueIds.push(...(body.variables?.ids || []));
      return makeGraphqlResponse({
        nodes: [
          {
            __typename: 'Issue',
            id: 'I_open_20',
            comments: {
              nodes: [
                {
                  body: 'Heads up @bob please review once ready',
                  createdAt: '2026-04-02T11:00:00Z',
                  author: { __typename: 'User', login: 'alice', name: 'Alice' },
                },
              ],
            },
            timelineItems: {
              nodes: [
                {
                  __typename: 'ConnectedEvent',
                  subject: {
                    __typename: 'PullRequest',
                    id: 'PR_connected_77',
                    number: 77,
                    title: 'feat: add telemetry collector',
                    url: 'https://github.com/matricateam/matrica-infra/pull/77',
                    state: 'OPEN',
                    isDraft: false,
                    createdAt: '2026-04-02T10:30:00Z',
                    updatedAt: '2026-04-02T11:30:00Z',
                    author: { __typename: 'User', login: 'alice', name: 'Alice' },
                    repository: {
                      id: 'R_infra',
                      name: 'matrica-infra',
                      nameWithOwner: 'matricateam/matrica-infra',
                      url: 'https://github.com/matricateam/matrica-infra',
                    },
                  },
                },
              ],
            },
          },
        ],
      });
    }

    if (query.includes('FetchPullRequestsByIds')) {
      requestedPrIds.push(...(body.variables?.ids || []));
      return makeGraphqlResponse({
        nodes: [
          {
            __typename: 'PullRequest',
            id: 'PR_connected_77',
            number: 77,
            title: 'feat: add telemetry collector',
            body: 'Closes #20',
            url: 'https://github.com/matricateam/matrica-infra/pull/77',
            state: 'OPEN',
            isDraft: false,
            reviewDecision: 'REVIEW_REQUIRED',
            mergeable: 'MERGEABLE',
            mergeStateStatus: 'CLEAN',
            createdAt: '2026-04-02T10:30:00Z',
            updatedAt: '2026-04-02T11:30:00Z',
            author: { __typename: 'User', login: 'alice', name: 'Alice' },
            repository: {
              id: 'R_infra',
              name: 'matrica-infra',
              nameWithOwner: 'matricateam/matrica-infra',
              url: 'https://github.com/matricateam/matrica-infra',
            },
            assignees: { nodes: [] },
            labels: { nodes: [] },
            reviewRequests: { nodes: [] },
            latestReviews: { nodes: [] },
            closingIssuesReferences: { nodes: [] },
            commits: { nodes: [] },
          },
        ],
      });
    }

    if (query.includes('FetchIssueBlockedBy')) {
      return makeGraphqlResponse({ nodes: [] });
    }

    return makeGraphqlResponse({});
  }) as typeof fetch;

  try {
    const token = `fixture-sync-open-details-${Date.now()}`;
    const result = await fetchGitHubProjectStatus(token, 'token', true, 'matricateam');

    assert.deepEqual(requestedOpenIssueIds, ['I_open_20']);
    assert.deepEqual(requestedPrIds, ['PR_connected_77']);
    assert.equal(result.enrichmentStatus?.openIssuesIncomplete, false);

    const openIssue = result.items.find((it) => it.number === 20);
    assert.ok(openIssue);
    assert.equal(openIssue.linkedPrs.length, 1);
    assert.equal(openIssue.linkedPrs[0]?.number, 77);
    assert.equal(openIssue.pendingKind, 'unassigned_review');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

