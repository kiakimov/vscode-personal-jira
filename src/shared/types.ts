/**
 * Data model shared by the extension host and the webview.
 *
 * Jira data and personal data are separate types. Jira data is a read-only
 * snapshot. Personal data never leaves the local profile storage.
 */

/** Personal priority levels. P0 is the highest. */
export const PERSONAL_PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const;

/** One personal priority level, or `null` for "no priority". */
export type PersonalPriority = (typeof PERSONAL_PRIORITIES)[number];

/** Jira status category keys as returned by Jira Cloud. */
export type StatusCategory = 'new' | 'indeterminate' | 'done' | 'unknown';

/** A Jira user as shown in the UI. */
export interface JiraUser {
  /** Stable Atlassian account ID, when Jira exposes it. */
  accountId?: string;
  /** Display name that respects the user's privacy settings. */
  displayName: string;
}

/** Read-only snapshot of the Jira fields that the lists and views need. */
export interface IssueSnapshot {
  /** Stable Jira issue ID. Personal data is keyed by this value. */
  id: string;
  /** Current issue key. It can change when the issue moves to another project. */
  key: string;
  /** Issue summary (title). */
  summary: string;
  /** Jira status name. */
  status: string;
  /** Jira status category, used for "hide done". */
  statusCategory: StatusCategory;
  /** Jira priority name, if the issue has one. */
  priority?: string;
  /** Current assignee. */
  assignee?: JiraUser;
  /** Issue reporter (author). */
  reporter?: JiraUser;
  /** Issue type name. */
  issueType?: string;
  /** Project key. */
  projectKey?: string;
  /** Project name. */
  projectName?: string;
  /** Last update time in Jira (ISO 8601). */
  updated?: string;
  /** Creation time in Jira (ISO 8601). */
  created?: string;
  /** Jira due date (YYYY-MM-DD). */
  dueDate?: string;
  /** Sprint names, if the site has a sprint field. */
  sprints?: string[];
  /** True when Jira confirmed that the issue is missing or not accessible. */
  unavailable?: boolean;
  /** Time when this snapshot was fetched (ISO 8601). */
  fetchedAt: string;
}

/** Personal data for one issue. It never goes to Jira. */
export interface PersonalMeta {
  /** Personal priority, set once for all lists. */
  personalPriority?: PersonalPriority;
  /** Personal star mark. */
  favorite?: boolean;
  /** Personal note. It is not a Jira comment. */
  note?: string;
  /** Personal due date (YYYY-MM-DD). */
  personalDue?: string;
}

/** Kinds of personal containers. */
export type ContainerKind = 'folder' | 'list' | 'smart';

/** A personal folder, list or smart list. */
export interface Container {
  /** Local unique ID. */
  id: string;
  /** Parent folder ID, or null for the root level. */
  parentId: string | null;
  /** Container kind. */
  kind: ContainerKind;
  /** Display name. */
  name: string;
  /** Manual order among siblings. */
  order: number;
  /** JQL for a smart list. Empty means "all known issues". */
  jql?: string;
  /** Local conditions for a smart list. They are never sent to Jira. */
  localFilter?: FilterState;
}

/** A manual placement of an issue in a folder or list. */
export interface Membership {
  /** Folder or list ID. */
  containerId: string;
  /** Jira issue ID. */
  issueId: string;
  /** Manual position inside the container. Lower comes first. */
  position: number;
}

/** Placement filter values. */
export type PlacementFilter = 'placed' | 'unplaced';

/** Personal due date filter values. */
export type DueFilter = 'overdue' | 'today' | 'week' | 'set' | 'none';

/** Updated-time filter values, in days. */
export type UpdatedFilter = 1 | 7 | 30 | 90;

/**
 * Filter combination. Different fields combine with AND.
 * Several values of one field combine with OR.
 */
