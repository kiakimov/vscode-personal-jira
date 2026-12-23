import { describe, expect, it } from 'vitest';
import {
  issueTypeTone,
  jiraPriorityTone,
  personalPriorityTone,
  toneClass,
} from '../../webview/lib/tones';

describe('tones of priorities and issue types', () => {
  it('colors important Jira priorities but not low ones', () => {
    expect(['Highest', 'Blocker', 'Critical'].map(jiraPriorityTone)).toEqual([
      'critical',
      'critical',
      'critical',
    ]);
    expect(['High', 'major', 'Medium'].map(jiraPriorityTone)).toEqual(['high', 'high', 'medium']);
    expect(['Low', 'Lowest', 'Minor', 'Trivial', undefined].map(jiraPriorityTone)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('colors personal priorities except the lowest', () => {
    expect((['P0', 'P1', 'P2', 'P3', undefined] as const).map(personalPriorityTone)).toEqual([
      'critical',
      'high',
      'medium',
      undefined,
      undefined,
    ]);
  });

  it('tells bugs, tasks and sub-tasks apart', () => {
    expect(['Bug', 'Task', 'Sub-task', 'Subtask', 'sub_task', 'Story'].map(issueTypeTone)).toEqual([
      'bug',
      'task',
      'subtask',
      'subtask',
      'subtask',
      undefined,
    ]);
    expect(toneClass('bug')).toBe('tone-bug');
    expect(toneClass(undefined)).toBe('');
  });
});
