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
    type ValueFilterKey,
  } from '../../shared/types';
  import { filterOptions, isEmptyFilter, withValues } from '../../shared/filters';
  import { tick } from 'svelte';
  import { app } from '../lib/app.svelte';
  import { COLUMN_LABELS, RESET_FILTERS_HINT } from '../lib/format';
  import Icon from './Icon.svelte';
  import MultiSelect from './MultiSelect.svelte';

  /** Personal priority values in level order. */
  const PERSONAL_OPTIONS = [...PERSONAL_PRIORITIES, 'none'];

  const filters = $derived(app.view.filters);
  /** The board also shows cards of other lists, so their values are offered too. */
  const optionRows = $derived(
    app.view.mode === 'board' ? [...app.rows, ...(app.payload?.boardRows ?? [])] : app.rows
  );
  const options = $derived(filterOptions(optionRows));
  /** Lists shown or hidden in the filter that still exist. Deleted lists are ignored. */
  const selectedLists = $derived(app.activeFilters.lists ?? []);
  const hiddenLists = $derived(app.activeFilters.exclude?.lists ?? []);
  /**
   * Lists of the rows plus the shown or hidden lists that hold none of them, so
   * an active list filter can always be seen and cleared.
   */
  const listOptions = $derived.by(() => {
    const result = options.lists.map((list) => ({ id: list.containerId, path: list.path }));
    for (const id of [...selectedLists, ...hiddenLists]) {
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
  const hasDone = $derived(optionRows.some((row) => row.issue.statusCategory === 'done'));
  /** Column sort of the table and the compact list, such as "Jira priority (asc)". */
  const sortText = $derived.by(() => {
    const sort = app.view.sort;
    const listMode = app.view.mode === 'table' || app.view.mode === 'compact';
    return sort && listMode
      ? `${COLUMN_LABELS[sort.column]} (${sort.direction})`
      : '';
  });
  /**
   * Shown and total issues. The board counts the cards of its columns, which
   * can include issues of other lists; other views count the collection.
   */
  const countText = $derived.by(() => {
    if (empty) {
      return '';
    }
    if (app.view.mode === 'board') {
      const all = new Set(
        (app.payload?.board ?? [])
          .flatMap((column) => column.issueIds)
          .filter((id) => app.rowById.has(id))
      );
      return `${app.displayedIds.length} of ${all.size}`;
    }
    return `${app.visibleIds.length} of ${new Set(app.rows.map((row) => row.issue.id)).size}`;
  });

  let saving = $state(false);
  let saveName = $state('');
  let savedOpen = $state(false);
  let savedRoot = $state<HTMLDivElement>();
  let saveInput = $state<HTMLInputElement>();
  let bar = $state<HTMLDivElement>();
  let textInput = $state<HTMLInputElement>();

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

  /**
   * Sets the shown and hidden values of one field. Clearing the last value of
   * a filter without a choice hides its button; the focus then moves to the
   * text filter, so keyboard users keep their place.
   */
  async function updateList(
    key: ValueFilterKey,
    values: string[],
    hidden: string[],
    hideDone?: boolean
  ) {
    const focused = document.activeElement;
    const focusedHere = bar?.contains(focused) ?? false;
    // The filter button of the menu that has the focus, to return to after "Clear".
    const trigger = (focused as HTMLElement | null)
      ?.closest('.multi')
      ?.querySelector<HTMLElement>('[data-testid^="filter-"]')?.dataset.testid;
    const next = withValues(filters, key, values, hidden);
    if (hideDone !== undefined) {
      if (hideDone) {
        next.hideDone = true;
      } else {
        delete next.hideDone;
      }
    }
    app.setFilters(next);
    await tick();
    if (focusedHere && !bar?.contains(document.activeElement)) {
      const button = trigger
        ? bar?.querySelector<HTMLElement>(`[data-testid="${trigger}"]`)
        : undefined;
      (button ?? textInput)?.focus();
    }
  }

  /**
   * Menu values: those of the rows plus active shown or hidden values that no
   * row has now, so every active condition can be seen and cleared.
   */
  function withActive(values: string[], key: ValueFilterKey): string[] {
    const active = [...(filters[key] ?? []), ...(filters.exclude?.[key] ?? [])];
    return [...values, ...active.filter((value) => !values.includes(value))];
  }

  /**
   * True when a value filter is worth a button: it has an active value, or the
   * rows have at least two values to choose from.
   */
  function offered(values: string[], key: ValueFilterKey): boolean {
    return values.length > 1 || Boolean(filters[key]?.length || filters.exclude?.[key]?.length);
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

<div class="filters" role="search" aria-label="Filters" data-testid="filters-bar" bind:this={bar}>
  <label class="text">
    <Icon name="search" size={12} />
    <input
      type="text"
      placeholder="Filter by key or summary"
      aria-label="Filter by key or summary"
      data-testid="filter-text"
      bind:this={textInput}
      value={filters.text ?? ''}
      oninput={(event) => update('text', event.currentTarget.value, true)}
    />
  </label>

  <!-- Value filters without a choice (no active value, fewer than two values) are hidden. -->
  {#if offered(options.personalPriorities, 'personalPriorities')}
    <MultiSelect
      label="Personal"
      testId="personal"
      options={PERSONAL_OPTIONS}
      labels={{ none: 'No personal priority' }}
      selected={filters.personalPriorities ?? []}
      excluded={filters.exclude?.personalPriorities ?? []}
      onchange={(values, hidden) => updateList('personalPriorities', values, hidden)}
    />
  {/if}
  {#if offered(options.projects, 'projects')}
    <MultiSelect
      label="Project"
      testId="project"
      options={withActive(options.projects, 'projects')}
      selected={filters.projects ?? []}
      excluded={filters.exclude?.projects ?? []}
      onchange={(values, hidden) => updateList('projects', values, hidden)}
    />
  {/if}
  {#if offered(options.types, 'types')}
    <MultiSelect
      label="Type"
      testId="type"
      options={withActive(options.types, 'types')}
      selected={filters.types ?? []}
      excluded={filters.exclude?.types ?? []}
      onchange={(values, hidden) => updateList('types', values, hidden)}
    />
  {/if}
  {#if offered(options.jiraPriorities, 'jiraPriorities')}
    <MultiSelect
      label="Jira priority"
      testId="jira-priority"
      options={withActive(options.jiraPriorities, 'jiraPriorities')}
      selected={filters.jiraPriorities ?? []}
      excluded={filters.exclude?.jiraPriorities ?? []}
      onchange={(values, hidden) => updateList('jiraPriorities', values, hidden)}
    />
  {/if}
  <!-- Hiding done statuses is a choice of its own while some issue is done. -->
  {#if offered(options.statuses, 'statuses') || filters.hideDone || hasDone}
    <MultiSelect
      label="Status"
      testId="status"
      options={withActive(options.statuses, 'statuses')}
      selected={filters.statuses ?? []}
      excluded={filters.exclude?.statuses ?? []}
      extra={{
        label: 'Hide all done statuses',
        checked: filters.hideDone ?? false,
        testId: 'filter-hide-done',
        marker: '−done',
      }}
      onchange={(values, hidden, hideDone) => updateList('statuses', values, hidden, hideDone)}
    />
  {/if}
  {#if offered(options.assignees, 'assignees')}
    <MultiSelect
      label="Assignee"
      testId="assignee"
      options={withActive(options.assignees, 'assignees')}
      selected={filters.assignees ?? []}
      excluded={filters.exclude?.assignees ?? []}
      onchange={(values, hidden) => updateList('assignees', values, hidden)}
    />
  {/if}
  {#if offered(options.reporters, 'reporters')}
    <MultiSelect
      label="Reporter"
      testId="reporter"
      options={withActive(options.reporters, 'reporters')}
      selected={filters.reporters ?? []}
      excluded={filters.exclude?.reporters ?? []}
      onchange={(values, hidden) => updateList('reporters', values, hidden)}
    />
  {/if}
  {#if offered(options.sprints, 'sprints')}
    <MultiSelect
      label="Sprint"
      testId="sprint"
      options={withActive(options.sprints, 'sprints')}
      selected={filters.sprints ?? []}
      excluded={filters.exclude?.sprints ?? []}
      onchange={(values, hidden) => updateList('sprints', values, hidden)}
    />
  {/if}
  {#if offered(listIds, 'lists')}
    <MultiSelect
      label="Lists"
      testId="lists"
      options={listIds}
      labels={listLabels}
      selected={selectedLists}
      excluded={hiddenLists}
      onchange={(values, hidden) => updateList('lists', values, hidden)}
    />
  {/if}

  <span class="pick">
    <select
      aria-label="Updated within"
      data-testid="filter-updated"
      class:active={filters.updatedWithinDays !== undefined}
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
    <Icon name="chevron-down" size={12} />
  </span>

  <span class="pick">
    <select
      aria-label="Placement"
      data-testid="filter-placement"
      class:active={Boolean(filters.placement)}
      value={filters.placement ?? ''}
      onchange={(event) =>
        update('placement', (event.currentTarget.value || undefined) as PlacementFilter | undefined)}
    >
      <option value="">Lists: any</option>
      <option value="placed">In a list</option>
      <option value="unplaced">Not in a list</option>
    </select>
    <Icon name="chevron-down" size={12} />
  </span>

  <span class="pick">
    <select
      aria-label="Personal due"
      data-testid="filter-due"
      class:active={Boolean(filters.personalDue)}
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
    <Icon name="chevron-down" size={12} />
  </span>

  <button
    type="button"
    class="link"
    data-testid="filter-reset"
    title={RESET_FILTERS_HINT}
    disabled={empty}
    onclick={() => app.setFilters({})}
  >
    Reset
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
    <button
      type="button"
      class="link"
      data-testid="save-filter"
      title="Save the current filters under a name to apply them later."
      onclick={startSave}
    >
      Save…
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
    {[sortText, countText].filter(Boolean).join(', ')}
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

  /*
   * Text fields keep the frame of a VS Code input, so they read as places to
   * type. Filter buttons and selects have no frame (see select below).
   */
  .text {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 4px;
    height: 22px;
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent));
    border-radius: 2px;
    /* The search icon and the typed text both need the input color on the input background. */
    color: var(--vscode-input-foreground);
  }

  .text:focus-within {
    border-color: var(--vscode-focusBorder);
  }

  .text input {
    width: 180px;
    background: transparent;
    border: 0;
    outline: none;
  }

  /* The hint uses the placeholder color of the theme, like VS Code inputs. */
  .text input::placeholder,
  .save input::placeholder {
    color: var(--vscode-input-placeholderForeground, var(--vscode-descriptionForeground));
    opacity: 1;
  }

  /* A native select that looks like the filter buttons: as wide as its value, with a chevron. */
  .pick {
    position: relative;
    display: inline-flex;
    align-items: center;
    color: var(--vscode-foreground);
  }

  .pick :global(svg) {
    position: absolute;
    right: 6px;
    pointer-events: none;
  }

  /*
   * No frame, like the filter buttons: an active filter stands out by bold
   * text. Only the focused select shows the focus border.
   */
  select {
    appearance: none;
    field-sizing: content;
    height: 22px;
    padding: 0 22px 0 6px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 2px;
    cursor: pointer;
  }

  select:hover {
    background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground));
  }

  select:focus-visible {
    border-color: var(--vscode-focusBorder);
    outline: none;
  }

  select.active {
    font-weight: 600;
  }

  /* The open list uses the dropdown colors of the theme. */
  option {
    background: var(--vscode-dropdown-background);
    color: var(--vscode-dropdown-foreground);
    font-weight: normal;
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
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent));
    outline: none;
  }

  .save input:focus {
    border-color: var(--vscode-focusBorder);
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
