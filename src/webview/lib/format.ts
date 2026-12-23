/**
 * Display texts for issue fields and columns.
 */
import type { ColumnId, IssueRow, ViewMode } from '../../shared/types';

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
  tags: 'Tags',
  lists: 'Lists',
  personalDue: 'Personal due',
  jiraDue: 'Jira due',
  reporter: 'Reporter',
  sprint: 'Sprint',
};

/** Default column widths in pixels. Summary takes the remaining space. */
export const DEFAULT_WIDTHS: Partial<Record<ColumnId, number>> = {
  personalPriority: 84,
  key: 96,
  jiraPriority: 96,
  status: 120,
  assignee: 140,
  project: 80,
  type: 90,
  updated: 100,
  tags: 120,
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
    case 'tags':
      return (meta.tags ?? []).join(', ');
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
