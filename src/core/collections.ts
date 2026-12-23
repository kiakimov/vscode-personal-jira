/**
 * Builds the collections that the sidebar and the editor tab show.
 *
 * Jira snapshots and personal data are joined here. Nothing here writes data.
 */
import { applyFilters, personalPriorityRank } from '../shared/filters';
import {
  collectionTags,
  defaultViewState,
  type TagFacet,
  type BoardColumn,
  type CollectionId,
  type CollectionPayload,
  type Container,
  type ContainerInfo,
  type IssueRow,
  type IssueSnapshot,
  type ViewState,
} from '../shared/types';
import type { CacheDoc } from '../store/cache';
import { childrenOf, containerPath, membershipsOf, subtreeIds, type PersonalDoc } from './personal';

/** Query ID of the "Assigned to me" result in the cache. */
export const ASSIGNED_QUERY = 'assigned';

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
  | 'selectedTags'
  | 'tagFacets'
  | 'noteTags'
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

/** Joins Jira and personal data for issues. */
export class CollectionBuilder {
  private readonly placementsByIssue = new Map<string, string[]>();
  private readonly paths = new Map<string, string>();

  constructor(
    private readonly doc: PersonalDoc,
    private readonly cache: CacheDoc,
    private readonly now: Date = new Date()
  ) {
    for (const membership of this.orderedMemberships()) {
      const list = this.placementsByIssue.get(membership.issueId) ?? [];
      list.push(membership.containerId);
      this.placementsByIssue.set(membership.issueId, list);
    }
    for (const container of doc.containers) {
      this.paths.set(container.id, containerPath(doc, container.id));
    }
  }

  /** Containers in tree order (depth first, manual order). */
  orderedContainers(): Container[] {
    const result: Container[] = [];
    const visit = (parentId: string | null) => {
      for (const child of childrenOf(this.doc, parentId)) {
        result.push(child);
        visit(child.id);
      }
    };
    visit(null);
    return result;
  }

  /** Memberships in tree order, then in manual order. */
  private orderedMemberships() {
    return this.orderedContainers().flatMap((container) => membershipsOf(this.doc, container.id));
  }

  /** Builds a row for one issue. */
  row(issueId: string, sourceContainerId?: string): IssueRow {
    return {
      issue: this.cache.issues[issueId] ?? placeholder(issueId),
      meta: this.doc.meta[issueId] ?? {},
      placements: (this.placementsByIssue.get(issueId) ?? []).map((containerId) => ({
        containerId,
        path: this.paths.get(containerId) ?? '',
      })),
      ...(sourceContainerId ? { sourceContainerId } : {}),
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

  /** Unique issue IDs of all manual placements. */
  allPlacedIds(): string[] {
    return [...new Set(this.orderedMemberships().map((membership) => membership.issueId))];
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
  trackedIds(): string[] {
    return [...new Set([...this.allPlacedIds(), ...Object.keys(this.doc.meta)])];
  }

  /**
   * Rows of a folder or list.
   * With nested containers, an issue appears once, at its first placement.
   */
  containerRows(containerId: string, includeNested: boolean): IssueRow[] {
    const ids = includeNested ? subtreeIds(this.doc, containerId) : [containerId];
    const order = this.orderedContainers().map((container) => container.id);
    ids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const seen = new Set<string>();
    const rows: IssueRow[] = [];
    for (const id of ids) {
      for (const membership of membershipsOf(this.doc, id)) {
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
      ? applyFilters(rows, container.localFilter, this.now)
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

  /** Grouping tags with the number of issues, sorted by name. Note tags are left out. */
  groupingTags(): TagFacet[] {
    const notes = new Set(this.doc.settings.noteTags);
    const counts = new Map<string, number>();
    for (const meta of Object.values(this.doc.meta)) {
      for (const tag of meta.tags ?? []) {
        if (!notes.has(tag)) {
          counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
      }
    }
    return [...counts]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }

  /**
   * Issues that have all selected tags, most important first.
   * Without selected tags: every issue with at least one grouping tag.
   */
  taggedIds(selected: string[]): string[] {
    const notes = new Set(this.doc.settings.noteTags);
    return Object.entries(this.doc.meta)
      .filter(([, meta]) => {
        const tags = meta.tags ?? [];
        return selected.length
          ? selected.every((tag) => tags.includes(tag))
          : tags.some((tag) => !notes.has(tag));
      })
      .map(([id]) => id)
      .sort((a, b) => {
        const rank =
          personalPriorityRank(this.doc.meta[a]?.personalPriority) -
          personalPriorityRank(this.doc.meta[b]?.personalPriority);
        return (
          rank ||
          (this.cache.issues[a]?.key ?? a).localeCompare(
            this.cache.issues[b]?.key ?? b,
            undefined,
            { numeric: true }
          )
        );
      });
  }

  /** Other grouping tags of the rows, for narrowing the selection. */
  tagFacets(rows: IssueRow[], selected: string[]): TagFacet[] {
    const skip = new Set([...selected, ...this.doc.settings.noteTags]);
    const counts = new Map<string, number>();
    for (const row of rows) {
      for (const tag of row.meta.tags ?? []) {
        if (!skip.has(tag)) {
          counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
      }
    }
    return [...counts]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  /** Container summaries for pickers. */
  containerInfos(): ContainerInfo[] {
    return this.orderedContainers().map((container) => ({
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
      case 'assigned':
        return this.assignedIds().length;
      case 'all':
        return this.allPlacedIds().length;
      case 'favorites':
        return this.favoriteIds().length;
      case 'search':
        return 0;
      default: {
        const notes = new Set(this.doc.settings.noteTags);
        const tags = collectionTags(collectionId)?.filter((tag) => !notes.has(tag));
        if (tags) {
          return this.taggedIds(tags).length;
        }
        const id = collectionContainerId(collectionId);
        const container = id ? this.doc.containers.find((item) => item.id === id) : undefined;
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
        ...childrenOf(this.doc, container.id)
          .filter((child) => child.kind !== 'smart')
          .map((child) => child.id),
        container.id,
      ];
    }
    if (container.kind === 'list') {
      return childrenOf(this.doc, container.parentId)
        .filter((sibling) => sibling.kind === 'list')
        .map((sibling) => sibling.id);
    }
    return [];
  }

  /**
   * Board columns for the view settings.
   * Without a container (inbox, tags, smart lists, search) the columns show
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
      const column = this.doc.containers.find((item) => item.id === id)!;
      const issueIds = membershipsOf(this.doc, id)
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
    return { ...defaultViewState(), ...this.doc.views[collectionId] };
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
      selectedTags: [] as string[],
      tagFacets: [] as TagFacet[],
      noteTags: this.doc.settings.noteTags,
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

    const notes = new Set(this.doc.settings.noteTags);
    const tags = collectionTags(collectionId)?.filter((tag) => !notes.has(tag));
    if (tags) {
      const rows = this.taggedIds(tags).map((id) => this.row(id));
      const board = this.board(undefined, view, rows);
      return {
        ...base,
        title: tags.length ? `Tags: ${tags.join(' + ')}` : 'All tagged issues',
        kind: 'tags',
        manualOrder: false,
        acceptsDrops: false,
        rows,
        board: board.columns,
        boardRows: board.extraRows,
        selectedTags: tags,
        tagFacets: this.tagFacets(rows, tags),
      };
    }

    const containerId = collectionContainerId(collectionId);
    const container = containerId
      ? this.doc.containers.find((item) => item.id === containerId)
      : undefined;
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
    };
  }
}
