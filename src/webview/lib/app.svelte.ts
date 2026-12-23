/**
 * State of the editor tab: host data, view settings and UI-local state.
 *
 * Host data arrives in full payloads. UI-local state (selection, open pane,
 * scroll position) survives payload updates of the same collection and is
 * persisted per collection with `vscode.setState`.
 */
import type { HostToWebview } from '../../shared/protocol';
import {
  defaultViewState,
  type CollectionPayload,
  type FilterState,
  type IssueDetails,
  type IssueRow,
  type PersonalPriority,
  type SearchState,
  type ViewState,
} from '../../shared/types';
import { applyFilters, localDay, sortRows } from '../../shared/filters';
import { vscode } from '../stores/vscode.svelte';
import { send, sendMeta, type MetaPatch } from './messages';
import { reorderRows } from './order';

/** UI-local state of one collection. */
interface UiLocal {
  /** Selected issue IDs. */
  selected: string[];
  /** Issue that has keyboard focus. */
  focused: string | null;
  /** Issue shown in the detail pane. */
  detailId: string | null;
  /** Scroll offset of the main area. */
  scrollTop: number;
  /** Whether the column menu is open. */
  columnMenuOpen: boolean;
  /** Month shown in the calendar (YYYY-MM). */
  calendarMonth: string;
}

/** State persisted with `vscode.setState`. */
interface PersistedState {
  /** Profile (Jira site and account) that the state belongs to. */
  profile?: string;
  /** UI-local state per collection ID. */
  ui: Record<string, UiLocal>;
}

/** Profile of this page, set by the host on the body element. */
function pageProfile(): string | undefined {
  return typeof document === 'undefined' ? undefined : document.body?.dataset?.profile;
}

/** An open context menu. */
export interface MenuState {
  /** Menu position in viewport pixels. */
  x: number;
  y: number;
  /** Issues the menu acts on. */
  issueIds: string[];
  /** Source list of the issues, when it is known (board columns). */
  fromContainerId?: string;
  /** Element that gets focus back when the menu closes. */
  returnFocus: HTMLElement | null;
}

/** Delay before a typed filter text goes to the host. */
const TEXT_DEBOUNCE_MS = 250;

/** How long a notice stays visible. */
const NOTICE_MS = 5000;

function currentMonth(): string {
  return localDay(new Date()).slice(0, 7);
}

function emptyUi(): UiLocal {
  return {
    selected: [],
    focused: null,
    detailId: null,
    scrollTop: 0,
    columnMenuOpen: false,
    calendarMonth: currentMonth(),
  };
}

/** Applies a personal data patch to a meta object. `null` removes the field. */
function patchMeta(meta: IssueRow['meta'], patch: MetaPatch): IssueRow['meta'] {
  const next: Record<string, unknown> = { ...meta };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }
  return next as IssueRow['meta'];
}

/** Application state of the editor tab. */
class AppState {
  /** Current collection from the host. */
  payload = $state<CollectionPayload | null>(null);
  /** View settings, updated immediately on local changes. */
  view = $state<ViewState>(defaultViewState());
  /** Search state for the search collection. */
  search = $state<SearchState | null>(null);
  /** Loaded issue details by issue ID. */
  details = $state<Record<string, IssueDetails>>({});

  /** Selected issue IDs. */
  selected = $state<string[]>([]);
  /** Start of a Shift range selection. */
  anchor = $state<string | null>(null);
  /** Issue with keyboard focus. */
  focused = $state<string | null>(null);
  /** Issue shown in the detail pane. */
  detailId = $state<string | null>(null);
  /** Whether the column menu is open. */
  columnMenuOpen = $state(false);
  /** Calendar month (YYYY-MM). */
  calendarMonth = $state(currentMonth());
  /** Open context menu. */
  menu = $state<MenuState | null>(null);
  /** Short notification text. */
  notice = $state<string | null>(null);
  /** Scroll offset to restore after a render, or null. */
  restoreScroll = $state<number | null>(null);
  /** Incremented to ask the list to move DOM focus to `focused`. */
  focusRequest = $state(0);

  /** Last known scroll offset of the main area. Not reactive. */
  scrollTop = 0;

  private textTimer: ReturnType<typeof setTimeout> | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private persisted: PersistedState = { ui: {} };
  private firstPayload = true;

  /** Rows of the current collection in manual or query order. */
  rows = $derived.by<IssueRow[]>(() => {
    if (!this.payload) {
      return [];
    }
    return this.payload.kind === 'search' ? (this.search?.rows ?? []) : this.payload.rows;
  });

  /** IDs of all personal folders and lists that still exist. */
  containerIds = $derived(
    new Set((this.payload?.containers ?? []).map((container) => container.id))
  );

  /**
   * Filters as applied locally. A list filter ignores folders and lists that
   * no longer exist; a filter left with no existing list is dropped.
   */
  activeFilters = $derived.by<FilterState>(() => {
    const filters = this.view.filters;
    if (!filters.lists?.length) {
      return filters;
    }
    const lists = filters.lists.filter((id) => this.containerIds.has(id));
    if (lists.length === filters.lists.length) {
      return filters;
    }
    const next: FilterState = { ...filters, lists };
    if (lists.length === 0) {
      delete next.lists;
    }
    return next;
  });

