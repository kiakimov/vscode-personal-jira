/**
 * Messages between the editor tab webview and the extension host.
 *
 * Every webview message changes only personal data or asks for Jira data.
 * No message can change Jira.
 */
import type {
  CollectionId,
  CollectionPayload,
  IssueDetails,
  PersonalMeta,
  SearchState,
  ViewState,
} from './types';

/** Messages from the webview to the extension host. */
export type WebviewToHost =
  /** The webview is mounted and needs the current state. */
  | { type: 'ready' }
  /** Change saved view settings of the current collection. */
  | { type: 'setView'; collectionId: CollectionId; patch: Partial<ViewState> }
  /**
   * Move issues inside one container. The issues go before `beforeIssueId`,
   * or to the end when it is null.
   */
  | {
      type: 'reorder';
      containerId: string;
      issueIds: string[];
      beforeIssueId: string | null;
    }
  /** Move placements from one container to another. */
  | {
      type: 'move';
      issueIds: string[];
      fromContainerId: string;
      toContainerId: string;
      beforeIssueId: string | null;
    }
  /** Add placements. Existing placements in the target are kept as they are. */
  | {
      type: 'add';
      issueIds: string[];
      toContainerId: string;
      beforeIssueId: string | null;
    }
  /** Remove placements from one container. */
  | { type: 'remove'; issueIds: string[]; containerId: string }
  /** Change personal data of issues. `null` clears a field. */
  | {
      type: 'setMeta';
      issueIds: string[];
      patch: { [K in keyof PersonalMeta]?: PersonalMeta[K] | null };
    }
  /** Ask the host to show a picker for a move or an additional placement. */
  | {
      type: 'pickTarget';
      mode: 'move' | 'add';
      issueIds: string[];
      fromContainerId?: string;
    }
  /** Load issue details for the side pane. */
  | {
      type: 'loadDetails';
      issueId: string;
      /** Newest change of the issue's update that the user sees, if any. */
      seenChangeId?: string;
    }
  /** Open the issue in the browser. */
  | { type: 'openInJira'; issueId: string }
  /** Open an external link from issue content. */
  | { type: 'openLink'; href: string }
  /**
   * Open folders or lists: one container opens itself, several open the
   * issues that are in all of them. An empty list opens "All my lists".
   */
  | { type: 'openLists'; containerIds: string[] }
  /**
   * Add issues to a folder or list by its name or path. A name that matches
   * no folder or list creates a new top-level list.
   */
  | { type: 'addToListByName'; issueIds: string[]; name: string }
  /** Remove issues from the "Notifications" collection. Jira is not changed. */
  | {
      type: 'dismissUpdates';
      issueIds: string[];
      /**
       * Newest change ID that the user saw, by issue ID. An update with a newer
       * change (from another window) is kept.
       */
      seen?: Record<string, string>;
    }
  /**
   * Mark updates as read or unread. Opening the issue details also marks its
   * update as read on the host.
   */
  | {
      type: 'markUpdatesRead';
      issueIds: string[];
      read: boolean;
      /** Newest change ID that the user saw, by issue ID. Newer changes stay unread. */
      seen?: Record<string, string>;
    }
  /** Search Jira. */
  | { type: 'search'; query: string }
  /** Refresh Jira data. */
  | { type: 'refresh' }
  /** Undo the last placement change. */
  | { type: 'undo' }
  /** Start the sign-in flow. */
  | { type: 'signIn' };

/** Messages from the extension host to the webview. */
export type HostToWebview =
  /** Full state of the current collection. */
  | { type: 'collection'; payload: CollectionPayload }
  /** Search state, sent while the search collection is open. */
  | { type: 'search'; state: SearchState }
  /** Issue details for the side pane. */
  | { type: 'details'; details: IssueDetails }
  /** Select an issue and open its details. */
  | { type: 'selectIssue'; issueId: string }
  /** Short notification. */
  | { type: 'notice'; message: string };
