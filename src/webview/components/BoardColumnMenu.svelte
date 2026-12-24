<!--
  Board column picker: the lists and folders shown as board columns.
-->
<script lang="ts">
  import { app } from '../lib/app.svelte';
  import HeaderMenu from './HeaderMenu.svelte';

  const chosen = $derived(app.view.boardColumns);
  const pickable = $derived(
    (app.payload?.containers ?? []).filter(
      (container) => container.kind === 'list' || container.kind === 'folder'
    )
  );

  function toggleColumn(id: string) {
    app.setView({
      boardColumns: chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id],
    });
  }
</script>

<HeaderMenu
  label="Columns"
  groupLabel="Board columns"
  icon="columns"
  width={240}
  testId="board-columns"
>
  <p class="muted">{chosen.length ? 'Selected lists' : 'Default columns'}</p>
  {#each pickable as container (container.id)}
    <label class="option">
      <input
        type="checkbox"
        checked={chosen.includes(container.id)}
        onchange={() => toggleColumn(container.id)}
      />
      <span>{container.path}</span>
    </label>
  {:else}
    <p class="muted">No lists yet</p>
  {/each}
  {#if chosen.length}
    <button type="button" class="link" onclick={() => app.setView({ boardColumns: [] })}>
      Use default columns
    </button>
  {/if}
</HeaderMenu>

<style>
  p {
    margin: 2px 8px;
  }

  .muted {
    color: var(--vscode-descriptionForeground);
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
</style>
