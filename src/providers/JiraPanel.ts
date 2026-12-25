/**
 * Editor tab that shows one collection at full width.
 *
 * Choosing another collection in the sidebar updates this tab instead of
 * opening a new one. Every webview message changes personal data or reads
 * Jira data; none of them writes to Jira.
 */
import * as vscode from 'vscode';
import type { JiraPersonal } from '../app/JiraPersonal';
import {
  addIssues,
  dismissUpdates,
  markUpdatesRead,
  moveIssues,
  removeIssues,
  reorderIssues,
  setMeta,
  findOrCreateList,
  setView,
} from '../core/personal';
import { isSafeHref } from '../jira/mapping';
import type { HostToWebview, WebviewToHost } from '../shared/protocol';
import {
  defaultViewState,
  collectionLists,
  listsCollectionId,
  type CollectionId,
  type SearchState,
} from '../shared/types';
import { openLink } from './browser';
import { pickPlacementTarget } from './pickers';

/** Editor tab controller. */
export class JiraPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private collectionId: CollectionId = 'inbox';
  private search: SearchState = { query: '', rows: [], complete: true, loading: false };
  private searchIds: string[] = [];
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly app: JiraPersonal
  ) {
    this.generation = app.generation;
    this.disposables.push(app.onDidChange(() => this.onAppChange()));
  }

  /** Profile generation that the tab content belongs to. */
  private generation: number;

  /**
   * Updates the tab. After a sign-out or an account switch, the search and
   * the page (with its loaded details and selection) start over, so nothing
   * of the previous account stays visible.
   */
  private onAppChange(): void {
    if (this.generation !== this.app.generation) {
      this.generation = this.app.generation;
      this.search = { query: '', rows: [], complete: true, loading: false };
      this.searchIds = [];
      if (this.panel) {
        this.panel.webview.html = this.html(this.panel.webview);
      }
    }
    this.postCollection();
  }

  /** Currently shown collection. */
  get current(): CollectionId {
    return this.collectionId;
  }

  /** True when the tab is open and visible. */
  get visible(): boolean {
    return this.panel?.visible ?? false;
  }

  /**
   * Shows a collection in the tab.
   *
   * @param collectionId  Collection to show.
   * @param issueId       Issue to select, if any.
   * @param preserveFocus Keep the focus where it is, for example in the sidebar.
   */
  show(collectionId: CollectionId, issueId?: string, preserveFocus = false): void {
    this.collectionId = collectionId;
    const created = !this.panel;
    if (!this.panel) {
      this.create(preserveFocus);
    } else {
      this.panel.reveal(undefined, preserveFocus);
    }
    this.postCollection();
    if (this.collectionId === 'search') {
      this.postSearch();
    }
    if (issueId && created) {
      // A new page cannot receive messages yet; it gets the selection when ready.
      this.pendingSelection = issueId;
    } else if (issueId) {
      this.post({ type: 'selectIssue', issueId });
    }
  }

  /**
   * Brings the open tab to the front with its current collection and keeps
   * the focus where it is.
   *
   * @returns False when no tab is open.
   */
  revealOpen(): boolean {
    if (!this.panel) {
      return false;
    }
    this.panel.reveal(undefined, true);
    return true;
  }

  /** Issue to select once a new page is ready. */
  private pendingSelection: string | undefined;

  private create(preserveFocus: boolean): void {
    const panel = vscode.window.createWebviewPanel(
      'jiraPersonal.panel',
      'Personal Jira',
      { viewColumn: vscode.ViewColumn.Active, preserveFocus },
      {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')],
        retainContextWhenHidden: true,
      }
    );
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'images', 'jira-personal.svg');
    panel.webview.html = this.html(panel.webview);
    panel.webview.onDidReceiveMessage(
      (message: WebviewToHost) => void this.receive(message),
      undefined,
      this.disposables
    );
    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.panel = undefined;
      }
    });
    this.panel = panel;
  }

  private html(webview: vscode.Webview): string {
    const asset = (file: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', file));
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource}; font-src ${webview.cspSource};">
  <link href="${asset('styles.css')}" rel="stylesheet">
  <link href="${asset('jira.css')}" rel="stylesheet">
  <title>Personal Jira</title>
</head>
<body class="jira-page" data-profile="${this.app.profileKey ?? 'signed-out'}">
  <div id="app"></div>
  <script type="module" src="${asset('jira.js')}"></script>
</body>
</html>`;
  }

  private post(message: HostToWebview): void {
    void this.panel?.webview.postMessage(message);
  }

  /** Sends the current collection to the webview. */
  postCollection(): void {
    if (!this.panel) {
      return;
    }
    const builder = this.app.builder();
    const session = this.app.session;
    const sync = this.app.sync?.info ?? { loading: false };
    const lists = collectionLists(this.collectionId);
    if (builder && lists) {
      // After a delete or an undo, show what is left of the intersection:
      // the remaining lists, the single remaining list, or all lists.
      const existing = new Set(builder.containerInfos().map((info) => info.id));
      const remaining = lists.filter((id) => existing.has(id));
      const normalized = remaining.length ? listsCollectionId(remaining) : 'all';
      if (normalized !== this.collectionId) {
        this.collectionId = normalized;
      }
    }
    const data = builder?.collection(this.collectionId);
    if (builder && !data) {
      this.collectionId = 'inbox';
      this.postCollection();
      return;
    }
    this.panel.title = data ? `Personal Jira: ${data.title}` : 'Personal Jira';
    let searchBoard: Pick<NonNullable<typeof data>, 'board' | 'boardRows'> | undefined;
    if (this.collectionId === 'search' && builder && data) {
      this.search = { ...this.search, rows: this.searchIds.map((id) => builder.row(id)) };
      this.postSearch();
      const board = builder.board(undefined, data.view, this.search.rows);
      searchBoard = { board: board.columns, boardRows: board.extraRows };
    }
    this.post({
      type: 'collection',
      payload: {
        ...(data
          ? { ...data, ...searchBoard }
          : {
              id: this.collectionId,
              title: 'Personal Jira',
              kind: 'inbox',
              manualOrder: false,
              acceptsDrops: false,
              rows: [],
              complete: true,
              board: [],
              boardRows: [],
              containers: [],
              view: defaultViewState(),
              selectedLists: [],
              listFacets: [],
            }),
        sync,
        canUndo: this.app.canUndo,
        siteUrl: session?.connection.siteUrl,
        signedIn: Boolean(session),
        selectionToolbar: this.app.selectionToolbar,
        listFontSize: this.app.listFontSize,
      },
    });
  }

  private postSearch(): void {
    this.post({ type: 'search', state: this.search });
  }

  private async receive(message: WebviewToHost): Promise<void> {
    const app = this.app;
    switch (message.type) {
      case 'ready':
        this.postCollection();
        if (this.collectionId === 'search') {
          this.postSearch();
        }
        if (this.pendingSelection) {
          this.post({ type: 'selectIssue', issueId: this.pendingSelection });
          this.pendingSelection = undefined;
        }
        return;
      case 'refresh':
        await app.refresh();
        return;
      case 'undo':
        await app.undo();
        return;
      case 'signIn':
        await vscode.commands.executeCommand('jiraPersonal.signIn');
        return;
      case 'setView':
        await app.mutate(undefined, (doc) => setView(doc, message.collectionId, message.patch));
        return;
      case 'reorder':
        await app.mutate('Reorder', (doc) =>
          reorderIssues(doc, message.containerId, message.issueIds, message.beforeIssueId)
        );
        return;
      case 'move':
        await app.mutate('Move', (doc) =>
          moveIssues(
            doc,
            message.fromContainerId,
            message.toContainerId,
            message.issueIds,
            message.beforeIssueId
          )
        );
        return;
      case 'add':
        await app.mutate('Add to list', (doc) =>
          addIssues(doc, message.toContainerId, message.issueIds, message.beforeIssueId)
        );
        return;
      case 'remove':
        await app.mutate('Remove from list', (doc) =>
          removeIssues(doc, message.containerId, message.issueIds)
        );
        return;
      case 'setMeta':
        await app.mutate(undefined, (doc) => setMeta(doc, message.issueIds, message.patch));
        return;
      case 'dismissUpdates':
        await app.mutate(undefined, (doc) => dismissUpdates(doc, message.issueIds, message.seen));
        return;
      case 'markUpdatesRead':
        await app.mutate(undefined, (doc) =>
          markUpdatesRead(doc, message.issueIds, message.read, message.seen)
        );
        return;
      case 'pickTarget':
        await pickPlacementTarget(app, message.mode, message.issueIds, message.fromContainerId);
        return;
      case 'loadDetails':
        await this.loadDetails(message.issueId, message.seenChangeId);
        return;
      case 'openInJira':
        await this.openInJira(message.issueId);
        return;
      case 'openLink':
        if (isSafeHref(message.href)) {
          await openLink(message.href, this.app.session?.connection.siteUrl);
        }
        return;
      case 'openLists':
        this.show(message.containerIds.length ? listsCollectionId(message.containerIds) : 'all');
        return;
      case 'addToListByName': {
        const name = message.name;
        await app.mutate('Add to list', (doc) =>
          addIssues(doc, findOrCreateList(doc, name), message.issueIds, null)
        );
        return;
      }
      case 'search':
        await this.runSearch(message.query);
        return;
    }
  }

  /** Browse URL of an issue on the signed-in site. */
  private issueUrl(issueId: string): string | undefined {
    const session = this.app.session;
    const issue = this.app.store?.cache.current.issues[issueId];
    return session && issue
      ? `${session.connection.siteUrl}/browse/${encodeURIComponent(issue.key)}`
      : undefined;
  }

  private async openInJira(issueId: string): Promise<void> {
    const url = this.issueUrl(issueId);
    if (url) {
      await openLink(url, this.app.session?.connection.siteUrl);
    }
  }

  private async loadDetails(issueId: string, seenChangeId?: string): Promise<void> {
    // Taken before the first wait, so an account switch meanwhile stops this work.
    const generation = this.app.generation;
    const session = this.app.session;
    // Opening the details reads the update, like opening an email. A change
    // that the user has not seen yet stays unread.
    if (this.app.updatesEnabled && this.app.store?.personal.current.updates[issueId]?.unread) {
      const seen = seenChangeId ? { [issueId]: seenChangeId } : undefined;
      await this.app.mutate(undefined, (doc) => markUpdatesRead(doc, [issueId], true, seen));
      if (generation !== this.app.generation) {
        return;
      }
    }
    const url = this.issueUrl(issueId) ?? '';
    const issue = this.app.store?.cache.current.issues[issueId];
    if (!session || issue?.unavailable) {
      this.post({
        type: 'details',
        details: {
          issueId,
          url,
          description: [],
          comments: [],
          commentTotal: 0,
          error: 'The issue is unavailable in Jira.',
        },
      });
      return;
    }
    const sync = this.app.sync;
    try {
      const content = await session.client.content(issueId);
      if (generation === this.app.generation) {
        this.post({ type: 'details', details: { issueId, url, ...content } });
      }
    } catch (error) {
      if (generation !== this.app.generation) {
        // The answer belongs to a previous account. Drop it.
        return;
      }
      await sync?.markIfGone(issueId, error);
      this.post({
        type: 'details',
        details: {
          issueId,
          url,
          description: [],
          comments: [],
          commentTotal: 0,
          error: error instanceof Error ? error.message : 'Loading failed.',
        },
      });
    }
  }

  private async runSearch(query: string): Promise<void> {
    const sync = this.app.sync;
    const session = this.app.session;
    if (!sync || !session) {
      return;
    }
    const generation = this.app.generation;
    const current = () => generation === this.app.generation && this.search.query === query;
    this.search = { query, rows: [], complete: true, loading: true, progress: 'Searching' };
    this.searchIds = [];
    this.postSearch();
    try {
      const outcome = await sync.search(query, session.connection.siteUrl, (progress) => {
        if (current()) {
          this.search = { ...this.search, progress };
          this.postSearch();
        }
      });
      if (!current()) {
        return;
      }
      this.searchIds = outcome.ids;
      const builder = this.app.builder();
      this.search = {
        query,
        jql: outcome.jql,
        rows: builder ? outcome.ids.map((id) => builder.row(id)) : [],
        complete: outcome.complete,
        loading: false,
        progress: this.search.progress?.startsWith('Not found') ? this.search.progress : undefined,
      };
    } catch (error) {
      if (!current()) {
        return;
      }
      this.search = {
        ...this.search,
        loading: false,
        progress: undefined,
        error: error instanceof Error ? error.message : 'Search failed.',
      };
    }
    this.postSearch();
  }

  dispose(): void {
    this.panel?.dispose();
    this.disposables.forEach((disposable) => disposable.dispose());
  }
}
