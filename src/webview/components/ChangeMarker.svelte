<!--
  Change marker for issues with changes in Jira that the user has not dismissed.
  Unread: a "New" text badge. Read: a quiet dot with the hidden text "Changed".
  The state never depends on color alone; the tooltip names the newest change.
-->
<script lang="ts">
  import type { IssueUpdate } from '../../shared/types';
  import { changeMarkerHint } from '../lib/format';

  let { update, issueKey }: { update: IssueUpdate; issueKey: string } = $props();

  const hint = $derived(changeMarkerHint(update));
</script>

{#if update.unread}
  <span
    class="marker new"
    role="img"
    title={hint}
    aria-label={hint}
    data-state="unread"
    data-testid="changed-{issueKey}"
  >
    <span aria-hidden="true">New</span>
  </span>
{:else}
  <span
    class="marker read"
    role="img"
    title={hint}
    aria-label={hint}
    data-state="read"
    data-testid="changed-{issueKey}"
  >
    <span class="dot" aria-hidden="true"></span>
    <span class="visually-hidden">Changed</span>
  </span>
{/if}

<style>
  .marker {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: 3px;
    vertical-align: middle;
    color: var(--vscode-notificationsInfoIcon-foreground, var(--vscode-charts-blue, currentColor));
  }

  /*
   * Sizes follow --list-font of the table and compact list; the 13px fallback
   * keeps the board and calendar unchanged.
   */
  .new {
    padding: 0 4px;
    border: 1px solid currentColor;
    border-radius: 8px;
    font-family: var(--vscode-font-family, sans-serif);
    font-size: calc(var(--list-font, 13px) - 3px);
    font-weight: 700;
    line-height: var(--list-font, 13px);
    text-transform: uppercase;
  }

  .read {
    width: 12px;
    height: 12px;
    color: var(--vscode-descriptionForeground);
  }

  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    border: 1px solid currentColor;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
