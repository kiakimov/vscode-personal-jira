import { describe, expect, it } from 'vitest';
import {
  applyFilters,
  filterOptions,
  isEmptyFilter,
  sortRows,
  withExistingLists,
} from '../../shared/filters';
import type { IssueRow } from '../../shared/types';

function row(
  key: string,
  patch: Partial<IssueRow['issue']> = {},
  meta: IssueRow['meta'] = {},
  placed = false
): IssueRow {
  return {
    issue: {
      id: key,
      key,
      summary: `Summary ${key}`,
      status: 'To Do',
      statusCategory: 'new',
      fetchedAt: '',
      ...patch,
    },
    meta,
    placements: placed ? [{ containerId: 'c', path: 'Work / Today', name: 'Today' }] : [],
  };
}

const NOW = new Date(2026, 11, 23, 12);
const rows = [
  row(
    'A-1',
    { projectKey: 'A', priority: 'High', updated: '2026-12-22T10:00:00Z' },
    { personalPriority: 'P0' },
    true
  ),
  row(
    'A-2',
    { projectKey: 'A', priority: 'Low', statusCategory: 'done', status: 'Done' },
    { personalDue: '2026-12-20' }
  ),
  row(
    'B-1',
    { projectKey: 'B', priority: 'High' },
    { personalPriority: 'P2', personalDue: '2026-12-25' },
    true
  ),
];

describe('filters', () => {
  it('combines fields with AND and values with OR', () => {
    const keys = (filters: Parameters<typeof applyFilters>[1]) =>
      applyFilters(rows, filters, NOW).map((item) => item.issue.key);
    expect(keys({ projects: ['A', 'B'], jiraPriorities: ['High'] })).toEqual(['A-1', 'B-1']);
    expect(keys({ projects: ['A'], jiraPriorities: ['High'] })).toEqual(['A-1']);
    expect(keys({ personalPriorities: ['none'] })).toEqual(['A-2']);
    expect(keys({ hideDone: true })).toEqual(['A-1', 'B-1']);
    expect(keys({ placement: 'unplaced' })).toEqual(['A-2']);
    expect(keys({ personalDue: 'overdue' })).toEqual(['A-2']);
    expect(keys({ personalDue: 'week' })).toEqual(['B-1']);
    expect(keys({ updatedWithinDays: 7 })).toEqual(['A-1']);
    expect(keys({ text: 'b-1' })).toEqual(['B-1']);
    expect(keys({ lists: ['c'] })).toEqual(['A-1', 'B-1']);
    expect(keys({ lists: ['other'] })).toEqual([]);
  });

  it('keeps the input order and sorts by priority on request', () => {
    expect(sortRows(rows, null)).toBe(rows);
    expect(
      sortRows(rows, { column: 'personalPriority', direction: 'asc' }).map((item) => item.issue.key)
    ).toEqual(['A-1', 'B-1', 'A-2']);
    expect(
      sortRows(rows, { column: 'jiraPriority', direction: 'asc' }).map((item) => item.issue.key)
    ).toEqual(['A-1', 'B-1', 'A-2']);
  });

  it('offers the personal priorities of the rows in level order', () => {
    expect(
      filterOptions([
        row('A-1', {}, { personalPriority: 'P2' }),
        row('A-2', {}),
        row('A-3', {}, { personalPriority: 'P0' }),
      ]).personalPriorities
    ).toEqual(['P0', 'P2', 'none']);
  });

  it('offers the lists of the rows as filter options', () => {
    expect(filterOptions(rows).lists).toEqual([{ containerId: 'c', path: 'Work / Today' }]);
    expect(isEmptyFilter({ hideDone: false, lists: [] })).toBe(true);
  });
});

describe('hidden filter values', () => {
  const list = [
    row(
      'A-1',
      { projectKey: 'A', status: 'Done', sprints: ['S1', 'S2'] },
      { personalPriority: 'P1' }
    ),
    row('A-2', { projectKey: 'A', status: 'To Do' }),
    row('B-1', { projectKey: 'B', status: 'In Progress', sprints: ['S2'] }, {}, true),
  ];
  const keys = (filters: Parameters<typeof applyFilters>[1]) =>
    applyFilters(list, filters, NOW).map((item) => item.issue.key);

  it('hides issues with any hidden value of a field', () => {
    expect(keys({ exclude: { statuses: ['Done', 'In Progress'] } })).toEqual(['A-2']);
    expect(keys({ exclude: { personalPriorities: ['none'] } })).toEqual(['A-1']);
    expect(keys({ exclude: { lists: ['c'] } })).toEqual(['A-1', 'A-2']);
  });

  it('hides an issue when one of its several values is hidden', () => {
    expect(keys({ exclude: { sprints: ['S1'] } })).toEqual(['A-2', 'B-1']);
  });

  it('combines shown and hidden values', () => {
    expect(keys({ projects: ['A'], exclude: { statuses: ['Done'] } })).toEqual(['A-2']);
  });

  it('counts an empty exclusion as no filter', () => {
    expect(isEmptyFilter({ exclude: {} })).toBe(true);
    expect(isEmptyFilter({ exclude: { statuses: [] } })).toBe(true);
    expect(isEmptyFilter({ exclude: { statuses: ['Done'] } })).toBe(false);
  });

  it('drops deleted lists from shown and hidden values', () => {
    const exists = (id: string) => id === 'kept';
    const same = { statuses: ['Done'] };
    expect(withExistingLists(same, exists)).toBe(same);
    expect(
      withExistingLists(
        { lists: ['gone'], exclude: { lists: ['gone', 'kept'], statuses: ['Done'] } },
        exists
      )
    ).toEqual({ exclude: { lists: ['kept'], statuses: ['Done'] } });
    expect(withExistingLists({ exclude: { lists: ['gone'] } }, exists)).toEqual({});
  });
});
