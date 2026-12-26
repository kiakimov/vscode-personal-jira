import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { JiraPersonal } from '../../app/JiraPersonal';
import { containerCollectionId } from '../../core/collections';
import {
  addIssues,
  createContainer,
  dismissUpdates,
  markUpdatesRead,
  deleteContainer,
  membershipsOf,
  recordUpdates,
} from '../../core/personal';
import type { AuthService } from '../../jira/AuthService';
import { JiraClient } from '../../jira/JiraClient';
import { activate } from '../../extension';
import { JiraPanel } from '../../providers/JiraPanel';
import {
  NavigationTree,
  NOTIFICATIONS_URI,
  NotificationsDecoration,
  type NavNode,
} from '../../providers/NavigationTree';
import type { HostToWebview, WebviewToHost } from '../../shared/protocol';
import { FakeJira } from '../fakes/fakeJira';

const SITE = 'https://example.atlassian.net';

interface FakePanel {
  posted: HostToWebview[];
  html: string;
}

function installPanelMock(): FakePanel {
  const state: FakePanel = { posted: [], html: '' };
  vi.mocked(vscode.window.createWebviewPanel).mockImplementation(() => {
    const webview = {
      cspSource: 'vscode-resource:',
      asWebviewUri: (uri: { fsPath: string }) => uri.fsPath,
      postMessage: vi.fn((message: HostToWebview) => {
        state.posted.push(message);
        return Promise.resolve(true);
      }),
      onDidReceiveMessage: vi.fn(() => ({ dispose: vi.fn() })),
      set html(value: string) {
        state.html = value;
      },
      get html() {
        return state.html;
      },
    };
    return {
      webview,
      visible: true,
      title: '',
      reveal: vi.fn(),
      onDidDispose: vi.fn(),
      dispose: vi.fn(),
    } as never;
  });
  return state;
}

async function startApp(
  settings: { maxIssues: number; selectionToolbar?: boolean; listFontSize?: number } = {
    maxIssues: 100,
  }
) {
  const jira = new FakeJira([
    { id: '101', key: 'ALPHA-1', summary: 'One', assignee: 'acc-me', priority: 'Medium' },
    { id: '102', key: 'ALPHA-2', summary: 'Two', assignee: 'acc-me' },
  ]);
  const client = new JiraClient(jira.transport);
  const auth = {
    restore: async () => ({
      connection: {
        siteUrl: SITE,
        email: 'me@example.com',
        accountId: 'acc-me',
        displayName: 'Me Example',
      },
      client,
    }),
  } as unknown as AuthService;
  const app = new JiraPersonal(
    auth,
    mkdtempSync(path.join(tmpdir(), 'jira-personal-views-')),
    () => settings
  );
  await app.start();
  await app.refresh(false);
  return { app, jira };
}

let apps: JiraPersonal[] = [];

beforeEach(() => {
  vi.mocked(vscode.env.openExternal).mockClear();
  (vscode.window as unknown as { setStatusBarMessage: unknown }).setStatusBarMessage = vi.fn();
});

afterEach(() => {
  apps.forEach((app) => app.store?.dispose());
  apps = [];
});

