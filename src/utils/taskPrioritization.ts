import type {
  DownstreamImpactContext,
  DownstreamImpactSummary,
  PendingKind,
  TrackedItem,
} from '../types.ts';
import {
  computeProjectDownstreamImpact,
  getCanonicalItemKey,
} from './downstreamImpact.ts';
import { extractItemMeta, type SortMode } from './itemMeta.ts';

export const TEAM_IMPACT_SORT_LABEL = 'بیشترین تأثیر بر پیشرفت تیم';
export const TEAM_IMPACT_SORT_EXPLANATION =
  'ابتدا کارهای قابل اقدام، سپس اولویت، تأثیر بر تکمیل پیش‌نیازهای سایر کارها و مدت انتظار.';

export const NO_OPEN_PREREQS_FILTER_LABEL = 'بدون پیش‌نیاز باز';
export const FINAL_PREREQ_FILTER_LABEL = 'آخرین پیش‌نیاز سایر کارها';

export type ActionabilityTier = 'actionable' | 'uncertain' | 'blocked' | 'completed';

export const ACTIONABILITY_RANK: Readonly<Record<ActionabilityTier, number>> = {
  actionable: 0,
  uncertain: 1,
  blocked: 2,
  completed: 3,
};

/**
 * Workflow actions that can legitimately proceed independently even when
 * the parent issue still has unresolved or uncertain prerequisites
 * (e.g. reviewing an already-open PR, addressing review feedback/comments,
 * or answering a direct @mention).
 */
export const INDEPENDENTLY_ACTIONABLE_PENDING_KINDS: ReadonlySet<PendingKind> = new Set([
  'code_review',
  'unassigned_review',
  'changes_requested',
  'commented_awaiting_author',
  'mentioned_awaiting_response',
]);

export interface DependencyFilterState {
  noOpenPrerequisites: boolean;
  onlyFinalPrerequisite: boolean;
}

export interface ItemPrerequisiteAssessment {
  openPrerequisiteCount: number;
  unknownPrerequisiteCount: number;
  completedPrerequisiteCount: number;
  isDependencyInfoComplete: boolean;
  isBlockedByPrerequisitesOrWorkflow: boolean;
  hasNoOpenPrerequisites: boolean;
  hasIndependentAction: boolean;
  actionabilityTier: ActionabilityTier;
}

export interface ProjectPrioritizationIndex {
  itemsById: ReadonlyMap<string, TrackedItem>;
  downstreamImpactByItemId: ReadonlyMap<string, DownstreamImpactSummary>;
  assessmentByItemId: ReadonlyMap<string, ItemPrerequisiteAssessment>;
  context: DownstreamImpactContext;
}

export interface TeamImpactSortOptions {
  /** Optional person ID when sorting inside a specific team member's queue bucket. */
  actorId?: string | null;
}

function isSameRepoTarget(
  a: { owner?: string | null; repo?: string | null; number: number },
  b: { owner?: string | null; repo?: string | null; number: number },
): boolean {
  if (a.number !== b.number) return false;
  const repoA = (a.repo || '').trim().toLowerCase();
  const repoB = (b.repo || '').trim().toLowerCase();
  if (!repoA || !repoB || repoA !== repoB) return false;
  const ownerA = (a.owner || '').trim().toLowerCase();
  const ownerB = (b.owner || '').trim().toLowerCase();
  if (ownerA && ownerB && ownerA !== ownerB) return false;
  return true;
}

