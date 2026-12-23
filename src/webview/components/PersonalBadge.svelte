<!--
  Personal priority badge ("P0".."P3" or "—"). When editable, a native select
  lies over the badge so mouse and keyboard users can change the value.
-->
<script lang="ts">
  import { PERSONAL_PRIORITIES, type PersonalPriority } from '../../shared/types';
  import { PERSONAL_PRIORITY_HINT } from '../lib/format';
  import { personalPriorityTone, toneClass } from '../lib/tones';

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

  const tone = $derived(personalPriorityTone(priority));

  function change(event: Event) {
    const value = (event.currentTarget as HTMLSelectElement).value;
    onchange?.(value ? (value as PersonalPriority) : null);
  }
</script>

<span class="badge-wrap" class:editable title={PERSONAL_PRIORITY_HINT}>
  <span
    class="badge {toneClass(tone)}"
    class:empty={!priority}
    class:toned={Boolean(tone)}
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

  .badge {
    display: inline-block;
    min-width: 2.2em;
    padding: 0 4px;
    border: 1px solid var(--vscode-badge-background, var(--vscode-contrastBorder, currentColor));
    border-radius: 3px;
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
    font-size: 11px;
    font-weight: 600;
    line-height: 16px;
    text-align: center;
  }

  /* P0–P2: a frame in the tone; fill and text keep the theme badge colors. */
  .badge.toned {
    border-color: var(--tone);
    box-shadow: inset 0 0 0 1px var(--tone);
  }

  .badge.empty {
    background: transparent;
    color: var(--vscode-descriptionForeground);
    border-color: var(--vscode-widget-border, var(--vscode-descriptionForeground));
    font-weight: normal;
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
