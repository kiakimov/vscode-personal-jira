<!--
  Dropdown with two checkboxes per value: "Show" keeps only issues with one of
  the shown values, "Hide" removes issues with any hidden value. A value is
  either shown or hidden. Values of one field combine with OR.
-->
<script lang="ts">
  import Icon from './Icon.svelte';

  let {
    label,
    options,
    selected,
    excluded = [],
    testId,
    labels = {},
    extra,
    onchange,
  }: {
    label: string;
    options: string[];
    selected: string[];
    excluded?: string[];
    testId: string;
    labels?: Record<string, string>;
    /** One extra checkbox above the values, such as "Hide all done statuses". */
    extra?: { label: string; checked: boolean; testId: string; marker: string };
    /** The third value is the new state of the extra checkbox, when there is one. */
    onchange: (values: string[], excluded: string[], toggled?: boolean) => void;
  } = $props();

  /** Values in the trigger: shown ones, hidden ones with a minus sign, then the extra checkbox. */
  const counts = $derived(
    [
      selected.length ? String(selected.length) : '',
      excluded.length ? `−${excluded.length}` : '',
      extra?.checked ? extra.marker : '',
    ]
      .filter(Boolean)
      .join(', ')
  );
  const active = $derived(selected.length > 0 || excluded.length > 0 || Boolean(extra?.checked));

  /** Unique prefix of the checkbox IDs of this menu. */
  const uid = $props.id();
  let open = $state(false);
  let root = $state<HTMLDivElement>();
  let button = $state<HTMLButtonElement>();

  function toggle(value: string) {
    onchange(
      selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value],
      excluded.filter((item) => item !== value),
      extra?.checked
    );
  }

  function toggleExcluded(value: string) {
    onchange(
      selected.filter((item) => item !== value),
      excluded.includes(value) ? excluded.filter((item) => item !== value) : [...excluded, value],
      extra?.checked
    );
  }

  function close(focusButton: boolean) {
    open = false;
    if (focusButton) {
      button?.focus();
    }
  }

  function windowPointer(event: PointerEvent) {
    if (open && root && !root.contains(event.target as Node)) {
      close(false);
    }
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      close(true);
    }
  }
</script>

<svelte:window onpointerdown={windowPointer} onkeydown={keydown} />

<div class="multi" bind:this={root} role="presentation">
  <button
    type="button"
    class="trigger"
    class:active
    aria-haspopup="true"
    aria-expanded={open}
    data-testid="filter-{testId}"
    bind:this={button}
    onclick={() => (open = !open)}
  >
    <span>{label}{counts ? ` (${counts})` : ''}</span>
    <Icon name="chevron-down" size={12} />
  </button>
  {#if open}
    <div class="popup" role="group" aria-label={label} data-testid="filter-{testId}-options">
      {#if extra}
        <label class="option extra">
          <input
            type="checkbox"
            data-testid={extra.testId}
            checked={extra.checked}
            onchange={(event) => onchange(selected, excluded, event.currentTarget.checked)}
          />
          <span>{extra.label}</span>
        </label>
      {/if}
      {#if options.length}
        <div
          class="head"
          aria-hidden="true"
          title="First box: show only issues with these values. Second box: hide issues with them."
        >
          Show / Hide
        </div>
      {/if}
      {#each options as option, index (option)}
        {@const text = labels[option] ?? option}
        {@const showId = `${uid}-${index}`}
        <div class="option" class:hidden-value={excluded.includes(option)}>
          <input
            id={showId}
            type="checkbox"
            title="Show only issues with {text}"
            checked={selected.includes(option)}
            onchange={() => toggle(option)}
          />
          <input
            type="checkbox"
            aria-label="Hide {text}"
            title="Hide issues with {text}"
            data-testid="filter-{testId}-hide-{option}"
            checked={excluded.includes(option)}
            onchange={() => toggleExcluded(option)}
          />
          <label for={showId}>{text}</label>
        </div>
      {:else}
        <span class="muted">No values</span>
      {/each}
      {#if active}
        <button
          type="button"
          class="clear"
          onclick={() => onchange([], [], extra ? false : undefined)}>Clear</button
        >
      {/if}
    </div>
  {/if}
</div>

<style>
  .multi {
    position: relative;
    display: inline-block;
  }

  .trigger {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 6px;
    /* No frame: an active filter stands out by bold text and its count. */
    background: transparent;
    color: var(--vscode-foreground);
    border: 1px solid transparent;
    border-radius: 2px;
    cursor: pointer;
    white-space: nowrap;
  }

  .trigger:hover {
    background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground));
  }

  .trigger.active {
    font-weight: 600;
  }

  .popup {
    position: absolute;
    z-index: 30;
    top: 100%;
    left: 0;
    min-width: 180px;
    max-height: 300px;
    overflow: auto;
    margin-top: 2px;
    padding: 4px 0;
    background: var(--vscode-dropdown-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border, transparent));
    box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
  }

  .head {
    padding: 0 8px 2px;
    font-size: 11px;
    color: var(--vscode-descriptionForeground);
  }

  .option {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 1px 8px;
    line-height: 20px;
    white-space: nowrap;
  }

  /* The extra checkbox is set apart from the values; after .option, so its padding wins. */
  .extra {
    margin-bottom: 4px;
    padding-bottom: 4px;
    border-bottom: 1px solid var(--vscode-menu-separatorBackground, var(--vscode-widget-border));
  }

  .option label {
    flex: 1;
    cursor: pointer;
  }

  .option:hover {
    background: var(--vscode-list-hoverBackground);
  }

  .hidden-value label {
    text-decoration: line-through;
    color: var(--vscode-descriptionForeground);
  }

  .muted {
    display: block;
    padding: 2px 8px;
    color: var(--vscode-descriptionForeground);
  }

  .clear {
    margin: 4px 8px 0;
    padding: 0 6px;
    background: transparent;
    border: 1px solid var(--vscode-widget-border, transparent);
    border-radius: 2px;
    cursor: pointer;
    color: var(--vscode-textLink-foreground);
  }
</style>
