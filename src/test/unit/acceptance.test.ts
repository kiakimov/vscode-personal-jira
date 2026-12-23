/**
 * First acceptance scenario of the handoff, run against a synthetic Jira.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CollectionBuilder, containerCollectionId } from '../../core/collections';
import {
  addIssues,
  createContainer,
  membershipsOf,
  moveIssues,
  reorderIssues,
  setMeta,
  setView,
} from '../../core/personal';
import { SyncService } from '../../core/SyncService';
import { JiraClient } from '../../jira/JiraClient';
import { ProfileStore } from '../../store/ProfileStore';
import { FakeJira, type FakeIssue } from '../fakes/fakeJira';

const SITE = 'https://example.atlassian.net';
const stores: ProfileStore[] = [];

afterEach(() => stores.splice(0).forEach((store) => store.dispose()));

const ISSUES: FakeIssue[] = [
  {
    id: '101',
    key: 'ALPHA-1',
    summary: 'Prepare release notes',
    assignee: 'acc-me',
    project: 'ALPHA',
    priority: 'High',
  },
  {
    id: '102',
    key: 'BETA-4',
    summary: 'Fix login timeout',
    assignee: 'acc-me',
    project: 'BETA',
    priority: 'Low',
  },
  {
    id: '103',
    key: 'GAMMA-9',
    summary: 'Closed work',
    assignee: 'acc-me',
    project: 'GAMMA',
    statusCategory: 'done',
    status: 'Done',
  },
  {
    id: '201',
    key: 'ALPHA-7',
    summary: 'Payment retry policy',
    assignee: 'acc-colleague',
    project: 'ALPHA',
    priority: 'Medium',
  },
];

async function openWindow(storageRoot: string, jira: FakeJira) {
  const store = new ProfileStore(storageRoot, { siteUrl: SITE, accountId: jira.me });
  await store.open();
  stores.push(store);
  const sync = new SyncService(
    new JiraClient(jira.transport, { sleep: async () => undefined }),
    store,
    { maxIssues: () => 1000 }
  );
  const builder = () => new CollectionBuilder(store.personal.current, store.cache.current);
  return { store, sync, builder };
}

describe('acceptance scenario', () => {
  it('organizes Jira issues privately and never writes to Jira', async () => {
    const storageRoot = mkdtempSync(path.join(tmpdir(), 'jira-personal-acceptance-'));
    const jira = new FakeJira(structuredClone(ISSUES));
    const window1 = await openWindow(storageRoot, jira);

    // 1. Inbox shows my open assigned issues from several projects.
    await window1.sync.refresh();
    expect(window1.builder().inboxIds()).toEqual(['101', '102']);

    // 2. Folder "Work" with lists; add a colleague's issue from search to "Today".
    const { personal } = window1.store;
    const ids = await personal.update((doc) => {
      const work = createContainer(doc, { kind: 'folder', name: 'Work', parentId: null });
      return {
        work,
        today: createContainer(doc, { kind: 'list', name: 'Today', parentId: work }),
        waiting: createContainer(doc, { kind: 'list', name: 'Waiting', parentId: work }),
        later: createContainer(doc, { kind: 'list', name: 'Later', parentId: work }),
        payments: createContainer(doc, { kind: 'list', name: 'Payments', parentId: null }),
      };
    });
    const { today, waiting, payments, work } = ids.result;
    const found = await window1.sync.search('payment', SITE);
    expect(found.ids).toEqual(['201']);
    await personal.update((doc) => addIssues(doc, today, ['101', '201'], null));
    expect(window1.builder().inboxIds()).toEqual(['102']);
    expect(window1.builder().assignedIds()).toEqual(['101', '102']);

    // 3. Personal P0 and first place. Table and card show P0 and Medium.
    await personal.update((doc) => {
      setMeta(doc, ['201'], { personalPriority: 'P0' });
      reorderIssues(doc, today, ['201'], '101');
    });
    let todayRows = window1.builder().collection(containerCollectionId(today))!.rows;
    expect(
      todayRows.map((row) => [row.issue.key, row.meta.personalPriority, row.issue.priority])
    ).toEqual([
      ['ALPHA-7', 'P0', 'Medium'],
      ['ALPHA-1', undefined, 'High'],
    ]);

    // 4. Also in "Payments"; on the Work board move it from Today to Waiting.
    await personal.update((doc) => addIssues(doc, payments, ['201'], null));
    await personal.update((doc) => moveIssues(doc, today, waiting, ['201'], null));
    const board = window1.builder().collection(containerCollectionId(work))!.board;
    expect(board.find((column) => column.id === waiting)?.issueIds).toEqual(['201']);
    expect(board.find((column) => column.id === today)?.issueIds).toEqual(['101']);
    expect(
      membershipsOf(personal.current, payments).map((membership) => membership.issueId)
    ).toEqual(['201']);

    // 5. Table view, refresh, new window, colleague changes Jira Priority to High.
    await personal.update((doc) => setView(doc, containerCollectionId(waiting), { mode: 'table' }));
    jira.issues.get('201')!.priority = 'High';
    const window2 = await openWindow(storageRoot, jira);
    await window2.sync.refresh();
    await window1.store.cache.reload();
    const row = window2.builder().row('201');
    expect(row.meta.personalPriority).toBe('P0');
    expect(row.issue.priority).toBe('High');
    expect(window2.builder().view(containerCollectionId(waiting)).mode).toBe('table');
    todayRows = window2.builder().collection(containerCollectionId(waiting))!.rows;
    expect(todayRows.map((item) => item.issue.key)).toEqual(['ALPHA-7']);

    // Jira received only read requests.
    expect(jira.writeRequests()).toEqual([]);
    expect(
      jira.requests.every((request) => !JSON.stringify(request.body ?? '').includes('P0'))
    ).toBe(true);
  });

  it('keeps placements when an issue changes key, assignee or access', async () => {
    const storageRoot = mkdtempSync(path.join(tmpdir(), 'jira-personal-acceptance-'));
    const jira = new FakeJira(structuredClone(ISSUES));
    const { store, sync, builder } = await openWindow(storageRoot, jira);
    await sync.refresh();
    const { result: list } = await store.personal.update((doc) =>
      createContainer(doc, { kind: 'list', name: 'Today', parentId: null })
    );
    await store.personal.update((doc) => {
      addIssues(doc, list, ['101', '102'], null);
      setMeta(doc, ['101'], { personalPriority: 'P1', note: 'private note' });
    });

    // ALPHA-1 moves to project DELTA and is reassigned; BETA-4 becomes inaccessible.
    const moved = jira.issues.get('101')!;
    moved.key = 'DELTA-3';
    moved.assignee = 'acc-colleague';
    jira.issues.delete('102');
    await sync.refresh();

    const rows = builder().collection(containerCollectionId(list))!.rows;
    expect(rows.map((row) => [row.issue.key, row.issue.unavailable ?? false])).toEqual([
      ['DELTA-3', false],
      ['BETA-4', true],
    ]);
    expect(rows[0].meta).toEqual({ personalPriority: 'P1', note: 'private note' });
    expect(rows[1].issue.summary).toBe('');
    expect(builder().inboxIds()).toEqual([]);
  });

  it('keeps the last snapshot and the lists when Jira is unreachable', async () => {
    const storageRoot = mkdtempSync(path.join(tmpdir(), 'jira-personal-acceptance-'));
    const jira = new FakeJira(structuredClone(ISSUES));
    const { store, sync, builder } = await openWindow(storageRoot, jira);
    await sync.refresh();
    const syncedAt = store.cache.current.lastSyncAt;
    jira.offline = true;

    await expect(sync.refresh()).rejects.toMatchObject({ kind: 'network' });

    expect(builder().inboxIds()).toEqual(['101', '102']);
    expect(store.cache.current.lastSyncAt).toBe(syncedAt);
    expect(sync.info.error).toMatch(/not reachable/);
    // Personal ordering still works offline.
    const { result: list } = await store.personal.update((doc) =>
      createContainer(doc, { kind: 'list', name: 'Offline', parentId: null })
    );
    await store.personal.update((doc) => addIssues(doc, list, ['102', '101'], null));
    expect(
      builder()
        .collection(containerCollectionId(list))!
        .rows.map((row) => row.issue.key)
    ).toEqual(['BETA-4', 'ALPHA-1']);
  });

  it('reports rejected credentials and runs one refresh at a time', async () => {
    const storageRoot = mkdtempSync(path.join(tmpdir(), 'jira-personal-acceptance-'));
    const jira = new FakeJira(structuredClone(ISSUES));
    const { sync } = await openWindow(storageRoot, jira);
    const searches = () =>
      jira.requests.filter(
        (request) =>
          request.path === '/rest/api/3/search/jql' &&
          String((request.body as { jql: string }).jql).startsWith('assignee')
      ).length;
    const first = sync.refresh();
    const second = sync.refresh();
    const third = sync.refresh();
    expect(third).toBe(second);
    await Promise.all([first, second, third]);
    // The running refresh plus exactly one queued refresh, never in parallel.
    expect(searches()).toBe(2);

    let authFailures = 0;
    sync.onAuthFailure(() => authFailures++);
    jira.failures.push({ status: 401 });
    await expect(sync.refresh()).rejects.toMatchObject({ kind: 'auth' });
    expect(authFailures).toBe(1);
  });

  it('finds an issue on the last search page and marks a cut result', async () => {
    const many: FakeIssue[] = Array.from({ length: 230 }, (_, index) => ({
      id: String(5000 + index),
      key: `OMEGA-${index + 1}`,
      summary: index === 229 ? 'needle on the last page' : `filler ${index}`,
      project: 'OMEGA',
    }));
    const jira = new FakeJira(many, { pageSize: 100 });
    const { sync } = await openWindow(
      mkdtempSync(path.join(tmpdir(), 'jira-personal-acceptance-')),
      jira
    );

    const all = await sync.search('jql: project = OMEGA', SITE);
    expect(all.complete).toBe(true);
    expect(all.ids).toContain('5229');

    const limited = new SyncService(
      new JiraClient(jira.transport),
      (sync as unknown as { store: ProfileStore }).store,
      { maxIssues: () => 100 }
    );
    const cut = await limited.search('jql: project = OMEGA', SITE);
    expect(cut.complete).toBe(false);
  });

  it('records a smart list JQL error without failing the refresh', async () => {
    const jira = new FakeJira(structuredClone(ISSUES));
    const { store, sync, builder } = await openWindow(
      mkdtempSync(path.join(tmpdir(), 'jira-personal-acceptance-')),
      jira
    );
    const { result: smart } = await store.personal.update((doc) =>
      createContainer(doc, { kind: 'smart', name: 'Broken', parentId: null, jql: 'nonsense ~~' })
    );
    await sync.refresh();
    const data = builder().collection(containerCollectionId(smart))!;
    expect(data.complete).toBe(false);
    expect(data.incompleteReason).toMatch(/refused the filter/);
    expect(builder().inboxIds()).toEqual(['101', '102']);
  });
});