describe('JiraPanel', () => {
  it('hides the selection bar by default and follows the setting', async () => {
    const panelState = installPanelMock();
    const settings: { maxIssues: number; selectionToolbar?: boolean } = { maxIssues: 100 };
    const { app } = await startApp(settings);
    apps.push(app);
    const panel = new JiraPanel({ fsPath: '/ext' } as never, app);
    panel.show('inbox');
    const lastPayload = () => {
      const last = panelState.posted.filter((message) => message.type === 'collection').at(-1);
      return last?.type === 'collection' ? last.payload : undefined;
    };
    expect(lastPayload()?.selectionToolbar).toBe(false);
    settings.selectionToolbar = true;
    app.settingsChanged();
    expect(lastPayload()?.selectionToolbar).toBe(true);
  });

  it('sends the list font size only when the setting is set', async () => {
    const panelState = installPanelMock();
    const settings: { maxIssues: number; listFontSize?: number } = { maxIssues: 100 };
    const { app } = await startApp(settings);
    apps.push(app);
    const panel = new JiraPanel({ fsPath: '/ext' } as never, app);
    panel.show('inbox');
    const lastPayload = () => {
      const last = panelState.posted.filter((message) => message.type === 'collection').at(-1);
      return last?.type === 'collection' ? last.payload : undefined;
    };
    expect(lastPayload()?.listFontSize).toBeUndefined();
    settings.listFontSize = 16;
    app.settingsChanged();
    expect(lastPayload()?.listFontSize).toBe(16);
  });

  it('applies personal changes and never sends Jira writes', async () => {
    const panelState = installPanelMock();
    const { app, jira } = await startApp();
    apps.push(app);
    const panel = new JiraPanel({ fsPath: '/ext' } as never, app);
    const receive = (message: WebviewToHost) =>
      (panel as unknown as { receive: (m: WebviewToHost) => Promise<void> }).receive(message);
    const list = await app.mutate('Create list', (doc) =>
      createContainer(doc, { kind: 'list', name: 'Today', parentId: null })
    );
    const other = await app.mutate('Create list', (doc) =>
      createContainer(doc, { kind: 'list', name: 'Later', parentId: null })
    );

    panel.show(containerCollectionId(list!));
    expect(panelState.html).toContain("default-src 'none'");
    expect(panelState.html).not.toContain('unsafe-inline');

    await receive({
      type: 'add',
      issueIds: ['101', '102'],
      toContainerId: list!,
      beforeIssueId: null,
    });
    await receive({ type: 'reorder', containerId: list!, issueIds: ['102'], beforeIssueId: '101' });
    await receive({ type: 'setMeta', issueIds: ['101'], patch: { personalPriority: 'P0' } });
    await receive({
      type: 'move',
      issueIds: ['101'],
      fromContainerId: list!,
      toContainerId: other!,
      beforeIssueId: null,
    });

    const doc = app.store!.personal.current;
    expect(membershipsOf(doc, list!).map((item) => item.issueId)).toEqual(['102']);
    expect(membershipsOf(doc, other!).map((item) => item.issueId)).toEqual(['101']);
    expect(doc.meta['101'].personalPriority).toBe('P0');

    await receive({ type: 'undo' });
    expect(membershipsOf(app.store!.personal.current, list!).map((item) => item.issueId)).toEqual([
      '102',
      '101',
    ]);

    await receive({ type: 'setMeta', issueIds: ['101'], patch: { personalPriority: null } });
    expect(app.store!.personal.current.meta['101']).toBeUndefined();

    const last = panelState.posted.filter((message) => message.type === 'collection').at(-1);
    expect(last?.type === 'collection' && last.payload.canUndo).toBe(true);
    expect(jira.writeRequests()).toEqual([]);
  });

  it('opens only safe external links', async () => {
    installPanelMock();
    const { app } = await startApp();
    apps.push(app);
    const panel = new JiraPanel({ fsPath: '/ext' } as never, app);
    const receive = (message: WebviewToHost) =>
      (panel as unknown as { receive: (m: WebviewToHost) => Promise<void> }).receive(message);
    panel.show('inbox');

    await receive({ type: 'openLink', href: 'javascript:alert(1)' });
    await receive({ type: 'openLink', href: 'command:workbench.action.terminal.new' });
    expect(vscode.env.openExternal).not.toHaveBeenCalled();

    await receive({ type: 'openLink', href: 'https://example.com/page' });
    expect(vscode.env.openExternal).toHaveBeenCalledTimes(1);
  });

  it('opens list intersections, adds by name and loads details on demand', async () => {
    const panelState = installPanelMock();
    const { app } = await startApp();
    apps.push(app);
    const panel = new JiraPanel({ fsPath: '/ext' } as never, app);
    const receive = (message: WebviewToHost) =>
      (panel as unknown as { receive: (m: WebviewToHost) => Promise<void> }).receive(message);
    panel.show('inbox');
    await receive({ type: 'addToListByName', issueIds: ['101', '102'], name: 'Backend' });
    await receive({ type: 'addToListByName', issueIds: ['101'], name: 'urgent' });
    const doc = app.store!.personal.current;
    const backend = doc.containers.find((item) => item.name === 'Backend')!.id;
    const urgent = doc.containers.find((item) => item.name === 'urgent')!.id;
    await receive({ type: 'addToListByName', issueIds: ['102'], name: 'BACKEND' });
    expect(app.store!.personal.current.containers).toHaveLength(2);

    await receive({ type: 'openLists', containerIds: [backend] });
    let collection = panelState.posted.filter((message) => message.type === 'collection').at(-1);
    expect(collection?.type === 'collection' && collection.payload.kind).toBe('list');
    expect(collection?.type === 'collection' && collection.payload.listFacets).toEqual([
      { containerId: urgent, path: 'urgent', count: 1 },
    ]);

    await receive({ type: 'openLists', containerIds: [backend, urgent] });
    collection = panelState.posted.filter((message) => message.type === 'collection').at(-1);
    expect(collection?.type === 'collection' && collection.payload.kind).toBe('lists');
    expect(
      collection?.type === 'collection' && collection.payload.rows.map((row) => row.issue.id)
    ).toEqual(['101']);

    // R3: deleting one list of the intersection shows the remaining list.
    await app.mutate('Delete', (current) => deleteContainer(current, urgent));
    collection = panelState.posted.filter((message) => message.type === 'collection').at(-1);
    expect(collection?.type === 'collection' && collection.payload.id).toBe(`container:${backend}`);
    expect(collection?.type === 'collection' && collection.payload.kind).toBe('list');

    await receive({ type: 'loadDetails', issueId: '101' });
    const details = panelState.posted.find((message) => message.type === 'details');
    expect(details?.type === 'details' && details.details.url).toBe(`${SITE}/browse/ALPHA-1`);
  });
});

