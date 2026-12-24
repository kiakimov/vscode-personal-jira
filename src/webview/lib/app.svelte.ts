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
import {
  applyFilters,
  localDay,
  matchesFilters,
  sortRows,
  withExistingLists,
} from '../../shared/filters';
import { calendarDays } from './calendar';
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

/** How long an issue must stay selected alone before its update counts as read. */
const READ_DELAY_MS = 2000;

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
  /** Maximum height of the calendar's unscheduled strip in pixels; the splitter changes it. */
  unscheduledHeight = $state(96);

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
  activeFilters = $derived.by<FilterState>(() =>
    withExistingLists(this.view.filters, (id) => this.containerIds.has(id))
  );

  /** Lists that are open now (the collection itself or an intersection). */
  openLists = $derived(new Set(this.payload?.selectedLists ?? []));

  /** Rows after sorting and filtering, in display order. */
  visibleRows = $derived(applyFilters(sortRows(this.rows, this.view.sort), this.activeFilters));

  /** Visible issue IDs in display order, without duplicates. */
  visibleIds = $derived([...new Set(this.visibleRows.map((row) => row.issue.id))]);

  /** Selected issue IDs as a set. */
  selectedSet = $derived(new Set(this.selected));

  /**
   * True after the first key or pointer press in this page. A selection that
   * was restored after a reload is not read before the user acts.
   */
  userActive = $state(false);

  /** True while this page has the focus. A hidden or background tab reads nothing. */
  pageFocused = $state(document.hasFocus());

  /**
   * The only selected unread issue that the read timer may read, with its
   * newest change when it was chosen. A manual read or unread mark of that
   * issue clears it, so the timer never overrides the user.
   */
  readCandidate = $state.raw<{ issueId: string; newest: string } | null>(null);

  /** The only selected issue, or null for none or several. Changes only with the value. */
  soleSelected = $derived(this.selected.length === 1 ? this.selected[0] : null);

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

  /** True for the automatically filled "Notifications" collection. */
  isUpdated = $derived(this.payload?.kind === 'updated');

  /**
   * Visible board cards per column. The host sends only the shown columns;
   * filters hide cards and never change their order.
   */
  boardCards = $derived.by(() => {
    const result = new Map<string, IssueRow[]>();
    for (const column of this.payload?.board ?? []) {
      const rows: IssueRow[] = [];
      for (const id of column.issueIds) {
        const row = this.rowById.get(id);
        if (row && matchesFilters(row, this.activeFilters)) {
          rows.push(row);
        }
      }
      result.set(column.id, rows);
    }
    return result;
  });

  /**
   * Issues that the current view displays: filtered rows in the table and the
   * compact list, cards in the board, items of the shown month grid in the calendar.
   */
  displayedIds = $derived.by<string[]>(() => {
    if (this.view.mode === 'board') {
      return [...new Set([...this.boardCards.values()].flat().map((row) => row.issue.id))];
    }
    if (this.view.mode === 'calendar') {
      const days = calendarDays(this.calendarMonth);
      const first = days[0];
      const last = days[days.length - 1];
      const inGrid = (day: string | undefined) => Boolean(day) && day! >= first && day! <= last;
      return this.visibleIds.filter((id) => {
        const row = this.rowById.get(id);
        return (
          row !== undefined &&
          (inGrid(row.meta.personalDue) || (!row.issue.unavailable && inGrid(row.issue.dueDate)))
        );
      });
    }
    return this.visibleIds;
  });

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
      this.loadDetails(this.detailId);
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

  /** Newest change ID of the issue's update as the user sees it, if any. */
  seenChangeId(issueId: string): string | undefined {
    const changes = this.rowById.get(issueId)?.update?.changes;
    return changes?.length ? changes[changes.length - 1].id : undefined;
  }

  /**
   * Newest seen change ID per issue with an update. The host acts only when it
   * still matches, so a newer change from another window is not lost.
   */
  seenChanges(issueIds: string[]): Record<string, string> {
    const seen: Record<string, string> = {};
    for (const id of issueIds) {
      const changeId = this.seenChangeId(id);
      if (changeId) {
        seen[id] = changeId;
      }
    }
    return seen;
  }

  /** Sends loadDetails with the newest change the user sees. */
  private loadDetails(issueId: string): void {
    const seenChangeId = this.seenChangeId(issueId);
    send({ type: 'loadDetails', issueId, ...(seenChangeId ? { seenChangeId } : {}) });
  }

  /** True when at least one of the issues has changes that are not dismissed. */
  hasUpdates(issueIds: string[]): boolean {
    return issueIds.some((id) => this.rowById.get(id)?.update);
  }

  /**
   * Removes issues from the "Notifications" collection. Rows leave that collection
   * and lose their change marker at once; Jira is not changed.
   */
  dismissUpdates(issueIds: string[]): void {
    if (issueIds.length === 0) {
      return;
    }
    // Read the seen changes before the rows change locally.
    const seen = this.seenChanges(issueIds);
    const ids = new Set(issueIds);
    const clear = (rows: IssueRow[]) =>
      rows.map((row) =>
        ids.has(row.issue.id) && row.update ? { ...row, update: undefined } : row
      );
    if (this.payload) {
      const rows = this.isUpdated
        ? this.payload.rows.filter((row) => !ids.has(row.issue.id))
        : clear(this.payload.rows);
      this.payload = { ...this.payload, rows, boardRows: clear(this.payload.boardRows ?? []) };
    }
    if (this.search) {
      this.search = { ...this.search, rows: clear(this.search.rows) };
    }
    if (this.isUpdated) {
      this.selected = this.selected.filter((id) => !ids.has(id));
      if (this.detailId && ids.has(this.detailId)) {
        this.detailId = null;
      }
    }
    send({ type: 'dismissUpdates', issueIds, seen });
  }

  /** True when at least one of the issues has an unread update. */
  hasUnread(issueIds: string[]): boolean {
    return issueIds.some((id) => this.rowById.get(id)?.update?.unread);
  }

  /** True when at least one of the issues has an update that is already read. */
  hasRead(issueIds: string[]): boolean {
    return issueIds.some((id) => {
      const update = this.rowById.get(id)?.update;
      return update !== undefined && !update.unread;
    });
  }

  /** Sets the unread state of updates in the local rows. */
  private patchUpdates(issueIds: string[], unread: boolean): void {
    const ids = new Set(issueIds);
    const patch = (rows: IssueRow[]) =>
      rows.map((row) =>
        ids.has(row.issue.id) && row.update && row.update.unread !== unread
          ? { ...row, update: { ...row.update, unread } }
          : row
      );
    if (this.payload && this.hasUpdates(issueIds)) {
      this.payload = {
        ...this.payload,
        rows: patch(this.payload.rows),
        boardRows: patch(this.payload.boardRows ?? []),
      };
    }
    if (this.search) {
      this.search = { ...this.search, rows: patch(this.search.rows) };
    }
  }

  /** Marks updates as read or unread. Issues without an update are skipped. */
  markRead(issueIds: string[], read: boolean): void {
    const ids = issueIds.filter((id) => this.rowById.get(id)?.update);
    if (ids.length === 0) {
      return;
    }
    this.dropReadCandidate(ids);
    const seen = this.seenChanges(ids);
    this.patchUpdates(ids, !read);
    send({ type: 'markUpdatesRead', issueIds: ids, read, seen });
  }

  /**
   * Chooses the read candidate when the only selected issue changes. Only an
   * unread issue is a candidate; its newest change is kept, so a change that
   * arrives later is not read without the user seeing it.
   */
  chooseReadCandidate(issueId: string | null): void {
    const newest = issueId ? this.seenChangeId(issueId) : undefined;
    this.readCandidate =
      issueId && newest && this.rowById.get(issueId)?.update?.unread ? { issueId, newest } : null;
  }

  /** A manual mark of the candidate ends its automatic reading. */
  private dropReadCandidate(issueIds: string[]): void {
    if (this.readCandidate && issueIds.includes(this.readCandidate.issueId)) {
      this.readCandidate = null;
    }
  }

  /** Issues on screen: the displayed ones, and in the calendar also the unscheduled strip. */
  onScreenIds = $derived.by(
    () =>
      new Set(
        this.view.mode === 'calendar'
          ? [
              ...this.displayedIds,
              ...this.visibleIds.filter((id) => !this.rowById.get(id)?.meta.personalDue),
            ]
          : this.displayedIds
      )
  );

  /**
   * Starts the read timer of the candidate. Like a previewed email, its update
   * becomes read after READ_DELAY_MS of continuous focus and visibility (the
   * caller cancels the timer when either ends), unless the candidate changed
   * or a newer change arrived.
   *
   * @returns Stops the timer.
   */
  readAfterSelection(candidate: { issueId: string; newest: string }): () => void {
    const timer = setTimeout(() => {
      const { issueId, newest } = candidate;
      if (
        this.readCandidate === candidate &&
        this.rowById.get(issueId)?.update?.unread &&
        this.seenChangeId(issueId) === newest
      ) {
        this.markRead([issueId], true);
      }
    }, READ_DELAY_MS);
    return () => clearTimeout(timer);
  }

  /** Shift+U: marks unread updates as read, or all as unread when none is unread. */
  toggleRead(issueIds: string[]): void {
    this.markRead(issueIds, this.hasUnread(issueIds));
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

  /**
   * Issue whose details were open when the current click sequence began. The
   * first click of a double click may already switch the details to the row.
   */
  private detailsAtFirstClick: string | null = null;

  /** Call first in a row click handler. */
  noteClick(event: MouseEvent): void {
    if (event.detail <= 1) {
      this.detailsAtFirstClick = this.detailId;
    }
  }

  /** Double click: opens the details of an issue, or closes them when they showed it already. */
  toggleDetails(issueId: string): void {
    if (this.detailId !== issueId) {
      this.openDetails(issueId);
    } else if (this.detailsAtFirstClick === issueId) {
      this.closeDetails();
    }
    // Otherwise the first click already switched the details to this issue.
  }

  /** Opens the detail pane and requests details. */
  openDetails(issueId: string): void {
    this.detailId = issueId;
    // The host marks the update as read when it loads details; only the view
    // is updated here, so no second message is sent.
    this.loadDetails(issueId);
    this.dropReadCandidate([issueId]);
    this.patchUpdates([issueId], false);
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
