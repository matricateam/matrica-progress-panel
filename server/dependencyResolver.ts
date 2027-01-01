import type {
  DependentItemRef,
  GitHubResourceType,
  PrerequisiteCounts,
  TaskPrerequisite,
  TrackedItem,
} from '../src/types.ts';
import {
  buildCanonicalGitHubUrl,
  buildCanonicalResourceKey,
  normalizeResourceType,
  type ExtractedRawPrerequisite,
  type ParsedGitHubRef,
} from './dependencyParser.ts';

export interface RepoMeta {
  id: string;
  name: string;
  nameWithOwner: string | null;
  owner: string | null;
}

export interface ResolvablePrRecord {
  id: string;
  number: number;
  title: string;
  url?: string | null;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  repository?: {
    id?: string;
    name?: string | null;
    nameWithOwner?: string | null;
    url?: string | null;
  } | null;
}

export interface ResolvedExternalRefRecord {
  id: string;
  kind: 'issue' | 'pull_request';
  number: number;
  title: string;
  url: string | null;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  owner: string | null;
  repoName: string;
  nameWithOwner: string;
}

export interface RepoLookupContext {
  repoMetaById: Map<string, RepoMeta>;
  repoMetaByName: Map<string, RepoMeta>;
  repoMetaByFullName: Map<string, RepoMeta>;
  ambiguousRepoNames?: Set<string>;
}

export interface DependencyResolutionContext extends RepoLookupContext {
  trackedItems: TrackedItem[];
  trackedItemById: Map<string, TrackedItem>;
  trackedItemByRepoAndNum: Map<string, TrackedItem>;
  owningTrackedItemByPrId: Map<string, TrackedItem>;
  prIdByRepoKeyAndNum: Map<string, string>;
  fullPrById: Map<string, ResolvablePrRecord>;
  resolvedExternalRefs: Map<string, ResolvedExternalRefRecord>;
}

function sanitizeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