describe('JiraPanel selection on a new page', () => {
  it('selects the issue after the new page is ready', async () => {
    const panelState = installPanelMock();
    const { app } = await startApp();
    apps.push(app);
    const panel = new JiraPanel({ fsPath: '/ext' } as never, app);
    const receive = (message: WebviewToHost) =>
      (panel as unknown as { receive: (m: WebviewToHost) => Promise<void> }).receive(message);
    panel.show('inbox', '101');
    expect(panelState.posted.some((message) => message.type === 'selectIssue')).toBe(false);
    await receive({ type: 'ready' });
    expect(panelState.posted.filter((message) => message.type === 'selectIssue')).toEqual([
      { type: 'selectIssue', issueId: '101' },
    ]);
  });
});

describe('JiraPanel and read state of updates', () => {
  it('reads an update when its details open and restores unread on request', async () => {
    installPanelMock();
    const { app } = await startApp();
    apps.push(app);
    const panel = new JiraPanel({ fsPath: '/ext' } as never, app);
    const receive = (message: WebviewToHost) =>
      (panel as unknown as { receive: (m: WebviewToHost) => Promise<void> }).receive(message);
    panel.show('updated');
    await app.mutate(undefined, (doc) =>
      recordUpdates(doc, {
        '101': [{ id: 'c1', at: '2026-12-22T10:00:00Z', field: 'status', from: 'A', to: 'B' }],
      })
    );
    expect(app.store!.personal.current.updates['101'].unread).toBe(true);

    await receive({ type: 'loadDetails', issueId: '101' });
    expect(app.store!.personal.current.updates['101'].unread).toBe(false);

    await receive({ type: 'markUpdatesRead', issueIds: ['101'], read: false });
    expect(app.store!.personal.current.updates['101'].unread).toBe(true);

    await receive({ type: 'dismissUpdates', issueIds: ['101'] });
    expect(app.store!.personal.current.updates['101']).toBeUndefined();
  });
});

