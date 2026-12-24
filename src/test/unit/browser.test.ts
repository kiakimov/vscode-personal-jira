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
  it('opens each issue in its own tab and shows an open issue again', async () => {
    await openLink(`${SITE}/browse/ALPHA-1`, SITE);
    await openLink(`${SITE}/browse/ALPHA-2?focusedCommentId=5`, SITE);
    await openLink(`${SITE}/jira/browse/alpha-3`, SITE);
    // Jira Cloud redirects /browse/KEY to /jira/browse/KEY; the filter matches both.
    expect(vi.mocked(vscode.commands.executeCommand).mock.calls).toEqual([
      [
        INTEGRATED_BROWSER_COMMAND,
        {
          url: `${SITE}/browse/ALPHA-1`,
          openToSide: false,
          reuseUrlFilter: `${SITE}/{browse,jira/browse}/ALPHA-1`,
        },
      ],
      [
        INTEGRATED_BROWSER_COMMAND,
        {
          url: `${SITE}/browse/ALPHA-2?focusedCommentId=5`,
          openToSide: false,
          reuseUrlFilter: `${SITE}/{browse,jira/browse}/ALPHA-2`,
        },
      ],
      [
        INTEGRATED_BROWSER_COMMAND,
        {
          url: `${SITE}/jira/browse/alpha-3`,
          openToSide: false,
          reuseUrlFilter: `${SITE}/{browse,jira/browse}/ALPHA-3`,
        },
      ],
    ]);
    expect(vscode.env.openExternal).not.toHaveBeenCalled();
    // The command list is read once, not on every click.
    expect(vscode.commands.getCommands).toHaveBeenCalledTimes(1);
  });

  it('opens other links, boards with selectedIssue and encoded globs in a new tab', async () => {
    for (const url of [
      `${SITE}/jira/software/projects/A/boards/1?selectedIssue=ALPHA-1`,
      `${SITE}/browse/%2A`,
      `${SITE}/other/browse/ALPHA-1`,
      'https://docs.example.com/document?id=1',
      'https://other.example.com/browse/ALPHA-1',
    ]) {
      await openLink(url, SITE);
      expect(vscode.commands.executeCommand).toHaveBeenLastCalledWith(INTEGRATED_BROWSER_COMMAND, {
        url,
        openToSide: false,
      });
    }
  });

  it('uses the system for mailto links and for VS Code without the integrated browser', async () => {
    await openLink('mailto:someone@example.com', SITE);
    vi.mocked(vscode.commands.getCommands).mockResolvedValue([]);
    await openLink(`${SITE}/browse/ALPHA-1`, SITE);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
    expect(vscode.env.openExternal).toHaveBeenCalledTimes(2);
  });
});
