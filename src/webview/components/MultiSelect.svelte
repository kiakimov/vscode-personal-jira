<!--
  Dropdown with a checkbox list. Values of one field combine with OR.
-->
<script lang="ts">
  import Icon from './Icon.svelte';

  let {
    label,
    options,
    selected,
    testId,
    labels = {},
    onchange,
  }: {
    label: string;
    options: string[];
    selected: string[];
    testId: string;
    labels?: Record<string, string>;
    onchange: (values: string[]) => void;
  } = $props();

  let open = $state(false);
  let root = $state<HTMLDivElement>();
  let button = $state<HTMLButtonElement>();

  function toggle(value: string) {
    onchange(
      selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]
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
    class:active={selected.length > 0}
    aria-haspopup="true"
    aria-expanded={open}
    data-testid="filter-{testId}"
    bind:this={button}
    onclick={() => (open = !open)}
  >
    <span>{label}{selected.length ? ` (${selected.length})` : ''}</span>
    <Icon name="chevron-down" size={12} />
  </button>
  {#if open}
    <div class="popup" role="group" aria-label={label} data-testid="filter-{testId}-options">
      {#each options as option (option)}
        <label class="option">
          <input
            type="checkbox"
            checked={selected.includes(option)}
            onchange={() => toggle(option)}
          />
          <span>{labels[option] ?? option}</span>
        </label>
      {:else}
        <span class="muted">No values</span>
      {/each}
      {#if selected.length}
        <button type="button" class="clear" onclick={() => onchange([])}>Clear</button>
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
    background: var(--vscode-dropdown-background);
    color: var(--vscode-dropdown-foreground);
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border, transparent));
    border-radius: 2px;
    cursor: pointer;
    white-space: nowrap;
  }

  .trigger.active {
    border-color: var(--vscode-focusBorder);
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

  .option {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 1px 8px;
    line-height: 20px;
    white-space: nowrap;
    cursor: pointer;
  }

  .option:hover {
    background: var(--vscode-list-hoverBackground);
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