export interface FilterState {
  /** Free text that matches the key or the summary. */
  text?: string;
  /** Project keys. */
  projects?: string[];
  /** Issue type names. */
  types?: string[];
  /** Jira priority names. "(none)" matches issues without a priority. */
  jiraPriorities?: string[];
  /** Jira status names. */
  statuses?: string[];
  /** Assignee display names. "(unassigned)" matches issues without an assignee. */
  assignees?: string[];
  /** Reporter display names. */
  reporters?: string[];
  /** Sprint names. */
  sprints?: string[];
  /** Issues updated in Jira within this number of days. */
  updatedWithinDays?: UpdatedFilter;
  /** Personal priorities. "none" matches issues without a personal priority. */
  personalPriorities?: Array<PersonalPriority | 'none'>;
  /** Folders or lists (container IDs) that hold the issue. */
  lists?: string[];
  /** Whether the issue has a manual placement. */
  placement?: PlacementFilter;
  /** Personal due date condition. */
  personalDue?: DueFilter;
  /** Hide issues in the Jira "done" status category. */
  hideDone?: boolean;
  /**
   * Values that hide an issue, by field. Values of one field combine with OR:
   * an issue with any of them is hidden. A value is either shown or hidden.
   */
  exclude?: Partial<Record<ValueFilterKey, string[]>>;
}

/** Filter fields that hold a list of values. */
export const VALUE_FILTER_KEYS = [
  'projects',
  'types',
  'jiraPriorities',
  'statuses',
  'assignees',
  'reporters',
  'sprints',
  'personalPriorities',
  'lists',
] as const;

/** Filter field that holds a list of values. */
export type ValueFilterKey = (typeof VALUE_FILTER_KEYS)[number];

/** Table and compact list columns. */
export const COLUMN_IDS = [
  'personalPriority',
  'key',
  'summary',
  'jiraPriority',
  'status',
  'assignee',
  'project',
  'type',
  'updated',
  'lists',
  'personalDue',
  'jiraDue',
  'reporter',
  'sprint',
] as const;

/** One table column ID. */
export type ColumnId = (typeof COLUMN_IDS)[number];

/** Columns shown by default. */
export const DEFAULT_COLUMNS: ColumnId[] = [
  'personalPriority',
  'key',
  'summary',
  'jiraPriority',
  'status',
  'assignee',
];

/** View modes of one collection. */
export type ViewMode = 'table' | 'compact' | 'board' | 'calendar';

/** Column sort. `null` sort means "my order". */
export interface SortState {
  /** Sorted column. */
  column: ColumnId;
  /** Sort direction. */
  direction: 'asc' | 'desc';
}

/** A named filter combination. */
export interface SavedFilter {
  /** Name chosen by the user. */
  name: string;
  /** Saved filters. */
  filters: FilterState;
}

/** Saved view settings of one collection. */
export interface ViewState {
  /** Current view mode. */
  mode: ViewMode;
  /** Visible columns in display order. */
  columns: ColumnId[];
  /** Column widths in pixels. */
  columnWidths: Partial<Record<ColumnId, number>>;
  /** Column sort, or null for "my order". */
  sort: SortState | null;
  /** Active filters. */
  filters: FilterState;
  /** Named filter combinations. */
  savedFilters: SavedFilter[];
  /** Board grouping. */
  boardGroupBy: 'lists' | 'status';
  /** Lists shown as board columns. Empty means the default columns. */
  boardColumns: string[];
  /** For folders: also show issues of nested containers. */
  includeNested: boolean;
}

/** Default view settings. */
export function defaultViewState(): ViewState {
  return {
    mode: 'table',
    columns: [...DEFAULT_COLUMNS],
    columnWidths: {},
    sort: null,
    filters: {},
    savedFilters: [],
    boardGroupBy: 'lists',
    boardColumns: [],
    includeNested: false,
  };
}

/** Built-in collection IDs. Personal containers use `container:<id>`. */
export type BuiltinCollectionId = 'inbox' | 'updated' | 'assigned' | 'all' | 'favorites' | 'search';