function parseWaitingTimestampMs(isoDate: string | null | undefined): number {
  if (!isoDate) return Number.POSITIVE_INFINITY;
  const ms = new Date(isoDate).getTime();
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

export function getEffectiveWaitingSince(
  item: TrackedItem,
  actorId?: string | null,
): string {
  if (actorId && item.actions && item.actions.length > 0) {
    const actorActions = item.actions.filter((a) => a.actor?.id === actorId);
    if (actorActions.length > 0) {
      let earliestIso = actorActions[0].waitingSince || item.waitingSince;
      let earliestMs = parseWaitingTimestampMs(earliestIso);
      for (const act of actorActions.slice(1)) {
        const candidateIso = act.waitingSince || item.waitingSince;
        const candidateMs = parseWaitingTimestampMs(candidateIso);
        if (candidateMs < earliestMs) {
          earliestMs = candidateMs;
          earliestIso = candidateIso;
        }
      }
      return earliestIso;
    }
  }
  return item.waitingSince;
}

export function hasIndependentActionForActor(
  item: TrackedItem,
  actorId?: string | null,
): boolean {
  if (item.pendingKind === 'completed') return false;

  if (actorId) {
    const actorActions = (item.actions ?? []).filter((a) => a.actor?.id === actorId);
    if (actorActions.length > 0) {
      return actorActions.some((a) => INDEPENDENTLY_ACTIONABLE_PENDING_KINDS.has(a.pendingKind));
    }
    return INDEPENDENTLY_ACTIONABLE_PENDING_KINDS.has(item.pendingKind);
  }

  return (
    INDEPENDENTLY_ACTIONABLE_PENDING_KINDS.has(item.pendingKind) ||
    (item.actions ?? []).some((a) => INDEPENDENTLY_ACTIONABLE_PENDING_KINDS.has(a.pendingKind))
  );
}

/**
 * Conservatively assesses an item's prerequisite completeness, blocking state,
 * Filter A eligibility, and baseline actionability tier using the complete
 * available project dataset (never affected by active UI filters).
 */
export function assessItemPrerequisites(
  item: TrackedItem,
  itemsById: ReadonlyMap<string, TrackedItem>,
  context: DownstreamImpactContext = {},
): ItemPrerequisiteAssessment {
  const hasMissingPrereqField = !Array.isArray(item.prerequisites);
  const rawPrereqs = hasMissingPrereqField ? [] : item.prerequisites;

  const ownLinkedPrIdentities = (item.linkedPrs ?? []).map((pr) => ({
    owner:
      pr.repoOwner ||
      ((pr.repoName || item.repoName).toLowerCase() === item.repoName.toLowerCase()
        ? item.repoOwner || null
        : null),
    repo: pr.repoName || item.repoName,
    number: pr.number,
  }));

  let openCount = 0;
  let unknownCount = 0;
  let completedCount = 0;
  let hasCircularPrereq = false;

  for (const prereq of rawPrereqs) {
    if (prereq.isCircular) {
      hasCircularPrereq = true;
    }

    // Skip defensive self-references and references to the item's own implementation PRs
    if (prereq.linkedItemId && prereq.linkedItemId === item.id) {
      continue;
    }
    if (prereq.refNumber != null && prereq.refRepoName) {
      const refOwner =
        prereq.refOwner ??
        (prereq.refRepoName.toLowerCase() === item.repoName.toLowerCase()
          ? item.repoOwner || null
          : null);
      if (
        item.number != null &&
        isSameRepoTarget(
          { owner: refOwner, repo: prereq.refRepoName, number: prereq.refNumber },
          { owner: item.repoOwner || null, repo: item.repoName, number: item.number },
        )
      ) {
        continue;
      }
      if (
        ownLinkedPrIdentities.some((lp) =>
          isSameRepoTarget(
            { owner: refOwner, repo: prereq.refRepoName!, number: prereq.refNumber! },
            lp,
          ),
        )
      ) {
        continue;
      }
    }

    const linkedItem = prereq.linkedItemId ? itemsById.get(prereq.linkedItemId) ?? null : null;

    let effectiveStatus: 'open' | 'done' | 'unknown';
    if (prereq.status === 'done') {
      effectiveStatus = 'done';
    } else if (prereq.status === 'open') {
      effectiveStatus = linkedItem?.pendingKind === 'completed' ? 'done' : 'open';
    } else {
      // Never optimistically upgrade unknown status to done/open
      effectiveStatus = 'unknown';
    }

    if (effectiveStatus === 'open') {
      openCount += 1;
    } else if (effectiveStatus === 'done') {
      completedCount += 1;
    } else {
      unknownCount += 1;
    }
  }

  const hasTruncatedPrereqs = Boolean(
    item.prerequisiteCounts && item.prerequisiteCounts.total > rawPrereqs.length,
  );
  if (hasTruncatedPrereqs && item.prerequisiteCounts) {
    openCount = Math.max(openCount, item.prerequisiteCounts.unresolved);
    unknownCount = Math.max(unknownCount, item.prerequisiteCounts.unknown);
    completedCount = Math.max(completedCount, item.prerequisiteCounts.completed);
  }

  const hasUnresolvedExternalWaiting = (item.externalWaitingOn ?? []).some((ext) => {
    if (ext.targetItemId) {
      const target = itemsById.get(ext.targetItemId);
      if (target && target.pendingKind === 'completed') return false;
    }
    return true;
  });

  const isWorkflowBlocked =
    item.pendingKind === 'blocked' || item.pendingKind === 'waiting_on_external';

  const isStale = Boolean(context.isStale);
  const isRelationshipsIncomplete = Boolean(
    context.enrichmentStatus?.blockedByIncomplete ||
      context.enrichmentStatus?.openIssuesIncomplete,
  );
  const hasUnknownRelationshipEntries = Boolean(
    item.relationships?.some((r) => r.kind === 'unknown_relationship'),
  );
  const hasCircularDependency =
    hasCircularPrereq || (item.dependencyCycles ?? []).length > 0;

  const isDependencyInfoComplete =
    !isStale &&
    !isRelationshipsIncomplete &&
    !hasMissingPrereqField &&
    !hasTruncatedPrereqs &&
    unknownCount === 0 &&
    !hasUnknownRelationshipEntries &&
    !hasCircularDependency;

  const isBlockedByPrerequisitesOrWorkflow =
    openCount > 0 || isWorkflowBlocked || hasUnresolvedExternalWaiting;

  // Filter A ("بدون پیش‌نیاز باز"): strictly requires complete dependency data
  // and zero unresolved or unknown prerequisites (and not workflow-blocked).
  const hasNoOpenPrerequisites =
    isDependencyInfoComplete &&
    openCount === 0 &&
    unknownCount === 0 &&
    !isWorkflowBlocked &&
    !hasUnresolvedExternalWaiting;

  const hasIndependentAction = hasIndependentActionForActor(item);

  let actionabilityTier: ActionabilityTier;
  if (item.pendingKind === 'completed') {
    actionabilityTier = 'completed';
  } else if (hasIndependentAction) {
    actionabilityTier = 'actionable';
  } else if (isBlockedByPrerequisitesOrWorkflow) {
    actionabilityTier = 'blocked';
  } else if (!isDependencyInfoComplete) {
    actionabilityTier = 'uncertain';
  } else {
    actionabilityTier = 'actionable';
  }

  return {
    openPrerequisiteCount: openCount,
    unknownPrerequisiteCount: unknownCount,
    completedPrerequisiteCount: completedCount,
    isDependencyInfoComplete,
    isBlockedByPrerequisitesOrWorkflow,
    hasNoOpenPrerequisites,
    hasIndependentAction,
    actionabilityTier,
  };
}

/**
 * Resolves the Actionability tier for an item, optionally scoped to a specific
 * team member (`actorId`) so independent review/response actions remain actionable
 * for the reviewer/respondent without masking blockers on another member's
 * implementation action.
 */
export function getItemActionabilityTier(
  item: TrackedItem,
  assessment: ItemPrerequisiteAssessment,
  actorId?: string | null,
): ActionabilityTier {
  if (item.pendingKind === 'completed') return 'completed';
  if (!actorId) return assessment.actionabilityTier;

  if (hasIndependentActionForActor(item, actorId)) {
    return 'actionable';
  }
  if (assessment.isBlockedByPrerequisitesOrWorkflow) {
    return 'blocked';
  }
  if (!assessment.isDependencyInfoComplete) {
    return 'uncertain';
  }
  return 'actionable';
}

/**
 * Precomputes both Phase 3 downstream impact and Phase 4 prerequisite/actionability
 * assessments across the COMPLETE available project dataset BEFORE any UI filters run.
 * Filtering must never alter these underlying dependency or impact metrics.
 */
export function buildProjectPrioritizationIndex(
  allItems: ReadonlyArray<TrackedItem>,
  context: DownstreamImpactContext = {},
  precomputedImpactMap?: ReadonlyMap<string, DownstreamImpactSummary>,
): ProjectPrioritizationIndex {
  const itemsById = new Map<string, TrackedItem>();
  for (const item of allItems) {
    itemsById.set(item.id, item);
  }

  const downstreamImpactByItemId =
    precomputedImpactMap ?? computeProjectDownstreamImpact(allItems, context);

  const assessmentByItemId = new Map<string, ItemPrerequisiteAssessment>();
  for (const item of allItems) {
    assessmentByItemId.set(item.id, assessItemPrerequisites(item, itemsById, context));
  }

  return {
    itemsById,
    downstreamImpactByItemId,
    assessmentByItemId,
    context,
  };
}

/**
 * Filter A ("بدون پیش‌نیاز باز"):
 * Includes tasks with no registered prerequisites or all prerequisites confirmed
 * completed, strictly when dependency information is sufficiently complete.
 * Excludes tasks with unknown, unresolved, or workflow-blocked prerequisites.
 */
export function matchesNoOpenPrerequisitesFilter(
  item: TrackedItem,
  index: ProjectPrioritizationIndex,
): boolean {
  const assessment =
    index.assessmentByItemId.get(item.id) ??
    assessItemPrerequisites(item, index.itemsById, index.context);
  return assessment.hasNoOpenPrerequisites;
}

/**
 * Filter B ("آخرین پیش‌نیاز سایر کارها"):
 * Includes non-completed tasks with at least one confirmed direct
 * final-prerequisite downstream impact calculated over the complete dataset.
 * Never treats unknown impact as confirmed impact.
 */
export function matchesFinalPrerequisiteFilter(
  item: TrackedItem,
  index: ProjectPrioritizationIndex,
): boolean {
  if (item.pendingKind === 'completed') return false;
  const impact = index.downstreamImpactByItemId.get(item.id);
  return Boolean(
    impact && !impact.isCurrentItemCompleted && impact.finalPrerequisiteCount > 0,
  );
}

/**
 * Evaluates both optional Phase 4 dependency filters together (logical AND).
 */
export function matchesDependencyFilters(
  item: TrackedItem,
  filters: DependencyFilterState,
  index: ProjectPrioritizationIndex,
): boolean {
  if (filters.noOpenPrerequisites && !matchesNoOpenPrerequisitesFilter(item, index)) {
    return false;
  }
  if (filters.onlyFinalPrerequisite && !matchesFinalPrerequisiteFilter(item, index)) {
    return false;
  }
  return true;
}

/**
 * Deterministic lexicographical comparator for "بیشترین تأثیر بر پیشرفت تیم":
 *
 * A. Actionability tier:
 *    0 = Actionable (satisfied prerequisites or independently actionable review/response)
 *    1 = Uncertain prerequisite information
 *    2 = Blocked by unresolved prerequisites or workflow status
 *    3 = Completed
 * B. Existing issue priority: P0 (0) < P1 (1) < P2 (2) < unassigned (99)
 * C. Confirmed direct impact: higher finalPrerequisiteCount first
 * D. Total direct unresolved dependents: higher totalUnresolvedDependents first
 * E. Waiting duration: oldest pending action first (ascending waitingSince timestamp)
 * F. Final tie-breaker: stable canonical resource identifier (ascending)
 *
 * No arbitrary weighted scores are used.
 */
export function compareItemsByTeamImpact(
  a: TrackedItem,
  b: TrackedItem,
  index: ProjectPrioritizationIndex,
  options: TeamImpactSortOptions = {},
): number {
  const actorId = options.actorId ?? null;
  const assessmentA =
    index.assessmentByItemId.get(a.id) ??
    assessItemPrerequisites(a, index.itemsById, index.context);
  const assessmentB =
    index.assessmentByItemId.get(b.id) ??
    assessItemPrerequisites(b, index.itemsById, index.context);

  // A. Actionability
  const rankA = ACTIONABILITY_RANK[getItemActionabilityTier(a, assessmentA, actorId)];
  const rankB = ACTIONABILITY_RANK[getItemActionabilityTier(b, assessmentB, actorId)];
  if (rankA !== rankB) {
    return rankA - rankB;
  }

  // B. Existing issue priority (P0 -> P1 -> P2 -> unassigned)
  const metaA = extractItemMeta(a);
  const metaB = extractItemMeta(b);
  if (metaA.priorityRank !== metaB.priorityRank) {
    return metaA.priorityRank - metaB.priorityRank;
  }

  // C. Confirmed direct impact (higher finalPrerequisiteCount first)
  const impactA = index.downstreamImpactByItemId.get(a.id);
  const impactB = index.downstreamImpactByItemId.get(b.id);
  const finalA = impactA && !impactA.isCurrentItemCompleted ? impactA.finalPrerequisiteCount : 0;
  const finalB = impactB && !impactB.isCurrentItemCompleted ? impactB.finalPrerequisiteCount : 0;
  if (finalA !== finalB) {
    return finalB - finalA;
  }

  // D. Total direct unresolved dependents (higher count first)
  const totalDepsA =
    impactA && !impactA.isCurrentItemCompleted ? impactA.totalUnresolvedDependents : 0;
  const totalDepsB =
    impactB && !impactB.isCurrentItemCompleted ? impactB.totalUnresolvedDependents : 0;
  if (totalDepsA !== totalDepsB) {
    return totalDepsB - totalDepsA;
  }

  // E. Waiting duration (oldest pending action first)
  const waitMsA = parseWaitingTimestampMs(getEffectiveWaitingSince(a, actorId));
  const waitMsB = parseWaitingTimestampMs(getEffectiveWaitingSince(b, actorId));
  if (waitMsA !== waitMsB) {
    return waitMsA - waitMsB;
  }

  // F. Stable canonical identifier tie-breaker
  const keyA = getCanonicalItemKey(a);
  const keyB = getCanonicalItemKey(b);
  if (keyA !== keyB) {
    return keyA < keyB ? -1 : 1;
  }
  if (a.id !== b.id) {
    return a.id < b.id ? -1 : 1;
  }
  return 0;
}

/**
 * Unified comparator supporting all existing Matrica Progress sort modes
 * plus Phase 4 'team_impact'. Existing default ('oldest_waiting') and
 * other legacy modes remain unchanged.
 */
export function sortTrackedItemsByMode(
  items: ReadonlyArray<TrackedItem>,
  sortMode: SortMode,
  prioritizationIndex: ProjectPrioritizationIndex,
  options: TeamImpactSortOptions = {},
): TrackedItem[] {
  return [...items].sort((a, b) => {
    if (a.pendingKind === 'completed' && b.pendingKind !== 'completed') return 1;
    if (a.pendingKind !== 'completed' && b.pendingKind === 'completed') return -1;

    if (sortMode === 'team_impact') {
      return compareItemsByTeamImpact(a, b, prioritizationIndex, options);
    }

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
  });
}
