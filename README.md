# Jira Personal for VS Code

[![VS Code 1.110+](https://img.shields.io/badge/VS%20Code-1.110%2B-blue.svg)](https://code.visualstudio.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

> **Status:** work in progress. The Jira integration is not implemented yet. The current build still contains the original Backlog.md views, which create and edit local Markdown tasks. They will be adapted to Jira step by step.

Organize Jira issues your own way inside VS Code.

Target principles:

- **Jira is the only source of issues.** You add existing issues by search, key or link. The extension does not create local tasks.
- **Jira is read-only.** The extension never changes priority, rank, status, sprint, labels, assignee, descriptions or comments.
- **Your organization is private.** Folders, lists, order, personal priorities, notes and tags stay in the extension storage on your host. They do not go to Jira, Git, project files or Settings Sync.

## Planned features

- Inbox with your open assigned issues.
- Personal folders and lists with manual order. One issue can be in several lists.
- Personal priority (P0–P3) shown next to the Jira priority.
- Table, compact list and Kanban views of the same collection.
- Smart lists based on saved JQL and local conditions.

## Installation

Build and install a local `.vsix`. See [CONTRIBUTING.md](CONTRIBUTING.md#installing-from-source-into-your-main-vs-code).

## Contributing

Please read the [Contributing Guidelines](CONTRIBUTING.md) for development setup.

## License

MIT — see [LICENSE](LICENSE) for details.
