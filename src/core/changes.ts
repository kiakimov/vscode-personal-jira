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

/** History fields that change too often to be useful, compared in lower case. */
const IGNORED_FIELDS = new Set(['rank']);

/** Input of the change detection. */
export interface ChangeInput {
  /** Snapshots of the last comparison, by issue ID. */
  previous: Record<string, IssueSnapshot>;
  /** Snapshots loaded by the refresh, one per issue. */
  fresh: IssueSnapshot[];
  /** Issues that Jira confirmed as missing or not accessible. */
  missing: string[];
  /** Issues that appeared in "Assigned to me" since the last refresh. */
  newlyAssigned: string[];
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
    history.items
      .filter((item) => !IGNORED_FIELDS.has(item.field.toLowerCase()))
      .map((item, index) => ({
        id: `h:${history.id}:${index}`,
        at: toUtc(history.created),
        ...(history.author ? { author: history.author } : {}),
        ...(myAccountId && history.authorId === myAccountId ? { byMe: true } : {}),
        field: item.field,
        from: short(item.from),
        to: short(item.to),
      }))
  );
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
  const newlyAssigned = new Set(input.newlyAssigned);
  const now = toUtc(input.now);

  for (const issue of input.fresh) {
    const before = input.previous[issue.id];
    const at = toUtc(issue.updated ?? input.now);

    if (newlyAssigned.has(issue.id)) {
      add(issue.id, [{ id: `n:${issue.id}:${at}`, at, field: 'New in Assigned to me' }]);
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
    } else if (fromSnapshot.length) {
      add(issue.id, fromSnapshot);
    } else if (entries.length === 0) {
      // The update time moved, but the history has nothing: for example a comment.
      add(issue.id, [
        { id: `o:${issue.id}:${at}`, at, field: 'Other change (for example a comment)' },
      ]);
    }
    // Otherwise the history only has ignored fields, such as a Rank change.
  }

  for (const issueId of input.missing) {
    const before = input.previous[issueId];
    if (before && !before.unavailable) {
      add(issueId, [{ id: `u:${issueId}:${now}`, at: now, field: 'No longer accessible in Jira' }]);
    }
  }
  return result;
}
