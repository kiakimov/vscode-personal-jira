/**
 * Local filtering and sorting of issue rows.
 *
 * These functions run only on local data. Personal conditions never become JQL.
 */
import {
  PERSONAL_PRIORITIES,
  type ColumnId,
  type FilterState,
  type IssueRow,
  type PersonalPriority,
  type SortState,
  type ValueFilterKey,
  VALUE_FILTER_KEYS,
} from './types';

/** Value that matches issues without a Jira priority. */
export const NO_PRIORITY = '(none)';

/** Value that matches issues without an assignee. */
export const UNASSIGNED = '(unassigned)';

/** Returns the local calendar day as YYYY-MM-DD. */
export function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Adds days to a YYYY-MM-DD day. */
export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return localDay(new Date(year, month - 1, date + days));
}

/** Values of a row for each list filter field. */
function rowValues(row: IssueRow): Record<ValueFilterKey, string[]> {
  const { issue, meta } = row;
  return {
    projects: [issue.projectKey ?? ''],
    types: [issue.issueType ?? ''],
    jiraPriorities: [issue.priority ?? NO_PRIORITY],
    statuses: [issue.status],
    assignees: [issue.assignee?.displayName ?? UNASSIGNED],
    reporters: [issue.reporter?.displayName ?? ''],
    sprints: issue.sprints ?? [],
    personalPriorities: [meta.personalPriority ?? 'none'],
    lists: row.placements.map((placement) => placement.containerId),
  };
}

/** True when no field of the exclusions has a value. */
function isEmptyExclude(exclude: FilterState['exclude']): boolean {
  return Object.values(exclude ?? {}).every((values) => !values?.length);
}

/** True when the filter state has no active condition. */
export function isEmptyFilter(filters: FilterState): boolean {
  return Object.entries(filters).every(([key, value]) =>
    key === 'exclude'
      ? isEmptyExclude(value as FilterState['exclude'])
      : Array.isArray(value)
        ? value.length === 0
        : value === undefined || value === false || value === ''
  );
}

/**
 * Filters without folders or lists that no longer exist: a deleted list
 * would otherwise hide every row or stay as an invisible exclusion.
 * Returns the same object when nothing changes.
 *
 * @param filters Filters to clean.
 * @param exists  True for an existing container ID.
 */
export function withExistingLists(
  filters: FilterState,
  exists: (containerId: string) => boolean
): FilterState {
  const lists = filters.lists?.filter(exists);
  const hidden = filters.exclude?.lists?.filter(exists);
  if (
    (lists?.length ?? 0) === (filters.lists?.length ?? 0) &&
    (hidden?.length ?? 0) === (filters.exclude?.lists?.length ?? 0)
  ) {
    return filters;
  }
  return withValues(filters, 'lists', lists ?? [], hidden ?? []);
}

/**
 * Filters with new shown and hidden values of one field. Empty values remove
 * the field, and an exclusion without values is removed.
 */
export function withValues(
  filters: FilterState,
  key: ValueFilterKey,
  shown: string[],
  hidden: string[]
): FilterState {
  const next: FilterState = { ...filters };
  if (shown.length) {
    (next as Record<ValueFilterKey, string[]>)[key] = shown;
  } else {
    delete next[key];
  }
  const exclude = { ...next.exclude };
  if (hidden.length) {
    exclude[key] = hidden;
  } else {
    delete exclude[key];
  }
  if (isEmptyExclude(exclude)) {
    delete next.exclude;
  } else {
    next.exclude = exclude;
  }
  return next;
}

/**
 * Tests one row against the filters.
 *
 * @param row     Row to test.
 * @param filters Active filters.
 * @param now     Current time, for date conditions.
 */
export function matchesFilters(
  row: IssueRow,
  filters: FilterState,
  now: Date = new Date()
): boolean {
  const { issue, meta } = row;

  if (filters.text?.trim()) {
    const query = filters.text.trim().toLowerCase();
    const haystack = `${issue.key} ${issue.summary}`.toLowerCase();
    if (!haystack.includes(query)) {
      return false;
    }
  }

  // Shown values: the issue needs one of them. Hidden values: it must have none.
  const values = rowValues(row);
  for (const key of VALUE_FILTER_KEYS) {
    const shown: string[] | undefined = filters[key];
    if (shown?.length && !values[key].some((value) => shown.includes(value))) {
      return false;
    }
    const hidden = filters.exclude?.[key];
    if (hidden?.length && values[key].some((value) => hidden.includes(value))) {
      return false;
    }
  }

  if (filters.updatedWithinDays) {
    const updated = issue.updated ? Date.parse(issue.updated) : NaN;
    const limit = now.getTime() - filters.updatedWithinDays * 24 * 60 * 60 * 1000;
    if (Number.isNaN(updated) || updated < limit) {
      return false;
    }
  }

  if (filters.placement === 'placed' && row.placements.length === 0) {
    return false;
  }
  if (filters.placement === 'unplaced' && row.placements.length > 0) {
    return false;
  }

  if (filters.personalDue && !matchesDue(meta.personalDue, filters.personalDue, now)) {
    return false;
  }

  if (filters.hideDone && issue.statusCategory === 'done') {
    return false;
  }

  return true;
}

/** Tests the personal due date condition. */
function matchesDue(
  due: string | undefined,
  filter: FilterState['personalDue'],
  now: Date
): boolean {
  const today = localDay(now);
  switch (filter) {
    case 'none':
      return !due;
    case 'set':
      return Boolean(due);
    case 'overdue':
      return Boolean(due) && due! < today;
    case 'today':
      return due === today;
    case 'week':
      return Boolean(due) && due! >= today && due! <= addDays(today, 7);
    default:
      return true;
  }
}

