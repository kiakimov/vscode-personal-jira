/**
 * Interpretation of the "Search Jira" input.
 */

/** Parsed search input. */
export type ParsedQuery =
  | { kind: 'keys'; keys: string[] }
  | { kind: 'jql'; jql: string }
  | { kind: 'error'; message: string };

/** Issue key pattern, for example ABC-123. */
const KEY_PATTERN = /^[A-Z][A-Z0-9_]+-\d+$/i;

/**
 * Unambiguous JQL syntax: comparison operators, `in (…)`, `is empty|null` and
 * `order by`. Plain words like "in" or "is" alone stay a text search.
 */
const JQL_HINT =
  /(\s(=|!=|~|!~|>=|<=|>|<)\s)|(\s(not\s+)?in\s*\()|(\sis\s+(not\s+)?(empty|null)\b)|\border\s+by\b/i;

/** Escapes a value for a JQL string literal. */
export function jqlString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * Extracts an issue key from a Jira link.
 * Links to other hosts are refused, so a pasted link cannot send an
 * authorized request to another domain.
 */
export function keyFromLink(input: string, siteUrl: string): string | 'foreign' | undefined {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return undefined;
  }
  if (url.origin !== new URL(siteUrl).origin) {
    return 'foreign';
  }
  const browse = url.pathname.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)/i);
  const selected = url.searchParams.get('selectedIssue');
  const key = browse?.[1] ?? selected ?? undefined;
  return key && KEY_PATTERN.test(key) ? key.toUpperCase() : undefined;
}

/**
 * Parses the search input.
 *
 * - One or more issue keys separated by spaces or commas → fetch by key.
 * - A link to the configured site → fetch by key.
 * - `jql:` prefix or JQL operators → JQL as typed.
 * - Anything else → text search.
 */
export function parseQuery(input: string, siteUrl: string): ParsedQuery {
  const query = input.trim();
  if (!query) {
    return { kind: 'error', message: 'Enter a key, a link, text or JQL.' };
  }

  if (/^https?:\/\//i.test(query)) {
    const key = keyFromLink(query, siteUrl);
    if (key === 'foreign') {
      return {
        kind: 'error',
        message: 'The link points to another site. Only links to the signed-in Jira site work.',
      };
    }
    if (!key) {
      return { kind: 'error', message: 'The link does not contain an issue key.' };
    }
    return { kind: 'keys', keys: [key] };
  }

  if (/^jql:/i.test(query)) {
    const jql = query.slice(4).trim();
    return jql ? { kind: 'jql', jql } : { kind: 'error', message: 'Enter JQL after "jql:".' };
  }

  const parts = query.split(/[\s,]+/).filter(Boolean);
  if (parts.every((part) => KEY_PATTERN.test(part))) {
    return { kind: 'keys', keys: parts.map((part) => part.toUpperCase()) };
  }

  if (JQL_HINT.test(` ${query} `)) {
    return { kind: 'jql', jql: query };
  }

  return { kind: 'jql', jql: `text ~ ${jqlString(query)} ORDER BY updated DESC` };
}
