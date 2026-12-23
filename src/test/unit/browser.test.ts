import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import {
  INTEGRATED_BROWSER_COMMAND,
  openLink,
  resetBrowserDetectionForTests,
} from '../../providers/browser';

const SITE = 'https://example.atlassian.net';

beforeEach(() => {
  resetBrowserDetectionForTests();
  vi.mocked(vscode.commands.executeCommand).mockClear();
  vi.mocked(vscode.env.openExternal).mockClear();
  vi.mocked(vscode.commands.getCommands).mockClear();
  vi.mocked(vscode.commands.getCommands).mockResolvedValue([INTEGRATED_BROWSER_COMMAND]);
});

describe('openLink', () => {
  it('opens Jira links in one reused integrated browser tab without a split', async () => {
    await openLink(`${SITE}/browse/ALPHA-1`, SITE);
    await openLink(`${SITE}/browse/ALPHA-2`, SITE);
    expect(vscode.commands.executeCommand).toHaveBeenLastCalledWith(INTEGRATED_BROWSER_COMMAND, {
      url: `${SITE}/browse/ALPHA-2`,
      openToSide: false,
      reuseUrlFilter: `${SITE}/**`,
    });
    expect(vscode.env.openExternal).not.toHaveBeenCalled();
    // The command list is read once, not on every click.
    expect(vscode.commands.getCommands).toHaveBeenCalledTimes(1);
  });

  it('opens links to other sites in a new integrated browser tab', async () => {
    await openLink('https://docs.example.com/page', SITE);
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith(INTEGRATED_BROWSER_COMMAND, {
      url: 'https://docs.example.com/page',
      openToSide: false,
    });
  });

  it('uses the system for mailto links and for VS Code without the integrated browser', async () => {
    await openLink('mailto:someone@example.com', SITE);
    vi.mocked(vscode.commands.getCommands).mockResolvedValue([]);
    await openLink(`${SITE}/browse/ALPHA-1`, SITE);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
    expect(vscode.env.openExternal).toHaveBeenCalledTimes(2);
  });
});
