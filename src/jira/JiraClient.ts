/**
 * Small read-only Jira Cloud REST v3 client.
 *
 * The client only reads data. The transport boundary allows a later switch to
 * another Jira deployment without changes in the rest of the extension.
 */
import type { IssueComment, IssueSnapshot, JiraUser, RichBlock } from '../shared/types';
import {
  LIST_FIELDS,
  adfToBlocks,
  toCommentNotes,
  toComments,
  toSnapshot,
  type CommentNote,
} from './mapping';
import {
  assertReadOnlyRequest,
  type JiraRequest,
  type JiraResponse,
  type JiraTransport,
} from './transport';

/** Error categories that callers handle differently. */
export type JiraErrorKind =
  'auth' | 'forbidden' | 'notFound' | 'rateLimit' | 'badRequest' | 'server' | 'network';

/** Jira request failure. The message never contains credentials. */
export class JiraError extends Error {
  constructor(
    readonly kind: JiraErrorKind,
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'JiraError';
  }
}

/** Result of a paginated search. */
export interface SearchResult {
  /** Issues in query order. */
  issues: IssueSnapshot[];
  /** False when the page limit stopped the search. */
  complete: boolean;
}

/** Result of a fetch by ID. */
export interface FetchResult {
  /** Issues that Jira returned. */
  issues: IssueSnapshot[];
  /** Requested IDs that Jira confirmed as missing or not accessible. */
  missing: string[];
  /** Requested IDs that Jira did not return without saying why. They keep their snapshot. */
  unknown: string[];
}

/** One entry of an issue change history. */
export interface ChangeHistory {
  /** History entry ID. */
  id: string;
  /** Time of the change (ISO 8601). */
  created: string;
  /** Author account ID. */
  authorId?: string;
  /** Author display name. */
  author?: string;
  /** True when an app made the change, for example an automation rule. */
  fromApp?: boolean;
  /** Changed fields. Custom marks a custom field, not a Jira field such as the status. */
  items: Array<{ field: string; custom?: boolean; from?: string; to?: string }>;
}

/** Issues per change history request. */
const CHANGELOG_BATCH = 100;

/** History entries per page. */
const CHANGELOG_PAGE = 1000;

/** Pages per batch before the history read stops. */
const CHANGELOG_MAX_PAGES = 5;

/** Maps one raw history entry. */
function toHistory(raw: unknown): ChangeHistory | undefined {
  const entry = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined;
  const id = typeof entry?.id === 'string' ? entry.id : undefined;
  // The OpenAPI schema says date-time text, its example shows Unix seconds.
  const createdValue = entry?.created;
  const created =
    typeof createdValue === 'string'
      ? createdValue
      : typeof createdValue === 'number' && Number.isFinite(createdValue)
        ? new Date(createdValue < 1e12 ? createdValue * 1000 : createdValue).toISOString()
        : undefined;
  if (!entry || !id || !created) {
    return undefined;
  }
  const author =
    entry.author && typeof entry.author === 'object'
      ? (entry.author as Record<string, unknown>)
      : {};
  const items = (Array.isArray(entry.items) ? entry.items : []).map(
    (item: Record<string, unknown>) => {
      // "toString" is a Jira field here, not the object method.
      const to: unknown = item
        ? Object.getOwnPropertyDescriptor(item, 'toString')?.value
        : undefined;
      return {
        field: typeof item?.field === 'string' ? item.field : '',
        ...(item?.fieldtype === 'custom' ? { custom: true } : {}),
        from: typeof item?.fromString === 'string' ? item.fromString : undefined,
        to: typeof to === 'string' ? to : undefined,
      };
    }
  );
  return {
    id,
    created,
    authorId: typeof author.accountId === 'string' ? author.accountId : undefined,
    author: typeof author.displayName === 'string' ? author.displayName : undefined,
    ...(author.accountType === 'app' ? { fromApp: true } : {}),
    items,
  };
}

/** Error for a successful response with an unexpected structure. */
function unexpected(): JiraError {
  return new JiraError(
    'server',
    'Jira returned an unexpected response. The last loaded data is kept.'
  );
}

