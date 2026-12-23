<!--
  Local filters. Filters only hide rows; they never change positions.
-->
<script lang="ts">
  import {
    PERSONAL_PRIORITIES,
    type DueFilter,
    type FilterState,
    type PlacementFilter,
    type UpdatedFilter,
  } from '../../shared/types';
  import { filterOptions, isEmptyFilter } from '../../shared/filters';
  import { app } from '../lib/app.svelte';
  import Icon from './Icon.svelte';
  import MultiSelect from './MultiSelect.svelte';

  type ListKey =
    | 'projects'
    | 'types'
    | 'jiraPriorities'
    | 'statuses'
    | 'assignees'
    | 'reporters'
    | 'sprints'
    | 'personalPriorities';

  const filters = $derived(app.view.filters);
  /** The board also shows cards of other lists, so their values are offered too. */
  const optionRows = $derived(
    app.view.mode === 'board' ? [...app.rows, ...(app.payload?.boardRows ?? [])] : app.rows
  );
  const options = $derived(filterOptions(optionRows));
  /** Lists selected in the filter that still exist. Deleted lists are ignored. */
  const selectedLists = $derived(app.activeFilters.lists ?? []);
  /**
   * Lists of the rows plus the selected lists that hold none of them, so an
   * active list filter can always be seen and cleared.
   */
  const listOptions = $derived.by(() => {
    const result = options.lists.map((list) => ({ id: list.containerId, path: list.path }));
    for (const id of selectedLists) {
      const container = app.payload?.containers.find((item) => item.id === id);
      if (container && !result.some((list) => list.id === id)) {
        result.push({ id, path: container.path });
      }
    }
    return result;
  });
  const listIds = $derived(listOptions.map((list) => list.id));
  const listLabels = $derived(Object.fromEntries(listOptions.map((list) => [list.id, list.path])));
  const empty = $derived(isEmptyFilter(filters));
  const personalOptions = [...PERSONAL_PRIORITIES, 'none'];

  let saving = $state(false);
  let saveName = $state('');
  let savedOpen = $state(false);
  let savedRoot = $state<HTMLDivElement>();
  let saveInput = $state<HTMLInputElement>();

  /** Sets one field. Empty values remove the field. */
  function update<K extends keyof FilterState>(key: K, value: FilterState[K], debounce = false) {
    const next: FilterState = { ...filters };
    if (
      value === undefined ||
      value === false ||
      value === '' ||
      (Array.isArray(value) && value.length === 0)
    ) {
      delete next[key];
    } else {
      next[key] = value;
    }
    app.setFilters(next, debounce);
  }

  function updateList(key: ListKey, values: string[]) {
    update(key, values as FilterState[typeof key]);
  }

  function startSave() {
    saving = true;
    saveName = '';
    queueMicrotask(() => saveInput?.focus());
  }

  function confirmSave() {
    const name = saveName.trim();
    if (!name) {
      return;
    }
    const others = app.view.savedFilters.filter((saved) => saved.name !== name);
    app.setView({ savedFilters: [...others, { name, filters: { ...filters } }] });
    saving = false;
  }

  function saveKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      confirmSave();
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      saving = false;
    }
  }

  function applySaved(index: number) {
    const saved = app.view.savedFilters[index];
    if (saved) {
      app.setFilters({ ...saved.filters });
    }
    savedOpen = false;
  }

  function deleteSaved(index: number) {
    app.setView({ savedFilters: app.view.savedFilters.filter((_, i) => i !== index) });
  }

  function windowPointer(event: PointerEvent) {
    if (savedOpen && savedRoot && !savedRoot.contains(event.target as Node)) {
      savedOpen = false;
    }
  }
</script>

<svelte:window onpointerdown={windowPointer} />

