/**
 * Sidebar navigation tree.
 *
 * It shows the built-in collections, personal folders and lists with unique
 * issue counts, and smart lists. Folders, lists and issues can be dragged
 * inside the tree. Every drop changes only personal data.
 */
import * as vscode from 'vscode';
import type { JiraPersonal } from '../app/JiraPersonal';
import { containerCollectionId, smartQueryId } from '../core/collections';
import { getContainer, moveContainer, moveIssues, unreadUpdateCount } from '../core/personal';
import type { BuiltinCollectionId, Container } from '../shared/types';
import { summarizeUpdate } from '../shared/updates';

/** Resource of the Notifications item, so a file decoration can color its label. */
export const NOTIFICATIONS_URI = vscode.Uri.parse('jira-personal:/notifications');

/**
 * Number of issues with unread changes, like unread mail. Read entries stay in
 * Notifications until they are dismissed, but they do not count.
 */
export function unreadNotifications(app: JiraPersonal): number {
  const doc = app.store?.personal.current;
  return doc && app.updatesEnabled ? unreadUpdateCount(doc) : 0;
}

/**
 * Colors the Notifications label while it has unread entries, like an inbox
 * with new mail. Tree items cannot be bold; a decoration color is the stable
 * way to emphasize one.
 */
export class NotificationsDecoration implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChangeFileDecorations = this.emitter.event;
  private readonly subscription: vscode.Disposable;

  constructor(private readonly app: JiraPersonal) {
    this.subscription = app.onDidChange(() => this.emitter.fire(NOTIFICATIONS_URI));
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== NOTIFICATIONS_URI.scheme || uri.path !== NOTIFICATIONS_URI.path) {
      return undefined;
    }
    return unreadNotifications(this.app) > 0
      ? new vscode.FileDecoration(
          undefined,
          'Notifications has unread changes',
          new vscode.ThemeColor('list.highlightForeground')
        )
      : undefined;
  }

  dispose(): void {
    this.subscription.dispose();
    this.emitter.dispose();
  }
}

/** A node of the navigation tree. */
export type NavNode =
  | { type: 'builtin'; id: BuiltinCollectionId }
  | { type: 'section'; id: 'folders' | 'smart' }
  | { type: 'container'; id: string }
  | { type: 'issue'; issueId: string; containerId: string };

/** Drag-and-drop MIME type of tree nodes. */
const TREE_MIME = 'application/vnd.code.tree.jirapersonal.navigation';

/** Built-in collections and their icons. */
const BUILTINS: Array<{ id: BuiltinCollectionId; label: string; icon: string }> = [
  { id: 'inbox', label: 'Inbox', icon: 'inbox' },
  { id: 'updated', label: 'Notifications', icon: 'bell-dot' },
  { id: 'assigned', label: 'Assigned to me', icon: 'account' },
  { id: 'all', label: 'All my lists', icon: 'list-flat' },
  { id: 'favorites', label: 'Favorites', icon: 'star-full' },
  { id: 'search', label: 'Search Jira', icon: 'search' },
];

