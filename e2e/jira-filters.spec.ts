/**
 * Local filters: AND across fields, OR within a field, hide done, reset, saved filters.
 */
import { test, expect, type Page } from '@playwright/test';
import { listPayload, LIST_PAYMENTS } from './fixtures/jira-data';
import { expectSent, host, openJira, sentOfType, hideDone } from './fixtures/jira-page';

test.use({ viewport: { width: 1280, height: 800 } });

async function visibleKeys(page: Page): Promise<string[]> {
  return page
    .locator('tbody tr')
    .evaluateAll((rows) =>
      rows.map((row) => row.getAttribute('data-testid')?.replace('row-', '') ?? '')
    );
}

async function pick(page: Page, filter: string, option: string) {
  await page.getByTestId(`filter-${filter}`).click();
  await page.getByTestId(`filter-${filter}-options`).getByLabel(option, { exact: true }).check();
  await page.keyboard.press('Escape');
}

test('values of one field combine with OR, fields combine with AND', async ({ page }) => {
  await openJira(page, listPayload());

  await pick(page, 'jira-priority', 'Medium');
  await pick(page, 'jira-priority', 'Low');
  expect(await visibleKeys(page)).toEqual(['ALPHA-1', 'ALPHA-3', 'BETA-7', 'BETA-8']);

  await pick(page, 'project', 'BETA');
  expect(await visibleKeys(page)).toEqual(['BETA-7', 'BETA-8']);

  const last = await expectSent(page, 'setView');
  expect(last.patch).toEqual({
    filters: { jiraPriorities: ['Medium', 'Low'], projects: ['BETA'] },
  });
});

test('hide done, personal priority and reset', async ({ page }) => {
  await openJira(page, listPayload());

  await hideDone(page);
  expect(await visibleKeys(page)).toEqual(['ALPHA-1', 'ALPHA-2', 'BETA-7', 'BETA-8']);

  await pick(page, 'personal', 'No personal priority');
  expect(await visibleKeys(page)).toEqual(['BETA-8']);
  await expect(page.getByTestId('filter-count')).toHaveText('1 of 5');

  await page.getByTestId('filter-reset').click();
  expect(await visibleKeys(page)).toEqual(['ALPHA-1', 'ALPHA-2', 'ALPHA-3', 'BETA-7', 'BETA-8']);
  const patches = (await sentOfType(page, 'setView')).map((message) => message.patch);
  expect(patches[0]).toEqual({ filters: { hideDone: true } });
  expect(patches[patches.length - 1]).toEqual({ filters: {} });
});

test('Reset and Save… have short labels and say what they do in the tooltip', async ({ page }) => {
  await openJira(page, listPayload());
  const reset = page.getByTestId('filter-reset');
  const save = page.getByTestId('save-filter');
  await expect(reset).toHaveText('Reset');
  await expect(reset).toHaveAttribute(
    'title',
    'Clear all filters, including the text filter. Sorting is kept.'
  );
  await expect(save).toHaveText('Save…');
  await expect(save).toHaveAttribute(
    'title',
    'Save the current filters under a name to apply them later.'
  );

  // The empty list has its own Reset with the same tooltip.
  await page.getByTestId('filter-text').fill('no such issue');
  const emptyReset = page.getByTestId('list-empty').getByRole('button', { name: 'Reset' });
  await expect(emptyReset).toHaveAttribute(
    'title',
    'Clear all filters, including the text filter. Sorting is kept.'
  );
  await emptyReset.click();
  expect(await visibleKeys(page)).toEqual(['ALPHA-1', 'ALPHA-2', 'ALPHA-3', 'BETA-7', 'BETA-8']);
});

test('text filter is debounced and keeps the manual order', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('filter-text').pressSequentially('pay');
  expect(await visibleKeys(page)).toEqual(['BETA-7', 'BETA-8']);
  const message = await expectSent(page, 'setView');
  expect(message.patch).toEqual({ filters: { text: 'pay' } });
  expect(await sentOfType(page, 'setView')).toHaveLength(1);
});

test('saves, applies and deletes named filters', async ({ page }) => {
  await openJira(page, listPayload());
  await hideDone(page);
  await page.getByTestId('save-filter').click();
  await page.getByTestId('save-filter-name').fill('Open work');
  await page.getByTestId('save-filter-name').press('Enter');

  let message = await expectSent(page, 'setView');
  expect(message.patch).toEqual({
    savedFilters: [{ name: 'Open work', filters: { hideDone: true } }],
  });

  await page.getByTestId('filter-reset').click();
  await page.getByTestId('saved-filters').click();
  await page
    .getByTestId('saved-filters-list')
    .getByRole('button', { name: 'Open work', exact: true })
    .click();
  await expect(page.getByTestId('filter-status')).toHaveText('Status (−done)');
  await page.getByTestId('filter-status').click();
  await expect(page.getByTestId('filter-hide-done')).toBeChecked();
  await page.keyboard.press('Escape');

  await page.getByTestId('saved-filters').click();
  await page.getByLabel('Delete saved filters Open work').click();
  message = await expectSent(page, 'setView');
  expect(message.patch).toEqual({ savedFilters: [] });
});

