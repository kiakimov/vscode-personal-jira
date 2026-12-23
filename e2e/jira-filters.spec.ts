/**
 * Local filters: AND across fields, OR within a field, hide done, reset, saved filters.
 */
import { test, expect, type Page } from '@playwright/test';
import { listPayload } from './fixtures/jira-data';
import { expectSent, openJira, sentOfType } from './fixtures/jira-page';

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

  await page.getByTestId('filter-hide-done').check();
  expect(await visibleKeys(page)).toEqual(['ALPHA-1', 'ALPHA-2', 'BETA-7', 'BETA-8']);

  await pick(page, 'personal', 'No personal priority');
  expect(await visibleKeys(page)).toEqual(['BETA-8']);
  await expect(page.getByTestId('filter-count')).toHaveText('Showing 1 of 5');

  await page.getByTestId('filter-reset').click();
  expect(await visibleKeys(page)).toEqual(['ALPHA-1', 'ALPHA-2', 'ALPHA-3', 'BETA-7', 'BETA-8']);
  const patches = (await sentOfType(page, 'setView')).map((message) => message.patch);
  expect(patches[0]).toEqual({ filters: { hideDone: true } });
  expect(patches[patches.length - 1]).toEqual({ filters: {} });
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
  await page.getByTestId('filter-hide-done').check();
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
  await expect(page.getByTestId('filter-hide-done')).toBeChecked();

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
