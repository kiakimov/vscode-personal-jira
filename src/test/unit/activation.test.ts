import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { JiraPersonal } from '../../app/JiraPersonal';
import { activate } from '../../extension';

const manifest = JSON.parse(
  readFileSync(path.join(__dirname, '../../../package.json'), 'utf8')
) as {
  contributes: {
    commands: Array<{ command: string }>;
    menus: Record<string, Array<{ command: string }>>;
  };
  extensionKind: string[];
  activationEvents: string[];
};

describe('activation', () => {
  it('registers every contributed command without a workspace and creates no workspace files', async () => {
    const storage = mkdtempSync(path.join(tmpdir(), 'jira-personal-activation-'));
    const workspace = mkdtempSync(path.join(tmpdir(), 'jira-personal-workspace-'));
    (vscode.window as unknown as { createTreeView: unknown }).createTreeView = vi.fn(() => ({
      visible: false,
      dispose: vi.fn(),
      onDidChangeVisibility: vi.fn(() => ({ dispose: vi.fn() })),
    }));
    const registered: string[] = [];
    vi.mocked(vscode.commands.registerCommand).mockImplementation((command: string) => {
      registered.push(command);
      return { dispose: vi.fn() };
    });
    const context = {
      subscriptions: [] as Array<{ dispose(): void }>,
      extensionUri: { fsPath: '/ext' },
      globalStorageUri: { fsPath: storage },
      secrets: { get: vi.fn(async () => undefined), store: vi.fn(), delete: vi.fn() },
    };

    await activate(context as never);

    const contributed = manifest.contributes.commands.map((item) => item.command).sort();
    expect(registered.sort()).toEqual(contributed);
    const menuCommands = Object.values(manifest.contributes.menus)
      .flat()
      .map((item) => item.command);
    expect(menuCommands.filter((command) => !contributed.includes(command))).toEqual([]);
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
      'setContext',
      'jiraPersonal.signedIn',
      false
    );
    expect(readdirSync(workspace)).toEqual([]);
    expect(manifest.extensionKind).toEqual(['workspace']);
    context.subscriptions.forEach((item) => item.dispose());
  });
});

describe('background refresh', () => {
  const window = vscode.window as unknown as { createTreeView: unknown };
  const originalTreeView = window.createTreeView;
  const config = vi.mocked(vscode.workspace.getConfiguration);
  const originalConfig = config.getMockImplementation();
  const disposers: Array<() => void> = [];

  async function activateWith(settings: Record<string, unknown>) {
    const storage = mkdtempSync(path.join(tmpdir(), 'jira-personal-timer-'));
    let onVisibility: ((event: { visible: boolean }) => void) | undefined;
    const treeView = {
      visible: false,
      dispose: vi.fn(),
      onDidChangeVisibility: vi.fn((listener: (event: { visible: boolean }) => void) => {
        onVisibility = listener;
        return { dispose: vi.fn() };
      }),
    };
    window.createTreeView = vi.fn(() => treeView);
    config.mockImplementation(
      () =>
        ({
          get: (key: string, fallback?: unknown) => (key in settings ? settings[key] : fallback),
        }) as never
    );
    const refresh = vi.spyOn(JiraPersonal.prototype, 'refreshIfDue').mockResolvedValue();
    const context = {
      subscriptions: [] as Array<{ dispose(): void }>,
      extensionUri: { fsPath: '/ext' },
      globalStorageUri: { fsPath: storage },
      secrets: { get: vi.fn(async () => undefined), store: vi.fn(), delete: vi.fn() },
    };
    await activate(context as never);
    disposers.push(() => context.subscriptions.forEach((item) => item.dispose()));
    return {
      refresh,
      treeView,
      show: () => {
        treeView.visible = true;
        onVisibility?.({ visible: true });
      },
    };
  }

  afterEach(() => {
    disposers.splice(0).forEach((dispose) => dispose());
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.createTreeView = originalTreeView;
    config.mockImplementation(originalConfig!);
  });

  it('starts with VS Code', () => {
    expect(manifest.activationEvents).toEqual(['onStartupFinished']);
  });

  it('refreshes with every view closed while Notifications are on', async () => {
    vi.useFakeTimers();
    const { refresh } = await activateWith({});
    vi.advanceTimersByTime(5 * 60_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes only for a visible view while Notifications are off', async () => {
    vi.useFakeTimers();
    const { refresh, treeView } = await activateWith({ 'notifications.enabled': false });
    vi.advanceTimersByTime(5 * 60_000);
    expect(refresh).not.toHaveBeenCalled();
    treeView.visible = true;
    vi.advanceTimersByTime(5 * 60_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('checks for fresh data when the sidebar opens', async () => {
    const { refresh, show } = await activateWith({
      'notifications.enabled': false,
      refreshIntervalMinutes: 0,
    });
    show();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
