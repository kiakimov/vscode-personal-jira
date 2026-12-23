/**
 * Opens links in the VS Code integrated browser.
 *
 * The integrated browser is a real browser view, so Jira pages load there
 * (unlike an iframe, which Jira refuses). Other schemes such as mailto, and
 * VS Code versions without the integrated browser, use the system browser.
 */
import * as vscode from 'vscode';

/** Command of the VS Code integrated browser. */
export const INTEGRATED_BROWSER_COMMAND = 'workbench.action.browser.open';

/**
 * True once the integrated browser command was found. The command list is
 * read only until then, because on Remote SSH every read is a round trip.
 */
let browserAvailable = false;

async function hasIntegratedBrowser(): Promise<boolean> {
  if (!browserAvailable) {
    browserAvailable = (await vscode.commands.getCommands(true)).includes(
      INTEGRATED_BROWSER_COMMAND
    );
  }
  return browserAvailable;
}

/**
 * Opens a link.
 *
 * @param url         Link to open. Only http and https go to the integrated browser.
 * @param reuseOrigin Site whose open browser tab is reused, for example the Jira site.
 *                    Links to other sites open in a new tab.
 */
export async function openLink(url: string, reuseOrigin?: string): Promise<void> {
  const target = new URL(url);
  if (
    (target.protocol === 'https:' || target.protocol === 'http:') &&
    (await hasIntegratedBrowser())
  ) {
    const sameSite = reuseOrigin !== undefined && target.origin === new URL(reuseOrigin).origin;
    await vscode.commands.executeCommand(INTEGRATED_BROWSER_COMMAND, {
      url,
      // No split: VS Code places a new tab by workbench.browser.newTabPlacement
      // (by default the active editor group); a reused tab stays where it is.
      openToSide: false,
      // VS Code matches the filter path as a glob, so "/**" covers every page of the site.
      ...(sameSite ? { reuseUrlFilter: `${target.origin}/**` } : {}),
    });
    return;
  }
  await vscode.env.openExternal(vscode.Uri.parse(url, true));
}

/** Forgets the detected command. Only for tests. */
export function resetBrowserDetectionForTests(): void {
  browserAvailable = false;
}