describe('JiraPanel after an account change (R1)', () => {
  it('resets the page and drops late answers of the previous account', async () => {
    const panelState = installPanelMock();
    const jira = new FakeJira([{ id: '101', key: 'ALPHA-1', summary: 'One', assignee: 'acc-me' }]);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const transport: typeof jira.transport = async (request) => {
      if (request.path.startsWith('/rest/api/3/issue/101')) {
        await gate;
      }
      return jira.transport(request);
    };
    const client = new JiraClient(transport);
    const auth = {
      restore: async () => ({
        connection: {
          siteUrl: SITE,
          email: 'me@example.com',
          accountId: 'acc-me',
          displayName: 'Me',
        },
        client,
      }),
      signOut: vi.fn(async () => undefined),
    } as unknown as AuthService;
    const app = new JiraPersonal(
      auth,
      mkdtempSync(path.join(tmpdir(), 'jira-personal-r1-')),
      () => ({ maxIssues: 100 })
    );
    apps.push(app);
    await app.start();
    await app.refresh(false);
    const panel = new JiraPanel({ fsPath: '/ext' } as never, app);
    const receive = (message: WebviewToHost) =>
      (panel as unknown as { receive: (m: WebviewToHost) => Promise<void> }).receive(message);
    panel.show('inbox');
    const profileBefore = panelState.html.match(/data-profile="([^"]+)"/)?.[1];

    const pending = receive({ type: 'loadDetails', issueId: '101' });
    await app.signOut();
    release();
    await pending;

    expect(panelState.posted.some((message) => message.type === 'details')).toBe(false);
    expect(panelState.html).toContain('data-profile="signed-out"');
    expect(profileBefore).not.toBe('signed-out');
    const last = panelState.posted.filter((message) => message.type === 'collection').at(-1);
    expect(last?.type === 'collection' && last.payload.signedIn).toBe(false);
  });
});

describe('showStorage command', () => {
  it('copies the storage path', async () => {
    const storage = mkdtempSync(path.join(tmpdir(), 'jira-personal-storage-'));
    const handlers = new Map<string, () => Promise<void>>();
    vi.mocked(vscode.commands.registerCommand).mockImplementation(((
      command: string,
      handler: () => Promise<void>
    ) => {
      handlers.set(command, handler);
      return { dispose: vi.fn() };
    }) as never);
    (vscode.window as unknown as { createTreeView: unknown }).createTreeView = vi.fn(() => ({
      visible: false,
      dispose: vi.fn(),
      onDidChangeVisibility: vi.fn(() => ({ dispose: vi.fn() })),
    }));
    const context = {
      subscriptions: [] as Array<{ dispose(): void }>,
      extensionUri: { fsPath: '/ext' },
      globalStorageUri: { fsPath: storage },
      secrets: { get: vi.fn(async () => undefined), store: vi.fn(), delete: vi.fn() },
    };
    await activate(context as never);
    vi.mocked(vscode.window.showInformationMessage).mockResolvedValueOnce('Copy path' as never);
    await handlers.get('jiraPersonal.showStorage')!();
    expect(vscode.env.clipboard.writeText).toHaveBeenCalledWith(storage);
    context.subscriptions.forEach((item) => item.dispose());
  });
});

