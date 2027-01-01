import type { ProjectStatusResponse } from '../types';

/**
 * Must stay synchronized with server/syncReliability.ts SNAPSHOT_SCHEMA_VERSION.
 * Bumped to v2 for Phase 1 canonical dependency identity and count schema so
 * incompatible pre-Phase-1 snapshots are never silently displayed as current data.
 */
export const SNAPSHOT_SCHEMA_VERSION = 2;
export const SNAPSHOT_STORAGE_KEY = 'riton-last-project-snapshot-v2';
export const LEGACY_SNAPSHOT_STORAGE_KEYS: readonly string[] = [
  'riton-last-project-snapshot-v1',
];

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isValidCurrentSnapshot(
  candidate: unknown,
): candidate is ProjectStatusResponse {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Partial<ProjectStatusResponse>;
  if (obj.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) return false;
  if (!Array.isArray(obj.items) || !Array.isArray(obj.repositories)) return false;
  if (typeof obj.fetchedAt !== 'string' || !obj.fetchedAt.trim()) return false;
  if (!obj.summary || typeof obj.summary !== 'object') return false;
  return true;
}

export function parseAndValidateCachedSnapshot(
  raw: string | null | undefined,
): ProjectStatusResponse | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidCurrentSnapshot(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearLegacyCachedSnapshots(storage?: StorageLike | null): void {
  const target = storage ?? getDefaultStorage();
  if (!target) return;
  for (const legacyKey of LEGACY_SNAPSHOT_STORAGE_KEYS) {
    try {
      target.removeItem(legacyKey);
    } catch {
      // Ignore storage access errors
    }
  }
}

export function loadCachedSnapshot(
  storage?: StorageLike | null,
): ProjectStatusResponse | null {
  const target = storage ?? getDefaultStorage();
  if (!target) return null;

  clearLegacyCachedSnapshots(target);

  try {
    const raw = target.getItem(SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const valid = parseAndValidateCachedSnapshot(raw);
    if (!valid) {
      // Discard incompatible or corrupted cached snapshot so pre-Phase-1 data cannot leak
      try {
        target.removeItem(SNAPSHOT_STORAGE_KEY);
      } catch {
        // Ignore removal errors
      }
      return null;
    }
    return valid;
  } catch {
    return null;
  }
}

export function saveCachedSnapshot(
  snapshot: ProjectStatusResponse,
  storage?: StorageLike | null,
): boolean {
  const target = storage ?? getDefaultStorage();
  if (!target) return false;
  if (snapshot.isStale) return false;
  if (!isValidCurrentSnapshot(snapshot)) return false;

  try {
    clearLegacyCachedSnapshots(target);
    target.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    // Ignore storage quota errors
    return false;
  }
}
