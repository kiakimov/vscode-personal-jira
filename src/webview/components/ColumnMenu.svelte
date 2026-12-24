<!--
  Column picker of the table: shows, hides and orders columns.
-->
<script lang="ts">
  import { COLUMN_IDS, type ColumnId } from '../../shared/types';
  import { app } from '../lib/app.svelte';
  import { COLUMN_LABELS } from '../lib/format';
  import HeaderMenu from './HeaderMenu.svelte';
  import Icon from './Icon.svelte';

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
</script>

<HeaderMenu bind:open={app.columnMenuOpen} label="Columns" icon="columns" width={220} testId="columns-menu">
  <ul>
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
</HeaderMenu>

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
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
