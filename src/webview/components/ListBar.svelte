<!--
  List bar: the selected folders or lists and other lists that narrow the selection.
  In an intersection (kind "lists") every selected list can be removed.
-->
<script lang="ts">
  import { app } from '../lib/app.svelte';
  import { send } from '../lib/messages';
  import Icon from './Icon.svelte';

  const selected = $derived(app.payload?.selectedLists ?? []);
  const facets = $derived(app.payload?.listFacets ?? []);
  const removable = $derived(app.payload?.kind === 'lists');

  /** Path of a selected container, for its chip. */
  function pathOf(containerId: string): string {
    return (
      app.payload?.containers.find((container) => container.id === containerId)?.path ??
      containerId
    );
  }

  function remove(containerId: string) {
    send({ type: 'openLists', containerIds: selected.filter((item) => item !== containerId) });
  }

  function add(containerId: string) {
    send({ type: 'openLists', containerIds: [...selected, containerId] });
  }
</script>

<div class="list-bar" data-testid="list-bar" aria-label="List selection" role="group">
  <span class="label">In:</span>
  {#each selected as containerId (containerId)}
    <span class="chip selected" data-testid="selected-list-{containerId}">
      {pathOf(containerId)}
      {#if removable}
        <button
          type="button"
          class="remove"
          aria-label="Remove {pathOf(containerId)} from the selection"
          title="Remove from the selection"
          data-testid="remove-list-{containerId}"
          onclick={() => remove(containerId)}
        >
          <Icon name="x" size={10} />
        </button>
      {/if}
    </span>
  {:else}
    <span class="muted">All my lists</span>
  {/each}

  {#if facets.length}
    <span class="label narrow">Also in:</span>
    {#each facets as facet (facet.containerId)}
      <button
        type="button"
        class="chip facet"
        title="Show only issues that are also in {facet.path}"
        data-testid="facet-{facet.containerId}"
        onclick={() => add(facet.containerId)}
      >
        {facet.path} ({facet.count})
      </button>
    {/each}
  {/if}
</div>

<style>
  .list-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 4px 12px;
    border-bottom: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
  }

  .label {
    color: var(--vscode-descriptionForeground);
  }

  .narrow {
    margin-left: 12px;
  }

  .muted {
    color: var(--vscode-descriptionForeground);
    font-style: italic;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0 6px;
    border: 1px solid var(--vscode-widget-border, var(--vscode-contrastBorder, transparent));
    border-radius: 10px;
    font-size: 12px;
    line-height: 18px;
  }

  .selected {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }

  .facet {
    background: transparent;
    cursor: pointer;
  }

  .facet:hover {
    border-color: var(--vscode-focusBorder);
  }

  .remove {
    display: inline-flex;
    padding: 0 0 0 2px;
    background: transparent;
    border: 0;
    color: inherit;
    cursor: pointer;
  }
</style>
