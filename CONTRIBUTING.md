# Contributing to Personal Jira

## Development setup

Requirements: Node.js 22, Bun and VS Code 1.110 or later. The `mise.toml` file pins the tool versions.

```bash
git clone https://github.com/kiakimov/vscode-personal-jira.git
cd vscode-personal-jira
mise install
bun install --frozen-lockfile
bun run build
```

Press **F5** in VS Code to start an Extension Development Host. Read [AGENTS.md](AGENTS.md) for the rules and the architecture.

## Tests

```bash
bun run test               # Unit tests with a fake Jira
bun run build              # Needed before the webview tests
bun run test:playwright    # Webview tests with a mocked VS Code API
bun run ci                 # Lint, typecheck, depcheck, licenses, unit, build and webview tests
```

Use only synthetic data in tests and fixtures. Never copy real Jira data.

## Installing from source into your main VS Code

```bash
bun run build
bun run package
code --install-extension "$(pwd)/vscode-personal-jira-$(node -p "require('./package.json').version").vsix" --force
```

Reload the VS Code windows afterwards (`Developer: Reload Window`). Uninstall with
`code --uninstall-extension kiakimov.vscode-personal-jira`.

## Code style

- `bun run lint`, `bun run format`, `bun run typecheck`.
- Icons: inline [Lucide](https://lucide.dev/) SVG in webviews, codicons in the tree and menus.
- Pull requests need passing `bun run ci` and a short description of the user-visible change.

## Releases

Add release notes to `## [Unreleased]` in `CHANGELOG.md`. `bun run release` bumps the version and tags it.
GitHub Actions are disabled for this repository; build and install the `.vsix` locally.

## License

By contributing, you agree that your contributions are licensed under the MIT License.