/** One change of a Jira issue, as shown in the "Notifications" collection. */
export interface IssueChange {
  /** Stable ID used to merge the same change seen by two refreshes. */
  id: string;
  /** Time of the change in Jira (ISO 8601). */
  at: string;
  /** Who made the change, if Jira reports it. */
  author?: string;
  /** True when the signed-in user made the change. */
  byMe?: boolean;
  /** Changed field name, for example "status", or a short event such as "New in Inbox". */
  field: string;
  /** Old value as text, shortened. */
  from?: string;
  /** New value as text, shortened. */
  to?: string;
}

/**
 * Changes of one issue that the user has not dismissed yet.
 * Entries are added automatically and removed only by the user.
 */
export interface IssueUpdate {
  /** Jira issue ID. */
  issueId: string;
  /** Time of the newest change (ISO 8601). Sorts the "Notifications" collection. */
  lastChangedAt: string;
  /** Changes, oldest first. The list is capped. */
  changes: IssueChange[];
  /**
   * True until the user reads the update (opens the issue details or marks it
   * as read). A new change makes it unread again. Only unread updates count
   * on the activity bar badge.
   */
  unread: boolean;
}

/**
 * Collection ID shown in the editor tab.
 * `lists:<json array>` selects issues that are in all listed folders or lists.
 */
export type CollectionId = BuiltinCollectionId | `container:${string}` | `lists:${string}`;

/**
 * Collection ID for a selection of folders or lists.
 * One container opens the container itself; several open their intersection.
 */
export function listsCollectionId(containerIds: string[]): CollectionId {
  const ids = [...new Set(containerIds)].sort();
  return ids.length === 1 ? `container:${ids[0]}` : `lists:${JSON.stringify(ids)}`;
}

/** Container IDs of an intersection collection, or undefined for other collections. */
export function collectionLists(collectionId: string): string[] | undefined {
  if (!collectionId.startsWith('lists:')) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(collectionId.slice('lists:'.length));
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === 'string')
      : undefined;
  } catch {
    return undefined;
  }
}

/** Another folder or list that can narrow the current selection. */
export interface ListFacet {
  /** Container ID. */
  containerId: string;
  /** Container path, for example "Work / Today". */
  path: string;
  /** Number of issues in the current selection that are also in this container. */
  count: number;
}

/** A placement of an issue, as shown in the UI. */
export interface PlacementInfo {
  /** Container ID. */
  containerId: string;
  /** Container path, for example "Work / Today". */
  path: string;
  /** Container name as entered. It may itself contain " / ". */
  name: string;
}

/** One issue row prepared for the UI. */
export interface IssueRow {
  /** Jira snapshot. */
  issue: IssueSnapshot;
  /** Personal data. */
  meta: PersonalMeta;
  /** All manual placements of the issue. */
  placements: PlacementInfo[];
  /**
   * The container that holds this row in the current collection.
   * Set only when the source is unambiguous (folder or list views).
   */
  sourceContainerId?: string;
  /** Changes that the user has not dismissed yet, if any. */
  update?: IssueUpdate;
}

/** A board column. */
export interface BoardColumn {
  /** Container ID, or a status name for status grouping. */
  id: string;
  /** Column title. */
  title: string;
  /** Issue IDs in the column order. */
  issueIds: string[];
  /** Whether issues can be dropped into the column. */
  droppable: boolean;
}

/** Container summary for menus and pickers. */
export interface ContainerInfo {
  /** Container ID. */
  id: string;
  /** Container kind. */
  kind: ContainerKind;
  /** Full path, for example "Work / Today". */
  path: string;
  /** Parent folder ID. */
  parentId: string | null;
}

/** Synchronization status for the UI. */
export interface SyncInfo {
  /** True while a refresh runs. */
  loading: boolean;
  /** Last successful refresh time (ISO 8601). */
  lastSyncAt?: string;
  /** Last error message, if the last refresh failed. */
  error?: string;
  /** Progress text, for example "Page 2". */
  progress?: string;
}

