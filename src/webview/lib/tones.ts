/**
 * Visual weight of priorities and issue types. Important values get a theme
 * color (see the tone classes in styles.css); low values keep the text color.
 * Personal priorities have their own colors in PersonalBadge.svelte.
 */

/** Weight of a priority. */
export type PriorityTone = 'critical' | 'high' | 'medium';

/** Kind of an issue type that is colored. */
export type TypeTone = 'bug' | 'task' | 'subtask';

/** Jira priority names in lower case. Low ones (low, lowest, minor, trivial) are not listed. */
const JIRA_TONES: Record<string, PriorityTone> = {
  highest: 'critical',
  blocker: 'critical',
  critical: 'critical',
  high: 'high',
  major: 'high',
  medium: 'medium',
};

/** Tone of a Jira priority name. */
export function jiraPriorityTone(priority: string | undefined): PriorityTone | undefined {
  return priority ? JIRA_TONES[priority.toLowerCase()] : undefined;
}

/** Tone of an issue type name: "Bug", "Task", "Sub-task" or "Subtask". */
export function issueTypeTone(issueType: string | undefined): TypeTone | undefined {
  switch (issueType?.toLowerCase().replace(/[\s_-]/g, '')) {
    case 'bug':
      return 'bug';
    case 'task':
      return 'task';
    case 'subtask':
      return 'subtask';
    default:
      return undefined;
  }
}

/** CSS class of a tone, or an empty string. */
export function toneClass(tone: string | undefined): string {
  return tone ? `tone-${tone}` : '';
}
