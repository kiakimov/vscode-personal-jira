/**
 * Header, undo, sign-in, banners and theme.
 */
import { test, expect } from '@playwright/test';
import { listPayload } from './fixtures/jira-data';
import { expectSent, host, openJira, sentOfType } from './fixtures/jira-page';
import { installVsCodeMock, getPostedMessages } from './fixtures/vscode-mock';

test.use({ viewport: { width: 1280, height: 800 } });

test('undo button and Ctrl/Cmd+Z send undo, but not while typing', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('undo').click();
  await expect.poll(async () => (await sentOfType(page, 'undo')).length).toBe(1);

  await page.getByTestId('row-ALPHA-1').click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await sentOfType(page, 'undo')).length).toBe(2);

  await page.getByTestId('filter-text').fill('abc');
  await page.getByTestId('filter-text').press('ControlOrMeta+z');
  await page.waitForTimeout(100);
  expect(await sentOfType(page, 'undo')).toHaveLength(2);
});

test('undo is disabled without an undo step', async ({ page }) => {
  await openJira(page, listPayload({ canUndo: false }));
  await expect(page.getByTestId('undo')).toBeDisabled();
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForTimeout(100);
  expect(await sentOfType(page, 'undo')).toHaveLength(0);
});

test('shows sync state, errors with Retry and refresh', async ({ page }) => {
  await openJira(page, listPayload());
  await expect(page.getByTestId('sync-status')).toContainText('Updated');

  await host(page, {
    type: 'collection',
    payload: listPayload({ sync: { loading: false, error: 'Network is down' } }),
  });
  await expect(page.getByTestId('sync-error')).toContainText('Network is down');
  await page.getByTestId('retry').click();
  await page.getByTestId('refresh').click();
  await expect.poll(async () => (await sentOfType(page, 'refresh')).length).toBe(2);

  await host(page, {
    type: 'collection',
    payload: listPayload({ sync: { loading: true, progress: 'Page 2' } }),
  });
  await expect(page.getByTestId('sync-status')).toContainText('Page 2');
  await expect(page.getByTestId('refresh')).toBeDisabled();
});

test('incomplete results show a banner', async ({ page }) => {
  await openJira(
    page,
    listPayload({ complete: false, incompleteReason: 'Jira returned only 500 issues' })
  );
  await expect(page.getByTestId('incomplete-banner')).toContainText(
    'Incomplete result: Jira returned only 500 issues'
  );
  await expect(page.getByTestId('incomplete-banner')).toContainText('only to the loaded issues');
});

test('smart lists show a hint and have no reorder handles', async ({ page }) => {
  await openJira(
    page,
    listPayload({
      id: 'container:smart-1',
      kind: 'smart',
      manualOrder: false,
      title: 'Smart: Mine',
    })
  );
  await expect(page.getByTestId('smart-hint')).toHaveText(
    'Contents come from the filter. Manual placement is not possible here.'
  );
  await expect(page.getByTestId('drag-handle-ALPHA-1')).toHaveCount(0);
});

test('folders offer Include nested', async ({ page }) => {
  await openJira(page, listPayload({ id: 'container:folder-work', kind: 'folder', title: 'Work' }));
  await page.getByTestId('include-nested').check();
  expect(await expectSent(page, 'setView')).toMatchObject({ patch: { includeNested: true } });
  await expect(page.getByTestId('drag-handle-ALPHA-1')).toHaveAttribute('aria-disabled', 'true');
});

test('signed-out state offers sign-in', async ({ page }) => {
  await installVsCodeMock(page);
  await page.goto('/jira.html');
  await host(page, { type: 'collection', payload: listPayload({ signedIn: false }) });
  await page.getByTestId('signin-button').click();
  expect(await getPostedMessages(page)).toContainEqual({ type: 'signIn' });
});

test('notices appear as a status message', async ({ page }) => {
  const payload = listPayload();
  await openJira(page, {
    ...payload,
    view: { ...payload.view, sort: { column: 'key', direction: 'asc' } },
  });
  await page.getByTestId('row-ALPHA-1').click();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.getByTestId('notice')).toHaveText(
    'Sorting by column — switch to My order to reorder'
  );
});

