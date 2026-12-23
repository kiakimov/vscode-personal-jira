import { describe, expect, it } from 'vitest';
import {
  PersonalOperationError,
  SCHEMA_VERSION,
  addIssues,
  createContainer,
  deleteContainer,
  deleteTag,
  diffStep,
  emptyDoc,
  membershipsOf,
  migrate,
  moveContainer,
  moveIssues,
  placementCount,
  removeIssues,
  renameTag,
  reorderIssues,
  revertStep,
  setMeta,
  setNoteTag,
  type PersonalDoc,
} from '../../core/personal';

function order(doc: PersonalDoc, containerId: string): string[] {
  return membershipsOf(doc, containerId).map((membership) => membership.issueId);
}

function setup() {
  const doc = emptyDoc();
  const work = createContainer(doc, { kind: 'folder', name: 'Work', parentId: null });
  const today = createContainer(doc, { kind: 'list', name: 'Today', parentId: work });
  const waiting = createContainer(doc, { kind: 'list', name: 'Waiting', parentId: work });
  const later = createContainer(doc, { kind: 'list', name: 'Later', parentId: work });
  const payments = createContainer(doc, { kind: 'list', name: 'Payments', parentId: null });
  return { doc, work, today, waiting, later, payments };
}

describe('containers', () => {
  it('refuses cycles in the tree', () => {
    const { doc, work } = setup();
    const inner = createContainer(doc, { kind: 'folder', name: 'Inner', parentId: work });
    expect(() => moveContainer(doc, work, inner, null)).toThrow(PersonalOperationError);
    expect(() => moveContainer(doc, work, work, null)).toThrow(PersonalOperationError);
  });

  it('refuses containers inside a list', () => {
    const { doc, today } = setup();
    expect(() => createContainer(doc, { kind: 'list', name: 'X', parentId: today })).toThrow(
      PersonalOperationError
    );
  });

  it('keeps manual order of siblings', () => {
    const { doc, work, today, waiting, later } = setup();
    moveContainer(doc, later, work, today);
    const names = doc.containers
      .filter((item) => item.parentId === work)
      .sort((a, b) => a.order - b.order)
      .map((item) => item.id);
    expect(names).toEqual([later, today, waiting]);
  });

  it('deletes a folder with its lists and can move the contents', () => {
    const { doc, work, today, waiting, payments } = setup();
    addIssues(doc, today, ['1', '2'], null);
    addIssues(doc, waiting, ['2', '3'], null);
    addIssues(doc, payments, ['1'], null);
    expect(placementCount(doc, work)).toBe(4);

    deleteContainer(doc, work, payments);

    expect(doc.containers.map((item) => item.name)).toEqual(['Payments']);
    expect(order(doc, payments)).toEqual(['1', '2', '3']);
  });

  it('refuses manual placement in a smart list', () => {
    const doc = emptyDoc();
    const smart = createContainer(doc, {
      kind: 'smart',
      name: 'Hot',
      parentId: null,
      jql: 'project = ALPHA',
    });
    expect(() => addIssues(doc, smart, ['1'], null)).toThrow(/smart list/);
  });
});