  /** Lists that are open now (the collection itself or an intersection). */
  openLists = $derived(new Set(this.payload?.selectedLists ?? []));

  /** Rows after sorting and filtering, in display order. */
  visibleRows = $derived(applyFilters(sortRows(this.rows, this.view.sort), this.activeFilters));

  /** Visible issue IDs in display order, without duplicates. */
  visibleIds = $derived([...new Set(this.visibleRows.map((row) => row.issue.id))]);

  /** Selected issue IDs as a set. */
  selectedSet = $derived(new Set(this.selected));

  /** First row of each issue ID, including search rows and board-only rows. */
  rowById = $derived.by(() => {
    const map = new Map<string, IssueRow>();
    for (const row of [
      ...(this.payload?.rows ?? []),
      ...(this.search?.rows ?? []),
      ...(this.payload?.boardRows ?? []),
    ]) {
      if (!map.has(row.issue.id)) {
        map.set(row.issue.id, row);
      }
    }
    return map;
  });

  /** True when the collection is a personal folder or list. */
  isContainer = $derived(this.payload?.kind === 'list' || this.payload?.kind === 'folder');

  /** Container ID of the collection, without the `container:` prefix. */
  containerId = $derived(
    this.payload?.id.startsWith('container:') ? this.payload.id.slice('container:'.length) : null
  );

  /** Why manual reordering is not possible now, or null when it is possible. */
  reorderBlockedReason = $derived.by<string | null>(() => {
    if (!this.payload?.manualOrder || !this.containerId) {
      return 'This view has no manual order';
    }
    if (this.view.sort) {
      return 'Sorting by column — switch to My order to reorder';
    }
    if (this.view.includeNested) {
      return 'Nested lists are included — turn off Include nested to reorder';
    }
    return null;
  });

  constructor() {
    // State of another Jira account is never restored.
    const saved = vscode.getState<PersistedState>();
    if (saved && typeof saved === 'object' && saved.ui && saved.profile === pageProfile()) {
      this.persisted = saved;
    }
    this.persisted.profile = pageProfile();
  }

  /** Handles one message from the host. */
  handleMessage(message: HostToWebview): void {
    switch (message.type) {
      case 'collection':
        this.receiveCollection(message.payload);
        break;
      case 'search':
        this.search = message.state;
        break;
      case 'details':
        this.details = { ...this.details, [message.details.issueId]: message.details };
        break;
      case 'selectIssue':
        this.selected = [message.issueId];
        this.anchor = message.issueId;
        this.focused = message.issueId;
        this.openDetails(message.issueId);
        this.focusRequest++;
        break;
      case 'notice':
        this.showNotice(message.message);
        break;
    }
  }

  private receiveCollection(payload: CollectionPayload): void {
    const previousId = this.payload?.id;
    if (previousId !== payload.id) {
      if (previousId !== undefined) {
        this.persist();
      }
      if (this.textTimer && this.payload) {
        // Save the typed filter text of the previous collection before leaving it.
        send({
          type: 'setView',
          collectionId: this.payload.id,
          patch: { filters: this.view.filters },
        });
      }
      const saved = this.persisted.ui[payload.id];
      const ui = saved ? { ...emptyUi(), ...saved } : emptyUi();
      const restoreAll = this.firstPayload;
      this.selected = restoreAll ? ui.selected : [];
      this.anchor = this.selected[0] ?? null;
      this.focused = restoreAll ? ui.focused : null;
      this.detailId = restoreAll ? ui.detailId : null;
      this.columnMenuOpen = restoreAll ? ui.columnMenuOpen : false;
      this.calendarMonth = ui.calendarMonth;
      this.scrollTop = ui.scrollTop;
      this.restoreScroll = ui.scrollTop;
      this.menu = null;
      this.clearTextTimer();
      if (payload.kind !== 'search') {
        this.search = null;
      }
    }
    this.firstPayload = false;

    const view = { ...defaultViewState(), ...payload.view };
    if (this.textTimer) {
      // Keep the text that the user is typing until it is sent.
      view.filters = { ...view.filters, text: this.view.filters.text };
    }
    this.payload = payload;
    this.view = view;

    if (this.detailId && previousId !== payload.id) {
      send({ type: 'loadDetails', issueId: this.detailId });
    }
  }

  /** Saves UI-local state of the current collection. */
  persist(): void {
    if (!this.payload) {
      return;
    }
    this.persisted = {
      profile: this.persisted.profile,
      ui: {
        ...this.persisted.ui,
        [this.payload.id]: {
          selected: [...this.selected],
          focused: this.focused,
          detailId: this.detailId,
          scrollTop: this.scrollTop,
          columnMenuOpen: this.columnMenuOpen,
          calendarMonth: this.calendarMonth,
        },
      },
    };
    vscode.setState(this.persisted);
  }

