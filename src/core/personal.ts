/**
 * Personal organization document and its operations.
 *
 * Operations are pure functions on a document. The store applies them to the
 * latest version on disk, so parallel changes from two windows do not
 * overwrite each other.
 */
import { randomUUID } from 'node:crypto';
import {
  defaultViewState,
  type Container,
  type ContainerKind,
  type FilterState,
  type Membership,
  type PersonalMeta,
  type ViewState,
} from '../shared/types';

/** Current schema version of the personal document. */
export const SCHEMA_VERSION = 1;

/** Default JQL of the "Assigned to me" and "Inbox" collections. */
export const DEFAULT_INBOX_JQL =
  'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC';

/** Personal settings stored with the organization data. */
export interface PersonalSettings {
  /** JQL of the "Assigned to me" collection. */
  inboxJql: string;
  /** Tags marked "not for grouping". They work as short notes. */
  noteTags: string[];
}

/** All personal data of one Jira site and account. */
export interface PersonalDoc {
  /** Schema version for migrations. */
  schemaVersion: number;
  /** Incremented on every saved change. */
  revision: number;
  /** Folders, lists and smart lists. */
  containers: Container[];
  /** Manual placements. A container and an issue form a unique pair. */
  memberships: Membership[];
  /** Personal data by Jira issue ID. */
  meta: Record<string, PersonalMeta>;
  /** Saved view settings by collection ID. */
  views: Record<string, ViewState>;
  /** Personal settings. */
  settings: PersonalSettings;
}

/** Creates an empty document. */
export function emptyDoc(): PersonalDoc {
  return {
    schemaVersion: SCHEMA_VERSION,
    revision: 0,
    containers: [],
    memberships: [],
    meta: {},
    views: {},
    settings: { inboxJql: DEFAULT_INBOX_JQL, noteTags: [] },
  };
}

/** Error for an operation that the model refuses. */
export class PersonalOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PersonalOperationError';
  }
}

/** Finds a container or throws. */
export function getContainer(doc: PersonalDoc, id: string): Container {
  const container = doc.containers.find((item) => item.id === id);
  if (!container) {
    throw new PersonalOperationError('The folder or list no longer exists.');
  }
  return container;
}

/** IDs of a container and all its descendants. */
export function subtreeIds(doc: PersonalDoc, id: string): string[] {
  const result = [id];
  const seen = new Set(result);
  for (let index = 0; index < result.length; index++) {
    for (const child of doc.containers) {
      if (child.parentId === result[index] && !seen.has(child.id)) {
        seen.add(child.id);
        result.push(child.id);
      }
    }
  }
  return result;
}

/**
 * Checks the container tree: every parent exists and is a folder, smart lists
 * stay at the root, and there are no cycles.
 */
export function assertValidTree(doc: PersonalDoc): void {
  const byId = new Map(doc.containers.map((container) => [container.id, container]));
  for (const container of doc.containers) {
    if (container.kind === 'smart' && container.parentId !== null) {
      throw new PersonalOperationError('Smart lists stay in the Smart lists section.');
    }
    const seen = new Set<string>([container.id]);
    let parentId = container.parentId;
    while (parentId !== null) {
      const parent = byId.get(parentId);
      if (!parent || parent.kind !== 'folder' || seen.has(parentId)) {
        throw new PersonalOperationError('The folder structure changed in another window.');
      }
      seen.add(parentId);
      parentId = parent.parentId;
    }
  }
}

