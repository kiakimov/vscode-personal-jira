import { describe, expect, it } from 'vitest';
import {
  ASSIGNED_QUERY,
  CollectionBuilder,
  containerCollectionId,
  smartQueryId,
} from '../../core/collections';
import { addIssues, createContainer, emptyDoc, setMeta, setView } from '../../core/personal';
import { listsCollectionId, type IssueSnapshot } from '../../shared/types';
import { emptyCache, type CacheDoc } from '../../store/cache';

function issue(id: string, key: string, patch: Partial<IssueSnapshot> = {}): IssueSnapshot {
  return {
    id,
    key,
    summary: 'Same title',
    status: 'To Do',
    statusCategory: 'new',
    priority: 'Medium',
    fetchedAt: '2026-12-01T00:00:00Z',
    ...patch,
  };
}

function cacheWith(issues: IssueSnapshot[], assigned: string[]): CacheDoc {
  const cache = emptyCache();
  issues.forEach((item) => (cache.issues[item.id] = item));
  cache.queries[ASSIGNED_QUERY] = {
    jql: 'x',
    ids: assigned,
    complete: true,
    fetchedAt: '2026-12-01T00:00:00Z',
  };
  return cache;
}

describe('CollectionBuilder', () => {
  it('shows assigned issues without a placement in the inbox', () => {
    const doc = emptyDoc();
    const list = createContainer(doc, { kind: 'list', name: 'Today', parentId: null });
    addIssues(doc, list, ['1'], null);
    const builder = new CollectionBuilder(
      doc,
      cacheWith([issue('1', 'A-1'), issue('2', 'B-1')], ['1', '2'])
    );
    expect(builder.inboxIds()).toEqual(['2']);
    expect(builder.assignedIds()).toEqual(['1', '2']);
  });

  it('does not merge different issues with the same title in two projects', () => {
    const doc = emptyDoc();
    const list = createContainer(doc, { kind: 'list', name: 'Today', parentId: null });
    addIssues(doc, list, ['1', '2'], null);
    const rows = new CollectionBuilder(
      doc,
      cacheWith([issue('1', 'A-1'), issue('2', 'B-1')], [])
    ).collection(containerCollectionId(list))!.rows;
    expect(rows.map((row) => row.issue.key)).toEqual(['A-1', 'B-1']);
  });

  it('lists each issue once in "All my lists" and in nested folder views', () => {
    const doc = emptyDoc();
    const work = createContainer(doc, { kind: 'folder', name: 'Work', parentId: null });
    const today = createContainer(doc, { kind: 'list', name: 'Today', parentId: work });
    const waiting = createContainer(doc, { kind: 'list', name: 'Waiting', parentId: work });
    addIssues(doc, today, ['1', '2'], null);
    addIssues(doc, waiting, ['2', '3'], null);
    addIssues(doc, work, ['4'], null);
    const builder = new CollectionBuilder(doc, cacheWith([], []));

    expect(builder.allPlacedIds()).toEqual(['4', '1', '2', '3']);
    expect(
      builder.collection(containerCollectionId(work))!.rows.map((row) => row.issue.id)
    ).toEqual(['4']);
    setView(doc, containerCollectionId(work), { includeNested: true });
    const nested = new CollectionBuilder(doc, cacheWith([], [])).collection(
      containerCollectionId(work)
    )!;
    expect(nested.rows.map((row) => row.issue.id)).toEqual(['4', '1', '2', '3']);
    expect(nested.manualOrder).toBe(false);
    expect(builder.count(containerCollectionId(work))).toBe(4);
  });

  it('follows the manual order of containers and issues, not the creation order', () => {
    const doc = emptyDoc();
    const work = createContainer(doc, { kind: 'folder', name: 'Work', parentId: null });
    const first = createContainer(doc, { kind: 'list', name: 'First', parentId: work });
    const second = createContainer(doc, { kind: 'folder', name: 'Second', parentId: work });
    const nested = createContainer(doc, { kind: 'list', name: 'Nested', parentId: second });
    addIssues(doc, first, ['1', '2'], null);
    addIssues(doc, second, ['3', '1'], null);
    addIssues(doc, nested, ['4'], null);
    // Second comes before First; inside First, issue 2 comes before 1.
    doc.containers.find((item) => item.id === second)!.order = -1;
    doc.memberships.find((item) => item.containerId === first && item.issueId === '2')!.position =
      -1;
    setView(doc, containerCollectionId(work), { includeNested: true });
    const builder = new CollectionBuilder(doc, cacheWith([], []));

    expect(builder.childrenOf(work).map((item) => item.name)).toEqual(['Second', 'First']);
    expect(builder.containerInfos().map((info) => info.path)).toEqual([
      'Work',
      'Work / Second',
      'Work / Second / Nested',
      'Work / First',
    ]);
    expect(builder.allPlacedIds()).toEqual(['3', '1', '4', '2']);
    expect(builder.count('all')).toBe(4);
    expect(
      builder.collection(containerCollectionId(work))!.rows.map((row) => row.issue.id)
    ).toEqual(['3', '1', '4', '2']);
    expect(builder.row('1').placements.map((placement) => placement.path)).toEqual([
      'Work / Second',
      'Work / First',
    ]);
  });

  it('shows both priorities and every placement path', () => {
    const doc = emptyDoc();
    const work = createContainer(doc, { kind: 'folder', name: 'Work', parentId: null });
    const today = createContainer(doc, { kind: 'list', name: 'Today', parentId: work });
    const payments = createContainer(doc, { kind: 'list', name: 'Payments', parentId: null });
    addIssues(doc, today, ['1'], null);
    addIssues(doc, payments, ['1'], null);
    setMeta(doc, ['1'], { personalPriority: 'P0' });
    const row = new CollectionBuilder(doc, cacheWith([issue('1', 'A-1')], [])).row('1');
    expect(row.meta.personalPriority).toBe('P0');
    expect(row.issue.priority).toBe('Medium');
    expect(row.placements.map((placement) => placement.path)).toEqual(['Work / Today', 'Payments']);
  });

  it('builds default board columns of a folder from its lists and direct placements', () => {
    const doc = emptyDoc();
    const work = createContainer(doc, { kind: 'folder', name: 'Work', parentId: null });
    const today = createContainer(doc, { kind: 'list', name: 'Today', parentId: work });
    const waiting = createContainer(doc, { kind: 'list', name: 'Waiting', parentId: work });
    addIssues(doc, today, ['1'], null);
    addIssues(doc, waiting, ['1', '2'], null);
    const data = new CollectionBuilder(
      doc,
      cacheWith([issue('1', 'A-1'), issue('2', 'A-2')], [])
    ).collection(containerCollectionId(work))!;
    expect(data.board.map((column) => [column.title, column.issueIds])).toEqual([
      ['Work / Today', ['1']],
      ['Work / Waiting', ['1', '2']],
      ['Work (direct)', []],
    ]);
    expect(data.boardRows.map((row) => row.issue.id)).toEqual(['1', '2']);
  });

  it('groups the board by Jira status without drops', () => {
    const doc = emptyDoc();
    const list = createContainer(doc, { kind: 'list', name: 'Today', parentId: null });
    addIssues(doc, list, ['1', '2'], null);
    setView(doc, containerCollectionId(list), { boardGroupBy: 'status' });
    const data = new CollectionBuilder(
      doc,
      cacheWith(
        [issue('1', 'A-1', { status: 'Done', statusCategory: 'done' }), issue('2', 'A-2')],
        []
      )
    ).collection(containerCollectionId(list))!;
    expect(data.board.map((column) => [column.title, column.droppable])).toEqual([
      ['To Do', false],
      ['Done', false],
    ]);
  });

  it('applies local conditions of a smart list and reports an unloaded filter', () => {
    const doc = emptyDoc();
    const smart = createContainer(doc, { kind: 'smart', name: 'P0', parentId: null });
    doc.containers.find((item) => item.id === smart)!.localFilter = { personalPriorities: ['P0'] };
    setMeta(doc, ['1'], { personalPriority: 'P0' });
    const cache = cacheWith([issue('1', 'A-1'), issue('2', 'A-2')], ['1', '2']);
    expect(
      new CollectionBuilder(doc, cache)
        .collection(containerCollectionId(smart))!
        .rows.map((row) => row.issue.id)
    ).toEqual(['1']);

    const jqlList = createContainer(doc, {
      kind: 'smart',
      name: 'Alpha',
      parentId: null,
      jql: 'project = A',
    });
    expect(
      new CollectionBuilder(doc, cache).collection(containerCollectionId(jqlList))!.complete
    ).toBe(false);
    cache.queries[smartQueryId(jqlList)] = {
      jql: 'project = A',
      ids: ['2'],
      complete: true,
      fetchedAt: 'x',
    };
    const loaded = new CollectionBuilder(doc, cache).collection(containerCollectionId(jqlList))!;
    expect(loaded.complete).toBe(true);
    expect(loaded.rows.map((row) => row.issue.id)).toEqual(['2']);
    expect(loaded.acceptsDrops).toBe(false);
  });

  it('intersects lists and offers the other lists of the issues as facets', () => {
    const doc = emptyDoc();
    const work = createContainer(doc, { kind: 'folder', name: 'Work', parentId: null });
    const today = createContainer(doc, { kind: 'list', name: 'Today', parentId: work });
    const backend = createContainer(doc, { kind: 'list', name: 'Backend', parentId: null });
    const docs = createContainer(doc, { kind: 'list', name: 'Docs', parentId: null });
    addIssues(doc, today, ['1', '2'], null);
    addIssues(doc, backend, ['1', '2', '3'], null);
    addIssues(doc, docs, ['2'], null);
    const builder = new CollectionBuilder(
      doc,
      cacheWith([issue('1', 'A-1'), issue('2', 'A-2'), issue('3', 'A-3')], [])
    );

    const list = builder.collection(containerCollectionId(backend))!;
    expect(list.selectedLists).toEqual([backend]);
    expect(list.listFacets).toEqual([
      { containerId: work, path: 'Work', count: 2 },
      { containerId: today, path: 'Work / Today', count: 2 },
      { containerId: docs, path: 'Docs', count: 1 },
    ]);

    // A folder counts with its nested lists.
    const both = builder.collection(listsCollectionId([backend, work]))!;
    expect(both.kind).toBe('lists');
    expect(both.manualOrder).toBe(false);
    expect(both.rows.map((row) => row.issue.id).sort()).toEqual(['1', '2']);
    const narrowed = builder.collection(listsCollectionId([backend, work, docs]))!;
    expect(narrowed.rows.map((row) => row.issue.id)).toEqual(['2']);
    expect(builder.count(listsCollectionId([backend, docs]))).toBe(1);
    expect(listsCollectionId([backend])).toBe(containerCollectionId(backend));
  });
});
