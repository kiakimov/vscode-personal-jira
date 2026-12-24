/**
 * The automatically filled "Notifications" collection.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { commentCandidates, detectChanges } from '../../core/changes';
import { CollectionBuilder } from '../../core/collections';
import {
  MAX_CHANGES_PER_ISSUE,
  createContainer,
  deliverChangeBatch,
  dismissUpdates,
  emptyDoc,
  markUpdatesRead,
  migrate,
  recordUpdates,
  unreadUpdateCount,
} from '../../core/personal';
import { SyncService } from '../../core/SyncService';
import { JiraClient, type ChangeHistory } from '../../jira/JiraClient';
import type { CommentNote } from '../../jira/mapping';
import type { JiraRequest } from '../../jira/transport';
import type { IssueSnapshot } from '../../shared/types';
import { describeAuthor, describeChange, summarizeUpdate } from '../../shared/updates';
import { ProfileStore } from '../../store/ProfileStore';
import { FakeJira, type FakeIssue } from '../fakes/fakeJira';

const SITE = 'https://example.atlassian.net';
const stores: ProfileStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.dispose()));

function snapshot(patch: Partial<IssueSnapshot> = {}): IssueSnapshot {
  return {
    id: '1',
    key: 'A-1',
    summary: 'Old',
    status: 'To Do',
    statusCategory: 'new',
    priority: 'Medium',
    updated: '2026-12-20T10:00:00.000+0000',
    fetchedAt: '2026-12-20T10:00:00Z',
    ...patch,
  };
}

describe('detectChanges', () => {
  const base = {
    missing: [],
    newlyAssigned: [],
    histories: new Map(),
    now: '2026-12-23T10:00:00Z',
  };

  it('uses the Jira history after the previous update and skips own changes and Rank', () => {
    const histories = new Map([
      [
        '1',
        [
          {
            id: 'old',
            created: '2026-12-19T10:00:00.000+0000',
            items: [{ field: 'status', from: 'A', to: 'B' }],
          },
          {
            id: 'h1',
            created: '2026-12-21T10:00:00.000+0000',
            authorId: 'acc-me',
            author: 'Me Example',
            items: [
              { field: 'status', from: 'To Do', to: 'In Progress' },
              { field: 'Rank', from: 'x', to: 'y' },
            ],
          },
        ],
      ],
    ]);
    const changes = detectChanges({
      ...base,
      previous: { '1': snapshot() },
      fresh: [snapshot({ status: 'In Progress', updated: '2026-12-21T10:00:00.000+0000' })],
      histories,
      myAccountId: 'acc-me',
    });
    // The older entry is before the previous update; the newer one is your own.
    expect(changes).toEqual({});
  });

  it('falls back to the snapshot difference, then to a generic entry', () => {
    const changed = detectChanges({
      ...base,
      previous: { '1': snapshot() },
      fresh: [snapshot({ priority: 'High', updated: '2026-12-22T10:00:00.000+0000' })],
    });
    expect(changed['1'].map(describeChange)).toEqual(['Priority: Medium → High']);

    const comment = detectChanges({
      ...base,
      previous: { '1': snapshot() },
      fresh: [snapshot({ updated: '2026-12-22T10:00:00.000+0000' })],
    });
    expect(comment['1'].map(describeChange)).toEqual(['Other change (for example a comment)']);

    const nothing = detectChanges({ ...base, previous: { '1': snapshot() }, fresh: [snapshot()] });
    expect(nothing).toEqual({});
  });

  it('reports new assigned issues and lost access, but not unknown issues', () => {
    const changes = detectChanges({
      ...base,
      previous: { '2': snapshot({ id: '2', key: 'A-2' }) },
      fresh: [snapshot({ id: '3', key: 'A-3' }), snapshot({ id: '4', key: 'A-4' })],
      newlyAssigned: ['3'],
      missing: ['2'],
    });
    expect(Object.keys(changes).sort()).toEqual(['2', '3']);
    expect(changes['3'][0].field).toBe('New in Inbox');
    expect(changes['2'][0].field).toBe('No longer accessible in Jira');
  });
});

describe('recording and dismissing', () => {
  it('merges changes by ID, caps them and sorts the collection newest first', () => {
    const doc = emptyDoc();
    const change = (id: string, at: string) => ({ id, at, field: 'status', from: 'a', to: 'b' });
    recordUpdates(doc, {
      '1': [change('x', '2026-12-20T00:00:00Z')],
      '2': [change('y', '2026-12-22T00:00:00Z')],
    });
    recordUpdates(doc, {
      '1': [change('x', '2026-12-20T00:00:00Z'), change('z', '2026-12-21T00:00:00Z')],
    });
    expect(doc.updates['1'].changes.map((item) => item.id)).toEqual(['x', 'z']);
    expect(
      new CollectionBuilder(doc, {
        schemaVersion: 1,
        revision: 0,
        issues: {},
        queries: {},
      }).updatedIds()
    ).toEqual(['2', '1']);
    expect(summarizeUpdate(doc.updates['1'])).toBe('Status: a → b (+1 more)');

    const many = Array.from({ length: MAX_CHANGES_PER_ISSUE + 5 }, (_, index) =>
      change(`m${index}`, `2026-12-23T00:00:${String(index).padStart(2, '0')}Z`)
    );
    recordUpdates(doc, { '3': many });
    expect(doc.updates['3'].changes).toHaveLength(MAX_CHANGES_PER_ISSUE);

    dismissUpdates(doc, ['1', '3']);
    expect(Object.keys(doc.updates)).toEqual(['2']);
  });

  it('migrates schema 2 documents to an empty Updated collection', () => {
    expect(migrate({ schemaVersion: 2, containers: [] }).updates).toEqual({});
  });
});

describe('Updated through refreshes', () => {
  async function setup() {
    const jira = new FakeJira([
      {
        id: '101',
        key: 'ALPHA-1',
        summary: 'Mine',
        assignee: 'acc-me',
        priority: 'Medium',
        updated: '2026-12-20T10:00:00.000+0000',
      },
      {
        id: '102',
        key: 'ALPHA-2',
        summary: 'Also mine',
        assignee: 'acc-me',
        updated: '2026-12-20T10:00:00.000+0000',
      },
    ]);
    const store = new ProfileStore(mkdtempSync(path.join(tmpdir(), 'jira-personal-updates-')), {
      siteUrl: SITE,
      accountId: jira.me,
    });
    await store.open();
    stores.push(store);
    const sync = new SyncService(new JiraClient(jira.transport), store, {
      maxIssues: () => 100,
    });
    return {
      jira,
      store,
      sync,
      builder: () => new CollectionBuilder(store.personal.current, store.cache.current),
    };
  }

  it('records who changed what, keeps it until dismissed and tracks reassigned issues', async () => {
    const { jira, store, sync, builder } = await setup();
    await sync.refresh();
    expect(builder().updatedIds()).toEqual([]);

    jira.change(
      '101',
      { status: 'In Progress', statusCategory: 'indeterminate' },
      { field: 'status', from: 'To Do', to: 'In Progress' },
      '2026-12-21T10:00:00.000+0000'
    );
    jira.change(
      '102',
      { assignee: 'acc-colleague' },
      { field: 'assignee', from: 'Me Example', to: 'User acc-colleague' },
      '2026-12-22T10:00:00.000+0000'
    );
    jira.issues.set('103', {
      id: '103',
      key: 'ALPHA-3',
      summary: 'New',
      assignee: 'acc-me',
      updated: '2026-12-22T11:00:00.000+0000',
    });
    await sync.refresh();

    expect(builder().updatedIds()).toEqual(['103', '102', '101']);
    const row = builder().row('101');
    expect(row.update?.changes.map(describeChange)).toEqual(['Status: To Do → In Progress']);
    expect(row.update?.changes[0].author).toBe('User acc-colleague');
    expect(builder().row('102').update?.changes.map(describeChange)).toEqual([
      'Assignee: Me Example → User acc-colleague',
    ]);
    expect(builder().row('103').update?.changes.map(describeChange)).toEqual(['New in Inbox']);
    expect(
      builder()
        .collection('updated')!
        .rows.map((item) => item.issue.key)
    ).toEqual(['ALPHA-3', 'ALPHA-2', 'ALPHA-1']);

    // Nothing changes: nothing new is recorded. Dismissed issues stay away.
    await store.personal.update((doc) => dismissUpdates(doc, ['101', '103']));
    await sync.refresh();
    expect(builder().updatedIds()).toEqual(['102']);

    // The reassigned issue is neither assigned nor in a list. After a dismissal
    // it stays watched, and its next change appears again as unread.
    await store.personal.update((doc) => {
      doc.updates['102'].unread = false;
      dismissUpdates(doc, ['102']);
    });
    expect(builder().updatedIds()).toEqual([]);
    jira.change(
      '102',
      { status: 'Done', statusCategory: 'done' },
      { field: 'status', from: 'To Do', to: 'Done' },
      '2026-12-23T09:00:00.000+0000',
      jira.me
    );
    await sync.refresh();
    // Your own change is not news.
    expect(builder().row('102').update).toBeUndefined();
    jira.change(
      '102',
      { priority: 'High' },
      { field: 'priority', from: 'Medium', to: 'High' },
      '2026-12-23T10:00:00.000+0000'
    );
    await sync.refresh();
    const update = builder().row('102').update!;
    expect(update.unread).toBe(true);
    expect(update.changes.map(describeChange)).toEqual(['Priority: Medium → High']);
    expect(store.personal.current.watched).toEqual(expect.arrayContaining(['101', '102', '103']));
    expect(jira.writeRequests()).toEqual([]);
  });

  it('uses snapshot differences when the history cannot be read', async () => {
    const { jira, sync, builder } = await setup();
    await sync.refresh();
    jira.changelogFails = true;
    jira.change(
      '101',
      { priority: 'High' },
      { field: 'priority', from: 'Medium', to: 'High' },
      '2026-12-21T10:00:00.000+0000'
    );
    await sync.refresh();
    expect(builder().row('101').update?.changes.map(describeChange)).toEqual([
      'Priority: Medium → High',
    ]);
  });
});

describe('read and unread updates', () => {
  it('is unread when recorded, read after marking, unread again on a new change', () => {
    const doc = emptyDoc();
    const change = (id: string, at: string) => ({ id, at, field: 'status', from: 'a', to: 'b' });
    recordUpdates(doc, {
      '1': [change('x', '2026-12-20T00:00:00Z')],
      '2': [change('y', '2026-12-21T00:00:00Z')],
    });
    expect(unreadUpdateCount(doc)).toBe(2);

    markUpdatesRead(doc, ['1', 'missing'], true);
    expect(doc.updates['1'].unread).toBe(false);
    expect(unreadUpdateCount(doc)).toBe(1);

    // The same change seen again keeps the read state; a new change does not.
    recordUpdates(doc, { '1': [change('x', '2026-12-20T00:00:00Z')] });
    expect(doc.updates['1'].unread).toBe(false);
    recordUpdates(doc, { '1': [change('z', '2026-12-22T00:00:00Z')] });
    expect(doc.updates['1'].unread).toBe(true);

    markUpdatesRead(doc, ['2'], true);
    markUpdatesRead(doc, ['2'], false);
    expect(doc.updates['2'].unread).toBe(true);
  });

  it('treats updates of an older document as unread', () => {
    const doc = migrate({
      schemaVersion: 3,
      updates: { '1': { issueId: '1', lastChangedAt: 'x', changes: [] } },
    });
    expect(doc.updates['1'].unread).toBe(true);
  });
});

describe('Updated review regressions', () => {
  async function window(jira: FakeJira, root: string, updatesEnabled = true) {
    const store = new ProfileStore(root, { siteUrl: SITE, accountId: jira.me });
    await store.open();
    stores.push(store);
    const sync = new SyncService(new JiraClient(jira.transport), store, {
      maxIssues: () => 100,
      updatesEnabled: () => updatesEnabled,
    });
    return {
      store,
      sync,
      builder: () => new CollectionBuilder(store.personal.current, store.cache.current),
    };
  }
  const issue = (id: string, extra: Partial<FakeIssue> = {}): FakeIssue => ({
    id,
    key: `ALPHA-${id}`,
    summary: 's',
    assignee: 'acc-me',
    project: 'ALPHA',
    priority: 'Medium',
    updated: '2026-12-20T10:00:00.000+0000',
    ...extra,
  });
  const root = () => mkdtempSync(path.join(tmpdir(), 'jira-personal-updated-review-'));

  it('R1: an issue in several queries gives each change once', async () => {
    const jira = new FakeJira([issue('1')]);
    const { store, sync, builder } = await window(jira, root());
    await store.personal.update((doc) => {
      createContainer(doc, { kind: 'smart', name: 'S', parentId: null, jql: 'project = ALPHA' });
    });
    await sync.refresh();
    jira.change(
      '1',
      { status: 'Done' },
      { field: 'status', from: 'To Do', to: 'Done' },
      '2026-12-21T10:00:00.000+0000'
    );
    await sync.refresh();
    expect(
      builder()
        .row('1')
        .update?.changes.map((change) => change.id)
    ).toEqual(['h:1:0']);
  });

  it('R2: a search between two refreshes does not hide a change', async () => {
    const jira = new FakeJira([issue('1')]);
    const { sync, builder } = await window(jira, root());
    await sync.refresh();
    jira.change(
      '1',
      { priority: 'High' },
      { field: 'priority', from: 'Medium', to: 'High' },
      '2026-12-21T10:00:00.000+0000'
    );
    await sync.search('ALPHA-1', SITE);
    await sync.refresh();
    expect(builder().row('1').update?.changes.map(describeChange)).toEqual([
      'Priority: Medium → High',
    ]);
  });

  it('R3: changes survive a failed personal write and are stored once', async () => {
    const jira = new FakeJira([issue('1')]);
    const { store, sync, builder } = await window(jira, root());
    await sync.refresh();
    jira.change(
      '1',
      { status: 'Done' },
      { field: 'status', from: 'To Do', to: 'Done' },
      '2026-12-21T10:00:00.000+0000'
    );
    const original = store.personal.update.bind(store.personal);
    const spy = vi.spyOn(store.personal, 'update').mockRejectedValueOnce(new Error('locked'));
    await sync.refresh();
    expect(builder().updatedIds()).toEqual([]);
    expect(Object.keys(store.cache.current.pendingChanges ?? {})).toHaveLength(1);
    spy.mockImplementation(original);

    await sync.refresh();
    expect(builder().updatedIds()).toEqual(['1']);
    expect(store.cache.current.pendingChanges).toEqual({});

    // A batch delivered again (its removal from the cache failed) is not applied twice.
    const batch = { '1': builder().row('1').update!.changes };
    await store.personal.update((doc) => {
      dismissUpdates(doc, ['1']);
      deliverChangeBatch(doc, doc.deliveredBatches[0], batch);
    });
    expect(builder().updatedIds()).toEqual([]);
  });

  it('R4: a dismiss or read mark skips a change that the user did not see', () => {
    const doc = emptyDoc();
    const change = (id: string, at: string) => ({ id, at, field: 'status' });
    recordUpdates(doc, { '1': [change('x', '2026-12-20T00:00:00Z')] });
    recordUpdates(doc, { '1': [change('y', '2026-12-21T00:00:00Z')] });
    markUpdatesRead(doc, ['1'], true, { '1': 'x' });
    expect(doc.updates['1'].unread).toBe(true);
    dismissUpdates(doc, ['1'], { '1': 'x' });
    expect(doc.updates['1']).toBeDefined();
    dismissUpdates(doc, ['1'], { '1': 'y' });
    expect(doc.updates['1']).toBeUndefined();
  });

  it('R5: an older refresh does not report a lost access that a newer refresh disproved', () => {
    expect(
      detectChanges({
        previous: { '1': snapshot() },
        fresh: [],
        missing: [],
        newlyAssigned: [],
        histories: new Map(),
        now: '2026-12-23T10:00:00Z',
      })
    ).toEqual({});
  });

  it('R6: a cut history falls back to the snapshot difference', async () => {
    const jira = new FakeJira([issue('1')]);
    const { sync, builder } = await window(jira, root());
    await sync.refresh();
    jira.change(
      '1',
      { priority: 'High' },
      { field: 'priority', from: 'Medium', to: 'High' },
      '2026-12-21T10:00:00.000+0000'
    );
    const client = (sync as unknown as { client: JiraClient }).client;
    vi.spyOn(client, 'changelogs').mockResolvedValueOnce({
      histories: new Map([
        [
          '1',
          [
            {
              id: 'part',
              created: '2026-12-21T09:00:00.000+0000',
              items: [{ field: 'labels', from: 'a', to: 'b' }],
            },
          ],
        ],
      ]),
      complete: false,
    });
    await sync.refresh();
    expect(builder().row('1').update?.changes.map(describeChange)).toEqual([
      'Priority: Medium → High',
    ]);
  });

  it('R9, R10, R11, R12: time zones, Rank only, known issue newly assigned, history after the snapshot', () => {
    const base = {
      missing: [],
      newlyAssigned: [],
      histories: new Map(),
      now: '2026-12-23T10:00:00Z',
    };
    // The same moment in two notations is not a change.
    expect(
      detectChanges({
        ...base,
        previous: { '1': snapshot({ updated: '2026-12-20T10:00:00.000+0000' }) },
        fresh: [snapshot({ updated: '2026-12-20T10:00:00.000Z' })],
      })
    ).toEqual({});
    // Only Rank changed.
    const rank = new Map([
      [
        '1',
        [
          {
            id: 'r',
            created: '2026-12-21T10:00:00.000+0000',
            items: [{ field: 'Rank', from: 'a', to: 'b' }],
          },
        ],
      ],
    ]);
    expect(
      detectChanges({
        ...base,
        previous: { '1': snapshot() },
        fresh: [snapshot({ updated: '2026-12-21T10:00:00.000+0000' })],
        histories: rank,
      })
    ).toEqual({});
    // A known, unchanged issue that appears in Assigned to me.
    expect(
      detectChanges({
        ...base,
        previous: { '1': snapshot() },
        fresh: [snapshot()],
        newlyAssigned: ['1'],
      })['1'].map((change) => change.field)
    ).toEqual(['New in Inbox']);
    // A history entry newer than the fresh snapshot waits for the next refresh.
    const ahead = new Map([
      [
        '1',
        [
          {
            id: 'a',
            created: '2026-12-21T10:00:00.000+0000',
            items: [{ field: 'status', from: 'A', to: 'B' }],
          },
          {
            id: 'b',
            created: '2026-12-22T10:00:00.000+0000',
            items: [{ field: 'status', from: 'B', to: 'C' }],
          },
        ],
      ],
    ]);
    expect(
      detectChanges({
        ...base,
        previous: { '1': snapshot() },
        fresh: [snapshot({ status: 'B', updated: '2026-12-21T10:00:00.000+0000' })],
        histories: ahead,
      })['1'].map((change) => change.id)
    ).toEqual(['h:a:0']);
  });

  it('R15: reads history times given as Unix seconds', async () => {
    const transport = vi.fn(async () => ({
      status: 200,
      headers: {},
      body: {
        issueChangeLogs: [
          {
            issueId: '1',
            changeHistories: [
              {
                id: 'h',
                created: 1492070429,
                items: [{ field: 'status', fromString: 'A', toString: 'B' }],
              },
            ],
          },
        ],
      },
    }));
    const result = await new JiraClient(transport as never).changelogs(['1']);
    expect(result.histories.get('1')?.[0]).toMatchObject({
      created: '2017-04-13T08:00:29.000Z',
      items: [{ field: 'status', from: 'A', to: 'B' }],
    });
  });

  it('turning the Updated flow off stops change detection and history requests', async () => {
    const jira = new FakeJira([issue('1')]);
    const { sync, builder, store } = await window(jira, root(), false);
    await sync.refresh();
    jira.change(
      '1',
      { status: 'Done' },
      { field: 'status', from: 'To Do', to: 'Done' },
      '2026-12-21T10:00:00.000+0000'
    );
    await sync.refresh();
    expect(store.personal.current.updates).toEqual({});
    expect(
      jira.requests.some((request) => request.path === '/rest/api/3/changelog/bulkfetch')
    ).toBe(false);
    const hidden = new CollectionBuilder(
      store.personal.current,
      store.cache.current,
      new Date(),
      false
    );
    expect(hidden.collection('updated')).toBeUndefined();
    expect(builder().updatedIds()).toEqual([]);
  });
});

describe('new issues in the Updated stream', () => {
  it('reports an issue created since the last refresh as Created by its reporter', () => {
    const changes = detectChanges({
      previous: {},
      fresh: [
        snapshot({
          id: '9',
          key: 'A-9',
          created: '2026-12-22T09:00:00.000+0000',
          reporter: { accountId: 'acc-ada', displayName: 'Ada Example' },
        }),
        snapshot({ id: '8', key: 'A-8', created: '2026-11-01T09:00:00.000+0000' }),
      ],
      missing: [],
      newlyAssigned: ['9', '8'],
      newSince: '2026-12-22T08:00:00.000Z',
      histories: new Map(),
      now: '2026-12-22T10:00:00Z',
    });
    expect(changes['9']).toEqual([
      { id: 'c:9', at: '2026-12-22T09:00:00.000Z', field: 'Created', author: 'Ada Example' },
    ]);
    expect(changes['8'].map((change) => change.field)).toEqual(['New in Inbox']);
  });

  it('streams a new Inbox issue with its later changes next to the updates, newest first', async () => {
    let time = Date.parse('2026-12-20T12:00:00.000Z');
    const clock = () => new Date(time);
    const jira = new FakeJira([
      {
        id: '1',
        key: 'ALPHA-1',
        summary: 'Old',
        assignee: 'acc-me',
        priority: 'Medium',
        updated: '2026-12-20T10:00:00.000+0000',
      },
    ]);
    const store = new ProfileStore(mkdtempSync(path.join(tmpdir(), 'jira-personal-stream-')), {
      siteUrl: SITE,
      accountId: jira.me,
    });
    await store.open();
    stores.push(store);
    const sync = new SyncService(new JiraClient(jira.transport, { now: clock }), store, {
      maxIssues: () => 100,
      now: clock,
    });
    await sync.refresh();

    jira.change(
      '1',
      { priority: 'High' },
      { field: 'priority', from: 'Medium', to: 'High' },
      '2026-12-21T10:00:00.000+0000'
    );
    // Created and changed between two refreshes (R2).
    jira.issues.set('2', {
      id: '2',
      key: 'ALPHA-2',
      summary: 'Brand new',
      assignee: 'acc-me',
      priority: 'Low',
      created: '2026-12-22T09:00:00.000+0000',
      updated: '2026-12-22T09:00:00.000+0000',
    });
    jira.change(
      '2',
      { priority: 'High' },
      { field: 'priority', from: 'Low', to: 'High' },
      '2026-12-22T10:00:00.000+0000'
    );
    time = Date.parse('2026-12-22T12:00:00.000Z');
    await sync.refresh();

    const builder = new CollectionBuilder(store.personal.current, store.cache.current);
    expect(builder.collection('updated')!.rows.map((row) => row.issue.key)).toEqual([
      'ALPHA-2',
      'ALPHA-1',
    ]);
    expect(builder.row('2').update?.changes.map(describeChange)).toEqual([
      'Created',
      'Priority: Low → High',
    ]);
    expect(builder.inboxIds()).toEqual(['1', '2']);
  });
});

describe('Updated stream review regressions', () => {
  async function open(jira: FakeJira) {
    const store = new ProfileStore(
      mkdtempSync(path.join(tmpdir(), 'jira-personal-stream-review-')),
      {
        siteUrl: SITE,
        accountId: jira.me,
      }
    );
    await store.open();
    stores.push(store);
    const sync = new SyncService(new JiraClient(jira.transport), store, { maxIssues: () => 100 });
    return {
      store,
      sync,
      builder: () => new CollectionBuilder(store.personal.current, store.cache.current),
    };
  }

  it('R1: reports a reassigned issue that stays in a smart list', async () => {
    const jira = new FakeJira([
      {
        id: '1',
        key: 'ALPHA-1',
        summary: 'Mine',
        assignee: 'acc-me',
        project: 'ALPHA',
        updated: '2026-12-20T10:00:00.000+0000',
      },
    ]);
    const { store, sync, builder } = await open(jira);
    await store.personal.update((doc) => {
      createContainer(doc, { kind: 'smart', name: 'Team', parentId: null, jql: 'project = ALPHA' });
    });
    await sync.refresh();
    jira.change(
      '1',
      { assignee: 'acc-colleague' },
      { field: 'assignee', from: 'Me Example', to: 'User acc-colleague' },
      '2026-12-21T10:00:00.000+0000'
    );
    await sync.refresh();
    expect(builder().row('1').update?.changes.map(describeChange)).toEqual([
      'Assignee: Me Example → User acc-colleague',
    ]);
  });

  it('does not report old issues as new when the Inbox JQL changes', async () => {
    const jira = new FakeJira([
      {
        id: '1',
        key: 'ALPHA-1',
        summary: 'Mine',
        assignee: 'acc-me',
        project: 'ALPHA',
        updated: '2026-12-20T10:00:00.000+0000',
      },
      {
        id: '2',
        key: 'BETA-2',
        summary: 'Other',
        assignee: 'acc-colleague',
        project: 'BETA',
        updated: '2026-12-20T10:00:00.000+0000',
      },
    ]);
    const { store, sync, builder } = await open(jira);
    await sync.refresh();
    await store.personal.update((doc) => {
      doc.settings.inboxJql = 'project = BETA';
    });
    await sync.refresh();
    expect(builder().updatedIds()).toEqual([]);
    expect(builder().inboxIds()).toEqual(['2']);
  });

  it('R3: an older refresh does not replace the baseline of a newer one', async () => {
    const jira = new FakeJira([
      {
        id: '1',
        key: 'ALPHA-1',
        summary: 'Mine',
        assignee: 'acc-me',
        updated: '2026-12-20T10:00:00.000+0000',
      },
    ]);
    const { store, sync } = await open(jira);
    await sync.refresh();
    const newer = '2999-01-01T00:00:00.000Z';
    await store.cache.update((cache) => {
      cache.lastSyncAt = newer;
      cache.baseline = {
        kept: {
          id: 'kept',
          key: 'K-1',
          summary: '',
          status: '',
          statusCategory: 'new',
          fetchedAt: newer,
        },
      };
    });
    await sync.refresh();
    expect(Object.keys(store.cache.current.baseline ?? {})).toEqual(['kept']);
  });
});

describe('Updated watches the Inbox', () => {
  it('ignores issues that are only in smart lists or folders', async () => {
    const jira = new FakeJira([
      {
        id: '1',
        key: 'ALPHA-1',
        summary: 'Mine',
        assignee: 'acc-me',
        project: 'ALPHA',
        updated: '2026-12-20T10:00:00.000+0000',
      },
      {
        id: '2',
        key: 'ALPHA-2',
        summary: 'Team',
        assignee: 'acc-colleague',
        project: 'ALPHA',
        updated: '2026-12-20T10:00:00.000+0000',
      },
      {
        id: '3',
        key: 'BETA-3',
        summary: 'Listed',
        assignee: 'acc-colleague',
        project: 'BETA',
        updated: '2026-12-20T10:00:00.000+0000',
      },
    ]);
    const store = new ProfileStore(mkdtempSync(path.join(tmpdir(), 'jira-personal-scope-')), {
      siteUrl: SITE,
      accountId: jira.me,
    });
    await store.open();
    stores.push(store);
    await store.personal.update((doc) => {
      createContainer(doc, { kind: 'smart', name: 'Team', parentId: null, jql: 'project = ALPHA' });
      const list = createContainer(doc, { kind: 'list', name: 'Today', parentId: null });
      doc.memberships.push({ containerId: list, issueId: '3', position: 0 });
    });
    const sync = new SyncService(new JiraClient(jira.transport), store, { maxIssues: () => 100 });
    await sync.refresh();
    for (const id of ['1', '2', '3']) {
      jira.change(
        id,
        { status: 'Done' },
        { field: 'status', from: 'To Do', to: 'Done' },
        '2026-12-21T10:00:00.000+0000'
      );
    }
    await sync.refresh();
    expect(new CollectionBuilder(store.personal.current, store.cache.current).updatedIds()).toEqual(
      ['1']
    );
  });
});

describe('involved issues in Notifications', () => {
  async function setup(issues: FakeIssue[]) {
    let time = Date.parse('2026-12-20T12:00:00.000Z');
    const clock = () => new Date(time);
    const jira = new FakeJira(issues);
    const store = new ProfileStore(mkdtempSync(path.join(tmpdir(), 'jira-personal-involved-')), {
      siteUrl: SITE,
      accountId: jira.me,
    });
    await store.open();
    stores.push(store);
    const sync = new SyncService(new JiraClient(jira.transport, { now: clock }), store, {
      maxIssues: () => 100,
      now: clock,
    });
    return {
      jira,
      store,
      sync,
      later: (iso: string) => {
        time = Date.parse(iso);
      },
      builder: () => new CollectionBuilder(store.personal.current, store.cache.current),
    };
  }
  const issue = (id: string, extra: Partial<FakeIssue>): FakeIssue => ({
    id,
    key: `ALPHA-${id}`,
    summary: 's',
    assignee: 'acc-colleague',
    updated: '2026-12-19T10:00:00.000+0000',
    ...extra,
  });

  it('reports changes of reported issues, new watching and closing', async () => {
    const { jira, sync, later, builder } = await setup([
      issue('1', { reporter: 'acc-me' }),
      issue('2', { reporter: 'acc-colleague' }),
    ]);
    await sync.refresh();
    jira.change(
      '1',
      { status: 'Done', statusCategory: 'done' },
      { field: 'status', from: 'To Do', to: 'Done' },
      '2026-12-21T10:00:00.000+0000'
    );
    jira.issues.get('2')!.watchers = ['acc-me'];
    later('2026-12-22T12:00:00.000Z');
    await sync.refresh();

    // Issue 1 left the involved query (closed) and its closing is reported.
    expect(builder().row('1').update?.changes.map(describeChange)).toEqual([
      'Status: To Do → Done',
    ]);
    // Issue 2 did not change in Jira: the event gets the detection time (R4).
    expect(builder().row('2').update?.changes).toEqual([
      {
        id: 'n:involved:2:2026-12-22T12:00:00.000Z',
        at: '2026-12-22T12:00:00.000Z',
        field: 'Now involved',
      },
    ]);
    expect(builder().inboxIds()).toEqual([]);
  });

  it('R1: an emptied involved JQL stops watching its issues', async () => {
    const { jira, store, sync, later, builder } = await setup([issue('1', { reporter: 'acc-me' })]);
    await sync.refresh();
    await store.personal.update((doc) => {
      doc.settings.involvedJql = '';
    });
    later('2026-12-21T12:00:00.000Z');
    await sync.refresh();
    expect(store.cache.current.queries.involved).toBeUndefined();
    jira.change(
      '1',
      { priority: 'High' },
      { field: 'priority', from: 'Medium', to: 'High' },
      '2026-12-22T10:00:00.000+0000'
    );
    later('2026-12-22T12:00:00.000Z');
    await sync.refresh();
    expect(builder().updatedIds()).toEqual([]);
    expect(
      jira.requests.filter((request) => request.path === '/rest/api/3/issue/bulkfetch')
    ).toHaveLength(0);
  });

  it('R3: a watched issue that gets assigned to me is new in the Inbox', async () => {
    const { jira, sync, later, builder } = await setup([issue('1', { watchers: ['acc-me'] })]);
    await sync.refresh();
    jira.change(
      '1',
      { assignee: 'acc-me' },
      { field: 'assignee', from: 'User acc-colleague', to: 'Me Example' },
      '2026-12-21T10:00:00.000+0000'
    );
    later('2026-12-21T12:00:00.000Z');
    await sync.refresh();
    expect(builder().row('1').update?.changes.map(describeChange)).toEqual([
      'New in Inbox',
      'Assignee: User acc-colleague → Me Example',
    ]);
  });

  it('R5: a refused involved JQL marks Notifications as incomplete', async () => {
    const { store, sync, builder } = await setup([issue('1', {})]);
    await store.personal.update((doc) => {
      doc.settings.involvedJql = 'nonsense ~~';
    });
    await sync.refresh();
    const notifications = builder().collection('updated')!;
    expect(notifications.complete).toBe(false);
    expect(notifications.incompleteReason).toMatch(/involved issues JQL/);
    expect(builder().inboxIds()).toEqual([]);
  });

  it('R8: after an incomplete previous result only newly created issues are new', async () => {
    const { jira, store, sync, later, builder } = await setup([
      issue('1', { assignee: 'acc-me' }),
      issue('2', { assignee: 'acc-me' }),
    ]);
    await sync.refresh();
    await store.cache.update((cache) => {
      cache.queries.assigned = { ...cache.queries.assigned, ids: ['1'], complete: false };
    });
    jira.issues.set(
      '3',
      issue('3', {
        assignee: 'acc-me',
        created: '2026-12-21T09:00:00.000+0000',
        updated: '2026-12-21T09:00:00.000+0000',
      })
    );
    later('2026-12-21T12:00:00.000Z');
    await sync.refresh();
    expect(builder().updatedIds()).toEqual(['3']);
  });
});

describe('changes that are not news', () => {
  const base = { missing: [], newlyAssigned: [], now: '2026-12-23T10:00:00Z' };
  const detect = (entries: ChangeHistory[]) =>
    detectChanges({
      ...base,
      previous: { '1': snapshot() },
      fresh: [snapshot({ updated: '2026-12-21T12:00:00.000+0000' })],
      histories: new Map([['1', entries]]),
    });

  it('ignores logged work and time tracking', () => {
    expect(
      detect([
        {
          id: 'w',
          created: '2026-12-21T10:00:00.000+0000',
          author: 'Ada Example',
          items: [
            { field: 'timespent', from: '3600', to: '7200' },
            { field: 'timeestimate', from: '7200', to: '3600' },
            { field: 'WorklogId', to: '10001' },
          ],
        },
        {
          id: 'e',
          created: '2026-12-21T11:00:00.000+0000',
          items: [{ field: 'timeoriginalestimate', from: '0', to: '28800' }],
        },
      ])
    ).toEqual({});
  });

  it('R1: does not bring back a Tempo change through the snapshot difference', () => {
    expect(
      detectChanges({
        ...base,
        previous: { '1': snapshot() },
        fresh: [snapshot({ dueDate: '2027-01-10', updated: '2026-12-21T12:00:00.000+0000' })],
        histories: new Map([
          [
            '1',
            [
              {
                id: 'p',
                created: '2026-12-21T10:00:00.000+0000',
                author: 'Tempo Planner',
                items: [{ field: 'duedate', from: '', to: '2027-01-10' }],
              },
            ],
          ],
        ]),
      })
    ).toEqual({});
  });

  it('R2: ignores Tempo app names without a space', () => {
    expect(
      detect([
        {
          id: 't',
          created: '2026-12-21T10:00:00.000+0000',
          author: 'TempoPlanner',
          items: [{ field: 'Team', from: 'A', to: 'B' }],
        },
      ])
    ).toEqual({});
  });

  it('R3: keeps the change IDs of older versions', () => {
    const changes = detect([
      {
        id: 'x',
        created: '2026-12-21T10:00:00.000+0000',
        items: [
          { field: 'Rank', from: 'a', to: 'b' },
          { field: 'timespent', from: '0', to: '3600' },
          { field: 'status', from: 'To Do', to: 'Done' },
        ],
      },
    ]);
    expect(changes['1'].map((change) => change.id)).toEqual(['h:x:1']);
  });

  it('ignores updates of the Tempo apps', () => {
    expect(
      detect([
        {
          id: 't',
          created: '2026-12-21T10:00:00.000+0000',
          author: 'Tempo Timesheets',
          items: [{ field: 'Account', from: 'A', to: 'B' }],
        },
      ])
    ).toEqual({});
  });

  it('keeps the other changes of a mixed update', () => {
    const changes = detect([
      {
        id: 'm',
        created: '2026-12-21T10:00:00.000+0000',
        author: 'Ada Example',
        items: [
          { field: 'timespent', from: '0', to: '3600' },
          { field: 'status', from: 'To Do', to: 'In Progress' },
        ],
      },
      {
        id: 't',
        created: '2026-12-21T11:00:00.000+0000',
        author: 'Tempo Planner',
        items: [{ field: 'Team', from: 'A', to: 'B' }],
      },
    ]);
    expect(changes['1'].map(describeChange)).toEqual(['Status: To Do → In Progress']);
  });

  it('ignores logged work of a new Inbox issue', () => {
    const changes = detectChanges({
      ...base,
      previous: {},
      fresh: [
        snapshot({
          created: '2026-12-22T09:00:00.000+0000',
          updated: '2026-12-22T10:00:00.000+0000',
        }),
      ],
      newlyAssigned: ['1'],
      newSince: '2026-12-22T08:00:00.000Z',
      histories: new Map([
        [
          '1',
          [
            {
              id: 'w',
              created: '2026-12-22T10:00:00.000+0000',
              items: [{ field: 'timespent', from: '0', to: '3600' }],
            },
          ],
        ],
      ]),
    });
    expect(changes['1'].map((change) => change.field)).toEqual(['Created']);
  });
});

describe('cleanup of changes that are not news', () => {
  it('drops logged work and Tempo updates recorded by older versions', () => {
    const doc = migrate({
      schemaVersion: 4,
      updates: {
        '1': {
          issueId: '1',
          lastChangedAt: '2026-12-21T11:00:00.000Z',
          unread: true,
          changes: [
            { id: 'h:w:0', at: '2026-12-21T11:00:00.000Z', field: 'WorklogId', to: '188170' },
          ],
        },
        '2': {
          issueId: '2',
          lastChangedAt: '2026-12-21T12:00:00.000Z',
          unread: false,
          changes: [
            { id: 'h:s:0', at: '2026-12-21T10:00:00.000Z', field: 'status', from: 'A', to: 'B' },
            {
              id: 'h:t:0',
              at: '2026-12-21T12:00:00.000Z',
              field: 'Account',
              author: 'Tempo Timesheets',
            },
          ],
        },
      },
      watched: ['1', '2'],
    });
    expect(Object.keys(doc.updates)).toEqual(['2']);
    expect(doc.updates['2']).toMatchObject({
      lastChangedAt: '2026-12-21T10:00:00.000Z',
      unread: false,
      changes: [{ id: 'h:s:0' }],
    });
    // The issue stays watched, as after a dismissal.
    expect(doc.watched).toEqual(['1', '2']);
  });

  it('does not record pending changes that are not news', () => {
    const doc = emptyDoc();
    recordUpdates(doc, {
      '1': [
        { id: 'h:w:0', at: '2026-12-21T11:00:00.000Z', field: 'timespent', from: '0', to: '3600' },
      ],
    });
    expect(doc.updates).toEqual({});
  });
});

describe('your own changes', () => {
  const base = { missing: [], now: '2026-12-23T10:00:00Z', myAccountId: 'acc-me' };
  const mine = { authorId: 'acc-me', author: 'Me Example' };

  it('keeps the changes of others from a mixed refresh', () => {
    const changes = detectChanges({
      ...base,
      newlyAssigned: [],
      previous: { '1': snapshot() },
      fresh: [snapshot({ updated: '2026-12-21T12:00:00.000+0000' })],
      histories: new Map([
        [
          '1',
          [
            {
              id: 'm',
              created: '2026-12-21T10:00:00.000+0000',
              ...mine,
              items: [{ field: 'status', from: 'A', to: 'B' }],
            },
            {
              id: 'o',
              created: '2026-12-21T11:00:00.000+0000',
              author: 'Ada',
              authorId: 'acc-ada',
              items: [{ field: 'priority', from: 'Low', to: 'High' }],
            },
          ],
        ],
      ]),
    });
    expect(changes['1'].map((change) => change.id)).toEqual(['h:o:0']);
  });

  it('does not report an issue you created or assigned to yourself', () => {
    const changes = detectChanges({
      ...base,
      previous: { '2': snapshot({ id: '2', key: 'A-2' }) },
      fresh: [
        snapshot({
          id: '1',
          created: '2026-12-22T09:00:00.000+0000',
          updated: '2026-12-22T09:00:00.000+0000',
          reporter: { accountId: 'acc-me', displayName: 'Me Example' },
        }),
        snapshot({ id: '2', key: 'A-2', updated: '2026-12-22T09:30:00.000+0000' }),
        snapshot({ id: '3', key: 'A-3', updated: '2026-12-22T09:40:00.000+0000' }),
      ],
      newlyAssigned: ['1', '2', '3'],
      newSince: '2026-12-22T08:00:00.000Z',
      histories: new Map([
        [
          '2',
          [
            {
              id: 'a',
              created: '2026-12-22T09:30:00.000+0000',
              ...mine,
              items: [{ field: 'assignee', from: 'Ada', to: 'Me Example' }],
            },
          ],
        ],
        [
          '3',
          [
            {
              id: 'b',
              created: '2026-12-22T09:40:00.000+0000',
              author: 'Ada',
              authorId: 'acc-ada',
              items: [{ field: 'assignee', from: 'Ada', to: 'Me Example' }],
            },
          ],
        ],
      ]),
    });
    // Issue 3 was assigned to you by someone else.
    expect(Object.keys(changes)).toEqual(['3']);
    expect(changes['3'].map(describeChange)).toEqual([
      'New in Inbox',
      'Assignee: Ada → Me Example',
    ]);
  });

  it('drops your own changes recorded by older versions', () => {
    const doc = migrate({
      schemaVersion: 4,
      updates: {
        '1': {
          issueId: '1',
          lastChangedAt: '2026-12-21T11:00:00.000Z',
          unread: true,
          changes: [{ id: 'h:m:0', at: '2026-12-21T11:00:00.000Z', field: 'status', byMe: true }],
        },
      },
      watched: ['1'],
    });
    expect(doc.updates).toEqual({});
    expect(doc.watched).toEqual(['1']);
  });
});

describe('your own changes: review regressions', () => {
  const base = { missing: [], now: '2026-12-23T10:00:00Z', myAccountId: 'acc-me' };
  const mine = { authorId: 'acc-me', author: 'Me Example' };
  const ada = { authorId: 'acc-ada', author: 'Ada' };
  const entry = (id: string, at: string, who: object, field: string, from = 'A', to = 'B') => ({
    id,
    created: at,
    ...who,
    items: [{ field, from, to }],
  });
  const detectNew = (
    histories: ChangeHistory[],
    options: { previous?: boolean; involved?: boolean; created?: string } = {}
  ) =>
    detectChanges({
      ...base,
      previous: options.previous ? { '1': snapshot() } : {},
      fresh: [
        snapshot({
          updated: '2026-12-22T10:00:00.000+0000',
          ...(options.created ? { created: options.created } : {}),
          ...(options.created
            ? { reporter: { accountId: 'acc-me', displayName: 'Me Example' } }
            : {}),
        }),
      ],
      newlyAssigned: options.involved ? [] : ['1'],
      newlyInvolved: options.involved ? ['1'] : [],
      newSince: '2026-12-22T08:00:00.000Z',
      involvedSince: '2026-12-22T08:00:00.000Z',
      histories: new Map([['1', histories]]),
    })['1'] ?? [];

  it('R1: reports an issue that someone else assigned to you after your own reassignment', () => {
    const changes = detectNew(
      [
        entry('a', '2026-12-22T09:00:00.000+0000', mine, 'assignee', 'Me Example', 'Ada'),
        entry('b', '2026-12-22T09:30:00.000+0000', ada, 'assignee', 'Ada', 'Me Example'),
      ],
      { previous: true }
    );
    expect(changes.map(describeChange)).toEqual(['New in Inbox', 'Assignee: Ada → Me Example']);
  });

  it('R2: does not report an issue that you reopened yourself', () => {
    const reopen = [entry('r', '2026-12-22T09:00:00.000+0000', mine, 'status', 'Done', 'To Do')];
    expect(detectNew(reopen, { previous: true })).toEqual([]);
    expect(detectNew(reopen, { involved: true })).toEqual([]);
    // Rank or logged work of others does not count as their change.
    expect(
      detectNew(
        [...reopen, entry('w', '2026-12-22T09:10:00.000+0000', ada, 'timespent', '0', '60')],
        { previous: true }
      )
    ).toEqual([]);
  });

  it('keeps the event when the history has no reason or an older own change', () => {
    expect(detectNew([], { previous: true }).map((change) => change.field)).toEqual([
      'New in Inbox',
      'Other change (for example a comment)',
    ]);
    // Your own assignment before the previous refresh is outside the window.
    expect(
      detectNew([entry('o', '2026-12-22T07:00:00.000+0000', mine, 'assignee')]).map(
        (change) => change.field
      )
    ).toEqual(['New in Inbox']);
  });

  it('keeps changes of others to an issue you created', () => {
    const changes = detectNew(
      [entry('c', '2026-12-22T09:30:00.000+0000', ada, 'priority', 'Low', 'High')],
      { created: '2026-12-22T09:00:00.000+0000' }
    );
    expect(changes.map(describeChange)).toEqual(['Priority: Low → High']);
  });

  it('does not make a read entry unread with your own change', () => {
    const doc = emptyDoc();
    recordUpdates(doc, { '1': [{ id: 'h:x:0', at: '2026-12-21T10:00:00.000Z', field: 'status' }] });
    markUpdatesRead(doc, ['1'], true);
    recordUpdates(doc, {
      '1': [{ id: 'h:y:0', at: '2026-12-22T10:00:00.000Z', field: 'status', byMe: true }],
    });
    expect(doc.updates['1']).toMatchObject({
      unread: false,
      lastChangedAt: '2026-12-21T10:00:00.000Z',
    });
    expect(doc.updates['1'].changes).toHaveLength(1);
  });
});

describe('comments in Notifications', () => {
  const base = {
    missing: [],
    newlyAssigned: [],
    now: '2026-12-23T10:00:00Z',
    myAccountId: 'acc-me',
  };
  const later = '2026-12-21T10:00:05.000+0000';
  const commentAt = '2026-12-21T10:00:00.000+0000';
  const comment = (patch: Partial<CommentNote> = {}): CommentNote => ({
    id: 'c1',
    created: commentAt,
    authorId: 'acc-me',
    author: 'Me Example',
    text: '@Bob Export button fixed and a test added for the empty list case',
    bare: 'Export button fixed and a test added for the empty list case',
    ...patch,
  });
  /** An automation rule copies the comment into "Last Comment" as wiki text. */
  const copy = (to: string, created = later): ChangeHistory => ({
    id: 'auto',
    created,
    author: 'Automation for Jira',
    authorId: 'acc-automation',
    fromApp: true,
    items: [{ field: 'Last Comment', custom: true, from: 'looks good, moving it to review', to }],
  });
  const wiki =
    '[~accountid:000000000000000000000000] *Export* button fixed and a [test|https://example.com] added for the empty list case';
  const detect = (histories: ChangeHistory[], comments?: CommentNote[]) =>
    detectChanges({
      ...base,
      previous: { '1': snapshot() },
      fresh: [snapshot({ updated: histories.at(-1)?.created ?? later })],
      histories: new Map(histories.length ? [['1', histories]] : []),
      ...(comments ? { comments: new Map([['1', comments]]) } : {}),
    })['1'] ?? [];

  it('does not report your comment or its copy by an automation rule', () => {
    expect(detect([copy(wiki)], [comment()])).toEqual([]);
    // Without the comments the copy stays news, with only the new value shown.
    const [line] = detect([copy(wiki)]).map(describeChange);
    expect(line.startsWith('Last Comment: [~accountid:000000000000000000000000] *Export*')).toBe(
      true
    );
    expect(line).not.toContain('→');
  });

  it('shows a comment of someone else instead of its copy', () => {
    const changes = detect(
      [copy(wiki)],
      [comment({ id: 'c2', authorId: 'acc-bob', author: 'Bob' })]
    );
    expect(changes.map(describeChange)).toEqual([
      'Comment by Bob: @Bob Export button fixed and a test added for the empty list case',
    ]);
    expect(changes[0].id).toBe('m:c2');
    expect(changes.map(describeAuthor)).toEqual([undefined]);
  });

  it('keeps other changes of apps and copies of a different text', () => {
    const status: ChangeHistory = {
      ...copy(''),
      items: [{ field: 'status', from: 'In Review', to: 'Ready for QA' }],
    };
    expect(detect([status], [comment()]).map(describeChange)).toEqual([
      'Status: In Review → Ready for QA',
    ]);
    expect(
      detect([copy('Something else that nobody wrote in a comment')], [comment()])
    ).toHaveLength(1);
    // A copy older than the comment is not its copy.
    expect(detect([copy(wiki, '2026-12-21T09:59:00.000+0000')], [comment()])).toHaveLength(1);
    // A Jira field such as the status is never a copy, even with the same text.
    const done: ChangeHistory = {
      ...copy(''),
      items: [{ field: 'status', from: 'In Progress', to: 'Done' }],
    };
    expect(detect([done], [comment({ text: 'Done', bare: 'Done' })]).map(describeChange)).toEqual([
      'Status: In Progress → Done',
    ]);
    // A changed field of a person is never taken for a copy.
    expect(detect([{ ...copy(wiki), fromApp: undefined }], [comment()])).toHaveLength(1);
  });

  it('compares texts below 20 letters in full and longer texts by their start', () => {
    const long = 'abcdefghijklmnopqrstuvwxyz';
    const cut = (length: number) =>
      detect([copy(long.slice(0, length))], [comment({ text: long, bare: long })]);
    expect(cut(19)).toHaveLength(1);
    expect(cut(20)).toEqual([]);
  });

  it('leaves a comment newer than the snapshot for the next refresh', () => {
    const bob = comment({
      id: 'c9',
      created: '2026-12-21T10:00:06.000+0000',
      authorId: 'acc-bob',
      author: 'Bob',
      text: 'Hi',
    });
    const window = (from: string, to: string) =>
      detectChanges({
        ...base,
        previous: { '1': snapshot({ updated: from }) },
        fresh: [snapshot({ updated: to })],
        histories: new Map(),
        comments: new Map([['1', [bob]]]),
      })['1'].map(describeChange);
    // The snapshot is from 10:00:05; the comment came a second later.
    expect(window('2026-12-21T09:00:00.000+0000', later)).toEqual([
      'Other change (for example a comment)',
    ]);
    // It is reported once, with the snapshot that shows it.
    expect(window(later, '2026-12-21T10:00:06.000+0000')).toEqual(['Comment by Bob: Hi']);
  });

  it('does not report an issue as new in the Inbox for your assignment and the copy of your comment', () => {
    const changes = detectChanges({
      ...base,
      newlyAssigned: ['1'],
      newSince: '2026-12-21T09:00:00.000Z',
      previous: { '1': snapshot() },
      fresh: [snapshot({ updated: later })],
      histories: new Map([
        [
          '1',
          [
            {
              id: 'assign',
              created: '2026-12-21T09:59:00.000+0000',
              authorId: 'acc-me',
              author: 'Me Example',
              items: [{ field: 'assignee', from: 'Ada', to: 'Me Example' }],
            },
            copy(wiki),
          ],
        ],
      ]),
      comments: new Map([['1', [comment()]]]),
    });
    expect(changes).toEqual({});
  });

  it('compares short texts in full', () => {
    expect(
      detect([copy('ok')], [comment({ text: 'ok then', bare: 'ok then' })]).map(describeChange)
    ).toEqual(['Last Comment: looks good, moving it to review → ok']);
    expect(detect([copy('[~accountid:1] OK!')], [comment({ text: '@A ok', bare: ' ok' })])).toEqual(
      []
    );
  });

  it('replaces the generic entry when the comments are known', () => {
    // Only your comment: no news.
    expect(detect([], [comment({ created: later })])).toEqual([]);
    // A comment of someone else.
    expect(
      detect(
        [],
        [comment({ id: 'c3', created: later, authorId: 'acc-ada', author: 'Ada', text: 'Hi' })]
      ).map(describeChange)
    ).toEqual(['Comment by Ada: Hi']);
    // Comments before the previous snapshot do not explain the change.
    expect(
      detect([], [comment({ created: '2026-12-19T10:00:00.000+0000' })]).map(describeChange)
    ).toEqual(['Other change (for example a comment)']);
    // Comments not loaded: the generic entry as before.
    expect(detect([]).map(describeChange)).toEqual(['Other change (for example a comment)']);
  });

  it('reads comments only for issues that may have changed by a comment', () => {
    const person: ChangeHistory = { ...copy('x'), id: 'p', fromApp: undefined };
    expect(
      commentCandidates(
        {
          '1': snapshot(),
          '2': snapshot({ id: '2' }),
          '3': snapshot({ id: '3' }),
          '4': snapshot({ id: '4' }),
        },
        [
          snapshot({ updated: later }),
          snapshot({ id: '2', updated: later }),
          snapshot({ id: '3', updated: later }),
          snapshot({ id: '4' }),
          snapshot({ id: '5', updated: later }),
        ],
        new Map([
          ['2', [copy('x')]],
          ['3', [person]],
        ])
      )
    ).toEqual(['1', '2']);
  });

  it('shows only the new value of long texts, from 81 letters, but keeps a cleared value', () => {
    const line = (from: string | undefined, to: string | undefined) =>
      describeChange({ id: 'h:1:0', at: later, field: 'Notes', from, to });
    expect(line(undefined, 'x'.repeat(80))).toBe(`Notes: — → ${'x'.repeat(80)}`);
    expect(line(undefined, 'x'.repeat(81))).toBe(`Notes: ${'x'.repeat(81)}`);
    expect(line('x'.repeat(81), undefined)).toBe(`Notes: ${'x'.repeat(81)} → —`);
  });

  it('shows only the new value of long texts', () => {
    const long = 'x'.repeat(80);
    expect(
      describeChange({ id: 'h:1:0', at: later, field: 'Description', from: long, to: 'short' })
    ).toBe('Description: short');
    expect(describeChange({ id: 'h:1:0', at: later, field: 'status', from: 'A', to: 'B' })).toBe(
      'Status: A → B'
    );
  });

  it('skips your comment through a refresh and reports the comment of a colleague', async () => {
    const jira = new FakeJira([
      {
        id: '101',
        key: 'ALPHA-1',
        summary: 'Mine',
        assignee: 'acc-me',
        updated: '2026-12-20T10:00:00.000+0000',
      },
    ]);
    const store = new ProfileStore(mkdtempSync(path.join(tmpdir(), 'jira-personal-comments-')), {
      siteUrl: SITE,
      accountId: jira.me,
    });
    await store.open();
    stores.push(store);
    const sync = new SyncService(new JiraClient(jira.transport), store, { maxIssues: () => 100 });
    const builder = () => new CollectionBuilder(store.personal.current, store.cache.current);
    await sync.refresh();

    jira.comment(
      '101',
      { id: '9001', author: 'Me Example', authorId: 'acc-me', text: 'Done on my side' },
      '2026-12-21T10:00:00.000+0000'
    );
    jira.change(
      '101',
      {},
      { field: 'Last Comment', custom: true, from: '', to: 'Done on my side' },
      '2026-12-21T10:00:03.000+0000',
      'acc-automation',
      true
    );
    await sync.refresh();
    expect(builder().updatedIds()).toEqual([]);

    jira.comment(
      '101',
      { id: '9002', author: 'Bob', authorId: 'acc-bob', text: 'Please check the email too' },
      '2026-12-22T10:00:00.000+0000'
    );
    jira.change(
      '101',
      {},
      {
        field: 'Last Comment',
        custom: true,
        from: 'Done on my side',
        to: 'Please check the email too',
      },
      '2026-12-22T10:00:03.000+0000',
      'acc-automation',
      true
    );
    await sync.refresh();
    expect(builder().row('101').update?.changes.map(describeChange)).toEqual([
      'Comment by Bob: Please check the email too',
    ]);
    expect(
      jira.requests.filter((request) => request.path === '/rest/api/3/issue/101/comment')
    ).toHaveLength(2);
    expect(jira.writeRequests()).toEqual([]);
  });
});