/** Children of a parent in manual order. */
export function childrenOf(doc: PersonalDoc, parentId: string | null): Container[] {
  return doc.containers
    .filter((container) => container.parentId === parentId)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/** Path of a container, for example "Work / Today". */
export function containerPath(doc: PersonalDoc, id: string): string {
  const names: string[] = [];
  const seen = new Set<string>();
  let current = doc.containers.find((container) => container.id === id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    names.unshift(current.name);
    const parentId: string | null = current.parentId;
    current = parentId ? doc.containers.find((container) => container.id === parentId) : undefined;
  }
  return names.join(' / ');
}

/** Memberships of one container in manual order. */
export function membershipsOf(doc: PersonalDoc, containerId: string): Membership[] {
  return doc.memberships
    .filter((membership) => membership.containerId === containerId)
    .sort((a, b) => a.position - b.position);
}

/** Sort order for a new container among its siblings. */
function nextOrder(doc: PersonalDoc, parentId: string | null): number {
  const siblings = childrenOf(doc, parentId);
  return siblings.length ? siblings[siblings.length - 1].order + 1 : 0;
}

/** Checks that a container can hold other containers. */
function assertFolderParent(doc: PersonalDoc, parentId: string | null): void {
  if (parentId !== null && getContainer(doc, parentId).kind !== 'folder') {
    throw new PersonalOperationError('Only folders can contain other folders and lists.');
  }
}

/** Creates a folder, list or smart list. Returns its ID. */
export function createContainer(
  doc: PersonalDoc,
  input: { kind: ContainerKind; name: string; parentId: string | null; jql?: string }
): string {
  const name = input.name.trim();
  if (!name) {
    throw new PersonalOperationError('Enter a name.');
  }
  const parentId = input.kind === 'smart' ? null : input.parentId;
  assertFolderParent(doc, parentId);
  const id = randomUUID();
  doc.containers.push({
    id,
    parentId,
    kind: input.kind,
    name,
    order: nextOrder(doc, parentId),
    ...(input.kind === 'smart' ? { jql: input.jql?.trim() ?? '' } : {}),
  });
  return id;
}

/** Renames a container. */
export function renameContainer(doc: PersonalDoc, id: string, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new PersonalOperationError('Enter a name.');
  }
  getContainer(doc, id).name = trimmed;
}

/** Changes the JQL and local conditions of a smart list. */
export function updateSmartList(
  doc: PersonalDoc,
  id: string,
  patch: Pick<Container, 'jql' | 'localFilter'>
): void {
  const container = getContainer(doc, id);
  if (container.kind !== 'smart') {
    throw new PersonalOperationError('Only smart lists have a filter.');
  }
  if (patch.jql !== undefined) {
    container.jql = patch.jql.trim();
  }
  if (patch.localFilter !== undefined) {
    container.localFilter = patch.localFilter;
  }
}

/**
 * Moves a container to another parent and position.
 * Refuses moves that would create a cycle.
 *
 * @param beforeId Sibling to insert before, or null for the end.
 */
export function moveContainer(
  doc: PersonalDoc,
  id: string,
  parentId: string | null,
  beforeId: string | null
): void {
  const container = getContainer(doc, id);
  if (container.kind === 'smart' && parentId !== null) {
    throw new PersonalOperationError('Smart lists stay in the Smart lists section.');
  }
  assertFolderParent(doc, parentId);
  if (parentId !== null && subtreeIds(doc, id).includes(parentId)) {
    throw new PersonalOperationError('A folder cannot move into itself or into its own subfolder.');
  }

  container.parentId = parentId;
  const siblings = childrenOf(doc, parentId).filter((item) => item.id !== id);
  const index = beforeId ? siblings.findIndex((item) => item.id === beforeId) : -1;
  siblings.splice(index === -1 ? siblings.length : index, 0, container);
  siblings.forEach((item, order) => {
    item.order = order;
  });
}

/** Contents of a container that a delete confirmation shows to the user. */
export function deletionFingerprint(doc: PersonalDoc, id: string): string {
  const ids = subtreeIds(doc, id).sort();
  const set = new Set(ids);
  const placements = doc.memberships
    .filter((membership) => set.has(membership.containerId))
    .map((membership) => `${membership.containerId}:${membership.issueId}`)
    .sort();
  return JSON.stringify([ids, placements]);
}

/** Number of placements in a container and its descendants. */
export function placementCount(doc: PersonalDoc, id: string): number {
  const ids = new Set(subtreeIds(doc, id));
  return doc.memberships.filter((membership) => ids.has(membership.containerId)).length;
}

/**
 * Deletes a container and its descendants.
 * Jira issues are never deleted.
 *
 * @param moveTo Container that receives the placements, or undefined to drop them.
 */
export function deleteContainer(doc: PersonalDoc, id: string, moveTo?: string): void {
  getContainer(doc, id);
  const ids = new Set(subtreeIds(doc, id));
  if (moveTo !== undefined) {
    const target = getContainer(doc, moveTo);
    if (ids.has(moveTo) || target.kind === 'smart') {
      throw new PersonalOperationError('Choose a folder or list outside the deleted one.');
    }
    const issueIds = doc.memberships
      .filter((membership) => ids.has(membership.containerId))
      .sort((a, b) => a.position - b.position)
      .map((membership) => membership.issueId);
    addIssues(doc, moveTo, issueIds, null);
  }
  doc.memberships = doc.memberships.filter((membership) => !ids.has(membership.containerId));
  doc.containers = doc.containers.filter((container) => !ids.has(container.id));
  for (const collectionId of Object.keys(doc.views)) {
    if (ids.has(collectionId.replace(/^container:/, ''))) {
      delete doc.views[collectionId];
    }
  }
}

