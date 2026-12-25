import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { JiraPersonal } from '../../app/JiraPersonal';
import { emptyDoc } from '../../core/personal';
import { activate } from '../../extension';
import { JiraPanel } from '../../providers/JiraPanel';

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

  /**
   * Activates the extension.
   *
   * @param settings   Values of the jiraPersonal settings.
   * @param duringStart Sidebar visibility changes that VS Code reports while the extension starts.
   */
  async function activateWith(settings: Record<string, unknown>, duringStart?: boolean[]) {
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
    const setVisible = (visible: boolean) => {
      treeView.visible = visible;
      onVisibility?.({ visible });
    };
    if (duringStart) {
      vi.spyOn(JiraPersonal.prototype, 'start').mockImplementation(async () => {
        duringStart.forEach(setVisible);
      });
    }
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
      show: () => setVisible(true),
      hide: () => setVisible(false),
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

  it('clamps the list font size to the range of the setting and keeps no value as default', async () => {
    const sizes: Array<number | undefined> = [];
    vi.spyOn(JiraPersonal.prototype, 'start').mockImplementation(async function (
      this: JiraPersonal
    ) {
      sizes.push(this.listFontSize);
    });
    for (const value of [undefined, null, 15, 40, 4]) {
      await activateWith(value === undefined ? {} : { listFontSize: value });
    }
    expect(sizes).toEqual([undefined, undefined, 15, 24, 8]);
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

  /** Signs in with a synthetic personal document that has the given unread changes. */
  function signedIn(unread: number) {
    const doc = emptyDoc();
    for (let index = 0; index < unread; index++) {
      doc.updates[String(index)] = { unread: true } as never;
    }
    vi.spyOn(JiraPersonal.prototype, 'store', 'get').mockReturnValue({
      personal: { current: doc },
    } as never);
  }

  /** Records the editor tabs that the extension creates. */
  function tabs() {
    const reveal = vi.fn();
    const create = vi.mocked(vscode.window.createWebviewPanel);
    create.mockReset();
    create.mockImplementation(
      () =>
        ({
          webview: {
            cspSource: 'vscode-resource:',
            asWebviewUri: (uri: { fsPath: string }) => uri.fsPath,
            postMessage: vi.fn(async () => true),
            onDidReceiveMessage: vi.fn(() => ({ dispose: vi.fn() })),
            html: '',
          },
          visible: true,
          reveal,
          onDidDispose: vi.fn(),
          dispose: vi.fn(),
        }) as never
    );
    return { create, reveal, show: vi.spyOn(JiraPanel.prototype, 'show') };
  }

  it('shows Notifications in the tab when the sidebar opens with unread changes', async () => {
    const tab = tabs();
    const sidebar = await activateWith({ refreshIntervalMinutes: 0 });
    signedIn(2);
    sidebar.show();
    expect(tab.show).toHaveBeenLastCalledWith('updated', undefined, true);
    // A new tab keeps the focus in the sidebar.
    expect(tab.create).toHaveBeenCalledWith(
      'jiraPersonal.panel',
      'Personal Jira',
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: true },
      expect.anything()
    );

    sidebar.hide();
    sidebar.show();
    expect(tab.create).toHaveBeenCalledTimes(1);
    expect(tab.reveal).toHaveBeenLastCalledWith(undefined, true);
  });

  it('shows the open tab as it is, or Inbox, when the sidebar opens without unread changes', async () => {
    const tab = tabs();
    const sidebar = await activateWith({ refreshIntervalMinutes: 0 });
    signedIn(0);
    sidebar.show();
    expect(tab.show).toHaveBeenLastCalledWith('inbox', undefined, true);
    expect(tab.create).toHaveBeenCalledTimes(1);

    sidebar.hide();
    sidebar.show();
    // The open tab is only brought to the front, with its collection.
    expect(tab.show).toHaveBeenCalledTimes(1);
    expect(tab.create).toHaveBeenCalledTimes(1);
    expect(tab.reveal).toHaveBeenLastCalledWith(undefined, true);
  });

  it('shows Inbox when Notifications are off, even with unread changes', async () => {
    const tab = tabs();
    const sidebar = await activateWith({
      refreshIntervalMinutes: 0,
      'notifications.enabled': false,
    });
    signedIn(2);
    sidebar.show();
    expect(tab.show).toHaveBeenLastCalledWith('inbox', undefined, true);
  });

  it('opens no tab for the sidebar that VS Code restores at startup', async () => {
    const tab = tabs();
    signedIn(2);
    const sidebar = await activateWith({ refreshIntervalMinutes: 0 }, [true]);
    expect(tab.show).not.toHaveBeenCalled();

    sidebar.hide();
    sidebar.show();
    expect(tab.show).toHaveBeenCalledTimes(1);
  });

  it('shows the tab after the start when the sidebar was hidden and shown during the start', async () => {
    const tab = tabs();
    signedIn(2);
    await activateWith({ refreshIntervalMinutes: 0 }, [true, false, true]);
    expect(tab.show).toHaveBeenCalledTimes(1);
    expect(tab.show).toHaveBeenLastCalledWith('updated', undefined, true);
  });

  it('opens no tab when the sidebar was shown and hidden again during the start', async () => {
    const tab = tabs();
    signedIn(2);
    await activateWith({ refreshIntervalMinutes: 0 }, [true, false, true, false]);
    expect(tab.show).not.toHaveBeenCalled();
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
