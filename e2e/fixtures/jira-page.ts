/**
 * Helpers that open the Jira editor tab fixture with sample data.
 */
import { expect, type Page } from '@playwright/test';
import type { HostToWebview, WebviewToHost } from '../../src/shared/protocol';
import type { CollectionPayload } from '../../src/shared/types';
import {
  clearPostedMessages,
  getPostedMessages,
  installVsCodeMock,
  postMessageToWebview,
} from './vscode-mock';

/** Opens the fixture page and sends a collection. Clears the messages sent before. */
export async function openJira(
  page: Page,
  payload: CollectionPayload,
  options: { light?: boolean; state?: unknown } = {}
): Promise<void> {
  await installVsCodeMock(page, options.state);
  await page.goto(options.light ? '/jira-light.html' : '/jira.html');
  await expect
    .poll(async () => (await sent(page)).some((message) => message.type === 'ready'))
    .toBe(true);
  await host(page, { type: 'collection', payload });
  await expect(page.getByTestId('collection-title')).toHaveText(payload.title);
  await clearPostedMessages(page);
}

/** Sends a host message to the webview. */
export async function host(page: Page, message: HostToWebview): Promise<void> {
  await postMessageToWebview(page, message as unknown as { type: string });
}

/** Messages sent by the webview. */
export async function sent(page: Page): Promise<WebviewToHost[]> {
  return (await getPostedMessages(page)) as unknown as WebviewToHost[];
}

/** Messages of one type sent by the webview. */
export async function sentOfType<T extends WebviewToHost['type']>(
  page: Page,
  type: T
): Promise<Extract<WebviewToHost, { type: T }>[]> {
  return (await sent(page)).filter(
    (message): message is Extract<WebviewToHost, { type: T }> => message.type === type
  );
}

/** Waits until a message of the type arrives and returns the last one. */
export async function expectSent<T extends WebviewToHost['type']>(
  page: Page,
  type: T
): Promise<Extract<WebviewToHost, { type: T }>> {
  await expect.poll(async () => (await sentOfType(page, type)).length).toBeGreaterThan(0);
  const messages = await sentOfType(page, type);
  return messages[messages.length - 1];
}

/** Checks "Hide all done statuses" in the Status filter menu and closes the menu. */
export async function hideDone(page: Page): Promise<void> {
  await page.getByTestId('filter-status').click();
  await page.getByTestId('filter-hide-done').check();
  await page.keyboard.press('Escape');
}
