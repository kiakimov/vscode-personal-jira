/**
 * Detects what changed in Jira issues between two refreshes.
 *
 * The change history of Jira is the main source. When it is not available,
 * the difference between the old and the new snapshot is used. An issue whose
 * "updated" time moved without any visible difference gets a generic entry,
 * because comments do not appear in the change history.
 */
import type { ChangeHistory } from '../jira/JiraClient';
import type { IssueChange, IssueSnapshot } from '../shared/types';

/** Longest value text kept for one change. */
const VALUE_LIMIT = 120;

/**
 * History fields that are not news, compared in lower case: the Rank, and
 * time tracking that logging work changes (worklogs, spent time, estimates).
 */
const IGNORED_FIELDS = new Set([
  'rank',
  'worklogid',
  'timespent',
  'timeestimate',
  'timeoriginalestimate',
  'aggregatetimespent',
  'aggregatetimeestimate',
  'aggregatetimeoriginalestimate',
]);

/** Authors whose history entries are not news: the Tempo apps (time tracking and planning). */
const IGNORED_AUTHOR = /^tempo/i;

/**
 * False for a recorded change that is not news: your own change, an ignored
 * field, or a history entry of a Tempo app. Cleans changes recorded by older
 * versions.
 */
export function isNews(change: IssueChange): boolean {
  return !(
    change.byMe ||
    IGNORED_FIELDS.has(change.field.toLowerCase()) ||
    (change.id.startsWith('h:') && IGNORED_AUTHOR.test(change.author ?? ''))
  );
}

/** Input of the change detection. */
export interface ChangeInput {
  /** Snapshots of the last comparison, by issue ID. */
  previous: Record<string, IssueSnapshot>;
  /** Snapshots loaded by the refresh, one per issue. */
  fresh: IssueSnapshot[];
  /** Issues that Jira confirmed as missing or not accessible. */
  missing: string[];
  /** Issues that appeared in "Assigned to me" (the Inbox query) since the last refresh. */
  newlyAssigned: string[];
  /**
   * Time of the previous "Assigned to me" result. A new issue created after it
   * is reported as created; an older one as new in the Inbox.
   */
  newSince?: string;
  /** Issues that appeared in the "involved" query (reporter, watcher) since the last refresh. */
  newlyInvolved?: string[];
  /** Time of the previous "involved" result. */
  involvedSince?: string;
  /** Complete change histories by issue ID, if they were loaded. */
  histories: Map<string, ChangeHistory[]>;
  /** Account ID of the signed-in user. */
  myAccountId?: string;
  /** Refresh time (ISO 8601), for events without a Jira time. */
  now: string;
}

/** Milliseconds of a Jira time. Jira writes "+0000" offsets, other code writes "Z". */
export function timeOf(value: string | undefined): number {
  return value ? Date.parse(value) : Number.NaN;
}

/** The same moment as an ISO 8601 UTC string, so all stored times compare as text. */
export function toUtc(value: string): string {
  const ms = timeOf(value);
  return Number.isNaN(ms) ? value : new Date(ms).toISOString();
}

/** Shortens a value for display. */
function short(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length > VALUE_LIMIT ? `${flat.slice(0, VALUE_LIMIT - 1)}…` : flat;
}

/** Snapshot fields compared when no change history is available. */
const SNAPSHOT_FIELDS: Array<{
  field: string;
  value: (issue: IssueSnapshot) => string | undefined;
}> = [
  { field: 'key', value: (issue) => issue.key },
  { field: 'status', value: (issue) => issue.status },
  { field: 'priority', value: (issue) => issue.priority },
  { field: 'assignee', value: (issue) => issue.assignee?.displayName },
  { field: 'summary', value: (issue) => issue.summary },
  { field: 'issue type', value: (issue) => issue.issueType },
  { field: 'due date', value: (issue) => issue.dueDate },
  { field: 'sprint', value: (issue) => issue.sprints?.join(', ') },
];

/** Changes from the snapshot difference. */
function snapshotChanges(before: IssueSnapshot, after: IssueSnapshot, at: string): IssueChange[] {
  return SNAPSHOT_FIELDS.flatMap(({ field, value }) => {
    const from = value(before);
    const to = value(after);
    return from === to
      ? []
      : [{ id: `s:${after.id}:${field}:${at}`, at, field, from: short(from), to: short(to) }];
  });
}

/**
 * History entries between the two snapshots: after the old "updated" time and
 * not after the new one, so a change that the new snapshot does not show yet
 * is left for the next refresh.
 */
function historyBetween(
  histories: ChangeHistory[],
  before: IssueSnapshot,
  after: IssueSnapshot
): ChangeHistory[] {
  const from = timeOf(before.updated);
  const to = timeOf(after.updated);
  return histories.filter((history) => {
    const at = timeOf(history.created);
    return (Number.isNaN(from) || at > from) && (Number.isNaN(to) || at <= to);
  });
}

/** Changes from history entries, without ignored fields. */
function historyChanges(entries: ChangeHistory[], myAccountId?: string): IssueChange[] {
  return entries.flatMap((history) =>
    IGNORED_AUTHOR.test(history.author ?? '')
      ? []
      : history.items
          // Numbered without Rank only, as in older versions, so recorded IDs stay the same.
          .filter((item) => item.field.toLowerCase() !== 'rank')
          .map((item, index) => ({
            id: `h:${history.id}:${index}`,
            at: toUtc(history.created),
            ...(history.author ? { author: history.author } : {}),
            ...(myAccountId && history.authorId === myAccountId ? { byMe: true } : {}),
            field: item.field,
            from: short(item.from),
            to: short(item.to),
          }))
          .filter(isNews)
  );
}

