import type {
  DependentItemRef,
  DownstreamDependentImpact,
  DownstreamImpactCategory,
  DownstreamImpactContext,
  DownstreamImpactSummary,
  DownstreamImpactUncertaintyCode,
  GitHubResourceType,
  TaskPrerequisite,
  TrackedItem,
} from '../types.ts';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'] as const;

function toPersianCount(value: number): string {
  return String(value).replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)] ?? digit);
}

function normalizeResourceType(
  kind: 'issue' | 'pull_request' | 'draft' | 'unknown' | 'text',
): GitHubResourceType {
  if (kind === 'issue' || kind === 'pull_request') return kind;
  return 'unknown';
}

function buildCanonicalKey(params: {
  owner?: string | null;
  repo?: string | null;
  resourceType: GitHubResourceType;
  number: number;
}): string {
  const ownerPart = (params.owner || '').trim().toLowerCase() || '_';
  const repoPart = (params.repo || '').trim().toLowerCase() || '_';
  return `${ownerPart}/${repoPart}:${params.resourceType}:${params.number}`;
}

export function getCanonicalItemKey(
  item: Pick<TrackedItem, 'id' | 'kind' | 'number' | 'repoOwner' | 'repoName'>,
): string {
  if (item.number == null) return `id:${item.id}`;
  return buildCanonicalKey({
    owner: item.repoOwner || null,
    repo: item.repoName,
    resourceType: normalizeResourceType(item.kind),
    number: item.number,
  });
}

function getCanonicalDependentRefKey(dep: DependentItemRef): string {
  if (dep.canonicalKey && dep.canonicalKey.trim()) {
    return dep.canonicalKey.trim().toLowerCase();
  }
  if (dep.number != null && dep.repoName) {
    return buildCanonicalKey({
      owner: dep.owner || null,
      repo: dep.repoName,
      resourceType: normalizeResourceType(dep.kind),
      number: dep.number,
    });
  }
  return `id:${dep.id}`;
}

function normalizeRepoNumKeys(
  owner: string | null | undefined,
  repo: string | null | undefined,
  number: number | null | undefined,
): { full: string | null; short: string | null } {
  if (number == null || !repo) return { full: null, short: null };
  const repoLower = repo.trim().toLowerCase();
  const ownerLower = (owner || '').trim().toLowerCase();
  if (!repoLower) return { full: null, short: null };
  return {
    full: ownerLower ? `${ownerLower}/${repoLower}#${number}` : null,
    short: `${repoLower}#${number}`,
  };
}

