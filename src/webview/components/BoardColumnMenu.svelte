<!--
  Board column picker: the lists and folders shown as board columns.
-->
<script lang="ts">
  import { app } from '../lib/app.svelte';
  import { popupPlacement, type PopupPlacement } from '../lib/popup';
  import Icon from './Icon.svelte';

  /** Width of the popup in pixels when the window is wide enough. */
  const POPUP_WIDTH = 240;

  let open = $state(false);
  let root = $state<HTMLDivElement>();
  let button = $state<HTMLButtonElement>();
  let placement = $state<PopupPlacement | null>(null);

  const chosen = $derived(app.view.boardColumns);
  const pickable = $derived(
    (app.payload?.containers ?? []).filter(
      (container) => container.kind === 'list' || container.kind === 'folder'
    )
  );

  function toggleOpen() {
    open = !open;
    if (open && button) {
      placement = popupPlacement(button, POPUP_WIDTH);
    }
  }

  function toggleColumn(id: string) {
    app.setView({
      boardColumns: chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id],
    });
  }

  function windowPointer(event: PointerEvent) {
    if (open && root && !root.contains(event.target as Node)) {
      open = false;
    }
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      open = false;
      button?.focus();
    }
  }
</script>

<svelte:window onpointerdown={windowPointer} onkeydown={keydown} />

<div class="picker" bind:this={root} role="presentation">
  <button
    type="button"
    class="tool"
    aria-haspopup="true"
    aria-expanded={open}
    data-testid="board-columns"
    bind:this={button}
    onclick={toggleOpen}
  >
    <Icon name="columns" size={12} />
    Columns
  </button>
  {#if open}
    <div
      class="popup"
      style:left={placement ? `${placement.left}px` : undefined}
      style:top={placement ? `${placement.top}px` : undefined}
      style:width={placement ? `${placement.width}px` : undefined}
      style:max-height={placement ? `${placement.maxHeight}px` : undefined}
      role="group"
      aria-label="Board columns"
      data-testid="board-columns-popup"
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
    </div>
  {/if}
</div>

<style>
  .picker {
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
    position: fixed;
    z-index: 30;
    overflow-y: auto;
    padding: 4px 0;
    background: var(--vscode-dropdown-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border, transparent));
    box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
    overflow-wrap: anywhere;
  }


  .popup p {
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
