import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  PendingAction,
  PersonInfo,
  ProjectRepo,
  TaskPrerequisite,
  TrackedItem,
} from '../src/types.ts';
import { computeProjectDownstreamImpact } from '../src/utils/downstreamImpact.ts';
import { readUrlFilterState } from '../src/utils/itemMeta.ts';
import {
  ACTIONABILITY_RANK,
  FINAL_PREREQ_FILTER_LABEL,
  NO_OPEN_PREREQS_FILTER_LABEL,
  TEAM_IMPACT_SORT_EXPLANATION,
  TEAM_IMPACT_SORT_LABEL,
  buildProjectPrioritizationIndex,
  compareItemsByTeamImpact,
  getItemActionabilityTier,
  matchesDependencyFilters,
  matchesFinalPrerequisiteFilter,
  matchesNoOpenPrerequisitesFilter,
  sortTrackedItemsByMode,
} from '../src/utils/taskPrioritization.ts';
import { resolveCrossItemDependencies } from '../server/dependencyResolver.ts';

function makePerson(id: string, displayName: string, handle: string): PersonInfo {
  return { id, displayName, handle, avatarUrl: null };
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
    waitingSince: '2026-01-05T10:00:00.000Z',
    ...overrides,
  };
}

function makeAction(
  overrides: Partial<PendingAction> & Pick<PendingAction, 'id' | 'pendingKind' | 'pendingCategory'>,
): PendingAction {
  return {
    actor: null,
    requestedBy: [],
    summary: 'اقدام در انتظار',
    sourceKind: 'pull_request',
    sourceNumber: 100,
    sourceRepoName: 'matrica-control',
    sourceTitle: 'PR #100',
    sourceUrl: 'https://github.com/matrica-org/matrica-control/pull/100',
    waitingSince: '2026-01-05T10:00:00.000Z',
    ...overrides,
  };
}

