/**
 * Builds the collections that the sidebar and the editor tab show.
 *
 * Jira snapshots and personal data are joined here. Nothing here writes data.
 */
import { applyFilters, withExistingLists } from '../shared/filters';
import {
  collectionLists,
  defaultViewState,
  type FilterState,
  type ListFacet,
  type BoardColumn,
  type CollectionId,
  type CollectionPayload,
  type Container,
  type ContainerInfo,
  type IssueRow,
  type IssueSnapshot,
  type Membership,
  type ViewState,
} from '../shared/types';
import type { CacheDoc } from '../store/cache';
import { byManualOrder, type PersonalDoc } from './personal';

/** Query ID of the "Assigned to me" result in the cache. */
export const ASSIGNED_QUERY = 'assigned';

/** Query ID of the issues you are involved in (reporter, watcher), for Notifications. */
export const INVOLVED_QUERY = 'involved';

/** Query ID of a smart list result in the cache. */
export function smartQueryId(containerId: string): string {
  return `smart:${containerId}`;
}

/** Collection ID of a container. */
export function containerCollectionId(containerId: string): CollectionId {
  return `container:${containerId}`;
}

/** Container ID of a collection, if it is a container collection. */
export function collectionContainerId(collectionId: string): string | undefined {
  return collectionId.startsWith('container:')
    ? collectionId.slice('container:'.length)
    : undefined;
}

/** Collection without the parts that depend on the window state. */
export type CollectionData = Pick<
  CollectionPayload,
  | 'id'
  | 'title'
  | 'kind'
  | 'manualOrder'
  | 'acceptsDrops'
  | 'rows'
  | 'complete'
  | 'incompleteReason'
  | 'board'
  | 'boardRows'
  | 'containers'
  | 'view'
  | 'selectedLists'
  | 'listFacets'
>;

/** Placeholder for an issue that has no snapshot yet. */
function placeholder(id: string): IssueSnapshot {
  return {
    id,
    key: id,
    summary: 'Not loaded yet',
    status: '',
    statusCategory: 'unknown',
    fetchedAt: '',
  };
}

/**
 * Joins Jira and personal data for issues.
 *
 * A builder belongs to one version of the documents: every write creates a
 * new personal document, so the indexes built here never go stale. They keep
 * the sidebar counts and collections linear in the number of memberships.
 */
export class CollectionBuilder {
  private readonly placementsByIssue = new Map<string, string[]>();
  private readonly paths = new Map<string, string>();
  private readonly containerById = new Map<string, Container>();
  /** Child containers per parent ID (null for the top level), in manual order. */
  private readonly children = new Map<string | null, Container[]>();
  /** Memberships per container, in manual order. */
  private readonly members = new Map<string, Membership[]>();
  /** Containers in tree order (depth first, manual order). */
  private readonly ordered: Container[] = [];
  /** Position of each container in tree order. */
  private readonly treeIndex = new Map<string, number>();

  constructor(
    private readonly doc: PersonalDoc,
    private readonly cache: CacheDoc,
    private readonly now: Date = new Date(),
    /** Whether the "Notifications" flow is on. Off hides the collection and the change marks. */
    private readonly updatesEnabled = true
  ) {
    for (const container of doc.containers) {
      this.containerById.set(container.id, container);
      const siblings = this.children.get(container.parentId) ?? [];
      siblings.push(container);
      this.children.set(container.parentId, siblings);
    }
    for (const siblings of this.children.values()) {
      siblings.sort(byManualOrder);
    }
    for (const membership of doc.memberships) {
      const list = this.members.get(membership.containerId) ?? [];
      list.push(membership);
      this.members.set(membership.containerId, list);
    }
    for (const list of this.members.values()) {
      list.sort((a, b) => a.position - b.position);
    }
    // Depth first from the top level; a broken parent cycle is never reached.
    const visit = (parentId: string | null) => {
      for (const child of this.children.get(parentId) ?? []) {
        this.treeIndex.set(child.id, this.ordered.length);
        this.ordered.push(child);
        visit(child.id);
      }
    };
    visit(null);

    for (const membership of this.orderedMemberships()) {
      const list = this.placementsByIssue.get(membership.issueId) ?? [];
      list.push(membership.containerId);
      this.placementsByIssue.set(membership.issueId, list);
    }
    for (const container of doc.containers) {
      this.paths.set(container.id, this.pathOf(container));
    }
  }

