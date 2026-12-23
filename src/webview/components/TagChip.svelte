<!--
  Personal tag chip. Grouping tags open the tag selection; note tags are plain text.
-->
<script lang="ts">
  import { app } from '../lib/app.svelte';
  import { send } from '../lib/messages';
  import Icon from './Icon.svelte';

  let { tag }: { tag: string } = $props();

  const note = $derived(app.noteTags.has(tag));

  function open(event: MouseEvent) {
    event.stopPropagation();
    send({ type: 'openTags', tags: [tag] });
  }
</script>

{#if note}
  <span class="chip note" title="Note tag — not used for grouping" data-testid="note-tag-{tag}">
    <Icon name="note" size={10} />
    <span>{tag}</span>
  </span>
{:else}
  <button
    type="button"
    class="chip"
    title="Show issues with tag “{tag}”"
    data-testid="tag-{tag}"
    onclick={open}
    ondblclick={(event) => event.stopPropagation()}
  >
    #{tag}
  </button>
{/if}

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    max-width: 100%;
    margin-right: 3px;
    padding: 0 5px;
    border: 1px solid var(--vscode-widget-border, var(--vscode-contrastBorder, transparent));
    border-radius: 8px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
    font-size: 11px;
    line-height: 15px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    vertical-align: middle;
  }

  button.chip {
    cursor: pointer;
  }

  button.chip:hover {
    border-color: var(--vscode-focusBorder);
  }

  .chip.note {
    background: transparent;
    color: var(--vscode-descriptionForeground);
    font-style: italic;
    border-style: dashed;
  }
</style>
