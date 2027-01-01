import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  LinkedPullRequest,
  PersonInfo,
  TaskPrerequisite,
  TrackedItem,
} from '../src/types.ts';
import {
  computeDownstreamImpactForItem,
  computeProjectDownstreamImpact,
} from '../src/utils/downstreamImpact.ts';
import {
  formatFinalPrerequisiteSummary,
  formatRemainingPrerequisitesLabel,
} from '../src/utils/dependencyPresentation.ts';
import { resolveCrossItemDependencies } from '../server/dependencyResolver.ts';

function makePerson(id: string, displayName: string, handle: string): PersonInfo {
  return { id, displayName, handle, avatarUrl: null };
}

function makePr(
  overrides: Partial<LinkedPullRequest> & Pick<LinkedPullRequest, 'id' | 'number' | 'title'>,
): LinkedPullRequest {
  return {
    url: `https://github.com/matrica-org/${overrides.repoName ?? 'matrica-control'}/pull/${overrides.number}`,
    repoOwner: 'matrica-org',
    repoName: 'matrica-control',
    state: 'OPEN',
    isDraft: false,
    reviewDecision: null,
    author: null,
    requestedReviewers: [],
    reviews: [],
    latestCommitAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makePrereq(
  overrides: Partial<TaskPrerequisite> & Pick<TaskPrerequisite, 'id' | 'label' | 'status'>,
): TaskPrerequisite {
  const repoName = overrides.refRepoName ?? 'matrica-control';
  const owner = overrides.refOwner !== undefined ? overrides.refOwner : 'matrica-org';
  const num = overrides.refNumber !== undefined ? overrides.refNumber : 1;
  const refType = overrides.refType ?? 'issue';
  const canonicalKey =
    overrides.canonicalKey !== undefined
      ? overrides.canonicalKey
      : refType !== 'text' && num != null
        ? `${(owner || '_').toLowerCase()}/${(repoName || '_').toLowerCase()}:${refType}:${num}`
        : null;

  return {
    refType,
    refNumber: num,
    refOwner: owner,
    refRepoName: repoName,
    refUrl:
      refType !== 'text' && owner && repoName && num != null
        ? `https://github.com/${owner}/${repoName}/${refType === 'pull_request' ? 'pull' : 'issues'}/${num}`
        : null,
    canonicalKey,
    linkedItemId: null,
    source: 'issue_body',
    fromCodeReview: false,
    notedBy: null,
    notedAt: null,
    sourcePrNumber: null,
    ...overrides,
  };
}

function makeItem(
  overrides: Partial<TrackedItem> & Pick<TrackedItem, 'id' | 'repoId' | 'repoName' | 'title'>,
): TrackedItem {
  const num = overrides.number !== undefined ? overrides.number : 1;
  const owner = overrides.repoOwner !== undefined ? overrides.repoOwner : 'matrica-org';
  return {
    kind: 'issue',
    number: num,
    url:
      num != null && owner
        ? `https://github.com/${owner}/${overrides.repoName}/issues/${num}`
        : null,
    repoOwner: owner,
    projectStatus: 'In progress',
    priority: null,
    labels: [],
    assignees: [],
    author: null,
    linkedPrs: [],
    prerequisites: [],
    pendingKind: 'implementation',
    pendingCategory: 'implementation',
    waitingOn: [],
    requestersWaiting: [],
    requestedBy: [],
    waitingSummary: 'منتظر پیاده‌سازی',
    requesterContext: null,
    externalWaitingOn: [],
    blockingItems: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    waitingSince: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('Phase 3 downstream impact calculation — core semantics & edge cases', () => {
  it('handles single remaining prerequisite, completed prerequisites, and multiple remaining prerequisites (prompt canonical example)', () => {
    const itemA = makeItem({
      id: 'item-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Issue A — Core Auth API',
    });
    const itemC = makeItem({
      id: 'item-C',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 11,
      title: 'Issue C — Completed Schema',
      pendingKind: 'completed',
      pendingCategory: 'completed',
    });
    const itemE = makeItem({
      id: 'item-E',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 12,
      title: 'Issue E — Open Infra Setup',
    });
    const itemG = makeItem({
      id: 'item-G',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 13,
      title: 'Issue G — Open Secret Vault',
    });

    // B depends on A (open) and C (completed) -> A is final prerequisite
    const itemB = makeItem({
      id: 'item-B',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 35,
      title: 'Issue B — Auth Middleware',
      prerequisites: [
        makePrereq({
          id: 'b-a',
          label: itemA.title,
          refNumber: 10,
          refRepoName: 'matrica-control',
          linkedItemId: itemA.id,
          status: 'open',
        }),
        makePrereq({
          id: 'b-c',
          label: itemC.title,
          refNumber: 11,
          refRepoName: 'matrica-control',
          linkedItemId: itemC.id,
          status: 'done',
        }),
      ],
    });

    // D depends on A (open), E (open), G (open) -> still waiting on 2 other prerequisites
    const itemD = makeItem({
      id: 'item-D',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 36,
      title: 'Issue D — Full Gateway Rollout',
      prerequisites: [
        makePrereq({
          id: 'd-a',
          label: itemA.title,
          refNumber: 10,
          refRepoName: 'matrica-control',
          linkedItemId: itemA.id,
          status: 'open',
        }),
        makePrereq({
          id: 'd-e',
          label: itemE.title,
          refNumber: 12,
          refRepoName: 'matrica-infra',
          linkedItemId: itemE.id,
          status: 'open',
        }),
        makePrereq({
          id: 'd-g',
          label: itemG.title,
          refNumber: 13,
          refRepoName: 'matrica-infra',
          linkedItemId: itemG.id,
          status: 'open',
        }),
      ],
    });

    // F depends ONLY on A -> A is final prerequisite
    const itemF = makeItem({
      id: 'item-F',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 40,
      title: 'Issue F — Login Screen',
      prerequisites: [
        makePrereq({
          id: 'f-a',
          label: itemA.title,
          refNumber: 10,
          refRepoName: 'matrica-control',
          linkedItemId: itemA.id,
          status: 'open',
        }),
      ],
    });

    const allItems = [itemA, itemB, itemC, itemD, itemE, itemF, itemG];
    resolveCrossItemDependencies(allItems);

    const impactMap = computeProjectDownstreamImpact(allItems);
    const impactA = impactMap.get(itemA.id)!;

    assert.equal(impactA.isCurrentItemCompleted, false);
    assert.equal(impactA.totalUnresolvedDependents, 3);
    assert.equal(impactA.finalPrerequisiteCount, 2);
    assert.equal(impactA.stillWaitingCount, 1);
    assert.equal(impactA.unknownCount, 0);

    assert.deepEqual(
      impactA.finalPrerequisite.map((d) => d.id).sort(),
      ['item-B', 'item-F'],
    );
    assert.equal(impactA.stillWaiting[0].id, 'item-D');
    assert.equal(impactA.stillWaiting[0].remainingOpenCount, 2);

    assert.equal(formatFinalPrerequisiteSummary(impactA.finalPrerequisiteCount), 'آخرین پیش‌نیاز ۲ مورد');
    assert.equal(formatRemainingPrerequisitesLabel(impactA.stillWaiting[0].remainingOpenCount), '۲ پیش‌نیاز دیگر');
  });

  it('does not calculate potential impact for an already completed prerequisite', () => {
    const completedA = makeItem({
      id: 'item-completed-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Already Completed Core Task',
      pendingKind: 'completed',
      pendingCategory: 'completed',
      // Even if stale blockingItems lingered in a payload, completed items must yield zero potential impact
      blockingItems: [
        {
          id: 'item-B',
          kind: 'issue',
          number: 20,
          owner: 'matrica-org',
          repoName: 'matrica-gateway',
          title: 'Dependent B',
          url: 'https://github.com/matrica-org/matrica-gateway/issues/20',
        },
      ],
    });
    const openB = makeItem({
      id: 'item-B',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 20,
      title: 'Dependent B',
      prerequisites: [
        makePrereq({
          id: 'b-a',
          label: completedA.title,
          refNumber: 10,
          refRepoName: 'matrica-control',
          linkedItemId: completedA.id,
          status: 'open', // even if stale status
        }),
      ],
    });

    const impactMap = computeProjectDownstreamImpact([completedA, openB]);
    const impactCompleted = impactMap.get(completedA.id)!;

    assert.equal(impactCompleted.isCurrentItemCompleted, true);
    assert.equal(impactCompleted.totalUnresolvedDependents, 0);
    assert.equal(impactCompleted.finalPrerequisiteCount, 0);
    assert.equal(impactCompleted.stillWaitingCount, 0);
    assert.equal(impactCompleted.unknownCount, 0);
  });

  it('excludes completed dependent issues completely', () => {
    const itemA = makeItem({
      id: 'item-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Open Prerequisite A',
    });
    const completedDep = makeItem({
      id: 'item-done-dep',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 21,
      title: 'Already Done Dependent',
      pendingKind: 'completed',
      pendingCategory: 'completed',
      prerequisites: [
        makePrereq({
          id: 'done-a',
          label: itemA.title,
          refNumber: 10,
          linkedItemId: itemA.id,
          status: 'open',
        }),
      ],
    });
    const openDep = makeItem({
      id: 'item-open-dep',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 22,
      title: 'Still Open Dependent',
      prerequisites: [
        makePrereq({
          id: 'open-a',
          label: itemA.title,
          refNumber: 10,
          linkedItemId: itemA.id,
          status: 'open',
        }),
      ],
    });

    // Even if completedDep appeared in blockingItems, it must still be excluded
    itemA.blockingItems = [
      {
        id: completedDep.id,
        kind: 'issue',
        number: 21,
        owner: 'matrica-org',
        repoName: 'matrica-gateway',
        title: completedDep.title,
        url: completedDep.url,
      },
    ];

    const impactA = computeProjectDownstreamImpact([itemA, completedDep, openDep]).get(itemA.id)!;
    assert.equal(impactA.totalUnresolvedDependents, 1);
    assert.deepEqual(
      impactA.finalPrerequisite.map((d) => d.id),
      ['item-open-dep'],
    );
  });

  it('classifies dependents with unknown prerequisites as unknown and never assumes zero blockers', () => {
    const itemA = makeItem({
      id: 'item-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Core API A',
    });
    const itemE = makeItem({
      id: 'item-E',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 15,
      title: 'Other Open Prereq E',
    });
    const depWithOnlyUnknown = makeItem({
      id: 'dep-unk-only',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 30,
      title: 'Depends on A and unknown external ref',
      prerequisites: [
        makePrereq({
          id: 'u1-a',
          label: itemA.title,
          refNumber: 10,
          linkedItemId: itemA.id,
          status: 'open',
        }),
        makePrereq({
          id: 'u1-ext',
          label: 'External Private Issue #999',
          refNumber: 999,
          refRepoName: 'private-ops',
          status: 'unknown',
        }),
      ],
    });
    const depWithUnknownAndOpen = makeItem({
      id: 'dep-unk-open',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 31,
      title: 'Depends on A, E (open), and unknown text',
      prerequisites: [
        makePrereq({
          id: 'u2-a',
          label: itemA.title,
          refNumber: 10,
          linkedItemId: itemA.id,
          status: 'open',
        }),
        makePrereq({
          id: 'u2-e',
          label: itemE.title,
          refNumber: 15,
          linkedItemId: itemE.id,
          status: 'open',
        }),
        makePrereq({
          id: 'u2-txt',
          label: 'تأیید تیم امنیت',
          refType: 'text',
          refNumber: null,
          refOwner: null,
          refRepoName: null,
          canonicalKey: null,
          status: 'unknown',
        }),
      ],
    });

    const impactA = computeProjectDownstreamImpact([
      itemA,
      itemE,
      depWithOnlyUnknown,
      depWithUnknownAndOpen,
    ]).get(itemA.id)!;

    assert.equal(impactA.totalUnresolvedDependents, 2);
    assert.equal(impactA.finalPrerequisiteCount, 0);
    assert.equal(impactA.stillWaitingCount, 0);
    assert.equal(impactA.unknownCount, 2);

    const unkOnly = impactA.unknown.find((d) => d.id === 'dep-unk-only')!;
    assert.equal(unkOnly.uncertaintyCode, 'unknown_prerequisites');
    assert.equal(unkOnly.unknownPrerequisiteCount, 1);
    assert.ok(unkOnly.uncertaintyReason?.includes('۱ پیش‌نیاز با وضعیت نامشخص'));

    const unkAndOpen = impactA.unknown.find((d) => d.id === 'dep-unk-open')!;
    assert.equal(unkAndOpen.uncertaintyCode, 'unknown_prerequisites');
    assert.equal(unkAndOpen.remainingOpenCount, 1);
    assert.ok(unkAndOpen.uncertaintyReason?.includes('۱ پیش‌نیاز نامشخص'));
    assert.ok(unkAndOpen.uncertaintyReason?.includes('۱ پیش‌نیاز باز دیگر'));
  });

  it('classifies partial, truncated, missing, and stale dependency information as unknown', () => {
    const itemA = makeItem({
      id: 'item-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Core A',
      blockingItems: [
        {
          id: 'missing-dep-id',
          kind: 'issue',
          number: 99,
          owner: 'matrica-org',
          repoName: 'matrica-external',
          title: 'Missing From Dataset',
          url: 'https://github.com/matrica-org/matrica-external/issues/99',
        },
      ],
    });
    const cleanDep = makeItem({
      id: 'clean-dep',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 40,
      title: 'Clean Dependent',
      prerequisites: [
        makePrereq({
          id: 'c-a',
          label: itemA.title,
          refNumber: 10,
          linkedItemId: itemA.id,
          status: 'open',
        }),
      ],
    });
    const truncatedDep = makeItem({
      id: 'truncated-dep',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 41,
      title: 'Truncated Prerequisites Dependent',
      prerequisites: [
        makePrereq({
          id: 't-a',
          label: itemA.title,
          refNumber: 10,
          linkedItemId: itemA.id,
          status: 'open',
        }),
      ],
      // Counts report 3 total prerequisites while only 1 is present in the array
      prerequisiteCounts: { total: 3, completed: 0, unresolved: 2, unknown: 1 },
    });
    const unknownRelDep = makeItem({
      id: 'unknown-rel-dep',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 42,
      title: 'Dependent With Unknown Relationship Entry',
      prerequisites: [
        makePrereq({
          id: 'r-a',
          label: itemA.title,
          refNumber: 10,
          linkedItemId: itemA.id,
          status: 'open',
        }),
      ],
      relationships: [
        {
          kind: 'unknown_relationship',
          resource: null,
          label: 'ambiguous ref',
        },
      ],
    });

    const items = [itemA, cleanDep, truncatedDep, unknownRelDep];

    // 1. Fresh complete sync: cleanDep is final, while missing/truncated/unknownRel are unknown
    const freshImpact = computeProjectDownstreamImpact(items, { isStale: false }).get(itemA.id)!;
    assert.equal(freshImpact.totalUnresolvedDependents, 4);
    assert.deepEqual(
      freshImpact.finalPrerequisite.map((d) => d.id),
      ['clean-dep'],
    );
    assert.equal(freshImpact.unknownCount, 3);
    assert.equal(
      freshImpact.unknown.find((d) => d.id === 'missing-dep-id')?.uncertaintyCode,
      'missing_dependent_data',
    );
    assert.equal(
      freshImpact.unknown.find((d) => d.id === 'missing-dep-id')?.canNavigateInternally,
      false,
    );
    assert.equal(
      freshImpact.unknown.find((d) => d.id === 'truncated-dep')?.uncertaintyCode,
      'missing_dependent_data',
    );
    assert.equal(
      freshImpact.unknown.find((d) => d.id === 'unknown-rel-dep')?.uncertaintyCode,
      'unknown_relationship_entries',
    );

    // 2. Stale dataset: ALL dependents become unknown (never assume confirmed impact on stale data)
    const staleImpact = computeProjectDownstreamImpact(items, { isStale: true }).get(itemA.id)!;
    assert.equal(staleImpact.totalUnresolvedDependents, 4);
    assert.equal(staleImpact.finalPrerequisiteCount, 0);
    assert.equal(staleImpact.stillWaitingCount, 0);
    assert.equal(staleImpact.unknownCount, 4);
    assert.ok(staleImpact.unknown.every((d) => d.uncertaintyCode === 'stale_data'));

    // 3. Incomplete relationship enrichment (blockedByIncomplete / openIssuesIncomplete): cleanDep cannot be claimed final
    const incompleteBlockedBy = computeProjectDownstreamImpact(items, {
      enrichmentStatus: {
        externalRefsTotal: 0,
        externalRefsResolved: 0,
        externalRefsUnresolved: 0,
        externalRefsIncomplete: false,
        blockedByIncomplete: true,
        openIssuesIncomplete: false,
      },
    }).get(itemA.id)!;
    assert.equal(incompleteBlockedBy.finalPrerequisiteCount, 0);
    assert.equal(
      incompleteBlockedBy.unknown.find((d) => d.id === 'clean-dep')?.uncertaintyCode,
      'incomplete_relationships',
    );

    const incompleteOpenIssues = computeProjectDownstreamImpact(items, {
      enrichmentStatus: {
        externalRefsTotal: 0,
        externalRefsResolved: 0,
        externalRefsUnresolved: 0,
        externalRefsIncomplete: false,
        blockedByIncomplete: false,
        openIssuesIncomplete: true,
      },
    }).get(itemA.id)!;
    assert.equal(incompleteOpenIssues.finalPrerequisiteCount, 0);
    assert.equal(
      incompleteOpenIssues.unknown.find((d) => d.id === 'clean-dep')?.uncertaintyCode,
      'incomplete_relationships',
    );
  });

  it('handles 2-node and 3-node circular dependencies safely while preserving non-cyclic dependents', () => {
    // 2-node cycle A <-> B, plus non-cyclic dependent X -> A
    const itemA = makeItem({
      id: 'cyc-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 1,
      title: 'Cycle A',
      prerequisites: [
        makePrereq({ id: 'a-b', label: 'Cycle B', refNumber: 2, linkedItemId: 'cyc-B', status: 'open' }),
      ],
    });
    const itemB = makeItem({
      id: 'cyc-B',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 2,
      title: 'Cycle B',
      prerequisites: [
        makePrereq({ id: 'b-a', label: 'Cycle A', refNumber: 1, linkedItemId: 'cyc-A', status: 'open' }),
      ],
    });
    const itemX = makeItem({
      id: 'non-cyc-X',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 5,
      title: 'Non-cyclic Dependent X',
      prerequisites: [
        makePrereq({ id: 'x-a', label: 'Cycle A', refNumber: 1, linkedItemId: 'cyc-A', status: 'open' }),
      ],
    });

    const twoNodeItems = [itemA, itemB, itemX];
    resolveCrossItemDependencies(twoNodeItems);
    const twoNodeImpactA = computeProjectDownstreamImpact(twoNodeItems).get('cyc-A')!;

    assert.equal(twoNodeImpactA.totalUnresolvedDependents, 2);
    assert.deepEqual(
      twoNodeImpactA.finalPrerequisite.map((d) => d.id),
      ['non-cyc-X'],
      'non-cyclic dependent X is still cleanly identified as final prerequisite',
    );
    assert.equal(twoNodeImpactA.unknownCount, 1);
    assert.equal(twoNodeImpactA.unknown[0].id, 'cyc-B');
    assert.equal(twoNodeImpactA.unknown[0].isCircular, true);
    assert.equal(twoNodeImpactA.unknown[0].uncertaintyCode, 'circular_dependency');

    // 3-node cycle: N1 -> N2 -> N3 -> N1 (N1 depends on N2, N2 depends on N3, N3 depends on N1)
    const n1 = makeItem({
      id: 'n1',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 101,
      title: 'Node 1',
      prerequisites: [makePrereq({ id: 'p12', label: 'Node 2', refNumber: 102, linkedItemId: 'n2', status: 'open' })],
    });
    const n2 = makeItem({
      id: 'n2',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 102,
      title: 'Node 2',
      prerequisites: [makePrereq({ id: 'p23', label: 'Node 3', refNumber: 103, linkedItemId: 'n3', status: 'open' })],
    });
    const n3 = makeItem({
      id: 'n3',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 103,
      title: 'Node 3',
      prerequisites: [makePrereq({ id: 'p31', label: 'Node 1', refNumber: 101, linkedItemId: 'n1', status: 'open' })],
    });

    const threeNodeImpact = computeProjectDownstreamImpact([n1, n2, n3]).get('n1')!;
    assert.equal(threeNodeImpact.totalUnresolvedDependents, 1);
    assert.equal(threeNodeImpact.finalPrerequisiteCount, 0);
    assert.equal(threeNodeImpact.unknown[0].id, 'n3');
    assert.equal(threeNodeImpact.unknown[0].isCircular, true);
    assert.equal(threeNodeImpact.unknown[0].uncertaintyCode, 'circular_dependency');
  });

  it('deduplicates shared and duplicate relationships using canonical identities without downgrading known statuses', () => {
    const itemA = makeItem({
      id: 'item-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Shared Core A',
    });
    const itemE = makeItem({
      id: 'item-E',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 25,
      title: 'Other Blocker E',
    });

    const depWithDupes = makeItem({
      id: 'dep-dupes',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 60,
      title: 'Dependent With Duplicate Prereq Entries',
      prerequisites: [
        // Two duplicate entries referencing A
        makePrereq({
          id: 'dup-a-1',
          label: itemA.title,
          refNumber: 10,
          refRepoName: 'matrica-control',
          linkedItemId: itemA.id,
          source: 'github_blocked_by',
          status: 'open',
        }),
        makePrereq({
          id: 'dup-a-2',
          label: 'matrica-control#10',
          refNumber: 10,
          refRepoName: 'matrica-control',
          linkedItemId: null,
          source: 'issue_comment',
          status: 'open',
        }),
        // Two duplicate entries referencing E (one open, one stale unknown — must NOT downgrade to unknown or count twice)
        makePrereq({
          id: 'dup-e-1',
          label: itemE.title,
          refNumber: 25,
          refRepoName: 'matrica-infra',
          linkedItemId: itemE.id,
          status: 'open',
        }),
        makePrereq({
          id: 'dup-e-2',
          label: 'matrica-infra#25',
          refNumber: 25,
          refRepoName: 'matrica-infra',
          linkedItemId: null,
          status: 'unknown',
        }),
        // Two duplicate external refs (one with owner, one ownerless) -> must collapse to 1 remaining blocker
        makePrereq({
          id: 'dup-ext-1',
          label: 'ext-service#77',
          refOwner: 'matrica-org',
          refRepoName: 'ext-service',
          refNumber: 77,
          linkedItemId: null,
          status: 'open',
        }),
        makePrereq({
          id: 'dup-ext-2',
          label: 'ext-service#77',
          refOwner: null,
          refRepoName: 'ext-service',
          refNumber: 77,
          linkedItemId: null,
          canonicalKey: null,
          status: 'open',
        }),
      ],
    });

    const impactA = computeProjectDownstreamImpact([itemA, itemE, depWithDupes]).get(itemA.id)!;
    assert.equal(impactA.totalUnresolvedDependents, 1);
    assert.equal(impactA.stillWaitingCount, 1);
    assert.equal(impactA.unknownCount, 0);
    // Remaining open prerequisites: E + ext-service#77 = exactly 2 (not 4!)
    assert.equal(impactA.stillWaiting[0].remainingOpenCount, 2);
  });

  it('handles cross-repository and cross-owner relationships accurately without number collisions', () => {
    const ctrl12 = makeItem({
      id: 'org1-ctrl-12',
      repoId: 'r-ctrl',
      repoOwner: 'matrica-org',
      repoName: 'matrica-control',
      number: 12,
      title: 'Control #12',
    });
    const infra12 = makeItem({
      id: 'org1-infra-12',
      repoId: 'r-infra',
      repoOwner: 'matrica-org',
      repoName: 'matrica-infra',
      number: 12,
      title: 'Infra #12 (same number, different repo)',
    });
    const otherOrgCtrl12 = makeItem({
      id: 'org2-ctrl-12',
      repoId: 'r-other-ctrl',
      repoOwner: 'external-org',
      repoName: 'matrica-control',
      number: 12,
      title: 'External Org Control #12 (same repo name & number, different owner)',
    });

    const gw36 = makeItem({
      id: 'gw-36',
      repoId: 'r-gw',
      repoOwner: 'matrica-org',
      repoName: 'matrica-gateway',
      number: 36,
      title: 'Gateway #36 depends on Control #12 and Infra #12',
      prerequisites: [
        makePrereq({
          id: 'p-ctrl-12',
          label: ctrl12.title,
          refOwner: 'matrica-org',
          refRepoName: 'matrica-control',
          refNumber: 12,
          linkedItemId: ctrl12.id,
          status: 'open',
        }),
        makePrereq({
          id: 'p-infra-12',
          label: infra12.title,
          refOwner: 'matrica-org',
          refRepoName: 'matrica-infra',
          refNumber: 12,
          linkedItemId: infra12.id,
          status: 'open',
        }),
      ],
    });

    const impactMap = computeProjectDownstreamImpact([ctrl12, infra12, otherOrgCtrl12, gw36]);
    assert.equal(impactMap.get(ctrl12.id)!.totalUnresolvedDependents, 1);
    assert.equal(impactMap.get(ctrl12.id)!.stillWaiting[0].remainingOpenCount, 1);
    assert.equal(impactMap.get(infra12.id)!.totalUnresolvedDependents, 1);
    assert.equal(impactMap.get(infra12.id)!.stillWaiting[0].remainingOpenCount, 1);
    // Different owner with same repo name & issue number must have 0 dependents!
    assert.equal(impactMap.get(otherOrgCtrl12.id)!.totalUnresolvedDependents, 0);
  });

  it('counts ONLY direct dependents and never indirect/transitive downstream issues', () => {
    const itemA = makeItem({
      id: 'chain-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 1,
      title: 'Step A',
    });
    const itemB = makeItem({
      id: 'chain-B',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 2,
      title: 'Step B (direct dependent of A)',
      prerequisites: [
        makePrereq({
          id: 'b-on-a',
          label: itemA.title,
          refRepoName: 'matrica-control',
          refNumber: 1,
          linkedItemId: itemA.id,
          status: 'open',
        }),
      ],
    });
    const itemC = makeItem({
      id: 'chain-C',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 3,
      title: 'Step C (indirect/transitive dependent of A via B)',
      prerequisites: [
        makePrereq({
          id: 'c-on-b',
          label: itemB.title,
          refRepoName: 'matrica-gateway',
          refNumber: 2,
          linkedItemId: itemB.id,
          status: 'open',
        }),
      ],
    });

    const impactMap = computeProjectDownstreamImpact([itemA, itemB, itemC]);
    const impactA = impactMap.get(itemA.id)!;
    const impactB = impactMap.get(itemB.id)!;
    const impactC = impactMap.get(itemC.id)!;

    assert.equal(impactA.totalUnresolvedDependents, 1);
    assert.deepEqual(
      impactA.finalPrerequisite.map((d) => d.id),
      ['chain-B'],
    );
    assert.equal(impactB.totalUnresolvedDependents, 1);
    assert.deepEqual(
      impactB.finalPrerequisite.map((d) => d.id),
      ['chain-C'],
    );
    assert.equal(impactC.totalUnresolvedDependents, 0);
  });

  it('keeps underlying calculations identical regardless of active UI filters (repo, user, completed visibility)', () => {
    const ali = makePerson('u-ali', 'علی', '@ali');
    const sara = makePerson('u-sara', 'سارا', '@sara');

    const itemA = makeItem({
      id: 'f-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Control A (Ali)',
      waitingOn: [ali],
    });
    const itemDone = makeItem({
      id: 'f-done',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 11,
      title: 'Completed Infra Task',
      pendingKind: 'completed',
      pendingCategory: 'completed',
    });
    const itemB = makeItem({
      id: 'f-B',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 20,
      title: 'Gateway B (Sara)',
      waitingOn: [sara],
      prerequisites: [
        makePrereq({
          id: 'fb-a',
          label: itemA.title,
          refRepoName: 'matrica-control',
          refNumber: 10,
          linkedItemId: itemA.id,
          status: 'open',
        }),
        makePrereq({
          id: 'fb-done',
          label: itemDone.title,
          refRepoName: 'matrica-infra',
          refNumber: 11,
          linkedItemId: itemDone.id,
          status: 'done',
        }),
      ],
    });

    const fullDataset = [itemA, itemDone, itemB];
    // Full-project impact map (as computed in App.tsx before filtering)
    const projectImpactMap = computeProjectDownstreamImpact(fullDataset);

    // Simulate active filters: only repo r-ctrl, only user Ali, showCompleted=false
    const visibleItems = fullDataset.filter(
      (it) =>
        it.pendingKind !== 'completed' &&
        it.repoId === 'r-ctrl' &&
        it.waitingOn.some((p) => p.id === ali.id),
    );
    assert.deepEqual(
      visibleItems.map((i) => i.id),
      ['f-A'],
    );

    // Impact for visible item f-A MUST still include f-B (in hidden repo r-gw, assigned to Sara)
    const impactForVisibleA = projectImpactMap.get(visibleItems[0].id)!;
    assert.equal(impactForVisibleA.totalUnresolvedDependents, 1);
    assert.equal(impactForVisibleA.finalPrerequisiteCount, 1);
    assert.equal(impactForVisibleA.finalPrerequisite[0].id, 'f-B');
  });

  it('handles issues with no dependents cleanly', () => {
    const standalone = makeItem({
      id: 'solo-1',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 50,
      title: 'Standalone Leaf Issue',
    });

    const impact = computeProjectDownstreamImpact([standalone]).get(standalone.id)!;
    assert.equal(impact.isCurrentItemCompleted, false);
    assert.equal(impact.totalUnresolvedDependents, 0);
    assert.equal(impact.finalPrerequisiteCount, 0);
    assert.equal(impact.stillWaitingCount, 0);
    assert.equal(impact.unknownCount, 0);
    assert.deepEqual(impact.finalPrerequisite, []);
    assert.deepEqual(impact.stillWaiting, []);
    assert.deepEqual(impact.unknown, []);
  });

  it('deduplicates issues and their implementation PRs accurately across all combinations', () => {
    const itemA = makeItem({
      id: 'issue-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Issue A',
      linkedPrs: [
        makePr({ id: 'pr-15', number: 15, title: 'feat: implement A', state: 'OPEN' }),
        makePr({ id: 'pr-16', number: 16, title: 'chore: prep for A', state: 'MERGED' }),
      ],
    });
    const itemE = makeItem({
      id: 'issue-E',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 30,
      title: 'Issue E',
      linkedPrs: [
        makePr({
          id: 'pr-35',
          number: 35,
          repoName: 'matrica-infra',
          title: 'feat: implement E',
          state: 'OPEN',
        }),
      ],
    });

    // B depends on BOTH Issue A (#10) AND A's open implementation PR (#15) -> completing A satisfies both -> final_prerequisite!
    const depB = makeItem({
      id: 'dep-B',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 40,
      title: 'Depends on A and A implementation PR #15',
      prerequisites: [
        makePrereq({
          id: 'b-a',
          label: 'Issue A',
          refType: 'issue',
          refRepoName: 'matrica-control',
          refNumber: 10,
          linkedItemId: itemA.id,
          status: 'open',
        }),
        makePrereq({
          id: 'b-a-pr',
          label: 'feat: implement A',
          refType: 'pull_request',
          refRepoName: 'matrica-control',
          refNumber: 15,
          linkedItemId: itemA.id,
          status: 'open',
        }),
      ],
    });

    // D depends on A (#10), E (#30), AND E's open implementation PR (#35) -> E + PR #35 count as 1 remaining blocker, not 2!
    const depD = makeItem({
      id: 'dep-D',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 41,
      title: 'Depends on A, E, and E PR #35',
      prerequisites: [
        makePrereq({
          id: 'd-a',
          label: 'Issue A',
          refType: 'issue',
          refRepoName: 'matrica-control',
          refNumber: 10,
          linkedItemId: itemA.id,
          status: 'open',
        }),
        makePrereq({
          id: 'd-e',
          label: 'Issue E',
          refType: 'issue',
          refRepoName: 'matrica-infra',
          refNumber: 30,
          linkedItemId: itemE.id,
          status: 'open',
        }),
        makePrereq({
          id: 'd-e-pr',
          label: 'feat: implement E',
          refType: 'pull_request',
          refRepoName: 'matrica-infra',
          refNumber: 35,
          linkedItemId: null,
          status: 'open',
        }),
      ],
    });

    // H depends ONLY on A's open implementation PR (#15) without linkedItemId -> still resolved to A as final_prerequisite!
    const depH = makeItem({
      id: 'dep-H',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 42,
      title: 'Depends only on A PR #15',
      prerequisites: [
        makePrereq({
          id: 'h-a-pr',
          label: 'feat: implement A',
          refType: 'pull_request',
          refRepoName: 'matrica-control',
          refNumber: 15,
          linkedItemId: null,
          status: 'open',
        }),
      ],
    });

    // M depends ONLY on A's already MERGED PR (#16, status: done) -> NOT an unresolved dependent of A!
    const depM = makeItem({
      id: 'dep-M',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 43,
      title: 'Depends only on already-merged PR #16',
      prerequisites: [
        makePrereq({
          id: 'm-a-merged-pr',
          label: 'chore: prep for A',
          refType: 'pull_request',
          refRepoName: 'matrica-control',
          refNumber: 16,
          linkedItemId: itemA.id,
          status: 'done',
        }),
      ],
    });

    const impactA = computeProjectDownstreamImpact([itemA, itemE, depB, depD, depH, depM]).get(
      itemA.id,
    )!;

    assert.equal(impactA.totalUnresolvedDependents, 3);
    assert.deepEqual(
      impactA.finalPrerequisite.map((d) => d.id).sort(),
      ['dep-B', 'dep-H'],
    );
    assert.equal(impactA.stillWaitingCount, 1);
    assert.equal(impactA.stillWaiting[0].id, 'dep-D');
    assert.equal(impactA.stillWaiting[0].remainingOpenCount, 1);
    assert.equal(impactA.unknownCount, 0);
  });
});

describe('Phase 3 UI integration — collapsed summary, categorized expanded view, drawer, compact mode & responsive preservation', () => {
  it('renders subtle emerald confirmed impact, 3 expanded categories, hides empty categories, and preserves Phase 2.1 responsive fixes', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { tsImport } = await import('tsx/esm/api');
    const { IssueDependenciesStrip } = (await tsImport(
      '../src/components/IssueDependenciesStrip.tsx',
      import.meta.url,
    )) as typeof import('../src/components/IssueDependenciesStrip.tsx');
    const { DownstreamDependentsSection } = (await tsImport(
      '../src/components/PrerequisiteSections.tsx',
      import.meta.url,
    )) as typeof import('../src/components/PrerequisiteSections.tsx');
    const { ItemDetailDrawer } = (await tsImport(
      '../src/components/ItemDetailDrawer.tsx',
      import.meta.url,
    )) as typeof import('../src/components/ItemDetailDrawer.tsx');
    const { buildShortRepoNameMap } = await import('../src/utils/formatters.ts');

    const shortRepoNames = buildShortRepoNameMap([
      { id: 'r-ctrl', name: 'matrica-control' },
      { id: 'r-gw', name: 'matrica-gateway' },
      { id: 'r-infra', name: 'matrica-infra' },
      { id: 'r-dash', name: 'matrica-dashboard' },
    ]);

    const itemA = makeItem({
      id: 'ui-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Core Auth Service',
      prerequisites: [
        makePrereq({
          id: 'a-prereq',
          label: 'تنظیم دیتابیس اولیه',
          refRepoName: 'matrica-infra',
          refNumber: 5,
          status: 'open',
        }),
      ],
    });
    const itemE = makeItem({
      id: 'ui-E',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 12,
      title: 'Infra Redis',
    });
    const itemF = makeItem({
      id: 'ui-F',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 13,
      title: 'Infra DNS',
    });
    const depFinal = makeItem({
      id: 'ui-dep-final',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 21,
      title: 'صفحه ورود کاربران',
      prerequisites: [
        makePrereq({ id: 'df-a', label: itemA.title, refNumber: 10, linkedItemId: itemA.id, status: 'open' }),
      ],
    });
    const depWaiting = makeItem({
      id: 'ui-dep-wait',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 36,
      title: 'مسیریابی توکن‌های گیت‌وی',
      prerequisites: [
        makePrereq({ id: 'dw-a', label: itemA.title, refNumber: 10, linkedItemId: itemA.id, status: 'open' }),
        makePrereq({ id: 'dw-e', label: itemE.title, refRepoName: 'matrica-infra', refNumber: 12, linkedItemId: itemE.id, status: 'open' }),
        makePrereq({ id: 'dw-f', label: itemF.title, refRepoName: 'matrica-infra', refNumber: 13, linkedItemId: itemF.id, status: 'open' }),
      ],
    });
    const depUnknown = makeItem({
      id: 'ui-dep-unk',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 37,
      title: 'همگام‌سازی سرویس خارجی',
      prerequisites: [
        makePrereq({ id: 'du-a', label: itemA.title, refNumber: 10, linkedItemId: itemA.id, status: 'open' }),
        makePrereq({ id: 'du-ext', label: 'External #900', refRepoName: 'ext-ops', refNumber: 900, status: 'unknown' }),
      ],
    });

    const allItems = [itemA, itemE, itemF, depFinal, depWaiting, depUnknown];
    resolveCrossItemDependencies(allItems);
    const itemsById = new Map(allItems.map((it) => [it.id, it]));
    const impactA = computeDownstreamImpactForItem(itemA, allItems);

    // 1. Collapsed detailed row: amber prerequisite primary + quiet secondary dependent summary & emerald confirmed impact
    const collapsedDetailedHtml = renderToStaticMarkup(
      React.createElement(IssueDependenciesStrip, {
        item: itemA,
        density: 'detailed',
        itemsById,
        downstreamImpact: impactA,
        shortRepoNames,
      }),
    );
    assert.ok(collapsedDetailedHtml.includes('۱ پیش‌نیاز باز'));
    assert.ok(collapsedDetailedHtml.includes('۳ کار وابسته به این مورد'));
    assert.ok(collapsedDetailedHtml.includes('آخرین پیش‌نیاز ۱ مورد'));
    assert.ok(collapsedDetailedHtml.includes('sem-text-emerald'));
    // Downstream section stays collapsed by default — dependent titles not yet in DOM
    assert.ok(!collapsedDetailedHtml.includes('صفحه ورود کاربران'));

    // 2. Compact mode stays compact (does not clutter collapsed prerequisite line with secondary downstream text)
    const collapsedCompactHtml = renderToStaticMarkup(
      React.createElement(IssueDependenciesStrip, {
        item: itemA,
        density: 'compact',
        itemsById,
        downstreamImpact: impactA,
        shortRepoNames,
      }),
    );
    assert.ok(collapsedCompactHtml.includes('۱ پیش‌نیاز باز'));
    assert.ok(!collapsedCompactHtml.includes('آخرین پیش‌نیاز ۱ مورد'));

    // 3. Expanded downstream view: renders all 3 non-empty categories, exact Persian labels, repo-qualified IDs & remaining count
    const expandedDownstreamHtml = renderToStaticMarkup(
      React.createElement(DownstreamDependentsSection, {
        impact: impactA,
        currentRepoName: itemA.repoName,
        currentRepoOwner: itemA.repoOwner,
        shortRepoNames,
        variant: 'inline',
        defaultExpanded: true,
        onSelectItemById: () => {},
      }),
    );
    assert.ok(expandedDownstreamHtml.includes('کارهای وابسته به این مورد'));
    assert.ok(expandedDownstreamHtml.includes('با تکمیل این کار، پیش‌نیاز دیگری ندارند'));
    assert.ok(expandedDownstreamHtml.includes('همچنان منتظر پیش‌نیازهای دیگر'));
    assert.ok(expandedDownstreamHtml.includes('وضعیت نامشخص'));
    assert.ok(expandedDownstreamHtml.includes('Dashboard #21'));
    assert.ok(expandedDownstreamHtml.includes('Gateway #36'));
    assert.ok(expandedDownstreamHtml.includes('۲ پیش‌نیاز دیگر'));
    assert.ok(expandedDownstreamHtml.includes('Gateway #37'));
    assert.ok(expandedDownstreamHtml.includes('۱ پیش‌نیاز با وضعیت نامشخص'));
    assert.ok(expandedDownstreamHtml.includes('جزئیات تسک'));
    assert.ok(expandedDownstreamHtml.includes('https://github.com/matrica-org/matrica-gateway/issues/36'));
    assert.ok(expandedDownstreamHtml.includes('data-dep-layout="inline-responsive"'));
    // Must NEVER claim Ready or In Progress
    assert.ok(!expandedDownstreamHtml.includes('Ready'));
    assert.ok(!expandedDownstreamHtml.includes('آماده شروع'));

    // 4. Empty categories are hidden (only final_prerequisite present)
    const soloA = makeItem({
      id: 'solo-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 101,
      title: 'Standalone Prerequisite',
    });
    const soloDep = makeItem({
      id: 'solo-dep',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 102,
      title: 'Only Final Dependent',
      prerequisites: [
        makePrereq({ id: 'sd-a', label: soloA.title, refNumber: 101, linkedItemId: soloA.id, status: 'open' }),
      ],
    });
    resolveCrossItemDependencies([soloA, soloDep]);
    const onlyFinalImpact = computeDownstreamImpactForItem(soloA, [soloA, soloDep]);
    assert.equal(onlyFinalImpact.finalPrerequisiteCount, 1);
    assert.equal(onlyFinalImpact.stillWaitingCount, 0);
    assert.equal(onlyFinalImpact.unknownCount, 0);

    const onlyFinalHtml = renderToStaticMarkup(
      React.createElement(DownstreamDependentsSection, {
        impact: onlyFinalImpact,
        currentRepoName: soloA.repoName,
        currentRepoOwner: soloA.repoOwner,
        shortRepoNames,
        variant: 'inline',
        defaultExpanded: true,
      }),
    );
    assert.ok(onlyFinalHtml.includes('با تکمیل این کار، پیش‌نیاز دیگری ندارند'));
    assert.ok(!onlyFinalHtml.includes('همچنان منتظر پیش‌نیازهای دیگر'));
    assert.ok(!onlyFinalHtml.includes('وضعیت نامشخص'));

    // 5. Issue Detail Drawer applies exact same categorized logic, collapsed by default, stacked Phase 2.1 layout when expanded
    const drawerCollapsedHtml = renderToStaticMarkup(
      React.createElement(ItemDetailDrawer, {
        item: itemA,
        itemsById,
        downstreamImpact: impactA,
        shortRepoNames,
        onClose: () => {},
        onSelectItemById: () => {},
      }),
    );
    assert.ok(drawerCollapsedHtml.includes('۳ کار وابسته به این مورد'));
    assert.ok(drawerCollapsedHtml.includes('آخرین پیش‌نیاز ۱ مورد'));
    assert.ok(!drawerCollapsedHtml.includes('با تکمیل این کار، پیش‌نیاز دیگری ندارند'), 'downstream section must stay collapsed by default in drawer');

    const drawerExpandedHtml = renderToStaticMarkup(
      React.createElement(ItemDetailDrawer, {
        item: itemA,
        itemsById,
        downstreamImpact: impactA,
        shortRepoNames,
        defaultDownstreamExpanded: true,
        onClose: () => {},
        onSelectItemById: () => {},
      }),
    );
    assert.ok(drawerExpandedHtml.includes('با تکمیل این کار، پیش‌نیاز دیگری ندارند'));
    assert.ok(drawerExpandedHtml.includes('همچنان منتظر پیش‌نیازهای دیگر'));
    assert.ok(drawerExpandedHtml.includes('وضعیت نامشخص'));
    assert.ok(drawerExpandedHtml.includes('data-dep-layout="drawer-stacked"'));
    assert.ok(!drawerExpandedHtml.includes('sm:flex-row'), 'drawer must preserve Phase 2.1 stacked layout without sm:flex-row');

    // 6. AllItemsTableView (both desktop table & mobile card layout) preserves subtle secondary impact in detailed mode & stays compact in compact mode
    const { AllItemsTableView } = (await tsImport(
      '../src/components/AllItemsTableView.tsx',
      import.meta.url,
    )) as typeof import('../src/components/AllItemsTableView.tsx');
    const impactMap = computeProjectDownstreamImpact(allItems);

    const tableDetailedHtml = renderToStaticMarkup(
      React.createElement(AllItemsTableView, {
        items: [itemA],
        itemsById,
        downstreamImpactByItemId: impactMap,
        shortRepoNames,
        density: 'detailed',
        onSelectItem: () => {},
        onSelectItemById: () => {},
      }),
    );
    assert.ok(tableDetailedHtml.includes('۱ پیش‌نیاز باز'));
    assert.ok(tableDetailedHtml.includes('۳ کار وابسته به این مورد'));
    assert.ok(tableDetailedHtml.includes('آخرین پیش‌نیاز ۱ مورد'));
    assert.ok(tableDetailedHtml.includes('md:hidden'), 'mobile cards container present');
    assert.ok(tableDetailedHtml.includes('hidden md:block'), 'desktop table container present');

    const tableCompactHtml = renderToStaticMarkup(
      React.createElement(AllItemsTableView, {
        items: [itemA],
        itemsById,
        downstreamImpactByItemId: impactMap,
        shortRepoNames,
        density: 'compact',
        onSelectItem: () => {},
        onSelectItemById: () => {},
      }),
    );
    assert.ok(tableCompactHtml.includes('۱ پیش‌نیاز باز'));
    assert.ok(!tableCompactHtml.includes('آخرین پیش‌نیاز ۱ مورد'), 'compact table stays uncluttered');
  });
});
