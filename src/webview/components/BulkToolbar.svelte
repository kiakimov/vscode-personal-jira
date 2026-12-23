<!--
  Actions for the selected issues.
-->
<script lang="ts">
  import { PERSONAL_PRIORITIES, type PersonalPriority } from '../../shared/types';
  import { app } from '../lib/app.svelte';
  import { PERSONAL_PRIORITY_HINT } from '../lib/format';
  import { send } from '../lib/messages';
  import Icon from './Icon.svelte';

  /** Selected issues that exist in the current data, in display order when visible. */
  const ids = $derived.by(() => {
    const visible = app.visibleIds.filter((id) => app.selectedSet.has(id));
    const rest = app.selected.filter((id) => !visible.includes(id) && app.rowById.has(id));
    return [...visible, ...rest];
  });
  const allFavorite = $derived(ids.every((id) => app.rowById.get(id)?.meta.favorite));
  const isSearch = $derived(app.payload?.kind === 'search');

  function setPriority(event: Event & { currentTarget: HTMLSelectElement }) {
    const value = event.currentTarget.value;
    if (value === '') {
      return;
    }
    app.setPriority(ids, value === 'none' ? null : (value as PersonalPriority));
    event.currentTarget.value = '';
  }
</script>

<!-- The bar always keeps its line, so selecting a row never shifts the rows under the pointer. -->
<div class="bulk" role="toolbar" aria-label="Actions for selected issues" data-testid="bulk-toolbar">
  {#if ids.length === 0}
    <span class="muted" data-testid="selection-hint">
      Select issues to act on them: click, Shift+click or Ctrl/Cmd+click.
    </span>
  {:else}
    <span class="count" data-testid="selection-count">{ids.length} selected</span>

    <select
      aria-label="Set {PERSONAL_PRIORITY_HINT}"
      title={PERSONAL_PRIORITY_HINT}
      data-testid="bulk-priority"
      onchange={setPriority}
    >
      <option value="">Personal priority…</option>
      {#each PERSONAL_PRIORITIES as level (level)}
        <option value={level}>{level}</option>
      {/each}
      <option value="none">Clear</option>
    </select>

    <button
      type="button"
      class="tool"
      aria-pressed={allFavorite}
      data-testid="bulk-favorite"
      onclick={() => app.toggleFavorite(ids)}
    >
      <Icon name={allFavorite ? 'star-filled' : 'star'} size={12} />
      {allFavorite ? 'Unfavorite' : 'Favorite'}
    </button>

    {#if !isSearch}
      <button
        type="button"
        class="tool"
        data-testid="bulk-move"
        onclick={() => app.pickTarget('move', ids)}
      >
        <Icon name="move" size={12} />
        Move to…
      </button>
    {/if}
    <button type="button" class="tool" data-testid="bulk-add" onclick={() => app.pickTarget('add', ids)}>
      <Icon name="plus" size={12} />
      {app.isContainer ? 'Add also to…' : 'Add to…'}
    </button>

    {#if app.canRemove(ids)}
      <button
        type="button"
        class="tool"
        data-testid="bulk-remove"
        onclick={() => app.removeFromSource(ids)}
      >
        <Icon name="trash" size={12} />
        Remove from list
      </button>
    {/if}

    {#if app.isUpdated || app.hasUpdates(ids)}
      <button
        type="button"
        class="tool"
        title="Remove the selected issues from Notifications. Jira is not changed."
        data-testid="bulk-dismiss"
        onclick={() => app.dismissUpdates(ids)}
      >
        <Icon name="x" size={12} />
        Dismiss
      </button>
      <button
        type="button"
        class="tool"
        title="Mark the changes of the selected issues as read (Shift+U)"
        disabled={!app.hasUnread(ids)}
        data-testid="bulk-mark-read"
        onclick={() => app.markRead(ids, true)}
      >
        Mark as read
      </button>
      <button
        type="button"
        class="tool"
        title="Mark the changes of the selected issues as unread (Shift+U)"
        disabled={!app.hasRead(ids)}
        data-testid="bulk-mark-unread"
        onclick={() => app.markRead(ids, false)}
      >
        Mark as unread
      </button>
    {/if}

    {#if ids.length === 1}
      <button
        type="button"
        class="tool"
        data-testid="bulk-open-jira"
        onclick={() => send({ type: 'openInJira', issueId: ids[0] })}
      >
        <Icon name="external" size={12} />
        Open in Jira
      </button>
    {/if}

    <button
      type="button"
      class="link"
      data-testid="bulk-clear"
      onclick={() => {
        app.selected = [];
      }}
    >
      Clear selection
    </button>
  {/if}
</div>

<style>
  .bulk {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 6px;
    height: 28px;
    overflow-x: auto;
    overflow-y: hidden;
    padding: 0 12px;
    white-space: nowrap;
    background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
    border-bottom: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
  }

  .muted {
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
  }

  .count {
    font-weight: 600;
  }

  select {
    height: 22px;
    background: var(--vscode-dropdown-background);
    color: var(--vscode-dropdown-foreground);
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border, transparent));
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
  .tool:disabled {
    opacity: 0.5;
    cursor: default;
  }


  .link {
    margin-left: auto;
    padding: 0;
    background: transparent;
    border: 0;
    color: var(--vscode-textLink-foreground);
    cursor: pointer;
  }
</style>
