import { describe, expect, it } from 'vitest';
import { adfToBlocks, isSafeHref, toCommentNotes, toSnapshot } from '../../jira/mapping';
import { jqlString, keyFromLink, parseQuery } from '../../jira/query';

const SITE = 'https://example.atlassian.net';

describe('parseQuery', () => {
  it('reads issue keys', () => {
    expect(parseQuery('alpha-1, BETA-22', SITE)).toEqual({
      kind: 'keys',
      keys: ['ALPHA-1', 'BETA-22'],
    });
  });

  it('reads a link to the signed-in site', () => {
    expect(parseQuery(`${SITE}/browse/ALPHA-7`, SITE)).toEqual({ kind: 'keys', keys: ['ALPHA-7'] });
    expect(
      parseQuery(`${SITE}/jira/software/projects/ALPHA/boards/1?selectedIssue=ALPHA-8`, SITE)
    ).toEqual({
      kind: 'keys',
      keys: ['ALPHA-8'],
    });
  });

  it('refuses a link to another domain, so no authorized request goes there', () => {
    expect(parseQuery('https://evil.example.com/browse/ALPHA-7', SITE)).toMatchObject({
      kind: 'error',
    });
    expect(keyFromLink('https://example.atlassian.net.evil.com/browse/ALPHA-7', SITE)).toBe(
      'foreign'
    );
  });

  it('keeps JQL as typed', () => {
    expect(parseQuery('jql: project = ALPHA', SITE)).toEqual({
      kind: 'jql',
      jql: 'project = ALPHA',
    });
    expect(parseQuery('project = ALPHA ORDER BY updated', SITE)).toEqual({
      kind: 'jql',
      jql: 'project = ALPHA ORDER BY updated',
    });
  });

  it('turns free text into an escaped text search', () => {
    expect(parseQuery('payment "retry"', SITE)).toEqual({
      kind: 'jql',
      jql: 'text ~ "payment \\"retry\\"" ORDER BY updated DESC',
    });
    expect(jqlString('a\\b')).toBe('"a\\\\b"');
  });
});

describe('Jira content mapping', () => {
  it('keeps HTML-like text as text', () => {
    const blocks = adfToBlocks({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '<img src=x onerror=alert(1)>' }] },
      ],
    });
    expect(blocks).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: '<img src=x onerror=alert(1)>' }] },
    ]);
  });

  it('drops unsafe link targets', () => {
    const blocks = adfToBlocks({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'bad',
              marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
            },
            {
              type: 'text',
              text: 'good',
              marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
            },
          ],
        },
      ],
    });
    expect(blocks[0]).toEqual({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'bad' },
        { type: 'link', text: 'good', href: 'https://example.com' },
      ],
    });
    expect(isSafeHref('vscode://command/x')).toBe(false);
  });

  it('maps lists, headings, code and unknown nodes', () => {
    const blocks = adfToBlocks({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }],
            },
          ],
        },
        { type: 'codeBlock', content: [{ type: 'text', text: 'x = 1' }] },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'cell' }] }],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(blocks.map((block) => block.type)).toEqual(['heading', 'list', 'code', 'unsupported']);
  });

  it('maps an issue snapshot with a stable ID', () => {
    const snapshot = toSnapshot(
      {
        id: '10001',
        key: 'ALPHA-1',
        fields: {
          summary: 'S',
          status: { name: 'Done', statusCategory: { key: 'done' } },
          priority: { name: 'High' },
        },
      },
      '2026-12-23T00:00:00.000Z'
    );
    expect(snapshot).toMatchObject({
      id: '10001',
      key: 'ALPHA-1',
      statusCategory: 'done',
      priority: 'High',
    });
  });
});

describe('comment texts for Notifications', () => {
  it('keeps mentions for display, drops them for comparison and separates blocks', () => {
    const notes = toCommentNotes({
      comments: [
        {
          id: '1',
          created: '2026-12-21T10:00:00.000+0000',
          author: { accountId: 'acc-bob', displayName: 'Bob' },
          body: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'mention', attrs: { id: 'acc-ada', text: '@Ada' } },
                  { type: 'text', text: ' noted,' },
                ],
              },
              {
                type: 'bulletList',
                content: [
                  {
                    type: 'listItem',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'first' }] }],
                  },
                ],
              },
            ],
          },
        },
        { id: '2', created: '2026-12-21T11:00:00.000+0000', body: 'wiki *text*' },
        { created: '2026-12-21T12:00:00.000+0000', body: 'no ID' },
      ],
    });
    expect(notes).toEqual([
      {
        id: '1',
        created: '2026-12-21T10:00:00.000+0000',
        authorId: 'acc-bob',
        author: 'Bob',
        text: '@Ada noted, first',
        bare: 'noted, first',
      },
      {
        id: '2',
        created: '2026-12-21T11:00:00.000+0000',
        text: 'wiki *text*',
        bare: 'wiki *text*',
      },
    ]);
  });
});

describe('comment texts: authors and inline text', () => {
  it('keeps the account ID without a name and joins inline text without spaces', () => {
    const [note] = toCommentNotes({
      comments: [
        {
          id: '1',
          created: '2026-12-21T10:00:00.000+0000',
          author: { accountId: 'acc-me' },
          body: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'Re' },
                  { type: 'text', text: 'view', marks: [{ type: 'strong' }] },
                  { type: 'text', text: '.' },
                ],
              },
            ],
          },
        },
      ],
    });
    expect(note).toEqual({
      id: '1',
      created: '2026-12-21T10:00:00.000+0000',
      authorId: 'acc-me',
      text: 'Review.',
      bare: 'Review.',
    });
  });
});
