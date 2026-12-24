<!--
  Root of the Jira editor tab.
-->
<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { HostToWebview } from '../../shared/protocol';
  import { app } from '../lib/app.svelte';
  import { isTextTarget } from '../lib/format';
  import { send } from '../lib/messages';
  import { onMessage } from '../stores/vscode.svelte';
  import BoardView from './BoardView.svelte';
  import BulkToolbar from './BulkToolbar.svelte';
  import CalendarView from './CalendarView.svelte';
  import ContextMenu from './ContextMenu.svelte';
  import DetailPane from './DetailPane.svelte';
  import FiltersBar from './FiltersBar.svelte';
  import Header from './Header.svelte';
  import Icon from './Icon.svelte';
  import IssueList from './IssueList.svelte';
  import SearchBar from './SearchBar.svelte';
  import ListBar from './ListBar.svelte';

  let scroller = $state<HTMLElement>();
  let paneWidth = $state(420);
  let scrollFrame = 0;

  const payload = $derived(app.payload);
  const mode = $derived(app.view.mode);

  onMount(() => {
    const unsubscribe = onMessage((message) => app.handleMessage(message as HostToWebview));
    send({ type: 'ready' });
    return unsubscribe;
  });

  // Persist UI-local state when it changes.
  $effect(() => {
    void [app.selected, app.focused, app.detailId, app.columnMenuOpen, app.calendarMonth];
    app.persist();
  });

  // An issue that stays selected alone for a moment is read, like a previewed email.
  // The candidate is chosen when the only selected issue changes, and when the
  // user first acts after a reload (a restored selection is not read before).
  $effect(() => {
    const id = app.soleSelected;
    const active = app.userActive;
    untrack(() => app.chooseReadCandidate(active ? id : null));
  });
  // The timer runs only while the page has the focus and the issue is on screen.
  $effect(() => {
    const candidate = app.readCandidate;
    if (candidate && app.pageFocused && app.onScreenIds.has(candidate.issueId)) {
      return untrack(() => app.readAfterSelection(candidate));
    }
  });

  // Restore the scroll position after a collection change or a reload.
  $effect(() => {
    const top = app.restoreScroll;
    const el = scroller;
    if (top !== null && el) {
      tick().then(() => {
        el.scrollTop = top;
        app.restoreScroll = null;
      });
    }
  });

  function onScroll() {
    if (!scroller) {
      return;
    }
    app.scrollTop = scroller.scrollTop;
    cancelAnimationFrame(scrollFrame);
    scrollFrame = requestAnimationFrame(() => app.persist());
  }

  function windowKeydown(event: KeyboardEvent) {
    const undo =
      (event.metaKey || event.ctrlKey) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === 'z';
    if (undo && !isTextTarget(event.target) && app.payload?.canUndo) {
      event.preventDefault();
      send({ type: 'undo' });
    }
  }
</script>

<svelte:window
  onkeydown={windowKeydown}
  onkeydowncapture={() => (app.userActive = true)}
  onpointerdowncapture={() => (app.userActive = true)}
  onfocus={() => (app.pageFocused = true)}
  onblur={() => (app.pageFocused = false)}
/>

<div class="app">
  {#if !payload}
    <p class="loading" data-testid="app-loading">Loading…</p>
  {:else if !payload.signedIn}
    <div class="signin" data-testid="signin">
      <h1>Jira Personal</h1>
      <p>Sign in to see your Jira issues. Your lists, priorities and notes stay on this computer.</p>
      <button
        type="button"
        class="primary"
        data-testid="signin-button"
        onclick={() => send({ type: 'signIn' })}
      >
        Sign in to Jira
      </button>
    </div>
  {:else}
    <Header />

    {#if payload.kind === 'lists' || ((payload.kind === 'folder' || payload.kind === 'list') && payload.listFacets.length > 0)}
      <ListBar />
    {/if}
    {#if payload.kind === 'search'}
      <SearchBar />
    {/if}
    {#if !payload.complete && payload.kind !== 'search'}
      <div class="banner warning" role="status" data-testid="incomplete-banner">
        <Icon name="alert" size={12} />
        <span>
          Incomplete result: {payload.incompleteReason ?? 'not all issues were loaded'}. Local filters
          apply only to the loaded issues.
        </span>
      </div>
    {/if}
    {#if payload.kind === 'smart'}
      <div class="banner info" data-testid="smart-hint">
        Contents come from the filter. Manual placement is not possible here.
      </div>
    {/if}
    {#if payload.kind === 'folder'}
      <div class="banner plain">
        <label class="check">
          <input
            type="checkbox"
            data-testid="include-nested"
            checked={app.view.includeNested}
            onchange={(event) => app.setView({ includeNested: event.currentTarget.checked })}
          />
          <span>Include nested lists</span>
        </label>
      </div>
    {/if}

    <FiltersBar />
    {#if app.payload?.selectionToolbar}
      <BulkToolbar />
    {/if}

    <div class="body">
      <main class="content" bind:this={scroller} onscroll={onScroll} data-testid="content">
        {#if mode === 'board'}
          <BoardView />
        {:else if mode === 'calendar'}
          <CalendarView />
        {:else}
          <IssueList compact={mode === 'compact'} />
        {/if}
      </main>
      <DetailPane bind:width={paneWidth} />
    </div>
  {/if}

  <ContextMenu />

  {#if app.notice}
    <div class="notice" role="status" data-testid="notice">
      <span>{app.notice}</span>
      <button
        type="button"
        aria-label="Dismiss"
        onclick={() => {
          app.notice = null;
        }}
      >
        <Icon name="x" size={12} />
      </button>
    </div>
  {/if}
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .loading {
    padding: 16px;
    color: var(--vscode-descriptionForeground);
  }

  .signin {
    margin: 48px auto;
    max-width: 420px;
    text-align: center;
  }

  .signin h1 {
    font-size: 18px;
    font-weight: 600;
  }

  .signin p {
    color: var(--vscode-descriptionForeground);
  }

  .primary {
    padding: 4px 14px;
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border: 1px solid var(--vscode-button-border, transparent);
    border-radius: 3px;
    cursor: pointer;
  }

  .primary:hover {
    background: var(--vscode-button-hoverBackground);
  }

  .banner {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 12px;
    border-bottom: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
  }

  .banner.warning {
    background: var(--vscode-inputValidation-warningBackground);
    border-color: var(--vscode-inputValidation-warningBorder, transparent);
  }

  .banner.info {
    background: var(--vscode-inputValidation-infoBackground, transparent);
    border-color: var(--vscode-inputValidation-infoBorder, transparent);
  }

  .check {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
  }

  .body {
    flex: 1;
    display: flex;
    min-height: 0;
  }

  .content {
    flex: 1;
    min-width: 0;
    overflow: auto;
  }

  .notice {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 50;
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: 420px;
    padding: 6px 10px;
    background: var(--vscode-notifications-background, var(--vscode-editorWidget-background));
    color: var(--vscode-notifications-foreground, inherit);
    border: 1px solid var(--vscode-notifications-border, var(--vscode-widget-border, transparent));
    box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
  }

  .notice button {
    display: inline-flex;
    padding: 0;
    background: transparent;
    border: 0;
    cursor: pointer;
  }
</style>
