/**
 * Jira Personal extension entry point.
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
  addIssues,
  childrenOf,
  createContainer,
  deleteContainer,
  deleteTag,
  getContainer,
  moveContainer,
  placementCount,
  removeIssues,
  renameContainer,
  renameTag,
  setMeta,
  setNoteTag,
  setNoteTags,
  subtreeIds,
  deletionFingerprint,
  PersonalOperationError,
  updateSmartList,
} from './core/personal';
import { AuthService } from './jira/AuthService';
import { parseQuery } from './jira/query';
import { JiraPanel } from './providers/JiraPanel';
import { NavigationTree, type NavNode } from './providers/NavigationTree';
import { openLink } from './providers/browser';
import { pickContainer, pickPlacementTarget } from './providers/pickers';
import { PERSONAL_PRIORITIES, type CollectionId, type ContainerKind } from './shared/types';

/** Reads the extension settings. */
function settings() {
  const config = vscode.workspace.getConfiguration('jiraPersonal');
  return {
    // Clamped to one day: larger values overflow the Node.js timer range.
    refreshMinutes: Math.min(1440, Math.max(0, config.get<number>('refreshIntervalMinutes', 5))),
    maxIssues: Math.min(5000, Math.max(50, config.get<number>('maxIssuesPerQuery', 1000))),
  };
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const storageRoot = context.globalStorageUri.fsPath;
  const auth = new AuthService(context.secrets, storageRoot);
  const app = new JiraPersonal(auth, storageRoot, () => ({ maxIssues: settings().maxIssues }));
  const panel = new JiraPanel(context.extensionUri, app);
  const tree = new NavigationTree(app);
  const treeView = vscode.window.createTreeView('jiraPersonal.navigation', {
    treeDataProvider: tree,
    dragAndDropController: tree,
    canSelectMany: true,
    showCollapseAll: true,
  });
  context.subscriptions.push(app, panel, tree, treeView);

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
        'Jira Personal: Smart lists stay in the Smart lists section.'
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
          ? `Jira Personal: ${parsed.message}`
          : 'Jira Personal: Enter issue keys or a link. Use Search Jira for text and JQL.'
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
          `Jira Personal: Not found or not accessible: ${result.missing.join(', ')}`
        );
      }
      const to = target;
      if (result.ids.length) {
        await app.mutate('Add to list', (current) => addIssues(current, to, result.ids, null));
      }
    } catch (error) {
      void vscode.window.showWarningMessage(
        `Jira Personal: ${error instanceof Error ? error.message : 'Loading failed.'}`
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
  register('jiraPersonal.addTag', async (node?: NavNode, selected?: readonly NavNode[]) => {
    const ids = issueNodes(node, selected).map((item) => item.issueId);
    const tags = (app.builder()?.groupingTags() ?? []).map((facet) => facet.tag);
    const picked = await vscode.window.showQuickPick(
      [...tags.map((tag) => ({ label: tag })), { label: '$(add) New tag…' }],
      { title: 'Add a personal tag' }
    );
    let tag = picked?.label;
    if (tag === '$(add) New tag…') {
      tag = await vscode.window.showInputBox({ title: 'New personal tag' });
    }
    const name = tag?.trim();
    if (name) {
      await app.mutate(undefined, (current) => {
        for (const id of ids) {
          setMeta(current, [id], { tags: [...(current.meta[id]?.tags ?? []), name] });
        }
      });
    }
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

  register('jiraPersonal.renameTag', async (node?: NavNode) => {
    if (node?.type !== 'tag') {
      return;
    }
    const name = await vscode.window.showInputBox({
      title: 'Rename tag on all issues',
      value: node.tag,
    });
    if (name !== undefined && name.trim() && name.trim() !== node.tag) {
      await app.mutate(undefined, (current) => renameTag(current, node.tag, name));
    }
  });
  register('jiraPersonal.deleteTag', async (node?: NavNode) => {
    if (node?.type !== 'tag') {
      return;
    }
    const count = app.builder()?.taggedIds([node.tag]).length ?? 0;
    const choice = await vscode.window.showWarningMessage(
      `Remove the tag "${node.tag}" from ${count} issue${count === 1 ? '' : 's'}?`,
      { modal: true, detail: 'Only the personal tag is removed. Jira is not changed.' },
      'Remove tag'
    );
    if (choice === 'Remove tag') {
      await app.mutate(undefined, (current) => deleteTag(current, node.tag));
    }
  });
  register('jiraPersonal.markNoteTag', async (node?: NavNode) => {
    if (node?.type === 'tag') {
      await app.mutate(undefined, (current) => setNoteTag(current, node.tag, true));
    }
  });
  register('jiraPersonal.manageNoteTags', async () => {
    const doc = app.store?.personal.current;
    if (!doc) {
      return;
    }
    const all = new Set<string>(doc.settings.noteTags);
    Object.values(doc.meta).forEach((meta) => meta.tags?.forEach((tag) => all.add(tag)));
    const picked = await vscode.window.showQuickPick(
      [...all]
        .sort((a, b) => a.localeCompare(b))
        .map((tag) => ({ label: tag, picked: doc.settings.noteTags.includes(tag) })),
      {
        title: 'Note tags (not used for grouping)',
        canPickMany: true,
        placeHolder:
          'Checked tags work as short notes and are hidden from tag navigation and filters',
      }
    );
    if (picked) {
      const notes = picked.map((item) => item.label);
      await app.mutate(undefined, (current) => setNoteTags(current, notes));
    }
  });

  register('jiraPersonal.setAssignedJql', async () => {
    const doc = app.store?.personal.current;
    if (!doc) {
      return;
    }
    const jql = await vscode.window.showInputBox({
      title: 'JQL of "Assigned to me" and Inbox',
      value: doc.settings.inboxJql,
      prompt: `Default: ${DEFAULT_INBOX_JQL}`,
    });
    if (jql !== undefined) {
      await app.mutate(undefined, (current) => {
        current.settings.inboxJql = jql.trim() || DEFAULT_INBOX_JQL;
      });
      void app.refresh();
    }
  });

  register('jiraPersonal.showStorage', async () => {
    const directory = app.store?.directory ?? storageRoot;
    const remote = vscode.env.remoteName ? ` on the remote host (${vscode.env.remoteName})` : '';
    const choice = await vscode.window.showInformationMessage(
      `Jira Personal data${remote}: ${directory}. Back up personal.json to keep your folders, lists and personal data.`,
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

  // Refresh on a timer while a view is visible. Runs never overlap.
  let timer: NodeJS.Timeout | undefined;
  const schedule = () => {
    if (timer) {
      clearInterval(timer);
    }
    const minutes = settings().refreshMinutes;
    timer =
      minutes > 0
        ? setInterval(() => {
            if ((panel.visible || treeView.visible) && app.sync && !app.sync.busy) {
              void app.refresh(false);
            }
          }, minutes * 60_000)
        : undefined;
  };
  schedule();
  context.subscriptions.push(
    { dispose: () => timer && clearInterval(timer) },
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('jiraPersonal')) {
        schedule();
      }
    })
  );

  await app.start();
}

export function deactivate(): void {
  // Disposables registered in activate() clean up.
}
