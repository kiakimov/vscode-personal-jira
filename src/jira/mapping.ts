/**
 * Conversion of Jira REST responses to the extension's read-only model.
 */
import type {
  IssueComment,
  IssueSnapshot,
  JiraUser,
  RichBlock,
  RichInline,
  StatusCategory,
} from '../shared/types';

/** Jira fields that list views need. Keep this list short. */
export const LIST_FIELDS = [
  'summary',
  'status',
  'priority',
  'assignee',
  'reporter',
  'issuetype',
  'project',
  'updated',
  'created',
  'duedate',
];

/** Loose JSON object. */
type Json = Record<string, unknown>;

function asObject(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function toUser(value: unknown): JiraUser | undefined {
  const user = asObject(value);
  const displayName = asString(user?.displayName);
  if (!user || !displayName) {
    return undefined;
  }
  return { accountId: asString(user.accountId), displayName };
}

function toStatusCategory(value: unknown): StatusCategory {
  const key = asString(asObject(value)?.key);
  return key === 'new' || key === 'indeterminate' || key === 'done' ? key : 'unknown';
}

/** Reads sprint names from the sprint custom field value. */
function toSprints(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const names = value
    .map((sprint) => asString(asObject(sprint)?.name))
    .filter((name): name is string => Boolean(name));
  return names.length ? names : undefined;
}

/**
 * Maps one Jira issue to a snapshot.
 *
 * @param raw         Issue object from search or bulk fetch.
 * @param fetchedAt   Fetch time.
 * @param sprintField Sprint custom field ID, if known.
 */
export function toSnapshot(
  raw: unknown,
  fetchedAt: string,
  sprintField?: string
): IssueSnapshot | undefined {
  const issue = asObject(raw);
  const id = asString(issue?.id);
  const key = asString(issue?.key);
  if (!issue || !id || !key) {
    return undefined;
  }
  const fields = asObject(issue.fields) ?? {};
  const status = asObject(fields.status);
  const project = asObject(fields.project);
  return {
    id,
    key,
    summary: asString(fields.summary) ?? '',
    status: asString(status?.name) ?? 'Unknown',
    statusCategory: toStatusCategory(status?.statusCategory),
    priority: asString(asObject(fields.priority)?.name),
    assignee: toUser(fields.assignee),
    reporter: toUser(fields.reporter),
    issueType: asString(asObject(fields.issuetype)?.name),
    projectKey: asString(project?.key),
    projectName: asString(project?.name),
    updated: asString(fields.updated),
    created: asString(fields.created),
    dueDate: asString(fields.duedate),
    sprints: sprintField ? toSprints(fields[sprintField]) : undefined,
    fetchedAt,
  };
}

/** Allowed link schemes in rich text. */
export function isSafeHref(href: string): boolean {
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:';
  } catch {
    return false;
  }
}

/** Text marks that the UI renders. */
const MARKS: Record<string, 'strong' | 'em' | 'code' | 'strike' | 'underline'> = {
  strong: 'strong',
  em: 'em',
  code: 'code',
  strike: 'strike',
  underline: 'underline',
};

/** Plain text of an ADF subtree, for unsupported nodes. */
function plainText(node: unknown): string {
  const object = asObject(node);
  if (!object) {
    return '';
  }
  if (object.type === 'text') {
    return asString(object.text) ?? '';
  }
  const attrs = asObject(object.attrs);
  const fallback =
    asString(attrs?.text) ?? asString(attrs?.shortName) ?? asString(attrs?.url) ?? '';
  const content = Array.isArray(object.content) ? object.content.map(plainText).join('') : '';
  return content || fallback;
}

function toInlines(content: unknown): RichInline[] {
  if (!Array.isArray(content)) {
    return [];
  }
  const result: RichInline[] = [];
  for (const node of content) {
    const object = asObject(node);
    if (!object) {
      continue;
    }
    const attrs = asObject(object.attrs);
    switch (object.type) {
      case 'text': {
        const text = asString(object.text) ?? '';
        const marks = Array.isArray(object.marks) ? object.marks.map(asObject) : [];
        const link = marks.find((mark) => mark?.type === 'link');
        const href = asString(asObject(link?.attrs)?.href);
        if (href && isSafeHref(href)) {
          result.push({ type: 'link', text, href });
          break;
        }
        const names = marks
          .map((mark) => MARKS[asString(mark?.type) ?? ''])
          .filter((mark): mark is NonNullable<typeof mark> => Boolean(mark));
        result.push(names.length ? { type: 'text', text, marks: names } : { type: 'text', text });
        break;
      }
      case 'hardBreak':
        result.push({ type: 'break' });
        break;
      case 'mention':
        result.push({ type: 'mention', text: asString(attrs?.text) ?? '@user' });
        break;
      case 'inlineCard': {
        const url = asString(attrs?.url);
        if (url && isSafeHref(url)) {
          result.push({ type: 'link', text: url, href: url });
        }
        break;
      }
      case 'emoji':
        result.push({
          type: 'text',
          text: asString(attrs?.text) ?? asString(attrs?.shortName) ?? '',
        });
        break;
      default: {
        const text = plainText(object);
        if (text) {
          result.push({ type: 'text', text });
        }
      }
    }
  }
  return result;
}

