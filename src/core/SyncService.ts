/**
 * Refreshes the local Jira snapshot.
 *
 * Only one refresh runs at a time. A failed refresh keeps the last snapshot.
 * Windows of one profile share automatic refreshes through a lease and the
 * last attempt time in the cache, so only one window polls Jira per interval.
 * An issue missing from a JQL result is not treated as deleted: issues in
 * personal lists are read separately by ID.
 */
import { randomUUID } from 'node:crypto';
import { JiraError, type ChangeHistory, type JiraClient } from '../jira/JiraClient';
import { parseQuery } from '../jira/query';
import type { CommentNote } from '../jira/mapping';
import type { IssueSnapshot, SyncInfo } from '../shared/types';
import { markUnavailable, mergeIssues, type CacheDoc, type CachedQuery } from '../store/cache';
import type { ProfileStore } from '../store/ProfileStore';
import { commentCandidates, detectChanges, timeOf } from './changes';
import { ASSIGNED_QUERY, CollectionBuilder, INVOLVED_QUERY, smartQueryId } from './collections';
import { deliverChangeBatch } from './personal';

/** Issues whose change history is read per refresh. Others use snapshot differences. */
const MAX_HISTORY_ISSUES = 200;

/**
 * Issues whose latest comments are read per refresh, to tell comments from
 * other changes. Others keep the generic entry.
 */
const MAX_COMMENT_ISSUES = 20;

/** Comment requests that run at the same time. */
const COMMENT_PARALLEL = 5;

/** How long a refresh lease blocks automatic refreshes of other windows. */
const LEASE_MS = 2 * 60_000;

/** Share of the interval after an attempt in which other windows skip their automatic refresh. */
const RECENT_SHARE = 0.9;

/** Result of a search in the "Search Jira" collection. */
export interface SearchOutcome {
  /** JQL that ran, if any. */
  jql?: string;
  /** Found issue IDs in result order. */
  ids: string[];
  /** False when not all pages were loaded. */
  complete: boolean;
}

/** Sync settings. */
export interface SyncOptions {
  /** Maximum number of issues per query. */
  maxIssues: () => number;
  /** Current time. */
  now?: () => Date;
  /** Whether the "Notifications" flow is on. Off: no change detection and no history requests. */
  updatesEnabled?: () => boolean;
  /**
   * Calls `renew` regularly while a refresh runs and returns a function that
   * stops it. Default: every half of the lease time.
   */
  leaseTimer?: (renew: () => Promise<void>) => () => void;
}

