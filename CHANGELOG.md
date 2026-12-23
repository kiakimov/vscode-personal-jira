# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Jira Personal: organize Jira Cloud issues in personal folders, lists and smart lists.
- Inbox, Assigned to me, All my lists, Favorites and Search Jira (key, link, text or JQL).
- Personal tags with drill-down navigation and note tags that are not used for grouping.
- Personal priority P0–P3 shown next to the Jira priority.
- Table, compact list, Kanban board and calendar views with saved filters, sorting and columns.
- Undo for moves and removed placements.
- Read-only Jira client with an operation allowlist; personal data in the extension's global storage, shared by all windows of a host.

### Changed

- Windows of one profile share automatic refreshes: the timer and the start-up refresh run in only one window per interval, so more windows do not send more Jira requests. Manual refreshes and JQL changes still refresh at once.
- Open Jira and content links in the VS Code integrated browser beside the panel. VS Code versions that support it reuse one tab for the Jira site.
- New Jira-style extension and activity bar icons (original artwork, not the Atlassian logo).
- Start Jira Personal as a separate project: new extension ID `kiakimov.vscode-personal-jira`, repository links and README.

### Removed

- All Backlog.md features: Markdown task files, task editing, CLI integration, agent setup, file watchers and language providers.
- Planning data, changelog history, screenshots and documents of the original Backlog.md extension.