export function extractOwnerFromNameWithOwner(
  nameWithOwner?: string | null,
  url?: string | null,
): string | null {
  if (nameWithOwner && nameWithOwner.includes('/')) {
    const [owner] = nameWithOwner.split('/');
    if (owner) return owner.trim();
  }
  if (url) {
    const m = /github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)/i.exec(url);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function computePrerequisiteCounts(
  prerequisites: ReadonlyArray<Pick<TaskPrerequisite, 'status'>> = [],
): PrerequisiteCounts {
  let completed = 0;
  let unresolved = 0;
  let unknown = 0;

  for (const prereq of prerequisites) {
    if (prereq.status === 'done') {
      completed += 1;
    } else if (prereq.status === 'open') {
      unresolved += 1;
    } else {
      unknown += 1;
    }
  }

  return {
    total: completed + unresolved + unknown,
    completed,
    unresolved,
    unknown,
  };
}

export interface RepoMetaResolutionResult {
  status: 'resolved' | 'ambiguous' | 'unknown_repo';
  meta: RepoMeta | null;
}

function collectDistinctKnownRepos(ctx: RepoLookupContext): RepoMeta[] {
  const byKey = new Map<string, RepoMeta>();
  const add = (meta: RepoMeta) => {
    if (!meta || meta.id === 'repo:draft' || !meta.name) return;
    const key =
      meta.id ||
      (meta.nameWithOwner ? meta.nameWithOwner.toLowerCase() : meta.name.toLowerCase());
    if (!byKey.has(key)) {
      byKey.set(key, meta);
    }
  };
  for (const meta of ctx.repoMetaById.values()) add(meta);
  for (const meta of ctx.repoMetaByFullName.values()) add(meta);
  for (const meta of ctx.repoMetaByName.values()) add(meta);
  return Array.from(byKey.values());
}

/**
 * Matches a short natural-language repository qualifier (e.g. "Dashboard", "infra")
 * against known project repositories by stripping shared org/project prefixes
 * (e.g. "matrica-dashboard" -> "dashboard"). Only returns a match when unique
 * within the owner scope; returns 'ambiguous' if multiple repos match.
 */
function resolveRepoAliasFromKnownRepos(
  rawQualifier: string,
  defaultRepoId: string,
  ctx: RepoLookupContext,
): RepoMetaResolutionResult {
  const lower = rawQualifier.trim().toLowerCase();
  if (!lower) return { status: 'unknown_repo', meta: null };

  const knownRepos = collectDistinctKnownRepos(ctx);
  if (knownRepos.length === 0) {
    return { status: 'unknown_repo', meta: null };
  }

  const matches: RepoMeta[] = [];
  for (const meta of knownRepos) {
    const repoLower = meta.name.toLowerCase();
    if (repoLower === lower) {
      matches.push(meta);
      continue;
    }
    // Check clean prefix-stripped remainder (e.g. "matrica-dashboard" -> "dashboard")
    const afterFirstPrefix = repoLower.replace(/^[a-z0-9]+[-_]/, '');
    if (
      afterFirstPrefix !== repoLower &&
      (afterFirstPrefix === lower ||
        repoLower.endsWith(`-${lower}`) ||
        repoLower.endsWith(`_${lower}`))
    ) {
      matches.push(meta);
    }
  }

  if (matches.length === 0) {
    return { status: 'unknown_repo', meta: null };
  }
  if (matches.length === 1) {
    return { status: 'resolved', meta: matches[0] };
  }

  // Multiple repos match: only disambiguate if they belong to different owners
  // and exactly one matches the default repository's owner.
  const defaultMeta = ctx.repoMetaById.get(defaultRepoId);
  if (defaultMeta?.owner) {
    const defaultOwnerLower = defaultMeta.owner.toLowerCase();
    const sameOwnerMatches = matches.filter(
      (m) => m.owner && m.owner.toLowerCase() === defaultOwnerLower,
    );
    if (sameOwnerMatches.length === 1) {
      return { status: 'resolved', meta: sameOwnerMatches[0] };
    }
  }

  return { status: 'ambiguous', meta: null };
}

export function resolveRepoMetaWithStatus(
  ref: ParsedGitHubRef,
  defaultRepoId: string,
  ctx: RepoLookupContext,
  fallbackContextRepo?: { owner?: string | null; name?: string | null } | null,
): RepoMetaResolutionResult {
  if (ref.owner && ref.repoName) {
    const fullKey = `${ref.owner}/${ref.repoName}`.toLowerCase();
    const known = ctx.repoMetaByFullName.get(fullKey);
    if (known) return { status: 'resolved', meta: known };
    return {
      status: 'resolved',
      meta: {
        id: '',
        name: ref.repoName,
        nameWithOwner: `${ref.owner}/${ref.repoName}`,
        owner: ref.owner,
      },
    };
  }

  if (ref.repoName) {
    const lower = ref.repoName.toLowerCase();
    if (ctx.ambiguousRepoNames?.has(lower)) {
      // If multiple owners share the same short repo name, prefer matching the default repo's owner
      const defaultMeta = ctx.repoMetaById.get(defaultRepoId);
      if (defaultMeta?.owner) {
        const sameOwner = ctx.repoMetaByFullName.get(
          `${defaultMeta.owner.toLowerCase()}/${lower}`,
        );
        if (sameOwner) return { status: 'resolved', meta: sameOwner };
      }
      return { status: 'ambiguous', meta: null };
    }
    const exact = ctx.repoMetaByName.get(lower);
    if (exact) return { status: 'resolved', meta: exact };

    // Resolve unambiguous short repository aliases (e.g. "Dashboard" -> "matrica-dashboard")
    return resolveRepoAliasFromKnownRepos(ref.repoName, defaultRepoId, ctx);
  }

  const byDefaultId = ctx.repoMetaById.get(defaultRepoId);
  if (byDefaultId) return { status: 'resolved', meta: byDefaultId };

  if (fallbackContextRepo?.owner && fallbackContextRepo?.name) {
    const fullKey = `${fallbackContextRepo.owner}/${fallbackContextRepo.name}`.toLowerCase();
    return {
      status: 'resolved',
      meta: ctx.repoMetaByFullName.get(fullKey) || {
        id: '',
        name: fallbackContextRepo.name,
        nameWithOwner: `${fallbackContextRepo.owner}/${fallbackContextRepo.name}`,
        owner: fallbackContextRepo.owner,
      },
    };
  }

  return { status: 'unknown_repo', meta: null };
}

export function resolveRepoMetaForRef(
  ref: ParsedGitHubRef,
  defaultRepoId: string,
  ctx: RepoLookupContext,
  fallbackContextRepo?: { owner?: string | null; name?: string | null } | null,
): RepoMeta | null {
  return resolveRepoMetaWithStatus(ref, defaultRepoId, ctx, fallbackContextRepo).meta;
}

function isResourceTypeCompatible(
  refKind: ParsedGitHubRef['kind'],
  targetKind: 'issue' | 'pull_request' | 'draft',
): boolean {
  if (refKind === 'any') return true;
  if (targetKind === 'draft') return false;
  return refKind === targetKind;
}

export function findTrackedItemForRef(
  ref: ParsedGitHubRef,
  defaultRepoId: string,
  ctx: DependencyResolutionContext,
  fallbackContextRepo?: { owner?: string | null; name?: string | null } | null,
): TrackedItem | null {
  const repoMeta = resolveRepoMetaForRef(ref, defaultRepoId, ctx, fallbackContextRepo);
  if (!repoMeta) return null;

  const checkCandidate = (candidate: TrackedItem | undefined | null): TrackedItem | null => {
    if (!candidate) return null;
    if (!isResourceTypeCompatible(ref.kind, candidate.kind)) return null;
    if (
      ref.owner &&
      candidate.repoOwner &&
      ref.owner.toLowerCase() !== candidate.repoOwner.toLowerCase()
    ) {
      return null;
    }
    return candidate;
  };

  if (repoMeta.id) {
    const direct = checkCandidate(ctx.trackedItemByRepoAndNum.get(`${repoMeta.id}#${ref.number}`));
    if (direct) return direct;
  }

  if (repoMeta.nameWithOwner) {
    const byFull = checkCandidate(
      ctx.trackedItemByRepoAndNum.get(`full:${repoMeta.nameWithOwner.toLowerCase()}#${ref.number}`),
    );
    if (byFull) return byFull;
  }

  // Never fall back to short repo name when an explicit owner was provided and did not match
  if (ref.owner) return null;

  if (ctx.ambiguousRepoNames?.has(repoMeta.name.toLowerCase())) return null;

  return checkCandidate(
    ctx.trackedItemByRepoAndNum.get(`name:${repoMeta.name.toLowerCase()}#${ref.number}`),
  );
}

export function findPrIdForRef(
  ref: ParsedGitHubRef,
  defaultRepoId: string,
  ctx: Pick<
    DependencyResolutionContext,
    'repoMetaById' | 'repoMetaByName' | 'repoMetaByFullName' | 'ambiguousRepoNames' | 'prIdByRepoKeyAndNum'
  >,
  fallbackContextRepo?: { owner?: string | null; name?: string | null } | null,
): string | null {
  if (ref.kind === 'issue') return null;
  const repoMeta = resolveRepoMetaForRef(ref, defaultRepoId, ctx, fallbackContextRepo);
  if (!repoMeta) return null;

  if (repoMeta.id) {
    const direct = ctx.prIdByRepoKeyAndNum.get(`${repoMeta.id}#${ref.number}`);
    if (direct) return direct;
  }

  if (repoMeta.nameWithOwner) {
    const byFull = ctx.prIdByRepoKeyAndNum.get(
      `full:${repoMeta.nameWithOwner.toLowerCase()}#${ref.number}`,
    );
    if (byFull) return byFull;
  }

  if (ref.owner) return null;
  if (ctx.ambiguousRepoNames?.has(repoMeta.name.toLowerCase())) return null;

  return ctx.prIdByRepoKeyAndNum.get(`name:${repoMeta.name.toLowerCase()}#${ref.number}`) || null;
}

export function sourcePriority(src: TaskPrerequisite['source']): number {
  switch (src) {
    case 'github_blocked_by':
      return 6;
    case 'code_review':
      return 5;
    case 'pr_stack':
      return 4;
    case 'linked_pr_issue':
      return 4;
    case 'project_field':
      return 3;
    case 'sub_issue':
      return 3;
    case 'issue_body':
      return 2;
    case 'pr_body':
      return 2;
    case 'issue_comment':
      return 1;
  }
}

export function isExplicitForwardPrerequisiteSource(src: TaskPrerequisite['source']): boolean {
  return src !== 'sub_issue' && src !== 'linked_pr_issue';
}

function statusRank(status: TaskPrerequisite['status']): number {
  if (status === 'open') return 0;
  if (status === 'unknown') return 1;
  return 2;
}

function mergePrerequisiteStatus(
  existing: TaskPrerequisite,
  candidate: TaskPrerequisite,
  preferCandidate: boolean,
): TaskPrerequisite['status'] {
  if (existing.status === candidate.status) return existing.status;
  // Never downgrade a known status ('open' or 'done') to 'unknown'
  if (existing.status === 'unknown') return candidate.status;
  if (candidate.status === 'unknown') return existing.status;
  return preferCandidate ? candidate.status : existing.status;
}

function canonicalItemKey(item: TrackedItem): string {
  if (item.number == null) return item.id;
  return buildCanonicalResourceKey({
    owner: item.repoOwner || null,
    repo: item.repoName,
    resourceType: normalizeResourceType(item.kind),
    number: item.number,
  });
}

function isSameCanonicalTarget(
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

export function resolvePrerequisitesForItem(
  item: TrackedItem,
  raws: ExtractedRawPrerequisite[],
  ctx: DependencyResolutionContext,
): TaskPrerequisite[] {
  if (raws.length === 0) return [];

  const linkedPrIdentities = item.linkedPrs.map((pr) => ({
    owner: pr.repoOwner || (pr.repoName && pr.repoName.toLowerCase() !== item.repoName.toLowerCase() ? null : item.repoOwner || null),
    repo: pr.repoName || item.repoName,
    number: pr.number,
  }));

  const deduped = new Map<string, TaskPrerequisite>();

  const findExistingDedupKey = (
    owner: string | null,
    repo: string,
    resourceType: GitHubResourceType,
    number: number,
  ): string | null => {
    const exactKey = `ref:${buildCanonicalResourceKey({ owner, repo, resourceType, number })}`;
    if (deduped.has(exactKey)) return exactKey;

    // If an entry already exists for the exact same owner/repo#number with compatible/unknown type, merge them
    const ownerLower = (owner || '').trim().toLowerCase();
    const repoLower = repo.trim().toLowerCase();
    for (const [existingKey, existingVal] of deduped.entries()) {
      if (existingVal.refType === 'text' || existingVal.refNumber !== number) continue;
      const exRepo = (existingVal.refRepoName || '').trim().toLowerCase();
      if (exRepo !== repoLower) continue;
      const exOwner = (existingVal.refOwner || '').trim().toLowerCase();
      if (ownerLower && exOwner && ownerLower !== exOwner) continue;
      if (
        existingVal.refType === resourceType ||
        resourceType === 'unknown' ||
        (existingVal.canonicalKey?.includes(':unknown:') ?? false)
      ) {
        return existingKey;
      }
    }
    return null;
  };

  for (const raw of raws) {
    if (raw.ref) {
      const effectiveDefaultRepoId = raw.contextRepoId || item.repoId;
      const fallbackContextRepo =
        raw.contextRepoOwner || raw.contextRepoName
          ? { owner: raw.contextRepoOwner ?? null, name: raw.contextRepoName ?? null }
          : null;

      const repoResolution = resolveRepoMetaWithStatus(
        raw.ref,
        effectiveDefaultRepoId,
        ctx,
        fallbackContextRepo,
      );
      let repoMeta = repoResolution.meta;
      let effectiveRef: ParsedGitHubRef = raw.ref;

      if (!repoMeta && raw.ref.repoName && !raw.ref.owner) {
        // Adjacent bare word before `#N` (e.g. "OAuth #23") that does NOT match any repo
        // may still refer to a confirmed local item/PR if and only if it exists locally.
        if (
          raw.ref.repoQualifierKind === 'adjacent' &&
          repoResolution.status === 'unknown_repo'
        ) {
          const localCandidateRef: ParsedGitHubRef = {
            kind: raw.ref.kind,
            number: raw.ref.number,
            owner: null,
            repoName: null,
            rawUrl: raw.ref.rawUrl,
          };
          const localTracked = findTrackedItemForRef(
            localCandidateRef,
            effectiveDefaultRepoId,
            ctx,
            fallbackContextRepo,
          );
          const localPrId = !localTracked
            ? findPrIdForRef(localCandidateRef, effectiveDefaultRepoId, ctx, fallbackContextRepo)
            : null;
          if (localTracked || localPrId) {
            effectiveRef = localCandidateRef;
            repoMeta = resolveRepoMetaForRef(
              localCandidateRef,
              effectiveDefaultRepoId,
              ctx,
              fallbackContextRepo,
            );
          }
        }

        if (!repoMeta) {
          // If an explicit natural-language repo qualifier is ambiguous or unresolved
          // (e.g. "Dashboard شامل #91" when multiple dashboard repos exist or repo is missing),
          // NEVER fall back to the local repository or fabricate a local GitHub URL.
          // Preserve visibility as an unknown-status prerequisite with no misleading link.
          if (raw.ref.repoQualifierKind) {
            const qualifierLabel =
              raw.textLabel || `${raw.ref.repoName} #${raw.ref.number}`;
            const unresolvedKey = `unresolved:${raw.ref.repoName.toLowerCase()}#${raw.ref.number}`;
            if (!deduped.has(unresolvedKey)) {
              deduped.set(unresolvedKey, {
                id: `${item.id}:${unresolvedKey}`,
                label: qualifierLabel,
                refType: 'text',
                refNumber: null,
                refOwner: null,
                refRepoName: null,
                refUrl: null,
                canonicalKey: null,
                linkedItemId: null,
                status: 'unknown',
                source: raw.source,
                fromCodeReview: raw.fromCodeReview,
                notedBy: raw.notedBy,
                notedAt: raw.notedAt,
                sourcePrNumber: raw.sourcePrNumber,
              });
            }
          }
          // Ignore unresolvable strict cross-repo shorthand like "step#12"
          continue;
        }
      }

      const targetRepoName = repoMeta?.name || effectiveRef.repoName || item.repoName;
      const targetOwner =
        repoMeta?.owner ||
        effectiveRef.owner ||
        (targetRepoName.toLowerCase() === item.repoName.toLowerCase() ? item.repoOwner || null : null);

      // Skip self-reference to this item (respecting canonical owner + repo + number)
      if (
        item.number !== null &&
        isSameCanonicalTarget(
          { owner: targetOwner, repo: targetRepoName, number: effectiveRef.number },
          { owner: item.repoOwner || null, repo: item.repoName, number: item.number },
        )
      ) {
        continue;
      }

      // Skip reference to an implementing PR already attached to this item
      if (
        linkedPrIdentities.some((lp) =>
          isSameCanonicalTarget(
            { owner: targetOwner, repo: targetRepoName, number: effectiveRef.number },
            lp,
          ),
        )
      ) {
        continue;
      }

      const matchedTracked = findTrackedItemForRef(
        effectiveRef,
        effectiveDefaultRepoId,
        ctx,
        fallbackContextRepo,
      );
      const matchedPrId = !matchedTracked
        ? findPrIdForRef(effectiveRef, effectiveDefaultRepoId, ctx, fallbackContextRepo)
        : null;
      const matchedPr = matchedPrId ? ctx.fullPrById.get(matchedPrId) || null : null;
      const matchedPrOwner = matchedPr ? ctx.owningTrackedItemByPrId.get(matchedPr.id) || null : null;

      const extKey =
        targetOwner && targetRepoName
          ? `${targetOwner.toLowerCase()}/${targetRepoName.toLowerCase()}#${effectiveRef.number}`
          : null;
      const matchedExternal =
        !matchedTracked && !matchedPr && extKey
          ? ctx.resolvedExternalRefs.get(extKey) || null
          : null;

      let refType: 'issue' | 'pull_request' =
        effectiveRef.kind === 'pull_request' ? 'pull_request' : 'issue';
      let canonicalResourceType: GitHubResourceType = normalizeResourceType(effectiveRef.kind);
      let resolvedOwner = targetOwner;
      let resolvedRepoName = targetRepoName;
      let label =
        raw.textLabel ||
        `${refType === 'pull_request' ? 'PR ' : ''}#${effectiveRef.number}`;
      let refUrl = sanitizeHttpsUrl(effectiveRef.rawUrl);
      let status: TaskPrerequisite['status'] = raw.statusHint;
      let linkedItemId: string | null = null;

      if (matchedTracked) {
        refType = matchedTracked.kind === 'pull_request' ? 'pull_request' : 'issue';
        canonicalResourceType = refType;
        label = matchedTracked.title;
        refUrl = matchedTracked.url || refUrl;
        status = matchedTracked.pendingKind === 'completed' ? 'done' : 'open';
        linkedItemId = matchedTracked.id;
        resolvedRepoName = matchedTracked.repoName;
        resolvedOwner = matchedTracked.repoOwner || resolvedOwner;
      } else if (matchedPr) {
        refType = 'pull_request';
        canonicalResourceType = 'pull_request';
        label = matchedPr.title;
        refUrl = sanitizeHttpsUrl(matchedPr.url) || refUrl;
        status = matchedPr.state === 'OPEN' ? 'open' : 'done';
        linkedItemId = matchedPrOwner && matchedPrOwner.id !== item.id ? matchedPrOwner.id : null;
        resolvedRepoName = matchedPr.repository?.name || resolvedRepoName;
        resolvedOwner =
          extractOwnerFromNameWithOwner(
            matchedPr.repository?.nameWithOwner,
            matchedPr.repository?.url || matchedPr.url,
          ) || resolvedOwner;
      } else if (matchedExternal) {
        refType = matchedExternal.kind;
        canonicalResourceType = matchedExternal.kind;
        label = matchedExternal.title;
        refUrl = matchedExternal.url || refUrl;
        status = matchedExternal.state === 'OPEN' ? 'open' : 'done';
        resolvedRepoName = matchedExternal.repoName;
        resolvedOwner =
          matchedExternal.owner ||
          extractOwnerFromNameWithOwner(matchedExternal.nameWithOwner, matchedExternal.url) ||
          resolvedOwner;
      } else if (!refUrl && resolvedOwner && resolvedRepoName) {
        refUrl = sanitizeHttpsUrl(
          buildCanonicalGitHubUrl({
            owner: resolvedOwner,
            repo: resolvedRepoName,
            resourceType: refType,
            number: effectiveRef.number,
          }),
        );
      }

      const canonicalKey = buildCanonicalResourceKey({
        owner: resolvedOwner,
        repo: resolvedRepoName,
        resourceType: canonicalResourceType,
        number: raw.ref.number,
      });

      const candidate: TaskPrerequisite = {
        id: `${item.id}:ref:${canonicalKey}`,
        label,
        refType,
        refNumber: raw.ref.number,
        refOwner: resolvedOwner,
        refRepoName: resolvedRepoName,
        refUrl,
        canonicalKey,
        linkedItemId,
        status,
        source: raw.source,
        fromCodeReview: raw.fromCodeReview,
        notedBy: raw.notedBy,
        notedAt: raw.notedAt,
        sourcePrNumber: raw.sourcePrNumber,
      };

      const existingKey = findExistingDedupKey(
        resolvedOwner,
        resolvedRepoName,
        canonicalResourceType,
        raw.ref.number,
      );
      if (!existingKey) {
        deduped.set(`ref:${canonicalKey}`, candidate);
      } else {
        const existing = deduped.get(existingKey)!;
        const existingHasSpecificType = !(existing.canonicalKey?.includes(':unknown:') ?? false);
        const candidateHasSpecificType = canonicalResourceType !== 'unknown';
        const preferNext =
          sourcePriority(candidate.source) > sourcePriority(existing.source) ||
          (sourcePriority(candidate.source) === sourcePriority(existing.source) &&
            !existingHasSpecificType &&
            candidateHasSpecificType);

        const base = preferNext ? candidate : existing;
        const finalOwner = existing.refOwner || candidate.refOwner || null;
        const existingRefType: 'issue' | 'pull_request' =
          existing.refType === 'pull_request' ? 'pull_request' : 'issue';
        const finalRefType: 'issue' | 'pull_request' =
          existingHasSpecificType && !candidateHasSpecificType
            ? existingRefType
            : candidateHasSpecificType && !existingHasSpecificType
              ? refType
              : base.refType === 'pull_request'
                ? 'pull_request'
                : 'issue';
        const finalResourceType: GitHubResourceType =
          existingHasSpecificType || candidateHasSpecificType ? finalRefType : 'unknown';
        const finalCanonicalKey = buildCanonicalResourceKey({
          owner: finalOwner,
          repo: base.refRepoName,
          resourceType: finalResourceType,
          number: raw.ref.number,
        });

        const merged: TaskPrerequisite = {
          ...base,
          id: `${item.id}:ref:${finalCanonicalKey}`,
          refType: finalRefType,
          refOwner: finalOwner,
          canonicalKey: finalCanonicalKey,
          status: mergePrerequisiteStatus(existing, candidate, preferNext),
          fromCodeReview: existing.fromCodeReview || candidate.fromCodeReview,
          linkedItemId: existing.linkedItemId || candidate.linkedItemId,
          refUrl: existing.refUrl || candidate.refUrl,
          notedBy: candidate.fromCodeReview
            ? candidate.notedBy || existing.notedBy
            : existing.notedBy || candidate.notedBy,
          notedAt: candidate.fromCodeReview
            ? candidate.notedAt || existing.notedAt
            : existing.notedAt || candidate.notedAt,
          sourcePrNumber: existing.sourcePrNumber ?? candidate.sourcePrNumber,
        };

        if (existingKey !== `ref:${finalCanonicalKey}`) {
          deduped.delete(existingKey);
        }
        deduped.set(`ref:${finalCanonicalKey}`, merged);
      }
    } else if (raw.textLabel) {
      const normalizedTextKey = `text:${raw.textLabel
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()}`;
      if (normalizedTextKey.length <= 6) continue;

      const candidate: TaskPrerequisite = {
        id: `${item.id}:${normalizedTextKey.slice(0, 64)}`,
        label: raw.textLabel,
        refType: 'text',
        refNumber: null,
        refOwner: null,
        refRepoName: null,
        refUrl: null,
        canonicalKey: null,
        linkedItemId: null,
        status: raw.statusHint,
        source: raw.source,
        fromCodeReview: raw.fromCodeReview,
        notedBy: raw.notedBy,
        notedAt: raw.notedAt,
        sourcePrNumber: raw.sourcePrNumber,
      };

      const existing = deduped.get(normalizedTextKey);
      if (!existing) {
        deduped.set(normalizedTextKey, candidate);
      } else {
        deduped.set(normalizedTextKey, {
          ...existing,
          fromCodeReview: existing.fromCodeReview || candidate.fromCodeReview,
          status:
            existing.status === 'done' || candidate.status === 'done'
              ? 'done'
              : existing.status === 'open' || candidate.status === 'open'
                ? 'open'
                : 'unknown',
        });
      }
    }
  }

  return Array.from(deduped.values()).sort((a, b) => {
    const sDiff = statusRank(a.status) - statusRank(b.status);
    if (sDiff !== 0) return sDiff;
    if (a.fromCodeReview !== b.fromCodeReview) return a.fromCodeReview ? -1 : 1;
    return sourcePriority(b.source) - sourcePriority(a.source);
  });
}

export interface DetectedCycleInfo {
  /** Directed edges "fromId->toId" that belong to at least one actual dependency cycle. */
  circularEdges: Set<string>;
  /** Map from itemId to list of cycle paths (canonical keys) involving that item. */
  cyclesByItemId: Map<string, string[][]>;
  /** All distinct strongly connected components with >= 2 nodes (actual cycles). */
  sccs: string[][];
}

/**
 * Detects genuine circular dependencies in the confirmed open prerequisite graph
 * using Tarjan's Strongly Connected Components (SCC) algorithm.
 */
export function detectDependencyCycles(trackedItems: TrackedItem[]): DetectedCycleInfo {
  const activeById = new Map<string, TrackedItem>();
  const adj = new Map<string, string[]>();

  for (const item of trackedItems) {
    if (item.pendingKind === 'completed') continue;
    activeById.set(item.id, item);
  }

  for (const item of activeById.values()) {
    const targets: string[] = [];
    const seen = new Set<string>();
    for (const prereq of item.prerequisites) {
      if (prereq.status !== 'open' || !prereq.linkedItemId || prereq.linkedItemId === item.id) {
        continue;
      }
      if (!activeById.has(prereq.linkedItemId) || seen.has(prereq.linkedItemId)) continue;
      seen.add(prereq.linkedItemId);
      targets.push(prereq.linkedItemId);
    }
    adj.set(item.id, targets);
  }

  let indexCounter = 0;
  const indexMap = new Map<string, number>();
  const lowlinkMap = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  const strongConnect = (v: string) => {
    indexMap.set(v, indexCounter);
    lowlinkMap.set(v, indexCounter);
    indexCounter += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) || []) {
      if (!indexMap.has(w)) {
        strongConnect(w);
        lowlinkMap.set(v, Math.min(lowlinkMap.get(v)!, lowlinkMap.get(w)!));
      } else if (onStack.has(w)) {
        lowlinkMap.set(v, Math.min(lowlinkMap.get(v)!, indexMap.get(w)!));
      }
    }

    if (lowlinkMap.get(v) === indexMap.get(v)) {
      const component: string[] = [];
      while (stack.length > 0) {
        const w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
        if (w === v) break;
      }
      if (component.length >= 2) {
        sccs.push(component);
      }
    }
  };

  for (const id of activeById.keys()) {
    if (!indexMap.has(id)) {
      strongConnect(id);
    }
  }

  const circularEdges = new Set<string>();
  const cyclesByItemId = new Map<string, string[][]>();

  for (const scc of sccs) {
    const sccSet = new Set(scc);
    for (const u of scc) {
      for (const v of adj.get(u) || []) {
        if (sccSet.has(v)) {
          circularEdges.add(`${u}->${v}`);
        }
      }
    }

    // Find a concise representative cycle path starting at each node in this SCC via BFS shortest cycle
    for (const startId of scc) {
      const parent = new Map<string, string>();
      const queue: string[] = [];
      const visited = new Set<string>();

      for (const nextId of adj.get(startId) || []) {
        if (!sccSet.has(nextId)) continue;
        parent.set(nextId, startId);
        if (nextId === startId) break;
        visited.add(nextId);
        queue.push(nextId);
      }

      let foundPathIds: string[] | null = null;
      while (queue.length > 0 && !foundPathIds) {
        const curr = queue.shift()!;
        for (const nextId of adj.get(curr) || []) {
          if (!sccSet.has(nextId)) continue;
          if (nextId === startId) {
            const path: string[] = [startId];
            let node: string | undefined = curr;
            const rev: string[] = [];
            while (node && node !== startId) {
              rev.push(node);
              node = parent.get(node);
            }
            rev.reverse();
            path.push(...rev, startId);
            foundPathIds = path;
            break;
          }
          if (!visited.has(nextId)) {
            visited.add(nextId);
            parent.set(nextId, curr);
            queue.push(nextId);
          }
        }
      }

      if (foundPathIds) {
        const canonicalPath = foundPathIds.map((id) => {
          const it = activeById.get(id);
          return it ? canonicalItemKey(it) : id;
        });
        const existing = cyclesByItemId.get(startId) || [];
        existing.push(canonicalPath);
        cyclesByItemId.set(startId, existing);
      }
    }
  }

  return { circularEdges, cyclesByItemId, sccs };
}

