import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskPrerequisite, TrackedItem } from '../src/types.ts';
import {
  extractPrerequisitesFromText,
  type ExtractedRawPrerequisite,
} from '../server/dependencyParser.ts';
import {
  computePrerequisiteCounts,
  detectDependencyCycles,
  resolveCrossItemDependencies,
  resolvePrerequisitesForItem,
  type DependencyResolutionContext,
  type RepoMeta,
  type ResolvablePrRecord,
  type ResolvedExternalRefRecord,
} from '../server/dependencyResolver.ts';
import {
  computePrerequisiteCounts as computeFrontendCounts,
  formatPrerequisiteBreakdown,
  formatPrerequisiteSummaryText,
  getItemPrerequisiteCounts,
} from '../src/utils/dependencyCounts.ts';

function makeItem(overrides: Partial<TrackedItem> & Pick<TrackedItem, 'id' | 'repoId' | 'repoName' | 'title'>): TrackedItem {
  return {
    kind: 'issue',
    number: 1,
    url: null,
    repoOwner: 'matricateam',
    projectStatus: 'In Progress',
    priority: null,
    labels: [],
    assignees: [],
    author: null,
    linkedPrs: [],
    prerequisites: [],
    externalWaitingOn: [],
    blockingItems: [],
    pendingKind: 'implementation',
    pendingCategory: 'implementation',
    waitingOn: [],
    actions: [],
    requestedBy: [],
    requestersWaiting: [],
    waitingSummary: '',
    requesterContext: '',
    waitingSince: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function buildContext(params: {
  repos: RepoMeta[];
  items: TrackedItem[];
  prs?: ResolvablePrRecord[];
  externalRefs?: ResolvedExternalRefRecord[];
}): DependencyResolutionContext {
  const repoMetaById = new Map<string, RepoMeta>();
  const repoMetaByName = new Map<string, RepoMeta>();
  const repoMetaByFullName = new Map<string, RepoMeta>();
  const ambiguousRepoNames = new Set<string>();

  for (const r of params.repos) {
    const lower = r.name.toLowerCase();
    const prev = repoMetaByName.get(lower);
    if (
      prev &&
      prev.id !== r.id &&
      prev.owner &&
      r.owner &&
      prev.owner.toLowerCase() !== r.owner.toLowerCase()
    ) {
      ambiguousRepoNames.add(lower);
    }
    repoMetaById.set(r.id, r);
    repoMetaByName.set(lower, r);
    if (r.nameWithOwner) {
      repoMetaByFullName.set(r.nameWithOwner.toLowerCase(), r);
    }
  }

  const trackedItemById = new Map<string, TrackedItem>();
  const trackedItemByRepoAndNum = new Map<string, TrackedItem>();
  const owningTrackedItemByPrId = new Map<string, TrackedItem>();

  for (const item of params.items) {
    trackedItemById.set(item.id, item);
    for (const pr of item.linkedPrs) {
      if (pr.state === 'OPEN' && item.pendingKind !== 'completed') {
        owningTrackedItemByPrId.set(pr.id, item);
      }
    }
    if (item.number != null) {
      trackedItemByRepoAndNum.set(`${item.repoId}#${item.number}`, item);
      trackedItemByRepoAndNum.set(`name:${item.repoName.toLowerCase()}#${item.number}`, item);
      if (item.repoOwner) {
        trackedItemByRepoAndNum.set(
          `full:${item.repoOwner.toLowerCase()}/${item.repoName.toLowerCase()}#${item.number}`,
          item,
        );
      }
    }
  }

  const prIdByRepoKeyAndNum = new Map<string, string>();
  const fullPrById = new Map<string, ResolvablePrRecord>();
  for (const pr of params.prs || []) {
    fullPrById.set(pr.id, pr);
    if (pr.repository?.id) {
      prIdByRepoKeyAndNum.set(`${pr.repository.id}#${pr.number}`, pr.id);
    }
    if (pr.repository?.name) {
      prIdByRepoKeyAndNum.set(`name:${pr.repository.name.toLowerCase()}#${pr.number}`, pr.id);
    }
    if (pr.repository?.nameWithOwner) {
      prIdByRepoKeyAndNum.set(
        `full:${pr.repository.nameWithOwner.toLowerCase()}#${pr.number}`,
        pr.id,
      );
    }
  }

  const resolvedExternalRefs = new Map<string, ResolvedExternalRefRecord>();
  for (const ext of params.externalRefs || []) {
    const owner = ext.owner || ext.nameWithOwner.split('/')[0];
    resolvedExternalRefs.set(
      `${owner.toLowerCase()}/${ext.repoName.toLowerCase()}#${ext.number}`,
      ext,
    );
  }

  return {
    repoMetaById,
    repoMetaByName,
    repoMetaByFullName,
    ambiguousRepoNames,
    trackedItems: params.items,
    trackedItemById,
    trackedItemByRepoAndNum,
    owningTrackedItemByPrId,
    prIdByRepoKeyAndNum,
    fullPrById,
    resolvedExternalRefs,
  };
}

describe('dependencyResolver — cross-repo canonical resolution & deduplication (Bug 1)', () => {
  const repos: RepoMeta[] = [
    { id: 'r-infra', name: 'matrica-infra', nameWithOwner: 'matricateam/matrica-infra', owner: 'matricateam' },
    { id: 'r-control', name: 'matrica-control', nameWithOwner: 'matricateam/matrica-control', owner: 'matricateam' },
    { id: 'r-gateway', name: 'matrica-gateway', nameWithOwner: 'matricateam/matrica-gateway', owner: 'matricateam' },
  ];

  it('links matrica-infra#13 cross-repo PR prerequisites to matrica-control and matrica-gateway, never matrica-infra', () => {
    const infra13 = makeItem({
      id: 'item-infra-13',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 13,
      title: 'Deploy production cluster',
      url: 'https://github.com/matricateam/matrica-infra/issues/13',
    });

    const ctx = buildContext({
      repos,
      items: [infra13],
      prs: [
        {
          id: 'pr-ctrl-83',
          number: 83,
          title: 'Control plane health checks',
          url: 'https://github.com/matricateam/matrica-control/pull/83',
          state: 'OPEN',
          repository: {
            id: 'r-control',
            name: 'matrica-control',
            nameWithOwner: 'matricateam/matrica-control',
          },
        },
        {
          id: 'pr-gw-54',
          number: 54,
          title: 'Gateway TLS termination',
          url: 'https://github.com/matricateam/matrica-gateway/pull/54',
          state: 'MERGED',
          repository: {
            id: 'r-gateway',
            name: 'matrica-gateway',
            nameWithOwner: 'matricateam/matrica-gateway',
          },
        },
      ],
    });

    const raws = extractPrerequisitesFromText({
      text: `
## Prerequisites
- [PR #83](https://github.com/matricateam/matrica-control/pull/83)
- [matrica-infra#54](https://github.com/matricateam/matrica-gateway/pull/54)
- https://github.com/matricateam/matrica-control/pull/83
`,
      source: 'issue_body',
      fromCodeReview: false,
    });

    const resolved = resolvePrerequisitesForItem(infra13, raws, ctx);
    assert.equal(resolved.length, 2);

    const ctrl = resolved.find((p) => p.refNumber === 83);
    const gw = resolved.find((p) => p.refNumber === 54);
    assert.ok(ctrl);
    assert.ok(gw);

    assert.equal(ctrl.refOwner, 'matricateam');
    assert.equal(ctrl.refRepoName, 'matrica-control');
    assert.equal(ctrl.refType, 'pull_request');
    assert.equal(ctrl.refUrl, 'https://github.com/matricateam/matrica-control/pull/83');
    assert.equal(ctrl.canonicalKey, 'matricateam/matrica-control:pull_request:83');
    assert.equal(ctrl.status, 'open');

    assert.equal(gw.refOwner, 'matricateam');
    assert.equal(gw.refRepoName, 'matrica-gateway');
    assert.equal(gw.refType, 'pull_request');
    assert.equal(gw.refUrl, 'https://github.com/matricateam/matrica-gateway/pull/54');
    assert.equal(gw.canonicalKey, 'matricateam/matrica-gateway:pull_request:54');
    assert.equal(gw.status, 'done');
  });

  it('prevents cross-owner repo collisions and preserves PR contextRepoId for unqualified refs', () => {
    const infra13 = makeItem({
      id: 'item-infra-13',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 13,
      title: 'Infra task',
    });
    const ctrl13 = makeItem({
      id: 'item-ctrl-13',
      repoId: 'r-control',
      repoName: 'matrica-control',
      number: 13,
      title: 'Control task #13 (same number, different repo)',
      url: 'https://github.com/matricateam/matrica-control/issues/13',
    });

    const ctx = buildContext({
      repos,
      items: [infra13, ctrl13],
    });

    const raws: ExtractedRawPrerequisite[] = [
      // Unqualified #13 written inside a matrica-control PR linked to infra#13 -> must resolve to matrica-control#13, NOT self-filter as infra#13!
      ...extractPrerequisitesFromText({
        text: 'Depends on #13',
        source: 'pr_body',
        fromCodeReview: false,
        contextRepoId: 'r-control',
        contextRepoOwner: 'matricateam',
        contextRepoName: 'matrica-control',
      }),
      // Same repo name under a DIFFERENT GitHub owner -> must NOT collide with matricateam/matrica-control#13
      ...extractPrerequisitesFromText({
        text: 'Depends on https://github.com/external-org/matrica-control/issues/13',
        source: 'issue_body',
        fromCodeReview: false,
      }),
    ];

    const resolved = resolvePrerequisitesForItem(infra13, raws, ctx);
    assert.equal(resolved.length, 2);

    const internal = resolved.find((p) => p.refOwner === 'matricateam');
    const external = resolved.find((p) => p.refOwner === 'external-org');
    assert.ok(internal);
    assert.ok(external);
    assert.equal(internal.linkedItemId, 'item-ctrl-13');
    assert.equal(internal.status, 'open');
    assert.equal(external.linkedItemId, null);
    assert.equal(external.status, 'unknown');
    assert.equal(external.refUrl, 'https://github.com/external-org/matrica-control/issues/13');
  });

  it('never downgrades known open/done status to unknown when deduplicating duplicate refs', () => {
    const infra13 = makeItem({
      id: 'item-infra-13',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 13,
      title: 'Infra task',
    });
    const ctx = buildContext({ repos, items: [infra13] });

    const raws: ExtractedRawPrerequisite[] = [
      // Checkbox marked done in issue body
      ...extractPrerequisitesFromText({
        text: '## Prerequisites\n- [x] https://github.com/external-org/shared-lib/issues/9',
        source: 'issue_body',
        fromCodeReview: false,
      }),
      // Same ref mentioned again in project_field (higher source priority, statusHint: 'unknown')
      ...extractPrerequisitesFromText({
        text: 'https://github.com/external-org/shared-lib/issues/9',
        source: 'project_field',
        fromCodeReview: false,
        treatWholeTextAsPrerequisiteList: true,
      }),
    ];

    const resolved = resolvePrerequisitesForItem(infra13, raws, ctx);
    assert.equal(resolved.length, 1);
    assert.equal(resolved[0].status, 'done');
  });
});

describe('dependencyResolver — consistent dependency counts (Bug 2)', () => {
  it('enforces total === completed + unresolved + unknown and never assumes unknown is completed', () => {
    const prerequisites: TaskPrerequisite[] = [
      ...Array.from({ length: 8 }, (_, idx) => ({
        id: `open-${idx}`,
        label: `Open dep ${idx}`,
        refType: 'issue' as const,
        refNumber: idx + 1,
        refRepoName: 'matrica-control',
        refUrl: null,
        linkedItemId: null,
        status: 'open' as const,
        source: 'issue_body' as const,
        fromCodeReview: false,
        notedBy: null,
        notedAt: null,
        sourcePrNumber: null,
      })),
      ...Array.from({ length: 4 }, (_, idx) => ({
        id: `unknown-${idx}`,
        label: `Unknown dep ${idx}`,
        refType: 'issue' as const,
        refNumber: idx + 100,
        refRepoName: 'external-repo',
        refUrl: null,
        linkedItemId: null,
        status: 'unknown' as const,
        source: 'issue_body' as const,
        fromCodeReview: false,
        notedBy: null,
        notedAt: null,
        sourcePrNumber: null,
      })),
    ];

    const serverCounts = computePrerequisiteCounts(prerequisites);
    const frontendCounts = computeFrontendCounts(prerequisites);

    assert.deepEqual(serverCounts, {
      total: 12,
      completed: 0,
      unresolved: 8,
      unknown: 4,
    });
    assert.deepEqual(frontendCounts, serverCounts);
    assert.equal(
      serverCounts.total,
      serverCounts.completed + serverCounts.unresolved + serverCounts.unknown,
    );

    const summary = formatPrerequisiteSummaryText(frontendCounts);
    assert.equal(summary, '12 پیش‌نیاز (8 باز، 4 نامشخص)');
    assert.equal(formatPrerequisiteBreakdown(frontendCounts), '8 باز، 4 نامشخص');
    assert.ok(!summary.includes('انجام‌شده'), 'unknown prerequisites must never be reported as completed');
  });

  it('recomputes stale prerequisiteCounts on frontend when prerequisites array diverges', () => {
    const item = makeItem({
      id: 'item-1',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      title: 'Test',
      prerequisites: [
        {
          id: 'p1',
          label: 'Done',
          refType: 'issue',
          refNumber: 1,
          refRepoName: 'matrica-infra',
          refUrl: null,
          linkedItemId: null,
          status: 'done',
          source: 'issue_body',
          fromCodeReview: false,
          notedBy: null,
          notedAt: null,
          sourcePrNumber: null,
        },
        {
          id: 'p2',
          label: 'Open',
          refType: 'issue',
          refNumber: 2,
          refRepoName: 'matrica-infra',
          refUrl: null,
          linkedItemId: null,
          status: 'open',
          source: 'issue_body',
          fromCodeReview: false,
          notedBy: null,
          notedAt: null,
          sourcePrNumber: null,
        },
        {
          id: 'p3',
          label: 'Unknown',
          refType: 'text',
          refNumber: null,
          refRepoName: null,
          refUrl: null,
          linkedItemId: null,
          status: 'unknown',
          source: 'issue_body',
          fromCodeReview: false,
          notedBy: null,
          notedAt: null,
          sourcePrNumber: null,
        },
      ],
      prerequisiteCounts: { total: 99, completed: 99, unresolved: 0, unknown: 0 },
    });

    const counts = getItemPrerequisiteCounts(item);
    assert.deepEqual(counts, { total: 3, completed: 1, unresolved: 1, unknown: 1 });
  });
});

describe('dependencyResolver — reciprocal dependencies & genuine cycle detection (Bug 3)', () => {
  it('eliminates false reciprocal caused by inferred linked_pr_issue (matrica-gateway#55 vs matrica-control#84)', () => {
    const gw55 = makeItem({
      id: 'gw-55',
      repoId: 'r-gateway',
      repoName: 'matrica-gateway',
      number: 55,
      title: 'Gateway feature #55',
      prerequisites: [
        {
          id: 'gw-55:ref:matricateam/matrica-control:issue:84',
          label: 'Control API #84',
          refType: 'issue',
          refNumber: 84,
          refOwner: 'matricateam',
          refRepoName: 'matrica-control',
          refUrl: 'https://github.com/matricateam/matrica-control/issues/84',
          canonicalKey: 'matricateam/matrica-control:issue:84',
          linkedItemId: 'ctrl-84',
          status: 'open',
          source: 'issue_body',
          fromCodeReview: false,
          notedBy: null,
          notedAt: null,
          sourcePrNumber: null,
        },
      ],
    });

    const ctrl84 = makeItem({
      id: 'ctrl-84',
      repoId: 'r-control',
      repoName: 'matrica-control',
      number: 84,
      title: 'Control API #84',
      prerequisites: [
        {
          id: 'ctrl-84:ref:matricateam/matrica-gateway:issue:55',
          label: 'Gateway feature #55',
          refType: 'issue',
          refNumber: 55,
          refOwner: 'matricateam',
          refRepoName: 'matrica-gateway',
          refUrl: 'https://github.com/matricateam/matrica-gateway/issues/55',
          canonicalKey: 'matricateam/matrica-gateway:issue:55',
          linkedItemId: 'gw-55',
          status: 'open',
          source: 'linked_pr_issue',
          fromCodeReview: false,
          notedBy: null,
          notedAt: null,
          sourcePrNumber: 56,
        },
      ],
    });

    const cycleInfo = resolveCrossItemDependencies([gw55, ctrl84]);

    assert.equal(cycleInfo.sccs.length, 0);
    assert.equal(gw55.prerequisites.length, 1);
    assert.equal(gw55.prerequisites[0].linkedItemId, 'ctrl-84');
    assert.equal(gw55.blockingItems?.length, 0);
    assert.deepEqual(gw55.prerequisiteCounts, { total: 1, completed: 0, unresolved: 1, unknown: 0 });

    assert.equal(ctrl84.prerequisites.length, 0);
    assert.equal(ctrl84.blockingItems?.length, 1);
    assert.equal(ctrl84.blockingItems?.[0].id, 'gw-55');
    assert.deepEqual(ctrl84.prerequisiteCounts, { total: 0, completed: 0, unresolved: 0, unknown: 0 });
  });

  it('preserves genuine explicit 2-node and 3-node circular dependencies and flags them accurately', () => {
    const a = makeItem({
      id: 'a',
      repoId: 'r-gateway',
      repoName: 'matrica-gateway',
      number: 55,
      title: 'Node A',
      prerequisites: [
        {
          id: 'a->b',
          label: 'Node B',
          refType: 'issue',
          refNumber: 84,
          refOwner: 'matricateam',
          refRepoName: 'matrica-control',
          refUrl: null,
          canonicalKey: 'matricateam/matrica-control:issue:84',
          linkedItemId: 'b',
          status: 'open',
          source: 'issue_body',
          fromCodeReview: false,
          notedBy: null,
          notedAt: null,
          sourcePrNumber: null,
        },
      ],
    });
    const b = makeItem({
      id: 'b',
      repoId: 'r-control',
      repoName: 'matrica-control',
      number: 84,
      title: 'Node B',
      prerequisites: [
        {
          id: 'b->c',
          label: 'Node C',
          refType: 'issue',
          refNumber: 13,
          refOwner: 'matricateam',
          refRepoName: 'matrica-infra',
          refUrl: null,
          canonicalKey: 'matricateam/matrica-infra:issue:13',
          linkedItemId: 'c',
          status: 'open',
          source: 'github_blocked_by',
          fromCodeReview: false,
          notedBy: null,
          notedAt: null,
          sourcePrNumber: null,
        },
      ],
    });
    const c = makeItem({
      id: 'c',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 13,
      title: 'Node C',
      prerequisites: [
        {
          id: 'c->a',
          label: 'Node A',
          refType: 'issue',
          refNumber: 55,
          refOwner: 'matricateam',
          refRepoName: 'matrica-gateway',
          refUrl: null,
          canonicalKey: 'matricateam/matrica-gateway:issue:55',
          linkedItemId: 'a',
          status: 'open',
          source: 'issue_body',
          fromCodeReview: false,
          notedBy: null,
          notedAt: null,
          sourcePrNumber: null,
        },
      ],
    });
    // Non-cycle item pointing into the cycle
    const d = makeItem({
      id: 'd',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 99,
      title: 'Node D (downstream)',
      prerequisites: [
        {
          id: 'd->a',
          label: 'Node A',
          refType: 'issue',
          refNumber: 55,
          refOwner: 'matricateam',
          refRepoName: 'matrica-gateway',
          refUrl: null,
          canonicalKey: 'matricateam/matrica-gateway:issue:55',
          linkedItemId: 'a',
          status: 'open',
          source: 'issue_body',
          fromCodeReview: false,
          notedBy: null,
          notedAt: null,
          sourcePrNumber: null,
        },
      ],
    });

    const cycleInfo = resolveCrossItemDependencies([a, b, c, d]);

    assert.equal(cycleInfo.sccs.length, 1);
    assert.equal(cycleInfo.sccs[0].length, 3);

    // All three cycle edges preserved and flagged circular
    assert.equal(a.prerequisites[0].isCircular, true);
    assert.equal(b.prerequisites[0].isCircular, true);
    assert.equal(c.prerequisites[0].isCircular, true);
    assert.ok(a.dependencyCycles && a.dependencyCycles[0].length === 4);
    assert.equal(a.dependencyCycles[0][0], a.dependencyCycles[0][3]);

    // Downstream node D is NOT part of the cycle
    assert.equal(d.prerequisites[0].isCircular, undefined);
    assert.equal(d.dependencyCycles, undefined);

    // detectDependencyCycles standalone check
    const directCheck = detectDependencyCycles([a, b, c, d]);
    assert.ok(directCheck.circularEdges.has('a->b'));
    assert.ok(directCheck.circularEdges.has('b->c'));
    assert.ok(directCheck.circularEdges.has('c->a'));
    assert.ok(!directCheck.circularEdges.has('d->a'));
  });

  it('handles missing metadata and unresolvable external references gracefully', () => {
    const draft = makeItem({
      id: 'draft-1',
      kind: 'draft',
      number: null,
      repoId: 'repo:draft',
      repoOwner: null,
      repoName: 'پیش‌نویس پروژه',
      title: 'Draft task',
    });

    const ctx = buildContext({ repos: [], items: [draft] });
    const raws = extractPrerequisitesFromText({
      text: 'Depends on https://github.com/unknown-org/private-repo/issues/404',
      source: 'issue_body',
      fromCodeReview: false,
    });

    const resolved = resolvePrerequisitesForItem(draft, raws, ctx);
    assert.equal(resolved.length, 1);
    assert.equal(resolved[0].status, 'unknown');
    assert.equal(resolved[0].refOwner, 'unknown-org');
    assert.equal(resolved[0].refRepoName, 'private-repo');
    assert.equal(resolved[0].refNumber, 404);
    assert.equal(resolved[0].refUrl, 'https://github.com/unknown-org/private-repo/issues/404');

    draft.prerequisites = resolved;
    resolveCrossItemDependencies([draft]);
    assert.deepEqual(draft.prerequisiteCounts, {
      total: 1,
      completed: 0,
      unresolved: 0,
      unknown: 1,
    });
  });
});

describe('dependencyResolver — natural-language repository-qualified references', () => {
  const exactPersianComment = 'پس از تأیید و ادغام، Dashboard شامل #91 لازم است.';

  it('resolves "پس از تأیید و ادغام، Dashboard شامل #91 لازم است." on matrica-infra#13 to matrica-dashboard PR #91', () => {
    const repos: RepoMeta[] = [
      { id: 'r-infra', name: 'matrica-infra', nameWithOwner: 'matricateam/matrica-infra', owner: 'matricateam' },
      { id: 'r-dashboard', name: 'matrica-dashboard', nameWithOwner: 'matricateam/matrica-dashboard', owner: 'matricateam' },
      { id: 'r-control', name: 'matrica-control', nameWithOwner: 'matricateam/matrica-control', owner: 'matricateam' },
    ];

    const infra13 = makeItem({
      id: 'item-infra-13',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 13,
      title: 'Production rollout checklist',
      url: 'https://github.com/matricateam/matrica-infra/issues/13',
    });

    const ctx = buildContext({
      repos,
      items: [infra13],
      externalRefs: [
        {
          id: 'pr-dash-91',
          kind: 'pull_request',
          number: 91,
          title: 'feat(dashboard): support production cluster config',
          url: 'https://github.com/matricateam/matrica-dashboard/pull/91',
          state: 'OPEN',
          owner: 'matricateam',
          repoName: 'matrica-dashboard',
          nameWithOwner: 'matricateam/matrica-dashboard',
        },
      ],
    });

    const raws = extractPrerequisitesFromText({
      text: exactPersianComment,
      source: 'issue_comment',
      fromCodeReview: false,
    });

    const resolved = resolvePrerequisitesForItem(infra13, raws, ctx);
    assert.equal(resolved.length, 1);
    assert.equal(resolved[0].refOwner, 'matricateam');
    assert.equal(resolved[0].refRepoName, 'matrica-dashboard');
    assert.equal(resolved[0].refType, 'pull_request');
    assert.equal(resolved[0].refNumber, 91);
    assert.equal(resolved[0].refUrl, 'https://github.com/matricateam/matrica-dashboard/pull/91');
    assert.equal(resolved[0].canonicalKey, 'matricateam/matrica-dashboard:pull_request:91');
    assert.equal(resolved[0].status, 'open');
  });

  it('also resolves resource type from tracked PR records in fullPrById', () => {
    const repos: RepoMeta[] = [
      { id: 'r-infra', name: 'matrica-infra', nameWithOwner: 'matricateam/matrica-infra', owner: 'matricateam' },
      { id: 'r-dashboard', name: 'matrica-dashboard', nameWithOwner: 'matricateam/matrica-dashboard', owner: 'matricateam' },
    ];
    const infra13 = makeItem({
      id: 'item-infra-13',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 13,
      title: 'Infra task',
    });

    const ctx = buildContext({
      repos,
      items: [infra13],
      prs: [
        {
          id: 'pr-dash-91',
          number: 91,
          title: 'Dashboard PR #91',
          url: 'https://github.com/matricateam/matrica-dashboard/pull/91',
          state: 'MERGED',
          repository: {
            id: 'r-dashboard',
            name: 'matrica-dashboard',
            nameWithOwner: 'matricateam/matrica-dashboard',
          },
        },
      ],
    });

    const raws = extractPrerequisitesFromText({
      text: exactPersianComment,
      source: 'issue_comment',
      fromCodeReview: false,
    });
    const resolved = resolvePrerequisitesForItem(infra13, raws, ctx);
    assert.equal(resolved.length, 1);
    assert.equal(resolved[0].refType, 'pull_request');
    assert.equal(resolved[0].refRepoName, 'matrica-dashboard');
    assert.equal(resolved[0].refUrl, 'https://github.com/matricateam/matrica-dashboard/pull/91');
    assert.equal(resolved[0].status, 'done');
  });

  it('never generates a misleading local matrica-infra/issues/91 link when repository resolution is ambiguous or missing', () => {
    const ambiguousRepos: RepoMeta[] = [
      { id: 'r-infra', name: 'matrica-infra', nameWithOwner: 'matricateam/matrica-infra', owner: 'matricateam' },
      { id: 'r-dash-1', name: 'matrica-dashboard', nameWithOwner: 'matricateam/matrica-dashboard', owner: 'matricateam' },
      { id: 'r-dash-2', name: 'admin-dashboard', nameWithOwner: 'matricateam/admin-dashboard', owner: 'matricateam' },
    ];
    const infra13 = makeItem({
      id: 'item-infra-13',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 13,
      title: 'Infra task',
    });

    const ambiguousCtx = buildContext({ repos: ambiguousRepos, items: [infra13] });
    const raws = extractPrerequisitesFromText({
      text: exactPersianComment,
      source: 'issue_comment',
      fromCodeReview: false,
    });
    const ambiguousResolved = resolvePrerequisitesForItem(infra13, raws, ambiguousCtx);
    assert.equal(ambiguousResolved.length, 1);
    assert.equal(ambiguousResolved[0].status, 'unknown');
    assert.equal(ambiguousResolved[0].refUrl, null);
    assert.notEqual(ambiguousResolved[0].refRepoName, 'matrica-infra');

    // Also when matrica-dashboard is absent from known repos altogether
    const localOnlyCtx = buildContext({ repos: [ambiguousRepos[0]], items: [infra13] });
    const localOnlyResolved = resolvePrerequisitesForItem(infra13, raws, localOnlyCtx);
    assert.equal(localOnlyResolved.length, 1);
    assert.equal(localOnlyResolved[0].status, 'unknown');
    assert.equal(localOnlyResolved[0].refUrl, null);
    assert.notEqual(localOnlyResolved[0].refRepoName, 'matrica-infra');
  });
});
