/**
 * HTTP transport for Jira Cloud with a read-only allowlist.
 *
 * Every request passes `assertReadOnlyRequest` before it leaves the process.
 * The allowlist names each permitted method and path. Unknown operations,
 * including transitions, rank, edit, create and comment writes, are refused.
 */

/** One allowed Jira operation. */
interface AllowedOperation {
  /** HTTP method. */
  method: 'GET' | 'POST';
  /** Path pattern without the query string. */
  path: RegExp;
  /** Why this operation is safe. */
  purpose: string;
}

/** Jira Cloud operations the extension may call. All of them only read data. */
export const ALLOWED_OPERATIONS: readonly AllowedOperation[] = [
  { method: 'GET', path: /^\/rest\/api\/3\/myself$/, purpose: 'Read the signed-in user' },
  { method: 'GET', path: /^\/rest\/api\/3\/field$/, purpose: 'Find the sprint field' },
  {
    method: 'POST',
    path: /^\/rest\/api\/3\/search\/jql$/,
    purpose: 'Enhanced JQL search; POST carries the query and does not write',
  },
  {
    method: 'POST',
    path: /^\/rest\/api\/3\/issue\/bulkfetch$/,
    purpose: 'Read issues by ID; POST carries the ID list and does not write',
  },
  {
    method: 'POST',
    path: /^\/rest\/api\/3\/changelog\/bulkfetch$/,
    purpose: 'Read change histories by issue ID; POST carries the ID list and does not write',
  },
  { method: 'GET', path: /^\/rest\/api\/3\/issue\/[A-Za-z0-9-]+$/, purpose: 'Read one issue' },
  {
    method: 'GET',
    path: /^\/rest\/api\/3\/issue\/[A-Za-z0-9-]+\/comment$/,
    purpose: 'Read issue comments',
  },
];

/** Error for a request that the read-only policy refuses. */
export class ForbiddenOperationError extends Error {
  constructor(method: string, path: string) {
    super(`Jira operation is not allowed: ${method} ${path}`);
    this.name = 'ForbiddenOperationError';
  }
}

/** Refuses any request that is not on the read-only allowlist. */
export function assertReadOnlyRequest(method: string, path: string): void {
  const upper = method.toUpperCase();
  const allowed = ALLOWED_OPERATIONS.some(
    (operation) => operation.method === upper && operation.path.test(path)
  );
  if (!allowed) {
    throw new ForbiddenOperationError(upper, path);
  }
}

/** Request accepted by a transport. */
export interface JiraRequest {
  /** HTTP method. */
  method: 'GET' | 'POST';
  /** API path that starts with /rest/. */
  path: string;
  /** Query parameters. */
  query?: Record<string, string>;
  /** JSON body. */
  body?: unknown;
}

/** Response returned by a transport. */
export interface JiraResponse {
  /** HTTP status code. */
  status: number;
  /** Response headers with lower-case names. */
  headers: Record<string, string>;
  /** Parsed JSON body, or undefined. */
  body: unknown;
}

/** Sends one HTTP request. Tests replace it with a fake. */
export type JiraTransport = (request: JiraRequest) => Promise<JiraResponse>;

/** Jira site and credentials. */
export interface JiraCredentials {
  /** Normalized site origin, for example https://example.atlassian.net. */
  siteUrl: string;
  /** Atlassian account email. */
  email: string;
  /** API token. It is never logged. */
  token: string;
}

/**
 * Normalizes a site URL to its HTTPS origin.
 * Returns undefined for anything that is not a plain HTTPS origin.
 */
export function normalizeSiteUrl(input: string): string | undefined {
  const trimmed = input.trim();
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) {
      return undefined;
    }
    return url.origin;
  } catch {
    return undefined;
  }
}

/** Default request timeout in milliseconds. */
const REQUEST_TIMEOUT_MS = 30_000;

/**
 * Creates the production transport based on `fetch`.
 * The guard runs here too, so a transport cannot be used to bypass it.
 */
export function createFetchTransport(credentials: JiraCredentials): JiraTransport {
  const authorization = `Basic ${Buffer.from(`${credentials.email}:${credentials.token}`).toString('base64')}`;
  return async (request) => {
    assertReadOnlyRequest(request.method, request.path);
    const url = new URL(request.path, credentials.siteUrl);
    for (const [name, value] of Object.entries(request.query ?? {})) {
      url.searchParams.set(name, value);
    }
    if (url.origin !== credentials.siteUrl) {
      throw new Error('Jira request must stay on the configured site');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: request.method,
        headers: {
          Authorization: authorization,
          Accept: 'application/json',
          ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        redirect: 'error',
        signal: controller.signal,
      });
      const headers: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        headers[name.toLowerCase()] = value;
      });
      const text = await response.text();
      let body: unknown;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        body = undefined;
      }
      return { status: response.status, headers, body };
    } finally {
      clearTimeout(timer);
    }
  };
}