/** Tree data provider and drag-and-drop controller of the sidebar. */
export class NavigationTree
  implements vscode.TreeDataProvider<NavNode>, vscode.TreeDragAndDropController<NavNode>
{
  readonly dragMimeTypes = [TREE_MIME];
  readonly dropMimeTypes = [TREE_MIME];
  private readonly changeEmitter = new vscode.EventEmitter<NavNode | undefined>();
  readonly onDidChangeTreeData = this.changeEmitter.event;

  constructor(private readonly app: JiraPersonal) {
    app.onDidChange(() => this.changeEmitter.fire(undefined));
  }

  getChildren(node?: NavNode): NavNode[] {
    const builder = this.app.builder();
    if (!builder) {
      return [];
    }
    if (!node) {
      return [
        ...BUILTINS.filter((item) => item.id !== 'updated' || this.app.updatesEnabled).map(
          (item) => ({ type: 'builtin' as const, id: item.id })
        ),
        { type: 'section', id: 'folders' },
        { type: 'section', id: 'smart' },
      ];
    }
    if (node.type === 'section') {
      return builder
        .childrenOf(null)
        .filter((container) =>
          node.id === 'smart' ? container.kind === 'smart' : container.kind !== 'smart'
        )
        .map((container) => ({ type: 'container', id: container.id }));
    }
    if (node.type === 'container') {
      const container = builder.container(node.id);
      if (!container || container.kind === 'smart') {
        return [];
      }
      return [
        ...builder.childrenOf(container.id).map((child) => ({
          type: 'container' as const,
          id: child.id,
        })),
        ...builder.membershipsOf(container.id).map((membership) => ({
          type: 'issue' as const,
          issueId: membership.issueId,
          containerId: container.id,
        })),
      ];
    }
    return [];
  }

  getParent(node: NavNode): NavNode | undefined {
    const builder = this.app.builder();
    if (!builder) {
      return undefined;
    }
    if (node.type === 'issue') {
      return { type: 'container', id: node.containerId };
    }
    if (node.type === 'container') {
      const container = builder.container(node.id);
      if (!container) {
        return undefined;
      }
      if (container.parentId) {
        return { type: 'container', id: container.parentId };
      }
      return { type: 'section', id: container.kind === 'smart' ? 'smart' : 'folders' };
    }
    return undefined;
  }

  getTreeItem(node: NavNode): vscode.TreeItem {
    const builder = this.app.builder();
    switch (node.type) {
      case 'builtin': {
        const meta = BUILTINS.find((item) => item.id === node.id)!;
        const item = new vscode.TreeItem(meta.label, vscode.TreeItemCollapsibleState.None);
        item.id = `builtin:${node.id}`;
        item.iconPath = new vscode.ThemeIcon(meta.icon);
        if (node.id === 'updated' && builder) {
          // Only unread issues count; read entries stay listed until they are dismissed.
          const unread = unreadNotifications(this.app);
          item.description = unread ? String(unread) : undefined;
          // NotificationsDecoration colors the label while there are unread entries.
          item.resourceUri = NOTIFICATIONS_URI;
          item.iconPath = new vscode.ThemeIcon(unread > 0 ? 'bell-dot' : 'bell');
        } else if (node.id !== 'search' && builder) {
          item.description = String(builder.count(node.id));
        }
        item.contextValue = `builtin.${node.id}`;
        item.command = {
          command: 'jiraPersonal.openCollection',
          title: 'Open',
          arguments: [node.id],
        };
        return item;
      }
      case 'section': {
        const titles = { folders: 'My folders', smart: 'Smart lists' };
        const item = new vscode.TreeItem(titles[node.id], vscode.TreeItemCollapsibleState.Expanded);
        item.id = `section:${node.id}`;
        item.contextValue = `section.${node.id}`;
        return item;
      }
      case 'container': {
        const container = builder?.container(node.id);
        if (!container || !builder) {
          return new vscode.TreeItem('(deleted)');
        }
        const hasChildren =
          container.kind !== 'smart' &&
          (builder.childrenOf(container.id).length > 0 ||
            builder.membershipsOf(container.id).length > 0);
        const item = new vscode.TreeItem(
          container.name,
          hasChildren
            ? vscode.TreeItemCollapsibleState.Collapsed
            : vscode.TreeItemCollapsibleState.None
        );
        item.id = `container:${container.id}`;
        item.iconPath = new vscode.ThemeIcon(
          container.kind === 'folder'
            ? 'folder'
            : container.kind === 'list'
              ? 'checklist'
              : 'filter'
        );
        item.description = String(builder.count(containerCollectionId(container.id)));
        item.tooltip = this.containerTooltip(container);
        item.contextValue = `container.${container.kind}`;
        item.command = {
          command: 'jiraPersonal.openCollection',
          title: 'Open',
          arguments: [containerCollectionId(container.id)],
        };
        return item;
      }
      case 'issue': {
        const row = builder?.row(node.issueId);
        const issue = row?.issue;
        const label = issue
          ? `${issue.key}  ${issue.unavailable ? 'Unavailable' : issue.summary}`
          : node.issueId;
        const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
        item.id = `issue:${node.containerId}:${node.issueId}`;
        item.iconPath = new vscode.ThemeIcon(
          row?.update ? 'bell-dot' : row?.meta.favorite ? 'star-full' : 'circle-outline'
        );
        const personal = row?.meta.personalPriority ?? '—';
        item.description = issue?.unavailable
          ? 'Unavailable'
          : `${row?.update ? 'Changed · ' : ''}${personal} · Jira: ${issue?.priority ?? 'none'} · ${issue?.status ?? ''}`;
        item.tooltip = `Personal priority: ${personal}\nJira priority: ${issue?.priority ?? 'none'}\nStatus: ${issue?.status ?? ''}${row?.update ? `\nChanged: ${summarizeUpdate(row.update)}` : ''}`;
        item.contextValue = 'issue';
        item.command = {
          command: 'jiraPersonal.openCollection',
          title: 'Open',
          arguments: [containerCollectionId(node.containerId), node.issueId],
        };
        return item;
      }
    }
  }

  private containerTooltip(container: Container): string {
    if (container.kind !== 'smart') {
      return `${container.kind === 'folder' ? 'Folder' : 'List'}: unique issues, including nested lists`;
    }
    const query = this.app.store?.cache.current.queries[smartQueryId(container.id)];
    const jql = container.jql ? `JQL: ${container.jql}` : 'All known issues';
    return `${jql}${container.localFilter ? '\nWith local conditions' : ''}${query?.error ? `\nError: ${query.error}` : ''}`;
  }

  handleDrag(nodes: readonly NavNode[], dataTransfer: vscode.DataTransfer): void {
    const draggable = nodes.filter((node) => node.type === 'container' || node.type === 'issue');
    if (draggable.length) {
      dataTransfer.set(TREE_MIME, new vscode.DataTransferItem(draggable));
    }
  }

  async handleDrop(target: NavNode | undefined, dataTransfer: vscode.DataTransfer): Promise<void> {
    const item = dataTransfer.get(TREE_MIME);
    const nodes = (item?.value ?? []) as NavNode[];
    const doc = this.app.store?.personal.current;
    if (!doc || nodes.length === 0 || !target) {
      return;
    }

    const targetContainer =
      target.type === 'container'
        ? doc.containers.find((entry) => entry.id === target.id)
        : undefined;
    if (targetContainer?.kind === 'smart') {
      void vscode.window.showInformationMessage(
        'Personal Jira: A smart list is defined by its filter. Issues cannot be placed in it manually.'
      );
      return;
    }

    const issues = nodes.filter(
      (node): node is Extract<NavNode, { type: 'issue' }> => node.type === 'issue'
    );
    const containers = nodes.filter(
      (node): node is Extract<NavNode, { type: 'container' }> => node.type === 'container'
    );

    if (issues.length && (target.type === 'container' || target.type === 'issue')) {
      const toId = target.type === 'issue' ? target.containerId : target.id;
      const beforeIssueId = target.type === 'issue' ? target.issueId : null;
      await this.app.mutate('Move', (current) => {
        const bySource = new Map<string, string[]>();
        for (const node of issues) {
          bySource.set(node.containerId, [...(bySource.get(node.containerId) ?? []), node.issueId]);
        }
        for (const [fromId, issueIds] of bySource) {
          moveIssues(current, fromId, toId, issueIds, beforeIssueId);
        }
      });
    }

    if (containers.length) {
      await this.app.mutate('Move folder or list', (current) => {
        for (const node of containers) {
          const moving = getContainer(current, node.id);
          if (target.type === 'section') {
            moveContainer(current, node.id, null, null);
          } else if (target.type === 'container') {
            const destination = getContainer(current, target.id);
            if (destination.kind === 'folder' && moving.kind !== 'smart') {
              moveContainer(current, node.id, destination.id, null);
            } else {
              moveContainer(current, node.id, destination.parentId, destination.id);
            }
          }
        }
      });
    }
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }
}