/** Everything the editor tab needs to show one collection. */
export interface CollectionPayload {
  /** Collection ID. */
  id: CollectionId;
  /** Collection title. */
  title: string;
  /** Collection kind. */
  kind: BuiltinCollectionId | ContainerKind | 'lists';
  /**
   * Selected folders or lists: the container itself for kinds "folder" and
   * "list", all intersected containers for kind "lists", empty otherwise.
   */
  selectedLists: string[];
  /**
   * Other folders and lists that hold rows of the current folder, list or
   * intersection, with counts. Choosing one narrows the selection. Empty for
   * other kinds.
   */
  listFacets: ListFacet[];
  /** True when rows have a manual order that the user can change. */
  manualOrder: boolean;
  /** True when issues can be dropped into this collection. */
  acceptsDrops: boolean;
  /** Rows in manual order (or in query order for query-based collections). */
  rows: IssueRow[];
  /** False when the underlying query result is not complete. */
  complete: boolean;
  /** Explanation of an incomplete result. */
  incompleteReason?: string;
  /** Board columns for the current settings. */
  board: BoardColumn[];
  /**
   * Rows that board columns reference but `rows` does not contain, for
   * example issues of sibling lists. Table and compact views ignore them.
   */
  boardRows: IssueRow[];
  /** All personal containers, for "Move to" and "Add to" menus. */
  containers: ContainerInfo[];
  /** Saved view settings. */
  view: ViewState;
  /** Synchronization status. */
  sync: SyncInfo;
  /** Whether an undo step is available. */
  canUndo: boolean;
  /** Jira site URL, for display only. */
  siteUrl?: string;
  /** True when the user is signed in. */
  signedIn: boolean;
  /** Whether the bar with actions for the selected issues is shown. */
  selectionToolbar: boolean;
  /** Font size in pixels of the Table and Compact views; absent for the VS Code UI font size. */
  listFontSize?: number;
}

/** Inline content of a Jira rich text document, simplified for safe rendering. */
export type RichInline =
  | { type: 'text'; text: string; marks?: Array<'strong' | 'em' | 'code' | 'strike' | 'underline'> }
  | { type: 'link'; text: string; href: string }
  | { type: 'mention'; text: string }
  | { type: 'break' };

/** Block content of a Jira rich text document, simplified for safe rendering. */
export type RichBlock =
  | { type: 'paragraph'; content: RichInline[] }
  | { type: 'heading'; level: number; content: RichInline[] }
  | { type: 'list'; ordered: boolean; items: RichBlock[][] }
  | { type: 'code'; text: string }
  | { type: 'quote'; content: RichBlock[] }
  | { type: 'rule' }
  | { type: 'unsupported'; text: string };

/** A Jira comment prepared for display. */
export interface IssueComment {
  /** Comment ID. */
  id: string;
  /** Comment author. */
  author?: string;
  /** Creation time (ISO 8601). */
  created?: string;
  /** Comment body. */
  body: RichBlock[];
}

/** Issue details loaded on demand. */
export interface IssueDetails {
  /** Jira issue ID. */
  issueId: string;
  /** Browse URL of the issue. */
  url: string;
  /** Description blocks. */
  description: RichBlock[];
  /** Comments the user can read. */
  comments: IssueComment[];
  /** Total number of comments in Jira. */
  commentTotal: number;
  /** Error text, if loading failed. */
  error?: string;
}

/** Search result state for the "Search Jira" collection. */
export interface SearchState {
  /** Query as typed by the user. */
  query: string;
  /** JQL sent to Jira, shown for transparency. */
  jql?: string;
  /** Found rows. */
  rows: IssueRow[];
  /** False when not all pages were loaded. */
  complete: boolean;
  /** True while the search runs. */
  loading: boolean;
  /** Progress text. */
  progress?: string;
  /** Error text. */
  error?: string;
}
