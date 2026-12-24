/**
 * In-memory Jira Cloud for tests. Data is synthetic and anonymized.
 *
 * It answers only the read operations the extension uses and records every
 * request, so tests can prove that no write operation was sent.
 */
import type { JiraRequest, JiraResponse, JiraTransport } from '../../jira/transport';

/** A synthetic Jira issue. */
export interface FakeIssue {
  id: string;
  key: string;
  summary: string;
  status?: string;
  statusCategory?: 'new' | 'indeterminate' | 'done';
  priority?: string;
  assignee?: string;
  reporter?: string;
  project?: string;
  type?: string;
  updated?: string;
  /** Account IDs of watchers. */
  watchers?: string[];
  /** Creation time. Default: 2026-11-01. */
  created?: string;
  description?: unknown;
  /** Comments, oldest first. */
  comments?: FakeComment[];
  sprint?: string;
}

/** A comment of a fake issue. */
export interface FakeComment {
  id: string;
  /** Author display name. */
  author: string;
  /** Author account ID. */
  authorId?: string;
  text: string;
  /** Creation time. Default: 2026-12-02 10:00. */
  created?: string;
}

/** Options of the fake. */
export interface FakeJiraOptions {
  /** Account ID of the signed-in user. */
  me?: string;
  /** Page size the fake returns. */
  pageSize?: number;
  /** Queue of forced responses (status, headers) before normal handling. */
  failures?: Array<{ status: number; headers?: Record<string, string>; body?: unknown }>;
}

/** Synthetic Jira site. */
export class FakeJira {
  readonly issues = new Map<string, FakeIssue>();
  readonly requests: JiraRequest[] = [];
  /** Change histories by issue ID, in Jira's raw format. */
  readonly histories = new Map<string, Array<Record<string, unknown>>>();
  private historySequence = 0;
  /** Set to make the change history endpoint fail. */
  changelogFails = false;
  readonly me: string;
  pageSize: number;
  failures: NonNullable<FakeJiraOptions['failures']>;
  offline = false;
  /** Evaluates JQL. Tests can replace it for special queries. */
  matcher: (jql: string, issue: FakeIssue) => boolean = (jql, issue) =>
    this.defaultMatch(jql, issue);

  constructor(issues: FakeIssue[] = [], options: FakeJiraOptions = {}) {
    issues.forEach((issue) => this.issues.set(issue.id, issue));
    this.me = options.me ?? 'acc-me';
    this.pageSize = options.pageSize ?? 100;
    this.failures = options.failures ?? [];
  }

