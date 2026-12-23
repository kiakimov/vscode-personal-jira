# Jira Personal — agent guide

VS Code extension that organizes Jira issues in personal folders, lists and tags.
Run `bun install --frozen-lockfile` before you work. Use `bun run <script>` for every task.

## Hard rules

- **Jira is the only source of issues.** Never add local issues, drafts, issue creation or Markdown import.
- **Jira is read-only.** Every request goes through the allowlist in `src/jira/transport.ts`.
  Never add write operations (transitions, rank, edit, create, comment, assign, watchers, sprints).
  A change to the allowlist needs a test in `src/test/unit/jiraClient.test.ts`.
- **Personal data is private.** Keep folders, lists, order, priorities, tags, notes and view state in the
  profile storage (`src/store`). Never write them to Jira, the workspace, settings or Settings Sync.
  Never put personal tags or notes into JQL.
- **Secrets** stay in VS Code SecretStorage. Never log or post the token, and never put it in settings.
- **Webview safety.** Never use `{@html}`. Render Jira rich text from `RichBlock` data. Open links only
  through the host (`openLink`), which accepts http, https and mailto.
- **No workspace files.** The extension must work in an empty window and must not create files in it.

## Architecture

```
src/extension.ts        Commands, views, refresh timer
src/app/JiraPersonal.ts Session, profile store, sync, undo history
src/jira/               Read-only client: transport allowlist, client, mapping (ADF), query parsing, auth
src/store/              DocFile (lock + atomic write + watch), ProfileStore, Jira cache
src/core/personal.ts    Personal document and pure operations (containers, placements, tags, undo diff)
src/core/collections.ts Joins Jira snapshots and personal data into collections and board columns
src/core/SyncService.ts Single-flight refresh, fetch of placed issues by ID, search
src/providers/          Sidebar tree (NavigationTree), editor tab (JiraPanel), pickers
src/shared/             Types, webview protocol and filters shared by host and webview
src/webview/            Svelte 5 editor tab UI (entry: entries/jira.ts)
src/test/unit/          Vitest tests with a fake Jira (src/test/fakes/fakeJira.ts)
e2e/                    Playwright tests of the webview with a mocked VS Code API
```

Data flow: Jira → `JiraClient` → `cache.json`; user actions → webview message → `JiraPanel` →
`JiraPersonal.mutate` → operation on the latest `personal.json` under a lock → change event → views.

## Commands

- `bun run build` — CSS, webview and extension bundles
- `bun run test` — unit tests (Vitest)
- `bun run test:playwright` — webview tests (build first)
- `bun run lint`, `bun run typecheck`, `bun run format:check`
- `bun run package` — build the `.vsix`
- `bun run ci` — the full local check

## Workflow

- Write or update tests with each change. Use synthetic data only; never real Jira data.
- Run `bun run test && bun run lint && bun run typecheck` before you finish a change.
- Drag-and-drop, keyboard flows and filters need Playwright tests.
- Add dependencies with `bun add`.

## Svelte webview edits

- Use Svelte 5 runes. Run `npx -y @sveltejs/mcp svelte-autofixer <file>` on edited `.svelte` files.
- Use VS Code theme variables (`--vscode-*`) only, so light, dark and high-contrast themes work.
- Use inline Lucide SVG icons, not emoji. Use `data-testid` attributes for test selectors.
- Every drag-and-drop action needs a menu or keyboard alternative.
