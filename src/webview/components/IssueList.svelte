<!--
  Table and compact list of issues. Both variants share selection, keyboard
  navigation and manual reordering. Positions refer to visible rows only.
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { ColumnId, IssueRow, PersonalPriority } from '../../shared/types';
  import { app } from '../lib/app.svelte';
  import { send } from '../lib/messages';
  import { issueTypeTone, jiraPriorityTone, toneClass } from '../lib/tones';
  import {
    cellText,
    COLUMN_LABELS,
    DEFAULT_WIDTHS,
    isTextTarget,
    JIRA_PRIORITY_HINT,
  } from '../lib/format';
  import {
    beforeIdAt,
    clickSelection,
    isNoopMove,
    keyboardMoveTarget,
  } from '../lib/order';
  import ColumnMenu from './ColumnMenu.svelte';
  import Icon from './Icon.svelte';
  import PersonalBadge from './PersonalBadge.svelte';
  import ChangeLine from './ChangeLine.svelte';
  import ChangeMarker from './ChangeMarker.svelte';
  import RowChips from './RowChips.svelte';

  let { compact = false }: { compact?: boolean } = $props();

  let listEl = $state<HTMLElement>();
  let dragIds: string[] = [];
  let dropTarget = $state<{ id: string; after: boolean } | null>(null);
  let liveWidths = $state<Partial<Record<ColumnId, number>>>({});

  const view = $derived(app.view);
  const showHandles = $derived(Boolean(app.payload?.manualOrder));
  const blocked = $derived(app.reorderBlockedReason);
  const canReorder = $derived(blocked === null);
  /** Column that shows the list chips and, in Notifications, the change line. */
  const lineColumn = $derived(
    view.columns.includes('summary')
      ? 'summary'
      : view.columns.includes('key')
        ? 'key'
        : (view.columns[0] ?? null)
  );
  /** Column that shows the change marker: Key, or the first shown column. */
  const markerColumn = $derived(
    view.columns.includes('key') ? 'key' : (view.columns[0] ?? null)
  );

  /** True for columns that show plain text, which gets a tooltip. */
  function plainColumn(column: ColumnId): boolean {
    return !['personalPriority', 'key', 'jiraPriority'].includes(column);
  }

  /** Visible rows with unique keys. A folder with nested lists can show one issue twice. */
  const entries = $derived.by(() => {
    const seen = new Map<string, number>();
    return app.visibleRows.map((row) => {
      const base = `${row.issue.id}:${row.sourceContainerId ?? ''}`;
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return { row, key: count ? `${base}:${count}` : base };
    });
  });

  /** Issue that owns the roving tab stop. */
  const tabStop = $derived(
    app.focused && app.visibleIds.includes(app.focused) ? app.focused : (app.visibleIds[0] ?? null)
  );

  $effect(() => {
    void app.focusRequest;
    const id = untrack(() => app.focused);
    if (id) {
      tick().then(() => focusRow(id));
    }
  });

  function focusRow(id: string) {
    const el = listEl?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`);
    el?.focus();
    el?.scrollIntoView?.({ block: 'nearest' });
  }

  function selectedInOrder(): string[] {
    return app.visibleIds.filter((id) => app.selectedSet.has(id));
  }

  function moveFocus(id: string, event: KeyboardEvent) {
    if (event.shiftKey) {
      const next = clickSelection(
        { selected: app.selected, anchor: app.anchor ?? app.focused },
        app.visibleIds,
        id,
        { toggle: false, range: true }
      );
      app.selected = next.selected;
      app.anchor = next.anchor;
    } else if (!(event.metaKey || event.ctrlKey)) {
      app.selected = [id];
      app.anchor = id;
    }
    app.focused = id;
    focusRow(id);
  }

  function keyboardReorder(direction: 1 | -1) {
    if (blocked) {
      app.showNotice(blocked);
      return;
    }
    const moving = selectedInOrder();
    const target = keyboardMoveTarget(app.visibleIds, new Set(moving), direction);
    if (target === undefined) {
      return;
    }
    app.reorder(moving, target);
    app.focusRequest++;
  }

  function openMenuAt(el: HTMLElement, x: number, y: number) {
    app.menu = { x, y, issueIds: selectedInOrder(), returnFocus: el };
  }

  function rowKeydown(event: KeyboardEvent, id: string) {
    if (isTextTarget(event.target)) {
      return;
    }
    const ids = app.visibleIds;
    const index = ids.indexOf(id);
    const mod = event.metaKey || event.ctrlKey;
    const el = event.currentTarget as HTMLElement;

    if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      if (!app.selectedSet.has(id)) {
        app.selected = [id];
        app.anchor = id;
      }
      keyboardReorder(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }

    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        const next = ids[index + (event.key === 'ArrowDown' ? 1 : -1)];
        if (next) {
          moveFocus(next, event);
        }
        return;
      }
      case 'Home':
      case 'End': {
        event.preventDefault();
        const next = event.key === 'Home' ? ids[0] : ids[ids.length - 1];
        if (next) {
          moveFocus(next, event);
        }
        return;
      }
      case 'Enter':
        event.preventDefault();
        if (!app.selectedSet.has(id)) {
          app.selected = [id];
          app.anchor = id;
        }
        app.openDetails(id);
        return;
      case ' ':
        event.preventDefault();
        if (mod) {
          app.selected = clickSelection(app, ids, id, { toggle: true, range: false }).selected;
        } else {
          app.selected = [id];
        }
        app.anchor = id;
        return;
      case 'Backspace':
        event.preventDefault();
        app.setPriority(selectedOr(id), null);
        return;
      case 'Delete':
        if (app.isUpdated) {
          event.preventDefault();
          dismissAndFocusNext(selectedOr(id));
        }
        return;
      case 'ContextMenu':
        event.preventDefault();
        ensureSelected(id);
        openMenuAt(el, el.getBoundingClientRect().left + 24, el.getBoundingClientRect().bottom);
        return;
    }

    if (event.key === 'F10' && event.shiftKey) {
      event.preventDefault();
      ensureSelected(id);
      openMenuAt(el, el.getBoundingClientRect().left + 24, el.getBoundingClientRect().bottom);
      return;
    }

    if (event.shiftKey && !mod && !event.altKey && event.key.toLowerCase() === 'u') {
      const ids = selectedOr(id);
      if (app.hasUpdates(ids)) {
        event.preventDefault();
        app.toggleRead(ids);
      }
      return;
    }

    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      app.selected = [...ids];
      return;
    }

    if (!mod && !event.altKey && /^[0-3]$/.test(event.key)) {
      event.preventDefault();
      app.setPriority(selectedOr(id), `P${event.key}` as PersonalPriority);
    }
  }

  /** Dismisses rows of the Notifications collection and keeps keyboard focus in the list. */
  function dismissAndFocusNext(ids: string[]) {
    const removed = new Set(ids);
    const visible = app.visibleIds;
    const last = Math.max(...ids.map((value) => visible.indexOf(value)));
    const next =
      visible.slice(last + 1).find((value) => !removed.has(value)) ??
      [...visible.slice(0, last)].reverse().find((value) => !removed.has(value)) ??
      null;
    app.dismissUpdates(ids);
    app.selected = next ? [next] : [];
    app.anchor = next;
    app.focused = next;
    app.focusRequest++;
  }

  function selectedOr(id: string): string[] {
    return app.selectedSet.has(id) ? selectedInOrder() : [id];
  }

  function ensureSelected(id: string) {
    if (!app.selectedSet.has(id)) {
      app.selected = [id];
      app.anchor = id;
    }
    app.focused = id;
  }

  /**
   * A click on the issue key opens it in Jira. With Shift, Ctrl or Cmd the
   * click selects rows as anywhere else in the row.
   */
  function openKey(event: MouseEvent, id: string) {
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      return;
    }
    event.stopPropagation();
    // The second click of a double click does not open a second tab.
    if (event.detail <= 1) {
      send({ type: 'openInJira', issueId: id });
    }
  }

  function rowClick(event: MouseEvent, id: string) {
    app.noteClick(event);
    const toggle = event.metaKey || event.ctrlKey;
    const next = clickSelection(app, app.visibleIds, id, { toggle, range: event.shiftKey });
    app.selected = next.selected;
    app.anchor = next.anchor;
    app.focused = id;
    if (app.detailId && !toggle && !event.shiftKey && app.detailId !== id) {
      app.openDetails(id);
    }
  }

  function rowContextMenu(event: MouseEvent, id: string) {
    event.preventDefault();
    ensureSelected(id);
    openMenuAt(event.currentTarget as HTMLElement, event.clientX, event.clientY);
  }

  function dragStart(event: DragEvent, id: string) {
    if (!canReorder || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    // Changing the selection here would show the bulk toolbar and shift rows under the pointer.
    dragIds = app.selectedSet.has(id) ? selectedInOrder() : [id];
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragIds.join(','));
  }

  function dragOver(event: DragEvent, id: string) {
    if (dragIds.length === 0 || !event.dataTransfer) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    dropTarget = { id, after: event.clientY > rect.top + rect.height / 2 };
  }

  function drop(event: DragEvent, id: string) {
    if (dragIds.length === 0) {
      return;
    }
    event.preventDefault();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    const index = app.visibleIds.indexOf(id) + (after ? 1 : 0);
    const moving = dragIds;
    const before = beforeIdAt(app.visibleIds, index, new Set(moving));
    dragEnd();
    if (!isNoopMove(app.visibleIds, moving, before)) {
      app.reorder(moving, before);
    }
  }

  function dragEnd() {
    dragIds = [];
    dropTarget = null;
  }

  function sortBy(column: ColumnId) {
    const sort = view.sort;
    if (!sort || sort.column !== column) {
      app.setView({ sort: { column, direction: 'asc' } });
    } else if (sort.direction === 'asc') {
      app.setView({ sort: { column, direction: 'desc' } });
    } else {
      app.setView({ sort: null });
    }
  }

  function ariaSort(column: ColumnId): 'ascending' | 'descending' | 'none' {
    if (view.sort?.column !== column) {
      return 'none';
    }
    return view.sort.direction === 'asc' ? 'ascending' : 'descending';
  }

  function width(column: ColumnId): number | undefined {
    return liveWidths[column] ?? view.columnWidths[column] ?? DEFAULT_WIDTHS[column];
  }

  function startResize(event: PointerEvent, column: ColumnId) {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget as HTMLElement;
    const header = handle.parentElement as HTMLElement;
    const startX = event.clientX;
    const startWidth = header.getBoundingClientRect().width;
    handle.setPointerCapture(event.pointerId);

    const move = (moveEvent: PointerEvent) => {
      liveWidths = { ...liveWidths, [column]: Math.max(40, Math.round(startWidth + moveEvent.clientX - startX)) };
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      const final = liveWidths[column];
      liveWidths = {};
      if (final !== undefined) {
        app.setView({ columnWidths: { ...view.columnWidths, [column]: final } });
      }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  }

  function rowClass(row: IssueRow): string {
    const id = row.issue.id;
    const classes = ['row'];
    if (app.selectedSet.has(id)) {
      classes.push('selected');
    }
    if (app.detailId === id) {
      classes.push('open');
    }
    if (row.issue.unavailable) {
      classes.push('unavailable');
    }
    if (dropTarget?.id === id) {
      classes.push(dropTarget.after ? 'drop-after' : 'drop-before');
    }
    return classes.join(' ');
  }
</script>

{#snippet handle(row: IssueRow)}
  <span
    class="grip"
    class:disabled={!canReorder}
    aria-disabled={!canReorder}
    title={blocked ?? 'Drag to reorder (or Alt+Arrow Up/Down)'}
    data-testid="drag-handle-{row.issue.key}"
  >
    <Icon name="grip" size={12} />
  </span>
{/snippet}

<!-- The compact list shows "Jira: <priority>"; the table column shows the priority only. -->
{#snippet jiraPriority(row: IssueRow, prefix: boolean)}
  {@const text = cellText(row, 'jiraPriority')}
  <span
    class="jira-priority {toneClass(jiraPriorityTone(row.issue.priority))}"
    title={JIRA_PRIORITY_HINT}
    data-testid="jira-priority-{row.issue.key}"
  >
    {prefix && text ? `Jira: ${text}` : text}
  </span>
{/snippet}

{#snippet keyCell(row: IssueRow)}
  {#if row.issue.unavailable}
    <span class="key">{row.issue.key}</span>
  {:else}
    <!-- Not a tab stop: the row keeps keyboard navigation; the context menu has "Open in Jira". -->
    <button
      type="button"
      class="key key-link"
      tabindex="-1"
      title="Open {row.issue.key} in Jira"
      data-testid="key-link-{row.issue.key}"
      onclick={(event) => openKey(event, row.issue.id)}
      ondblclick={(event) => event.stopPropagation()}
      onkeydown={(event) => {
        // Enter and Space activate the link, not the row shortcuts.
        if (event.key === 'Enter' || event.key === ' ') {
          event.stopPropagation();
        }
      }}>{row.issue.key}</button
    >
  {/if}
  {#if row.update}
    <ChangeMarker update={row.update} issueKey={row.issue.key} />
  {/if}
  {#if row.meta.favorite}
    <span class="star" title="Favorite"><Icon name="star-filled" size={11} /></span>
  {/if}
  {#if row.issue.unavailable}
    <span class="unavailable-label">Unavailable</span>
  {/if}
{/snippet}

{#snippet cellContent(row: IssueRow, column: ColumnId)}
  {#if column === 'personalPriority'}
    <PersonalBadge
      priority={row.meta.personalPriority}
      editable
      testId="personal-{row.issue.key}"
      onchange={(priority) => app.setPriority([row.issue.id], priority)}
    />
  {:else if column === 'key'}
    {@render keyCell(row)}
  {:else if column === 'jiraPriority'}
    {@render jiraPriority(row, false)}
  {:else if column === 'type'}
    <span
      class="issue-type {toneClass(issueTypeTone(row.issue.issueType))}"
      data-testid="type-{row.issue.key}">{cellText(row, column)}</span
    >
  {:else}
    {cellText(row, column)}
  {/if}
{/snippet}

{#snippet dismissButton(row: IssueRow)}
  <button
    type="button"
    class="dismiss"
    aria-label="Dismiss from Notifications"
    title="Dismiss from Notifications (Delete). Jira is not changed."
    data-testid="dismiss-update-{row.issue.key}"
    onclick={(event) => {
      event.stopPropagation();
      app.dismissUpdates([row.issue.id]);
    }}
    ondblclick={(event) => event.stopPropagation()}
    onkeydown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.stopPropagation();
      }
    }}
  >
    <Icon name="x" size={12} />
  </button>
{/snippet}

<div class="list-toolbar">
  {#if view.sort}
    <span class="muted">
      Sorted by {COLUMN_LABELS[view.sort.column]} ({view.sort.direction === 'asc' ? 'ascending' : 'descending'})
    </span>
  {/if}
  <button
    type="button"
    class="tool"
    aria-pressed={view.sort === null}
    data-testid="my-order"
    title="Show issues in your manual order"
    onclick={() => app.setView({ sort: null })}
  >
    My order
  </button>
  {#if !compact}
    <ColumnMenu />
  {/if}
</div>

{#if entries.length === 0}
  <div class="empty" data-testid="list-empty">
    {#if app.rows.length > 0}
      <span>No issues match the filters.</span>
      <button type="button" class="tool" onclick={() => app.setFilters({})}>Reset filters</button>
    {:else if app.isUpdated}
      <span>No notifications. Changes and new issues appear here until you dismiss them.</span>
    {:else}
      <span>No issues.</span>
    {/if}
  </div>
{:else if compact}
  <div
    class="compact"
    role="grid"
    aria-multiselectable="true"
    aria-label="Issues"
    data-testid="compact-list"
    bind:this={listEl}
  >
    {#each entries as { row, key } (key)}
      {@const id = row.issue.id}
      {@const chips = app.chipPlacements(row)}
      <div
        class={rowClass(row)}
        role="row"
        tabindex={tabStop === id ? 0 : -1}
        aria-selected={app.selectedSet.has(id)}
        data-row-id={id}
        data-testid="row-{row.issue.key}"
        draggable={canReorder}
        onclick={(event) => rowClick(event, id)}
        ondblclick={() => app.toggleDetails(id)}
        oncontextmenu={(event) => rowContextMenu(event, id)}
        onkeydown={(event) => rowKeydown(event, id)}
        onfocus={() => (app.focused = id)}
        ondragstart={(event) => dragStart(event, id)}
        ondragover={(event) => dragOver(event, id)}
        ondragleave={() => (dropTarget = null)}
        ondrop={(event) => drop(event, id)}
        ondragend={dragEnd}
      >
        {#if showHandles}
          <span role="gridcell" class="cell-handle">{@render handle(row)}</span>
        {/if}
        <span role="gridcell" class="cell-badge">
          <PersonalBadge
            priority={row.meta.personalPriority}
            editable
            testId="personal-{row.issue.key}"
            onchange={(priority) => app.setPriority([id], priority)}
          />
        </span>
        <span role="gridcell" class="cell-key">{@render keyCell(row)}</span>
        <span
          role="gridcell"
          class="cell-summary"
          class:unread={row.update?.unread}
          title={row.issue.summary}
        >
          {row.issue.unavailable ? '' : row.issue.summary}
        </span>
        {#if app.isUpdated && row.update}
          <span role="gridcell" class="cell-change">
            <ChangeLine update={row.update} issueKey={row.issue.key} />
          </span>
        {/if}
        {#if chips.length}
          <span role="gridcell" class="cell-lists"><RowChips placements={chips} /></span>
        {/if}
        {#if !row.issue.unavailable}
          <span role="gridcell" class="cell-meta">
            {@render jiraPriority(row, true)}
            <span class="sep" aria-hidden="true">·</span>
            <span class="muted">{row.issue.status}</span>
          </span>
        {/if}
        {#if app.isUpdated}
          <span role="gridcell" class="cell-dismiss">{@render dismissButton(row)}</span>
        {/if}
      </div>
    {/each}
  </div>
{:else}
  <table
    class="table"
    role="grid"
    aria-multiselectable="true"
    aria-label="Issues"
    data-testid="issue-table"
    bind:this={listEl}
  >
    <colgroup>
      {#if showHandles}
        <col class="col-handle" />
      {/if}
      {#each view.columns as column (column)}
        <col style:width={width(column) ? `${width(column)}px` : undefined} />
      {/each}
      {#if app.isUpdated}
        <col class="col-dismiss" />
      {/if}
    </colgroup>
    <thead>
      <tr>
        {#if showHandles}
          <th class="th-handle"><span class="visually-hidden">Reorder</span></th>
        {/if}
        {#each view.columns as column (column)}
          <th aria-sort={ariaSort(column)} data-testid="column-{column}">
            <button
              type="button"
              class="sort"
              title="Sort by {COLUMN_LABELS[column]}"
              onclick={() => sortBy(column)}
            >
              <span class="label">{COLUMN_LABELS[column]}</span>
              {#if view.sort?.column === column}
                <Icon name={view.sort.direction === 'asc' ? 'arrow-up' : 'arrow-down'} size={11} />
              {/if}
            </button>
            <span
              class="resizer"
              role="presentation"
              data-testid="resize-{column}"
              onpointerdown={(event) => startResize(event, column)}
            ></span>
          </th>
        {/each}
        {#if app.isUpdated}
          <th class="th-dismiss"><span class="visually-hidden">Dismiss</span></th>
        {/if}
      </tr>
    </thead>
    <tbody>
      {#each entries as { row, key } (key)}
        {@const id = row.issue.id}
        {@const chips = app.chipPlacements(row)}
        <tr
          class={rowClass(row)}
          tabindex={tabStop === id ? 0 : -1}
          aria-selected={app.selectedSet.has(id)}
          data-row-id={id}
          data-testid="row-{row.issue.key}"
          draggable={canReorder}
          onclick={(event) => rowClick(event, id)}
          ondblclick={() => app.toggleDetails(id)}
          oncontextmenu={(event) => rowContextMenu(event, id)}
          onkeydown={(event) => rowKeydown(event, id)}
          onfocus={() => (app.focused = id)}
          ondragstart={(event) => dragStart(event, id)}
          ondragover={(event) => dragOver(event, id)}
          ondragleave={() => (dropTarget = null)}
          ondrop={(event) => drop(event, id)}
          ondragend={dragEnd}
        >
          {#if showHandles}
            <td class="cell-handle">{@render handle(row)}</td>
          {/if}
          {#each view.columns as column (column)}
            {@const hostsLine = column === lineColumn}
            {@const hostsMarker = column === markerColumn && column !== 'key'}
            <td
              class:cell-key={column === 'key'}
              class:muted={row.issue.unavailable && plainColumn(column)}
              title={plainColumn(column) && !hostsLine && !hostsMarker
                ? cellText(row, column)
                : undefined}
            >
              {#if hostsLine || hostsMarker}
                <!-- The first shown column carries the change marker, the list chips
                     and the change line when Key or Summary are hidden. -->
                <div class="cell-flex">
                  <span
                    class="cell-text"
                    class:unread={column === 'summary' && row.update?.unread}
                    title={plainColumn(column) ? cellText(row, column) : undefined}
                    >{@render cellContent(row, column)}</span
                  >
                  {#if hostsMarker && row.update}
                    <ChangeMarker update={row.update} issueKey={row.issue.key} />
                  {/if}
                  {#if hostsLine}
                    <RowChips placements={chips} />
                  {/if}
                </div>
                {#if hostsLine && app.isUpdated && row.update}
                  <ChangeLine update={row.update} issueKey={row.issue.key} />
                {/if}
              {:else}
                {@render cellContent(row, column)}
              {/if}
            </td>
          {/each}
          {#if app.isUpdated}
            <td class="cell-dismiss">{@render dismissButton(row)}</td>
          {/if}
        </tr>
      {/each}
    </tbody>
  </table>
{/if}

<style>
  .list-toolbar {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 2px 12px;
  }

  .tool {
    height: 22px;
    padding: 0 8px;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: 1px solid transparent;
    border-radius: 3px;
    cursor: pointer;
  }

  .tool[aria-pressed='true'] {
    background: transparent;
    color: var(--vscode-descriptionForeground);
    border-color: var(--vscode-widget-border, transparent);
  }

  .muted {
    color: var(--vscode-descriptionForeground);
  }

  .empty {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 24px 12px;
    color: var(--vscode-descriptionForeground);
  }

  .table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
  }

  .col-handle {
    width: 22px;
  }

  th {
    position: sticky;
    top: 0;
    z-index: 2;
    height: 24px;
    padding: 0;
    text-align: left;
    font-weight: 600;
    background: var(--vscode-editor-background);
    border-bottom: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
  }

  .sort {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    height: 24px;
    padding: 0 6px;
    background: transparent;
    border: 0;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }

  .sort .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sort:hover {
    background: var(--vscode-list-hoverBackground);
  }

  .resizer {
    position: absolute;
    top: 0;
    right: 0;
    width: 5px;
    height: 100%;
    cursor: col-resize;
    touch-action: none;
  }

  .resizer:hover {
    background: var(--vscode-sash-hoverBorder, var(--vscode-focusBorder));
  }

  td {
    height: 24px;
    /* A little more room under each line of the table. */
    padding: 0 6px 3px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row {
    cursor: default;
    outline: none;
  }

  /* Odd lines are a little darker with the theme shadow color; hover and selection still win. */
  .row:nth-child(odd) {
    background: color-mix(
      in srgb,
      var(--vscode-editor-background) 70%,
      var(--vscode-scrollbar-shadow, var(--vscode-editor-background))
    );
  }

  /* High contrast: a black background cannot get darker, so odd lines get a trace of the text color. */
  :global(body.vscode-high-contrast) .row:nth-child(odd),
  :global(body.vscode-high-contrast-light) .row:nth-child(odd) {
    background: color-mix(
      in srgb,
      var(--vscode-editor-background) 88%,
      var(--vscode-editor-foreground)
    );
  }

  .row:hover {
    background: var(--vscode-list-hoverBackground);
  }

  .row.selected {
    background: var(--vscode-list-inactiveSelectionBackground);
    color: var(--vscode-list-inactiveSelectionForeground, inherit);
  }

  .row.selected:focus-within,
  .row.selected:focus {
    background: var(--vscode-list-activeSelectionBackground);
    color: var(--vscode-list-activeSelectionForeground, inherit);
  }

  .row:focus {
    outline: 1px solid var(--vscode-list-focusOutline, var(--vscode-focusBorder));
    outline-offset: -1px;
  }

  .row.open {
    box-shadow: inset 2px 0 0 var(--vscode-focusBorder);
  }

  .row.drop-before {
    box-shadow: inset 0 2px 0 var(--vscode-focusBorder);
  }

  .row.drop-after {
    box-shadow: inset 0 -2px 0 var(--vscode-focusBorder);
  }

  .cell-handle {
    width: 22px;
    padding: 0 0 0 4px;
  }

  .grip {
    display: inline-flex;
    color: var(--vscode-descriptionForeground);
    cursor: grab;
  }

  .grip.disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .key {
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 12px;
  }

  .key-link {
    padding: 0;
    background: none;
    border: none;
    color: var(--vscode-textLink-foreground);
    cursor: pointer;
  }

  .key-link:hover {
    color: var(--vscode-textLink-activeForeground);
    text-decoration: underline;
  }

  /* Tone colors can be unreadable on the selection background. */
  .selected .jira-priority,
  .selected .issue-type {
    color: inherit;
  }

  /* The link color can be unreadable on the selection background. */
  .selected .key-link {
    color: inherit;
    text-decoration: underline;
  }

  .star {
    margin-left: 2px;
    color: var(--vscode-editorWarning-foreground, currentColor);
  }

  .unavailable-label {
    margin-left: 6px;
    padding: 0 4px;
    border: 1px solid var(--vscode-inputValidation-warningBorder, currentColor);
    border-radius: 3px;
    font-size: 11px;
  }

  .row.unavailable {
    color: var(--vscode-disabledForeground, var(--vscode-descriptionForeground));
  }

  .jira-priority {
    color: var(--tone, var(--vscode-descriptionForeground));
  }

  .compact .row {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 12px 0 4px;
  }

  .compact .cell-key {
    flex: none;
  }

  /* Unread changes: bold summary in addition to the "New" badge. */
  .unread {
    font-weight: 600;
  }

  .cell-flex {
    display: flex;
    align-items: center;
    min-width: 0;
  }

  .cell-text {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .compact .cell-summary {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .compact .cell-change {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 40%;
  }

  .col-dismiss {
    width: 30px;
  }

  .cell-dismiss {
    width: 30px;
    padding: 0 4px;
  }

  .compact .cell-dismiss {
    flex: none;
  }

  .dismiss {
    display: inline-flex;
    padding: 2px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 3px;
    color: var(--vscode-descriptionForeground);
    cursor: pointer;
  }

  .dismiss:hover,
  .dismiss:focus-visible {
    color: var(--vscode-foreground);
    border-color: var(--vscode-focusBorder);
  }

  .compact .cell-lists {
    flex: 0 0 auto;
    display: inline-flex;
  }

  .compact .cell-meta {
    flex: none;
    display: inline-flex;
    gap: 4px;
    font-size: 12px;
  }

  .sep {
    color: var(--vscode-descriptionForeground);
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
</style>
