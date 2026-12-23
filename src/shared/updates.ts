/**
 * Text of issue changes for the "Updated" collection.
 */
import type { IssueChange, IssueUpdate } from './types';

/** Field names that Jira reports in lower case, shown with a capital letter. */
function fieldLabel(field: string): string {
  return field ? field.charAt(0).toUpperCase() + field.slice(1) : 'Change';
}

/**
 * One line for a change, for example "Status: To Do → In Progress".
 * Events without values, such as "New in Assigned to me", stay as they are.
 */
export function describeChange(change: IssueChange): string {
  const label = fieldLabel(change.field);
  if (change.from === undefined && change.to === undefined) {
    return label;
  }
  const from = change.from || '—';
  const to = change.to || '—';
  return `${label}: ${from} → ${to}`;
}

/** Author text, "you" for changes of the signed-in user. */
export function describeAuthor(change: IssueChange): string | undefined {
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
