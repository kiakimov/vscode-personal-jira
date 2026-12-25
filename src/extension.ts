/**
 * Personal Jira extension entry point.
 *
 * The extension reads Jira and stores personal organization data in the
 * extension's global storage of the host that runs it. It never writes to
 * Jira and never creates files in the workspace.
 */
import * as vscode from 'vscode';
import { JiraPersonal } from './app/JiraPersonal';
import { collectionContainerId, containerCollectionId } from './core/collections';
import {
  DEFAULT_INBOX_JQL,
  DEFAULT_INVOLVED_JQL,
  addIssues,
  childrenOf,
  createContainer,
  deleteContainer,
  getContainer,
  moveContainer,
  placementCount,
  removeIssues,
  renameContainer,
  setMeta,
  subtreeIds,
  deletionFingerprint,
  PersonalOperationError,
  unreadUpdateCount,
  updateSmartList,
} from './core/personal';
import { AuthService } from './jira/AuthService';
import { parseQuery } from './jira/query';
import { JiraPanel } from './providers/JiraPanel';
import { NavigationTree, NotificationsDecoration, type NavNode } from './providers/NavigationTree';
import { openLink } from './providers/browser';
import { NotificationPopups } from './providers/NotificationPopups';
import { pickContainer, pickPlacementTarget } from './providers/pickers';
import { PERSONAL_PRIORITIES, type CollectionId, type ContainerKind } from './shared/types';

/** Reads the extension settings. */
function settings() {
  const config = vscode.workspace.getConfiguration('jiraPersonal');
  return {
    // Clamped to one day: larger values overflow the Node.js timer range.
    refreshMinutes: Math.min(1440, Math.max(0, config.get<number>('refreshIntervalMinutes', 5))),
    maxIssues: Math.min(5000, Math.max(50, config.get<number>('maxIssuesPerQuery', 1000))),
    updatesEnabled: config.get<boolean>('notifications.enabled', true),
    showPopups: config.get<boolean>('notifications.showPopups', true),
    selectionToolbar: config.get<boolean>('showSelectionToolbar', false),
    listFontSize: listFontSize(config.get<number | null>('listFontSize', null)),
  };
}

/**
 * Font size of the Table and Compact views, clamped to the range of the setting.
 *
 * @param value Setting value; null or not a number means the VS Code UI font size.
 * @returns     Size in pixels, or undefined for the default size.
 */
