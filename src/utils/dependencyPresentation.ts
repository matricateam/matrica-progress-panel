import type {
  ExternalWaitingEntry,
  PendingKind,
  PersonInfo,
  PrerequisiteCounts,
  TaskPrerequisite,
  TrackedItem,
} from '../types.ts';
import { getItemPrerequisiteCounts } from './dependencyCounts.ts';
import { PENDING_KIND_META } from './formatters.ts';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'] as const;

/**
 * Formats integer counts with Persian digits for natural Persian UI copy
 * while keeping Latin repository names and technical identifiers untouched.
 */
export function toPersianDigits(value: number | string): string {
  return String(value).replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)] ?? digit);
}

export type SummarySegmentKind = 'open' | 'unknown' | 'done' | 'all_done';

export interface PrerequisiteSummarySegment {
  kind: SummarySegmentKind;
  count: number;
  text: string;
}

export interface PrerequisiteProgressProportions {
  completedPct: number;
  unresolvedPct: number;
  unknownPct: number;
}

export interface PrerequisiteSummaryModel {
  counts: PrerequisiteCounts;
  allCompleted: boolean;
  hasUnresolved: boolean;
  hasUnknown: boolean;
  collapsedSegments: PrerequisiteSummarySegment[];
  compactSegments: PrerequisiteSummarySegment[];
  progress: PrerequisiteProgressProportions;
  ariaSummary: string;
}

/**
 * Derives consistent, semantic prerequisite summary segments and proportional
 * progress widths strictly from the canonical Phase 1 PrerequisiteCounts.
 * Never classifies unknown prerequisites as completed.
 */
export function buildPrerequisiteSummaryModel(
  counts: PrerequisiteCounts,
): PrerequisiteSummaryModel {
  const allCompleted =
    counts.total > 0 &&
    counts.completed === counts.total &&
    counts.unresolved === 0 &&
    counts.unknown === 0;

  const hasUnresolved = counts.unresolved > 0;
  const hasUnknown = counts.unknown > 0;

  const collapsedSegments: PrerequisiteSummarySegment[] = [];
  const compactSegments: PrerequisiteSummarySegment[] = [];

  if (counts.total > 0) {
    if (allCompleted) {
      collapsedSegments.push({
        kind: 'all_done',
        count: counts.completed,
        text: 'تمام پیش‌نیازها تکمیل شده‌اند',
      });
      compactSegments.push({
        kind: 'all_done',
        count: counts.completed,
        text: 'تمام پیش‌نیازها تکمیل شده‌اند',
      });
    } else {
      if (counts.unresolved > 0) {
        const openText = `${toPersianDigits(counts.unresolved)} پیش‌نیاز باز`;
        collapsedSegments.push({
          kind: 'open',
          count: counts.unresolved,
          text: openText,
        });
        compactSegments.push({
          kind: 'open',
          count: counts.unresolved,
          text: openText,
        });
      }

      if (counts.unknown > 0) {
        const unknownText =
          counts.unresolved > 0
            ? `${toPersianDigits(counts.unknown)} نامشخص`
            : `${toPersianDigits(counts.unknown)} پیش‌نیاز نامشخص`;
        collapsedSegments.push({
          kind: 'unknown',
          count: counts.unknown,
          text: unknownText,
        });
        compactSegments.push({
          kind: 'unknown',
          count: counts.unknown,
          text: unknownText,
        });
      }

      if (counts.completed > 0) {
        collapsedSegments.push({
          kind: 'done',
          count: counts.completed,
          text: `${toPersianDigits(counts.completed)} تکمیل‌شده`,
        });
      }
    }
  }

  let completedPct = 0;
  let unresolvedPct = 0;
  let unknownPct = 0;
  if (counts.total > 0) {
    completedPct = (counts.completed / counts.total) * 100;
    unresolvedPct = (counts.unresolved / counts.total) * 100;
    unknownPct = Math.max(0, 100 - completedPct - unresolvedPct);
  }

  const ariaSummary =
    counts.total === 0
      ? ''
      : allCompleted
        ? `تمام پیش‌نیازها تکمیل شده‌اند (${toPersianDigits(counts.completed)} مورد)`
        : collapsedSegments.map((s) => s.text).join(' · ');

  return {
    counts,
    allCompleted,
    hasUnresolved,
    hasUnknown,
    collapsedSegments,
    compactSegments,
    progress: {
      completedPct,
      unresolvedPct,
      unknownPct,
    },
    ariaSummary,
  };
}

