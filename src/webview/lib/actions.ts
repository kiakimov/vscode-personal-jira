/**
 * Issue actions shared by the bulk toolbar, the context menu and board cards.
 */
import { PERSONAL_PRIORITIES } from '../../shared/types';
import { app } from './app.svelte';
import { send } from './messages';

/** One issue action. */
export interface IssueAction {
  /** Stable ID, also used in test IDs. */
  id: string;
  /** Visible label. */
  label: string;
  /** Runs the action. */
  run: () => void;
  /** Starts a new group in menus. */
  separator?: boolean;
}

/**
 * Returns the actions available for issues.
 *
 * @param issueIds        Issues to act on.
 * @param fromContainerId Source list, when the caller knows it (board columns).
 */
export function issueActions(issueIds: string[], fromContainerId?: string): IssueAction[] {
  const single = issueIds.length === 1 ? issueIds[0] : null;
  const kind = app.payload?.kind;
  const actions: IssueAction[] = [];

  if (single) {
    actions.push({ id: 'details', label: 'Open details', run: () => app.openDetails(single) });
  }

  for (const level of PERSONAL_PRIORITIES) {
    actions.push({
      id: `priority-${level}`,
      label: `Personal priority ${level}`,
      run: () => app.setPriority(issueIds, level),
      separator: level === 'P0',
    });
  }
  actions.push({
    id: 'priority-none',
    label: 'Clear personal priority',
    run: () => app.setPriority(issueIds, null),
  });

  if (app.isUpdated || app.hasUpdates(issueIds)) {
    actions.push({
      id: 'dismiss',
      label: 'Dismiss from Notifications',
      run: () => app.dismissUpdates(issueIds),
      separator: true,
    });
  }
  if (app.hasUnread(issueIds)) {
    actions.push({
      id: 'mark-read',
      label: 'Mark as read (Shift+U)',
      run: () => app.markRead(issueIds, true),
    });
  }
  if (app.hasRead(issueIds)) {
    actions.push({
      id: 'mark-unread',
      label: 'Mark as unread (Shift+U)',
      run: () => app.markRead(issueIds, false),
    });
  }

  const allFavorite = issueIds.every((id) => app.rowById.get(id)?.meta.favorite);
  actions.push({
    id: 'favorite',
    label: allFavorite ? 'Remove from favorites' : 'Add to favorites',
    run: () => app.toggleFavorite(issueIds),
    separator: true,
  });

  if (kind !== 'search') {
    actions.push({
      id: 'move',
      label: 'Move to…',
      run: () => app.pickTarget('move', issueIds, fromContainerId),
    });
  }
  actions.push({
    id: 'add',
    label: app.isContainer ? 'Add also to…' : 'Add to…',
    run: () => app.pickTarget('add', issueIds),
  });

  if (fromContainerId) {
    actions.push({
      id: 'remove',
      label: 'Remove from list',
      run: () => send({ type: 'remove', issueIds, containerId: fromContainerId }),
    });
  } else if (app.canRemove(issueIds)) {
    actions.push({
      id: 'remove',
      label: 'Remove from list',
      run: () => app.removeFromSource(issueIds),
    });
  }

  if (single) {
    actions.push({
      id: 'open-jira',
      label: 'Open in Jira',
      run: () => send({ type: 'openInJira', issueId: single }),
      separator: true,
    });
  }

  if (app.selected.length > 0) {
    actions.push({
      id: 'clear-selection',
      label: 'Clear selection',
      run: () => {
        app.selected = [];
        app.anchor = null;
      },
      separator: !single,
    });
  }

  return actions;
}
