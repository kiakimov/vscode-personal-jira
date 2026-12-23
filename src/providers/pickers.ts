/**
 * Keyboard-friendly pickers for placements. They are the alternative to
 * drag and drop.
 */
import * as vscode from 'vscode';
import type { JiraPersonal } from '../app/JiraPersonal';
import { addIssues, createContainer, moveIssues, type PersonalDoc } from '../core/personal';
import type { ContainerKind } from '../shared/types';

/** Value of the "new list" picker item. */
const NEW_LIST = '\u0000new-list';

/**
 * Asks for a folder or list.
 *
 * @param app      Extension state.
 * @param title    Picker title.
 * @param exclude  Containers that cannot be chosen.
 * @param allowNew Offer to create a new root list.
 */
export async function pickContainer(
  app: JiraPersonal,
  title: string,
  exclude: string[] = [],
  allowNew = true
): Promise<string | undefined> {
  const builder = app.builder();
  if (!builder) {
    return undefined;
  }
  const kinds: ContainerKind[] = ['folder', 'list'];
  const items: Array<vscode.QuickPickItem & { id: string }> = builder
    .containerInfos()
    .filter((info) => kinds.includes(info.kind) && !exclude.includes(info.id))
    .map((info) => ({
      id: info.id,
      label: info.path,
      description: info.kind === 'folder' ? 'folder' : 'list',
    }));
  if (allowNew) {
    items.push({ id: NEW_LIST, label: '$(add) New list…' });
  }
  const choice = await vscode.window.showQuickPick(items, {
    title,
    placeHolder: 'Choose a folder or list',
    matchOnDescription: true,
  });
  if (!choice) {
    return undefined;
  }
  if (choice.id !== NEW_LIST) {
    return choice.id;
  }
  const name = await vscode.window.showInputBox({ title: 'New list', prompt: 'List name' });
  if (!name?.trim()) {
    return undefined;
  }
  return app.mutate('Create list', (doc) =>
    createContainer(doc, { kind: 'list', name, parentId: null })
  );
}

/** A placement of one issue: the issue and the folder or list that holds it. */
export interface PlacementRef {
  issueId: string;
  containerId: string;
}

/**
 * Finds the placement to move for each issue. An issue with one placement
 * uses it; an issue with several placements asks the user. Issues without a
 * placement are returned separately, because they can only be added.
 * Returns undefined when the user cancels.
 */
async function resolveSources(
  app: JiraPersonal,
  doc: PersonalDoc,
  issueIds: string[]
): Promise<{ moves: PlacementRef[]; unplaced: string[] } | undefined> {
  const builder = app.builder();
  const paths = new Map(builder?.containerInfos().map((info) => [info.id, info.path]));
  const moves: PlacementRef[] = [];
  const unplaced: string[] = [];
  for (const issueId of new Set(issueIds)) {
    const holders = doc.memberships
      .filter((membership) => membership.issueId === issueId)
      .map((membership) => membership.containerId);
    if (holders.length === 0) {
      unplaced.push(issueId);
    } else if (holders.length === 1) {
      moves.push({ issueId, containerId: holders[0] });
    } else {
      const key = builder?.row(issueId).issue.key ?? issueId;
      const choice = await vscode.window.showQuickPick(
        holders.map((id) => ({ id, label: paths.get(id) ?? id })),
        {
          title: `Move ${key} from which list?`,
          placeHolder: 'The issue has several placements. Choose the one to move.',
        }
      );
      if (!choice) {
        return undefined;
      }
      moves.push({ issueId, containerId: choice.id });
    }
  }
  return { moves, unplaced };
}

/**
 * Moves placements or adds new ones through pickers.
 *
 * @param fromContainerId Source of all issues, when the caller knows it.
 * @param placements      Exact placements to move, for example a tree selection.
 */
export async function pickPlacementTarget(
  app: JiraPersonal,
  mode: 'move' | 'add',
  issueIds: string[],
  fromContainerId?: string,
  placements?: PlacementRef[]
): Promise<void> {
  const doc = app.store?.personal.current;
  if (!doc || issueIds.length === 0) {
    return;
  }

  if (mode === 'add') {
    const target = await pickContainer(app, 'Add also to…');
    if (target) {
      await app.mutate('Add to list', (current) => addIssues(current, target, issueIds, null));
    }
    return;
  }

  let moves =
    placements ??
    (fromContainerId
      ? issueIds.map((issueId) => ({ issueId, containerId: fromContainerId }))
      : undefined);
  let unplaced: string[] = [];
  if (!moves) {
    const resolved = await resolveSources(app, doc, issueIds);
    if (!resolved) {
      return;
    }
    ({ moves, unplaced } = resolved);
  }
  const sources = [...new Set(moves.map((move) => move.containerId))];
  const target = await pickContainer(
    app,
    moves.length ? 'Move to…' : 'The issue has no placement yet. Add it to…',
    sources.length === 1 ? sources : []
  );
  if (!target) {
    return;
  }
  const chosen = moves;
  await app.mutate('Move', (current) => {
    for (const source of sources) {
      const ids = chosen.filter((move) => move.containerId === source).map((move) => move.issueId);
      moveIssues(current, source, target, ids, null);
    }
    if (unplaced.length) {
      addIssues(current, target, unplaced, null);
    }
  });
}