  /** Path of a container, for example "Work / Today". Stops at a parent cycle. */
  private pathOf(container: Container): string {
    const names: string[] = [];
    const seen = new Set<string>();
    let current: Container | undefined = container;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      names.unshift(current.name);
      current = current.parentId ? this.containerById.get(current.parentId) : undefined;
    }
    return names.join(' / ');
  }

  /** Memberships in tree order, then in manual order. */
  private orderedMemberships(): Membership[] {
    return this.ordered.flatMap((container) => this.membershipsOf(container.id));
  }

  /** A container by ID. */
  container(containerId: string): Container | undefined {
    return this.containerById.get(containerId);
  }

  /** Memberships of one container in manual order. */
  membershipsOf(containerId: string): Membership[] {
    return this.members.get(containerId) ?? [];
  }

  /** Child containers in manual order (null for the top level). */
  childrenOf(parentId: string | null): Container[] {
    return this.children.get(parentId) ?? [];
  }

  /** A container and all containers below it. */
  private subtreeIds(containerId: string): string[] {
    const result = [containerId];
    const seen = new Set(result);
    for (let index = 0; index < result.length; index++) {
      for (const child of this.childrenOf(result[index])) {
        if (!seen.has(child.id)) {
          seen.add(child.id);
          result.push(child.id);
        }
      }
    }
    return result;
  }

  /** Builds a row for one issue. */
  row(issueId: string, sourceContainerId?: string): IssueRow {
    return {
      issue: this.cache.issues[issueId] ?? placeholder(issueId),
      meta: this.doc.meta[issueId] ?? {},
      placements: (this.placementsByIssue.get(issueId) ?? []).map((containerId) => ({
        containerId,
        path: this.paths.get(containerId) ?? '',
        name: this.containerById.get(containerId)?.name ?? '',
      })),
      ...(sourceContainerId ? { sourceContainerId } : {}),
      ...(this.updatesEnabled && this.doc.updates[issueId]
        ? { update: this.doc.updates[issueId] }
        : {}),
    };
  }

  /** True when the issue has at least one manual placement. */
  isPlaced(issueId: string): boolean {
    return this.placementsByIssue.has(issueId);
  }

  /** Issue IDs of "Assigned to me". */
  assignedIds(): string[] {
    return this.cache.queries[ASSIGNED_QUERY]?.ids ?? [];
  }

  /** Issue IDs of the inbox: assigned and not yet placed. */
  inboxIds(): string[] {
    return this.assignedIds().filter((id) => !this.isPlaced(id));
  }

  /** Unique issue IDs of all manual placements, in the order of their first placement. */
  allPlacedIds(): string[] {
    return [...this.placementsByIssue.keys()];
  }

  /** Issues with changes that the user has not dismissed, newest change first. */
  updatedIds(): string[] {
    if (!this.updatesEnabled) {
      return [];
    }
    return Object.values(this.doc.updates)
      .sort(
        (a, b) =>
          Date.parse(b.lastChangedAt) - Date.parse(a.lastChangedAt) ||
          a.issueId.localeCompare(b.issueId)
      )
      .map((update) => update.issueId);
  }

  /** Issue IDs with the personal star, sorted by key. */
  favoriteIds(): string[] {
    return Object.entries(this.doc.meta)
      .filter(([, meta]) => meta.favorite)
      .map(([id]) => id)
      .sort((a, b) =>
        (this.cache.issues[a]?.key ?? a).localeCompare(this.cache.issues[b]?.key ?? b, undefined, {
          numeric: true,
        })
      );
  }

  /** All issue IDs that the extension knows locally. */
  knownIds(): string[] {
    const ids = new Set<string>([
      ...this.assignedIds(),
      ...this.allPlacedIds(),
      ...Object.keys(this.doc.meta),
    ]);
    for (const query of Object.values(this.cache.queries)) {
      query.ids.forEach((id) => ids.add(id));
    }
    return [...ids];
  }

  /** Issue IDs that must stay fresh even outside the assigned query. */
  trackedIds(includeWatched = true): string[] {
    return [
      ...new Set([
        ...this.allPlacedIds(),
        ...Object.keys(this.doc.meta),
        // Issues that reached "Notifications" stay watched, also after a dismissal.
        // Recording keeps every key of "updates" in "watched".
        ...(includeWatched ? this.doc.watched : []),
      ]),
    ];
  }

  /**
   * Rows of a folder or list.
   * With nested containers, an issue appears once, at its first placement.
   */
  containerRows(containerId: string, includeNested: boolean): IssueRow[] {
    const ids = includeNested ? this.subtreeIds(containerId) : [containerId];
    const position = (id: string) => this.treeIndex.get(id) ?? Number.MAX_SAFE_INTEGER;
    ids.sort((a, b) => position(a) - position(b));
    const seen = new Set<string>();
    const rows: IssueRow[] = [];
    for (const id of ids) {
      for (const membership of this.membershipsOf(id)) {
        if (!seen.has(membership.issueId)) {
          seen.add(membership.issueId);
          rows.push(this.row(membership.issueId, includeNested ? undefined : id));
        }
      }
    }
    return rows;
  }

  /** Rows of a smart list: JQL result (or all known issues) with local conditions. */
  smartRows(container: Container): { rows: IssueRow[]; complete: boolean; reason?: string } {
    const query = container.jql ? this.cache.queries[smartQueryId(container.id)] : undefined;
    const ids = container.jql ? (query?.ids ?? []) : this.knownIds();
    const rows = ids.map((id) => this.row(id));
    const filtered = container.localFilter
      ? applyFilters(rows, this.withExistingLists(container.localFilter), this.now)
      : rows;
    if (query?.error) {
      return { rows: filtered, complete: false, reason: `Jira refused the filter: ${query.error}` };
    }
    if (container.jql && !query) {
      return {
        rows: filtered,
        complete: false,
        reason: 'The filter has not been loaded yet. Refresh to load it.',
      };
    }
    if (query && (!query.complete || query.jql !== container.jql)) {
      return {
        rows: filtered,
        complete: false,
        reason: query.complete
          ? 'The filter changed. Refresh to load the new result.'
          : 'Jira returned more issues than the load limit.',
      };
    }
    return { rows: filtered, complete: true };
  }

  /**
   * Issues that are in all given folders or lists. A folder counts with its
   * nested folders and lists. The order follows the first container.
   */
  intersectionIds(containerIds: string[]): string[] {
    const [first, ...rest] = containerIds.filter((id) => this.paths.has(id));
    if (!first) {
      return [];
    }
    const others = rest.map(
      (id) =>
        new Set(
          this.subtreeIds(id).flatMap((containerId) =>
            this.membershipsOf(containerId).map((membership) => membership.issueId)
          )
        )
    );
    return this.containerRows(first, true)
      .map((row) => row.issue.id)
      .filter((id) => others.every((set) => set.has(id)));
  }

  /**
   * Other folders and lists that hold the rows, for narrowing the selection.
   * The most common come first.
   */
  listFacets(rows: IssueRow[], selected: string[]): ListFacet[] {
    // A folder counts with its nested lists, as in the intersection that a facet opens.
    // Folders above a selected container hold every row, so they cannot narrow it.
    const skip = new Set(selected.flatMap((id) => this.ancestorsAndSelf(id)));
    const counts = new Map<string, number>();
    for (const row of rows) {
      const holders = new Set(
        row.placements.flatMap((placement) => this.ancestorsAndSelf(placement.containerId))
      );
      for (const containerId of holders) {
        if (!skip.has(containerId)) {
          counts.set(containerId, (counts.get(containerId) ?? 0) + 1);
        }
      }
    }
    return [...counts]
      .map(([containerId, count]) => ({
        containerId,
        path: this.paths.get(containerId) ?? '',
        count,
      }))
      .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path));
  }

  /** A container and the folders above it. */
  private ancestorsAndSelf(containerId: string): string[] {
    const result: string[] = [];
    let current = this.containerById.get(containerId);
    while (current && !result.includes(current.id)) {
      result.push(current.id);
      current = current.parentId ? this.containerById.get(current.parentId) : undefined;
    }
    return result;
  }

  /** Container summaries for pickers. */
  containerInfos(): ContainerInfo[] {
    return this.ordered.map((container) => ({
      id: container.id,
      kind: container.kind,
      path: this.paths.get(container.id) ?? container.name,
      parentId: container.parentId,
    }));
  }

  /** Number of unique issues in a collection, for the sidebar. */
  count(collectionId: CollectionId): number {
    switch (collectionId) {
      case 'inbox':
        return this.inboxIds().length;
      case 'updated':
        return this.updatesEnabled ? Object.keys(this.doc.updates).length : 0;
      case 'assigned':
        return this.assignedIds().length;
      case 'all':
        return this.placementsByIssue.size;
      case 'favorites':
        return this.favoriteIds().length;
      case 'search':
        return 0;
      default: {
        const lists = collectionLists(collectionId);
        if (lists) {
          return this.intersectionIds(lists).length;
        }
        const id = collectionContainerId(collectionId);
        const container = id ? this.containerById.get(id) : undefined;
        if (!container) {
          return 0;
        }
        return container.kind === 'smart'
          ? this.smartRows(container).rows.length
          : this.containerRows(container.id, true).length;
      }
    }
  }

  /** Board columns grouped by Jira status. Moves between them are not possible. */
  private statusColumns(rows: IssueRow[]): BoardColumn[] {
    const rank = { new: 0, indeterminate: 1, done: 2, unknown: 3 };
    const groups = new Map<string, { rank: number; ids: string[] }>();
    for (const row of rows) {
      const group = groups.get(row.issue.status) ?? {
        rank: rank[row.issue.statusCategory],
        ids: [],
      };
      group.ids.push(row.issue.id);
      groups.set(row.issue.status, group);
    }
    return [...groups]
      .sort(([a, x], [b, y]) => x.rank - y.rank || a.localeCompare(b))
      .map(([status, group]) => ({
        id: `status:${status}`,
        title: status || 'No status',
        issueIds: group.ids,
        droppable: false,
      }));
  }

  /** Default board columns of a container. */
  private defaultColumnIds(container: Container | undefined): string[] {
    if (!container) {
      return [];
    }
    if (container.kind === 'folder') {
      return [
        ...this.childrenOf(container.id)
          .filter((child) => child.kind !== 'smart')
          .map((child) => child.id),
        container.id,
      ];
    }
    if (container.kind === 'list') {
      return this.childrenOf(container.parentId)
        .filter((sibling) => sibling.kind === 'list')
        .map((sibling) => sibling.id);
    }
    return [];
  }

  /**
   * Board columns for the view settings.
   * Without a container (inbox, list intersections, smart lists, search) the columns show
   * only issues of the collection itself.
   */
  board(
    container: Container | undefined,
    view: ViewState,
    rows: IssueRow[]
  ): { columns: BoardColumn[]; extraRows: IssueRow[] } {
    const inCollection = container ? undefined : new Set(rows.map((row) => row.issue.id));
    const valid = new Set(
      this.doc.containers.filter((item) => item.kind !== 'smart').map((item) => item.id)
    );
    const chosen = view.boardColumns.filter((id) => valid.has(id));
    const columnIds = chosen.length ? chosen : this.defaultColumnIds(container);
    if (view.boardGroupBy === 'status' || columnIds.length === 0) {
      return { columns: this.statusColumns(rows), extraRows: [] };
    }

    const known = new Set(rows.map((row) => row.issue.id));
    const extraRows: IssueRow[] = [];
    const columns = columnIds.map((id) => {
      const column = this.containerById.get(id)!;
      const issueIds = this.membershipsOf(id)
        .map((membership) => membership.issueId)
        .filter((issueId) => !inCollection || inCollection.has(issueId));
      for (const issueId of issueIds) {
        if (!known.has(issueId)) {
          known.add(issueId);
          extraRows.push(this.row(issueId));
        }
      }
      const title =
        container && id === container.id && container.kind === 'folder'
          ? `${column.name} (direct)`
          : (this.paths.get(id) ?? column.name);
      return { id, title, issueIds, droppable: true };
    });
    return { columns, extraRows };
  }

  /** Saved view settings of a collection. */
  view(collectionId: CollectionId): ViewState {
    const view = { ...defaultViewState(), ...this.doc.views[collectionId] };
    return {
      ...view,
      filters: this.withExistingLists(view.filters),
      savedFilters: view.savedFilters.map((saved) => ({
        ...saved,
        filters: this.withExistingLists(saved.filters),
      })),
    };
  }

  /** Filters without deleted folders or lists, which would otherwise hide every row. */
  private withExistingLists(filters: FilterState): FilterState {
    return withExistingLists(filters, (id) => this.paths.has(id));
  }

  /** Builds one collection. Returns undefined for a deleted container. */
  collection(collectionId: CollectionId): CollectionData | undefined {
    const view = this.view(collectionId);
    const containers = this.containerInfos();
    const base = {
      id: collectionId,
      view,
      containers,
      complete: true,
      boardRows: [] as IssueRow[],
      selectedLists: [] as string[],
      listFacets: [] as ListFacet[],
    };
    const assigned = this.cache.queries[ASSIGNED_QUERY];
    const assignedIncomplete =
      assigned && !assigned.complete
        ? 'Jira returned more assigned issues than the load limit.'
        : undefined;

    const builtin = (
      title: string,
      kind: CollectionData['kind'],
      ids: string[],
      complete = true,
      reason?: string
    ): CollectionData => {
      const rows = ids.map((id) => this.row(id));
      const board = this.board(undefined, view, rows);
      return {
        ...base,
        title,
        kind,
        manualOrder: false,
        acceptsDrops: false,
        rows,
        complete,
        incompleteReason: reason,
        board: board.columns,
        boardRows: board.extraRows,
      };
    };

    switch (collectionId) {
      case 'inbox':
        return builtin('Inbox', 'inbox', this.inboxIds(), !assignedIncomplete, assignedIncomplete);
      case 'updated':
        if (!this.updatesEnabled) {
          return undefined;
        }
        {
          // Notifications may miss events when a watched query fails or is cut.
          const involved = this.cache.queries[INVOLVED_QUERY];
          const involvedProblem = involved?.error
            ? `Jira refused the involved issues JQL: ${involved.error}`
            : involved && !involved.complete
              ? 'Jira returned more involved issues than the load limit.'
              : undefined;
          const reason = [assignedIncomplete, involvedProblem].filter(Boolean).join(' ');
          return builtin(
            'Notifications',
            'updated',
            this.updatedIds(),
            !reason,
            reason || undefined
          );
        }
      case 'assigned':
        return builtin(
          'Assigned to me',
          'assigned',
          this.assignedIds(),
          !assignedIncomplete,
          assignedIncomplete
        );
      case 'all':
        return builtin('All my lists', 'all', this.allPlacedIds());
      case 'favorites':
        return builtin('Favorites', 'favorites', this.favoriteIds());
      case 'search':
        return builtin('Search Jira', 'search', []);
    }

    const lists = collectionLists(collectionId)?.filter((id) => this.paths.has(id));
    if (lists) {
      const rows = this.intersectionIds(lists).map((id) => this.row(id));
      const board = this.board(undefined, view, rows);
      return {
        ...base,
        title: lists.map((id) => this.paths.get(id)).join(' + ') || 'No lists selected',
        kind: 'lists',
        manualOrder: false,
        acceptsDrops: false,
        rows,
        board: board.columns,
        boardRows: board.extraRows,
        selectedLists: lists,
        listFacets: this.listFacets(rows, lists),
      };
    }

    const containerId = collectionContainerId(collectionId);
    const container = containerId ? this.containerById.get(containerId) : undefined;
    if (!container) {
      return undefined;
    }
    const title = this.paths.get(container.id) ?? container.name;

    if (container.kind === 'smart') {
      const smart = this.smartRows(container);
      const board = this.board(undefined, view, smart.rows);
      return {
        ...base,
        title,
        kind: 'smart',
        manualOrder: false,
        acceptsDrops: false,
        rows: smart.rows,
        complete: smart.complete,
        incompleteReason: smart.reason,
        board: board.columns,
        boardRows: board.extraRows,
      };
    }

    const includeNested = container.kind === 'folder' && view.includeNested;
    const rows = this.containerRows(container.id, includeNested);
    const board = this.board(container, view, rows);
    return {
      ...base,
      title,
      kind: container.kind,
      manualOrder: !includeNested,
      acceptsDrops: true,
      rows,
      board: board.columns,
      boardRows: board.extraRows,
      selectedLists: [container.id],
      listFacets: this.listFacets(this.containerRows(container.id, true), [container.id]),
    };
  }
}