/** Issue description and comments. */
export interface IssueContent {
  /** Description blocks. */
  description: RichBlock[];
  /** Comments. */
  comments: IssueComment[];
  /** Total number of comments in Jira. */
  commentTotal: number;
}

/** Client options. */
export interface JiraClientOptions {
  /** Maximum number of retries after HTTP 429. */
  maxRetries?: number;
  /** Maximum wait after HTTP 429, in milliseconds. */
  maxRetryWaitMs?: number;
  /** Waits for a number of milliseconds. Tests replace it. */
  sleep?: (ms: number) => Promise<void>;
  /** Current time. Tests replace it. */
  now?: () => Date;
}

/** Issues per search page. */
const PAGE_SIZE = 100;

/** Issues per bulk fetch request. */
const BULK_SIZE = 100;

/** Comments loaded for the detail pane. */
const COMMENT_LIMIT = 50;

/** Latest comments loaded to explain a change of an issue. */
const RECENT_COMMENT_LIMIT = 10;

/** Parses a Retry-After header to milliseconds. */
export function retryAfterMs(header: string | undefined, now: Date): number | undefined {
  if (!header) {
    return undefined;
  }
  const seconds = Number(header);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now.getTime());
}

/** Extracts a short error message from a Jira error body. */
function errorText(body: unknown): string | undefined {
  const object = body && typeof body === 'object' ? (body as Record<string, unknown>) : undefined;
  const messages = Array.isArray(object?.errorMessages) ? object.errorMessages : [];
  const errors =
    object?.errors && typeof object.errors === 'object' ? Object.values(object.errors) : [];
  const text = [...messages, ...errors].filter((item) => typeof item === 'string').join(' ');
  return text || undefined;
}

/** Read-only Jira client. */
export class JiraClient {
  private readonly maxRetries: number;
  private readonly maxRetryWaitMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => Date;
  private sprintFieldPromise: Promise<string | undefined> | undefined;
  private readonly authListeners = new Set<() => void>();