test('filter by list hides issues that are not in the chosen list', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('filter-lists').click();
  const options = page.getByTestId('filter-lists-options');
  await expect(options.getByLabel('Work / Today', { exact: true })).toBeVisible();
  await options.getByLabel('Work / Payments', { exact: true }).check();
  await page.keyboard.press('Escape');

  expect(await visibleKeys(page)).toEqual(['BETA-7', 'BETA-8']);
  const message = await expectSent(page, 'setView');
  expect(message.patch).toEqual({ filters: { lists: ['list-payments'] } });
});

test('a second checkbox hides issues with a value', async ({ page }) => {
  await openJira(page, listPayload());
  const all = await visibleKeys(page);

  await page.getByTestId('filter-status').click();
  const options = page.getByTestId('filter-status-options');
  await options.getByLabel('Hide Done', { exact: true }).check();
  await page.keyboard.press('Escape');
  const withoutDone = await visibleKeys(page);
  expect(withoutDone.length).toBeLessThan(all.length);
  await expect(page.getByTestId('filter-status')).toHaveText(/Status \(−1\)/);
  expect((await expectSent(page, 'setView')).patch).toEqual({
    filters: { exclude: { statuses: ['Done'] } },
  });

  // Showing a hidden value moves it from Hide to Show.
  await page.getByTestId('filter-status').click();
  await options.getByLabel('Done', { exact: true }).check();
  await expect(options.getByLabel('Hide Done', { exact: true })).not.toBeChecked();
  await page.keyboard.press('Escape');
  expect((await expectSent(page, 'setView')).patch).toEqual({ filters: { statuses: ['Done'] } });

  // And back, with the keyboard.
  await page.getByTestId('filter-status').click();
  await options.getByLabel('Hide Done', { exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(options.getByLabel('Done', { exact: true })).not.toBeChecked();
  await options.getByRole('button', { name: 'Clear' }).click();
  await page.keyboard.press('Escape');
  expect(await visibleKeys(page)).toEqual(all);
  expect((await expectSent(page, 'setView')).patch).toEqual({ filters: {} });
});

test('hides issues of a list', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('filter-lists').click();
  await page
    .getByTestId('filter-lists-options')
    .getByLabel('Hide Work / Payments', { exact: true })
    .check();
  await page.keyboard.press('Escape');
  expect((await expectSent(page, 'setView')).patch).toEqual({
    filters: { exclude: { lists: [LIST_PAYMENTS] } },
  });
  await expect(page.getByTestId('filter-lists')).toHaveText(/Lists \(−1\)/);
});

test('checkboxes have clear names and active values stay in the menu', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('filter-status').click();
  const options = page.getByTestId('filter-status-options');
  // R4: one name per control; the label of the value toggles only "Show".
  await options.getByText('Done', { exact: true }).click();
  await expect(options.getByRole('checkbox', { name: 'Done', exact: true })).toBeChecked();
  await expect(options.getByRole('checkbox', { name: 'Hide Done', exact: true })).not.toBeChecked();
  await options.getByRole('checkbox', { name: 'Hide To Do', exact: true }).check();
  await page.keyboard.press('Escape');

  // R2: values that no row has any more stay in the menu while they are active.
  const payload = listPayload();
  payload.rows = payload.rows.filter((row) => !['Done', 'To Do'].includes(row.issue.status));
  await host(page, {
    type: 'collection',
    payload: {
      ...payload,
      view: { ...payload.view, filters: { statuses: ['Done'], exclude: { statuses: ['To Do'] } } },
    },
  });
  await page.getByTestId('filter-status').click();
  await expect(options.getByRole('checkbox', { name: 'Done', exact: true })).toBeChecked();
  await expect(options.getByRole('checkbox', { name: 'Hide To Do', exact: true })).toBeChecked();
});

test('filters without a choice are hidden until one of their values is active', async ({
  page,
}) => {
  // Every row has the type Task and the reporter Grace Sample.
  await openJira(page, listPayload());
  await expect(page.getByTestId('filter-status')).toBeVisible();
  await expect(page.getByTestId('filter-type')).toHaveCount(0);
  await expect(page.getByTestId('filter-reporter')).toHaveCount(0);

  const payload = listPayload();
  await host(page, {
    type: 'collection',
    payload: { ...payload, view: { ...payload.view, filters: { exclude: { types: ['Task'] } } } },
  });
  await expect(page.getByTestId('filter-type')).toBeVisible();
  await expect(page.getByTestId('filter-reporter')).toHaveCount(0);
});

