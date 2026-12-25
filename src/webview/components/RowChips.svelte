<!--
  List chips of one row. The container never shrinks, so the chips stay
  visible next to long text; more than MAX_CHIPS chips collapse into "+N".
-->
<script lang="ts">
  import type { PlacementInfo } from '../../shared/types';
  import ListChip from './ListChip.svelte';

  const MAX_CHIPS = 3;

  let { placements }: { placements: PlacementInfo[] } = $props();

  const shown = $derived(placements.slice(0, MAX_CHIPS));
  const hidden = $derived(placements.slice(MAX_CHIPS));
</script>

{#if placements.length}
  <span class="row-chips" title={placements.map((placement) => placement.path).join('\n')}>
    {#each shown as placement (placement.containerId)}
      <ListChip {placement} />
    {/each}
    {#if hidden.length}
      <span
        class="more"
        title="Also in: {hidden.map((placement) => placement.path).join(', ')}"
        data-testid="list-chips-more"
      >
        +{hidden.length}
      </span>
    {/if}
  </span>
{/if}

<style>
  .row-chips {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
  }

  /* Follows --list-font of the table and compact list. */
  .more {
    margin-left: 4px;
    font-size: calc(var(--list-font, 13px) - 2px);
    color: var(--vscode-descriptionForeground);
  }
</style>