function toBlocks(content: unknown, depth = 0): RichBlock[] {
  if (!Array.isArray(content) || depth > 20) {
    return [];
  }
  const blocks: RichBlock[] = [];
  for (const node of content) {
    const object = asObject(node);
    if (!object) {
      continue;
    }
    switch (object.type) {
      case 'paragraph':
        blocks.push({ type: 'paragraph', content: toInlines(object.content) });
        break;
      case 'heading': {
        const level = Number(asObject(object.attrs)?.level) || 3;
        blocks.push({
          type: 'heading',
          level: Math.min(Math.max(level, 1), 6),
          content: toInlines(object.content),
        });
        break;
      }
      case 'bulletList':
      case 'orderedList': {
        const items = Array.isArray(object.content)
          ? object.content.map((item) => toBlocks(asObject(item)?.content, depth + 1))
          : [];
        blocks.push({ type: 'list', ordered: object.type === 'orderedList', items });
        break;
      }
      case 'codeBlock':
        blocks.push({ type: 'code', text: plainText(object) });
        break;
      case 'blockquote':
      case 'panel':
        blocks.push({ type: 'quote', content: toBlocks(object.content, depth + 1) });
        break;
      case 'rule':
        blocks.push({ type: 'rule' });
        break;
      default: {
        const text = plainText(object);
        if (text) {
          blocks.push({ type: 'unsupported', text });
        }
      }
    }
  }
  return blocks;
}

/** Converts an Atlassian Document Format value to safe display blocks. */
export function adfToBlocks(document: unknown): RichBlock[] {
  if (typeof document === 'string') {
    return document ? [{ type: 'paragraph', content: [{ type: 'text', text: document }] }] : [];
  }
  return toBlocks(asObject(document)?.content);
}

/** A comment as text, to explain a change of an issue in Notifications. */
export interface CommentNote {
  /** Comment ID. */
  id: string;
  /** Creation time (ISO 8601). */
  created: string;
  /** Author account ID. */
  authorId?: string;
  /** Author display name. */
  author?: string;
  /** Text with mentions such as "@Bob", blocks separated by spaces. */
  text: string;
  /** Text without mentions, to compare with a field that an automation rule filled. */
  bare: string;
}

/**
 * ADF nodes whose children are separate blocks of text. Paragraphs, headings
 * and code hold inline text, which is joined without spaces.
 */
const TEXT_BLOCKS = new Set([
  'doc',
  'bulletList',
  'orderedList',
  'listItem',
  'blockquote',
  'panel',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
]);

/** Text of an ADF subtree with spaces between blocks; mentions are kept or dropped. */
function adfText(node: unknown, mentions: boolean): string {
  const object = asObject(node);
  if (!object) {
    return '';
  }
  if (object.type === 'text') {
    return asString(object.text) ?? '';
  }
  const attrs = asObject(object.attrs);
  if (object.type === 'mention') {
    return mentions ? (asString(attrs?.text) ?? '@user') : ' ';
  }
  if (object.type === 'hardBreak') {
    return ' ';
  }
  const separator = TEXT_BLOCKS.has(asString(object.type) ?? '') ? ' ' : '';
  const content = Array.isArray(object.content)
    ? object.content.map((child) => adfText(child, mentions)).join(separator)
    : '';
  return (
    content || (asString(attrs?.text) ?? asString(attrs?.shortName) ?? asString(attrs?.url) ?? '')
  );
}

/** Maps Jira comment objects to comment texts, in the order Jira returned them. */
export function toCommentNotes(raw: unknown): CommentNote[] {
  const comments = asObject(raw)?.comments;
  if (!Array.isArray(comments)) {
    return [];
  }
  return comments.flatMap((value) => {
    const comment = asObject(value);
    const id = asString(comment?.id);
    const created = asString(comment?.created);
    if (!comment || !id || !created) {
      return [];
    }
    const author = toUser(comment.author);
    // The account ID decides whether the comment is your own, also without a name.
    const authorId = asString(asObject(comment.author)?.accountId);
    const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
    // Comments of older API versions are wiki text.
    const body = comment.body;
    return [
      {
        id,
        created,
        ...(authorId ? { authorId } : {}),
        ...(author ? { author: author.displayName } : {}),
        text: flat(typeof body === 'string' ? body : adfText(body, true)),
        bare: flat(typeof body === 'string' ? body : adfText(body, false)),
      },
    ];
  });
}

/** Maps Jira comment objects to display comments. */
export function toComments(raw: unknown): IssueComment[] {
  const comments = asObject(raw)?.comments;
  if (!Array.isArray(comments)) {
    return [];
  }
  return comments
    .map(asObject)
    .filter((comment): comment is Json => Boolean(comment))
    .map((comment) => ({
      id: asString(comment.id) ?? '',
      author: toUser(comment.author)?.displayName,
      created: asString(comment.created),
      body: adfToBlocks(comment.body),
    }));
}