/** Default lease renewal: a timer that does not keep the process alive. */
function defaultLeaseTimer(renew: () => Promise<void>): () => void {
  const timer = setInterval(() => void renew(), LEASE_MS / 2);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** Keeps the local snapshot of Jira data fresh. */
export class SyncService {
  private running: Promise<void> | undefined;
  private queued: Promise<void> | undefined;
  private status: SyncInfo = { loading: false };
  private readonly listeners = new Set<(status: SyncInfo) => void>();
  private readonly authListeners = new Set<() => void>();
  private readonly now: () => Date;
  /** Random lease owner ID of this window. */
  private readonly owner = randomUUID();

  constructor(
    private readonly client: JiraClient,
    private readonly store: ProfileStore,
    private readonly options: SyncOptions
  ) {
    this.now = options.now ?? (() => new Date());
  }

  /** Current status. */
  get info(): SyncInfo {
    const cache = this.store.cache.current;
    return {
      ...this.status,
      lastSyncAt: cache.lastSyncAt,
      error: this.status.loading ? undefined : (this.status.error ?? cache.lastError),
    };
  }

  /** Registers a status listener. */
  onDidChangeStatus(listener: (status: SyncInfo) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Registers a listener for rejected credentials. */
  onAuthFailure(listener: () => void): () => void {
    this.authListeners.add(listener);
    return () => this.authListeners.delete(listener);
  }

  private setStatus(patch: Partial<SyncInfo>): void {
    this.status = { ...this.status, ...patch };
    const info = this.info;
    this.listeners.forEach((listener) => listener(info));
  }

  /**
   * Starts a refresh requested by the user. It always runs, also while another
   * window refreshes. While one runs, a second request queues exactly one
   * more refresh after it, so a JQL change made meanwhile is loaded too.
   * Refreshes never overlap.
   */
  refresh(): Promise<void> {
    if (this.running) {
      this.queued ??= this.running.then(() => {
        this.queued = undefined;
        return this.refresh();
      });
      return this.queued;
    }
    return this.exclusive().then(() => undefined);
  }

  /**
   * Starts an automatic refresh, unless this window is busy or any window of
   * the profile refreshes now or refreshed recently. Other windows get the data
   * through the shared cache file.
   *
   * @param intervalMs Refresh interval. A refresh started within 90 % of it counts as recent.
   * @returns True when the refresh ran.
   */
  refreshIfDue(intervalMs: number): Promise<boolean> {
    if (this.running || !this.mayClaim(this.store.cache.current, this.now(), intervalMs)) {
      return Promise.resolve(false);
    }
    return this.exclusive(intervalMs);
  }

  /** Runs one refresh and marks this window busy until it ends. */
  private exclusive(intervalMs?: number): Promise<boolean> {
    const run = this.run(intervalMs).finally(() => {
      this.running = undefined;
    });
    this.running = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  /**
   * True when this window may start an automatic refresh: no unexpired lease of
   * another window exists and the last attempt of any window is not recent.
   * Times far in the future, for example after a clock change, are ignored.
   */
  private mayClaim(cache: CacheDoc, now: Date, intervalMs: number): boolean {
    const lease = cache.refreshLease;
    const leaseLeft = lease ? Date.parse(lease.until) - now.getTime() : 0;
    if (lease && lease.owner !== this.owner && leaseLeft > 0 && leaseLeft <= LEASE_MS) {
      return false;
    }
    const sinceAttempt = cache.lastAttemptAt
      ? now.getTime() - Date.parse(cache.lastAttemptAt)
      : Number.NaN;
    return !(sinceAttempt >= 0 && sinceAttempt < intervalMs * RECENT_SHARE);
  }

  /**
   * Refreshes the snapshot.
   *
   * @param intervalMs Set for an automatic refresh, which is skipped when another window claimed it.
   * @returns False when the automatic refresh was skipped.
   */
  private async run(intervalMs?: number): Promise<boolean> {
    // The time is read under the cache lock, so it is never older than a
    // lease or an attempt that another window wrote before this one.
    let fetchedAt = '';
    const claim = (cache: CacheDoc): boolean => {
      const now = this.now();
      if (intervalMs !== undefined && !this.mayClaim(cache, now, intervalMs)) {
        return false;
      }
      fetchedAt = now.toISOString();
      cache.refreshLease = {
        owner: this.owner,
        until: new Date(now.getTime() + LEASE_MS).toISOString(),
      };
      cache.lastAttemptAt = fetchedAt;
      return true;
    };
    try {
      const { result: claimed } = await this.store.cache.update(claim, { write: (value) => value });
      if (!claimed) {
        return false;
      }
    } catch (error) {
      // The shared cache is not writable. Show it in this window only.
      this.setStatus({
        loading: false,
        error: error instanceof Error ? error.message : 'Refresh failed.',
      });
      throw error;
    }
    this.setStatus({ loading: true, error: undefined, progress: 'Loading assigned issues' });
    // A refresh can outlast the lease, for example while Jira asks to wait
    // (HTTP 429). Renewing it keeps other windows from starting their own.
    const stopRenewal = (this.options.leaseTimer ?? defaultLeaseTimer)(() =>
      this.renewLease().catch(() => undefined)
    );
    try {
      // Changes that a failed write left pending are stored first.
      await this.deliverPending().catch(() => undefined);
      const doc = this.store.personal.current;
      const maxIssues = this.options.maxIssues();
      const queries: Record<string, CachedQuery> = {};
      const issues: IssueSnapshot[] = [];

      const assigned = await this.client.search(doc.settings.inboxJql, maxIssues, (loaded) =>
        this.setStatus({ progress: `Loading assigned issues: ${loaded}` })
      );
      issues.push(...assigned.issues);
      queries[ASSIGNED_QUERY] = {
        jql: doc.settings.inboxJql,
        ids: assigned.issues.map((issue) => issue.id),
        complete: assigned.complete,
        fetchedAt,
      };

      // A query whose JQL Jira refuses is recorded with its error; the refresh goes on.
      const loadQuery = async (queryId: string, jql: string) => {
        try {
          const result = await this.client.search(jql, maxIssues);
          issues.push(...result.issues);
          queries[queryId] = {
            jql,
            ids: result.issues.map((issue) => issue.id),
            complete: result.complete,
            fetchedAt,
          };
        } catch (error) {
          if (!(error instanceof JiraError) || error.kind !== 'badRequest') {
            throw error;
          }
          queries[queryId] = { jql, ids: [], complete: false, fetchedAt, error: error.message };
        }
      };

      // Issues you are involved in (reporter, watcher) also feed Notifications.
      const watching = this.options.updatesEnabled?.() ?? true;
      const involvedActive = watching && Boolean(doc.settings.involvedJql);
      if (involvedActive) {
        this.setStatus({ progress: 'Loading issues you are involved in' });
        await loadQuery(INVOLVED_QUERY, doc.settings.involvedJql);
      }

      for (const container of doc.containers) {
        if (container.kind !== 'smart' || !container.jql) {
          continue;
        }
        this.setStatus({ progress: `Loading smart list "${container.name}"` });
        await loadQuery(smartQueryId(container.id), container.jql);
      }

      const loaded = new Set(issues.map((issue) => issue.id));
      const before = this.store.cache.current;
      // Issues that left "Assigned to me" are read once more, so the reason
      // (closed, reassigned) shows in "Notifications". An issue that left the query
      // but is still in a smart list counts too; it is just not read twice.
      const assignedNow = new Set(queries[ASSIGNED_QUERY]?.ids ?? []);
      const involvedNow = new Set(queries[INVOLVED_QUERY]?.ids ?? []);
      const leftAssigned = watching
        ? [
            ...(before.queries[ASSIGNED_QUERY]?.ids ?? []).filter((id) => !assignedNow.has(id)),
            // Only while the involved query runs: switching it off is not news.
            ...(involvedActive ? (before.queries[INVOLVED_QUERY]?.ids ?? []) : []).filter(
              (id) => !involvedNow.has(id) && !assignedNow.has(id)
            ),
          ]
        : [];
      const createdById = new Map(issues.map((issue) => [issue.id, issue.created]));
      // A changed JQL is not news: issues that only match the new query are not
      // reported as new. After an incomplete previous result, only issues
      // created since then are surely new.
      const newIn = (queryId: string, jql: string, now: Set<string>) => {
        const previous = before.queries[queryId];
        if (!watching || !previous || previous.jql !== jql || previous.error) {
          return [];
        }
        const known = new Set(previous.ids);
        return [...now].filter(
          (id) =>
            !known.has(id) &&
            (previous.complete || timeOf(createdById.get(id)) > timeOf(previous.fetchedAt))
        );
      };
      const newlyAssigned = newIn(ASSIGNED_QUERY, doc.settings.inboxJql, assignedNow);
      const newlyInvolved = newIn(INVOLVED_QUERY, doc.settings.involvedJql, involvedNow).filter(
        (id) => !assignedNow.has(id)
      );
      const tracked = [
        ...new Set([...new CollectionBuilder(doc, before).trackedIds(watching), ...leftAssigned]),
      ].filter((id) => !loaded.has(id));
      let missing: string[] = [];
      if (tracked.length) {
        this.setStatus({ progress: `Loading ${tracked.length} issues from your lists` });
        const fetched = await this.client.fetchByIds(tracked);
        issues.push(...fetched.issues);
        missing = fetched.missing;
      }

      // One snapshot per issue: an issue can be in several queries.
      const unique = [...new Map(issues.map((issue) => [issue.id, issue])).values()];
      // "Notifications" watches the Inbox: issues assigned to you, issues that just
      // left that query, and issues that were in "Notifications" before. Issues that
      // are only in folders or smart lists do not fill it.
      const watchedScope = new Set([
        ...assignedNow,
        ...involvedNow,
        ...leftAssigned,
        ...doc.watched,
      ]);
      const inScope = (id: string) => watchedScope.has(id);
      const histories = watching
        ? await this.loadHistories(
            unique.filter((issue) => inScope(issue.id)),
            before.baseline,
            new Set([...newlyAssigned, ...newlyInvolved])
          )
        : new Map<string, ChangeHistory[]>();
      const comments =
        watching && before.baseline
          ? await this.loadComments(
              commentCandidates(
                before.baseline,
                unique.filter((issue) => inScope(issue.id)),
                histories
              )
            )
          : new Map<string, CommentNote[]>();

      await this.store.cache.update((cache) => {
        // Compare with the baseline on disk. Another window may have stored newer
        // snapshots; those win and are neither compared nor replaced.
        const comparable = unique.filter(
          (issue) => !cache.issues[issue.id] || cache.issues[issue.id].fetchedAt <= issue.fetchedAt
        );
        const confirmedMissing = missing.filter(
          (id) => !cache.issues[id] || cache.issues[id].fetchedAt <= fetchedAt
        );
        const baseline = cache.baseline;
        if (watching && baseline) {
          // Each query is checked against its own previous result.
          const assignedOnDisk = new Set(cache.queries[ASSIGNED_QUERY]?.ids ?? []);
          const involvedOnDisk = new Set(cache.queries[INVOLVED_QUERY]?.ids ?? []);
          const detected = detectChanges({
            previous: baseline,
            fresh: comparable.filter((issue) => inScope(issue.id)),
            missing: confirmedMissing.filter(inScope),
            newSince: cache.queries[ASSIGNED_QUERY]?.fetchedAt,
            involvedSince: cache.queries[INVOLVED_QUERY]?.fetchedAt,
            newlyAssigned: newlyAssigned.filter((id) => !assignedOnDisk.has(id)),
            newlyInvolved: newlyInvolved.filter((id) => !involvedOnDisk.has(id)),
            histories,
            comments,
            myAccountId: this.store.identity.accountId,
            now: fetchedAt,
          });
          if (Object.keys(detected).length) {
            cache.pendingChanges = {
              ...cache.pendingChanges,
              [`${fetchedAt}:${this.owner}`]: detected,
            };
          }
        }
        mergeIssues(cache, issues);
        markUnavailable(cache, confirmedMissing, fetchedAt);

        // The next baseline: what this refresh compared. Issues that are no
        // longer refreshed drop out, so the baseline does not grow forever.
        const next: Record<string, IssueSnapshot> = {};
        for (const issue of unique) {
          const kept = comparable.includes(issue) ? issue : baseline?.[issue.id];
          if (kept) {
            next[issue.id] = kept;
          }
        }
        for (const id of confirmedMissing) {
          next[id] = cache.issues[id];
        }
        // A refresh that finished after this one already stored a newer baseline.
        if (!cache.lastSyncAt || cache.lastSyncAt <= fetchedAt) {
          cache.baseline = next;
        }

        const smartIds = new Set(
          doc.containers
            .filter((item) => item.kind === 'smart')
            .map((item) => smartQueryId(item.id))
        );
        for (const [id, query] of Object.entries(cache.queries)) {
          // A result newer than this refresh may belong to a smart list created meanwhile.
          if (id.startsWith('smart:') && !smartIds.has(id) && query.fetchedAt <= fetchedAt) {
            delete cache.queries[id];
          }
          // The involved query was switched off: its old result must not count later.
          if (id === INVOLVED_QUERY && !queries[INVOLVED_QUERY] && query.fetchedAt <= fetchedAt) {
            delete cache.queries[id];
          }
        }
        // A slower refresh of another window must not replace a newer result.
        for (const [id, query] of Object.entries(queries)) {
          if (!cache.queries[id] || cache.queries[id].fetchedAt <= query.fetchedAt) {
            cache.queries[id] = query;
          }
        }
        if (!cache.lastSyncAt || cache.lastSyncAt <= fetchedAt) {
          cache.lastSyncAt = fetchedAt;
          delete cache.lastError;
        }
        this.releaseLease(cache);
      });
      await this.deliverPending().catch(() =>
        // The changes stay pending in the cache and the next refresh stores them.
        this.setStatus({
          error: 'Could not save the changes for "Notifications". The next refresh retries.',
        })
      );
      this.setStatus({ loading: false, progress: undefined });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Refresh failed.';
      await this.store.cache
        .update((cache) => {
          // A newer successful refresh of another window keeps its clean status.
          if (!cache.lastSyncAt || cache.lastSyncAt <= fetchedAt) {
            cache.lastError = message;
          }
          this.releaseLease(cache);
        })
        .catch(() => undefined);
      this.setStatus({ loading: false, progress: undefined });
      if (error instanceof JiraError && error.kind === 'auth') {
        this.authListeners.forEach((listener) => listener());
      }
      throw error;
    } finally {
      stopRenewal();
    }
  }

  /** Extends the lease of this window. A lease that another window took over stays. */
  private async renewLease(): Promise<void> {
    await this.store.cache.update(
      (cache) => {
        if (cache.refreshLease?.owner !== this.owner) {
          return false;
        }
        cache.refreshLease = {
          owner: this.owner,
          until: new Date(this.now().getTime() + LEASE_MS).toISOString(),
        };
        return true;
      },
      { write: (renewed) => renewed }
    );
  }

  /**
   * Loads the change histories of issues whose update time moved since the
   * baseline. A history that the page limit cut is not used: the snapshot
   * difference then shows what changed, instead of a part of the history.
   */
  private async loadHistories(
    issues: IssueSnapshot[],
    baseline: Record<string, IssueSnapshot> | undefined,
    newlyAssigned: Set<string>
  ): Promise<Map<string, ChangeHistory[]>> {
    // Changed issues, and new Inbox issues that changed after their creation.
    const changed = baseline
      ? issues
          .filter((issue) =>
            baseline[issue.id]
              ? timeOf(baseline[issue.id].updated) !== timeOf(issue.updated)
              : newlyAssigned.has(issue.id) && timeOf(issue.created) !== timeOf(issue.updated)
          )
          .map((issue) => issue.id)
      : [];
    if (changed.length === 0) {
      return new Map();
    }
    this.setStatus({ progress: `Loading changes of ${changed.length} issues` });
    try {
      const result = await this.client.changelogs(changed.slice(0, MAX_HISTORY_ISSUES));
      return result.complete ? result.histories : new Map();
    } catch (error) {
      if (error instanceof JiraError && error.kind === 'auth') {
        throw error;
      }
      // Without histories the snapshot difference still shows what changed.
      return new Map();
    }
  }

  /**
   * Loads the latest comments of issues that may have changed by a comment.
   * An issue whose comments fail to load keeps the generic entry. When Jira
   * asks to slow down, the remaining issues are not read in this refresh.
   */
  private async loadComments(issueIds: string[]): Promise<Map<string, CommentNote[]>> {
    const result = new Map<string, CommentNote[]>();
    const ids = issueIds.slice(0, MAX_COMMENT_ISSUES);
    if (ids.length) {
      this.setStatus({ progress: `Loading comments of ${ids.length} issues` });
    }
    let slowDown = false;
    for (let start = 0; start < ids.length && !slowDown; start += COMMENT_PARALLEL) {
      await Promise.all(
        ids.slice(start, start + COMMENT_PARALLEL).map(async (id) => {
          try {
            result.set(id, await this.client.recentComments(id));
          } catch (error) {
            if (error instanceof JiraError && error.kind === 'auth') {
              throw error;
            }
            slowDown ||= error instanceof JiraError && error.kind === 'rateLimit';
          }
        })
      );
    }
    return result;
  }

  /**
   * Stores detected changes in the personal data, then removes them from the
   * cache. A failed step leaves them pending for the next refresh; a batch that
   * is delivered twice is applied once.
   */
  async deliverPending(): Promise<void> {
    const pending = this.store.cache.current.pendingChanges;
    const batches = Object.entries(pending ?? {});
    if (batches.length === 0) {
      return;
    }
    await this.store.personal.update((personal) => {
      for (const [batchId, changes] of batches) {
        deliverChangeBatch(personal, batchId, changes);
      }
    });
    await this.store.cache.update((cache) => {
      for (const [batchId] of batches) {
        delete cache.pendingChanges?.[batchId];
      }
    });
  }

  /** Removes the lease of this window. A lease that another window took over stays. */
  private releaseLease(cache: CacheDoc): void {
    if (cache.refreshLease?.owner === this.owner) {
      delete cache.refreshLease;
    }
  }

  /**
   * Searches Jira and stores the found snapshots, so the issues can be placed.
   *
   * @param input      Key, link, text or JQL.
   * @param siteUrl    Signed-in site. Links to other sites are refused.
   * @param onProgress Called with progress text.
   */
  async search(
    input: string,
    siteUrl: string,
    onProgress?: (text: string) => void
  ): Promise<SearchOutcome> {
    const parsed = parseQuery(input, siteUrl);
    if (parsed.kind === 'error') {
      throw new JiraError('badRequest', parsed.message);
    }
    if (parsed.kind === 'keys') {
      const result = await this.client.fetchByIds(parsed.keys);
      await this.store.cache.update((cache) => mergeIssues(cache, result.issues));
      if (result.missing.length) {
        onProgress?.(`Not found or not accessible: ${result.missing.join(', ')}`);
      }
      return { ids: result.issues.map((issue) => issue.id), complete: true };
    }
    const result = await this.client.search(parsed.jql, this.options.maxIssues(), (loaded) =>
      onProgress?.(`Loaded ${loaded} issues`)
    );
    await this.store.cache.update((cache) => mergeIssues(cache, result.issues));
    return {
      jql: parsed.jql,
      ids: result.issues.map((issue) => issue.id),
      complete: result.complete,
    };
  }

  /** Loads issues by key or ID and stores them. Returns the found IDs. */
  async fetchIssues(idsOrKeys: string[]): Promise<{ ids: string[]; missing: string[] }> {
    const result = await this.client.fetchByIds(idsOrKeys);
    await this.store.cache.update((cache) => mergeIssues(cache, result.issues));
    return { ids: result.issues.map((issue) => issue.id), missing: result.missing };
  }

  /**
   * Handles a failed detail load. A confirmed 404 hides the cached details.
   */
  async markIfGone(issueId: string, error: unknown): Promise<void> {
    if (error instanceof JiraError && error.kind === 'notFound') {
      await this.store.cache.update((cache) =>
        markUnavailable(cache, [issueId], this.now().toISOString())
      );
    }
  }
}