describe('Phase 4 impact-based sorting — deterministic ordering rules', () => {
  it('orders actionable before uncertain before blocked before completed work', () => {
    const blocker = makeItem({
      id: 'blocker',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 1,
      title: 'Unresolved Blocker',
      priority: 'P2',
      waitingSince: '2026-01-05T12:00:00.000Z',
    });

    const completedPrereq = makeItem({
      id: 'done-prereq',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 2,
      title: 'Completed Prerequisite',
      priority: 'P0',
      pendingKind: 'completed',
      pendingCategory: 'completed',
      waitingSince: '2026-01-01T00:00:00.000Z',
    });

    // Actionable: all prerequisites confirmed completed, low priority P2
    const actionableItem = makeItem({
      id: 'actionable',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Actionable Task (Satisfied Prereqs)',
      priority: 'P2',
      prerequisites: [
        makePrereq({
          id: 'p-done',
          label: completedPrereq.title,
          refNumber: 2,
          linkedItemId: completedPrereq.id,
          status: 'done',
        }),
      ],
      waitingSince: '2026-01-06T00:00:00.000Z',
    });

    // Uncertain: unknown prerequisite status, even with P0 priority
    const uncertainItem = makeItem({
      id: 'uncertain',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 11,
      title: 'Uncertain Task (Unknown Prereq)',
      priority: 'P0',
      prerequisites: [
        makePrereq({
          id: 'p-unk',
          label: 'External #999',
          refRepoName: 'ext-repo',
          refNumber: 999,
          status: 'unknown',
        }),
      ],
      waitingSince: '2026-01-02T00:00:00.000Z',
    });

    // Blocked: open prerequisite, even with P0 priority
    const blockedItem = makeItem({
      id: 'blocked',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 12,
      title: 'Blocked Task (Open Prereq)',
      priority: 'P0',
      prerequisites: [
        makePrereq({
          id: 'p-open',
          label: blocker.title,
          refNumber: 1,
          linkedItemId: blocker.id,
          status: 'open',
        }),
      ],
      waitingSince: '2026-01-01T00:00:00.000Z',
    });

    // Workflow-blocked with zero registered prerequisites: must NEVER be treated as actionable
    const workflowBlockedNoPrereqs = makeItem({
      id: 'workflow-blocked',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 13,
      title: 'Board Blocked Without Prereqs',
      priority: 'P0',
      pendingKind: 'blocked',
      prerequisites: [],
      waitingSince: '2026-01-01T00:00:00.000Z',
    });

    const allItems = [
      completedPrereq,
      blockedItem,
      workflowBlockedNoPrereqs,
      uncertainItem,
      actionableItem,
      blocker,
    ];
    resolveCrossItemDependencies(allItems);
    const index = buildProjectPrioritizationIndex(allItems);

    assert.equal(
      getItemActionabilityTier(actionableItem, index.assessmentByItemId.get(actionableItem.id)!),
      'actionable',
    );
    assert.equal(
      getItemActionabilityTier(uncertainItem, index.assessmentByItemId.get(uncertainItem.id)!),
      'uncertain',
    );
    assert.equal(
      getItemActionabilityTier(blockedItem, index.assessmentByItemId.get(blockedItem.id)!),
      'blocked',
    );
    assert.equal(
      getItemActionabilityTier(
        workflowBlockedNoPrereqs,
        index.assessmentByItemId.get(workflowBlockedNoPrereqs.id)!,
      ),
      'blocked',
    );
    assert.equal(
      getItemActionabilityTier(completedPrereq, index.assessmentByItemId.get(completedPrereq.id)!),
      'completed',
    );

    const sorted = sortTrackedItemsByMode(
      [completedPrereq, blockedItem, workflowBlockedNoPrereqs, uncertainItem, actionableItem],
      'team_impact',
      index,
    );

    assert.deepEqual(
      sorted.map((it) => it.id),
      ['actionable', 'uncertain', 'blocked', 'workflow-blocked', 'done-prereq'],
    );
    assert.equal(ACTIONABILITY_RANK.actionable, 0);
    assert.equal(ACTIONABILITY_RANK.uncertain, 1);
    assert.equal(ACTIONABILITY_RANK.blocked, 2);
    assert.equal(ACTIONABILITY_RANK.completed, 3);
  });

  it('orders P0 before P1 before P2 before unassigned priorities within the same actionability tier', () => {
    const pUnassigned = makeItem({
      id: 'p-none',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 1,
      title: 'Unassigned Priority With High Impact',
      priority: null,
      waitingSince: '2026-01-01T00:00:00.000Z',
    });
    const p2 = makeItem({
      id: 'p-2',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 2,
      title: 'P2 Task',
      priority: 'P2',
      waitingSince: '2026-01-02T00:00:00.000Z',
    });
    const p1 = makeItem({
      id: 'p-1',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 3,
      title: 'P1 Task',
      priority: 'P1',
      waitingSince: '2026-01-03T00:00:00.000Z',
    });
    const p0 = makeItem({
      id: 'p-0',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 4,
      title: 'P0 Task',
      priority: 'P0',
      waitingSince: '2026-01-04T00:00:00.000Z',
    });

    // Even if unassigned priority unlocks 2 dependents, P0/P1/P2 strictly precede unassigned
    const dep1 = makeItem({
      id: 'dep-1',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 50,
      title: 'Dep 1',
      prerequisites: [
        makePrereq({ id: 'd1', label: pUnassigned.title, refNumber: 1, linkedItemId: pUnassigned.id, status: 'open' }),
      ],
    });
    const dep2 = makeItem({
      id: 'dep-2',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 51,
      title: 'Dep 2',
      prerequisites: [
        makePrereq({ id: 'd2', label: pUnassigned.title, refNumber: 1, linkedItemId: pUnassigned.id, status: 'open' }),
      ],
    });

    const allItems = [pUnassigned, p2, p1, p0, dep1, dep2];
    resolveCrossItemDependencies(allItems);
    const index = buildProjectPrioritizationIndex(allItems);

    const sorted = sortTrackedItemsByMode([pUnassigned, p2, p1, p0], 'team_impact', index);
    assert.deepEqual(
      sorted.map((it) => it.id),
      ['p-0', 'p-1', 'p-2', 'p-none'],
    );
  });

  it('orders equal priority items by confirmed final-prerequisite impact, then total direct unresolved dependents', () => {
    // Three P1 actionable tasks:
    // - taskHighFinal: finalPrerequisiteCount = 2, totalUnresolvedDependents = 2
    // - taskOneFinalManyTotal: finalPrerequisiteCount = 1, totalUnresolvedDependents = 3
    // - taskOneFinalOneTotal: finalPrerequisiteCount = 1, totalUnresolvedDependents = 1
    // - taskZeroFinalTwoTotal: finalPrerequisiteCount = 0, totalUnresolvedDependents = 2
    // - taskZeroImpactBug: finalPrerequisiteCount = 0, totalUnresolvedDependents = 0 (bug label must NOT override impact!)
    const otherOpenBlocker = makeItem({
      id: 'other-open',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 99,
      title: 'Other Open Infra Blocker',
      priority: 'P2',
    });

    const taskHighFinal = makeItem({
      id: 'high-final',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'High Final Impact',
      priority: 'P1',
      waitingSince: '2026-01-05T12:00:00.000Z',
    });
    const taskOneFinalManyTotal = makeItem({
      id: 'one-final-many-total',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 11,
      title: 'One Final, Three Total Dependents',
      priority: 'P1',
      waitingSince: '2026-01-05T11:00:00.000Z',
    });
    const taskOneFinalOneTotal = makeItem({
      id: 'one-final-one-total',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 12,
      title: 'One Final, One Total Dependent',
      priority: 'P1',
      waitingSince: '2026-01-01T00:00:00.000Z',
    });
    const taskZeroFinalTwoTotal = makeItem({
      id: 'zero-final-two-total',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 13,
      title: 'Zero Final, Two Still-Waiting Dependents',
      priority: 'P1',
      waitingSince: '2026-01-05T15:00:00.000Z',
    });
    const taskZeroImpactBug = makeItem({
      id: 'zero-impact-bug',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 14,
      title: 'Bug With Zero Dependents',
      priority: 'P1',
      labels: [{ name: 'bug', color: 'ff0000' }],
      waitingSince: '2026-01-01T00:00:00.000Z',
    });

    const dependents = [
      // 2 final dependents for taskHighFinal
      makeItem({
        id: 'dep-hf-1',
        repoId: 'r-dash',
        repoName: 'matrica-dashboard',
        number: 101,
        title: 'Dep HF 1',
        prerequisites: [makePrereq({ id: 'p1', label: 'hf', refNumber: 10, linkedItemId: 'high-final', status: 'open' })],
      }),
      makeItem({
        id: 'dep-hf-2',
        repoId: 'r-dash',
        repoName: 'matrica-dashboard',
        number: 102,
        title: 'Dep HF 2',
        prerequisites: [makePrereq({ id: 'p2', label: 'hf', refNumber: 10, linkedItemId: 'high-final', status: 'open' })],
      }),
      // 1 final + 2 still-waiting dependents for taskOneFinalManyTotal
      makeItem({
        id: 'dep-ofm-1',
        repoId: 'r-dash',
        repoName: 'matrica-dashboard',
        number: 103,
        title: 'Dep OFM 1 (final)',
        prerequisites: [makePrereq({ id: 'p3', label: 'ofm', refNumber: 11, linkedItemId: 'one-final-many-total', status: 'open' })],
      }),
      makeItem({
        id: 'dep-ofm-2',
        repoId: 'r-dash',
        repoName: 'matrica-dashboard',
        number: 104,
        title: 'Dep OFM 2 (still waiting)',
        prerequisites: [
          makePrereq({ id: 'p4a', label: 'ofm', refNumber: 11, linkedItemId: 'one-final-many-total', status: 'open' }),
          makePrereq({ id: 'p4b', label: 'other', refRepoName: 'matrica-infra', refNumber: 99, linkedItemId: 'other-open', status: 'open' }),
        ],
      }),
      makeItem({
        id: 'dep-ofm-3',
        repoId: 'r-dash',
        repoName: 'matrica-dashboard',
        number: 105,
        title: 'Dep OFM 3 (still waiting)',
        prerequisites: [
          makePrereq({ id: 'p5a', label: 'ofm', refNumber: 11, linkedItemId: 'one-final-many-total', status: 'open' }),
          makePrereq({ id: 'p5b', label: 'other', refRepoName: 'matrica-infra', refNumber: 99, linkedItemId: 'other-open', status: 'open' }),
        ],
      }),
      // 1 final dependent for taskOneFinalOneTotal
      makeItem({
        id: 'dep-ofo-1',
        repoId: 'r-dash',
        repoName: 'matrica-dashboard',
        number: 106,
        title: 'Dep OFO 1',
        prerequisites: [makePrereq({ id: 'p6', label: 'ofo', refNumber: 12, linkedItemId: 'one-final-one-total', status: 'open' })],
      }),
      // 2 still-waiting dependents for taskZeroFinalTwoTotal
      makeItem({
        id: 'dep-zf-1',
        repoId: 'r-dash',
        repoName: 'matrica-dashboard',
        number: 107,
        title: 'Dep ZF 1',
        prerequisites: [
          makePrereq({ id: 'p7a', label: 'zf', refNumber: 13, linkedItemId: 'zero-final-two-total', status: 'open' }),
          makePrereq({ id: 'p7b', label: 'other', refRepoName: 'matrica-infra', refNumber: 99, linkedItemId: 'other-open', status: 'open' }),
        ],
      }),
      makeItem({
        id: 'dep-zf-2',
        repoId: 'r-dash',
        repoName: 'matrica-dashboard',
        number: 108,
        title: 'Dep ZF 2',
        prerequisites: [
          makePrereq({ id: 'p8a', label: 'zf', refNumber: 13, linkedItemId: 'zero-final-two-total', status: 'open' }),
          makePrereq({ id: 'p8b', label: 'other', refRepoName: 'matrica-infra', refNumber: 99, linkedItemId: 'other-open', status: 'open' }),
        ],
      }),
    ];

    const allItems = [
      otherOpenBlocker,
      taskZeroImpactBug,
      taskZeroFinalTwoTotal,
      taskOneFinalOneTotal,
      taskOneFinalManyTotal,
      taskHighFinal,
      ...dependents,
    ];
    resolveCrossItemDependencies(allItems);
    const index = buildProjectPrioritizationIndex(allItems);

    const sorted = sortTrackedItemsByMode(
      [
        taskZeroImpactBug,
        taskZeroFinalTwoTotal,
        taskOneFinalOneTotal,
        taskOneFinalManyTotal,
        taskHighFinal,
      ],
      'team_impact',
      index,
    );

    assert.deepEqual(
      sorted.map((it) => it.id),
      [
        'high-final',
        'one-final-many-total',
        'one-final-one-total',
        'zero-final-two-total',
        'zero-impact-bug',
      ],
    );
  });

  it('orders identical priority and impact by oldest waiting duration first', () => {
    const newest = makeItem({
      id: 'wait-newest',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 20,
      title: 'Newest Waiting',
      priority: 'P1',
      waitingSince: '2026-01-05T14:00:00.000Z',
    });
    const middle = makeItem({
      id: 'wait-middle',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 21,
      title: 'Middle Waiting',
      priority: 'P1',
      waitingSince: '2026-01-04T09:00:00.000Z',
    });
    const oldest = makeItem({
      id: 'wait-oldest',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 22,
      title: 'Oldest Waiting',
      priority: 'P1',
      waitingSince: '2026-01-02T08:00:00.000Z',
    });

    const depNewest = makeItem({
      id: 'dep-n',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 200,
      title: 'Dep N',
      prerequisites: [makePrereq({ id: 'dn', label: 'n', refNumber: 20, linkedItemId: 'wait-newest', status: 'open' })],
    });
    const depMiddle = makeItem({
      id: 'dep-m',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 201,
      title: 'Dep M',
      prerequisites: [makePrereq({ id: 'dm', label: 'm', refNumber: 21, linkedItemId: 'wait-middle', status: 'open' })],
    });
    const depOldest = makeItem({
      id: 'dep-o',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 202,
      title: 'Dep O',
      prerequisites: [makePrereq({ id: 'do', label: 'o', refNumber: 22, linkedItemId: 'wait-oldest', status: 'open' })],
    });

    const allItems = [newest, middle, oldest, depNewest, depMiddle, depOldest];
    resolveCrossItemDependencies(allItems);
    const index = buildProjectPrioritizationIndex(allItems);

    const sorted = sortTrackedItemsByMode([newest, middle, oldest], 'team_impact', index);
    assert.deepEqual(
      sorted.map((it) => it.id),
      ['wait-oldest', 'wait-middle', 'wait-newest'],
    );
  });

  it('handles missing, stale, incomplete, truncated, and unknown prerequisite data conservatively', () => {
    const cleanZeroPrereq = makeItem({
      id: 'clean-zero',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 1,
      title: 'Clean Zero Prereqs',
      prerequisites: [],
    });

    const unknownPrereq = makeItem({
      id: 'unknown-prereq',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 2,
      title: 'Unknown Prereq',
      prerequisites: [
        makePrereq({ id: 'u1', label: 'External #5', refRepoName: 'ext', refNumber: 5, status: 'unknown' }),
      ],
    });

    const unknownRelEntry = makeItem({
      id: 'unknown-rel',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 3,
      title: 'Zero Prereqs With Unknown Relationship Entry',
      prerequisites: [],
      relationships: [{ kind: 'unknown_relationship', resource: null, label: 'unclear ref' }],
    });

    const truncatedPrereq = makeItem({
      id: 'truncated-prereq',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 4,
      title: 'Truncated Prereq Counts',
      prerequisites: [],
      prerequisiteCounts: { total: 2, completed: 0, unresolved: 0, unknown: 2 },
    });

    const missingPrereqArray = makeItem({
      id: 'missing-array',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 5,
      title: 'Missing Prerequisites Field',
    });
    // Simulate malformed/partial payload missing prerequisites array
    (missingPrereqArray as unknown as { prerequisites?: unknown }).prerequisites = undefined;

    const openAndUnknown = makeItem({
      id: 'open-and-unknown',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 6,
      title: 'Confirmed Open Plus Unknown',
      prerequisites: [
        makePrereq({ id: 'ou-1', label: 'Open #1', refNumber: 1, linkedItemId: 'clean-zero', status: 'open' }),
        makePrereq({ id: 'ou-2', label: 'Unk #9', refRepoName: 'ext', refNumber: 9, status: 'unknown' }),
      ],
    });

    const allItems = [
      cleanZeroPrereq,
      unknownPrereq,
      unknownRelEntry,
      truncatedPrereq,
      missingPrereqArray,
      openAndUnknown,
    ];

    // 1. Fresh complete dataset
    const freshIndex = buildProjectPrioritizationIndex(allItems);
    assert.equal(matchesNoOpenPrerequisitesFilter(cleanZeroPrereq, freshIndex), true);
    assert.equal(matchesNoOpenPrerequisitesFilter(unknownPrereq, freshIndex), false);
    assert.equal(matchesNoOpenPrerequisitesFilter(unknownRelEntry, freshIndex), false);
    assert.equal(matchesNoOpenPrerequisitesFilter(truncatedPrereq, freshIndex), false);
    assert.equal(matchesNoOpenPrerequisitesFilter(missingPrereqArray, freshIndex), false);
    assert.equal(matchesNoOpenPrerequisitesFilter(openAndUnknown, freshIndex), false);

    // Known open + unknown must remain 'blocked', NOT promoted to 'uncertain'
    assert.equal(
      getItemActionabilityTier(openAndUnknown, freshIndex.assessmentByItemId.get(openAndUnknown.id)!),
      'blocked',
    );
    // Zero prereqs with unknown relationship / truncated / missing field must be 'uncertain', NOT 'actionable'
    assert.equal(
      getItemActionabilityTier(unknownRelEntry, freshIndex.assessmentByItemId.get(unknownRelEntry.id)!),
      'uncertain',
    );
    assert.equal(
      getItemActionabilityTier(truncatedPrereq, freshIndex.assessmentByItemId.get(truncatedPrereq.id)!),
      'uncertain',
    );
    assert.equal(
      getItemActionabilityTier(missingPrereqArray, freshIndex.assessmentByItemId.get(missingPrereqArray.id)!),
      'uncertain',
    );
    // cleanZeroPrereq has openAndUnknown as a dependent whose other prereq is unknown -> unknown impact MUST NOT count as confirmed final impact
    assert.equal(freshIndex.downstreamImpactByItemId.get(cleanZeroPrereq.id)!.finalPrerequisiteCount, 0);
    assert.equal(matchesFinalPrerequisiteFilter(cleanZeroPrereq, freshIndex), false);

    // 2. Stale dataset: zero known prerequisites must NOT be assumed ready/complete
    const staleIndex = buildProjectPrioritizationIndex(allItems, { isStale: true });
    assert.equal(
      getItemActionabilityTier(cleanZeroPrereq, staleIndex.assessmentByItemId.get(cleanZeroPrereq.id)!),
      'uncertain',
    );
    assert.equal(matchesNoOpenPrerequisitesFilter(cleanZeroPrereq, staleIndex), false);

    // 3. Incomplete blockedBy enrichment: zero known prerequisites must NOT be assumed ready/complete
    const incompleteIndex = buildProjectPrioritizationIndex(allItems, {
      enrichmentStatus: {
        externalRefsTotal: 0,
        externalRefsResolved: 0,
        externalRefsUnresolved: 0,
        externalRefsIncomplete: false,
        blockedByIncomplete: true,
      },
    });
    assert.equal(
      getItemActionabilityTier(cleanZeroPrereq, incompleteIndex.assessmentByItemId.get(cleanZeroPrereq.id)!),
      'uncertain',
    );
    assert.equal(matchesNoOpenPrerequisitesFilter(cleanZeroPrereq, incompleteIndex), false);
  });

  it('keeps independently actionable reviews and responses actionable even when parent issue has blockers', () => {
    const reviewer = makePerson('u-rev', 'سارا', 'sara');
    const dev = makePerson('u-dev', 'علی', 'ali');

    const openBlocker = makeItem({
      id: 'open-blocker',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 1,
      title: 'Parent Blocker',
      priority: 'P2',
    });

    const pendingReviewWithBlocker = makeItem({
      id: 'review-with-blocker',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 2,
      title: 'PR Needs Review Despite Blocker',
      priority: 'P1',
      pendingKind: 'code_review',
      pendingCategory: 'code_review',
      waitingOn: [reviewer],
      prerequisites: [
        makePrereq({ id: 'rb-1', label: openBlocker.title, refNumber: 1, linkedItemId: openBlocker.id, status: 'open' }),
      ],
      actions: [
        makeAction({
          id: 'act-rev',
          pendingKind: 'code_review',
          pendingCategory: 'code_review',
          actor: reviewer,
          waitingSince: '2026-01-03T10:00:00.000Z',
        }),
      ],
      waitingSince: '2026-01-03T10:00:00.000Z',
    });

    const mentionWithBlocker = makeItem({
      id: 'mention-with-blocker',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 3,
      title: 'Mention Needs Reply Despite Blocker',
      priority: 'P1',
      pendingKind: 'mentioned_awaiting_response',
      pendingCategory: 'implementation',
      waitingOn: [dev],
      prerequisites: [
        makePrereq({ id: 'mb-1', label: openBlocker.title, refNumber: 1, linkedItemId: openBlocker.id, status: 'open' }),
      ],
      waitingSince: '2026-01-04T10:00:00.000Z',
    });

    // Dual-actor issue: Reviewer has an independent code_review action while Dev has a blocked implementation action
    const dualActorIssue = makeItem({
      id: 'dual-actor',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 4,
      title: 'Dual Actor Blocked Issue With Open PR Review',
      priority: 'P1',
      pendingKind: 'code_review',
      pendingCategory: 'code_review',
      waitingOn: [reviewer, dev],
      prerequisites: [
        makePrereq({ id: 'da-1', label: openBlocker.title, refNumber: 1, linkedItemId: openBlocker.id, status: 'open' }),
      ],
      actions: [
        makeAction({
          id: 'da-rev',
          pendingKind: 'code_review',
          pendingCategory: 'code_review',
          actor: reviewer,
          waitingSince: '2026-01-05T08:00:00.000Z',
        }),
        makeAction({
          id: 'da-impl',
          pendingKind: 'implementation',
          pendingCategory: 'implementation',
          actor: dev,
          waitingSince: '2026-01-01T08:00:00.000Z',
        }),
      ],
    });

    const readyToMergeBlocked = makeItem({
      id: 'merge-blocked',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 5,
      title: 'Ready To Merge Still Waiting On Base Prereq',
      priority: 'P0',
      pendingKind: 'ready_to_merge',
      pendingCategory: 'code_review',
      prerequisites: [
        makePrereq({ id: 'rm-1', label: openBlocker.title, refNumber: 1, linkedItemId: openBlocker.id, status: 'open' }),
      ],
    });

    const blockedImpl = makeItem({
      id: 'blocked-impl',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 6,
      title: 'Blocked Implementation Task',
      priority: 'P0',
      pendingKind: 'implementation',
      prerequisites: [
        makePrereq({ id: 'bi-1', label: openBlocker.title, refNumber: 1, linkedItemId: openBlocker.id, status: 'open' }),
      ],
    });

    const allItems = [
      openBlocker,
      pendingReviewWithBlocker,
      mentionWithBlocker,
      dualActorIssue,
      readyToMergeBlocked,
      blockedImpl,
    ];
    resolveCrossItemDependencies(allItems);
    const index = buildProjectPrioritizationIndex(allItems);

    // Pending review and mention remain actionable despite open blockers
    assert.equal(
      getItemActionabilityTier(
        pendingReviewWithBlocker,
        index.assessmentByItemId.get(pendingReviewWithBlocker.id)!,
      ),
      'actionable',
    );
    assert.equal(
      getItemActionabilityTier(
        mentionWithBlocker,
        index.assessmentByItemId.get(mentionWithBlocker.id)!,
      ),
      'actionable',
    );
    // Ready-to-merge and blocked implementation remain blocked by open prerequisites
    assert.equal(
      getItemActionabilityTier(
        readyToMergeBlocked,
        index.assessmentByItemId.get(readyToMergeBlocked.id)!,
      ),
      'blocked',
    );
    assert.equal(
      getItemActionabilityTier(blockedImpl, index.assessmentByItemId.get(blockedImpl.id)!),
      'blocked',
    );

    // Per-actor check on dual-actor issue: actionable for reviewer, blocked for developer
    const dualAssessment = index.assessmentByItemId.get(dualActorIssue.id)!;
    assert.equal(getItemActionabilityTier(dualActorIssue, dualAssessment, reviewer.id), 'actionable');
    assert.equal(getItemActionabilityTier(dualActorIssue, dualAssessment, dev.id), 'blocked');

    // Globally, pendingReviewWithBlocker & mentionWithBlocker rank BEFORE P0 blockedImpl
    const sorted = sortTrackedItemsByMode(
      [blockedImpl, readyToMergeBlocked, mentionWithBlocker, pendingReviewWithBlocker],
      'team_impact',
      index,
    );
    assert.deepEqual(
      sorted.map((it) => it.id),
      ['review-with-blocker', 'mention-with-blocker', 'merge-blocked', 'blocked-impl'],
    );

    // Filter A ("بدون پیش‌نیاز باز") still strictly excludes items that have open prerequisites
    assert.equal(matchesNoOpenPrerequisitesFilter(pendingReviewWithBlocker, index), false);
    assert.equal(matchesNoOpenPrerequisitesFilter(mentionWithBlocker, index), false);
  });

  it('supports combined dependency filters and preserves underlying dependency/impact metrics under repo and member filters', () => {
    const alice = makePerson('u-alice', 'آلیس', 'alice');
    const bob = makePerson('u-bob', 'بابک', 'bob');

    // A: in matrica-control (Alice), NO open prereqs, IS final prerequisite for cross-repo D (in matrica-dashboard)
    const itemA = makeItem({
      id: 'item-A',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 10,
      title: 'Core API (No Open Prereqs + Final Prereq)',
      waitingOn: [alice],
    });

    // B: in matrica-control (Alice), HAS open prereq (itemA), AND IS final prerequisite for E (in matrica-gateway)
    const itemB = makeItem({
      id: 'item-B',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 11,
      title: 'Mid-Chain Task (Blocked + Final Prereq)',
      waitingOn: [alice],
      prerequisites: [
        makePrereq({ id: 'ba', label: itemA.title, refNumber: 10, linkedItemId: itemA.id, status: 'open' }),
      ],
    });

    // C: in matrica-control (Bob), NO open prereqs, ZERO dependents
    const itemC = makeItem({
      id: 'item-C',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 12,
      title: 'Standalone Task (No Open Prereqs + No Dependents)',
      waitingOn: [bob],
    });

    // D: in matrica-dashboard (Bob), depends ONLY on A -> makes A final prerequisite across repos
    const itemD = makeItem({
      id: 'item-D',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 20,
      title: 'Dashboard Consumer Of A',
      waitingOn: [bob],
      prerequisites: [
        makePrereq({ id: 'da', label: itemA.title, refRepoName: 'matrica-control', refNumber: 10, linkedItemId: itemA.id, status: 'open' }),
      ],
    });

    // E: in matrica-gateway (Bob), depends ONLY on B -> makes B final prerequisite across repos
    const itemE = makeItem({
      id: 'item-E',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 30,
      title: 'Gateway Consumer Of B',
      waitingOn: [bob],
      prerequisites: [
        makePrereq({ id: 'eb', label: itemB.title, refRepoName: 'matrica-control', refNumber: 11, linkedItemId: itemB.id, status: 'open' }),
      ],
    });

    // Completed item with dependents (must never match Filter B)
    const completedItem = makeItem({
      id: 'item-done',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 13,
      title: 'Already Done',
      pendingKind: 'completed',
      pendingCategory: 'completed',
    });

    const fullDataset = [itemA, itemB, itemC, itemD, itemE, completedItem];
    resolveCrossItemDependencies(fullDataset);

    // Precompute index on COMPLETE dataset BEFORE applying UI filters
    const fullImpactMap = computeProjectDownstreamImpact(fullDataset);
    const index = buildProjectPrioritizationIndex(fullDataset, {}, fullImpactMap);

    // Filter A only ("بدون پیش‌نیاز باز")
    const onlyNoOpen = fullDataset.filter(
      (it) =>
        it.pendingKind !== 'completed' &&
        matchesDependencyFilters(it, { noOpenPrerequisites: true, onlyFinalPrerequisite: false }, index),
    );
    assert.deepEqual(
      onlyNoOpen.map((it) => it.id).sort(),
      ['item-A', 'item-C'],
    );

    // Filter B only ("آخرین پیش‌نیاز سایر کارها")
    const onlyFinal = fullDataset.filter((it) =>
      matchesDependencyFilters(it, { noOpenPrerequisites: false, onlyFinalPrerequisite: true }, index),
    );
    assert.deepEqual(
      onlyFinal.map((it) => it.id).sort(),
      ['item-A', 'item-B'],
    );
    assert.equal(matchesFinalPrerequisiteFilter(completedItem, index), false);

    // Combined Filter A + Filter B
    const bothFilters = fullDataset.filter((it) =>
      matchesDependencyFilters(it, { noOpenPrerequisites: true, onlyFinalPrerequisite: true }, index),
    );
    assert.deepEqual(
      bothFilters.map((it) => it.id),
      ['item-A'],
    );

    // Combine with Repository filter (only matrica-control) AND Member filter (only Alice):
    // Even though D (matrica-dashboard) and E (matrica-gateway) are filtered out of the UI,
    // itemA and itemB MUST retain their exact full-dataset impact counts!
    const repoAndAliceFinal = fullDataset.filter(
      (it) =>
        it.repoId === 'r-ctrl' &&
        it.waitingOn.some((p) => p.id === alice.id) &&
        matchesDependencyFilters(it, { noOpenPrerequisites: false, onlyFinalPrerequisite: true }, index),
    );
    assert.deepEqual(
      repoAndAliceFinal.map((it) => it.id),
      ['item-A', 'item-B'],
    );
    assert.equal(
      index.downstreamImpactByItemId.get('item-A')!.finalPrerequisiteCount,
      2,
      'item-A is the sole prerequisite for both item-B (same repo) and item-D (cross-repo)',
    );
    assert.equal(
      index.downstreamImpactByItemId.get('item-B')!.finalPrerequisiteCount,
      1,
      'item-B is the sole prerequisite for cross-repo item-E',
    );

    // Combine Repo (matrica-control) + Member (Alice) + BOTH dependency filters -> strictly item-A
    const repoAliceBoth = fullDataset.filter(
      (it) =>
        it.repoId === 'r-ctrl' &&
        it.waitingOn.some((p) => p.id === alice.id) &&
        matchesDependencyFilters(it, { noOpenPrerequisites: true, onlyFinalPrerequisite: true }, index),
    );
    assert.deepEqual(
      repoAliceBoth.map((it) => it.id),
      ['item-A'],
    );
  });

  it('produces completely stable ordering across refreshes regardless of input order using canonical identifier tie-breaker', () => {
    const sharedWaiting = '2026-01-05T10:00:00.000Z';
    const item1 = makeItem({
      id: 'z-random-id',
      repoId: 'r-a',
      repoName: 'alpha-repo',
      number: 5,
      title: 'Alpha #5',
      priority: 'P1',
      waitingSince: sharedWaiting,
    });
    const item2 = makeItem({
      id: 'a-random-id',
      repoId: 'r-a',
      repoName: 'alpha-repo',
      number: 12,
      title: 'Alpha #12',
      priority: 'P1',
      waitingSince: sharedWaiting,
    });
    const item3 = makeItem({
      id: 'm-random-id',
      repoId: 'r-b',
      repoName: 'beta-repo',
      number: 1,
      title: 'Beta #1',
      priority: 'P1',
      waitingSince: sharedWaiting,
    });

    const permutations = [
      [item1, item2, item3],
      [item3, item2, item1],
      [item2, item3, item1],
      [item3, item1, item2],
    ];

    const baselineIndex = buildProjectPrioritizationIndex(permutations[0]);
    const baselineOrder = sortTrackedItemsByMode(permutations[0], 'team_impact', baselineIndex).map(
      (it) => it.id,
    );

    for (const perm of permutations) {
      const idx = buildProjectPrioritizationIndex(perm);
      const order = sortTrackedItemsByMode(perm, 'team_impact', idx).map((it) => it.id);
      assert.deepEqual(order, baselineOrder);
    }

    // Verify canonical ordering: matrica-org/alpha-repo:issue:12 < matrica-org/alpha-repo:issue:5 < matrica-org/beta-repo:issue:1
    // (lexicographical canonical key comparison is deterministic and independent of internal IDs)
    assert.equal(compareItemsByTeamImpact(item2, item1, baselineIndex) < 0, true);
    assert.equal(compareItemsByTeamImpact(item1, item3, baselineIndex) < 0, true);
  });

  it('preserves existing default sorting (oldest_waiting) and legacy sort modes unchanged', () => {
    const defaultUrlState = readUrlFilterState();
    assert.equal(defaultUrlState.sortMode, 'oldest_waiting');
    assert.equal(defaultUrlState.noOpenPrerequisites, false);
    assert.equal(defaultUrlState.onlyFinalPrerequisite, false);

    const newerHighPriority = makeItem({
      id: 'newer-p0',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 1,
      title: 'Newer P0',
      priority: 'P0',
      waitingSince: '2026-01-05T12:00:00.000Z',
      updatedAt: '2026-01-06T12:00:00.000Z',
    });
    const olderLowPriority = makeItem({
      id: 'older-p2',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 2,
      title: 'Older P2',
      priority: 'P2',
      waitingSince: '2026-01-01T12:00:00.000Z',
      updatedAt: '2026-01-02T12:00:00.000Z',
    });
    const completedOldest = makeItem({
      id: 'done-oldest',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 3,
      title: 'Completed Oldest',
      pendingKind: 'completed',
      pendingCategory: 'completed',
      waitingSince: '2025-12-01T00:00:00.000Z',
      updatedAt: '2026-01-07T00:00:00.000Z',
    });

    const allItems = [newerHighPriority, olderLowPriority, completedOldest];
    const index = buildProjectPrioritizationIndex(allItems);

    // Default oldest_waiting: oldest pending first, completed always last
    assert.deepEqual(
      sortTrackedItemsByMode(allItems, 'oldest_waiting', index).map((it) => it.id),
      ['older-p2', 'newer-p0', 'done-oldest'],
    );

    // Legacy priority sort: P0 first, completed always last
    assert.deepEqual(
      sortTrackedItemsByMode(allItems, 'priority', index).map((it) => it.id),
      ['newer-p0', 'older-p2', 'done-oldest'],
    );

    // Legacy recent_updated sort: most recently updated active first, completed always last
    assert.deepEqual(
      sortTrackedItemsByMode(allItems, 'recent_updated', index).map((it) => it.id),
      ['newer-p0', 'older-p2', 'done-oldest'],
    );

    // Legacy repo sort: alphabetical repoName, completed always last
    assert.deepEqual(
      sortTrackedItemsByMode([olderLowPriority, newerHighPriority, completedOldest], 'repo', index).map(
        (it) => it.id,
      ),
      ['newer-p0', 'older-p2', 'done-oldest'],
    );
  });

  it('handles completed issues consistently: always last under team_impact, zero potential impact, excluded from final-prereq filter', () => {
    const activeLowPrio = makeItem({
      id: 'active-low',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 1,
      title: 'Active Low Priority Blocked',
      priority: null,
      pendingKind: 'blocked',
      waitingSince: '2026-01-06T00:00:00.000Z',
    });
    const completedP0 = makeItem({
      id: 'completed-p0',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 2,
      title: 'Completed P0',
      priority: 'P0',
      pendingKind: 'completed',
      pendingCategory: 'completed',
      waitingSince: '2026-01-01T00:00:00.000Z',
    });
    const completedP1 = makeItem({
      id: 'completed-p1',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 3,
      title: 'Completed P1',
      priority: 'P1',
      pendingKind: 'completed',
      pendingCategory: 'completed',
      waitingSince: '2026-01-01T00:00:00.000Z',
    });

    const allItems = [completedP1, completedP0, activeLowPrio];
    const index = buildProjectPrioritizationIndex(allItems);

    const sorted = sortTrackedItemsByMode(allItems, 'team_impact', index);
    assert.deepEqual(
      sorted.map((it) => it.id),
      ['active-low', 'completed-p0', 'completed-p1'],
    );
    assert.equal(matchesFinalPrerequisiteFilter(completedP0, index), false);
    assert.equal(matchesNoOpenPrerequisitesFilter(completedP0, index), true);
  });
});

