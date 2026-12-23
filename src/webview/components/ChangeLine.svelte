<!--
  "What changed" line: the newest change with author and time, and the
  number of other changes. The tooltip lists all changes, newest first.
-->
<script lang="ts">
  import type { IssueUpdate } from '../../shared/types';
  import { changeList, changeText } from '../lib/format';

  let { update, issueKey }: { update: IssueUpdate; issueKey: string } = $props();

  const newest = $derived(update.changes[update.changes.length - 1]);
  const others = $derived(update.changes.length - 1);
</script>

{#if newest}
  <span class="change" title={changeList(update)} data-testid="what-changed-{issueKey}">
    <span class="text">{changeText(newest)}</span>
    {#if others > 0}
      <span class="more">+{others} more</span>
    {/if}
  </span>
{/if}

<style>
  .change {
    display: flex;
    gap: 6px;
    min-width: 0;
    font-size: 12px;
    line-height: 16px;
    color: var(--vscode-descriptionForeground);
  }

  .text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .more {
    flex: none;
  }
</style>
