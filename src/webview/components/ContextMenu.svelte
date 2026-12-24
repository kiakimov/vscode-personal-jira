<!--
  Issue context menu. Opens on right click, Shift+F10 or the card "…" button.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { app } from '../lib/app.svelte';
  import { issueActions } from '../lib/actions';

  let menuEl = $state<HTMLDivElement>();

  const menu = $derived(app.menu);
  const actions = $derived(menu ? issueActions(menu.issueIds, menu.fromContainerId) : []);

  /** Keeps the menu inside the viewport. */
  const position = $derived.by(() => {
    if (!menu) {
      return { left: 0, top: 0 };
    }
    const width = 220;
    // Items are 24 px, separators 9 px; a taller menu scrolls (see max-height).
    const separators = actions.filter((action, index) => index > 0 && action.separator).length;
    const height = Math.min(window.innerHeight, actions.length * 24 + separators * 9 + 16);
    return {
      left: Math.max(0, Math.min(menu.x, window.innerWidth - width)),
      top: Math.max(0, Math.min(menu.y, window.innerHeight - height)),
    };
  });

  $effect(() => {
    if (menu && menuEl) {
      const el = menuEl;
      tick().then(() => el.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus());
    }
  });

  function close() {
    const target = app.menu?.returnFocus;
    app.menu = null;
    target?.focus();
  }

  function run(action: () => void) {
    close();
    action();
  }

  function keydown(event: KeyboardEvent) {
    const items = [...(menuEl?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(index + 1) % items.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
    event.stopPropagation();
  }
</script>

{#if menu}
  <div class="backdrop" role="presentation" onpointerdown={close}></div>
  <div
    class="menu"
    role="menu"
    tabindex="-1"
    aria-label="Issue actions"
    data-testid="context-menu"
    bind:this={menuEl}
    style:left="{position.left}px"
    style:top="{position.top}px"
    onkeydown={keydown}
  >
    {#each actions as action, index (action.id)}
      {#if action.separator && index > 0}
        <div class="separator" role="separator"></div>
      {/if}
      <button
        type="button"
        role="menuitem"
        tabindex="-1"
        data-testid="menu-{action.id}"
        onclick={() => run(action.run)}
      >
        {action.label}
      </button>
    {/each}
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }

  .menu {
    position: fixed;
    z-index: 41;
    min-width: 200px;
    max-height: 100vh;
    overflow-y: auto;
    padding: 4px 0;
    background: var(--vscode-menu-background, var(--vscode-editorWidget-background));
    color: var(--vscode-menu-foreground, var(--vscode-foreground));
    border: 1px solid var(--vscode-menu-border, var(--vscode-widget-border, transparent));
    border-radius: 4px;
    box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
  }

  button {
    display: block;
    width: 100%;
    padding: 2px 16px;
    line-height: 20px;
    text-align: left;
    background: transparent;
    border: 0;
    cursor: pointer;
  }

  button:hover,
  button:focus {
    background: var(--vscode-menu-selectionBackground, var(--vscode-list-activeSelectionBackground));
    color: var(--vscode-menu-selectionForeground, var(--vscode-list-activeSelectionForeground));
    outline: none;
  }

  .separator {
    height: 1px;
    margin: 4px 0;
    background: var(--vscode-menu-separatorBackground, var(--vscode-widget-border));
  }
</style>
