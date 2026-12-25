<!--
  Placement chip: the folder or list name, with the full path as tooltip. Opens that list.
-->
<script lang="ts">
  import type { PlacementInfo } from '../../shared/types';
  import { send } from '../lib/messages';

  let { placement }: { placement: PlacementInfo } = $props();

  function open(event: MouseEvent) {
    event.stopPropagation();
    send({ type: 'openLists', containerIds: [placement.containerId] });
  }
</script>

<button
  type="button"
  class="chip"
  title="Open {placement.path}"
  data-testid="list-chip-{placement.containerId}"
  onclick={open}
  ondblclick={(event) => event.stopPropagation()}
  onkeydown={(event) => {
    // Enter and Space activate the chip, not the row shortcuts.
    if (event.key === 'Enter' || event.key === ' ') {
      event.stopPropagation();
    }
  }}
>
  {placement.name}
</button>

<style>
  /*
   * Sizes follow --list-font of the table and compact list; the 13px fallback
   * keeps the board and calendar unchanged.
   */
  .chip {
    display: inline-block;
    max-width: 140px;
    margin-left: 4px;
    padding: 0 5px;
    border: 1px solid var(--vscode-widget-border, var(--vscode-contrastBorder, transparent));
    border-radius: 8px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
    font-size: calc(var(--list-font, 13px) - 2px);
    line-height: calc(var(--list-font, 13px) + 2px);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    vertical-align: middle;
    cursor: pointer;
  }

  .chip:hover {
    border-color: var(--vscode-focusBorder);
  }
</style>