test('selectIssue selects the row and opens details', async ({ page }) => {
  await openJira(page, listPayload());
  await host(page, { type: 'selectIssue', issueId: '20007' });
  await expect(page.getByTestId('detail-pane')).toBeVisible();
  await expect(page.getByTestId('row-BETA-7')).toHaveAttribute('aria-selected', 'true');
});

test('light theme renders and priorities are text labels', async ({ page }) => {
  await openJira(page, listPayload(), { light: true });
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(background).toBe('rgb(255, 255, 255)');
  await expect(page.getByTestId('personal-ALPHA-1')).toHaveText('P0');
  await expect(page.getByTestId('personal-ALPHA-1').locator('..')).toHaveAttribute(
    'title',
    'Personal priority (only for you)'
  );
  await expect(page.getByTestId('jira-priority-ALPHA-1')).toHaveText('Medium');
});

test('UI state survives a reload of the webview', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-BETA-7').dblclick();
  const state = await page.evaluate(() =>
    (
      window as unknown as { __vscodeTestHelpers: { getState: () => unknown } }
    ).__vscodeTestHelpers.getState()
  );
  expect(state).toMatchObject({
    ui: { 'container:list-today': { selected: ['20007'], detailId: '20007' } },
  });
});

test('My order and Columns sit in the header of the table and the compact list', async ({
  page,
}) => {
  const payload = listPayload();
  await openJira(page, {
    ...payload,
    view: { ...payload.view, sort: { column: 'key', direction: 'desc' } },
  });
  const header = page.locator('header');
  await expect(header.getByTestId('my-order')).toHaveAttribute('aria-pressed', 'false');
  await expect(header.getByTestId('columns-menu')).toBeVisible();

  await host(page, {
    type: 'collection',
    payload: {
      ...payload,
      view: { ...payload.view, mode: 'compact', sort: { column: 'key', direction: 'desc' } },
    },
  });
  await expect(header.getByTestId('columns-menu')).toHaveCount(0);
  await header.getByTestId('my-order').click();
  expect((await expectSent(page, 'setView')).patch).toEqual({ sort: null });

  await host(page, {
    type: 'collection',
    payload: { ...payload, view: { ...payload.view, mode: 'board' } },
  });
  await expect(page.getByTestId('my-order')).toHaveCount(0);
});

test('the Columns menu stays inside a narrow window and scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 260 });
  await openJira(page, listPayload());
  await page.getByTestId('columns-menu').focus();
  await page.keyboard.press('Enter');
  const popup = page.getByTestId('columns-menu-popup');
  const box = (await popup.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y + box.height).toBeLessThanOrEqual(260);
  const last = popup.locator('input[type="checkbox"]').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await last.focus();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(page.getByTestId('columns-menu')).toBeFocused();
});

test('a click outside closes the Columns menus of the table and the board', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('columns-menu').click();
  await expect(page.getByTestId('columns-menu-popup')).toBeVisible();
  await page.getByTestId('collection-title').click();
  await expect(page.getByTestId('columns-menu-popup')).toHaveCount(0);

  await page.getByTestId('view-board').click();
  await page.getByTestId('board-columns').click();
  await expect(page.getByTestId('board-columns-popup')).toBeVisible();
  await page.getByTestId('collection-title').click();
  await expect(page.getByTestId('board-columns-popup')).toHaveCount(0);
});

test('an open Columns menu is restored after a reload and closes for good', async ({ page }) => {
  const payload = listPayload();
  const state = {
    ui: {
      [payload.id]: {
        selected: [],
        focused: null,
        detailId: null,
        scrollTop: 0,
        columnMenuOpen: true,
        calendarMonth: '2026-03',
      },
    },
  };
  await openJira(page, payload, { state });
  await expect(page.getByTestId('columns-menu-popup')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('columns-menu-popup')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __vscodeTestHelpers: {
                getState: () => { ui: Record<string, { columnMenuOpen: boolean }> };
              };
            }
          ).__vscodeTestHelpers.getState().ui
      )
    )
    .toMatchObject({ [payload.id]: { columnMenuOpen: false } });
});
