<!--
  "What changed" lines: the newest changes, one per line, with author and time,
  and the number of other changes. The tooltip lists all changes, newest first.
-->
<script lang="ts">
  import type { IssueChange, IssueUpdate } from '../../shared/types';
  import { describeChange } from '../../shared/updates';
  import { changeList, changeMeta } from '../lib/format';

  /** Changes shown as lines; older ones are counted in "+N more" and listed in the tooltip. */
  const MAX_LINES = 5;

  let { update, issueKey }: { update: IssueUpdate; issueKey: string } = $props();

  const shown = $derived<IssueChange[]>(update.changes.slice(-MAX_LINES).reverse());
  const others = $derived(update.changes.length - shown.length);
</script>

{#if shown.length}
  <span class="change" title={changeList(update)} data-testid="what-changed-{issueKey}">
    {#each shown as change (change.id)}
      {@const meta = changeMeta(change)}
      <span class="line" data-testid="what-changed-line">
        <span class="text" data-testid="what-changed-text">{describeChange(change)}</span>
        {#if meta}
          <span class="meta" data-testid="what-changed-meta">· {meta}</span>
        {/if}
      </span>
    {/each}
    {#if others > 0}
      <span class="more" data-testid="what-changed-more">+{others} more</span>
    {/if}
  </span>
{/if}

<style>
  /*
   * Sizes follow --list-font of the table and compact list; the 13px fallback
   * keeps the board and calendar unchanged.
   */
  .change {
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-size: calc(var(--list-font, 13px) - 1px);
    line-height: calc(var(--list-font, 13px) + 3px);
    color: var(--vscode-descriptionForeground);
  }

  /*
   * One line per change: a long value is cut off first, so its author and time
   * stay visible. In a very narrow column the value keeps a few characters and
   * the author and time are cut off too.
   */
  .line {
    display: flex;
    gap: 4px;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }

  .text,
  .meta {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .text {
    flex: 0 1000 auto;
    min-width: min(8ch, 100%);
  }

  .meta {
    flex: 0 1 auto;
    min-width: 0;
  }
</style>