describe('NavigationTree', () => {
  function transfer(nodes: NavNode[]) {
    return { get: () => ({ value: nodes }), set: vi.fn() } as unknown as vscode.DataTransfer;
  }

  it('shows sections and moves issues between lists by drag and drop', async () => {
    const { app } = await startApp();
    apps.push(app);
    const tree = new NavigationTree(app);
    const today = (await app.mutate('Create', (doc) =>
      createContainer(doc, { kind: 'list', name: 'Today', parentId: null })
    ))!;
    const later = (await app.mutate('Create', (doc) =>
      createContainer(doc, { kind: 'list', name: 'Later', parentId: null })
    ))!;
    const smart = (await app.mutate('Create', (doc) =>
      createContainer(doc, { kind: 'smart', name: 'Hot', parentId: null })
    ))!;
    await app.mutate('Add', (doc) => addIssues(doc, today, ['101'], null));

    expect(
      tree
        .getChildren()
        .map((node) => (node.type === 'builtin' || node.type === 'section' ? node.id : ''))
    ).toEqual(['inbox', 'updated', 'assigned', 'all', 'favorites', 'search', 'folders', 'smart']);
    expect(tree.getTreeItem({ type: 'builtin', id: 'inbox' }).description).toBe('1');

    const issueNode: NavNode = { type: 'issue', issueId: '101', containerId: today };
    await tree.handleDrop({ type: 'container', id: smart }, transfer([issueNode]));
    expect(membershipsOf(app.store!.personal.current, today).map((item) => item.issueId)).toEqual([
      '101',
    ]);

    await tree.handleDrop({ type: 'container', id: later }, transfer([issueNode]));
    expect(membershipsOf(app.store!.personal.current, later).map((item) => item.issueId)).toEqual([
      '101',
    ]);
    expect(membershipsOf(app.store!.personal.current, today)).toEqual([]);
    // The tree reads the new version of the data, not stale indexes.
    expect(tree.getChildren({ type: 'container', id: later })).toEqual([
      { type: 'issue', issueId: '101', containerId: later },
    ]);
    expect(tree.getChildren({ type: 'container', id: today })).toEqual([]);
    expect(tree.getTreeItem({ type: 'container', id: later }).description).toBe('1');
    expect(tree.getTreeItem({ type: 'container', id: today }).description).toBe('0');
  });

  it('counts and emphasizes only unread issues in Notifications', async () => {
    const { app } = await startApp();
    apps.push(app);
    const tree = new NavigationTree(app);
    const decoration = new NotificationsDecoration(app);
    const node: NavNode = { type: 'builtin', id: 'updated' };
    const icon = () => (tree.getTreeItem(node).iconPath as vscode.ThemeIcon).id;
    const description = () => tree.getTreeItem(node).description;
    expect(tree.getTreeItem(node).resourceUri).toBe(NOTIFICATIONS_URI);
    expect(decoration.provideFileDecoration(NOTIFICATIONS_URI)).toBeUndefined();
    expect(icon()).toBe('bell');
    expect(description()).toBeUndefined();

    // Two changes of one issue and one change of another count as two issues.
    const change = (id: string) => ({
      id,
      at: '2026-12-21T10:00:00.000Z',
      field: 'status',
      from: 'A',
      to: 'B',
    });
    await app.mutate(undefined, (doc) =>
      recordUpdates(doc, { '101': [change('h:1:0'), change('h:1:1')], '102': [change('h:2:0')] })
    );
    expect(description()).toBe('2');
    expect(decoration.provideFileDecoration(NOTIFICATIONS_URI)?.color).toEqual(
      new vscode.ThemeColor('list.highlightForeground')
    );
    expect(icon()).toBe('bell-dot');

    // A read issue no longer counts, but it stays listed until it is dismissed.
    await app.mutate(undefined, (doc) => markUpdatesRead(doc, ['101'], true));
    expect(description()).toBe('1');
    expect(app.builder()!.count('updated')).toBe(2);

    await app.mutate(undefined, (doc) => markUpdatesRead(doc, ['102'], true));
    expect(description()).toBeUndefined();
    expect(decoration.provideFileDecoration(NOTIFICATIONS_URI)).toBeUndefined();
    expect(icon()).toBe('bell');
    expect(app.builder()!.count('updated')).toBe(2);

    // A new change makes the issue unread again.
    await app.mutate(undefined, (doc) => recordUpdates(doc, { '102': [change('h:2:1')] }));
    expect(description()).toBe('1');
    await app.mutate(undefined, (doc) => dismissUpdates(doc, ['101', '102']));
    expect(description()).toBeUndefined();
    expect(decoration.provideFileDecoration(NOTIFICATIONS_URI)).toBeUndefined();
    decoration.dispose();
  });
});