/** Applies filters and keeps the input order. */
export function applyFilters(rows: IssueRow[], filters: FilterState, now?: Date): IssueRow[] {
  return rows.filter((row) => matchesFilters(row, filters, now));
}

/** Rank of a personal priority for sorting. Lower is more important. */
export function personalPriorityRank(priority: PersonalPriority | undefined): number {
  return priority ? PERSONAL_PRIORITIES.indexOf(priority) : PERSONAL_PRIORITIES.length;
}

/** Jira priority order used for sorting. Unknown names sort after these. */
const JIRA_PRIORITY_ORDER = [
  'highest',
  'blocker',
  'critical',
  'high',
  'major',
  'medium',
  'low',
  'minor',
  'lowest',
  'trivial',
];

/** Rank of a Jira priority name for sorting. Lower is more important. */
export function jiraPriorityRank(priority: string | undefined): number {
  if (!priority) {
    return JIRA_PRIORITY_ORDER.length + 1;
  }
  const index = JIRA_PRIORITY_ORDER.indexOf(priority.toLowerCase());
  return index === -1 ? JIRA_PRIORITY_ORDER.length : index;
}

/** Sort key of a row for one column. */
function sortValue(row: IssueRow, column: ColumnId): string | number {
  const { issue, meta } = row;
  switch (column) {
    case 'personalPriority':
      return personalPriorityRank(meta.personalPriority);
    case 'key': {
      const [project = '', number = '0'] = issue.key.split('-');
      return `${project.padEnd(12, ' ')}${number.padStart(10, '0')}`;
    }
    case 'summary':
      return issue.summary.toLowerCase();
    case 'jiraPriority':
      return jiraPriorityRank(issue.priority);
    case 'status':
      return issue.status.toLowerCase();
    case 'assignee':
      return (issue.assignee?.displayName ?? '\uffff').toLowerCase();
    case 'project':
      return (issue.projectKey ?? '').toLowerCase();
    case 'type':
      return (issue.issueType ?? '').toLowerCase();
    case 'updated':
      return issue.updated ?? '';
    case 'lists':
      return (
        row.placements
          .map((placement) => placement.path)
          .join(',')
          .toLowerCase() || '\uffff'
      );
    case 'personalDue':
      return meta.personalDue ?? '\uffff';
    case 'jiraDue':
      return issue.dueDate ?? '\uffff';
    case 'reporter':
      return (issue.reporter?.displayName ?? '\uffff').toLowerCase();
    case 'sprint':
      return (issue.sprints ?? []).join(',').toLowerCase() || '\uffff';
  }
}

/**
 * Sorts rows by a column. A null sort keeps the input ("my") order.
 * Ties keep the input order.
 */
export function sortRows(rows: IssueRow[], sort: SortState | null): IssueRow[] {
  if (!sort) {
    return rows;
  }
  const direction = sort.direction === 'asc' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: sortValue(row, sort.column) }))
    .sort((a, b) => {
      if (a.value < b.value) {
        return -direction;
      }
      if (a.value > b.value) {
        return direction;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.row);
}

/** Distinct values for filter menus. */
export interface FilterOptions {
  /** Personal priorities of the rows in level order; "none" for rows without one. */
  personalPriorities: string[];
  projects: string[];
  types: string[];
  jiraPriorities: string[];
  statuses: string[];
  assignees: string[];
  reporters: string[];
  sprints: string[];
  /** Folders and lists that hold the rows, sorted by path. */
  lists: Array<{ containerId: string; path: string }>;
}

/** Collects distinct filter values from rows. */
export function filterOptions(rows: IssueRow[]): FilterOptions {
  const lists = new Map<string, string>();
  const personal = new Set<string>();
  const sets = {
    projects: new Set<string>(),
    types: new Set<string>(),
    jiraPriorities: new Set<string>(),
    statuses: new Set<string>(),
    assignees: new Set<string>(),
    reporters: new Set<string>(),
    sprints: new Set<string>(),
  };
  for (const { issue, meta, placements } of rows) {
    personal.add(meta.personalPriority ?? 'none');
    if (issue.projectKey) {
      sets.projects.add(issue.projectKey);
    }
    if (issue.issueType) {
      sets.types.add(issue.issueType);
    }
    sets.jiraPriorities.add(issue.priority ?? NO_PRIORITY);
    sets.statuses.add(issue.status);
    sets.assignees.add(issue.assignee?.displayName ?? UNASSIGNED);
    if (issue.reporter) {
      sets.reporters.add(issue.reporter.displayName);
    }
    issue.sprints?.forEach((sprint) => sets.sprints.add(sprint));
    placements.forEach((placement) => lists.set(placement.containerId, placement.path));
  }
  const sorted = (set: Set<string>) => [...set].sort((a, b) => a.localeCompare(b));
  return {
    personalPriorities: [...PERSONAL_PRIORITIES, 'none'].filter((value) => personal.has(value)),
    projects: sorted(sets.projects),
    types: sorted(sets.types),
    jiraPriorities: [...sets.jiraPriorities].sort(
      (a, b) => jiraPriorityRank(a) - jiraPriorityRank(b)
    ),
    statuses: sorted(sets.statuses),
    assignees: sorted(sets.assignees),
    reporters: sorted(sets.reporters),
    sprints: sorted(sets.sprints),
    lists: [...lists]
      .map(([containerId, path]) => ({ containerId, path }))
      .sort((a, b) => a.path.localeCompare(b.path)),
  };
}
