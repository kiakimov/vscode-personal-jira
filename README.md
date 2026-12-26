# Personal Jira for VS Code

[![VS Code 1.110+](https://img.shields.io/badge/VS%20Code-1.110%2B-blue.svg)](https://code.visualstudio.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Organize Jira issues your own way inside VS Code. Put them in personal folders and lists, set your own priority and switch between a table, a compact list, a board and a calendar. Your team keeps seeing the original data in Jira.

- **Jira is the only source of issues.** You add existing issues by search, key or link. The extension never creates issues.
- **Jira is read-only.** The extension never changes priority, rank, status, sprint, labels, assignee, descriptions or comments. Use **Open in Jira** to change an issue.
- **Your organization is private.** Folders, lists, order, personal priorities, notes and view settings stay in the extension storage on your host. They do not go to Jira, Git, project files, team settings or Settings Sync.

## Features

- **Inbox** — your open assigned issues that you have not placed yet.
- **Notifications** — a stream of everything that happens to your Inbox issues and to issues you are involved in (reporter or watcher, even when they are assigned to someone else), newest first: changes (who changed what), new issues ("Created" by their reporter, "New in Inbox" when an older issue is assigned to you, "Now involved" when you start watching one), and issues that leave these queries (closed or reassigned). One entry per issue. Under the summary, each change has its own line, newest first: up to five lines and "+N more" for older ones; a long value stays on one line, cut off before its author and time. The tooltip and the issue details list all changes. Like email, an entry is unread until you open the issue details, keep the issue selected alone for 2 seconds or mark it as read; a new event makes it unread again. The sidebar shows Notifications with the number of unread entries, a colored label and a dotted bell while it has unread entries; read entries do not count. The activity bar badge counts unread entries too, and a VS Code pop-up can announce new ones. Entries stay until you dismiss them. A dismissed issue stays watched: its next change brings it back as unread. Issues that are only in folders or smart lists do not appear here. Change the involved query with **Personal Jira: Change Involved Issues JQL (Notifications)…**. Each refresh reads watched issues by ID (100 per request), so a very long watch list makes refreshes slower. Changed issues are also marked in every view. @mentions are not detected: Jira has no reliable query for them. Your own changes (including issues you create or assign to yourself), logged work, time tracking (spent time, estimates), Rank and updates by the Tempo apps are not news: an update with only these changes does not appear. Authors come from the Jira change history. When Jira does not return it (an error, a cut history or more than 200 changed issues in one refresh), such updates can still show: as the changed field, as "New in Inbox" or as "Other change". Comments are not in the change history. When an issue changed without history entries, or with entries of an app such as an automation rule, the refresh reads its latest 10 comments (for at most 20 issues per refresh, 5 at a time; when Jira asks to slow down, no further comment requests start in this refresh and those issues keep the generic entry): a comment of someone else shows as "Comment by Bob: …", your own comment is not news, and a field that an app filled with the text of a comment (for example "Last Comment") is not reported separately. The copy is recognized by its text without mentions and wiki markup; a copy that does not match still shows, with only its new value. Without loaded comments, a change without history entries shows as "Other change" and a field that an app filled shows as a field change; a comment next to a change of a person in the same refresh is not reported. A comment of only emoji or mentions is not recognized in a copy. Long field values show only the new value.
- **Assigned to me** — the full result of the assigned query, placed or not.
- **All my lists** and **Favorites** — every placed issue once, and your starred issues.
- **Lists as labels** — every issue shows chips of its lists. Click a chip to open the list. A list shows the other lists of its issues; click one to see only the issues that are in both, and keep narrowing. In the issue details, type a list name to add the issue to it; a new name creates a new list.
- **My folders** — nested folders and lists with manual order. One issue can be in several lists. Moving one placement keeps the others.
- **Smart lists** — saved JQL plus local conditions. Local conditions never go to Jira.
- **Search Jira** — by key, link, text or JQL (`jql: …`), across projects and assignees you can see.
- **Personal priority P0–P3** next to the Jira priority. The personal priority is an outline badge with its own color: P0 and P1 in the colors of Highest and Medium, P2 blue, P3 gray. The Jira priority is text; important values use theme colors: Highest, Blocker and Critical, High and Major, Medium; Bug stands out; Task (purple, unlike the blue links) and Sub-task differ slightly. Odd lines of the table and the compact list are a little darker.
- **Views** — table (columns, widths, sorting; "My order" and "Columns" are in the header), compact list, Kanban board (columns are your lists, chosen with "Columns" in the header; Option/Alt + drag adds a copy) and a calendar of personal due dates (drag issues from the unscheduled strip onto a day; drag the splitter under the strip, or focus it and press Up/Down, to change its height).
- **Filters** — each filter menu has two boxes per value: the first shows only issues with the checked values, the second hides issues with them. A filter appears when its values give a choice (two or more) or one of them is active. The Status menu also has "Hide all done statuses": it hides every status of the Jira done category, also ones that appear later; Status stays while some issue is done. The line under the filters shows the sort and the count, for example "Jira priority (asc), 82 of 137". Double-click an issue to open its details; double-click it again to close them.
- **The sidebar shows the tab.** Showing the Personal Jira sidebar, for example with its activity bar icon, shows the editor tab: Notifications while there are unread entries, otherwise the open tab as it is, or Inbox when no tab is open. The focus stays in the sidebar. The sidebar that VS Code restores at start opens no tab; VS Code reports a click that starts the extension the same way, so the very first click while VS Code is still starting may not open the tab either.
- **Links open inside VS Code.** **Open in Jira**, the issue key in the table and compact list, and links in descriptions and comments open in the integrated browser as an editor tab, without a split. VS Code decides where a new tab goes (setting `workbench.browser.newTabPlacement`, by default the active editor group). Every issue and every other link opens in a new tab. On VS Code versions whose integrated browser supports tab reuse (checked on 1.151), an issue page that is already open in a tab is shown there (the tab loads it again). This also works after Jira moved the page from `/browse/KEY` to `/jira/browse/KEY`. `mailto:` links, and VS Code versions without the integrated browser, use the system browser.
- **Undo** for moves and removed placements. Every drag-and-drop has a menu or keyboard alternative.

## Installation

Build a `.vsix` and install it:

```bash
bun install --frozen-lockfile
bun run build
bun run package
code --install-extension "$(pwd)/vscode-personal-jira-$(node -p "require('./package.json').version").vsix" --force
```

Reload VS Code windows after the installation (`Developer: Reload Window`).

## First run

1. Create an API token at [id.atlassian.com → Security → API tokens](https://id.atlassian.com/manage-profile/security/api-tokens).
2. Open the **Personal Jira** view in the activity bar and select **Sign in to Jira**.
3. Enter the site (for example `your-company.atlassian.net`), your email and the token. The token goes to the system keychain through VS Code SecretStorage.
4. The **Inbox** shows your open assigned issues. Create a folder and lists with the buttons in the view title. Select **Search Jira** to find other issues and add them to a list.

The extension supports Jira Cloud (REST API v3). Jira Data Center is not supported.

## Where your data lives

| Data                                                           | Location                                       |
| -------------------------------------------------------------- | ---------------------------------------------- |
| Folders, lists, order, priorities, notes, views, Notifications | `<global storage>/profiles/<id>/personal.json` |
| Last Jira snapshot (cache)                                     | `<global storage>/profiles/<id>/cache.json`    |
| Site, email and account ID                                     | `<global storage>/connection.json`             |
| API token                                                      | VS Code SecretStorage (system keychain)        |

`<global storage>` is the extension's global storage folder on the host that runs the extension. Run **Personal Jira: Show Personal Data Location** to see the exact path. Each Jira site and account has its own profile folder; data of another account is never shown.

Notifications keep what changed: field values, authors and the first 120 characters of comments of others, also in backups of `personal.json`; a refresh keeps them in `cache.json` until it stores them. **Backup:** copy `personal.json`. **Restore:** close the VS Code windows that use the extension, put the copy back and open VS Code again. A newer schema version is refused instead of being overwritten. An unreadable file is kept next to it as `personal.json.corrupt-<time>`.

**Several windows:** all windows on one host share the same profile. A change in one window appears in the others within about a second. Changes to different issues from two windows do not overwrite each other. The windows also share automatic refreshes: on start-up and on the timer, a window skips the refresh when another window refreshes now or refreshed less than 90 % of the interval ago, and takes the data from the shared cache. So Jira gets one set of requests per interval, however many windows are open. A refresh error shows in all windows. **Refresh** and a JQL change always refresh at once.

**Remote SSH:** the extension runs on the remote host (`extensionKind: workspace`), so the profile is stored on the remote machine. All remote workspaces of the same remote user share one layout. The local profile and the remote profile are separate folders; they are not merged. The API token is stored by VS Code on the client side, so a direct session on the remote machine needs its own sign-in.

## Read-only guarantee

All Jira requests pass a fixed allowlist in [`src/jira/transport.ts`](src/jira/transport.ts):

- `GET /rest/api/3/myself`, `GET /rest/api/3/field`
- `POST /rest/api/3/search/jql` (enhanced JQL search; POST carries the query)
- `POST /rest/api/3/issue/bulkfetch` (read issues by ID; POST carries the ID list)
- `POST /rest/api/3/changelog/bulkfetch` (read change histories of changed issues; POST carries the ID list)
- `GET /rest/api/3/issue/{id}`, `GET /rest/api/3/issue/{id}/comment`

Any other method or path is refused before the request is sent. To check it, read the allowlist, or run `bun run test`: the tests use a fake Jira that records every request and assert that no write request was sent in the acceptance scenario.

## Settings

| Setting                                 | Default | Description                                                                                                                                                                                          |
| --------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jiraPersonal.refreshIntervalMinutes`   | `5`     | Refresh while a view is visible, or always while Notifications are on. One window refreshes per interval for all windows. `0` turns the timer off; the start-up check then uses a 5-minute interval. |
| `jiraPersonal.maxIssuesPerQuery`        | `1000`  | Issues loaded per query. Larger results are marked incomplete.                                                                                                                                       |
| `jiraPersonal.notifications.enabled`    | `true`  | Notifications. On: Jira is refreshed in the background, also with every view closed. Off: no change detection, no history requests, no badge. Collected notifications are kept.                      |
| `jiraPersonal.notifications.showPopups` | `true`  | A VS Code pop-up for new notifications (focused window only). Works only when Notifications are on.                                                                                                  |
| `jiraPersonal.showSelectionToolbar`     | `false` | The bar with actions for the selected issues. The same actions are in the context menu (right click, Shift+F10).                                                                                     |
| `jiraPersonal.listFontSize`             | empty   | Font size in pixels (8–24) of the table and compact list. Keys, chips, badges and row heights scale with it. Empty: the VS Code UI font size. The board and calendar keep their sizes.               |

All settings have the `machine` scope, so Settings Sync does not copy them. The "Assigned to me" and involved issues JQL are personal data: change them with **Personal Jira: Change "Assigned to Me" JQL…** and **Personal Jira: Change Involved Issues JQL (Notifications)…**.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT — see [LICENSE](LICENSE).