describe('comment requests of a refresh', () => {
  /**
   * 25 issues of the Inbox, each with a new comment of a colleague. The
   * transport counts parallel comment requests and can fail some of them.
   */
  async function setup(fail: (issueId: string) => number | undefined = () => undefined) {
    const jira = new FakeJira(
      Array.from({ length: 25 }, (_, index) => ({
        id: String(200 + index),
        key: `BETA-${index + 1}`,
        summary: `Issue ${index + 1}`,
        assignee: 'acc-me',
        updated: '2026-12-20T10:00:00.000+0000',
      }))
    );
    let running = 0;
    let most = 0;
    let attempts = 0;
    const transport = async (request: JiraRequest) => {
      const issueId = /^\/rest\/api\/3\/issue\/(\d+)\/comment$/.exec(request.path)?.[1];
      if (!issueId) {
        return jira.transport(request);
      }
      attempts++;
      running++;
      most = Math.max(most, running);
      // Lets the other requests of the batch start before this one ends.
      await Promise.resolve();
      running--;
      const status = fail(issueId);
      return status ? { status, headers: {}, body: {} } : jira.transport(request);
    };
    const store = new ProfileStore(mkdtempSync(path.join(tmpdir(), 'jira-personal-requests-')), {
      siteUrl: SITE,
      accountId: jira.me,
    });
    await store.open();
    stores.push(store);
    const sync = new SyncService(
      new JiraClient(transport, { sleep: async () => undefined }),
      store,
      {
        maxIssues: () => 100,
      }
    );
    await sync.refresh();
    for (const issue of [...jira.issues.values()]) {
      jira.comment(
        issue.id,
        { id: `c${issue.id}`, author: 'Bob', authorId: 'acc-bob', text: 'Please look' },
        '2026-12-21T10:00:00.000+0000'
      );
    }
    const lines = () =>
      Object.values(store.personal.current.updates).map((update) =>
        update.changes.map(describeChange).join()
      );
    return { sync, lines, attempts: () => attempts, most: () => most };
  }

  const count = (lines: string[], text: string) => lines.filter((line) => line === text).length;

  it('reads comments of at most 20 issues, 5 at a time', async () => {
    const { sync, lines, attempts, most } = await setup();
    await sync.refresh();
    expect(attempts()).toBe(20);
    expect(most()).toBe(5);
    expect(count(lines(), 'Comment by Bob: Please look')).toBe(20);
    expect(count(lines(), 'Other change (for example a comment)')).toBe(5);
  });

  it('keeps the generic entry of an issue whose comments fail and stops after a rate limit', async () => {
    const forbidden = await setup((id) => (id === '200' ? 403 : undefined));
    await forbidden.sync.refresh();
    expect(forbidden.attempts()).toBe(20);
    expect(count(forbidden.lines(), 'Comment by Bob: Please look')).toBe(19);
    expect(count(forbidden.lines(), 'Other change (for example a comment)')).toBe(6);

    const limited = await setup((id) => (id === '201' ? 429 : undefined));
    await limited.sync.refresh();
    // The first 5 run together; after the rate limit no request is repeated
    // and no further batch starts.
    expect(limited.attempts()).toBe(5);
    expect(count(limited.lines(), 'Comment by Bob: Please look')).toBe(4);
    expect(count(limited.lines(), 'Other change (for example a comment)')).toBe(21);
  });

  it('stops the refresh when Jira rejects the credentials and keeps the changes for the next one', async () => {
    let rejected = false;
    const { sync, lines } = await setup((id) => {
      if (id === '202' && !rejected) {
        rejected = true;
        return 401;
      }
      return undefined;
    });
    await expect(sync.refresh()).rejects.toMatchObject({ kind: 'auth' });
    expect(lines()).toEqual([]);
    // The baseline did not move: the next refresh finds every change.
    await sync.refresh();
    expect(count(lines(), 'Comment by Bob: Please look')).toBe(20);
    expect(count(lines(), 'Other change (for example a comment)')).toBe(5);
  });
});
