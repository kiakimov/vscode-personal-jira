/**
 * Regression tests for the findings of the independent review (R1–R19).
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import lockfile from 'proper-lockfile';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollectionBuilder, containerCollectionId } from '../../core/collections';
import {
  addIssues,
  createContainer,
  deleteContainer,
  deletionFingerprint,
  diffStep,
  emptyDoc,
  moveContainer,
  revertStep,
  setMeta,
  setNoteTag,
  setView,
  updateSmartList,
} from '../../core/personal';
import { SyncService } from '../../core/SyncService';
import { JiraClient } from '../../jira/JiraClient';
import { parseQuery } from '../../jira/query';
import { tagsCollectionId } from '../../shared/types';
import { emptyCache, markUnavailable } from '../../store/cache';
import { LockLostError } from '../../store/DocFile';
import { ProfileStore } from '../../store/ProfileStore';
import { FakeJira } from '../fakes/fakeJira';

const stores: ProfileStore[] = [];
afterEach(() => {
  stores.splice(0).forEach((store) => store.dispose());
  vi.restoreAllMocks();
});

async function openStore(
  root = mkdtempSync(path.join(tmpdir(), 'jira-personal-regression-')),
  interval = 1000
) {
  const store = new ProfileStore(root, {
    siteUrl: 'https://example.atlassian.net',
    accountId: 'acc-me',
  });
  await store.open(interval);
  stores.push(store);
  return { store, root };
}

describe('R2: undo refuses conflicting changes', () => {
  it('does not delete a list that another window filled', () => {
    const doc = emptyDoc();
    const before = structuredClone(doc);
    const list = createContainer(doc, { kind: 'list', name: 'New', parentId: null });
    const step = diffStep('Create', before, doc);
    addIssues(doc, list, ['x'], null);
    expect(() => revertStep(doc, step)).toThrow(/changed in another window/);
  });

  it('does not create a cycle', () => {
    const doc = emptyDoc();
    const b = createContainer(doc, { kind: 'folder', name: 'B', parentId: null });
    const a = createContainer(doc, { kind: 'folder', name: 'A', parentId: b });
    const before = structuredClone(doc);
    moveContainer(doc, a, null, null);
    const step = diffStep('Move', before, doc);
    moveContainer(doc, b, a, null);
    expect(() => revertStep(doc, step)).toThrow(/changed in another window/);
  });

  it('restores the view settings of a deleted list', () => {
    const doc = emptyDoc();
    const list = createContainer(doc, { kind: 'list', name: 'L', parentId: null });
    setView(doc, containerCollectionId(list), { mode: 'board' });
    const before = structuredClone(doc);
    deleteContainer(doc, list);
    revertStep(doc, diffStep('Delete', before, doc));
    expect(doc.views[containerCollectionId(list)].mode).toBe('board');
  });
});

describe('R3: delete confirmation', () => {
  it('changes when another window adds contents', () => {
    const doc = emptyDoc();
    const folder = createContainer(doc, { kind: 'folder', name: 'F', parentId: null });
    const confirmed = deletionFingerprint(doc, folder);
    createContainer(doc, { kind: 'list', name: 'New', parentId: folder });
    expect(deletionFingerprint(doc, folder)).not.toBe(confirmed);
  });
});

describe('R4: unexpected Jira responses keep the snapshot', () => {
  it('refuses a search response without an issue list', async () => {
    const jira = new FakeJira([{ id: '1', key: 'A-1', summary: 's', assignee: 'acc-me' }]);
    const { store } = await openStore();
    const sync = new SyncService(new JiraClient(jira.transport), store, { maxIssues: () => 100 });
    await sync.refresh();
    jira.failures.push({ status: 200, body: { unexpected: true } });
    await expect(sync.refresh()).rejects.toMatchObject({ kind: 'server' });
    expect(new CollectionBuilder(store.personal.current, store.cache.current).inboxIds()).toEqual([
      '1',
    ]);
  });

  it('does not mark issues unavailable without an error list', async () => {
    const transport = vi.fn(async (request: { path: string }) =>
      request.path === '/rest/api/3/field'
        ? { status: 200, headers: {}, body: [] }
        : { status: 200, headers: {}, body: { issues: [] } }
    );
    const result = await new JiraClient(transport as never).fetchByIds(['1']);
    expect(result.missing).toEqual([]);
    expect(result.unknown).toEqual(['1']);
  });
});

describe('R5: freshness', () => {
  it('keeps a newer snapshot when an older refresh marks it unavailable', () => {
    const cache = emptyCache();
    cache.issues['1'] = {
      id: '1',
      key: 'A-1',
      summary: 'fresh',
      status: 'To Do',
      statusCategory: 'new',
      fetchedAt: '2026-12-23T10:00:00Z',
    };
    markUnavailable(cache, ['1'], '2026-12-23T09:00:00Z');
    expect(cache.issues['1'].unavailable).toBeUndefined();
  });
});

describe('R6: a lost lock stops the write', () => {
  it('does not publish the document', async () => {
    const { store } = await openStore();
    await store.personal.update((doc) => setMeta(doc, ['1'], { note: 'kept' }));
    const original = lockfile.lock.bind(lockfile);
    vi.spyOn(lockfile, 'lock').mockImplementation(async (file, options) => {
      const release = await original(file, options);
      options?.onCompromised?.(new Error('compromised'));
      return release;
    });
    await expect(
      store.personal.update((doc) => setMeta(doc, ['1'], { note: 'lost' }))
    ).rejects.toBeInstanceOf(LockLostError);
    const saved = JSON.parse(readFileSync(store.personal.filePath, 'utf8'));
    expect(saved.meta['1'].note).toBe('kept');
  });
});

describe('R8: note tags stop filtering', () => {
  it('removes a note tag from filters, smart lists and tag selections', () => {
    const doc = emptyDoc();
    const smart = createContainer(doc, { kind: 'smart', name: 'S', parentId: null });
    updateSmartList(doc, smart, { localFilter: { tags: ['qa', 'x'] } });
    setView(doc, 'inbox', {
      filters: { tags: ['qa'] },
      savedFilters: [{ name: 'Q', filters: { tags: ['qa'] } }],
    });
    setMeta(doc, ['1'], { tags: ['qa', 'backend'] });
    setMeta(doc, ['2'], { tags: ['backend'] });

    setNoteTag(doc, 'qa', true);

    expect(doc.views.inbox.filters.tags).toEqual([]);
    expect(doc.views.inbox.savedFilters[0].filters.tags).toEqual([]);
    expect(doc.containers[0].localFilter?.tags).toEqual(['x']);
    const builder = new CollectionBuilder(doc, emptyCache());
    expect(
      builder
        .collection(tagsCollectionId(['qa', 'backend']))!
        .rows.map((row) => row.issue.id)
        .sort()
    ).toEqual(['1', '2']);
  });
});

describe('R9: board of a computed collection', () => {
  it('shows only issues of the collection in chosen list columns', () => {
    const doc = emptyDoc();
    const list = createContainer(doc, { kind: 'list', name: 'L', parentId: null });
    addIssues(doc, list, ['1', '2'], null);
    setMeta(doc, ['1'], { tags: ['t'] });
    const id = tagsCollectionId(['t']);
    setView(doc, id, { mode: 'board', boardColumns: [list] });
    const data = new CollectionBuilder(doc, emptyCache()).collection(id)!;
    expect(data.board[0].issueIds).toEqual(['1']);
  });
});

describe('R13: plain text stays a text search', () => {
  it.each(['login is broken', 'payment in progress', 'was it changed'])('%s', (input) => {
    expect(parseQuery(input, 'https://example.atlassian.net')).toMatchObject({
      kind: 'jql',
      jql: expect.stringMatching(/^text ~/),
    });
  });

  it('still recognizes clear JQL', () => {
    expect(parseQuery('project in (A, B)', 'https://example.atlassian.net')).toEqual({
      kind: 'jql',
      jql: 'project in (A, B)',
    });
    expect(parseQuery('assignee is EMPTY', 'https://example.atlassian.net')).toEqual({
      kind: 'jql',
      jql: 'assignee is EMPTY',
    });
  });
});

describe('R15: the other window sees changes without a manual reload', () => {
  it('delivers the change through the file watcher', async () => {
    const { root } = await openStore();
    const first = stores[0];
    const { store: second } = await openStore(root, 50);
    const seen = new Promise<void>((resolve) =>
      second.personal.onDidChange((doc) => doc.meta['1'] && resolve())
    );
    await first.personal.update((doc) => setMeta(doc, ['1'], { favorite: true }));
    await seen;
    expect(second.personal.current.meta['1'].favorite).toBe(true);
  });
});
