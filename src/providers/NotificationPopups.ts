/**
 * VS Code pop-ups for new notifications.
 *
 * Only the focused window shows them. Two windows can still both show one
 * event when the focus moves within the second it takes the other window to
 * see the change; this rare double message is accepted.
 */
import type { JiraPersonal } from '../app/JiraPersonal';
import { describeAuthor, describeChange } from '../shared/updates';

/** What the pop-ups need from VS Code and the rest of the extension. */
export interface PopupHost {
  /** Extension state. */
  app: Pick<JiraPersonal, 'store' | 'profileKey' | 'generation' | 'updatesEnabled' | 'builder'>;
  /** Setting jiraPersonal.notifications.showPopups. */
  popupsEnabled: () => boolean;
  /** Whether this window has the focus. */
  focused: () => boolean;
  /** Shows a message with one action. Resolves with the chosen action. */
  show: (text: string, action: string) => PromiseLike<string | undefined>;
  /** Opens Notifications, selecting an issue when given. */
  open: (issueId?: string) => void;
}

/** Decides when a new notification deserves a pop-up. */
export class NotificationPopups {
  private profile: string | undefined;
  /** Newest change ID per notification, as this window last saw it. */
  private latest = new Map<string, string>();

  constructor(private readonly host: PopupHost) {}

  /** Call on every data change. */
  update(): void {
    const { app } = this.host;
    const doc = app.store?.personal.current;
    const builder = app.builder();
    if (!doc || !builder) {
      this.profile = undefined;
      this.latest = new Map();
      return;
    }
    // Only current notifications are remembered, so memory stays bounded.
    const current = new Map(
      Object.values(doc.updates).map((update) => [update.issueId, update.changes.at(-1)?.id ?? ''])
    );
    const firstLook = this.profile !== app.profileKey;
    const fresh = firstLook
      ? []
      : Object.values(doc.updates).filter(
          (update) =>
            update.unread && this.latest.get(update.issueId) !== current.get(update.issueId)
        );
    this.profile = app.profileKey;
    this.latest = current;
    // A read entry marked unread again has no new change, so it is not news.
    if (
      fresh.length === 0 ||
      !app.updatesEnabled ||
      !this.host.popupsEnabled() ||
      !this.host.focused()
    ) {
      return;
    }

    const first = fresh[0];
    const newest = first.changes.at(-1);
    const issue = builder.row(first.issueId).issue;
    const who = newest && !newest.byMe ? describeAuthor(newest) : undefined;
    const author = who ? ` (${who})` : '';
    const text =
      fresh.length === 1 && newest
        ? `Personal Jira: ${issue.key} — ${describeChange(newest)}${author}`
        : `Personal Jira: ${fresh.length} new notifications`;
    const generation = app.generation;
    void this.host.show(text, 'Open').then((choice) => {
      // The answer may come after an account switch or after Notifications were turned off.
      if (choice === 'Open' && generation === app.generation && app.updatesEnabled) {
        this.host.open(fresh.length === 1 ? first.issueId : undefined);
      }
    });
  }
}