describe('Phase 4 UI integration — grouping preservation, table consistency, and Persian explainability', () => {
  it('preserves team grouping, pinned user, repo grouping, table order, and renders Persian sort/filter labels cleanly', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { tsImport } = await import('tsx/esm/api');

    const { PersonQueueView } = (await tsImport(
      '../src/components/PersonQueueView.tsx',
      import.meta.url,
    )) as typeof import('../src/components/PersonQueueView.tsx');
    const { RepoMatrixView } = (await tsImport(
      '../src/components/RepoMatrixView.tsx',
      import.meta.url,
    )) as typeof import('../src/components/RepoMatrixView.tsx');
    const { AllItemsTableView } = (await tsImport(
      '../src/components/AllItemsTableView.tsx',
      import.meta.url,
    )) as typeof import('../src/components/AllItemsTableView.tsx');
    const { DashboardSidebarContent } = (await tsImport(
      '../src/components/DashboardSidebar.tsx',
      import.meta.url,
    )) as typeof import('../src/components/DashboardSidebar.tsx');

    const pinnedUser = makePerson('u-me', 'رضا', 'reza');
    const otherUser = makePerson('u-other', 'مریم', 'maryam');

    const blocker = makeItem({
      id: 'ui-blocker',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 1,
      title: 'کار مسدودکننده اصلی',
      priority: 'P1',
      waitingOn: [pinnedUser],
    });
    const highImpact = makeItem({
      id: 'ui-high-impact',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 2,
      title: 'کار اثرگذار بدون پیش‌نیاز',
      priority: 'P1',
      waitingOn: [otherUser],
      waitingSince: '2026-01-05T12:00:00.000Z',
    });
    const zeroImpact = makeItem({
      id: 'ui-zero-impact',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 3,
      title: 'کار معمولی بدون وابسته',
      priority: 'P1',
      waitingOn: [otherUser],
      waitingSince: '2026-01-01T12:00:00.000Z',
    });
    const depOfHigh = makeItem({
      id: 'ui-dep-high',
      repoId: 'r-dash',
      repoName: 'matrica-dashboard',
      number: 20,
      title: 'کار وابسته به کار اثرگذار',
      priority: 'P1',
      waitingOn: [otherUser],
      prerequisites: [
        makePrereq({
          id: 'p-dh',
          label: highImpact.title,
          refRepoName: 'matrica-control',
          refNumber: 2,
          linkedItemId: highImpact.id,
          status: 'open',
        }),
      ],
    });

    const allItems = [zeroImpact, highImpact, depOfHigh, blocker];
    resolveCrossItemDependencies(allItems);
    const itemsById = new Map(allItems.map((it) => [it.id, it]));
    const index = buildProjectPrioritizationIndex(allItems);
    const sorted = sortTrackedItemsByMode(allItems, 'team_impact', index);
    const shortRepoNames = new Map([
      ['matrica-control', 'Control'],
      ['matrica-dashboard', 'Dashboard'],
    ]);

    // 1. PersonQueueView: pinned user stays first; within Maryam's group, highImpact precedes zeroImpact precedes blocked depOfHigh
    const personHtml = renderToStaticMarkup(
      React.createElement(PersonQueueView, {
        items: sorted,
        allPendingItems: allItems,
        itemsById,
        downstreamImpactByItemId: index.downstreamImpactByItemId,
        prioritizationIndex: index,
        sortMode: 'team_impact',
        shortRepoNames,
        density: 'detailed',
        currentMeId: pinnedUser.id,
        collapsedGroups: new Set<string>(),
        onToggleGroup: () => {},
        onSelectItem: () => {},
        onToggleFocusPerson: () => {},
        onViewPersonWaitingFor: () => {},
        selectedPersonId: null,
      }),
    );
    assert.ok(
      personHtml.indexOf('رضا') < personHtml.indexOf('مریم'),
      'Pinned user must remain first in team member grouping',
    );
    assert.ok(
      personHtml.indexOf('کار اثرگذار بدون پیش‌نیاز') <
        personHtml.indexOf('کار معمولی بدون وابسته'),
      'Higher impact actionable task must appear before zero-impact task of equal priority within the same owner group',
    );
    assert.ok(
      personHtml.indexOf('کار معمولی بدون وابسته') <
        personHtml.indexOf('کار وابسته به کار اثرگذار'),
      'Actionable task must appear before blocked task within the same owner group',
    );

    // 2. RepoMatrixView: preserves repository grouping and applies team_impact sorting inside each repository
    const repos: ProjectRepo[] = [
      {
        id: 'r-ctrl',
        name: 'matrica-control',
        url: 'https://github.com/matrica-org/matrica-control',
        description: null,
        primaryLanguage: null,
        pendingCount: 3,
        implementationCount: 3,
        reviewCount: 0,
        unassignedCount: 0,
        backlogCount: 0,
        completedCount: 0,
      },
      {
        id: 'r-dash',
        name: 'matrica-dashboard',
        url: 'https://github.com/matrica-org/matrica-dashboard',
        description: null,
        primaryLanguage: null,
        pendingCount: 1,
        implementationCount: 1,
        reviewCount: 0,
        unassignedCount: 0,
        backlogCount: 0,
        completedCount: 0,
      },
    ];
    const repoHtml = renderToStaticMarkup(
      React.createElement(RepoMatrixView, {
        repositories: repos,
        shortRepoNames,
        items: sorted,
        itemsById,
        downstreamImpactByItemId: index.downstreamImpactByItemId,
        density: 'detailed',
        collapsedGroups: new Set<string>(),
        onToggleGroup: () => {},
        onSelectItem: () => {},
        onSelectRepo: () => {},
      }),
    );
    assert.ok(
      repoHtml.indexOf('کار اثرگذار بدون پیش‌نیاز') <
        repoHtml.indexOf('کار معمولی بدون وابسته'),
      'Impact sorting must apply inside repository groups',
    );

    // 3. AllItemsTableView: applies team_impact sorting consistently
    const tableHtml = renderToStaticMarkup(
      React.createElement(AllItemsTableView, {
        items: sorted,
        itemsById,
        downstreamImpactByItemId: index.downstreamImpactByItemId,
        sortMode: 'team_impact',
        shortRepoNames,
        density: 'detailed',
        onSelectItem: () => {},
      }),
    );
    assert.ok(
      tableHtml.indexOf('کار اثرگذار بدون پیش‌نیاز') <
        tableHtml.indexOf('کار معمولی بدون وابسته'),
      'Complete table must reflect team_impact sorting order',
    );
    assert.ok(
      tableHtml.indexOf('کار معمولی بدون وابسته') <
        tableHtml.indexOf('کار وابسته به کار اثرگذار'),
      'Complete table must place actionable tasks before blocked tasks',
    );

    // 4. Mobile drawer controls render new Persian sort option, explanation, and both dependency filters
    const mobileSidebarHtml = renderToStaticMarkup(
      React.createElement(DashboardSidebarContent, {
        repositories: repos,
        shortRepoNames,
        totalActivePending: 4,
        peopleRoster: [],
        selectedRepoId: null,
        selectedPersonId: null,
        currentMeId: null,
        onSelectRepo: () => {},
        onSelectPerson: () => {},
        onChangeCurrentMe: () => {},
        showMobileControls: true,
        priorityFilter: 'all',
        onChangePriorityFilter: () => {},
        sortMode: 'team_impact',
        onChangeSortMode: () => {},
        filterNoOpenPrereqs: true,
        onToggleFilterNoOpenPrereqs: () => {},
        filterFinalPrereq: true,
        onToggleFilterFinalPrereq: () => {},
      }),
    );
    assert.ok(mobileSidebarHtml.includes(TEAM_IMPACT_SORT_LABEL));
    assert.ok(mobileSidebarHtml.includes(TEAM_IMPACT_SORT_EXPLANATION));
    assert.ok(mobileSidebarHtml.includes(NO_OPEN_PREREQS_FILTER_LABEL));
    assert.ok(mobileSidebarHtml.includes(FINAL_PREREQ_FILTER_LABEL));
  });
});
