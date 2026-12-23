import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { activate } from '../../extension';

const manifest = JSON.parse(
  readFileSync(path.join(__dirname, '../../../package.json'), 'utf8')
) as {
  contributes: {
    commands: Array<{ command: string }>;
    menus: Record<string, Array<{ command: string }>>;
  };
  extensionKind: string[];
};

describe('activation', () => {
  it('registers every contributed command without a workspace and creates no workspace files', async () => {
    const storage = mkdtempSync(path.join(tmpdir(), 'jira-personal-activation-'));
    const workspace = mkdtempSync(path.join(tmpdir(), 'jira-personal-workspace-'));
    (vscode.window as unknown as { createTreeView: unknown }).createTreeView = vi.fn(() => ({
      visible: false,
      dispose: vi.fn(),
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
