import { describe, expect, it, vi } from 'vitest';
import { JiraClient, JiraError, retryAfterMs } from '../../jira/JiraClient';
import {
  ALLOWED_OPERATIONS,
  ForbiddenOperationError,
  assertReadOnlyRequest,
  normalizeSiteUrl,
} from '../../jira/transport';
import { FakeJira, type FakeIssue } from '../fakes/fakeJira';

function issues(count: number, project = 'ALPHA'): FakeIssue[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(10000 + index),
    key: `${project}-${index + 1}`,
    summary: `Synthetic issue ${index + 1}`,
    assignee: 'acc-me',
    priority: 'Medium',
  }));
}

describe('read-only request guard', () => {
  it.each([
    ['POST', '/rest/api/3/issue/10001/transitions'],
    ['PUT', '/rest/api/3/issue/10001'],
    ['POST', '/rest/api/3/issue'],
    ['POST', '/rest/api/3/issue/10001/comment'],
    ['PUT', '/rest/agile/1.0/issue/rank'],
    ['DELETE', '/rest/api/3/issue/10001'],
    ['POST', '/rest/api/3/issue/10001/watchers'],
    ['PUT', '/rest/api/3/issue/10001/assignee'],
    ['POST', '/rest/agile/1.0/sprint/1/issue'],
    ['GET', '/rest/api/3/issue/10001/../../../myself'],
  ])('refuses %s %s', (method, path) => {
    expect(() => assertReadOnlyRequest(method, path)).toThrow(ForbiddenOperationError);
  });

  it('allows only the documented read operations', () => {
    expect(ALLOWED_OPERATIONS.map((operation) => `${operation.method} ${operation.path.source}`))
      .toMatchInlineSnapshot(`
        [
          "GET ^\\/rest\\/api\\/3\\/myself$",
          "GET ^\\/rest\\/api\\/3\\/field$",
          "POST ^\\/rest\\/api\\/3\\/search\\/jql$",
          "POST ^\\/rest\\/api\\/3\\/issue\\/bulkfetch$",
          "POST ^\\/rest\\/api\\/3\\/changelog\\/bulkfetch$",
          "GET ^\\/rest\\/api\\/3\\/issue\\/[A-Za-z0-9-]+$",
          "GET ^\\/rest\\/api\\/3\\/issue\\/[A-Za-z0-9-]+\\/comment$",
        ]
      `);
  });

  it('normalizes only HTTPS origins', () => {
    expect(normalizeSiteUrl('example.atlassian.net')).toBe('https://example.atlassian.net');
    expect(normalizeSiteUrl('https://example.atlassian.net/jira/your-work')).toBe(
      'https://example.atlassian.net'
    );
    expect(normalizeSiteUrl('http://example.atlassian.net')).toBeUndefined();
    expect(normalizeSiteUrl('https://user:pass@example.atlassian.net')).toBeUndefined();
    expect(normalizeSiteUrl('localhost')).toBeUndefined();
  });
});