function listFontSize(value: number | null): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  return Math.min(24, Math.max(8, value));
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const storageRoot = context.globalStorageUri.fsPath;
  const auth = new AuthService(context.secrets, storageRoot);
  const app = new JiraPersonal(auth, storageRoot, settings);
  const panel = new JiraPanel(context.extensionUri, app);
  const tree = new NavigationTree(app);
  const decoration = new NotificationsDecoration(app);
  context.subscriptions.push(decoration, vscode.window.registerFileDecorationProvider(decoration));
  const treeView = vscode.window.createTreeView('jiraPersonal.navigation', {
    treeDataProvider: tree,
    dragAndDropController: tree,
    canSelectMany: true,
    showCollapseAll: true,
  });
  context.subscriptions.push(app, panel, tree, treeView);

  // The activity bar badge shows how many issues changed since you looked.
  // Like unread email: only changes that you have not read yet count.
  const updateBadge = () => {
    const doc = app.store?.personal.current;
    const count = doc && app.updatesEnabled ? unreadUpdateCount(doc) : 0;
    treeView.badge = count
      ? {
          value: count,
          tooltip: `${count} unread Jira change${count === 1 ? '' : 's'} in Notifications`,
        }
      : undefined;
  };
  context.subscriptions.push(app.onDidChange(updateBadge));

  // Pop-ups for new notifications, in the focused window only.
  const popups = new NotificationPopups({
    app,
    popupsEnabled: () => settings().showPopups,
    focused: () => vscode.window.state.focused,
    show: (text, action) => vscode.window.showInformationMessage(text, action),
    open: (issueId) => panel.show('updated', issueId),
  });
  context.subscriptions.push(app.onDidChange(() => popups.update()));

  const register = (command: string, handler: (...args: never[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(command, handler));

  /** Container of a tree node, or of the editor tab when the command has no node. */
  const containerOf = (node?: NavNode): string | undefined => {
    if (node?.type === 'container') {
      return node.id;
    }
    if (node?.type === 'issue') {
      return node.containerId;
    }
    return node ? undefined : collectionContainerId(panel.current);
  };

  /** Issue nodes of a tree command (the clicked node and the selection). */
  const issueNodes = (node?: NavNode, selected?: readonly NavNode[]) =>
    (selected?.length ? selected : node ? [node] : []).filter(
      (item): item is Extract<NavNode, { type: 'issue' }> => item.type === 'issue'
    );

  register('jiraPersonal.signIn', () => app.signIn());
  register('jiraPersonal.signOut', async () => {
    const choice = await vscode.window.showWarningMessage(
      'Sign out of Jira? Your folders, lists and personal data stay on this host.',
      { modal: true },
      'Sign out'
    );
    if (choice === 'Sign out') {
      await app.signOut();
    }
  });
  register('jiraPersonal.refresh', () => app.refresh());
  register('jiraPersonal.undo', () => app.undo());
  register('jiraPersonal.open', () => panel.show(panel.current));
  register('jiraPersonal.openCollection', (collectionId: CollectionId, issueId?: string) =>
    panel.show(collectionId, issueId)
  );
  register('jiraPersonal.search', () => panel.show('search'));

  const createIn = async (kind: ContainerKind, node?: NavNode) => {
    const doc = app.store?.personal.current;
    if (!doc) {
      return;
    }
    let parentId: string | null = null;
    if (node?.type === 'container' && kind !== 'smart') {
      const container = getContainer(doc, node.id);
      parentId = container.kind === 'folder' ? container.id : container.parentId;
    }
    const label = { folder: 'folder', list: 'list', smart: 'smart list' }[kind];
    const name = await vscode.window.showInputBox({
      title: `New ${label}`,
      prompt: `Name of the ${label}`,
    });
    if (!name?.trim()) {
      return;
    }
    let jql: string | undefined;
    if (kind === 'smart') {
      jql = await vscode.window.showInputBox({
        title: `New smart list "${name}"`,
        prompt: 'JQL. Leave empty to use only local conditions over the issues you already have.',
        placeHolder: 'project = ABC AND statusCategory != Done ORDER BY priority DESC',
      });
      if (jql === undefined) {
        return;
      }
    }
    const id = await app.mutate(`Create ${label}`, (current) =>
      createContainer(current, { kind, name, parentId, jql })
    );
    if (id) {
      panel.show(containerCollectionId(id));
      if (kind === 'smart' && jql) {
        void app.refresh();
      }
    }
  };
  register('jiraPersonal.newFolder', (node?: NavNode) => createIn('folder', node));
  register('jiraPersonal.newList', (node?: NavNode) => createIn('list', node));
  register('jiraPersonal.newSmartList', () => createIn('smart'));

  register('jiraPersonal.rename', async (node?: NavNode) => {
    const doc = app.store?.personal.current;
    const id = containerOf(node);
    if (!doc || !id) {
      return;
    }
    const name = await vscode.window.showInputBox({
      title: 'Rename',
      value: getContainer(doc, id).name,
    });
    if (name !== undefined) {
      await app.mutate('Rename', (current) => renameContainer(current, id, name));
    }
  });

  register('jiraPersonal.delete', async (node?: NavNode) => {
    const doc = app.store?.personal.current;
    const id = containerOf(node);
    if (!doc || !id) {
      return;
    }
    const container = getContainer(doc, id);
    const nested = subtreeIds(doc, id).length - 1;
    const count = placementCount(doc, id);
    const detail = [
      `${count} issue placement${count === 1 ? '' : 's'} will be removed from this ${container.kind === 'folder' ? 'folder' : 'list'}${nested ? ` and its ${nested} nested folders and lists` : ''}.`,
      'Jira issues are not changed. Placements in other lists stay.',
    ].join('\n');
    const options = count > 0 ? ['Move contents and delete…', 'Delete'] : ['Delete'];
    const choice = await vscode.window.showWarningMessage(
      `Delete "${container.name}"?`,
      { modal: true, detail },
      ...options
    );
    // The confirmation covers what the user saw. If another window changed the
    // contents meanwhile, the delete is refused and has to be confirmed again.
    const confirmed = deletionFingerprint(doc, id);
    const deleteConfirmed = (moveTo?: string) =>
      app.mutate('Delete', (current) => {
        if (deletionFingerprint(current, id) !== confirmed) {
          throw new PersonalOperationError(
            `"${container.name}" changed in another window. Delete it again to confirm the new contents.`
          );
        }
        deleteContainer(current, id, moveTo);
      });
    if (choice === 'Delete') {
      await deleteConfirmed();
    } else if (choice === 'Move contents and delete…') {
      const target = await pickContainer(
        app,
        `Move the contents of "${container.name}" to…`,
        subtreeIds(doc, id),
        false
      );
      if (target) {
        await deleteConfirmed(target);
      }
    }
  });

  register('jiraPersonal.moveContainerTo', async (node?: NavNode) => {
    const doc = app.store?.personal.current;
    const id = containerOf(node);
    if (!doc || !id) {
      return;
    }
    if (getContainer(doc, id).kind === 'smart') {
      void vscode.window.showInformationMessage(
        'Personal Jira: Smart lists stay in the Smart lists section.'
      );
      return;
    }
    const excluded = new Set(subtreeIds(doc, id));
    const folders = (app.builder()?.containerInfos() ?? []).filter(
      (info) => info.kind === 'folder' && !excluded.has(info.id)
    );
    const choice = await vscode.window.showQuickPick(
      [
        { id: null as string | null, label: 'My folders (top level)' },
        ...folders.map((info) => ({ id: info.id as string | null, label: info.path })),
      ],
      { title: 'Move to folder' }
    );
    if (choice) {
      await app.mutate('Move folder or list', (current) =>
        moveContainer(current, id, choice.id, null)
      );
    }
  });

  const shiftContainer = async (node: NavNode | undefined, delta: -1 | 1) => {
    const doc = app.store?.personal.current;
    const id = containerOf(node);
    if (!doc || !id) {
      return;
    }
    const container = getContainer(doc, id);
    const siblings = childrenOf(doc, container.parentId).filter(
      (item) => (container.kind === 'smart') === (item.kind === 'smart')
    );
    const index = siblings.findIndex((item) => item.id === id);
    const target = index + delta;
    if (target < 0 || target >= siblings.length) {
      return;
    }
    const before = delta < 0 ? siblings[target].id : (siblings[target + 1]?.id ?? null);
    await app.mutate('Reorder folders', (current) =>
      moveContainer(current, id, container.parentId, before)
    );
  };
  register('jiraPersonal.moveUp', (node?: NavNode) => shiftContainer(node, -1));
  register('jiraPersonal.moveDown', (node?: NavNode) => shiftContainer(node, 1));

  register('jiraPersonal.editSmartList', async (node?: NavNode) => {
    const doc = app.store?.personal.current;
    const id = containerOf(node);
    if (!doc || !id || getContainer(doc, id).kind !== 'smart') {
      return;
    }
    const container = getContainer(doc, id);
    const filters = doc.views[containerCollectionId(id)]?.filters;
    const action = await vscode.window.showQuickPick(
      [
        { id: 'jql', label: 'Edit JQL', description: container.jql || '(all known issues)' },
        {
          id: 'save',
          label: 'Use the current tab filters as local conditions',
          description: 'Personal conditions stay local and never go to Jira',
        },
        {
          id: 'clear',
          label: 'Clear local conditions',
          description: container.localFilter ? 'Conditions are set' : 'No conditions',
        },
      ],
      { title: `Smart list "${container.name}"` }
    );
    if (action?.id === 'jql') {
      const jql = await vscode.window.showInputBox({
        title: 'Smart list JQL',
        value: container.jql,
        prompt: 'Leave empty to use only local conditions.',
      });
      if (jql !== undefined) {
        await app.mutate(undefined, (current) => updateSmartList(current, id, { jql }));
        void app.refresh();
      }
    } else if (action?.id === 'save') {
      await app.mutate(undefined, (current) => {
        updateSmartList(current, id, { localFilter: filters ?? {} });
        const view = current.views[containerCollectionId(id)];
        if (view) {
          view.filters = {};
        }
      });
    } else if (action?.id === 'clear') {
      await app.mutate(undefined, (current) => {
        delete getContainer(current, id).localFilter;
      });
    }
  });

  register('jiraPersonal.addIssue', async (node?: NavNode) => {
    const sync = app.sync;
    const session = app.session;
    if (!sync || !session) {
      return;
    }
    const input = await vscode.window.showInputBox({
      title: 'Add Jira issues',
      prompt: 'Issue keys or a link to an issue on your Jira site',
      placeHolder: 'ABC-123 DEF-45',
    });
    if (!input) {
      return;
    }
    const parsed = parseQuery(input, session.connection.siteUrl);
    if (parsed.kind !== 'keys') {
      void vscode.window.showWarningMessage(
        parsed.kind === 'error'
          ? `Personal Jira: ${parsed.message}`
          : 'Personal Jira: Enter issue keys or a link. Use Search Jira for text and JQL.'
      );
      return;
    }
    let target = containerOf(node);
    const doc = app.store?.personal.current;
    if (target && doc && getContainer(doc, target).kind === 'smart') {
      target = undefined;
    }
    target ??= await pickContainer(app, 'Add to…');
    if (!target) {
      return;
    }
    try {
      const result = await sync.fetchIssues(parsed.keys);
      if (result.missing.length) {
        void vscode.window.showWarningMessage(
          `Personal Jira: Not found or not accessible: ${result.missing.join(', ')}`
        );
      }
      const to = target;
      if (result.ids.length) {
        await app.mutate('Add to list', (current) => addIssues(current, to, result.ids, null));
      }
    } catch (error) {
      void vscode.window.showWarningMessage(
        `Personal Jira: ${error instanceof Error ? error.message : 'Loading failed.'}`
      );
    }
  });

  register('jiraPersonal.removeFromList', async (node?: NavNode, selected?: readonly NavNode[]) => {
    const nodes = issueNodes(node, selected);
    await app.mutate('Remove from list', (current) => {
      for (const item of nodes) {
        removeIssues(current, item.containerId, [item.issueId]);
      }
    });
  });
  register('jiraPersonal.moveIssueTo', (node?: NavNode, selected?: readonly NavNode[]) => {
    const nodes = issueNodes(node, selected);
    return pickPlacementTarget(
      app,
      'move',
      nodes.map((item) => item.issueId),
      undefined,
      nodes.map((item) => ({ issueId: item.issueId, containerId: item.containerId }))
    );
  });
  register('jiraPersonal.addIssueAlsoTo', (node?: NavNode, selected?: readonly NavNode[]) =>
    pickPlacementTarget(
      app,
      'add',
      issueNodes(node, selected).map((item) => item.issueId)
    )
  );
  register(
    'jiraPersonal.setPersonalPriority',
    async (node?: NavNode, selected?: readonly NavNode[]) => {
      const ids = issueNodes(node, selected).map((item) => item.issueId);
      const choice = await vscode.window.showQuickPick(
        [
          ...PERSONAL_PRIORITIES.map((value) => ({ label: value, value: value as string | null })),
          { label: 'No priority', value: null },
        ],
        { title: 'Personal priority (only for you)' }
      );
      if (choice) {
        await app.mutate(undefined, (current) =>
          setMeta(current, ids, { personalPriority: choice.value as never })
        );
      }
    }
  );
  register('jiraPersonal.toggleFavorite', async (node?: NavNode, selected?: readonly NavNode[]) => {
    const ids = issueNodes(node, selected).map((item) => item.issueId);
    const doc = app.store?.personal.current;
    const favorite = !ids.every((id) => doc?.meta[id]?.favorite);
    await app.mutate(undefined, (current) => setMeta(current, ids, { favorite }));
  });
  register('jiraPersonal.openInJira', async (node?: NavNode) => {
    if (node?.type !== 'issue') {
      return;
    }
    const issue = app.store?.cache.current.issues[node.issueId];
    const session = app.session;
    if (issue && session) {
      await openLink(
        `${session.connection.siteUrl}/browse/${encodeURIComponent(issue.key)}`,
        session.connection.siteUrl
      );
    }
  });

  register('jiraPersonal.setAssignedJql', async () => {
    const doc = app.store?.personal.current;
    if (!doc) {
      return;
    }
    const generation = app.generation;
    const jql = await vscode.window.showInputBox({
      title: 'JQL of "Assigned to me" and Inbox',
      value: doc.settings.inboxJql,
      prompt: `Default: ${DEFAULT_INBOX_JQL}`,
    });
    // The JQL belongs to the account it was shown for; another one may be signed in now.
    if (jql !== undefined && generation === app.generation) {
      await app.mutate(undefined, (current) => {
        current.settings.inboxJql = jql.trim() || DEFAULT_INBOX_JQL;
      });
      void app.refresh();
    }
  });

  register('jiraPersonal.setInvolvedJql', async () => {
    const doc = app.store?.personal.current;
    if (!doc) {
      return;
    }
    const generation = app.generation;
    const jql = await vscode.window.showInputBox({
      title: 'JQL of issues you are involved in (for Notifications)',
      value: doc.settings.involvedJql,
      prompt: `Leave empty to watch only the Inbox. Default: ${DEFAULT_INVOLVED_JQL}`,
    });
    if (jql !== undefined && generation === app.generation) {
      await app.mutate(undefined, (current) => {
        current.settings.involvedJql = jql.trim();
      });
      void app.refresh();
    }
  });

  register('jiraPersonal.showStorage', async () => {
    const directory = app.store?.directory ?? storageRoot;
    const remote = vscode.env.remoteName ? ` on the remote host (${vscode.env.remoteName})` : '';
    const choice = await vscode.window.showInformationMessage(
      `Personal Jira data${remote}: ${directory}. Back up personal.json to keep your folders, lists and personal data.`,
      'Copy path',
      ...(vscode.env.remoteName ? [] : ['Reveal'])
    );
    if (choice === 'Copy path') {
      await vscode.env.clipboard.writeText(directory);
    } else if (choice === 'Reveal') {
      await vscode.commands.executeCommand(
        'revealFileInOS',
        vscode.Uri.file(`${directory}/personal.json`)
      );
    }
  });

  // Refresh on a timer while a view is visible, or always while Notifications
  // are on, so they arrive with every view closed. Runs never overlap, and only
  // one window of the profile refreshes per interval.
  let timer: NodeJS.Timeout | undefined;
  const schedule = () => {
    if (timer) {
      clearInterval(timer);
    }
    const minutes = settings().refreshMinutes;
    timer =
      minutes > 0
        ? setInterval(() => {
            if (app.updatesEnabled || panel.visible || treeView.visible) {
              void app.refreshIfDue();
            }
          }, minutes * 60_000)
        : undefined;
  };
  schedule();

  // Showing the sidebar, for example with its Activity Bar icon, also shows the
  // editor tab: Notifications while there are unread changes, otherwise the
  // open tab as it is, or Inbox. The sidebar that VS Code restores at startup
  // opens nothing. VS Code reports the restored sidebar while the extension
  // starts, the same way as a click that activates the extension; only a hide
  // and a new show during the start are surely the user's, and they count once
  // the start is over.
  let started = false;
  let hiddenDuringStart = false;
  let shownDuringStart = false;
  const showTabForSidebar = () => {
    const doc = app.store?.personal.current;
    if (!doc) {
      return;
    }
    if (app.updatesEnabled && unreadUpdateCount(doc) > 0) {
      panel.show('updated', undefined, true);
    } else if (!panel.revealOpen()) {
      panel.show('inbox', undefined, true);
    }
  };

  context.subscriptions.push(
    { dispose: () => timer && clearInterval(timer) },
    // The extension starts with VS Code; a view opened later shows fresh data.
    treeView.onDidChangeVisibility((event) => {
      if (!event.visible) {
        hiddenDuringStart ||= !started;
        return;
      }
      void app.refreshIfDue();
      if (started) {
        showTabForSidebar();
      } else if (hiddenDuringStart) {
        shownDuringStart = true;
      }
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('jiraPersonal')) {
        schedule();
        app.settingsChanged();
      }
    })
  );

  await app.start();
  started = true;
  if (shownDuringStart && treeView.visible) {
    showTabForSidebar();
  }
}

export function deactivate(): void {
  // Disposables registered in activate() clean up.
}