/**
 * Formats the quiet downstream dependent count label.
 */
export function formatDependentCountLabel(count: number): string {
  if (count <= 0) return '';
  return `${toPersianDigits(count)} کار وابسته به این مورد`;
}

/**
 * Formats the subtle secondary confirmed downstream impact phrase, e.g.:
 * "آخرین پیش‌نیاز ۲ مورد"
 */
export function formatFinalPrerequisiteSummary(count: number): string {
  if (count <= 0) return '';
  return `آخرین پیش‌نیاز ${toPersianDigits(count)} مورد`;
}

/**
 * Formats the remaining prerequisite count for a downstream item still waiting
 * on other confirmed open prerequisites, e.g.: "۲ پیش‌نیاز دیگر"
 */
export function formatRemainingPrerequisitesLabel(count: number): string {
  if (count <= 0) return '';
  return `${toPersianDigits(count)} پیش‌نیاز دیگر`;
}

/**
 * Detects whether an item has any confirmed circular dependency from Phase 1 graph detection.
 */
export function hasConfirmedCircularDependency(
  item: Pick<TrackedItem, 'dependencyCycles' | 'prerequisites' | 'blockingItems'>,
): boolean {
  if ((item.dependencyCycles ?? []).length > 0) return true;
  if ((item.prerequisites ?? []).some((p) => Boolean(p.isCircular))) return true;
  if ((item.blockingItems ?? []).some((d) => Boolean(d.isCircular))) return true;
  return false;
}

export interface SupportingPrRef {
  key: string;
  number: number;
  owner: string | null;
  repoName: string;
  title: string | null;
  url: string | null;
  state: 'OPEN' | 'CLOSED' | 'MERGED' | null;
}

export interface UnifiedPrerequisiteItem {
  id: string;
  prerequisite: TaskPrerequisite;
  status: TaskPrerequisite['status'];
  refType: TaskPrerequisite['refType'];
  refNumber: number | null;
  refOwner: string | null;
  refRepoName: string | null;
  refUrl: string | null;
  linkedItemId: string | null;
  title: string;
  isCircular: boolean;
  fromCodeReview: boolean;
  nextActionPeople: PersonInfo[];
  nextActionRoleLabel: string | null;
  distinctIssueAssignees: PersonInfo[];
  actionablePendingKind: PendingKind | null;
  actionableStatusLabel: string;
  actionableStatusTone: 'amber' | 'coral' | 'violet' | 'emerald' | 'neutral';
  supportingPrs: SupportingPrRef[];
  matchesHighlight: boolean;
}

export interface UnifiedPrerequisitesResult {
  counts: PrerequisiteCounts;
  summary: PrerequisiteSummaryModel;
  hasCircular: boolean;
  open: UnifiedPrerequisiteItem[];
  unknown: UnifiedPrerequisiteItem[];
  done: UnifiedPrerequisiteItem[];
  /**
   * Transitive (depth-2) external waiting entries that do not correspond directly
   * to a top-level prerequisite in `item.prerequisites`. Kept separate so canonical
   * prerequisite totals are never inflated or duplicated.
   */
  transitiveWaitingEntries: ExternalWaitingEntry[];
}

function dedupePeopleById(people: ReadonlyArray<PersonInfo | null | undefined>): PersonInfo[] {
  const seen = new Set<string>();
  const result: PersonInfo[] = [];
  for (const person of people) {
    if (!person || seen.has(person.id)) continue;
    seen.add(person.id);
    result.push(person);
  }
  return result;
}

