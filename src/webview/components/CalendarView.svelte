<!--
  Month calendar. Personal due dates are editable by drag and drop or with
  Alt+Arrow keys. Jira due dates are shown separately and are read-only.
-->
<script lang="ts">
  import type { IssueRow } from '../../shared/types';
  import { addDays, localDay } from '../../shared/filters';
  import { app } from '../lib/app.svelte';
  import { calendarDays } from '../lib/calendar';
  import ChangeMarker from './ChangeMarker.svelte';
  import Icon from './Icon.svelte';
  import PersonalBadge from './PersonalBadge.svelte';

  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  /** Smallest width of an unscheduled tile, in pixels. */
  const TILE_MIN_WIDTH = 200;
  /** Gap between unscheduled tiles, in pixels (see .tiles). */
  const TILE_GAP = 4;
  /** Smallest height of the unscheduled strip, in pixels. */
  const STRIP_MIN_HEIGHT = 40;

  let dragId = $state<string | null>(null);
  let tilesWidth = $state(0);
  let dropDay = $state<string | null>(null);

  const today = localDay(new Date());
  const month = $derived(app.calendarMonth);
  const monthLabel = $derived.by(() => {
    const [year, monthNumber] = month.split('-').map(Number);
    return new Date(year, monthNumber - 1, 1).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'long',
    });
  });

  /** Days of the grid: full weeks from Monday that cover the month. */
  const days = $derived(calendarDays(month));

  const rows = $derived(app.visibleRows);

  function groupBy(select: (row: IssueRow) => string | undefined) {
    const map = new Map<string, IssueRow[]>();
    const seen = new Set<string>();
    for (const row of rows) {
      const day = select(row);
      if (day && !seen.has(row.issue.id)) {
        seen.add(row.issue.id);
        map.set(day, [...(map.get(day) ?? []), row]);
      }
    }
    return map;
  }

  const personal = $derived(groupBy((row) => row.meta.personalDue));
  const jiraDue = $derived(groupBy((row) => (row.issue.unavailable ? undefined : row.issue.dueDate)));
  const unscheduled = $derived.by(() => {
    const seen = new Set<string>();
    return rows.filter((row) => {
      if (row.meta.personalDue || seen.has(row.issue.id)) {
        return false;
      }
      seen.add(row.issue.id);
      return true;
    });
  });

  /** Tiles per line of the unscheduled strip. */
  const tileColumns = $derived(
    Math.max(1, Math.floor((tilesWidth + TILE_GAP) / (TILE_MIN_WIDTH + TILE_GAP)))
  );

  /** True for every other tile, like the squares of a chessboard. */
  function darkTile(index: number): boolean {
    return (Math.floor(index / tileColumns) + (index % tileColumns)) % 2 === 1;
  }

  let windowHeight = $state(window.innerHeight);
  /** Largest strip height: 70% of the window, also after the window gets smaller. */
  const stripMax = $derived(Math.max(STRIP_MIN_HEIGHT * 2, Math.round(windowHeight * 0.7)));
  /** Height of the unscheduled strip, kept within the limits. */
  const stripHeight = $derived(Math.min(stripMax, Math.max(STRIP_MIN_HEIGHT, app.unscheduledHeight)));

  function setStripHeight(height: number) {
    app.unscheduledHeight = Math.min(stripMax, Math.max(STRIP_MIN_HEIGHT, height));
  }

  function startResize(event: PointerEvent) {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    const pointerId = event.pointerId;
    const startY = event.clientY;
    const startHeight = stripHeight;
    handle.setPointerCapture(pointerId);
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId === pointerId) {
        setStripHeight(startHeight + moveEvent.clientY - startY);
      }
    };
    // The capture ends on pointerup, pointercancel and any other loss.
    const end = (endEvent: PointerEvent) => {
      if (endEvent.pointerId === pointerId) {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('lostpointercapture', end);
      }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', end);
  }

  /** Keyboard alternative to dragging the splitter. */
  function splitterKeydown(event: KeyboardEvent) {
    const step = { ArrowUp: -16, ArrowDown: 16 }[event.key];
    if (step) {
      event.preventDefault();
      setStripHeight(stripHeight + step);
    }
  }

  function shiftMonth(delta: number) {
    const [year, monthNumber] = month.split('-').map(Number);
    app.calendarMonth = localDay(new Date(year, monthNumber - 1 + delta, 1)).slice(0, 7);
  }

  function setDue(id: string, day: string | null) {
    app.setMeta([id], { personalDue: day });
  }

  function dragStart(event: DragEvent, id: string) {
    if (!event.dataTransfer) {
      return;
    }
    dragId = id;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  }

  function dragOver(event: DragEvent, day: string) {
    if (!dragId || !event.dataTransfer) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    dropDay = day;
  }

  function drop(event: DragEvent, day: string) {
    if (!dragId) {
      return;
    }
    event.preventDefault();
    const id = dragId;
    dragEnd();
    if (app.rowById.get(id)?.meta.personalDue !== day) {
      setDue(id, day);
    }
  }

  function dragEnd() {
    dragId = null;
    dropDay = null;
  }

  function select(id: string) {
    app.selected = [id];
    app.anchor = id;
    app.focused = id;
  }

  /**
   * Opens the issue actions menu, the same as in the list and the board. On a
   * selected issue it acts on the whole selection (kept from another view).
   */
  function openMenu(el: HTMLElement, x: number, y: number, id: string) {
    if (!app.selectedSet.has(id)) {
      select(id);
    }
    const issueIds = app.selected.filter((selected) => app.rowById.has(selected));
    app.menu = { x, y, issueIds, returnFocus: el };
  }

  function itemKeydown(event: KeyboardEvent, row: IssueRow) {
    const id = row.issue.id;
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      const el = event.currentTarget as HTMLElement;
      const rect = el.getBoundingClientRect();
      openMenu(el, rect.left + 16, rect.bottom, id);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      select(id);
      app.openDetails(id);
      return;
    }
    if (event.key === ' ') {
      event.preventDefault();
      select(id);
      return;
    }
    const due = row.meta.personalDue;
    if (!event.altKey || !due) {
      return;
    }
    const shift = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (shift) {
      event.preventDefault();
      const day = addDays(due, shift);
      setDue(id, day);
      if (day.slice(0, 7) !== month) {
        app.calendarMonth = day.slice(0, 7);
      }
    }
  }