/** Checks that issues can be placed in a container. */
function assertManualContainer(doc: PersonalDoc, id: string): void {
  if (getContainer(doc, id).kind === 'smart') {
    throw new PersonalOperationError(
      'A smart list is defined by its filter. Issues cannot be placed in it manually.'
    );
  }
}

/** Renumbers positions when the gaps become too small. */
function renumber(doc: PersonalDoc, containerId: string): void {
  membershipsOf(doc, containerId).forEach((membership, index) => {
    membership.position = index;
  });
}

/**
 * Position for an insert before an issue of the container.
 * The neighbors are computed on the full list, so hidden issues keep their places.
 */
function positionBefore(
  doc: PersonalDoc,
  containerId: string,
  beforeIssueId: string | null,
  excluded: Set<string>
): number {
  let list = membershipsOf(doc, containerId).filter(
    (membership) => !excluded.has(membership.issueId)
  );
  const index = beforeIssueId
    ? list.findIndex((membership) => membership.issueId === beforeIssueId)
    : -1;
  if (index === -1) {
    return list.length ? list[list.length - 1].position + 1 : 0;
  }
  if (index === 0) {
    return list[0].position - 1;
  }
  const gap = list[index].position - list[index - 1].position;
  if (gap < 1e-6) {
    renumber(doc, containerId);
    list = membershipsOf(doc, containerId).filter(
      (membership) => !excluded.has(membership.issueId)
    );
  }
  return (list[index - 1].position + list[index].position) / 2;
}

/** Places issues in order before an issue (or at the end). */
function placeInOrder(
  doc: PersonalDoc,
  containerId: string,
  issueIds: string[],
  beforeIssueId: string | null
): void {
  const moving = new Set(issueIds);
  const before = beforeIssueId && moving.has(beforeIssueId) ? null : beforeIssueId;
  for (const issueId of issueIds) {
    const position = positionBefore(doc, containerId, before, moving);
    const existing = doc.memberships.find(
      (item) => item.containerId === containerId && item.issueId === issueId
    );
    if (existing) {
      existing.position = position;
    } else {
      doc.memberships.push({ containerId, issueId, position });
    }
    moving.delete(issueId);
  }
}

/**
 * Adds placements. An issue that is already in the container keeps its place,
 * so a repeated add never creates a duplicate.
 */
export function addIssues(
  doc: PersonalDoc,
  containerId: string,
  issueIds: string[],
  beforeIssueId: string | null
): void {
  assertManualContainer(doc, containerId);
  const present = new Set(membershipsOf(doc, containerId).map((membership) => membership.issueId));
  const fresh = [...new Set(issueIds)].filter((issueId) => !present.has(issueId));
  placeInOrder(doc, containerId, fresh, beforeIssueId);
}

/** Changes the order of issues inside one container. */
export function reorderIssues(
  doc: PersonalDoc,
  containerId: string,
  issueIds: string[],
  beforeIssueId: string | null
): void {
  assertManualContainer(doc, containerId);
  const present = new Set(membershipsOf(doc, containerId).map((membership) => membership.issueId));
  placeInOrder(
    doc,
    containerId,
    [...new Set(issueIds)].filter((issueId) => present.has(issueId)),
    beforeIssueId
  );
}

/** Removes placements from one container. Other placements stay. */
export function removeIssues(doc: PersonalDoc, containerId: string, issueIds: string[]): void {
  const removed = new Set(issueIds);
  doc.memberships = doc.memberships.filter(
    (membership) => membership.containerId !== containerId || !removed.has(membership.issueId)
  );
}

/**
 * Moves placements from one container to another.
 * If the target already holds an issue, the target placement stays as it is
 * and only the source placement goes away.
 */
export function moveIssues(
  doc: PersonalDoc,
  fromContainerId: string,
  toContainerId: string,
  issueIds: string[],
  beforeIssueId: string | null
): void {
  if (fromContainerId === toContainerId) {
    reorderIssues(doc, toContainerId, issueIds, beforeIssueId);
    return;
  }
  assertManualContainer(doc, toContainerId);
  const source = new Set(
    membershipsOf(doc, fromContainerId).map((membership) => membership.issueId)
  );
  const moving = [...new Set(issueIds)].filter((issueId) => source.has(issueId));
  addIssues(doc, toContainerId, moving, beforeIssueId);
  removeIssues(doc, fromContainerId, moving);
}

