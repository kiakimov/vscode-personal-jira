<!--
  Kanban board. Columns come from the host. In list grouping, cards move
  between lists (Alt/Option adds a copy instead). Filters hide cards only.
-->
<script lang="ts">
  import type { BoardColumn, IssueRow } from '../../shared/types';
  import { app } from '../lib/app.svelte';
  import { jiraPriorityTone, toneClass } from '../lib/tones';
  import { JIRA_PRIORITY_HINT } from '../lib/format';
  import { send } from '../lib/messages';
  import { clickSelection, isNoopMove } from '../lib/order';
  import Icon from './Icon.svelte';
  import PersonalBadge from './PersonalBadge.svelte';
  import ChangeLine from './ChangeLine.svelte';
  import ChangeMarker from './ChangeMarker.svelte';
  import ListChip from './ListChip.svelte';

  const STATUS_HINT = 'Grouped by Jira status — moving between statuses is not possible here';
  const NOT_DROPPABLE = 'This column does not accept issues';

  let drag = $state<{ issueId: string; fromColumnId: string } | null>(null);
  let dropColumn = $state<string | null>(null);
  let dropBefore = $state<string | null>(null);
  let altHeld = false;
  let pickerOpen = $state(false);
  let pickerRoot = $state<HTMLDivElement>();

  const view = $derived(app.view);
  const byLists = $derived(view.boardGroupBy === 'lists');
  const columns = $derived(app.payload?.board ?? []);
  const pickable = $derived(
    (app.payload?.containers ?? []).filter(
      (container) => container.kind === 'list' || container.kind === 'folder'
    )
  );

  /** Visible cards of each column. Filters hide cards; order stays as the host sent it. */
  const cards = $derived(app.boardCards);

  function columnTitle(column: BoardColumn): string | undefined {
    if (!byLists) {
      return STATUS_HINT;
    }
    return column.droppable ? undefined : NOT_DROPPABLE;
  }

  function canDrop(column: BoardColumn): boolean {
    return Boolean(drag) && byLists && column.droppable;
  }

  /** Issue under the pointer that the card goes before, or null for the column end. */
  function beforeAt(event: DragEvent): string | null {
    const body = event.currentTarget as HTMLElement;
    const items = body.querySelectorAll<HTMLElement>('[data-card-id]');
    for (const item of items) {
      if (item.dataset.cardId === drag?.issueId) {
        continue;
      }
      const rect = item.getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) {
        return item.dataset.cardId ?? null;
      }
    }
    return null;
  }

  function isCopy(event: DragEvent, column: BoardColumn): boolean {
    if (!drag || drag.fromColumnId === column.id) {
      return false;
    }
    const source = columns.find((item) => item.id === drag?.fromColumnId);
    return event.altKey || altHeld || !source?.droppable;
  }

  function dragStart(event: DragEvent, row: IssueRow, column: BoardColumn) {
    if (!byLists || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    drag = { issueId: row.issue.id, fromColumnId: column.id };
    event.dataTransfer.effectAllowed = 'copyMove';
    event.dataTransfer.setData('text/plain', row.issue.key);
  }

  function dragOver(event: DragEvent, column: BoardColumn) {
    if (!canDrop(column) || !event.dataTransfer) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = isCopy(event, column) ? 'copy' : 'move';
    dropColumn = column.id;
    dropBefore = beforeAt(event);
  }

  function drop(event: DragEvent, column: BoardColumn) {
    if (!drag || !canDrop(column)) {
      return;
    }
    event.preventDefault();
    const { issueId, fromColumnId } = drag;
    const beforeIssueId = beforeAt(event);
    const copy = isCopy(event, column);
    dragEnd();

    if (fromColumnId === column.id) {
      const ids = (cards.get(column.id) ?? []).map((row) => row.issue.id);
      if (!isNoopMove(ids, [issueId], beforeIssueId)) {
        send({ type: 'reorder', containerId: column.id, issueIds: [issueId], beforeIssueId });
      }
    } else if (copy) {
      send({ type: 'add', issueIds: [issueId], toContainerId: column.id, beforeIssueId });
    } else {
      send({
        type: 'move',
        issueIds: [issueId],
        fromContainerId: fromColumnId,
        toContainerId: column.id,
        beforeIssueId,
      });
    }
  }

  function dragEnd() {
    drag = null;
    dropColumn = null;
    dropBefore = null;
  }

  function cardClick(event: MouseEvent, id: string) {
    app.noteClick(event);
    const visible = [...cards.values()].flat().map((row) => row.issue.id);
    const next = clickSelection(app, [...new Set(visible)], id, {
      toggle: event.metaKey || event.ctrlKey,
      range: false,
    });
    app.selected = next.selected;
    app.anchor = next.anchor;
    app.focused = id;
    if (app.detailId && app.detailId !== id && !(event.metaKey || event.ctrlKey)) {
      app.openDetails(id);
    }
  }

  function openMenu(el: HTMLElement, x: number, y: number, row: IssueRow, column: BoardColumn) {
    const id = row.issue.id;
    if (!app.selectedSet.has(id)) {
      app.selected = [id];
      app.anchor = id;
    }
    // The menu of a selected card acts on all selected cards, like the list.
    const issueIds = app.selected.length > 1 ? selectedCards() : [id];
    app.menu = {
      x,
      y,
      issueIds,
      // Several cards can come from different lists; the host finds their sources.
      fromContainerId: issueIds.length === 1 && byLists && column.droppable ? column.id : undefined,
      returnFocus: el,
    };
  }

  /** Selected issues in board order, then selected issues that have no card here. */
  function selectedCards(): string[] {
    const visible = [...new Set([...cards.values()].flat().map((row) => row.issue.id))].filter(
      (id) => app.selectedSet.has(id)
    );
    const rest = app.selected.filter((id) => !visible.includes(id) && app.rowById.has(id));
    return [...visible, ...rest];
  }

  function cardKeydown(event: KeyboardEvent, row: IssueRow, column: BoardColumn) {
    const el = event.currentTarget as HTMLElement;
    const id = row.issue.id;
    if (event.key === 'Enter') {
      event.preventDefault();
      app.selected = [id];
      app.anchor = id;
      app.openDetails(id);
    } else if (event.shiftKey && event.key.toLowerCase() === 'u' && row.update) {
      event.preventDefault();
      app.toggleRead([id]);
    } else if (event.key === ' ') {
      event.preventDefault();
      app.selected = [id];
      app.anchor = id;
    } else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      openMenu(el, rect.left + 16, rect.bottom, row, column);
    }
  }

  function menuButton(event: MouseEvent, row: IssueRow, column: BoardColumn) {
    event.stopPropagation();
    const el = event.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    openMenu(el, rect.left, rect.bottom, row, column);
  }

  function toggleColumn(id: string) {
    const current = view.boardColumns;
    app.setView({
      boardColumns: current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    });
  }

  function windowKey(event: KeyboardEvent) {
    altHeld = event.altKey;
  }

  function windowPointer(event: PointerEvent) {
    if (pickerOpen && pickerRoot && !pickerRoot.contains(event.target as Node)) {
      pickerOpen = false;
    }
  }
