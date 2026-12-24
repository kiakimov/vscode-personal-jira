<!--
  Drop-down of a header button, such as Columns. Owns the button, the popup
  placement inside the window and closing: outside click, or Escape with the
  focus back on the button. The caller provides the content.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { popupPlacement, type PopupPlacement } from '../lib/popup';
  import Icon, { type IconName } from './Icon.svelte';

  let {
    open = $bindable(false),
    label,
    groupLabel = label,
    icon,
    width,
    testId,
    children,
  }: {
    /** Whether the popup is open. */
    open?: boolean;
    /** Text of the button. */
    label: string;
    /** Accessible name of the popup; the button text by default. */
    groupLabel?: string;
    icon: IconName;
    /** Width of the popup in pixels when the window is wide enough. */
    width: number;
    /** Test ID of the button; the popup gets "<testId>-popup". */
    testId: string;
    children: Snippet;
  } = $props();

  let root = $state<HTMLDivElement>();
  let button = $state<HTMLButtonElement>();
  let placement = $state<PopupPlacement | null>(null);

  // Also places a popup that is open after a reload.
  $effect(() => {
    if (open && button) {
      placement = popupPlacement(button, width);
    }
  });

  function windowPointer(event: PointerEvent) {
    if (open && root && !root.contains(event.target as Node)) {
      open = false;
    }
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      open = false;
      button?.focus();
    }
  }
</script>

<svelte:window onpointerdown={windowPointer} onkeydown={keydown} />

<div class="menu" bind:this={root} role="presentation">
  <button
    type="button"
    class="tool"
    aria-expanded={open}
    data-testid={testId}
    bind:this={button}
    onclick={() => (open = !open)}
  >
    <Icon name={icon} size={12} />
    {label}
  </button>
  {#if open}
    <div
      class="popup"
      style:left={placement ? `${placement.left}px` : undefined}
      style:top={placement ? `${placement.top}px` : undefined}
      style:width={placement ? `${placement.width}px` : undefined}
      style:max-height={placement ? `${placement.maxHeight}px` : undefined}
      role="group"
      aria-label={groupLabel}
      data-testid="{testId}-popup"
    >
      {@render children()}
    </div>
  {/if}
</div>

<style>
  .menu {
    position: relative;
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

  .popup {
    position: fixed;
    z-index: 30;
    overflow-y: auto;
    padding: 4px 0;
    background: var(--vscode-dropdown-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border, transparent));
    box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
    overflow-wrap: anywhere;
  }
</style>