describe('JiraClient', () => {
  it('loads every page of a search with nextPageToken', async () => {
    const jira = new FakeJira(issues(250), { pageSize: 100 });
    const client = new JiraClient(jira.transport);
    const progress: number[] = [];

    const result = await client.search('assignee = currentUser()', 1000, (loaded) =>
      progress.push(loaded)
    );

    expect(result.complete).toBe(true);
    expect(result.issues).toHaveLength(250);
    expect(result.issues.at(-1)?.key).toBe('ALPHA-250');
    expect(progress).toEqual([100, 200, 250]);
    expect(
      jira.requests.filter((request) => request.path === '/rest/api/3/search/jql')
    ).toHaveLength(3);
    expect(jira.writeRequests()).toEqual([]);
  });

  it('reads the latest ten comments of an issue, newest first', async () => {
    const jira = new FakeJira([
      {
        ...issues(1)[0],
        comments: Array.from({ length: 12 }, (_, index) => ({
          id: String(index + 1),
          author: 'Ada',
          authorId: 'acc-ada',
          text: `Comment ${index + 1}`,
        })),
      },
    ]);
    const notes = await new JiraClient(jira.transport).recentComments('10000');
    expect(notes.map((note) => note.text)).toEqual(
      Array.from({ length: 10 }, (_, index) => `Comment ${12 - index}`)
    );
    expect(jira.requests.at(-1)).toMatchObject({
      method: 'GET',
      path: '/rest/api/3/issue/10000/comment',
      query: { orderBy: '-created', maxResults: '10' },
    });
    expect(jira.writeRequests()).toEqual([]);
  });

  it('does not wait for retries of comments when Jira asks to slow down', async () => {
    const jira = new FakeJira(issues(1), {
      failures: [{ status: 429, headers: { 'retry-after': '1' } }],
    });
    const sleep = vi.fn(async () => undefined);
    const error = await new JiraClient(jira.transport, { sleep })
      .recentComments('10000')
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ kind: 'rateLimit' });
    expect(sleep).not.toHaveBeenCalled();
    expect(jira.requests).toHaveLength(1);
  });

  it('marks a result cut by the limit as incomplete', async () => {
    const jira = new FakeJira(issues(250), { pageSize: 100 });
    const result = await new JiraClient(jira.transport).search('assignee = currentUser()', 150);
    expect(result.issues).toHaveLength(150);
    expect(result.complete).toBe(false);
  });

  it('requests a minimal field set and maps the sprint field', async () => {
    const jira = new FakeJira([{ ...issues(1)[0], sprint: 'Sprint 7' }]);
    const result = await new JiraClient(jira.transport).search('assignee = currentUser()', 10);
    const body = jira.requests.find((request) => request.path === '/rest/api/3/search/jql')
      ?.body as { fields: string[] };
    expect(body.fields).toContain('customfield_10020');
    expect(body.fields).not.toContain('*all');
    expect(body.fields).not.toContain('description');
    expect(result.issues[0].sprints).toEqual(['Sprint 7']);
  });

  it('waits for Retry-After after HTTP 429', async () => {
    const jira = new FakeJira(issues(1), {
      failures: [{ status: 429, headers: { 'retry-after': '2' } }],
    });
    const sleep = vi.fn().mockResolvedValue(undefined);
    const client = new JiraClient(jira.transport, { sleep });

    await client.myself();

    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('stops when Jira asks to wait too long', async () => {
    const jira = new FakeJira([], {
      failures: [{ status: 429, headers: { 'retry-after': '600' } }],
    });
    await expect(new JiraClient(jira.transport, { sleep: vi.fn() }).myself()).rejects.toMatchObject(
      { kind: 'rateLimit' }
    );
  });

  it('reports rejected credentials as an auth error', async () => {
    const jira = new FakeJira([], { failures: [{ status: 401 }] });
    await expect(new JiraClient(jira.transport).myself()).rejects.toMatchObject({ kind: 'auth' });
  });

  it('reports network failures without details', async () => {
    const jira = new FakeJira();
    jira.offline = true;
    const error = await new JiraClient(jira.transport).myself().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(JiraError);
    expect((error as JiraError).kind).toBe('network');
  });

  it('reads issues by ID in batches and reports missing ones', async () => {
    const jira = new FakeJira(issues(150));
    const ids = [...issues(150).map((issue) => issue.id), '99999'];
    const result = await new JiraClient(jira.transport).fetchByIds(ids);
    expect(result.issues).toHaveLength(150);
    expect(result.missing).toEqual(['99999']);
    expect(
      jira.requests.filter((request) => request.path === '/rest/api/3/issue/bulkfetch')
    ).toHaveLength(2);
  });

  it('finds an issue by key in any letter case', async () => {
    const jira = new FakeJira(issues(1));
    const result = await new JiraClient(jira.transport).fetchByIds(['alpha-1']);
    expect(result.issues.map((issue) => issue.key)).toEqual(['ALPHA-1']);
    expect(result.missing).toEqual([]);
  });

  it('refuses a forbidden request before the transport', async () => {
    const transport = vi.fn();
    const client = new JiraClient(transport);
    await expect(
      (client as unknown as { request: (r: unknown) => Promise<unknown> }).request({
        method: 'POST',
        path: '/rest/api/3/issue',
      })
    ).rejects.toBeInstanceOf(ForbiddenOperationError);
    expect(transport).not.toHaveBeenCalled();
  });

  it('loads description and comments for the detail pane', async () => {
    const jira = new FakeJira([
      {
        ...issues(1)[0],
        description: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }],
        },
        comments: [
          { id: 'c1', author: 'Ada Example', text: 'First' },
          { id: 'c2', author: 'Bob Example', text: 'Second' },
        ],
      },
    ]);
    const content = await new JiraClient(jira.transport).content('10000');
    expect(content.description).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Body' }] },
    ]);
    expect(content.comments.map((comment) => comment.id)).toEqual(['c1', 'c2']);
    expect(content.commentTotal).toBe(2);
  });

  it('parses Retry-After as seconds or a date', () => {
    const now = new Date('2026-12-23T10:00:00Z');
    expect(retryAfterMs('3', now)).toBe(3000);
    expect(retryAfterMs('Wed, 23 Dec 2026 10:00:05 GMT', now)).toBe(5000);
    expect(retryAfterMs(undefined, now)).toBeUndefined();
  });
});
