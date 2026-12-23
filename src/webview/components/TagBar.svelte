<!--
  Tag selection bar: selected tags (removable) and tags that narrow the selection.
-->
<script lang="ts">
  import { app } from '../lib/app.svelte';
  import { send } from '../lib/messages';
  import Icon from './Icon.svelte';

  const selected = $derived(app.payload?.selectedTags ?? []);
  const facets = $derived(app.payload?.tagFacets ?? []);

  function remove(tag: string) {
    send({ type: 'openTags', tags: selected.filter((item) => item !== tag) });
  }

  function add(tag: string) {
    send({ type: 'openTags', tags: [...selected, tag] });
  }
</script>

<div class="tag-bar" data-testid="tag-bar" aria-label="Tag selection" role="group">
  <span class="label">Tags:</span>
  {#each selected as tag (tag)}
    <span class="chip selected" data-testid="selected-tag-{tag}">
      #{tag}
      <button
        type="button"
        class="remove"
        aria-label="Remove tag {tag}"
        title="Remove tag"
        data-testid="remove-tag-{tag}"
        onclick={() => remove(tag)}
      >
        <Icon name="x" size={10} />
      </button>
    </span>
  {:else}
    <span class="muted">All tagged issues</span>
  {/each}

  {#if facets.length}
    <span class="label narrow">Narrow by:</span>
    {#each facets as facet (facet.tag)}
      <button
        type="button"
        class="chip facet"
        title="Show only issues that also have “{facet.tag}”"
        data-testid="facet-{facet.tag}"
        onclick={() => add(facet.tag)}
      >
        #{facet.tag} ({facet.count})
      </button>
    {/each}
  {/if}
</div>

<style>
  .tag-bar {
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