  constructor(
    private readonly transport: JiraTransport,
    options: JiraClientOptions = {}
  ) {
    this.maxRetries = options.maxRetries ?? 3;
    this.maxRetryWaitMs = options.maxRetryWaitMs ?? 60_000;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Sends a request with the read-only guard and HTTP 429 handling.
   *
   * @param request Request to send.
   * @param retries Retries after HTTP 429; optional data uses none.
   */
  private async request(request: JiraRequest, retries = this.maxRetries): Promise<unknown> {
    assertReadOnlyRequest(request.method, request.path);
    for (let attempt = 0; ; attempt++) {
      let response: JiraResponse;
      try {
        response = await this.transport(request);
      } catch (error) {
        if (error instanceof Error && error.name === 'ForbiddenOperationError') {
          throw error;
        }
        throw new JiraError('network', 'Jira is not reachable. The last loaded data is shown.');
      }

      if (response.status >= 200 && response.status < 300) {
        return response.body;
      }
      if (response.status === 429 && attempt < retries) {
        const wait =
          retryAfterMs(response.headers['retry-after'], this.now()) ?? 1000 * 2 ** attempt;
        if (wait > this.maxRetryWaitMs) {
          throw new JiraError('rateLimit', 'Jira asked to slow down. Try again later.', 429);
        }
        await this.sleep(wait);
        continue;
      }

      const detail = errorText(response.body);
      switch (response.status) {
        case 401:
          this.authListeners.forEach((listener) => listener());
          throw new JiraError('auth', 'Jira rejected the credentials. Sign in again.', 401);
        case 403:
          throw new JiraError('forbidden', detail ?? 'Jira denied access.', 403);
        case 404:
          throw new JiraError('notFound', detail ?? 'Jira did not find the item.', 404);
        case 429:
          throw new JiraError('rateLimit', 'Jira asked to slow down. Try again later.', 429);
        case 400:
          throw new JiraError('badRequest', detail ?? 'Jira refused the request.', 400);
        default:
          throw new JiraError('server', `Jira returned HTTP ${response.status}.`, response.status);
      }
    }
  }

  /** Reads the signed-in user. */
  async myself(): Promise<JiraUser & { accountId: string }> {
    const body = (await this.request({ method: 'GET', path: '/rest/api/3/myself' })) as Record<
      string,
      unknown
    >;
    const accountId = typeof body?.accountId === 'string' ? body.accountId : undefined;
    if (!accountId) {
      throw new JiraError('auth', 'Jira did not return the account.');
    }
    return {
      accountId,
      displayName: typeof body.displayName === 'string' ? body.displayName : accountId,
    };
  }

  /** Finds the sprint custom field once. Returns undefined when the site has none. */
  sprintField(): Promise<string | undefined> {
    this.sprintFieldPromise ??= this.request({ method: 'GET', path: '/rest/api/3/field' }).then(
      (body) => {
        if (!Array.isArray(body)) {
          return undefined;
        }
        const field = body.find((item) => {
          const schema = item?.schema as Record<string, unknown> | undefined;
          return schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint';
        });
        return typeof field?.id === 'string' ? field.id : undefined;
      },
      (error: unknown) => {
        // Try again next time. Rejected credentials still stop the caller.
        this.sprintFieldPromise = undefined;
        if (error instanceof JiraError && error.kind === 'auth') {
          throw error;
        }
        return undefined;
      }
    );
    return this.sprintFieldPromise;
  }

  /** Calls the listener whenever Jira rejects the credentials. */
  onAuthFailure(listener: () => void): () => void {
    this.authListeners.add(listener);
    return () => this.authListeners.delete(listener);
  }

  private async listFields(): Promise<{ fields: string[]; sprintField?: string }> {
    const sprintField = await this.sprintField();
    return { fields: sprintField ? [...LIST_FIELDS, sprintField] : LIST_FIELDS, sprintField };
  }

  /**
   * Runs a JQL search through all pages up to a limit.
   *
   * @param jql        JQL query.
   * @param maxIssues  Maximum number of issues to load.
   * @param onProgress Called after each page with the number of loaded issues.
   */
  async search(
    jql: string,
    maxIssues: number,
    onProgress?: (loaded: number) => void
  ): Promise<SearchResult> {
    const { fields, sprintField } = await this.listFields();
    const issues: IssueSnapshot[] = [];
    let nextPageToken: string | undefined;
    const fetchedAt = this.now().toISOString();

    while (issues.length < maxIssues) {
      const body = (await this.request({
        method: 'POST',
        path: '/rest/api/3/search/jql',
        body: {
          jql,
          fields,
          maxResults: Math.min(PAGE_SIZE, maxIssues - issues.length),
          ...(nextPageToken ? { nextPageToken } : {}),
        },
      })) as Record<string, unknown>;
      if (!body || !Array.isArray(body.issues)) {
        throw unexpected();
      }
      const page = body.issues;
      for (const raw of page) {
        const snapshot = toSnapshot(raw, fetchedAt, sprintField);
        if (snapshot) {
          issues.push(snapshot);
        }
      }
      onProgress?.(issues.length);
      nextPageToken = typeof body?.nextPageToken === 'string' ? body.nextPageToken : undefined;
      const isLast = body?.isLast === true || !nextPageToken || page.length === 0;
      if (isLast) {
        return { issues, complete: true };
      }
    }
    return { issues, complete: false };
  }

  /**
   * Reads issues by ID or key, in batches.
   * IDs that Jira does not return are reported as missing.
   */
  async fetchByIds(idsOrKeys: string[]): Promise<FetchResult> {
    const { fields, sprintField } = await this.listFields();
    const fetchedAt = this.now().toISOString();
    const issues: IssueSnapshot[] = [];
    const missing: string[] = [];
    const unknown: string[] = [];
    const unique = [...new Set(idsOrKeys)];

    for (let start = 0; start < unique.length; start += BULK_SIZE) {
      const batch = unique.slice(start, start + BULK_SIZE);
      const body = (await this.request({
        method: 'POST',
        path: '/rest/api/3/issue/bulkfetch',
        body: { issueIdsOrKeys: batch, fields },
      })) as Record<string, unknown>;
      if (!body || !Array.isArray(body.issues)) {
        throw unexpected();
      }
      const found = body.issues
        .map((raw) => toSnapshot(raw, fetchedAt, sprintField))
        .filter((issue): issue is IssueSnapshot => Boolean(issue));
      issues.push(...found);
      const seen = new Set(found.flatMap((issue) => [issue.id, issue.key.toUpperCase()]));
      const notReturned = batch.filter((id) => !seen.has(id.toUpperCase()));
      // Only an explicit error list confirms that issues are missing or not accessible.
      const confirmed = Array.isArray(body.issueErrors) && body.issueErrors.length > 0;
      (confirmed ? missing : unknown).push(...notReturned);
    }
    return { issues, missing, unknown };
  }

  /**
   * Reads the change histories of issues, oldest first.
   * The result is cut after a page limit, so an issue with a very long history
   * may miss its newest entries; callers then fall back to snapshot differences.
   *
   * @returns Histories by issue ID, and whether all pages were read.
   */
  async changelogs(
    issueIds: string[]
  ): Promise<{ histories: Map<string, ChangeHistory[]>; complete: boolean }> {
    const histories = new Map<string, ChangeHistory[]>();
    const unique = [...new Set(issueIds)];
    let complete = true;
    for (let start = 0; start < unique.length; start += CHANGELOG_BATCH) {
      let nextPageToken: string | undefined;
      let pages = 0;
      do {
        const body = (await this.request({
          method: 'POST',
          path: '/rest/api/3/changelog/bulkfetch',
          body: {
            issueIdsOrKeys: unique.slice(start, start + CHANGELOG_BATCH),
            maxResults: CHANGELOG_PAGE,
            ...(nextPageToken ? { nextPageToken } : {}),
          },
        })) as Record<string, unknown>;
        if (!body || !Array.isArray(body.issueChangeLogs)) {
          throw unexpected();
        }
        for (const log of body.issueChangeLogs as Array<Record<string, unknown>>) {
          const issueId = typeof log.issueId === 'string' ? log.issueId : undefined;
          if (!issueId || !Array.isArray(log.changeHistories)) {
            continue;
          }
          const list = histories.get(issueId) ?? [];
          list.push(
            ...(log.changeHistories as unknown[])
              .map(toHistory)
              .filter((item): item is ChangeHistory => Boolean(item))
          );
          histories.set(issueId, list);
        }
        nextPageToken = typeof body.nextPageToken === 'string' ? body.nextPageToken : undefined;
        pages++;
      } while (nextPageToken && pages < CHANGELOG_MAX_PAGES);
      if (nextPageToken) {
        complete = false;
      }
    }
    return { histories, complete };
  }

  /** Reads the description and the latest comments of one issue. */
  async content(issueId: string): Promise<IssueContent> {
    const issue = (await this.request({
      method: 'GET',
      path: `/rest/api/3/issue/${encodeURIComponent(issueId)}`,
      query: { fields: 'description' },
    })) as Record<string, unknown>;
    const comments = (await this.request({
      method: 'GET',
      path: `/rest/api/3/issue/${encodeURIComponent(issueId)}/comment`,
      query: { orderBy: '-created', maxResults: String(COMMENT_LIMIT) },
    })) as Record<string, unknown>;
    const fields = (issue?.fields ?? {}) as Record<string, unknown>;
    return {
      description: adfToBlocks(fields.description),
      comments: toComments(comments).reverse(),
      commentTotal:
        typeof comments?.total === 'number' ? comments.total : toComments(comments).length,
    };
  }

  /**
   * Reads the latest comments of one issue as text, newest first. Comments are
   * not in the change history, so Notifications reads them separately. They
   * are optional, so HTTP 429 fails at once instead of waiting for retries.
   */
  async recentComments(issueId: string): Promise<CommentNote[]> {
    const comments = await this.request(
      {
        method: 'GET',
        path: `/rest/api/3/issue/${encodeURIComponent(issueId)}/comment`,
        query: { orderBy: '-created', maxResults: String(RECENT_COMMENT_LIMIT) },
      },
      0
    );
    return toCommentNotes(comments);
  }
}