</script>

<svelte:window
  onkeydown={windowKey}
  onkeyup={windowKey}
  onblur={() => (altHeld = false)}
  onpointerdown={windowPointer}
/>

<div class="board-toolbar">
  <div class="group" role="group" aria-label="Group by">
    <span class="muted">Group by:</span>
    <button
      type="button"
      class="tool"
      aria-pressed={byLists}
      data-testid="group-lists"
      onclick={() => app.setView({ boardGroupBy: 'lists' })}
    >
      Lists
    </button>
    <button
      type="button"
      class="tool"
      aria-pressed={!byLists}
      data-testid="group-status"
      onclick={() => app.setView({ boardGroupBy: 'status' })}
    >
      Jira status
    </button>
  </div>

  {#if byLists}
    <div class="picker" bind:this={pickerRoot}>
      <button
        type="button"
        class="tool"
        aria-haspopup="true"
        aria-expanded={pickerOpen}
        data-testid="board-columns"
        onclick={() => (pickerOpen = !pickerOpen)}
      >
        <Icon name="columns" size={12} />
        Columns…
      </button>
      {#if pickerOpen}
        <div class="popup" role="group" aria-label="Board columns" data-testid="board-columns-popup">
          <p class="muted">{view.boardColumns.length ? 'Selected lists' : 'Default columns'}</p>
          {#each pickable as container (container.id)}
            <label class="option">
              <input
                type="checkbox"
                checked={view.boardColumns.includes(container.id)}
                onchange={() => toggleColumn(container.id)}
              />
              <span>{container.path}</span>
            </label>
          {:else}
            <p class="muted">No lists yet</p>
          {/each}
          {#if view.boardColumns.length}
            <button type="button" class="link" onclick={() => app.setView({ boardColumns: [] })}>
              Use default columns
            </button>
          {/if}
        </div>
      {/if}
    </div>
    <span class="muted hint">Drag to move · hold Alt/Option to add a copy</span>
  {:else}
    <span class="muted hint" data-testid="status-hint">{STATUS_HINT}</span>
  {/if}
</div>

<div class="board" data-testid="board">
  {#each columns as column (column.id)}
    {@const columnCards = cards.get(column.id) ?? []}
    <section
      class="column"
      class:drop-target={dropColumn === column.id}
      class:no-drop={drag && !canDrop(column)}
      aria-label={column.title}
      title={columnTitle(column)}
      data-testid="board-column-{column.id}"
    >
      <header class="column-head">
        <span class="column-title">{column.title}</span>
        <span class="muted">{columnCards.length}</span>
      </header>
      <div
        class="column-body"
        role="listbox"
        aria-label="{column.title} issues"
        aria-multiselectable="true"
        tabindex="-1"
        ondragover={(event) => dragOver(event, column)}
        ondragleave={(event) => {
          if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) {
            dropColumn = null;
          }
        }}
        ondrop={(event) => drop(event, column)}
      >
        {#each columnCards as row (row.issue.id)}
          {@const id = row.issue.id}
          {@const chips = app.chipPlacements(row)}
          <div
            class="card"
            class:selected={app.selectedSet.has(id)}
            class:drop-before={dropColumn === column.id && dropBefore === id}
            class:unavailable={row.issue.unavailable}
            role="option"
            tabindex="0"
            aria-selected={app.selectedSet.has(id)}
            data-card-id={id}
            data-testid="card-{column.id}-{row.issue.key}"
            draggable={byLists}
            ondragstart={(event) => dragStart(event, row, column)}
            ondragend={dragEnd}
            onclick={(event) => cardClick(event, id)}
            ondblclick={() => app.toggleDetails(id)}
            oncontextmenu={(event) => {
              event.preventDefault();
              openMenu(event.currentTarget as HTMLElement, event.clientX, event.clientY, row, column);
            }}
            onkeydown={(event) => cardKeydown(event, row, column)}
          >
            <div class="card-top">
              <PersonalBadge priority={row.meta.personalPriority} testId="personal-{row.issue.key}" />
              <span class="key">{row.issue.key}</span>
              {#if row.update}
                <ChangeMarker update={row.update} issueKey={row.issue.key} />
              {/if}
              {#if row.meta.favorite}
                <span class="star" title="Favorite"><Icon name="star-filled" size={11} /></span>
              {/if}
              <span class="grow"></span>
              <button
                type="button"
                class="more"
                aria-label="Actions for {row.issue.key}"
                title="Move to…, add to…, more"
                data-testid="card-menu-{row.issue.key}"
                onclick={(event) => menuButton(event, row, column)}
              >
                <Icon name="more" size={14} />
              </button>
            </div>
            {#if row.issue.unavailable}
              <div class="summary muted">Unavailable</div>
            {:else}
              <div class="summary" class:unread={row.update?.unread}>{row.issue.summary}</div>
              {#if app.isUpdated && row.update}
                <ChangeLine update={row.update} issueKey={row.issue.key} />
              {/if}
              <div class="card-meta">
                <span
                  class="jira-priority {toneClass(jiraPriorityTone(row.issue.priority))}"
                  title={JIRA_PRIORITY_HINT}>Jira: {row.issue.priority ?? '—'}</span
                >
                <span aria-hidden="true">·</span>
                <span>{row.issue.status}</span>
                {#if row.issue.assignee}
                  <span aria-hidden="true">·</span>
                  <span>{row.issue.assignee.displayName}</span>
                {/if}
              </div>
            {/if}
            {#if chips.length}
              <div class="card-lists">
                {#each chips as placement (placement.containerId)}
                  <ListChip {placement} />
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </section>
  {:else}
    <p class="muted empty">No board columns. Use “Columns…” to choose lists.</p>
  {/each}
</div>

<style>
  .board-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 4px 12px;
  }

  .group {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .tool {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 8px;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: 1px solid transparent;
    border-radius: 3px;
    cursor: pointer;
  }

  .tool[aria-pressed='true'] {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border-color: var(--vscode-contrastActiveBorder, transparent);
  }

  .muted {
    color: var(--vscode-descriptionForeground);
  }

  .hint {
    font-size: 12px;
  }

  .picker {
    position: relative;
  }

  .popup {
    position: absolute;
    z-index: 30;
    top: 100%;
    left: 0;
    min-width: 240px;
    max-height: 320px;
    overflow: auto;
    margin-top: 2px;
    padding: 4px 0;
    background: var(--vscode-dropdown-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border, transparent));
    box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
  }

  .popup p {
    margin: 2px 8px;
  }

  .option {
    display: flex;
    gap: 6px;
    padding: 1px 8px;
    cursor: pointer;
  }

  .option:hover {
    background: var(--vscode-list-hoverBackground);
  }

  .link {
    margin: 4px 8px;
    padding: 0;
    background: transparent;
    border: 0;
    color: var(--vscode-textLink-foreground);
    cursor: pointer;
  }

  .board {
    display: flex;
    gap: 8px;
    align-items: stretch;
    padding: 4px 12px 12px;
    overflow-x: auto;
  }

  .column {
    flex: 0 0 260px;
    display: flex;
    flex-direction: column;
    background: var(--vscode-sideBar-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
    border-radius: 4px;
  }

  .column.drop-target {
    border-color: var(--vscode-focusBorder);
  }

  .column.no-drop {
    opacity: 0.6;
  }

  .column-head {
    display: flex;
    justify-content: space-between;
    padding: 4px 8px;
    font-weight: 600;
  }

  .column-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .column-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-height: 48px;
    padding: 4px;
  }

  .card {
    padding: 4px 6px;
    background: var(--vscode-editor-background);
    border: 1px solid var(--vscode-widget-border, var(--vscode-contrastBorder, transparent));
    border-radius: 3px;
    cursor: grab;
  }

  .card:focus {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
  }

  .card.selected {
    background: var(--vscode-list-inactiveSelectionBackground);
    border-color: var(--vscode-focusBorder);
  }

  /* Tone colors can be unreadable on the selection background. */
  .card.selected .jira-priority {
    color: inherit;
  }

  .card.drop-before {
    box-shadow: 0 -2px 0 var(--vscode-focusBorder);
  }

  .card.unavailable {
    color: var(--vscode-disabledForeground, var(--vscode-descriptionForeground));
  }

  .card-top {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .grow {
    flex: 1;
  }

  .key {
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 12px;
  }

  .star {
    color: var(--vscode-editorWarning-foreground, currentColor);
  }

  .more {
    display: inline-flex;
    padding: 0 2px;
    background: transparent;
    border: 0;
    color: var(--vscode-descriptionForeground);
    cursor: pointer;
  }

  .summary {
    margin: 2px 0;
    overflow-wrap: anywhere;
  }

  .summary.unread {
    font-weight: 600;
  }

  .card-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    font-size: 12px;
    color: var(--vscode-descriptionForeground);
  }

  .card-lists {
    margin: 2px 0 0 -4px;
  }

  .empty {
    padding: 12px;
  }
</style>