function parseCanonicalKeyParts(canonicalKey: string | null | undefined): {
  owner: string | null;
  repo: string | null;
  resourceType: GitHubResourceType;
  number: number | null;
} | null {
  if (!canonicalKey) return null;
  const match = /^([^/]+)\/([^:]+):(issue|pull_request|unknown):(\d+)$/i.exec(
    canonicalKey.trim(),
  );
  if (!match) return null;
  const owner = match[1] === '_' ? null : match[1].toLowerCase();
  const repo = match[2] === '_' ? null : match[2].toLowerCase();
  const resourceType = match[3].toLowerCase() as GitHubResourceType;
  const number = Number.parseInt(match[4], 10);
  if (!Number.isFinite(number)) return null;
  return { owner, repo, resourceType, number };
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

interface NormalizedPrerequisiteUnit {
  unitKey: string;
  resolvedItemId: string | null;
  status: 'open' | 'done' | 'unknown';
  isCircular: boolean;
}

interface IndexedProjectGraph {
  itemsById: Map<string, TrackedItem>;
  itemByCanonicalKey: Map<string, TrackedItem>;
  itemByFullRepoNum: Map<string, TrackedItem>;
  itemByShortRepoNum: Map<string, TrackedItem>;
  owningIssueByPrFullKey: Map<string, TrackedItem>;
  owningIssueByPrShortKey: Map<string, TrackedItem>;
  owningIssueByPrItemId: Map<string, TrackedItem>;
  ambiguousRepoNames: Set<string>;
  normalizedUnitsByItemId: Map<string, NormalizedPrerequisiteUnit[]>;
  openPrereqAdj: Map<string, Set<string>>;
}

function buildIndexedProjectGraph(allItems: ReadonlyArray<TrackedItem>): IndexedProjectGraph {
  const itemsById = new Map<string, TrackedItem>();
  const itemByCanonicalKey = new Map<string, TrackedItem>();
  const itemByFullRepoNum = new Map<string, TrackedItem>();
  const itemByShortRepoNum = new Map<string, TrackedItem>();
  const owningIssueByPrFullKey = new Map<string, TrackedItem>();
  const owningIssueByPrShortKey = new Map<string, TrackedItem>();
  const owningIssueByPrItemId = new Map<string, TrackedItem>();

  // Detect repo names shared by multiple distinct owners so ownerless lookups never collide.
  const ownersByRepoName = new Map<string, Set<string>>();
  for (const item of allItems) {
    const repoLower = (item.repoName || '').trim().toLowerCase();
    const ownerLower = (item.repoOwner || '').trim().toLowerCase();
    if (repoLower && ownerLower) {
      let set = ownersByRepoName.get(repoLower);
      if (!set) {
        set = new Set<string>();
        ownersByRepoName.set(repoLower, set);
      }
      set.add(ownerLower);
    }
    for (const pr of item.linkedPrs ?? []) {
      const prRepo = (pr.repoName || item.repoName || '').trim().toLowerCase();
      const prOwner = (pr.repoOwner || item.repoOwner || '').trim().toLowerCase();
      if (prRepo && prOwner) {
        let set = ownersByRepoName.get(prRepo);
        if (!set) {
          set = new Set<string>();
          ownersByRepoName.set(prRepo, set);
        }
        set.add(prOwner);
      }
    }
  }

  const ambiguousRepoNames = new Set<string>();
  for (const [repoLower, owners] of ownersByRepoName.entries()) {
    if (owners.size > 1) ambiguousRepoNames.add(repoLower);
  }

  // First pass: index tracked items by ID and canonical identity
  for (const item of allItems) {
    itemsById.set(item.id, item);
    const canonicalKey = getCanonicalItemKey(item);
    if (!itemByCanonicalKey.has(canonicalKey)) {
      itemByCanonicalKey.set(canonicalKey, item);
    }
    const keys = normalizeRepoNumKeys(item.repoOwner, item.repoName, item.number);
    if (keys.full && !itemByFullRepoNum.has(keys.full)) {
      itemByFullRepoNum.set(keys.full, item);
    }
    if (
      keys.short &&
      !ambiguousRepoNames.has(item.repoName.trim().toLowerCase()) &&
      !itemByShortRepoNum.has(keys.short)
    ) {
      itemByShortRepoNum.set(keys.short, item);
    }
  }

  // Second pass: index implementation PRs back to their owning issue
  for (const item of allItems) {
    if (item.kind === 'pull_request') continue;
    for (const pr of item.linkedPrs ?? []) {
      const prRepo = pr.repoName || item.repoName;
      const prOwner =
        pr.repoOwner ||
        (prRepo.toLowerCase() === item.repoName.toLowerCase() ? item.repoOwner || null : null);
      const keys = normalizeRepoNumKeys(prOwner, prRepo, pr.number);
      if (keys.full && !owningIssueByPrFullKey.has(keys.full)) {
        owningIssueByPrFullKey.set(keys.full, item);
      }
      if (
        keys.short &&
        !ambiguousRepoNames.has(prRepo.trim().toLowerCase()) &&
        !owningIssueByPrShortKey.has(keys.short)
      ) {
        owningIssueByPrShortKey.set(keys.short, item);
      }
      // If the implementation PR also exists as a standalone tracked item, map its ID to the owning issue
      const standalonePr =
        (keys.full ? itemByFullRepoNum.get(keys.full) : null) ||
        (keys.short && !ambiguousRepoNames.has(prRepo.trim().toLowerCase())
          ? itemByShortRepoNum.get(keys.short)
          : null);
      if (standalonePr && standalonePr.id !== item.id && standalonePr.kind === 'pull_request') {
        owningIssueByPrItemId.set(standalonePr.id, item);
      }
    }
  }

  const resolvePrereqTarget = (
    ownerItem: TrackedItem,
    prereq: TaskPrerequisite,
  ): {
    resolvedItem: TrackedItem | null;
    isImplPrRef: boolean;
  } => {
    const parsedCanonical = parseCanonicalKeyParts(prereq.canonicalKey);
    const refNumber = prereq.refNumber ?? parsedCanonical?.number ?? null;
    const refRepo = prereq.refRepoName ?? parsedCanonical?.repo ?? null;
    const refOwner =
      prereq.refOwner ??
      parsedCanonical?.owner ??
      (refRepo && refRepo.toLowerCase() === ownerItem.repoName.toLowerCase()
        ? ownerItem.repoOwner || null
        : null);

    // 1. Direct linkedItemId lookup
    if (prereq.linkedItemId) {
      const byId = itemsById.get(prereq.linkedItemId) ?? null;
      if (byId) {
        // Collapse standalone tracked PR onto its owning issue if applicable
        if (byId.kind === 'pull_request') {
          const owning = owningIssueByPrItemId.get(byId.id);
          if (owning) {
            return { resolvedItem: owning, isImplPrRef: true };
          }
        }
        const isImplPrRef =
          prereq.refType === 'pull_request' &&
          byId.kind !== 'pull_request' &&
          refNumber != null &&
          (byId.linkedPrs ?? []).some((lp) =>
            isSameRepoTarget(
              { owner: refOwner, repo: refRepo || byId.repoName, number: refNumber },
              {
                owner:
                  lp.repoOwner ||
                  ((lp.repoName || byId.repoName).toLowerCase() === byId.repoName.toLowerCase()
                    ? byId.repoOwner || null
                    : null),
                repo: lp.repoName || byId.repoName,
                number: lp.number,
              },
            ),
          );
        return { resolvedItem: byId, isImplPrRef };
      }
    }

    // 2. Canonical key lookup
    if (prereq.canonicalKey) {
      const directCanonical = itemByCanonicalKey.get(prereq.canonicalKey.trim().toLowerCase());
      if (directCanonical) {
        if (directCanonical.kind === 'pull_request') {
          const owning = owningIssueByPrItemId.get(directCanonical.id);
          if (owning) return { resolvedItem: owning, isImplPrRef: true };
        }
        return { resolvedItem: directCanonical, isImplPrRef: false };
      }
    }

    // 3. Full or short owner/repo#number lookup (tracked item or implementation PR of tracked item)
    if (refNumber != null && refRepo) {
      const keys = normalizeRepoNumKeys(refOwner, refRepo, refNumber);
      const byFull = keys.full ? itemByFullRepoNum.get(keys.full) ?? null : null;
      if (byFull) {
        if (byFull.kind === 'pull_request') {
          const owning = owningIssueByPrItemId.get(byFull.id);
          if (owning) return { resolvedItem: owning, isImplPrRef: true };
        }
        return { resolvedItem: byFull, isImplPrRef: false };
      }

      const owningByPrFull = keys.full ? owningIssueByPrFullKey.get(keys.full) ?? null : null;
      if (owningByPrFull) {
        return { resolvedItem: owningByPrFull, isImplPrRef: true };
      }

      // Only use short repo fallback when no explicit owner was specified and repo name is unambiguous
      if (!refOwner && keys.short && !ambiguousRepoNames.has(refRepo.trim().toLowerCase())) {
        const byShort = itemByShortRepoNum.get(keys.short) ?? null;
        if (byShort) {
          if (byShort.kind === 'pull_request') {
            const owning = owningIssueByPrItemId.get(byShort.id);
            if (owning) return { resolvedItem: owning, isImplPrRef: true };
          }
          return { resolvedItem: byShort, isImplPrRef: false };
        }
        const owningByPrShort = owningIssueByPrShortKey.get(keys.short) ?? null;
        if (owningByPrShort) {
          return { resolvedItem: owningByPrShort, isImplPrRef: true };
        }
      }
    }

    return { resolvedItem: null, isImplPrRef: false };
  };

  // Normalize and deduplicate prerequisite units for every item in the full dataset
  const normalizedUnitsByItemId = new Map<string, NormalizedPrerequisiteUnit[]>();
  const openPrereqAdj = new Map<string, Set<string>>();

  for (const item of allItems) {
    const unitMap = new Map<string, NormalizedPrerequisiteUnit>();
    const ownLinkedPrIdentities = (item.linkedPrs ?? []).map((pr) => ({
      owner:
        pr.repoOwner ||
        ((pr.repoName || item.repoName).toLowerCase() === item.repoName.toLowerCase()
          ? item.repoOwner || null
          : null),
      repo: pr.repoName || item.repoName,
      number: pr.number,
    }));

    for (const prereq of item.prerequisites ?? []) {
      const parsedCanonical = parseCanonicalKeyParts(prereq.canonicalKey);
      const refNumber = prereq.refNumber ?? parsedCanonical?.number ?? null;
      const refRepo = prereq.refRepoName ?? parsedCanonical?.repo ?? null;
      const refOwner =
        prereq.refOwner ??
        parsedCanonical?.owner ??
        (refRepo && refRepo.toLowerCase() === item.repoName.toLowerCase()
          ? item.repoOwner || null
          : null);

      // Ignore self-references and references to this item's own implementation PRs
      if (refNumber != null && refRepo) {
        if (
          item.number != null &&
          isSameRepoTarget(
            { owner: refOwner, repo: refRepo, number: refNumber },
            { owner: item.repoOwner || null, repo: item.repoName, number: item.number },
          )
        ) {
          continue;
        }
        if (
          ownLinkedPrIdentities.some((lp) =>
            isSameRepoTarget({ owner: refOwner, repo: refRepo, number: refNumber }, lp),
          )
        ) {
          continue;
        }
      }

      const { resolvedItem, isImplPrRef } = resolvePrereqTarget(item, prereq);
      if (resolvedItem && resolvedItem.id === item.id) {
        continue;
      }

      let effectiveStatus: 'open' | 'done' | 'unknown' = prereq.status;
      if (resolvedItem) {
        if (prereq.status === 'done') {
          effectiveStatus = 'done';
        } else if (prereq.status === 'open') {
          effectiveStatus = resolvedItem.pendingKind === 'completed' ? 'done' : 'open';
        } else {
          // Never optimistically turn an explicitly unknown prerequisite into done/open
          effectiveStatus = 'unknown';
        }
      }

      let unitKey: string;
      let existingKey: string | null = null;
      if (resolvedItem) {
        unitKey = `item:${getCanonicalItemKey(resolvedItem)}`;
        if (unitMap.has(unitKey)) existingKey = unitKey;
      } else if (prereq.refType !== 'text' && refNumber != null) {
        const effectiveRepo = (refRepo || item.repoName || '_').trim().toLowerCase();
        const effectiveOwner = (refOwner || '').trim().toLowerCase() || '_';
        unitKey = `ref:${effectiveOwner}/${effectiveRepo}#${refNumber}`;
        if (unitMap.has(unitKey)) {
          existingKey = unitKey;
        } else {
          // Match owner-qualified and ownerless ref for the same repo#number without merging distinct owners
          const suffix = `/${effectiveRepo}#${refNumber}`;
          for (const candidateKey of unitMap.keys()) {
            if (!candidateKey.startsWith('ref:') || !candidateKey.endsWith(suffix)) continue;
            const candidateOwner = candidateKey.slice(4, candidateKey.length - suffix.length);
            if (effectiveOwner === '_' || candidateOwner === '_' || candidateOwner === effectiveOwner) {
              existingKey = candidateKey;
              if (candidateOwner === '_' && effectiveOwner !== '_') {
                // Upgrade key to owner-qualified form
                const prev = unitMap.get(candidateKey)!;
                unitMap.delete(candidateKey);
                unitMap.set(unitKey, { ...prev, unitKey });
                existingKey = unitKey;
              } else {
                unitKey = candidateKey;
              }
              break;
            }
          }
        }
      } else {
        const normalizedText = (prereq.label || prereq.id)
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim();
        unitKey = `text:${normalizedText || prereq.id}`;
        if (unitMap.has(unitKey)) existingKey = unitKey;
      }

      const existing = existingKey ? unitMap.get(existingKey) : undefined;
      if (!existing) {
        unitMap.set(unitKey, {
          unitKey,
          resolvedItemId: resolvedItem?.id ?? null,
          status: effectiveStatus,
          isCircular: Boolean(prereq.isCircular),
        });
      } else {
        // Merge duplicate references to the exact same canonical unit:
        // - Known status overrides unknown (consistent with Phase 1 mergePrerequisiteStatus)
        // - Between open and done for the same canonical issue/impl-PR unit, open takes precedence
        //   when the underlying issue is still open (unless the only ref was a merged PR).
        let mergedStatus = existing.status;
        if (existing.status !== effectiveStatus) {
          if (existing.status === 'unknown') {
            mergedStatus = effectiveStatus;
          } else if (effectiveStatus === 'unknown') {
            mergedStatus = existing.status;
          } else {
            // One is 'open' and one is 'done' for the same canonical unit (e.g. open issue + merged PR)
            mergedStatus =
              resolvedItem && resolvedItem.pendingKind === 'completed' ? 'done' : 'open';
          }
        }
        unitMap.set(existing.unitKey, {
          unitKey: existing.unitKey,
          resolvedItemId: existing.resolvedItemId || resolvedItem?.id || null,
          status: mergedStatus,
          isCircular: existing.isCircular || Boolean(prereq.isCircular),
        });
      }

      // Silence unused variable lint if needed; isImplPrRef documents semantic collapsing
      void isImplPrRef;
    }

    const units = Array.from(unitMap.values());
    normalizedUnitsByItemId.set(item.id, units);

    if (item.pendingKind !== 'completed') {
      const targets = new Set<string>();
      for (const unit of units) {
        if (unit.status !== 'open' || !unit.resolvedItemId || unit.resolvedItemId === item.id) {
          continue;
        }
        const target = itemsById.get(unit.resolvedItemId);
        if (target && target.pendingKind !== 'completed') {
          targets.add(target.id);
        }
      }
      openPrereqAdj.set(item.id, targets);
    }
  }

  return {
    itemsById,
    itemByCanonicalKey,
    itemByFullRepoNum,
    itemByShortRepoNum,
    owningIssueByPrFullKey,
    owningIssueByPrShortKey,
    owningIssueByPrItemId,
    ambiguousRepoNames,
    normalizedUnitsByItemId,
    openPrereqAdj,
  };
}

/**
 * Returns true if `startId` can reach `goalId` via directed open prerequisite edges.
 * Uses visited tracking to safely handle arbitrary cycles without infinite recursion.
 */
function canReachOpenPrereq(
  startId: string,
  goalId: string,
  adj: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  if (startId === goalId) return true;
  const visited = new Set<string>([startId]);
  const queue: string[] = [startId];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const neighbors = adj.get(curr);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (next === goalId) return true;
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  return false;
}

function compareDependentsByIdentity(
  a: DownstreamDependentImpact,
  b: DownstreamDependentImpact,
): number {
  const repoCmp = a.repoName.localeCompare(b.repoName);
  if (repoCmp !== 0) return repoCmp;
  const numA = a.number ?? Number.MAX_SAFE_INTEGER;
  const numB = b.number ?? Number.MAX_SAFE_INTEGER;
  if (numA !== numB) return numA - numB;
  return a.title.localeCompare(b.title);
}

export function createEmptyDownstreamImpact(
  isCurrentItemCompleted = false,
): DownstreamImpactSummary {
  return {
    isCurrentItemCompleted,
    totalUnresolvedDependents: 0,
    finalPrerequisite: [],
    stillWaiting: [],
    unknown: [],
    finalPrerequisiteCount: 0,
    stillWaitingCount: 0,
    unknownCount: 0,
  };
}

function computeItemImpactFromGraph(
  currentItem: TrackedItem,
  graph: IndexedProjectGraph,
  allItems: ReadonlyArray<TrackedItem>,
  context: DownstreamImpactContext = {},
): DownstreamImpactSummary {
  // Never calculate potential completion impact for an already completed prerequisite
  if (currentItem.pendingKind === 'completed') {
    return createEmptyDownstreamImpact(true);
  }

  const currentCanonicalKey = getCanonicalItemKey(currentItem);
  const currentUnitKey = `item:${currentCanonicalKey}`;
  const isStale = Boolean(context.isStale);
  const isRelationshipsIncomplete = Boolean(
    context.enrichmentStatus?.blockedByIncomplete ||
      context.enrichmentStatus?.openIssuesIncomplete,
  );

  // Deduplicate direct unresolved dependents by canonical dependent identity
  const dependentsByCanonicalKey = new Map<string, DownstreamDependentImpact>();

  const blockingCircularIds = new Set<string>(
    (currentItem.blockingItems ?? []).filter((d) => Boolean(d.isCircular)).map((d) => d.id),
  );

  const classifyTrackedDependent = (
    depItem: TrackedItem,
    matchingUnit: NormalizedPrerequisiteUnit | null,
    missingRelationshipMatch: boolean,
  ): DownstreamDependentImpact => {
    const depCanonicalKey = getCanonicalItemKey(depItem);
    const units = graph.normalizedUnitsByItemId.get(depItem.id) ?? [];

    let remainingOpenCount = 0;
    let unknownPrerequisiteCount = 0;

    for (const unit of units) {
      if (unit.unitKey === currentUnitKey || unit.resolvedItemId === currentItem.id) {
        continue;
      }
      if (unit.status === 'open') {
        remainingOpenCount += 1;
      } else if (unit.status === 'unknown') {
        unknownPrerequisiteCount += 1;
      }
    }

    const isCircular =
      Boolean(matchingUnit?.isCircular) ||
      blockingCircularIds.has(depItem.id) ||
      canReachOpenPrereq(currentItem.id, depItem.id, graph.openPrereqAdj);

    const hasTruncatedPrereqs = Boolean(
      depItem.prerequisiteCounts &&
        depItem.prerequisiteCounts.total > (depItem.prerequisites?.length ?? 0),
    );
    const hasUnknownRelationshipEntries = Boolean(
      depItem.relationships?.some((r) => r.kind === 'unknown_relationship'),
    );

    let category: DownstreamImpactCategory;
    let uncertaintyCode: DownstreamImpactUncertaintyCode | null = null;
    let uncertaintyReason: string | null = null;

    if (isStale) {
      category = 'unknown';
      uncertaintyCode = 'stale_data';
      uncertaintyReason = 'داده‌های پروژه به‌روز نیستند';
    } else if (isCircular) {
      category = 'unknown';
      uncertaintyCode = 'circular_dependency';
      uncertaintyReason = 'وابستگی حلقوی با این کار';
    } else if (missingRelationshipMatch || hasTruncatedPrereqs) {
      category = 'unknown';
      uncertaintyCode = 'missing_dependent_data';
      uncertaintyReason = 'اطلاعات کامل پیش‌نیازها در دسترس نیست';
    } else if (isRelationshipsIncomplete) {
      category = 'unknown';
      uncertaintyCode = 'incomplete_relationships';
      uncertaintyReason =
        remainingOpenCount > 0
          ? `اطلاعات روابط ناقص است (حداقل ${toPersianCount(remainingOpenCount)} پیش‌نیاز باز دیگر)`
          : 'دریافت کامل روابط وابستگی ناقص بوده است';
    } else if (unknownPrerequisiteCount > 0) {
      category = 'unknown';
      uncertaintyCode = 'unknown_prerequisites';
      uncertaintyReason =
        remainingOpenCount > 0
          ? `${toPersianCount(unknownPrerequisiteCount)} پیش‌نیاز نامشخص و ${toPersianCount(remainingOpenCount)} پیش‌نیاز باز دیگر`
          : `${toPersianCount(unknownPrerequisiteCount)} پیش‌نیاز با وضعیت نامشخص`;
    } else if (hasUnknownRelationshipEntries) {
      category = 'unknown';
      uncertaintyCode = 'unknown_relationship_entries';
      uncertaintyReason = 'رابطه وابستگی نامشخص دارد';
    } else if (remainingOpenCount === 0) {
      category = 'final_prerequisite';
    } else {
      category = 'still_waiting';
    }

    return {
      id: depItem.id,
      kind: depItem.kind,
      number: depItem.number,
      owner: depItem.repoOwner ?? null,
      repoName: depItem.repoName,
      canonicalKey: depCanonicalKey,
      title: depItem.title,
      url: depItem.url,
      category,
      remainingOpenCount,
      unknownPrerequisiteCount,
      isCircular,
      canNavigateInternally: true,
      uncertaintyCode,
      uncertaintyReason,
    };
  };

  // Source 1: Normalized forward prerequisites across the complete available project dataset
  for (const candidate of allItems) {
    if (candidate.id === currentItem.id) continue;
    if (candidate.pendingKind === 'completed') continue;

    const depCanonicalKey = getCanonicalItemKey(candidate);
    if (depCanonicalKey === currentCanonicalKey) continue;

    const units = graph.normalizedUnitsByItemId.get(candidate.id) ?? [];
    const matchingUnit = units.find(
      (unit) =>
        unit.status === 'open' &&
        (unit.resolvedItemId === currentItem.id || unit.unitKey === currentUnitKey),
    );
    if (!matchingUnit) continue;

    if (!dependentsByCanonicalKey.has(depCanonicalKey)) {
      dependentsByCanonicalKey.set(
        depCanonicalKey,
        classifyTrackedDependent(candidate, matchingUnit, false),
      );
    }
  }

  // Source 2: Any remaining entries from currentItem.blockingItems (e.g. partial dataset where
  // full dependent TrackedItem is absent, or inconsistent prerequisite list). Never assume zero blockers.
  for (const depRef of currentItem.blockingItems ?? []) {
    if (depRef.id === currentItem.id) continue;
    const depRefCanonicalKey = getCanonicalDependentRefKey(depRef);
    if (depRefCanonicalKey === currentCanonicalKey) continue;

    const resolvedDep =
      graph.itemsById.get(depRef.id) ||
      graph.itemByCanonicalKey.get(depRefCanonicalKey) ||
      null;

    if (resolvedDep) {
      if (resolvedDep.pendingKind === 'completed') continue;
      const resolvedKey = getCanonicalItemKey(resolvedDep);
      if (dependentsByCanonicalKey.has(resolvedKey)) continue;
      dependentsByCanonicalKey.set(
        resolvedKey,
        classifyTrackedDependent(resolvedDep, null, true),
      );
      continue;
    }

    if (dependentsByCanonicalKey.has(depRefCanonicalKey)) continue;

    const isCircular = Boolean(depRef.isCircular);
    dependentsByCanonicalKey.set(depRefCanonicalKey, {
      id: depRef.id,
      kind: depRef.kind,
      number: depRef.number,
      owner: depRef.owner ?? null,
      repoName: depRef.repoName,
      canonicalKey: depRefCanonicalKey,
      title: depRef.title,
      url: depRef.url,
      category: 'unknown',
      remainingOpenCount: 0,
      unknownPrerequisiteCount: 0,
      isCircular,
      canNavigateInternally: false,
      uncertaintyCode: isStale
        ? 'stale_data'
        : isCircular
          ? 'circular_dependency'
          : 'missing_dependent_data',
      uncertaintyReason: isStale
        ? 'داده‌های پروژه به‌روز نیستند'
        : isCircular
          ? 'وابستگی حلقوی با این کار'
          : 'اطلاعات کامل پیش‌نیازها در دسترس نیست',
    });
  }

  const finalPrerequisite: DownstreamDependentImpact[] = [];
  const stillWaiting: DownstreamDependentImpact[] = [];
  const unknown: DownstreamDependentImpact[] = [];

  for (const dep of dependentsByCanonicalKey.values()) {
    if (dep.category === 'final_prerequisite') {
      finalPrerequisite.push(dep);
    } else if (dep.category === 'still_waiting') {
      stillWaiting.push(dep);
    } else {
      unknown.push(dep);
    }
  }

  finalPrerequisite.sort(compareDependentsByIdentity);
  stillWaiting.sort((a, b) => {
    if (a.remainingOpenCount !== b.remainingOpenCount) {
      return a.remainingOpenCount - b.remainingOpenCount;
    }
    return compareDependentsByIdentity(a, b);
  });
  unknown.sort((a, b) => {
    if (a.isCircular !== b.isCircular) return a.isCircular ? -1 : 1;
    return compareDependentsByIdentity(a, b);
  });

  return {
    isCurrentItemCompleted: false,
    totalUnresolvedDependents:
      finalPrerequisite.length + stillWaiting.length + unknown.length,
    finalPrerequisite,
    stillWaiting,
    unknown,
    finalPrerequisiteCount: finalPrerequisite.length,
    stillWaitingCount: stillWaiting.length,
    unknownCount: unknown.length,
  };
}

/**
 * Computes downstream completion impact for every tracked item across the COMPLETE
 * available project dataset, independently of active UI filters, selected repositories,
 * selected users, or completed-item visibility.
 */
export function computeProjectDownstreamImpact(
  allItems: ReadonlyArray<TrackedItem>,
  context: DownstreamImpactContext = {},
): Map<string, DownstreamImpactSummary> {
  const graph = buildIndexedProjectGraph(allItems);
  const result = new Map<string, DownstreamImpactSummary>();

  for (const item of allItems) {
    result.set(item.id, computeItemImpactFromGraph(item, graph, allItems, context));
  }

  return result;
}

/**
 * Computes downstream completion impact for a single item against the complete available
 * project dataset. Intended for single-item inspection or fallback rendering when a
 * precomputed project map is not supplied.
 */
export function computeDownstreamImpactForItem(
  currentItem: TrackedItem,
  allItems: ReadonlyArray<TrackedItem>,
  context: DownstreamImpactContext = {},
): DownstreamImpactSummary {
  const dataset = allItems.some((it) => it.id === currentItem.id)
    ? allItems
    : [...allItems, currentItem];
  const graph = buildIndexedProjectGraph(dataset);
  return computeItemImpactFromGraph(currentItem, graph, dataset, context);
}
