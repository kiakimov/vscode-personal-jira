import { describe, expect, it } from 'vitest';
import { applyFilters, filterOptions, isEmptyFilter, sortRows } from '../../shared/filters';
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

  it('offers the lists of the rows as filter options', () => {
    expect(filterOptions(rows).lists).toEqual([{ containerId: 'c', path: 'Work / Today' }]);
    expect(isEmptyFilter({ hideDone: false, lists: [] })).toBe(true);
  });
});