function normalizeOwnerRepoNum(
  owner: string | null | undefined,
  repo: string | null | undefined,
  num: number | null | undefined,
): { full: string | null; short: string | null } {
  if (num == null || !repo) return { full: null, short: null };
  const cleanRepo = repo.trim().toLowerCase();
  const cleanOwner = (owner || '').trim().toLowerCase();
  return {
    full: cleanOwner ? `${cleanOwner}/${cleanRepo}#${num}` : null,
    short: `${cleanRepo}#${num}`,
  };
}

function doesExternalEntryMatchPrerequisite(
  ext: ExternalWaitingEntry,
  prereq: TaskPrerequisite,
  currentRepoName: string,
  currentRepoOwner?: string | null,
): boolean {
  if (prereq.linkedItemId && ext.targetItemId && prereq.linkedItemId === ext.targetItemId) {
    return true;
  }

  if (
    prereq.canonicalKey &&
    ext.targetCanonicalKey &&
    prereq.canonicalKey.toLowerCase() === ext.targetCanonicalKey.toLowerCase()
  ) {
    return true;
  }

  if (prereq.refNumber != null) {
    const pRepo = prereq.refRepoName || currentRepoName;
    const pOwner =
      prereq.refOwner ||
      (pRepo.toLowerCase() === currentRepoName.toLowerCase() ? currentRepoOwner || null : null);
    const pKey = normalizeOwnerRepoNum(pOwner, pRepo, prereq.refNumber);

    const extTargetKey = normalizeOwnerRepoNum(
      ext.targetOwner,
      ext.targetRepoName || currentRepoName,
      ext.targetNumber,
    );
    if (pKey.full && extTargetKey.full && pKey.full === extTargetKey.full) return true;
    if ((!pKey.full || !extTargetKey.full) && pKey.short && extTargetKey.short && pKey.short === extTargetKey.short) {
      return true;
    }

    if (prereq.refType === 'pull_request' && ext.prNumber != null) {
      const extPrKey = normalizeOwnerRepoNum(
        ext.prOwner ?? ext.targetOwner,
        ext.prRepoName ?? ext.targetRepoName ?? currentRepoName,
        ext.prNumber,
      );
      if (pKey.full && extPrKey.full && pKey.full === extPrKey.full) return true;
      if ((!pKey.full || !extPrKey.full) && pKey.short && extPrKey.short && pKey.short === extPrKey.short) {
        return true;
      }
    }
  }

  return false;
}

function getNextActionRoleLabel(
  kind: PendingKind | null,
  fromCodeReview: boolean,
  hasActors: boolean,
): string | null {
  if (!hasActors) return null;
  // Only prefix with an explicit role when the next actor is specifically a code reviewer
  // (distinguishing the reviewer from the issue assignee without repeating the action label).
  if (kind === 'code_review' || (kind == null && fromCodeReview)) return 'ریویوئر';
  return null;
}

function getActionableStatusPresentation(
  status: TaskPrerequisite['status'],
  pendingKind: PendingKind | null,
  fromCodeReview: boolean,
): { label: string; tone: UnifiedPrerequisiteItem['actionableStatusTone'] } {
  if (status === 'done') {
    return { label: 'تکمیل‌شده', tone: 'emerald' };
  }
  if (status === 'unknown') {
    return { label: 'وضعیت نامشخص', tone: 'neutral' };
  }

  if (pendingKind && PENDING_KIND_META[pendingKind]) {
    const meta = PENDING_KIND_META[pendingKind];
    let tone: UnifiedPrerequisiteItem['actionableStatusTone'] = 'amber';
    if (pendingKind === 'changes_requested' || pendingKind === 'blocked') {
      tone = 'coral';
    } else if (
      pendingKind === 'commented_awaiting_author' ||
      pendingKind === 'mentioned_awaiting_response' ||
      pendingKind === 'waiting_on_external'
    ) {
      tone = 'violet';
    } else if (pendingKind === 'ready_to_merge' || pendingKind === 'completed') {
      tone = 'emerald';
    } else if (
      pendingKind === 'implementation' ||
      pendingKind === 'unassigned_implementation' ||
      pendingKind === 'backlog'
    ) {
      tone = 'amber';
    } else if (pendingKind === 'code_review' || pendingKind === 'unassigned_review') {
      tone = 'amber';
    }
    return { label: meta.shortLabel, tone };
  }

  if (fromCodeReview) {
    return { label: 'نیاز به اقدام کد ریویو', tone: 'amber' };
  }

  return { label: 'در انتظار انجام', tone: 'amber' };
}