<div class="filters" role="search" aria-label="Filters" data-testid="filters-bar">
  <label class="text">
    <Icon name="search" size={12} />
    <input
      type="text"
      placeholder="Filter by key or summary"
      aria-label="Filter by key or summary"
      data-testid="filter-text"
      value={filters.text ?? ''}
      oninput={(event) => update('text', event.currentTarget.value, true)}
    />
  </label>

  <MultiSelect
    label="Personal"
    testId="personal"
    options={personalOptions}
    labels={{ none: 'No personal priority' }}
    selected={filters.personalPriorities ?? []}
    onchange={(values) => updateList('personalPriorities', values)}
  />
  <MultiSelect
    label="Project"
    testId="project"
    options={options.projects}
    selected={filters.projects ?? []}
    onchange={(values) => updateList('projects', values)}
  />
  <MultiSelect
    label="Type"
    testId="type"
    options={options.types}
    selected={filters.types ?? []}
    onchange={(values) => updateList('types', values)}
  />
  <MultiSelect
    label="Jira priority"
    testId="jira-priority"
    options={options.jiraPriorities}
    selected={filters.jiraPriorities ?? []}
    onchange={(values) => updateList('jiraPriorities', values)}
  />
  <MultiSelect
    label="Status"
    testId="status"
    options={options.statuses}
    selected={filters.statuses ?? []}
    onchange={(values) => updateList('statuses', values)}
  />
  <MultiSelect
    label="Assignee"
    testId="assignee"
    options={options.assignees}
    selected={filters.assignees ?? []}
    onchange={(values) => updateList('assignees', values)}
  />
  <MultiSelect
    label="Reporter"
    testId="reporter"
    options={options.reporters}
    selected={filters.reporters ?? []}
    onchange={(values) => updateList('reporters', values)}
  />
  {#if options.sprints.length}
    <MultiSelect
      label="Sprint"
      testId="sprint"
      options={options.sprints}
      selected={filters.sprints ?? []}
      onchange={(values) => updateList('sprints', values)}
    />
  {/if}
  {#if listOptions.length}
    <MultiSelect
      label="Lists"
      testId="lists"
      options={listIds}
      labels={listLabels}
      selected={selectedLists}
      onchange={(values) => update('lists', values)}
    />
  {/if}

  <select
    aria-label="Updated within"
    data-testid="filter-updated"
    value={String(filters.updatedWithinDays ?? '')}
    onchange={(event) =>
      update(
        'updatedWithinDays',
        event.currentTarget.value
          ? (Number(event.currentTarget.value) as UpdatedFilter)
          : undefined
      )}
  >
    <option value="">Updated: any time</option>
    <option value="1">Updated: 1 day</option>
    <option value="7">Updated: 7 days</option>
    <option value="30">Updated: 30 days</option>
    <option value="90">Updated: 90 days</option>
  </select>

  <select
    aria-label="Placement"
    data-testid="filter-placement"
    value={filters.placement ?? ''}
    onchange={(event) =>
      update('placement', (event.currentTarget.value || undefined) as PlacementFilter | undefined)}
  >
    <option value="">Lists: any</option>
    <option value="placed">In a list</option>
    <option value="unplaced">Not in a list</option>
  </select>

  <select
    aria-label="Personal due"
    data-testid="filter-due"
    value={filters.personalDue ?? ''}
    onchange={(event) =>
      update('personalDue', (event.currentTarget.value || undefined) as DueFilter | undefined)}
  >
    <option value="">Personal due: any</option>
    <option value="overdue">Overdue</option>
    <option value="today">Due today</option>
    <option value="week">Due within 7 days</option>
    <option value="set">Has due date</option>
    <option value="none">No due date</option>
  </select>

  <label class="check">
    <input
      type="checkbox"
      data-testid="filter-hide-done"
      checked={filters.hideDone ?? false}
      onchange={(event) => update('hideDone', event.currentTarget.checked)}
    />
    <span>Hide done</span>
  </label>

  <button
    type="button"
    class="link"
    data-testid="filter-reset"
    disabled={empty}
    onclick={() => app.setFilters({})}
  >
    Reset filters
  </button>

  {#if saving}
    <span class="save">
      <input
        type="text"
        placeholder="Filter name"
        aria-label="Name of the saved filters"
        data-testid="save-filter-name"
        bind:value={saveName}
        bind:this={saveInput}
        onkeydown={saveKeydown}
      />
      <button type="button" class="link" data-testid="save-filter-confirm" onclick={confirmSave}>
        Save
      </button>
      <button type="button" class="link" onclick={() => (saving = false)}>Cancel</button>
    </span>
  {:else}
    <button type="button" class="link" data-testid="save-filter" onclick={startSave}>
      Save filters…
    </button>
  {/if}

  {#if app.view.savedFilters.length}
    <div class="saved" bind:this={savedRoot}>
      <button
        type="button"
        class="link"
        aria-haspopup="true"
        aria-expanded={savedOpen}
        data-testid="saved-filters"
        onclick={() => (savedOpen = !savedOpen)}
      >
        Saved ({app.view.savedFilters.length})
        <Icon name="chevron-down" size={12} />
      </button>
      {#if savedOpen}
        <ul class="saved-list" data-testid="saved-filters-list">
          {#each app.view.savedFilters as saved, index (saved.name)}
            <li>
              <button type="button" class="apply" onclick={() => applySaved(index)}>
                {saved.name}
              </button>
              <button
                type="button"
                class="delete"
                aria-label="Delete saved filters {saved.name}"
                title="Delete"
                onclick={() => deleteSaved(index)}
              >
                <Icon name="x" size={12} />
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}

  <span class="count" data-testid="filter-count">
    {#if !empty}
      Showing {app.visibleIds.length} of {new Set(app.rows.map((row) => row.issue.id)).size}
    {/if}
  </span>
</div>

<style>
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    padding: 4px 12px;
    border-bottom: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
  }

  .text {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 4px;
    height: 22px;
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent));
    border-radius: 2px;
  }

  .text:focus-within {
    border-color: var(--vscode-focusBorder);
  }

  .text input {
    width: 180px;
    background: transparent;
    border: 0;
    outline: none;
    color: var(--vscode-input-foreground);
  }

  select {
    height: 22px;
    background: var(--vscode-dropdown-background);
    color: var(--vscode-dropdown-foreground);
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border, transparent));
    border-radius: 2px;
  }

  .check {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
  }

  .link {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0 4px;
    height: 22px;
    background: transparent;
    border: 0;
    color: var(--vscode-textLink-foreground);
    cursor: pointer;
  }

  .link:disabled {
    color: var(--vscode-disabledForeground, var(--vscode-descriptionForeground));
    cursor: default;
  }

  .save {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .save input {
    height: 20px;
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, var(--vscode-focusBorder));
  }

  .saved {
    position: relative;
  }

  .saved-list {
    position: absolute;
    z-index: 30;
    top: 100%;
    left: 0;
    min-width: 180px;
    margin: 2px 0 0;
    padding: 4px 0;
    list-style: none;
    background: var(--vscode-dropdown-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border, transparent));
    box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
  }

  .saved-list li {
    display: flex;
    align-items: center;
  }

  .saved-list li:hover {
    background: var(--vscode-list-hoverBackground);
  }

  .apply {
    flex: 1;
    padding: 2px 8px;
    text-align: left;
    background: transparent;
    border: 0;
    cursor: pointer;
  }

  .delete {
    padding: 2px 6px;
    background: transparent;
    border: 0;
    color: var(--vscode-descriptionForeground);
    cursor: pointer;
  }

  .count {
    margin-left: auto;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
  }
</style>