test('the sort and the count share one line', async ({ page }) => {
  const payload = listPayload();
  await openJira(page, {
    ...payload,
    view: { ...payload.view, sort: { column: 'jiraPriority', direction: 'asc' } },
  });
  await expect(page.getByTestId('filter-count')).toHaveText('Jira priority (asc)');
  await hideDone(page);
  await expect(page.getByTestId('filter-count')).toHaveText('Jira priority (asc), 4 of 5');
  await page.getByTestId('my-order').click();
  await expect(page.getByTestId('filter-count')).toHaveText('4 of 5');
});

test('clearing the last value of a filter without a choice keeps the keyboard focus', async ({
  page,
}) => {
  const payload = listPayload();
  await openJira(page, {
    ...payload,
    view: { ...payload.view, filters: { exclude: { types: ['Task'] } } },
  });
  await page.getByTestId('filter-type').click();
  const hide = page.getByTestId('filter-type-options').getByRole('checkbox', { name: 'Hide Task' });
  await hide.focus();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('filter-type')).toHaveCount(0);
  await expect(page.getByTestId('filter-text')).toBeFocused();
});

test('filter buttons and selects have no frame, an active one is bold; text fields have a frame', async ({
  page,
}) => {
  const payload = listPayload();
  await openJira(page, {
    ...payload,
    view: { ...payload.view, filters: { statuses: ['Done'], personalDue: 'overdue' } },
  });
  await page.getByTestId('filter-text').evaluate((element) => (element as HTMLElement).blur());
  const style = (testId: string) =>
    page
      .getByTestId(testId)
      .evaluate((element) => [
        getComputedStyle(element).borderTopColor,
        getComputedStyle(element).fontWeight,
      ]);
  const none = 'rgba(0, 0, 0, 0)';
  expect(await style('filter-project')).toEqual([none, '400']);
  expect(await style('filter-status')).toEqual([none, '600']);
  expect(await style('filter-updated')).toEqual([none, '400']);
  expect(await style('filter-placement')).toEqual([none, '400']);
  expect(await style('filter-due')).toEqual([none, '600']);
  // The text filter looks like a VS Code input also without the focus.
  const search = page.getByTestId('filter-text').locator('..');
  const frame = () =>
    search.evaluate((element) => [
      getComputedStyle(element).borderTopColor,
      getComputedStyle(element).backgroundColor,
    ]);
  const [blurredBorder, blurredBackground] = await frame();
  expect(blurredBorder).not.toBe(none);
  expect(blurredBackground).not.toBe(none);
  // The search icon has the color of the typed text, which suits the input background.
  const colors = await search.evaluate((element) => [
    getComputedStyle(element.querySelector('svg')!).color,
    getComputedStyle(element.querySelector('input')!).color,
  ]);
  expect(colors[0]).toBe(colors[1]);
  // The focused field shows where the keyboard is, also a select reached with Tab.
  await page.getByTestId('filter-text').focus();
  expect((await frame())[0]).not.toBe(blurredBorder);
  await page.getByTestId('filter-updated').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('filter-updated')).toBeFocused();
  expect((await style('filter-updated'))[0]).not.toBe(none);

  // The name field of Save… keeps the input frame once it loses the focus.
  await page.getByTestId('save-filter').click();
  const name = page.getByTestId('save-filter-name');
  await name.evaluate((element) => (element as HTMLElement).blur());
  expect(
    await name.evaluate((element) => [
      getComputedStyle(element).borderTopColor,
      getComputedStyle(element).backgroundColor,
    ])
  ).not.toContain(none);
});

test('Hide all done statuses lives in the Status menu and Clear resets it', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('filter-status').click();
  await page.getByTestId('filter-hide-done').check();
  await expect(page.getByTestId('filter-status')).toHaveText('Status (−done)');
  expect(await visibleKeys(page)).toEqual(['ALPHA-1', 'ALPHA-2', 'BETA-7', 'BETA-8']);
  await page.getByTestId('filter-status-options').getByLabel('To Do', { exact: true }).check();
  expect((await expectSent(page, 'setView')).patch).toEqual({
    filters: { hideDone: true, statuses: ['To Do'] },
  });

  // Clear keeps the focus on the filter button, which stays.
  await page.getByTestId('filter-status-options').getByRole('button', { name: 'Clear' }).focus();
  await page.keyboard.press('Enter');
  expect((await expectSent(page, 'setView')).patch).toEqual({ filters: {} });
  await expect(page.getByTestId('filter-status')).toBeFocused();
});

test('Status stays while some issue is done, even with one status', async ({ page }) => {
  const payload = listPayload();
  const rows = payload.rows.map((row) => ({
    ...row,
    issue: { ...row.issue, status: 'Closed', statusCategory: 'done' as const },
  }));
  await openJira(page, { ...payload, rows });
  await page.getByTestId('filter-status').focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('filter-hide-done').focus();
  await page.keyboard.press('Space');
  expect((await expectSent(page, 'setView')).patch).toEqual({ filters: { hideDone: true } });
  await expect(page.getByTestId('filter-status')).toHaveText('Status (−done)');
});