</script>

<svelte:window bind:innerHeight={windowHeight} />

{#snippet item(row: IssueRow, where: 'day' | 'unscheduled', dark = false)}
  <div
    class="item personal"
    class:dark
    class:selected={app.selectedSet.has(row.issue.id)}
    role="button"
    tabindex="0"
    draggable="true"
    title="{row.issue.key}: {row.issue.summary} — personal due date (drag to change, Alt+Arrow keys)"
    data-testid="{where === 'day' ? 'calendar-item' : 'unscheduled'}-{row.issue.key}"
    ondragstart={(event) => dragStart(event, row.issue.id)}
    ondragend={dragEnd}
    onclick={(event) => {
      app.noteClick(event);
      select(row.issue.id);
    }}
    ondblclick={() => app.toggleDetails(row.issue.id)}
    oncontextmenu={(event) => {
      event.preventDefault();
      openMenu(event.currentTarget as HTMLElement, event.clientX, event.clientY, row.issue.id);
    }}
    onkeydown={(event) => itemKeydown(event, row)}
  >
    {#if row.meta.personalPriority}
      <PersonalBadge priority={row.meta.personalPriority} />
    {/if}
    <span class="key">{row.issue.key}</span>
    {#if row.update}
      <ChangeMarker update={row.update} issueKey={row.issue.key} />
    {/if}
    <span class="text" class:unread={row.update?.unread}>
      {row.issue.unavailable ? 'Unavailable' : row.issue.summary}
    </span>
    {#if where === 'day'}
      <button
        type="button"
        class="clear"
        aria-label="Clear personal due date of {row.issue.key}"
        title="Clear personal due date"
        data-testid="clear-due-{row.issue.key}"
        onclick={(event) => {
          event.stopPropagation();
          setDue(row.issue.id, null);
        }}
      >
        <Icon name="x" size={10} />
      </button>
    {/if}
  </div>
{/snippet}

<div class="calendar-toolbar">
  <button type="button" class="tool" aria-label="Previous month" data-testid="calendar-prev" onclick={() => shiftMonth(-1)}>
    <Icon name="chevron-left" />
  </button>
  <button
    type="button"
    class="tool"
    data-testid="calendar-today"
    onclick={() => (app.calendarMonth = today.slice(0, 7))}
  >
    Today
  </button>
  <button type="button" class="tool" aria-label="Next month" data-testid="calendar-next" onclick={() => shiftMonth(1)}>
    <Icon name="chevron-right" />
  </button>
  <h2 class="month" data-testid="calendar-month">{monthLabel}</h2>
  <span class="legend">
    <span class="sample personal">Personal due</span>
    <span class="sample jira">Jira due (read-only)</span>
  </span>
</div>

<div
  class="unscheduled"
  style:height="{stripHeight}px"
  aria-label="Unscheduled issues"
  role="group"
  data-testid="unscheduled-strip"
>
  <span class="muted">Unscheduled — drag onto a day:{unscheduled.length ? '' : ' none'}</span>
  <div
    class="tiles"
    style:grid-template-columns="repeat({tileColumns}, minmax(0, 1fr))"
    bind:clientWidth={tilesWidth}
  >
    {#each unscheduled as row, index (row.issue.id)}
      {@render item(row, 'unscheduled', darkTile(index))}
    {/each}
  </div>
</div>
<!-- A focusable separator is a widget in ARIA; Svelte does not know that. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="splitter"
  role="separator"
  tabindex="0"
  aria-orientation="horizontal"
  aria-label="Height of the unscheduled strip (Up and Down arrow keys)"
  aria-valuemin={STRIP_MIN_HEIGHT}
  aria-valuemax={stripMax}
  aria-valuenow={stripHeight}
  data-testid="unscheduled-splitter"
  onpointerdown={startResize}
  onkeydown={splitterKeydown}
></div>

<div class="grid" role="grid" aria-label={monthLabel}>
  <div class="week" role="row">
    {#each WEEKDAYS as weekday (weekday)}
      <div class="weekday" role="columnheader">{weekday}</div>
    {/each}
  </div>
  {#each Array.from({ length: days.length / 7 }, (_, index) => days.slice(index * 7, index * 7 + 7)) as week (week[0])}
    <div class="week" role="row">
      {#each week as day (day)}
        <div
          class="day"
          class:other={day.slice(0, 7) !== month}
          class:today={day === today}
          class:drop={dropDay === day}
          role="gridcell"
          tabindex="-1"
          aria-label={day}
          data-testid="calendar-day-{day}"
          ondragover={(event) => dragOver(event, day)}
          ondragleave={() => (dropDay = null)}
          ondrop={(event) => drop(event, day)}
        >
          <div class="date">{Number(day.slice(8))}</div>
          {#each personal.get(day) ?? [] as row, index (row.issue.id)}
            {@render item(row, 'day', index % 2 === 1)}
          {/each}
          {#each jiraDue.get(day) ?? [] as row, index (row.issue.id)}
            <div
              class="item jira"
              class:dark={((personal.get(day)?.length ?? 0) + index) % 2 === 1}
              title="Jira due date (team field, read-only)"
              data-testid="jira-due-{row.issue.key}"
            >
              <span class="tag">Jira due</span>
              <span class="key">{row.issue.key}</span>
              {#if row.update}
                <ChangeMarker update={row.update} issueKey={row.issue.key} />
              {/if}
              <span class="text" class:unread={row.update?.unread}>{row.issue.summary}</span>
            </div>
          {/each}
        </div>
      {/each}
    </div>
  {/each}
</div>

<style>
  .calendar-toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 12px;
  }

  .tool {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 8px;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: 1px solid transparent;
    border-radius: 3px;
    cursor: pointer;
  }

  .month {
    margin: 0 8px;
    font-size: 13px;
    font-weight: 600;
  }

  .legend {
    margin-left: auto;
    display: inline-flex;
    gap: 8px;
    font-size: 12px;
  }

  /* Legend: small tiles in the style of each kind of item. */
  .sample {
    padding: 0 6px;
    border-radius: 2px;
    background: var(--tile-background);
  }



  .muted {
    color: var(--vscode-descriptionForeground);
  }

  /* The splitter below sets the height. */
  .unscheduled {
    overflow-y: scroll;
    padding: 4px 12px;
  }

  .tiles {
    display: grid;
    gap: 4px;
    margin-top: 2px;
  }

  /* Unscheduled tiles alternate like a chessboard. */
  .unscheduled .item {
    margin-top: 0;
  }

  .item.dark {
    background: var(--tile-background-alt);
  }

  .item.selected {
    background: var(--vscode-list-inactiveSelectionBackground);
  }

  .splitter {
    height: 4px;
    cursor: row-resize;
    touch-action: none;
    border-top: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
  }

  .splitter:hover,
  .splitter:focus-visible {
    background: var(--vscode-sash-hoverBorder, var(--vscode-focusBorder));
  }

  .grid {
    padding: 4px 12px 12px;
  }

  .week {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
  }

  .weekday {
    padding: 2px 4px;
    font-size: 12px;
    color: var(--vscode-descriptionForeground);
  }

  .day {
    min-height: 88px;
    padding: 2px;
    border: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
    margin: -1px 0 0 -1px;
    overflow: hidden;
  }

  .day.other {
    background: var(--vscode-sideBar-background, transparent);
    color: var(--vscode-descriptionForeground);
  }

  .day.today .date {
    font-weight: 700;
    text-decoration: underline;
  }

  .day.drop {
    outline: 2px solid var(--vscode-focusBorder);
    outline-offset: -2px;
  }

  .date {
    font-size: 11px;
    padding: 0 2px;
  }

  .item {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 2px;
    padding: 0 4px;
    font-size: 12px;
    line-height: 18px;
    /* No frame: two tile backgrounds that differ a little from the page (styles.css). */
    background: var(--tile-background);
    border-radius: 2px;
    white-space: nowrap;
    overflow: hidden;
  }

  .item.personal {
    cursor: grab;
  }


  .item:focus {
    outline: 1px solid var(--vscode-focusBorder);
  }

  /* Jira dates, also in the legend. A little closer to the text color for contrast on tiles. */
  .sample.jira,
  .item.jira {
    color: color-mix(
      in srgb,
      var(--vscode-descriptionForeground) 70%,
      var(--vscode-editor-foreground)
    );
    font-style: italic;
  }

  .tag {
    font-size: 10px;
    font-style: normal;
    text-transform: uppercase;
  }

  .key {
    font-family: var(--vscode-editor-font-family, monospace);
  }

  .text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .text.unread {
    font-weight: 600;
  }

  .clear {
    display: inline-flex;
    padding: 0;
    background: transparent;
    border: 0;
    color: var(--vscode-descriptionForeground);
    cursor: pointer;
  }
</style>