  /** Minimal JQL support for the tests. */
  private defaultMatch(jql: string, issue: FakeIssue): boolean {
    const clauses = jql
      .replace(/ORDER BY.*$/i, '')
      .split(/\s+AND\s+/i)
      .map((clause) => clause.trim())
      .filter(Boolean);
    return clauses.every((clause) => {
      if (/^\(reporter = currentUser\(\) OR watcher = currentUser\(\)\)$/i.test(clause)) {
        return issue.reporter === this.me || (issue.watchers ?? []).includes(this.me);
      }
      if (/^assignee = currentUser\(\)$/i.test(clause)) {
        return issue.assignee === this.me;
      }
      if (/^statusCategory != Done$/i.test(clause)) {
        return issue.statusCategory !== 'done';
      }
      const project = clause.match(/^project = (\w+)$/i);
      if (project) {
        return issue.project === project[1];
      }
      const text = clause.match(/^text ~ "(.*)"$/i);
      if (text) {
        return `${issue.summary}`
          .toLowerCase()
          .includes(text[1].replace(/\\"/g, '"').toLowerCase());
      }
      throw Object.assign(new Error(`Unsupported JQL: ${clause}`), { badJql: true });
    });
  }

  private user(accountId: string | undefined) {
    return accountId
      ? { accountId, displayName: accountId === this.me ? 'Me Example' : `User ${accountId}` }
      : null;
  }

  /** Jira JSON of an issue. */
  json(issue: FakeIssue) {
    return {
      id: issue.id,
      key: issue.key,
      fields: {
        summary: issue.summary,
        status: {
          name: issue.status ?? 'To Do',
          statusCategory: { key: issue.statusCategory ?? 'new' },
        },
        priority: issue.priority ? { name: issue.priority } : null,
        assignee: this.user(issue.assignee),
        reporter: this.user(issue.reporter),
        issuetype: { name: issue.type ?? 'Task' },
        project: {
          key: issue.project ?? issue.key.split('-')[0],
          name: `Project ${issue.project ?? issue.key.split('-')[0]}`,
        },
        updated: issue.updated ?? '2026-12-01T10:00:00.000+0000',
        created: issue.created ?? '2026-11-01T10:00:00.000+0000',
        duedate: null,
        customfield_10020: issue.sprint ? [{ name: issue.sprint }] : null,
        description: issue.description ?? null,
      },
    };
  }

  private find(idOrKey: string): FakeIssue | undefined {
    return (
      this.issues.get(idOrKey) ??
      [...this.issues.values()].find((issue) => issue.key.toUpperCase() === idOrKey.toUpperCase())
    );
  }

  /** Transport bound to this fake. */
  readonly transport: JiraTransport = async (request) => {
    this.requests.push(structuredClone(request));
    if (this.offline) {
      throw new TypeError('fetch failed');
    }
    const failure = this.failures.shift();
    if (failure) {
      return { status: failure.status, headers: failure.headers ?? {}, body: failure.body };
    }
    return this.handle(request);
  };

  private ok(body: unknown): JiraResponse {
    return { status: 200, headers: {}, body };
  }

  private handle(request: JiraRequest): JiraResponse {
    const { method, path } = request;
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (method === 'GET' && path === '/rest/api/3/myself') {
      return this.ok({ accountId: this.me, displayName: 'Me Example' });
    }
    if (method === 'GET' && path === '/rest/api/3/field') {
      return this.ok([
        { id: 'summary', schema: { type: 'string' } },
        {
          id: 'customfield_10020',
          schema: { type: 'array', custom: 'com.pyxis.greenhopper.jira:gh-sprint' },
        },
      ]);
    }
    if (method === 'POST' && path === '/rest/api/3/search/jql') {
      let matched: FakeIssue[];
      try {
        matched = [...this.issues.values()].filter((issue) =>
          this.matcher(String(body.jql), issue)
        );
      } catch {
        return { status: 400, headers: {}, body: { errorMessages: ['Invalid JQL'] } };
      }
      const start = body.nextPageToken ? Number(body.nextPageToken) : 0;
      const size = Math.min(this.pageSize, Number(body.maxResults ?? 50));
      const page = matched.slice(start, start + size);
      const next = start + size < matched.length ? String(start + size) : undefined;
      return this.ok({
        issues: page.map((issue) => this.json(issue)),
        isLast: !next,
        ...(next ? { nextPageToken: next } : {}),
      });
    }
    if (method === 'POST' && path === '/rest/api/3/issue/bulkfetch') {
      const ids = (body.issueIdsOrKeys as string[]) ?? [];
      const found = ids
        .map((id) => this.find(id))
        .filter((issue): issue is FakeIssue => Boolean(issue));
      const missing = ids.filter((id) => !this.find(id));
      return this.ok({
        issues: found.map((issue) => this.json(issue)),
        issueErrors: missing.map((id) => ({ errorMessages: [`Issue ${id} does not exist`] })),
      });
    }
    if (method === 'POST' && path === '/rest/api/3/changelog/bulkfetch') {
      if (this.changelogFails) {
        return { status: 500, headers: {}, body: {} };
      }
      const ids = (body.issueIdsOrKeys as string[]) ?? [];
      return this.ok({
        issueChangeLogs: ids
          .filter((id) => this.histories.has(id))
          .map((id) => ({ issueId: id, changeHistories: this.histories.get(id) })),
      });
    }
    const issueMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)(\/comment)?$/);
    if (method === 'GET' && issueMatch) {
      const issue = this.find(decodeURIComponent(issueMatch[1]));
      if (!issue) {
        return {
          status: 404,
          headers: {},
          body: {
            errorMessages: ['Issue does not exist or you do not have permission to see it.'],
          },
        };
      }
      if (issueMatch[2]) {
        const comments = (issue.comments ?? []).map((comment) => ({
          id: comment.id,
          author: { displayName: comment.author, accountId: comment.authorId },
          created: comment.created ?? '2026-12-02T10:00:00.000+0000',
          body: {
            type: 'doc',
            version: 1,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: comment.text }] }],
          },
        }));
        const limit = Number(request.query?.maxResults ?? comments.length);
        return this.ok({
          comments: [...comments].reverse().slice(0, limit),
          total: comments.length,
        });
      }
      return this.ok(this.json(issue));
    }
    return {
      status: 405,
      headers: {},
      body: { errorMessages: [`Fake Jira refuses ${method} ${path}`] },
    };
  }

  /**
   * Changes an issue like a user in Jira would: the field, the update time and
   * the change history.
   */
  change(
    issueId: string,
    patch: Partial<FakeIssue>,
    item: { field: string; custom?: boolean; from?: string; to?: string },
    at: string,
    author = 'acc-colleague',
    app = false
  ): void {
    const issue = this.issues.get(issueId)!;
    Object.assign(issue, patch, { updated: at });
    const list = this.histories.get(issueId) ?? [];
    list.push({
      id: String(++this.historySequence),
      created: at,
      author: {
        accountId: author,
        displayName: author === this.me ? 'Me Example' : `User ${author}`,
        ...(app ? { accountType: 'app' } : {}),
      },
      items: [
        {
          field: item.field,
          fieldtype: item.custom ? 'custom' : 'jira',
          fromString: item.from ?? null,
          toString: item.to ?? null,
        },
      ],
    });
    this.histories.set(issueId, list);
  }

  /** Adds a comment like a user in Jira would: the comment and the update time, no history entry. */
  comment(issueId: string, comment: Omit<FakeComment, 'created'>, at: string): void {
    const issue = this.issues.get(issueId)!;
    issue.comments = [...(issue.comments ?? []), { ...comment, created: at }];
    issue.updated = at;
  }

  /** Requests that are not reads. Used to prove that Jira stays unchanged. */
  writeRequests(): JiraRequest[] {
    return this.requests.filter(
      (request) =>
        !(
          request.method === 'GET' ||
          request.path === '/rest/api/3/search/jql' ||
          request.path === '/rest/api/3/issue/bulkfetch' ||
          request.path === '/rest/api/3/changelog/bulkfetch'
        )
    );
  }
}
