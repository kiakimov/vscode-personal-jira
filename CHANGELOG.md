# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Notifications: a stream of changes and new issues of your Inbox and of issues you are involved in (reporter, watcher), newest first, one entry per issue, until you dismiss it. Entries are unread until you open the issue, keep it selected alone for 2 seconds or mark them as read; the sidebar shows the number of unread entries and colors the Notifications label while it has unread entries, so read entries do not count; the activity bar badge counts unread entries; under the summary each change has its own line (up to five, newest first, then "+N more"), and the other cells stay at the top of the row; an optional VS Code pop-up announces new ones. The extension starts with VS Code. While Notifications are on, it refreshes Jira in the background, also with every view closed; otherwise only while a view is visible. Changed issues are marked in all views. Your own changes, logged work, time tracking, Rank and Tempo updates are ignored when the change history is available. Personal data moves to schema 4.
- Personal Jira: organize Jira Cloud issues in personal folders, lists and smart lists.
- Inbox, Assigned to me, All my lists, Favorites and Search Jira (key, link, text or JQL).
- Lists work as labels: list chips on every issue, list intersections with facets of the other lists, and adding an issue to a list by name from the issue details.
- Personal priority P0–P3 shown next to the Jira priority as an outline badge with its own color: P0 and P1 in the colors of the critical and medium Jira priorities, P2 blue, P3 gray. Important Jira priorities, bugs, tasks and sub-tasks use theme colors; odd lines are a little darker; table lines have equal room above and below.
- Filters without a choice are hidden; the sort and the count share one line. Filter buttons and selects (Updated, Lists, Personal due) have no frame; a focused select shows the focus border. The text filter and the name field of Save… keep the frame of a VS Code input. The filter bar actions are named "Reset" and "Save…"; their tooltips say what they do, and the empty list has the same "Reset". "Hide done" moved into the Status menu as "Hide all done statuses". The board count includes cards of other lists. Calendar tiles have no frame and two backgrounds (a chessboard in the unscheduled strip); the strip scrolls and a splitter (mouse or Up/Down keys) sets its height. "My order" and "Columns" of the table and the board moved to the header. Sidebar counts and collections are built from indexes, about ten times faster for large lists. The selection bar is off by default (setting `jiraPersonal.showSelectionToolbar`); the context menu has the same actions, acts on all selected issues and can clear the selection, now also in the board and the calendar.
- Table, compact list, Kanban board and calendar views with saved filters, sorting and columns. Setting `jiraPersonal.listFontSize` sets the font size of the table and compact list; keys, chips, badges and row heights scale with it. Without it the views use the VS Code UI font size.
- Undo for moves and removed placements.
- Filters can hide values: a second box per value in every filter menu.
- The issue key in the table and compact list opens the issue in Jira; a second double click closes the details.
- Read-only Jira client with an operation allowlist; personal data in the extension's global storage, shared by all windows of a host.

### Changed

- The extension is named "Personal Jira": the sidebar view title, editor tab titles (`Personal Jira: Inbox`), the command category, messages and pop-ups.
- Settings `jiraPersonal.notifications.enabled` and `jiraPersonal.notifications.showPopups`.
- Windows of one profile share automatic refreshes: the timer and the start-up refresh run in only one window per interval, so more windows do not send more Jira requests. Manual refreshes and JQL changes still refresh at once.
- Open Jira and content links in the VS Code integrated browser as an editor tab without a split (VS Code places it, by default in the active editor group). Each issue and link gets its own tab; an issue page that is already open is shown in its tab, also after Jira moved it to /jira/browse/KEY.
- Notifications read the latest comments of issues that changed without history entries or by an app: comments of others show as "Comment by Bob: …"; your own comments, and fields that an automation rule fills with a comment (such as "Last Comment"), are not news. Long field values show only the new value.
- Showing the Personal Jira sidebar (for example with its activity bar icon) shows the editor tab: Notifications while there are unread entries, otherwise the open tab as it is, or Inbox. The focus stays in the sidebar; the sidebar restored at VS Code start opens nothing.
- New Jira-style extension and activity bar icons (original artwork, not the Atlassian logo).
- Start Personal Jira as a separate project: new extension ID `kiakimov.vscode-personal-jira`, repository links and README.

### Removed

- Personal tags and note tags. Lists replace them. Personal data of schema 1 loses its tags on the upgrade to schema 2.
- All features of the original Backlog.md extension: Markdown task files, task editing, CLI integration, agent setup, file watchers and language providers. Its planning data, changelog history, screenshots and documents.