/**
 * Unifies Phase 1 `item.prerequisites`, `item.externalWaitingOn`, and optional
 * `itemsById` lookup into a single deduplicated, status-grouped model.
 * Preserves canonical `getItemPrerequisiteCounts(item)` invariants across all views.
 */
export function buildUnifiedPrerequisites(
  item: TrackedItem,
  options: {
    itemsById?: ReadonlyMap<string, TrackedItem>;
    highlightPersonId?: string | null;
  } = {},
): UnifiedPrerequisitesResult {
  const { itemsById, highlightPersonId = null } = options;
  const counts = getItemPrerequisiteCounts(item);
  const summary = buildPrerequisiteSummaryModel(counts);
  const externalEntries = item.externalWaitingOn ?? [];
  const matchedExternalIds = new Set<string>();

  const open: UnifiedPrerequisiteItem[] = [];
  const unknown: UnifiedPrerequisiteItem[] = [];
  const done: UnifiedPrerequisiteItem[] = [];

  for (const prereq of item.prerequisites ?? []) {
    const linkedItem =
      prereq.linkedItemId && itemsById ? itemsById.get(prereq.linkedItemId) ?? null : null;

    const matchedExternal = externalEntries.filter((ext) =>
      doesExternalEntryMatchPrerequisite(ext, prereq, item.repoName, item.repoOwner),
    );
    for (const ext of matchedExternal) {
      matchedExternalIds.add(ext.id);
    }

    // Collect person(s) currently responsible for the next action
    const extActors = matchedExternal
      .map((ext) => ext.person)
      .filter((p): p is PersonInfo => Boolean(p));

    const highlightedExt = highlightPersonId
      ? matchedExternal.find((ext) => ext.person?.id === highlightPersonId)
      : undefined;

    const nextActionPeople =
      prereq.status === 'open'
        ? dedupePeopleById([
            ...extActors,
            ...(linkedItem?.waitingOn ?? []),
            ...(prereq.waitingOn ?? []),
          ])
        : [];

    // Distinguish issue assignee(s) from the person currently responsible for next action
    const issueAssignees = dedupePeopleById(linkedItem?.assignees ?? []);
    const nextActionIds = new Set(nextActionPeople.map((p) => p.id));
    const distinctIssueAssignees =
      prereq.status === 'open'
        ? issueAssignees.filter((assignee) => !nextActionIds.has(assignee.id))
        : [];

    const actionablePendingKind: PendingKind | null =
      prereq.status !== 'open'
        ? null
        : highlightedExt?.pendingKind ??
          matchedExternal[0]?.pendingKind ??
          linkedItem?.pendingKind ??
          prereq.pendingKind ??
          null;

    const statusPresentation = getActionableStatusPresentation(
      prereq.status,
      actionablePendingKind,
      prereq.fromCodeReview,
    );

    const nextActionRoleLabel =
      prereq.status === 'open'
        ? getNextActionRoleLabel(
            actionablePendingKind,
            prereq.fromCodeReview,
            nextActionPeople.length > 0,
          )
        : null;

    // Collect supporting implementation PRs strictly when prerequisite is an issue (not itself a PR)
    const supportingPrMap = new Map<string, SupportingPrRef>();
    if (prereq.refType !== 'pull_request') {
      for (const ext of matchedExternal) {
        if (ext.prNumber != null && ext.targetKind !== 'pull_request') {
          const repoName = ext.prRepoName ?? ext.targetRepoName ?? prereq.refRepoName ?? item.repoName;
          const owner = ext.prOwner ?? ext.targetOwner ?? prereq.refOwner ?? null;
          const key = `${(owner || '').toLowerCase()}/${repoName.toLowerCase()}#${ext.prNumber}`;
          if (!supportingPrMap.has(key)) {
            supportingPrMap.set(key, {
              key,
              number: ext.prNumber,
              owner,
              repoName,
              title: null,
              url: ext.prUrl ?? null,
              state: 'OPEN',
            });
          }
        }
      }

      if (linkedItem && linkedItem.kind !== 'pull_request') {
        const openPrs = linkedItem.linkedPrs.filter((pr) => pr.state === 'OPEN');
        const relevantPrs = openPrs.length > 0 ? openPrs : linkedItem.linkedPrs.slice(0, 1);
        for (const pr of relevantPrs) {
          const repoName = pr.repoName || linkedItem.repoName;
          const owner = pr.repoOwner ?? linkedItem.repoOwner ?? null;
          const key = `${(owner || '').toLowerCase()}/${repoName.toLowerCase()}#${pr.number}`;
          const existing = supportingPrMap.get(key);
          if (!existing) {
            supportingPrMap.set(key, {
              key,
              number: pr.number,
              owner,
              repoName,
              title: pr.title,
              url: pr.url,
              state: pr.state,
            });
          } else {
            existing.title = existing.title || pr.title;
            existing.url = existing.url || pr.url;
            existing.state = pr.state;
          }
        }
      }
    }

    const matchesHighlight = Boolean(
      highlightPersonId && nextActionPeople.some((p) => p.id === highlightPersonId),
    );

    const unified: UnifiedPrerequisiteItem = {
      id: prereq.id,
      prerequisite: prereq,
      status: prereq.status,
      refType: prereq.refType,
      refNumber: prereq.refNumber ?? null,
      refOwner: prereq.refOwner ?? linkedItem?.repoOwner ?? null,
      refRepoName: prereq.refRepoName ?? linkedItem?.repoName ?? null,
      refUrl: prereq.refUrl ?? linkedItem?.url ?? null,
      linkedItemId: prereq.linkedItemId ?? null,
      title: prereq.label || linkedItem?.title || '',
      isCircular: Boolean(prereq.isCircular),
      fromCodeReview: Boolean(prereq.fromCodeReview),
      nextActionPeople,
      nextActionRoleLabel,
      distinctIssueAssignees,
      actionablePendingKind,
      actionableStatusLabel: statusPresentation.label,
      actionableStatusTone: statusPresentation.tone,
      supportingPrs: Array.from(supportingPrMap.values()),
      matchesHighlight,
    };

    if (prereq.status === 'open') {
      open.push(unified);
    } else if (prereq.status === 'done') {
      done.push(unified);
    } else {
      unknown.push(unified);
    }
  }

  // Prioritize highlighted person and confirmed circular dependencies within open prerequisites
  open.sort((a, b) => {
    if (a.matchesHighlight !== b.matchesHighlight) return a.matchesHighlight ? -1 : 1;
    if (a.isCircular !== b.isCircular) return a.isCircular ? -1 : 1;
    return 0;
  });

  // Preserve any unmatched transitive depth-2 external waiting entries without duplicating direct prerequisites
  const transitiveWaitingEntries = externalEntries.filter((ext) => !matchedExternalIds.has(ext.id));

  return {
    counts,
    summary,
    hasCircular: hasConfirmedCircularDependency(item),
    open,
    unknown,
    done,
    transitiveWaitingEntries,
  };
}
