/**
 * Display texts for issue fields and columns.
 */
import type { ColumnId, IssueChange, IssueRow, IssueUpdate, ViewMode } from '../../shared/types';
import { describeAuthor, describeChange, summarizeUpdate } from '../../shared/updates';

/** Column header labels. */
export const COLUMN_LABELS: Record<ColumnId, string> = {
  personalPriority: 'Personal',
  key: 'Key',
  summary: 'Summary',
  jiraPriority: 'Jira priority',
  status: 'Status',
  assignee: 'Assignee',
  project: 'Project',
  type: 'Type',
  updated: 'Updated',
  lists: 'Lists',
  personalDue: 'Personal due',
  jiraDue: 'Jira due',
  reporter: 'Reporter',
  sprint: 'Sprint',
};

/** Default column widths in pixels. Summary takes the remaining space. */
export const DEFAULT_WIDTHS: Partial<Record<ColumnId, number>> = {
  personalPriority: 84,
  key: 112,
  jiraPriority: 96,
  status: 120,
  assignee: 140,
  project: 80,
  type: 90,
  updated: 100,
  lists: 160,
  personalDue: 100,
  jiraDue: 100,
  reporter: 140,
  sprint: 120,
};

/** View mode labels. */
export const VIEW_LABELS: Record<ViewMode, string> = {
  table: 'Table',
  compact: 'Compact',
  board: 'Board',
  calendar: 'Calendar',
};

/** Tooltip of the personal priority badge. */
export const PERSONAL_PRIORITY_HINT = 'Personal priority (only for you)';

/** Tooltip of the Jira priority text. */
export const JIRA_PRIORITY_HINT = 'Jira priority (team field, read-only)';

/** Tooltip of the Reset buttons, whose short label does not say what is reset. */
export const RESET_FILTERS_HINT = 'Clear all filters, including the text filter. Sorting is kept.';

/** Formats an ISO time as HH:MM in local time. */
export function formatTime(iso: string | undefined): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Formats an ISO time or a YYYY-MM-DD day as a short local date. */
export function formatDate(value: string | undefined): string {
  if (!value) {
    return '';
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Short time of a change: "HH:MM" today, otherwise the date and the time. */
export function formatChangeTime(iso: string | undefined, now: Date = new Date()): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toDateString() === now.toDateString()
    ? formatTime(iso)
    : `${formatDate(iso)} ${formatTime(iso)}`;
}

/** Author and time of a change, for example "you · 10:15". */
export function changeMeta(change: IssueChange): string {
  return [describeAuthor(change), formatChangeTime(change.at)].filter(Boolean).join(' · ');
}

/** One change with its author and time, for example "Status: A → B · you · 10:15". */
export function changeText(change: IssueChange): string {
  return [describeChange(change), changeMeta(change)].filter(Boolean).join(' · ');
}

/** Changes of an update, newest first, one per line. */
export function changeList(update: IssueUpdate): string {
  return [...update.changes].reverse().map(changeText).join('\n');
}

/** Tooltip of the change marker: read state, the newest change and its time. */
export function changeMarkerHint(update: IssueUpdate): string {
  const state = update.unread ? 'Unread change' : 'Read change';
  return `${state}: ${summarizeUpdate(update)} · ${formatChangeTime(update.lastChangedAt)}`;
}

/** Plain text of a table cell. Unavailable issues show no Jira fields. */
export function cellText(row: IssueRow, column: ColumnId): string {
  const { issue, meta } = row;
  const jira = !issue.unavailable;
  switch (column) {
    case 'personalPriority':
      return meta.personalPriority ?? '—';
    case 'key':
      return issue.key;
    case 'summary':
      return jira ? issue.summary : '';
    case 'jiraPriority':
      return jira ? (issue.priority ?? '—') : '';
    case 'status':
      return jira ? issue.status : '';
    case 'assignee':
      return jira ? (issue.assignee?.displayName ?? 'Unassigned') : '';
    case 'project':
      return jira ? (issue.projectKey ?? '') : '';
    case 'type':
      return jira ? (issue.issueType ?? '') : '';
    case 'updated':
      return jira ? formatDate(issue.updated) : '';
    case 'lists':
      return row.placements.map((placement) => placement.path).join(', ');
    case 'personalDue':
      return formatDate(meta.personalDue);
    case 'jiraDue':
      return jira ? formatDate(issue.dueDate) : '';
    case 'reporter':
      return jira ? (issue.reporter?.displayName ?? '') : '';
    case 'sprint':
      return jira ? (issue.sprints ?? []).join(', ') : '';
  }
}

/** True when keyboard input goes to a text control, so list shortcuts must not run. */
export function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) {
    return true;
  }
  if (target instanceof HTMLSelectElement) {
    return true;
  }
  if (target instanceof HTMLInputElement) {
    return !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(target.type);
  }
  return false;
}
