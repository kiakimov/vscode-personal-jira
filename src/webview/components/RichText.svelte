<!--
  Safe renderer for simplified Jira rich text. Text is always rendered as text;
  links never navigate the webview and go to the host instead.
-->
<script lang="ts">
  import type { RichBlock, RichInline } from '../../shared/types';
  import { send } from '../lib/messages';
  import RichText from './RichText.svelte';

  let { blocks }: { blocks: RichBlock[] } = $props();

  function openLink(event: MouseEvent, href: string) {
    event.preventDefault();
    send({ type: 'openLink', href });
  }

  /** Jira heading levels start below the pane headings (h3..h6). */
  function headingTag(level: number): string {
    return `h${Math.min(Math.max(level, 1) + 2, 6)}`;
  }

  function hasMark(inline: RichInline, mark: 'strong' | 'em' | 'code' | 'strike' | 'underline') {
    return inline.type === 'text' && (inline.marks ?? []).includes(mark);
  }
</script>

{#snippet inlines(content: RichInline[])}
  {#each content as inline, index (index)}
    {#if inline.type === 'text'}
      <span
        class:strong={hasMark(inline, 'strong')}
        class:em={hasMark(inline, 'em')}
        class:code={hasMark(inline, 'code')}
        class:strike={hasMark(inline, 'strike')}
        class:underline={hasMark(inline, 'underline')}>{inline.text}</span
      >
    {:else if inline.type === 'link'}
      <button
        type="button"
        class="link"
        title={inline.href}
        data-testid="rich-link"
        onclick={(event) => openLink(event, inline.href)}>{inline.text || inline.href}</button
      >
    {:else if inline.type === 'mention'}
      <span class="mention">{inline.text}</span>
    {:else if inline.type === 'break'}
      <br />
    {/if}
  {/each}
{/snippet}

{#each blocks as block, index (index)}
  {#if block.type === 'paragraph'}
    <p>{@render inlines(block.content)}</p>
  {:else if block.type === 'heading'}
    <svelte:element this={headingTag(block.level)} class="heading">
      {@render inlines(block.content)}
    </svelte:element>
  {:else if block.type === 'list'}
    <svelte:element this={block.ordered ? 'ol' : 'ul'}>
      {#each block.items as itemBlocks, itemIndex (itemIndex)}
        <li><RichText blocks={itemBlocks} /></li>
      {/each}
    </svelte:element>
  {:else if block.type === 'code'}
    <pre><code>{block.text}</code></pre>
  {:else if block.type === 'quote'}
    <blockquote><RichText blocks={block.content} /></blockquote>
  {:else if block.type === 'rule'}
    <hr />
  {:else if block.type === 'unsupported'}
    <p class="unsupported">{block.text}</p>
  {/if}
{/each}

<style>
  p {
    margin: 0 0 6px;
    overflow-wrap: anywhere;
  }

  .heading {
    margin: 8px 0 4px;
    font-size: 13px;
    font-weight: 600;
  }

  ul,
  ol {
    margin: 0 0 6px;
    padding-left: 20px;
  }

  ul {
    list-style: disc;
  }

  ol {
    list-style: decimal;
  }

  li :global(p) {
    margin: 0;
  }

  pre {
    margin: 0 0 6px;
    padding: 6px;
    overflow: auto;
    background: var(--vscode-textCodeBlock-background);
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 12px;
  }

  blockquote {
    margin: 0 0 6px;
    padding-left: 8px;
    border-left: 3px solid var(--vscode-textBlockQuote-border, var(--vscode-widget-border));
    color: var(--vscode-textBlockQuote-foreground, inherit);
  }

  hr {
    border: 0;
    border-top: 1px solid var(--vscode-widget-border, var(--vscode-panel-border));
    margin: 8px 0;
  }

  .unsupported {
    color: var(--vscode-descriptionForeground);
    font-style: italic;
  }

  .strong {
    font-weight: 600;
  }

  .em {
    font-style: italic;
  }

  .code {
    font-family: var(--vscode-editor-font-family, monospace);
    background: var(--vscode-textCodeBlock-background);
    padding: 0 2px;
  }

  .strike {
    text-decoration: line-through;
  }

  .underline {
    text-decoration: underline;
  }

  .strike.underline {
    text-decoration: line-through underline;
  }

  .link {
    display: inline;
    padding: 0;
    background: transparent;
    border: 0;
    color: var(--vscode-textLink-foreground);
    text-decoration: underline;
    cursor: pointer;
    text-align: left;
  }

  .link:hover {
    color: var(--vscode-textLink-activeForeground);
  }

  .mention {
    color: var(--vscode-textLink-foreground);
  }
</style>
