/**
 * Local cache of Jira snapshots and query results.
 *
 * The cache is separate from personal data, so a personal change never
 * rewrites Jira data and a refresh never rewrites personal data.
 */
import type { IssueChange, IssueSnapshot } from '../shared/types';

/** Current schema version of the cache. */
export const CACHE_SCHEMA_VERSION = 1;

/** Cached result of one JQL query. */
export interface CachedQuery {
  /** JQL that produced the result. */
  jql: string;
  /** Issue IDs in query order. */
  ids: string[];
  /** False when the result was cut by the page limit. */
  complete: boolean;
  /** Fetch time (ISO 8601). */
  fetchedAt: string;
  /** Error of the last attempt, for example invalid JQL. */
  error?: string;
}

/** Cache document of one Jira site and account. */
export interface CacheDoc {
  /** Schema version. */
  schemaVersion: number;
  /** Incremented on every saved change. */
  revision: number;
  /** Snapshots by Jira issue ID. */
  issues: Record<string, IssueSnapshot>;
  /** Query results by query ID ("assigned" or "smart:<container id>"). */
  queries: Record<string, CachedQuery>;
  /** Last successful refresh (ISO 8601). */
  lastSyncAt?: string;
  /** Last refresh error. */
  lastError?: string;
  /** Start of the last refresh attempt of any window (ISO 8601), so other windows skip their timer. */
  lastAttemptAt?: string;
  /** Window that refreshes now, so automatic refreshes of other windows do not overlap with it. */
  refreshLease?: RefreshLease;
  /**
   * Snapshots that the last refresh compared, by issue ID. Only refreshes
   * write them, so a search or a detail load cannot hide a change.
   */
  baseline?: Record<string, IssueSnapshot>;
  /**
   * Detected changes that are not yet stored in the personal data: batch ID →
   * issue ID → changes. They survive a failed write and are delivered by the
   * next refresh. The personal data remembers delivered batch IDs, so a batch
   * is never applied twice.
   */
  pendingChanges?: Record<string, Record<string, IssueChange[]>>;
}

/** Claim of one window on the refresh. */
export interface RefreshLease {
  /** Random ID of the window's sync service. Contains no user data. */
  owner: string;
  /** Expiry (ISO 8601). Another window can take over an expired lease, for example of a crashed window. */
  until: string;
}

/** Creates an empty cache. */
export function emptyCache(): CacheDoc {
  return { schemaVersion: CACHE_SCHEMA_VERSION, revision: 0, issues: {}, queries: {} };
}

/** Reads a cache file. Unknown versions start from an empty cache. */
export function migrateCache(raw: unknown): CacheDoc {
  if (!raw || typeof raw !== 'object') {
    return emptyCache();
  }
  const value = raw as Partial<CacheDoc>;
  if (value.schemaVersion !== CACHE_SCHEMA_VERSION) {
    return emptyCache();
  }
  return {
    schemaVersion: CACHE_SCHEMA_VERSION,
    revision: typeof value.revision === 'number' ? value.revision : 0,
    issues: value.issues ?? {},
    queries: value.queries ?? {},
    lastSyncAt: value.lastSyncAt,
    lastError: value.lastError,
    lastAttemptAt: value.lastAttemptAt,
    refreshLease: value.refreshLease,
    baseline: value.baseline,
    pendingChanges: value.pendingChanges,
  };
}

/**
 * Stores fresh snapshots. An older snapshot never replaces a newer one,
 * which matters when two windows refresh at the same time.
 */
export function mergeIssues(cache: CacheDoc, issues: IssueSnapshot[]): void {
  for (const issue of issues) {
    const current = cache.issues[issue.id];
    if (!current || current.fetchedAt <= issue.fetchedAt) {
      cache.issues[issue.id] = issue;
    }
  }
}

/**
 * Marks issues that Jira confirmed as missing or not accessible.
 * Details are removed. The ID and the last known key stay for display.
 */
export function markUnavailable(cache: CacheDoc, issueIds: string[], fetchedAt: string): void {
  for (const id of issueIds) {
    const current = cache.issues[id];
    if (current && current.fetchedAt > fetchedAt) {
      // A newer snapshot from another refresh wins.
      continue;
    }
    cache.issues[id] = {
      id,
      key: current?.key ?? id,
      summary: '',
      status: 'Unavailable',
      statusCategory: 'unknown',
      unavailable: true,
      fetchedAt,
    };
  }
}
