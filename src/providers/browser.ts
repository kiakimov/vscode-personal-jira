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
 * Path of an issue page, for example /browse/ABC-123 or /jira/browse/ABC-123.
 * Keys have no glob characters.
 */
const ISSUE_PATH = /^(?:\/jira)?\/browse\/([A-Z][A-Z0-9_]+-\d+)$/i;

/**
 * Tab filter of an issue page on the Jira site, or undefined for any other
 * link. Jira Cloud redirects /browse/KEY to /jira/browse/KEY, so the filter
 * matches both paths and no other page. The path is checked decoded, as VS
 * Code compares it, and the key in upper case, as Jira shows it.
 */
function issuePage(target: URL, siteUrl: string | undefined): string | undefined {
  if (!siteUrl || target.origin !== new URL(siteUrl).origin) {
    return undefined;
  }
  let path: string;
  try {
    path = decodeURIComponent(target.pathname);
  } catch {
    return undefined;
  }
  const key = ISSUE_PATH.exec(path)?.[1];
  return key ? `${target.origin}/{browse,jira/browse}/${key.toUpperCase()}` : undefined;
}

/**
 * Opens a link in a new browser tab. An issue page of the Jira site that is
 * already open in a tab is shown there instead, so each issue has one tab.
 *
 * @param url     Link to open. Only http and https go to the integrated browser.
 * @param siteUrl Jira site, whose issue pages reuse their tabs.
 */
export async function openLink(url: string, siteUrl?: string): Promise<void> {
  const target = new URL(url);
  if (
    (target.protocol === 'https:' || target.protocol === 'http:') &&
    (await hasIntegratedBrowser())
  ) {
    // VS Code compares the site and the path with the current URL of each open
    // tab and ignores the query, so a tab that moved on to another page is not
    // reused. Other links (boards with selectedIssue, other sites) get a new tab.
    const page = issuePage(target, siteUrl);
    await vscode.commands.executeCommand(INTEGRATED_BROWSER_COMMAND, {
      url,
      // No split: VS Code places a new tab by workbench.browser.newTabPlacement
      // (by default the active editor group); a reused tab stays where it is.
      openToSide: false,
      ...(page ? { reuseUrlFilter: page } : {}),
    });
    return;
  }
  await vscode.env.openExternal(vscode.Uri.parse(url, true));
}

/** Forgets the detected command. Only for tests. */
export function resetBrowserDetectionForTests(): void {
  browserAvailable = false;
}
