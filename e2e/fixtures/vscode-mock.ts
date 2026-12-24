/**
 * VS Code API Mock for Playwright webview testing
 *
 * This mock implements the acquireVsCodeApi() function that webviews use to
 * communicate with the VS Code extension host. In tests, messages are captured
 * and can be inspected/responded to.
 *
 * Usage in Playwright tests:
 *
 *   import { installVsCodeMock, getPostedMessages, postMessageToWebview } from './fixtures/vscode-mock';
 *
 *   test('sends message on button click', async ({ page }) => {
 *     await openJira(page, listPayload()); // installs this mock and sends a collection
 *     await page.getByTestId('refresh').click();
 *
 *     const messages = await getPostedMessages(page);
 *     expect(messages).toContainEqual({ type: 'refresh' });
 *   });
 */

import type { Page } from '@playwright/test';

export interface VsCodeMessage {
  type: string;
  [key: string]: unknown;
}

/**
 * Install the VS Code API mock on a page before navigation.
 * Must be called before page.goto().
 *
 * @param initialState Webview state as saved before a reload.
 */
export async function installVsCodeMock(page: Page, initialState?: unknown): Promise<void> {
  await page.addInitScript((initial: unknown) => {
    // Storage for captured messages and state
    const postedMessages: Array<{ type: string; [key: string]: unknown }> = [];
    let webviewState: unknown = initial;

    // Mock implementation of acquireVsCodeApi
    function createMockVsCodeApi() {
      return {
        postMessage: (message: { type: string; [key: string]: unknown }) => {
          console.log('[vscode-mock] postMessage:', message);
          postedMessages.push(message);
        },
        getState: () => webviewState,
        setState: (state: unknown) => {
          webviewState = state;
          return state;
        },
      };
    }

    // Install on window
    (
      window as unknown as { acquireVsCodeApi: () => ReturnType<typeof createMockVsCodeApi> }
    ).acquireVsCodeApi = createMockVsCodeApi;

    // Expose helper functions for test access
    (
      window as unknown as {
        __vscodeTestHelpers: {
          getPostedMessages: () => typeof postedMessages;
          clearPostedMessages: () => void;
          getState: () => unknown;
        };
      }
    ).__vscodeTestHelpers = {
      getPostedMessages: () => [...postedMessages],
      clearPostedMessages: () => {
        postedMessages.length = 0;
      },
      getState: () => webviewState,
    };
  }, initialState);
}

/**
 * Get all messages posted by the webview to the extension
 */
export async function getPostedMessages(page: Page): Promise<VsCodeMessage[]> {
  return await page.evaluate(() => {
    const helpers = (
      window as unknown as { __vscodeTestHelpers: { getPostedMessages: () => VsCodeMessage[] } }
    ).__vscodeTestHelpers;
    return helpers.getPostedMessages();
  });
}

/**
 * Clear all posted messages (call before each test interaction)
 */
export async function clearPostedMessages(page: Page): Promise<void> {
  await page.evaluate(() => {
    const helpers = (
      window as unknown as { __vscodeTestHelpers: { clearPostedMessages: () => void } }
    ).__vscodeTestHelpers;
    helpers.clearPostedMessages();
  });
}

/**
 * Send a message to the webview (simulating extension -> webview communication)
 */
export async function postMessageToWebview(page: Page, message: VsCodeMessage): Promise<void> {
  await page.evaluate((msg) => {
    console.log('[vscode-mock] Sending message to webview:', msg);
    window.dispatchEvent(new MessageEvent('message', { data: msg }));
  }, message);
}
