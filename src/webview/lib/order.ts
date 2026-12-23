/**
 * Selection and manual-order helpers shared by the table, the compact list and the board.
 *
 * All positions refer to visible rows. Hidden (filtered) rows keep their places.
 */
import type { IssueRow } from '../../shared/types';

/** Modifier keys that change a click selection. */
export interface SelectModifiers {
  /** Cmd/Ctrl: toggle one item. */
  toggle: boolean;
  /** Shift: select a range from the anchor. */
  range: boolean;
}

/** Selection of a list. */
export interface Selection {
  /** Selected issue IDs. */
  selected: string[];
  /** Start of a Shift range. */
  anchor: string | null;
}

/**
 * Returns the selection after a click on an item.
 *
 * @param current    Current selection.
 * @param visibleIds Visible issue IDs in display order.
 * @param id         Clicked issue ID.
 * @param modifiers  Pressed modifier keys.
 */
export function clickSelection(
  current: Selection,
  visibleIds: string[],
  id: string,
  modifiers: SelectModifiers
): Selection {
  if (modifiers.range && current.anchor && visibleIds.includes(current.anchor)) {
    const from = visibleIds.indexOf(current.anchor);
    const to = visibleIds.indexOf(id);
    const [start, end] = from < to ? [from, to] : [to, from];
    const range = visibleIds.slice(start, end + 1);
    const selected = modifiers.toggle ? [...new Set([...current.selected, ...range])] : range;
    return { selected, anchor: current.anchor };
  }

  if (modifiers.toggle) {
    const selected = current.selected.includes(id)
      ? current.selected.filter((value) => value !== id)
      : [...current.selected, id];
    return { selected, anchor: id };
  }

  return { selected: [id], anchor: id };
}

/**
 * Returns the first visible issue at or after `index` that does not move.
 * The moving issues go before it. `null` means the end of the list.
 */
export function beforeIdAt(
  visibleIds: string[],
  index: number,
  moving: Set<string>
): string | null {
  for (let i = Math.max(index, 0); i < visibleIds.length; i++) {
    if (!moving.has(visibleIds[i])) {
      return visibleIds[i];
    }
  }
  return null;
}

/**
 * Target of a keyboard move by one visible position.
 *
 * @returns The `beforeIssueId` value, or `undefined` when the move is not possible.
 */
export function keyboardMoveTarget(
  visibleIds: string[],
  selected: Set<string>,
  direction: 1 | -1
): string | null | undefined {
  const indexes = visibleIds.flatMap((id, index) => (selected.has(id) ? [index] : []));
  if (indexes.length === 0) {
    return undefined;
  }

  if (direction === -1) {
    const previous = indexes[0] - 1;
    return previous >= 0 ? visibleIds[previous] : undefined;
  }

  const next = indexes[indexes.length - 1] + 1;
  if (next >= visibleIds.length) {
    return undefined;
  }
  return beforeIdAt(visibleIds, next + 1, selected);
}

/** Moves IDs before `beforeId` (or to the end) and keeps the relative order of both groups. */
export function moveIds(ids: string[], moving: string[], beforeId: string | null): string[] {
  const movingSet = new Set(moving);
  const moved = ids.filter((id) => movingSet.has(id));
  const rest = ids.filter((id) => !movingSet.has(id));
  const index = beforeId === null ? -1 : rest.indexOf(beforeId);
  if (index === -1) {
    return [...rest, ...moved];
  }
  return [...rest.slice(0, index), ...moved, ...rest.slice(index)];
}

/** True when a move does not change the visible order. */
export function isNoopMove(
  visibleIds: string[],
  moving: string[],
  beforeId: string | null
): boolean {
  const after = moveIds(visibleIds, moving, beforeId);
  return after.every((id, index) => id === visibleIds[index]);
}

/** Applies a manual reorder to rows, for an immediate UI update before the host answers. */
export function reorderRows(
  rows: IssueRow[],
  moving: string[],
  beforeId: string | null
): IssueRow[] {
  const byId = new Map<string, IssueRow[]>();
  for (const row of rows) {
    byId.set(row.issue.id, [...(byId.get(row.issue.id) ?? []), row]);
  }
  const ids = [...new Set(rows.map((row) => row.issue.id))];
  return moveIds(ids, moving, beforeId).flatMap((id) => byId.get(id) ?? []);
}
