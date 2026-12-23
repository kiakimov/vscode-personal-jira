<!--
  Issue detail side pane: read-only Jira fields and content, and the
  "Only for me" section with personal data.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { PERSONAL_PRIORITIES, type PersonalPriority } from '../../shared/types';
  import { app } from '../lib/app.svelte';
  import { issueTypeTone, jiraPriorityTone, toneClass } from '../lib/tones';
  import { describeAuthor, describeChange } from '../../shared/updates';
  import {
    formatChangeTime,
    formatDate,
    isTextTarget,
    JIRA_PRIORITY_HINT,
    PERSONAL_PRIORITY_HINT,
  } from '../lib/format';
  import { send } from '../lib/messages';
  import Icon from './Icon.svelte';
  import RichText from './RichText.svelte';

  const NOTE_IDLE_MS = 600;

  let { width = $bindable(420) }: { width?: number } = $props();

  const id = $derived(app.detailId);
  const row = $derived(id ? app.rowById.get(id) : undefined);
  const details = $derived(id ? app.details[id] : undefined);
  const issue = $derived(row?.issue);
  const meta = $derived(row?.meta ?? {});

  let noteDraft = $state('');
  let noteFor: string | null = null;
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  // True only after the user typed in the note. Without typing, the note is
  // never written, so a change from another window is not overwritten.
  let noteDirty = false;
  let listName = $state('');

  // Load the saved note when another issue opens or the note changes elsewhere.
  $effect(() => {
    const currentId = id;
    const saved = meta.note ?? '';
    untrack(() => {
      if (currentId !== noteFor) {
        flushNote();
        noteFor = currentId;
        noteDraft = saved;
        // A list name typed for one issue must never be added to another.
        listName = '';
      } else if (!noteDirty) {
        noteDraft = saved;
      }
    });
  });

  $effect(() => () => flushNote());

  function flushNote() {
    if (noteTimer) {
      clearTimeout(noteTimer);
      noteTimer = null;
    }
    if (!noteFor || !noteDirty) {
      return;
    }
    noteDirty = false;
    const saved = app.rowById.get(noteFor)?.meta.note ?? '';
    if (noteDraft !== saved) {
      app.setMeta([noteFor], { note: noteDraft === '' ? null : noteDraft });
    }
  }

  function noteInput() {
    noteDirty = true;
    if (noteTimer) {
      clearTimeout(noteTimer);
    }
    noteTimer = setTimeout(flushNote, NOTE_IDLE_MS);
  }

  /** Folders and lists offered as names in the "Add to list" field. */
  const listOptions = $derived(
    (app.payload?.containers ?? []).filter(
      (container) => container.kind === 'folder' || container.kind === 'list'
    )
  );

  function addToList() {
    const name = listName.trim();
    if (!id || !name) {
      return;
    }
    send({ type: 'addToListByName', issueIds: [id], name });
    listName = '';
  }

  function moveSource(): string | undefined {
    if (!row) {
      return undefined;
    }
    if (row.placements.length === 1) {
      return row.placements[0].containerId;
    }
    return row.sourceContainerId;
  }

  function paneKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && !isTextTarget(event.target)) {
      event.preventDefault();
      app.closeDetails();
    }
  }

  function startResize(event: PointerEvent) {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    const startX = event.clientX;
    const startWidth = width;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent) => {
      const max = Math.max(320, window.innerWidth * 0.7);
      width = Math.min(max, Math.max(280, startWidth - (moveEvent.clientX - startX)));
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  }
</script>