describe('placements', () => {
  it('does not duplicate a repeated add', () => {
    const { doc, today } = setup();
    addIssues(doc, today, ['1', '2'], null);
    addIssues(doc, today, ['2', '1', '3'], null);
    expect(order(doc, today)).toEqual(['1', '2', '3']);
  });

  it('reorders inside one list and keeps hidden issues in place', () => {
    const { doc, today } = setup();
    addIssues(doc, today, ['a', 'b', 'c', 'd'], null);
    // "c" is hidden by a filter; the user drags "d" before "b" in the visible list a, b, d.
    reorderIssues(doc, today, ['d'], 'b');
    expect(order(doc, today)).toEqual(['a', 'd', 'b', 'c']);
    reorderIssues(doc, today, ['a'], null);
    expect(order(doc, today)).toEqual(['d', 'b', 'c', 'a']);
  });

  it('moves one placement and keeps the other placements', () => {
    const { doc, today, waiting, payments } = setup();
    addIssues(doc, today, ['x', 'y'], null);
    addIssues(doc, payments, ['p', 'x'], null);

    moveIssues(doc, today, waiting, ['x'], null);

    expect(order(doc, today)).toEqual(['y']);
    expect(order(doc, waiting)).toEqual(['x']);
    expect(order(doc, payments)).toEqual(['p', 'x']);
  });

  it('keeps the single target card when the target already has the issue', () => {
    const { doc, today, waiting } = setup();
    addIssues(doc, today, ['x'], null);
    addIssues(doc, waiting, ['w', 'x'], null);
    moveIssues(doc, today, waiting, ['x'], 'w');
    expect(order(doc, today)).toEqual([]);
    expect(order(doc, waiting)).toEqual(['w', 'x']);
  });

  it('removes only the chosen placement', () => {
    const { doc, today, payments } = setup();
    addIssues(doc, today, ['x'], null);
    addIssues(doc, payments, ['x'], null);
    setMeta(doc, ['x'], { personalPriority: 'P0' });
    removeIssues(doc, today, ['x']);
    expect(order(doc, payments)).toEqual(['x']);
    expect(doc.meta.x.personalPriority).toBe('P0');
  });

  it('renumbers when positions get too close', () => {
    const { doc, today } = setup();
    addIssues(doc, today, ['a', 'b'], null);
    for (let index = 0; index < 80; index++) {
      addIssues(doc, today, [`n${index}`], 'b');
    }
    const ids = order(doc, today);
    expect(ids[0]).toBe('a');
    expect(ids.at(-1)).toBe('b');
    expect(new Set(ids).size).toBe(82);
  });
});

describe('undo', () => {
  it('reverts a move and keeps unrelated changes from another window', () => {
    const { doc, today, waiting, payments } = setup();
    addIssues(doc, today, ['x', 'y'], null);
    const before = structuredClone(doc);
    moveIssues(doc, today, waiting, ['x'], null);
    const step = diffStep('Move', before, doc);

    // Another window adds an issue to Payments meanwhile.
    addIssues(doc, payments, ['z'], null);
    revertStep(doc, step);

    expect(order(doc, today)).toEqual(['x', 'y']);
    expect(order(doc, waiting)).toEqual([]);
    expect(order(doc, payments)).toEqual(['z']);
  });

  it('restores a deleted list with its placements', () => {
    const { doc, today } = setup();
    addIssues(doc, today, ['x'], null);
    const before = structuredClone(doc);
    deleteContainer(doc, today);
    revertStep(doc, diffStep('Delete', before, doc));
    expect(order(doc, today)).toEqual(['x']);
  });
});

describe('personal data', () => {
  it('clears fields with null and drops empty records', () => {
    const doc = emptyDoc();
    setMeta(doc, ['1'], { personalPriority: 'P1', tags: ['a', ' a ', 'b'] });
    expect(doc.meta['1']).toEqual({ personalPriority: 'P1', tags: ['a', 'b'] });
    setMeta(doc, ['1'], { personalPriority: null, tags: [] });
    expect(doc.meta['1']).toBeUndefined();
  });

  it('renames, deletes and marks note tags', () => {
    const doc = emptyDoc();
    setMeta(doc, ['1'], { tags: ['old', 'keep'] });
    setMeta(doc, ['2'], { tags: ['old'] });
    setNoteTag(doc, 'old', true);
    renameTag(doc, 'old', 'new');
    expect(doc.meta['1'].tags).toEqual(['new', 'keep']);
    expect(doc.settings.noteTags).toEqual(['new']);
    deleteTag(doc, 'new');
    expect(doc.meta['1'].tags).toEqual(['keep']);
    expect(doc.meta['2']).toBeUndefined();
    expect(doc.settings.noteTags).toEqual([]);
  });
});

describe('schema', () => {
  it('migrates a partial document', () => {
    const doc = migrate({ revision: 3, containers: [] });
    expect(doc.schemaVersion).toBe(SCHEMA_VERSION);
    expect(doc.settings.noteTags).toEqual([]);
    expect(doc.revision).toBe(3);
  });

  it('refuses data from a newer version instead of overwriting it', () => {
    expect(() => migrate({ schemaVersion: SCHEMA_VERSION + 1 })).toThrow(/newer version/);
  });
});