/**
 * Event for an issue that appeared in the Inbox: "Created" with its reporter
 * when it was created since the previous refresh, otherwise "New in Inbox"
 * (for example an older issue that was assigned to you).
 */
function newIssueEvent(
  issue: IssueSnapshot,
  at: string,
  input: ChangeInput,
  since: string | undefined,
  label: string
): IssueChange {
  const created = timeOf(issue.created);
  if (!Number.isNaN(created) && created > timeOf(since)) {
    const createdAt = toUtc(issue.created!);
    return {
      id: `c:${issue.id}`,
      at: createdAt,
      field: 'Created',
      ...(issue.reporter ? { author: issue.reporter.displayName } : {}),
      ...(input.myAccountId && issue.reporter?.accountId === input.myAccountId
        ? { byMe: true }
        : {}),
    };
  }
  // The issue entered the query now unless Jira changed it after the previous
  // result (for example the assignment itself). An older update time would sort
  // the event far down and could repeat the ID of an earlier entry.
  const eventAt = timeOf(issue.updated) > timeOf(since) ? at : toUtc(input.now);
  const kind = label === 'Now involved' ? 'involved' : 'inbox';
  return { id: `n:${kind}:${issue.id}:${eventAt}`, at: eventAt, field: label };
}

/**
 * Detects changes per issue. Issues without a previous snapshot are not
 * compared, except new issues in "Assigned to me".
 */
export function detectChanges(input: ChangeInput): Record<string, IssueChange[]> {
  const result: Record<string, IssueChange[]> = {};
  const add = (issueId: string, changes: IssueChange[]) => {
    if (changes.length) {
      result[issueId] = [...(result[issueId] ?? []), ...changes];
    }
  };
  // New issues: in the Inbox query, or else in the "involved" query.
  const newIssues = new Map<string, { since?: string; label: string }>();
  for (const id of input.newlyInvolved ?? []) {
    newIssues.set(id, { since: input.involvedSince, label: 'Now involved' });
  }
  for (const id of input.newlyAssigned) {
    newIssues.set(id, { since: input.newSince, label: 'New in Inbox' });
  }
  const now = toUtc(input.now);

  for (const issue of input.fresh) {
    const before = input.previous[issue.id];
    const at = toUtc(issue.updated ?? input.now);

    const fresh = newIssues.get(issue.id);
    if (fresh) {
      const event = newIssueEvent(issue, at, input, fresh.since, fresh.label);
      const history = input.histories.get(issue.id);
      // History since the previous snapshot, or else since the creation or the previous refresh.
      const since = event.field === 'Created' ? issue.created : fresh.since;
      const window = history
        ? historyBetween(history, before ?? { ...issue, updated: since }, issue)
        : [];
      // The issue entered the query only through your own changes (you assigned
      // it to yourself, reopened it): that is not news. Without history the
      // reason is unknown and the event stays.
      const meaningful = window.filter(
        (entry) =>
          !IGNORED_AUTHOR.test(entry.author ?? '') &&
          entry.items.some((item) => !IGNORED_FIELDS.has(item.field.toLowerCase()))
      );
      const ownOnly =
        Boolean(input.myAccountId) &&
        meaningful.length > 0 &&
        meaningful.every((entry) => entry.authorId === input.myAccountId);
      if (!event.byMe && !(event.field !== 'Created' && ownOnly)) {
        add(issue.id, [event]);
      }
      if (!before) {
        // Changes between the creation (or the previous refresh) and this snapshot.
        if (since) {
          add(issue.id, historyChanges(window, input.myAccountId));
        }
        continue;
      }
    }
    if (!before) {
      continue;
    }
    if (before.unavailable) {
      add(issue.id, [{ id: `a:${issue.id}:${now}`, at: now, field: 'Accessible again' }]);
      continue;
    }

    const moved = timeOf(before.updated) !== timeOf(issue.updated);
    const fromSnapshot = snapshotChanges(before, issue, at);
    if (!moved && fromSnapshot.length === 0) {
      continue;
    }
    const history = input.histories.get(issue.id);
    const entries = history ? historyBetween(history, before, issue) : [];
    const fromHistory = historyChanges(entries, input.myAccountId);
    if (fromHistory.length) {
      add(issue.id, fromHistory);
    } else if (entries.length === 0 && fromSnapshot.length) {
      // Without history entries the snapshot shows what changed. Entries that
      // were all ignored (for example a due date set by Tempo) are not news.
      add(issue.id, fromSnapshot);
    } else if (entries.length === 0) {
      // The update time moved, but the history has nothing: for example a comment.
      add(issue.id, [
        { id: `o:${issue.id}:${at}`, at, field: 'Other change (for example a comment)' },
      ]);
    }
    // Otherwise the history only has ignored changes, such as your own, Rank,
    // logged work or Tempo updates.
  }

  for (const issueId of input.missing) {
    const before = input.previous[issueId];
    if (before && !before.unavailable) {
      add(issueId, [{ id: `u:${issueId}:${now}`, at: now, field: 'No longer accessible in Jira' }]);
    }
  }
  return result;
}