/** Personal data patch. `null` clears a field. */
export type MetaPatch = { [K in keyof PersonalMeta]?: PersonalMeta[K] | null };

/** Changes personal data of issues. Empty records are removed. */
export function setMeta(doc: PersonalDoc, issueIds: string[], patch: MetaPatch): void {
  for (const issueId of new Set(issueIds)) {
    const next: Record<string, unknown> = { ...doc.meta[issueId] };
    for (const [field, value] of Object.entries(patch)) {
      if (
        value === null ||
        value === undefined ||
        value === false ||
        value === '' ||
        (Array.isArray(value) && value.length === 0)
      ) {
        delete next[field];
      } else {
        next[field] = Array.isArray(value)
          ? [...new Set(value.map((item) => String(item).trim()).filter(Boolean))]
          : value;
      }
    }
    if (Object.keys(next).length === 0) {
      delete doc.meta[issueId];
    } else {
      doc.meta[issueId] = next as PersonalMeta;
    }
  }
}

/** Marks a tag as "not for grouping" (a note tag), or uses it for grouping again. */
export function setNoteTag(doc: PersonalDoc, tag: string, note: boolean): void {
  const name = tag.trim();
  const tags = new Set(doc.settings.noteTags);
  if (note) {
    tags.add(name);
    // A note tag must not keep restricting results where it was chosen as a filter.
    const withoutTag = (filters: FilterState | undefined) => {
      if (filters?.tags?.includes(name)) {
        filters.tags = filters.tags.filter((item) => item !== name);
      }
    };
    for (const view of Object.values(doc.views)) {
      withoutTag(view.filters);
      view.savedFilters?.forEach((saved) => withoutTag(saved.filters));
    }
    doc.containers.forEach((container) => withoutTag(container.localFilter));
  } else {
    tags.delete(name);
  }
  doc.settings.noteTags = [...tags].sort((a, b) => a.localeCompare(b));
}

/** Sets the complete list of note tags. */
export function setNoteTags(doc: PersonalDoc, tags: string[]): void {
  const next = new Set(tags);
  for (const tag of doc.settings.noteTags) {
    if (!next.has(tag)) {
      setNoteTag(doc, tag, false);
    }
  }
  for (const tag of next) {
    setNoteTag(doc, tag, true);
  }
}

/** Renames a tag on every issue. Merges with an existing tag of the new name. */
export function renameTag(doc: PersonalDoc, from: string, to: string): void {
  const name = to.trim();
  if (!name) {
    throw new PersonalOperationError('Enter a tag name.');
  }
  for (const meta of Object.values(doc.meta)) {
    if (meta.tags?.includes(from)) {
      meta.tags = [...new Set(meta.tags.map((tag) => (tag === from ? name : tag)))];
    }
  }
  if (doc.settings.noteTags.includes(from)) {
    setNoteTag(doc, from, false);
    setNoteTag(doc, name, true);
  }
}

/** Removes a tag from every issue. */
export function deleteTag(doc: PersonalDoc, tag: string): void {
  for (const [issueId, meta] of Object.entries(doc.meta)) {
    if (meta.tags?.includes(tag)) {
      setMeta(doc, [issueId], { tags: meta.tags.filter((item) => item !== tag) });
    }
  }
  setNoteTag(doc, tag, false);
}

/** Changes saved view settings of a collection. */
export function setView(doc: PersonalDoc, collectionId: string, patch: Partial<ViewState>): void {
  doc.views[collectionId] = { ...defaultViewState(), ...doc.views[collectionId], ...patch };
}

/** One recorded change that can be reverted. */
export interface UndoStep {
  /** Short description for the UI. */
  label: string;
  /** Placements that the change removed or changed (old values). */
  removedMemberships: Membership[];
  /** Placements that the change added or changed (new values). */
  addedMemberships: Membership[];
  /** Containers that the change removed or changed (old values). */
  removedContainers: Container[];
  /** Containers that the change added or changed (new values). */
  addedContainers: Container[];
  /** View settings of deleted containers, by collection ID. */
  removedViews: Record<string, ViewState>;
}

function membershipKey(membership: Membership): string {
  return `${membership.containerId}\u0000${membership.issueId}`;
}