{#if id}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <aside
    class="pane"
    aria-label="Issue details"
    data-testid="detail-pane"
    style:width="{width}px"
    onkeydown={paneKeydown}
  >
    <div class="resize" role="presentation" onpointerdown={startResize}></div>
    <div class="pane-head">
      <button
        type="button"
        class="key-link"
        title="Open in Jira"
        data-testid="detail-key"
        onclick={() => send({ type: 'openInJira', issueId: id })}
      >
        {issue?.key ?? id}
      </button>
      <span class="grow"></span>
      <button
        type="button"
        class="tool"
        data-testid="detail-open-jira"
        onclick={() => send({ type: 'openInJira', issueId: id })}
      >
        <Icon name="external" size={12} />
        Open in Jira
      </button>
      <button
        type="button"
        class="icon-button"
        aria-label="Close details"
        title="Close (Escape)"
        data-testid="detail-close"
        onclick={() => app.closeDetails()}
      >
        <Icon name="x" />
      </button>
    </div>

    <div class="pane-body">
      {#if !row || !issue}
        <p class="muted">This issue is not in the current view.</p>
      {:else}
        <h2 class="summary" data-testid="detail-summary">
          {issue.unavailable ? 'Unavailable' : issue.summary}
        </h2>

        {#if !issue.unavailable}
          <dl class="fields" aria-label="Jira fields (read-only)">
            <dt>Status</dt>
            <dd>{issue.status}</dd>
            <dt title={JIRA_PRIORITY_HINT}>Jira priority</dt>
            <dd class={toneClass(jiraPriorityTone(issue.priority))} title={JIRA_PRIORITY_HINT}>
              {issue.priority ?? '—'}
            </dd>
            <dt>Assignee</dt>
            <dd>{issue.assignee?.displayName ?? 'Unassigned'}</dd>
            <dt>Reporter</dt>
            <dd>{issue.reporter?.displayName ?? '—'}</dd>
            <dt>Type</dt>
            <dd class={toneClass(issueTypeTone(issue.issueType))}>{issue.issueType ?? '—'}</dd>
            <dt>Project</dt>
            <dd>{issue.projectName ?? issue.projectKey ?? '—'}</dd>
            <dt>Updated</dt>
            <dd>{formatDate(issue.updated) || '—'}</dd>
            <dt>Jira due</dt>
            <dd>{formatDate(issue.dueDate) || '—'}</dd>
            {#if issue.sprints?.length}
              <dt>Sprint</dt>
              <dd>{issue.sprints.join(', ')}</dd>
            {/if}
          </dl>
        {/if}

        {#if row.update}
          <section class="changes" aria-labelledby="detail-changes" data-testid="detail-changes">
            <div class="changes-head">
              <h3 id="detail-changes">Changes</h3>
              <span class="read-state" data-testid="detail-read-state">
                {row.update.unread ? 'Unread' : 'Read'}
              </span>
              <span class="grow"></span>
              <button
                type="button"
                class="tool"
                title="Mark these changes as {row.update.unread ? 'read' : 'unread'} (Shift+U in the list)"
                data-testid="detail-toggle-read"
                onclick={() => app.markRead([id], Boolean(row.update?.unread))}
              >
                {row.update.unread ? 'Mark as read' : 'Mark as unread'}
              </button>
              <button
                type="button"
                class="tool"
                title="Remove this issue from Notifications. Jira is not changed."
                data-testid="detail-dismiss"
                onclick={() => app.dismissUpdates([id])}
              >
                <Icon name="x" size={12} />
                Dismiss
              </button>
            </div>
            <ol class="change-list">
              {#each [...row.update.changes].reverse() as change (change.id)}
                <li data-testid="detail-change">
                  <span class="change-text">{describeChange(change)}</span>
                  <span class="muted">
                    {[describeAuthor(change), formatChangeTime(change.at)].filter(Boolean).join(' · ')}
                  </span>
                </li>
              {/each}
            </ol>
          </section>
        {/if}

        <section class="personal" aria-labelledby="only-for-me" data-testid="only-for-me">
          <h3 id="only-for-me">Only for me</h3>
          <p class="hint">Stored on this computer. Never sent to Jira.</p>

          <div class="field">
            <label for="detail-priority" title={PERSONAL_PRIORITY_HINT}>Personal priority</label>
            <select
              id="detail-priority"
              data-testid="detail-priority"
              value={meta.personalPriority ?? ''}
              onchange={(event) =>
                app.setPriority(
                  [id],
                  event.currentTarget.value ? (event.currentTarget.value as PersonalPriority) : null
                )}
            >
              <option value="">— (none)</option>
              {#each PERSONAL_PRIORITIES as level (level)}
                <option value={level}>{level}</option>
              {/each}
            </select>
          </div>

          <div class="field">
            <span class="label">Favorite</span>
            <button
              type="button"
              class="tool"
              aria-pressed={Boolean(meta.favorite)}
              data-testid="detail-favorite"
              onclick={() => app.setMeta([id], { favorite: !meta.favorite })}
            >
              <Icon name={meta.favorite ? 'star-filled' : 'star'} size={12} />
              {meta.favorite ? 'Favorite' : 'Add to favorites'}
            </button>
          </div>

          <div class="field">
            <label for="detail-due">Personal due</label>
            <input
              id="detail-due"
              type="date"
              data-testid="detail-due"
              value={meta.personalDue ?? ''}
              onchange={(event) =>
                app.setMeta([id], { personalDue: event.currentTarget.value || null })}
            />
            {#if meta.personalDue}
              <button
                type="button"
                class="mini"
                data-testid="detail-due-clear"
                onclick={() => app.setMeta([id], { personalDue: null })}
              >
                Clear
              </button>
            {/if}
          </div>

          <div class="field column">
            <label for="detail-note">Private note</label>
            <textarea
              id="detail-note"
              rows="4"
              data-testid="detail-note"
              placeholder="Only you can see this note."
              bind:value={noteDraft}
              oninput={noteInput}
              onblur={flushNote}
            ></textarea>
            <span class="hint">Private. This is not a Jira comment.</span>
          </div>

          <div class="field column">
            <span class="label">In lists</span>
            {#if row.placements.length}
              <ul class="placements" data-testid="detail-placements">
                {#each row.placements as placement (placement.containerId)}
                  <li>
                    <button
                      type="button"
                      class="placement-link"
                      title="Open {placement.path}"
                      data-testid="detail-open-list-{placement.containerId}"
                      onclick={() => send({ type: 'openLists', containerIds: [placement.containerId] })}
                    >
                      {placement.path}
                    </button>
                    <button
                      type="button"
                      class="mini"
                      data-testid="detail-remove-{placement.containerId}"
                      onclick={() =>
                        send({ type: 'remove', issueIds: [id], containerId: placement.containerId })}
                    >
                      Remove
                    </button>
                  </li>
                {/each}
              </ul>
            {:else}
              <span class="muted">Not in any list</span>
            {/if}
            <div class="row-buttons">
              <button
                type="button"
                class="tool"
                data-testid="detail-move"
                onclick={() => app.pickTarget('move', [id], moveSource())}
              >
                Move to…
              </button>
              <button
                type="button"
                class="tool"
                data-testid="detail-add"
                onclick={() => app.pickTarget('add', [id])}
              >
                Add also to…
              </button>
            </div>
            <div class="add-list">
              <input
                type="text"
                list="detail-list-paths"
                placeholder="Add to list: name or path, press Enter"
                aria-label="Add to list by name or path. A new name creates a list."
                data-testid="detail-add-list-input"
                bind:value={listName}
                onkeydown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    addToList();
                  }
                }}
              />
              <datalist id="detail-list-paths">
                {#each listOptions as container (container.id)}
                  <option value={container.path}></option>
                {/each}
              </datalist>
              <button
                type="button"
                class="tool"
                data-testid="detail-add-list"
                disabled={!listName.trim()}
                onclick={addToList}
              >
                Add
              </button>
            </div>
          </div>
        </section>

        <section class="content" aria-label="Description and comments">
          <h3>Description</h3>
          {#if issue.unavailable}
            <p class="error" role="alert" data-testid="detail-error">The issue is unavailable in Jira.</p>
          {:else if !details}
            <p class="muted" data-testid="detail-loading">Loading…</p>
          {:else if details.error}
            <p class="error" role="alert" data-testid="detail-error">{details.error}</p>
          {:else}
            <div data-testid="detail-description">
              {#if details.description.length}
                <RichText blocks={details.description} />
              {:else}
                <p class="muted">No description.</p>
              {/if}
            </div>

            <h3>
              Comments
              {#if details.commentTotal > details.comments.length}
                <span class="muted" data-testid="comment-count">
                  ({details.comments.length} of {details.commentTotal})
                </span>
              {/if}
            </h3>
            {#each details.comments as comment (comment.id)}
              <article class="comment" data-testid="comment">
                <header class="comment-head">
                  <span class="author">{comment.author ?? 'Unknown'}</span>
                  <span class="muted">{formatDate(comment.created)}</span>
                </header>
                <RichText blocks={comment.body} />
              </article>
            {:else}
              <p class="muted">No comments.</p>
            {/each}
          {/if}
        </section>
      {/if}
    </div>
  </aside>
{/if}

<style>
  .pane {
    position: relative;
    flex: none;
    display: flex;
    flex-direction: column;
    min-width: 280px;
    height: 100%;
    border-left: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
    background: var(--vscode-sideBar-background, var(--vscode-editor-background));
  }

  .resize {
    position: absolute;
    top: 0;
    left: -3px;
    width: 6px;
    height: 100%;
    cursor: col-resize;
    touch-action: none;
    z-index: 5;
  }

  .resize:hover {
    background: var(--vscode-sash-hoverBorder, var(--vscode-focusBorder));
  }

  .pane-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
  }

  .pane-body {
    flex: 1;
    overflow: auto;
    padding: 8px 10px 16px;
  }

  .grow {
    flex: 1;
  }

  .key-link {
    padding: 0;
    background: transparent;
    border: 0;
    color: var(--vscode-textLink-foreground);
    font-family: var(--vscode-editor-font-family, monospace);
    font-weight: 600;
    cursor: pointer;
  }

  .key-link:hover {
    text-decoration: underline;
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

  .tool[aria-pressed='true'] {
    border-color: var(--vscode-focusBorder);
  }

  .icon-button {
    display: inline-flex;
    padding: 2px;
    background: transparent;
    border: 0;
    cursor: pointer;
  }

  .summary {
    margin: 0 0 8px;
    font-size: 14px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .fields {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 2px 12px;
    margin: 0 0 12px;
  }

  .fields dt {
    color: var(--vscode-descriptionForeground);
  }

  .fields dd {
    margin: 0;
  }

  h3 {
    margin: 12px 0 4px;
    font-size: 12px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .changes {
    margin-bottom: 12px;
  }

  .changes-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .read-state {
    padding: 0 4px;
    border: 1px solid var(--vscode-widget-border, currentColor);
    border-radius: 3px;
    font-size: 11px;
    color: var(--vscode-descriptionForeground);
  }

  .change-list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .change-list li {
    display: flex;
    flex-direction: column;
    padding: 3px 0;
    border-top: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
  }

  .change-text {
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .personal {
    padding: 4px 8px 8px;
    border: 1px dashed var(--vscode-focusBorder);
    border-radius: 4px;
  }

  .personal h3 {
    margin-top: 4px;
  }

  .hint {
    margin: 0 0 6px;
    font-size: 12px;
    color: var(--vscode-descriptionForeground);
  }

  .field {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin: 6px 0;
  }

  .field.column {
    flex-direction: column;
    align-items: stretch;
  }

  .field > label,
  .field > .label {
    min-width: 110px;
    color: var(--vscode-descriptionForeground);
  }

  select,
  input,
  textarea {
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent));
    border-radius: 2px;
    padding: 1px 4px;
  }

  select:focus,
  input:focus,
  textarea:focus {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
  }

  textarea {
    resize: vertical;
    min-height: 64px;
  }

  .add-list {
    display: flex;
    gap: 6px;
  }

  .add-list input {
    flex: 1;
    min-width: 120px;
  }

  .placement-link {
    padding: 0;
    background: transparent;
    border: 0;
    color: var(--vscode-textLink-foreground);
    text-align: left;
    cursor: pointer;
  }

  .placement-link:hover {
    text-decoration: underline;
  }

  .mini {
    display: inline-flex;
    align-items: center;
    padding: 0 4px;
    background: transparent;
    border: 1px solid var(--vscode-widget-border, transparent);
    border-radius: 2px;
    color: var(--vscode-textLink-foreground);
    font-size: 11px;
    line-height: 16px;
    cursor: pointer;
  }

  .placements {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .placements li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 1px 0;
  }

  .row-buttons {
    display: flex;
    gap: 6px;
  }

  .muted {
    color: var(--vscode-descriptionForeground);
  }

  .error {
    color: var(--vscode-errorForeground);
  }

  .comment {
    padding: 6px 0;
    border-top: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
  }

  .comment-head {
    display: flex;
    gap: 8px;
    margin-bottom: 2px;
  }

  .author {
    font-weight: 600;
  }
</style>