  /** Changes view settings locally and on the host. */
  setView(patch: Partial<ViewState>): void {
    if (!this.payload) {
      return;
    }
    this.view = { ...this.view, ...patch };
    send({ type: 'setView', collectionId: this.payload.id, patch });
  }

  /**
   * Changes filters. Filtering is local and immediate.
   *
   * @param filters  New filters.
   * @param debounce True for typed text: the host gets the change after a pause.
   */
  setFilters(filters: FilterState, debounce = false): void {
    this.view = { ...this.view, filters };
    this.clearTextTimer();
    if (debounce) {
      this.textTimer = setTimeout(() => {
        this.textTimer = null;
        this.setView({ filters: this.view.filters });
      }, TEXT_DEBOUNCE_MS);
    } else {
      this.setView({ filters });
    }
  }

  private clearTextTimer(): void {
    if (this.textTimer) {
      clearTimeout(this.textTimer);
      this.textTimer = null;
    }
  }

  /** Changes personal data locally and on the host. */
  setMeta(issueIds: string[], patch: MetaPatch): void {
    if (issueIds.length === 0) {
      return;
    }
    const ids = new Set(issueIds);
    const update = (rows: IssueRow[]) =>
      rows.map((row) =>
        ids.has(row.issue.id) ? { ...row, meta: patchMeta(row.meta, patch) } : row
      );
    if (this.payload) {
      this.payload = {
        ...this.payload,
        rows: update(this.payload.rows),
        boardRows: update(this.payload.boardRows ?? []),
      };
    }
    if (this.search) {
      this.search = { ...this.search, rows: update(this.search.rows) };
    }
    sendMeta(issueIds, patch);
  }

  /** Sets or clears the personal priority. */
  setPriority(issueIds: string[], priority: PersonalPriority | null): void {
    this.setMeta(issueIds, { personalPriority: priority });
  }

  /** Marks issues as favorites, or clears the mark when all are favorites. */
  toggleFavorite(issueIds: string[]): void {
    const all = issueIds.every((id) => this.rowById.get(id)?.meta.favorite);
    this.setMeta(issueIds, { favorite: !all });
  }

  /** Reorders issues in the current container and updates rows immediately. */
  reorder(issueIds: string[], beforeIssueId: string | null): void {
    if (!this.payload || !this.containerId || issueIds.length === 0) {
      return;
    }
    this.payload = {
      ...this.payload,
      rows: reorderRows(this.payload.rows, issueIds, beforeIssueId),
    };
    send({ type: 'reorder', containerId: this.containerId, issueIds, beforeIssueId });
  }

  /** Placements shown as chips: the lists that are open now are left out. */
  chipPlacements(row: IssueRow): IssueRow['placements'] {
    return row.placements.filter((placement) => !this.openLists.has(placement.containerId));
  }

  /**
   * Common source container of the issues, when all rows share one.
   * On the board a selected card can sit in several columns, so the source
   * is unknown there; card menus pass their column explicitly.
   */
  commonSource(issueIds: string[]): string | undefined {
    if (this.view.mode === 'board') {
      return undefined;
    }
    const sources = new Set(issueIds.map((id) => this.rowById.get(id)?.sourceContainerId));
    const [source] = sources;
    return sources.size === 1 && source ? source : undefined;
  }

  /** Asks the host for a target list. */
  pickTarget(mode: 'move' | 'add', issueIds: string[], fromContainerId?: string): void {
    if (issueIds.length === 0) {
      return;
    }
    const from = mode === 'move' ? (fromContainerId ?? this.commonSource(issueIds)) : undefined;
    send({ type: 'pickTarget', mode, issueIds, ...(from ? { fromContainerId: from } : {}) });
  }

  /** True when the issues can be removed from their source lists. */
  canRemove(issueIds: string[]): boolean {
    return (
      this.isContainer &&
      this.view.mode !== 'board' &&
      issueIds.length > 0 &&
      issueIds.every((id) => this.rowById.get(id)?.sourceContainerId)
    );
  }

  /** Removes issues from their source lists, one message per list. */
  removeFromSource(issueIds: string[]): void {
    const groups = new Map<string, string[]>();
    for (const id of issueIds) {
      const source = this.rowById.get(id)?.sourceContainerId;
      if (source) {
        groups.set(source, [...(groups.get(source) ?? []), id]);
      }
    }
    for (const [containerId, ids] of groups) {
      send({ type: 'remove', issueIds: ids, containerId });
    }
  }

  /** Opens the detail pane and requests details. */
  openDetails(issueId: string): void {
    this.detailId = issueId;
    send({ type: 'loadDetails', issueId });
  }

  /** Closes the detail pane and returns focus to the row. */
  closeDetails(): void {
    const id = this.detailId;
    this.detailId = null;
    if (id) {
      this.focused = id;
      this.focusRequest++;
    }
  }

  /** Shows a short notification. */
  showNotice(message: string): void {
    this.notice = message;
    if (this.noticeTimer) {
      clearTimeout(this.noticeTimer);
    }
    this.noticeTimer = setTimeout(() => {
      this.notice = null;
    }, NOTICE_MS);
  }
}

/** The single application state of the editor tab. */
export const app = new AppState();