/** Computes a reversible step from two versions of a document. */
export function diffStep(label: string, before: PersonalDoc, after: PersonalDoc): UndoStep {
  const beforeMemberships = new Map(before.memberships.map((item) => [membershipKey(item), item]));
  const afterMemberships = new Map(after.memberships.map((item) => [membershipKey(item), item]));
  const beforeContainers = new Map(before.containers.map((item) => [item.id, item]));
  const afterContainers = new Map(after.containers.map((item) => [item.id, item]));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  return {
    label,
    removedMemberships: [...beforeMemberships]
      .filter(([key, item]) => !same(afterMemberships.get(key), item))
      .map(([, item]) => ({ ...item })),
    addedMemberships: [...afterMemberships]
      .filter(([key, item]) => !same(beforeMemberships.get(key), item))
      .map(([, item]) => ({ ...item })),
    removedContainers: [...beforeContainers]
      .filter(([id, item]) => !same(afterContainers.get(id), item))
      .map(([, item]) => structuredClone(item)),
    addedContainers: [...afterContainers]
      .filter(([id, item]) => !same(beforeContainers.get(id), item))
      .map(([, item]) => structuredClone(item)),
    removedViews: Object.fromEntries(
      Object.entries(before.views)
        .filter(([collectionId]) => !(collectionId in after.views))
        .map(([collectionId, view]) => [collectionId, structuredClone(view)])
    ),
  };
}

/** True when a step changes nothing. */
export function isEmptyStep(step: UndoStep): boolean {
  return (
    step.removedMemberships.length === 0 &&
    step.addedMemberships.length === 0 &&
    step.removedContainers.length === 0 &&
    step.addedContainers.length === 0
  );
}

/**
 * Reverts a step on the current document.
 * Changes that other windows made to other issues stay. The undo is refused
 * when another window changed the same folders or lists in the meantime.
 */
export function revertStep(doc: PersonalDoc, step: UndoStep): void {
  const conflict = () =>
    new PersonalOperationError(
      `Cannot undo "${step.label}": the folders or lists changed in another window.`
    );
  const addedContainerIds = new Set(step.addedContainers.map((item) => item.id));
  const restoredIds = new Set(step.removedContainers.map((item) => item.id));
  const addedKeys = new Set(step.addedMemberships.map(membershipKey));

  for (const added of step.addedContainers) {
    const current = doc.containers.find((item) => item.id === added.id);
    if (current && JSON.stringify(current) !== JSON.stringify(added)) {
      throw conflict();
    }
    if (!restoredIds.has(added.id)) {
      // The step created this container. It goes away only if nothing new depends on it.
      const dependentChild = doc.containers.some(
        (item) => item.parentId === added.id && !addedContainerIds.has(item.id)
      );
      const dependentPlacement = doc.memberships.some(
        (item) => item.containerId === added.id && !addedKeys.has(membershipKey(item))
      );
      if (dependentChild || dependentPlacement) {
        throw conflict();
      }
    }
  }

  doc.containers = doc.containers.filter((item) => !addedContainerIds.has(item.id));
  for (const container of step.removedContainers) {
    doc.containers.push(structuredClone(container));
  }
  try {
    assertValidTree(doc);
  } catch {
    throw conflict();
  }
  for (const [collectionId, view] of Object.entries(step.removedViews ?? {})) {
    doc.views[collectionId] ??= structuredClone(view);
  }

  doc.memberships = doc.memberships.filter((item) => !addedKeys.has(membershipKey(item)));
  const containerIds = new Set(doc.containers.map((item) => item.id));
  const present = new Set(doc.memberships.map(membershipKey));
  for (const membership of step.removedMemberships) {
    if (containerIds.has(membership.containerId) && !present.has(membershipKey(membership))) {
      doc.memberships.push({ ...membership });
    }
  }
}

/** Brings an older or partial document to the current schema. */
export function migrate(raw: unknown): PersonalDoc {
  const base = emptyDoc();
  if (!raw || typeof raw !== 'object') {
    return base;
  }
  const value = raw as Partial<PersonalDoc>;
  if (typeof value.schemaVersion === 'number' && value.schemaVersion > SCHEMA_VERSION) {
    throw new PersonalOperationError(
      'Personal data was saved by a newer version of the extension. Update the extension to open it.'
    );
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    revision: typeof value.revision === 'number' ? value.revision : 0,
    containers: Array.isArray(value.containers) ? value.containers : [],
    memberships: Array.isArray(value.memberships) ? value.memberships : [],
    meta: value.meta && typeof value.meta === 'object' ? value.meta : {},
    views: value.views && typeof value.views === 'object' ? value.views : {},
    settings: { ...base.settings, ...(value.settings ?? {}) },
  };
}
