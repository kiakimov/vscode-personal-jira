<!--
  Jira search box and search status for the search collection.
-->
<script lang="ts">
  import { app } from '../lib/app.svelte';
  import { send } from '../lib/messages';
  import Icon from './Icon.svelte';

  const search = $derived(app.search);
  let query = $state('');
  let edited = false;

  // Show the host query until the user starts typing.
  $effect(() => {
    const hostQuery = search?.query;
    if (!edited && hostQuery !== undefined) {
      query = hostQuery;
    }
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const value = query.trim();
    if (value) {
      edited = false;
      send({ type: 'search', query: value });
    }
  }
</script>

<form class="search" role="search" onsubmit={submit} data-testid="search-form">
  <label class="box">
    <Icon name="search" size={12} />
    <input
      type="text"
      placeholder="Key, link, text or JQL (prefix jql:)"
      aria-label="Search Jira"
      data-testid="search-input"
      bind:value={query}
      oninput={() => (edited = true)}
    />
  </label>
  <button type="submit" class="tool" data-testid="search-submit" disabled={search?.loading}>
    Search
  </button>
  {#if search?.loading}
    <span class="muted" role="status" data-testid="search-loading">
      <Icon name="loader" size={12} />
      Searching{search.progress ? ` · ${search.progress}` : '…'}
    </span>
  {/if}
</form>

{#if search?.jql}
  <div class="jql muted" data-testid="search-jql">JQL: <code>{search.jql}</code></div>
{/if}
{#if search?.error}
  <div class="error" role="alert" data-testid="search-error">{search.error}</div>
{/if}
{#if search && !search.loading && !search.error && !search.complete}
  <div class="banner" role="status" data-testid="search-incomplete">
    Incomplete: more results in Jira. Filters apply only to the loaded issues.
  </div>
{/if}

<style>
  .search {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
  }

  .box {
    flex: 1;
    max-width: 640px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 6px;
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent));
    border-radius: 2px;
  }

  .box:focus-within {
    border-color: var(--vscode-focusBorder);
  }

  .box input {
    flex: 1;
    background: transparent;
    border: 0;
    outline: none;
    color: var(--vscode-input-foreground);
  }

  .tool {
    height: 24px;
    padding: 0 10px;
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border: 1px solid transparent;
    border-radius: 3px;
    cursor: pointer;
  }

  .tool:disabled {
    opacity: 0.5;
  }

  .muted {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--vscode-descriptionForeground);
  }

  .jql {
    padding: 0 12px 4px;
    font-size: 11px;
  }

  .error {
    padding: 4px 12px;
    color: var(--vscode-errorForeground);
  }

  .banner {
    padding: 4px 12px;
    background: var(--vscode-inputValidation-warningBackground);
    border-bottom: 1px solid var(--vscode-inputValidation-warningBorder, transparent);
  }
</style>
