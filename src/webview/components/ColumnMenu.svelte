<!--
  Column picker: shows, hides and orders table columns.
-->
<script lang="ts">
  import { COLUMN_IDS, type ColumnId } from '../../shared/types';
  import { app } from '../lib/app.svelte';
  import { COLUMN_LABELS } from '../lib/format';
  import Icon from './Icon.svelte';

  /** Minimum width of the popup in pixels (see .popup). */
  const POPUP_WIDTH = 220;

  let root = $state<HTMLDivElement>();
  let button = $state<HTMLButtonElement>();

  const visible = $derived(app.view.columns);
  const hidden = $derived(COLUMN_IDS.filter((column) => !visible.includes(column)));

  function toggle(column: ColumnId) {
    const columns = visible.includes(column)
      ? visible.filter((item) => item !== column)
      : [...visible, column];
    if (columns.length > 0) {
      app.setView({ columns });
    }
  }

  function move(column: ColumnId, offset: -1 | 1) {
    const index = visible.indexOf(column);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= visible.length) {
      return;
    }
    const columns = [...visible];
    [columns[index], columns[target]] = [columns[target], columns[index]];
    app.setView({ columns });
  }

  /** Popup placement that keeps it inside the window, also after the header wraps. */
  let placement = $state({ alignLeft: false, maxHeight: 0 });

  $effect(() => {
    if (app.columnMenuOpen && button) {
      const rect = button.getBoundingClientRect();
      placement = {
        alignLeft: rect.right < POPUP_WIDTH,
        maxHeight: Math.max(120, window.innerHeight - rect.bottom - 8),
      };
    }
  });

  function windowPointer(event: PointerEvent) {
    if (app.columnMenuOpen && root && !root.contains(event.target as Node)) {
      app.columnMenuOpen = false;
    }
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && app.columnMenuOpen) {
      event.stopPropagation();
      app.columnMenuOpen = false;
      button?.focus();
    }
  }
</script>

<svelte:window onpointerdown={windowPointer} onkeydown={keydown} />

<div class="columns" bind:this={root} role="presentation">
  <button
    type="button"
    class="tool"
    aria-haspopup="true"
    aria-expanded={app.columnMenuOpen}
    data-testid="columns-menu"
    bind:this={button}
    onclick={() => (app.columnMenuOpen = !app.columnMenuOpen)}
  >
    <Icon name="columns" size={12} />
    Columns
  </button>
  {#if app.columnMenuOpen}
    <ul
      class="popup"
      class:align-left={placement.alignLeft}
      style:max-height={placement.maxHeight ? `${placement.maxHeight}px` : undefined}
      aria-label="Columns"
      data-testid="columns-popup"
    >
      {#each [...visible, ...hidden] as column (column)}
        {@const shown = visible.includes(column)}
        <li>
          <label>
            <input
              type="checkbox"
              checked={shown}
              disabled={shown && visible.length === 1}
              data-testid="column-toggle-{column}"
              onchange={() => toggle(column)}
            />
            <span>{COLUMN_LABELS[column]}</span>
          </label>
          {#if shown}
            <button
              type="button"
              class="icon"
              aria-label="Move {COLUMN_LABELS[column]} left"
              title="Move left"
              disabled={visible.indexOf(column) === 0}
              onclick={() => move(column, -1)}
            >
              <Icon name="chevron-left" size={12} />
            </button>
            <button
              type="button"
              class="icon"
              aria-label="Move {COLUMN_LABELS[column]} right"
              title="Move right"
              disabled={visible.indexOf(column) === visible.length - 1}
              onclick={() => move(column, 1)}
            >
              <Icon name="chevron-right" size={12} />
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .columns {
    position: relative;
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

  .popup {
    position: absolute;
    z-index: 30;
    top: 100%;
    right: 0;
    min-width: 220px;
    overflow-y: auto;
    margin: 2px 0 0;
    padding: 4px 0;
    list-style: none;
    background: var(--vscode-dropdown-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border, transparent));
    box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
  }

  .popup.align-left {
    right: auto;
    left: 0;
  }

  li {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 6px;
    line-height: 22px;
  }

  li:hover {
    background: var(--vscode-list-hoverBackground);
  }

  label {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
  }

  .icon {
    display: inline-flex;
    padding: 2px;
    background: transparent;
    border: 0;
    cursor: pointer;
  }

  .icon:disabled {
    opacity: 0.35;
    cursor: default;
  }
</style>
