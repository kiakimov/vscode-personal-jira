/**
 * Text of issue changes for the "Notifications" collection.
 */
import type { IssueChange, IssueUpdate } from './types';

/** ID prefix of a comment event; the rest of the ID is the Jira comment ID. */
export const COMMENT_EVENT_PREFIX = 'm:';

/** Combined length of the old and the new value above which only the new value is shown. */
const LONG_VALUES = 80;

/** Field names that Jira reports in lower case, shown with a capital letter. */
function fieldLabel(field: string): string {
  return field ? field.charAt(0).toUpperCase() + field.slice(1) : 'Change';
}

/** True for a comment of someone else, which names its author in the text. */
function isComment(change: IssueChange): boolean {
  return change.id.startsWith(COMMENT_EVENT_PREFIX);
}

/**
 * One line for a change, for example "Status: To Do → In Progress" or
 * "Comment by Bob: noted". Long texts show only the new value, so it is not
 * cut off behind the old one. Events without values, such as "New in Inbox",
 * stay as they are.
 */
export function describeChange(change: IssueChange): string {
  if (isComment(change)) {
    return `Comment by ${change.author ?? 'someone'}: ${change.to ?? ''}`;
  }
  const label = fieldLabel(change.field);
  if (change.from === undefined && change.to === undefined) {
    return label;
  }
  const from = change.from || '—';
  const to = change.to || '—';
  // A cleared field keeps its old value, so the line still tells what was removed.
  const length = (change.from ?? '').length + (change.to ?? '').length;
  return length > LONG_VALUES && change.to ? `${label}: ${to}` : `${label}: ${from} → ${to}`;
}

/** Author text, "you" for changes of the signed-in user. A comment names its author itself. */
export function describeAuthor(change: IssueChange): string | undefined {
  if (isComment(change)) {
    return undefined;
  }
  return change.byMe ? 'you' : change.author;
}

/** Short summary of an update: the newest change and the number of others. */
export function summarizeUpdate(update: IssueUpdate): string {
  const newest = update.changes[update.changes.length - 1];
  if (!newest) {
    return 'Changed';
  }
  const others = update.changes.length - 1;
  return others > 0 ? `${describeChange(newest)} (+${others} more)` : describeChange(newest);
}
