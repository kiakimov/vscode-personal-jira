<!--
  Personal priority badge ("P0".."P3" or "—"). When editable, a native select
  lies over the badge so mouse and keyboard users can change the value.
-->
<script lang="ts">
  import { PERSONAL_PRIORITIES, type PersonalPriority } from '../../shared/types';
  import { PERSONAL_PRIORITY_HINT } from '../lib/format';

  let {
    priority,
    editable = false,
    testId,
    onchange,
  }: {
    priority: PersonalPriority | undefined;
    editable?: boolean;
    testId?: string;
    onchange?: (priority: PersonalPriority | null) => void;
  } = $props();

  function change(event: Event) {
    const value = (event.currentTarget as HTMLSelectElement).value;
    onchange?.(value ? (value as PersonalPriority) : null);
  }
</script>

<span class="badge-wrap" class:editable title={PERSONAL_PRIORITY_HINT}>
  <span
    class="badge {priority ? `level-${priority.toLowerCase()}` : 'empty'}"
    data-testid={testId}>{priority ?? '—'}</span
  >
  {#if editable}
    <select
      class="overlay"
      aria-label={PERSONAL_PRIORITY_HINT}
      value={priority ?? ''}
      onchange={change}
      onclick={(event) => event.stopPropagation()}
      ondblclick={(event) => event.stopPropagation()}
      onkeydown={(event) => event.stopPropagation()}
    >
      <option value="">— (none)</option>
      {#each PERSONAL_PRIORITIES as level (level)}
        <option value={level}>{level}</option>
      {/each}
    </select>
  {/if}
</span>

<style>
  .badge-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  /*
   * An outline badge: the frame and the text have the color of the level. Sizes
   * follow --list-font of the table and compact list; the 13px fallback keeps the
   * board and calendar unchanged.
   */
  .badge {
    --level-color: var(--vscode-descriptionForeground);
    display: inline-block;
    min-width: 2.2em;
    padding: 0 4px;
    border: 1px solid var(--level-color);
    border-radius: 3px;
    background: transparent;
    color: var(--level-color);
    font-size: calc(var(--list-font, 13px) - 2px);
    font-weight: normal;
    line-height: calc(var(--list-font, 13px) + 3px);
    text-align: center;
  }

  /*
   * Different hues, so the levels are easy to tell apart in all themes. P0 and P1
   * use the colors of .tone-critical and .tone-medium in styles.css. Blue is mixed
   * with the text color, so the small text stays readable on light backgrounds.
   */
  .badge.level-p0 {
    --level-color: var(--vscode-errorForeground);
    font-weight: 600;
  }

  .badge.level-p1 {
    --level-color: color-mix(
      in srgb,
      var(--vscode-editorWarning-foreground, var(--vscode-errorForeground)) 65%,
      var(--vscode-editor-foreground)
    );
  }

  .badge.level-p2 {
    --level-color: color-mix(
      in srgb,
      var(--vscode-charts-blue, var(--vscode-textLink-foreground)) 65%,
      var(--vscode-editor-foreground)
    );
  }

  /* Level colors can be unreadable on the selection background. */
  :global(.selected) .badge:not(.empty) {
    --level-color: currentColor;
  }

  .badge.empty {
    color: var(--vscode-descriptionForeground);
    border-color: var(--vscode-widget-border, var(--vscode-descriptionForeground));
  }

  .editable .badge {
    cursor: pointer;
  }

  .editable:hover .badge {
    border-color: var(--vscode-focusBorder);
  }

  .editable:focus-within .badge {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: 1px;
  }

  .overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    opacity: 0;
    cursor: pointer;
    background: var(--vscode-dropdown-background);
    color: var(--vscode-dropdown-foreground);
  }
</style>
