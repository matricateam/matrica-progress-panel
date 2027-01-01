import type { PrerequisiteCounts, TaskPrerequisite, TrackedItem } from '../types';

/**
 * Computes consistent prerequisite counts with the invariant:
 * total === completed + unresolved + unknown.
 * Never assumes the difference between total and unresolved represents completed work.
 */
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

/**
 * Returns canonical counts for a TrackedItem, falling back to computing from
 * `item.prerequisites` when `item.prerequisiteCounts` is absent or stale.
 */
export function getItemPrerequisiteCounts(
  item: Pick<TrackedItem, 'prerequisites' | 'prerequisiteCounts'>,
): PrerequisiteCounts {
  const computed = computePrerequisiteCounts(item.prerequisites ?? []);
  const provided = item.prerequisiteCounts;
  if (
    provided &&
    provided.total === computed.total &&
    provided.completed === computed.completed &&
    provided.unresolved === computed.unresolved &&
    provided.unknown === computed.unknown
  ) {
    return provided;
  }
  return computed;
}

/**
 * Formats a concise status breakdown (only non-zero buckets), e.g.:
 * "8 باز، 4 نامشخص" or "5 باز، 2 نامشخص، 1 انجام‌شده".
 */
export function formatPrerequisiteBreakdown(counts: PrerequisiteCounts): string {
  const parts: string[] = [];
  if (counts.unresolved > 0) parts.push(`${counts.unresolved} باز`);
  if (counts.unknown > 0) parts.push(`${counts.unknown} نامشخص`);
  if (counts.completed > 0) parts.push(`${counts.completed} انجام‌شده`);
  return parts.join('، ');
}

/**
 * Formats a single consistent summary phrase for prerequisites so summary and expanded
 * views always report the exact same total and never conflate unknown with completed.
 */
export function formatPrerequisiteSummaryText(counts: PrerequisiteCounts): string {
  if (counts.total === 0) return '';
  if (counts.completed === counts.total) {
    return `${counts.total} پیش‌نیاز انجام‌شده`;
  }
  if (counts.unresolved === counts.total) {
    return `وابسته به ${counts.total} پیش‌نیاز`;
  }
  if (counts.unknown === counts.total) {
    return `${counts.total} پیش‌نیاز (وضعیت نامشخص)`;
  }
  return `${counts.total} پیش‌نیاز (${formatPrerequisiteBreakdown(counts)})`;
}