/**
 * Resolves cross-item dependencies cleanly:
 * 1. Drops ONLY contradictory inferred reverse edges (`sub_issue` / `linked_pr_issue`)
 *    when the opposite direction has an explicit forward prerequisite.
 * 2. Preserves genuine explicit mutual/multi-node circular dependencies and detects actual cycles.
 * 3. Populates `blockingItems` strictly from confirmed open prerequisites of non-completed items.
 * 4. Computes canonical `prerequisiteCounts` (`total`, `completed`, `unresolved`, `unknown`) on every item.
 */
export function resolveCrossItemDependencies(trackedItems: TrackedItem[]): DetectedCycleInfo {
  const trackedItemById = new Map<string, TrackedItem>();
  for (const item of trackedItems) {
    trackedItemById.set(item.id, item);
  }

  const hasExplicitForwardPrereq = (fromId: string, toId: string): boolean => {
    const fromItem = trackedItemById.get(fromId);
    if (!fromItem) return false;
    return fromItem.prerequisites.some(
      (p) => p.linkedItemId === toId && isExplicitForwardPrerequisiteSource(p.source),
    );
  };

  // Step 1: Break accidental false reciprocals caused by inferred reverse edges (sub_issue / linked_pr_issue)
  // when the target explicitly declares a forward prerequisite in the opposite direction.
  // Genuine explicit cycles (explicit forward in BOTH directions) are preserved!
  for (const item of trackedItems) {
    if (item.prerequisites.length === 0) continue;
    item.prerequisites = item.prerequisites.filter((p) => {
      if (!p.linkedItemId) return true;
      if (
        !isExplicitForwardPrerequisiteSource(p.source) &&
        hasExplicitForwardPrereq(p.linkedItemId, item.id)
      ) {
        return false;
      }
      return true;
    });
  }

  // Step 2: Detect actual circular dependencies in the remaining confirmed open prerequisite graph
  const cycleInfo = detectDependencyCycles(trackedItems);

  for (const item of trackedItems) {
    for (const prereq of item.prerequisites) {
      if (
        prereq.status === 'open' &&
        prereq.linkedItemId &&
        cycleInfo.circularEdges.has(`${item.id}->${prereq.linkedItemId}`)
      ) {
        prereq.isCircular = true;
      } else if (prereq.isCircular) {
        delete prereq.isCircular;
      }
    }
    const itemCycles = cycleInfo.cyclesByItemId.get(item.id);
    if (itemCycles && itemCycles.length > 0) {
      item.dependencyCycles = itemCycles;
    } else if (item.dependencyCycles) {
      delete item.dependencyCycles;
    }
  }

  // Step 3: Populate blockingItems strictly from confirmed open prerequisites
  const blockingMapByTargetId = new Map<string, Map<string, DependentItemRef>>();
  for (const item of trackedItems) {
    if (item.pendingKind === 'completed') continue;
    for (const prereq of item.prerequisites) {
      if (prereq.status !== 'open' || !prereq.linkedItemId || prereq.linkedItemId === item.id) {
        continue;
      }
      const target = trackedItemById.get(prereq.linkedItemId);
      if (!target || target.pendingKind === 'completed') continue;
      let dependents = blockingMapByTargetId.get(target.id);
      if (!dependents) {
        dependents = new Map<string, DependentItemRef>();
        blockingMapByTargetId.set(target.id, dependents);
      }
      if (!dependents.has(item.id)) {
        const isCircular = cycleInfo.circularEdges.has(`${item.id}->${target.id}`);
        dependents.set(item.id, {
          id: item.id,
          kind: item.kind,
          number: item.number,
          owner: item.repoOwner || null,
          repoName: item.repoName,
          canonicalKey: canonicalItemKey(item),
          title: item.title,
          url: item.url,
          ...(isCircular ? { isCircular: true } : {}),
        });
      }
    }
  }

  for (const item of trackedItems) {
    const dependents = blockingMapByTargetId.get(item.id);
    item.blockingItems = dependents ? Array.from(dependents.values()) : [];
    item.prerequisiteCounts = computePrerequisiteCounts(item.prerequisites);
  }

  return cycleInfo;
}
