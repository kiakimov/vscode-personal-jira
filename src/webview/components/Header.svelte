<!--
  Collection header: title, sync status, refresh, undo, the list order and
  columns of the table, the compact list and the board, and the view switcher.
-->
<script lang="ts">
  import type { ViewMode } from '../../shared/types';
  import { app } from '../lib/app.svelte';
  import { formatTime, VIEW_LABELS } from '../lib/format';
  import { send } from '../lib/messages';
  import BoardColumnMenu from './BoardColumnMenu.svelte';
  import ColumnMenu from './ColumnMenu.svelte';
  import Icon, { type IconName } from './Icon.svelte';

  const VIEW_ICONS: Record<ViewMode, IconName> = {
    table: 'table',
    compact: 'compact',
    board: 'board',
    calendar: 'calendar',
  };

  const MODES: ViewMode[] = ['table', 'compact', 'board', 'calendar'];

  const payload = $derived(app.payload);
  const sync = $derived(payload?.sync);
  /** Displayed issues with unread changes, for "Mark all as read". */
  const unreadVisible = $derived(
    app.displayedIds.filter((id) => app.rowById.get(id)?.update?.unread)
  );
</script>

{#if payload}
  <header class="header">
    <h1 class="title" data-testid="collection-title">{payload.title}</h1>

    <span class="sync" data-testid="sync-status" role="status">
      {#if sync?.loading}
        <Icon name="loader" />
        <span>Syncing{sync.progress ? ` · ${sync.progress}` : '…'}</span>
      {:else if sync?.lastSyncAt}
        <span>Updated {formatTime(sync.lastSyncAt)}</span>
      {/if}
    </span>

    <span class="spacer"></span>

    <button
      type="button"
      class="tool"
      data-testid="refresh"
      title="Refresh Jira data"
      disabled={sync?.loading}
      onclick={() => send({ type: 'refresh' })}
    >
      <Icon name="refresh" />
      <span>Refresh</span>
    </button>
    {#if payload.kind === 'updated'}
      <button
        type="button"
        class="tool"
        data-testid="mark-all-read"
        title="Mark the changes of all shown issues as read. Nothing is dismissed."
        disabled={unreadVisible.length === 0}
        onclick={() => app.markRead(unreadVisible, true)}
      >
        Mark all as read
      </button>
    {/if}
    <button
      type="button"
      class="tool"
      data-testid="undo"
      title="Undo the last list change (Ctrl/Cmd+Z)"
      disabled={!payload.canUndo}
      onclick={() => send({ type: 'undo' })}
    >
      <Icon name="undo" />
      <span>Undo</span>
    </button>

    {#if app.view.mode === 'table' || app.view.mode === 'compact'}
      <!-- The compact list has no column headers, so this is its only way back from a column sort. -->
      <button
        type="button"
        class="tool order"
        aria-pressed={app.view.sort === null}
        data-testid="my-order"
        title="Show issues in your manual order"
        onclick={() => app.setView({ sort: null })}
      >
        My order
      </button>
      {#if app.view.mode === 'table'}
        <ColumnMenu />
      {/if}
    {:else if app.view.mode === 'board' && app.view.boardGroupBy === 'lists'}
      <BoardColumnMenu />
    {/if}

    <div class="switcher" role="group" aria-label="View">
      {#each MODES as mode (mode)}
        <button
          type="button"
          class="tool"
          class:active={app.view.mode === mode}
          aria-pressed={app.view.mode === mode}
          data-testid="view-{mode}"
          onclick={() => app.setView({ mode })}
        >
          <Icon name={VIEW_ICONS[mode]} />
          <span>{VIEW_LABELS[mode]}</span>
        </button>
      {/each}
    </div>
  </header>

  {#if sync?.error}
    <div class="warning" role="alert" data-testid="sync-error">
      <Icon name="alert" />
      <span class="grow">{sync.error}</span>
      <button type="button" class="tool" data-testid="retry" onclick={() => send({ type: 'refresh' })}>
        Retry
      </button>
    </div>
  {/if}
{/if}

<style>
  .header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
    flex-wrap: wrap;
  }

  .title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sync {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
  }

  .spacer,
  .grow {
    flex: 1;
  }

  .switcher {
    display: inline-flex;
    border: 1px solid var(--vscode-widget-border, var(--vscode-contrastBorder, transparent));
    border-radius: 3px;
  }

  .tool {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 8px;
    border: 1px solid transparent;
    border-radius: 3px;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    cursor: pointer;
  }

  .switcher .tool {
    border-radius: 0;
    background: transparent;
    color: var(--vscode-foreground);
  }

  .tool:hover:not(:disabled) {
    background: var(--vscode-button-secondaryHoverBackground, var(--vscode-toolbar-hoverBackground));
  }

  .tool:disabled {
    opacity: 0.5;
    cursor: default;
  }

  /* My order while it is the current order. */
  .order[aria-pressed='true'] {
    background: transparent;
    color: var(--vscode-descriptionForeground);
    border-color: var(--vscode-widget-border, transparent);
  }

  .switcher .tool.active {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border-color: var(--vscode-contrastActiveBorder, transparent);
  }

  .warning {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 12px;
    background: var(--vscode-inputValidation-warningBackground);
    border-bottom: 1px solid var(--vscode-inputValidation-warningBorder, transparent);
    color: var(--vscode-foreground);
  }
</style>
