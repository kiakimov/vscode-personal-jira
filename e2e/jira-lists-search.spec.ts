/**
 * List navigation (chips, list bar, intersections) and the Jira search collection.
 */
import { test, expect } from '@playwright/test';
import { defaultViewState } from '../src/shared/types';
import {
  listPayload,
  listsPayload,
  LIST_LATER,
  LIST_PAYMENTS,
  LIST_TODAY,
  searchPayload,
  searchState,
} from './fixtures/jira-data';
import { expectSent, host, openJira, sentOfType } from './fixtures/jira-page';

test.use({ viewport: { width: 1280, height: 800 } });

test('list chips on rows open that list without selecting the row', async ({ page }) => {
  await openJira(page, listPayload());
  const row = page.getByTestId('row-BETA-7');
  const chip = row.getByTestId(`list-chip-${LIST_PAYMENTS}`);
  await expect(chip).toHaveText('Payments');
  await expect(chip).toHaveAttribute('title', 'Open Work / Payments');
  await chip.click();
  expect(await expectSent(page, 'openLists')).toEqual({
    type: 'openLists',
    containerIds: [LIST_PAYMENTS],
  });
  await expect(page.getByTestId('selection-hint')).toBeVisible();

  // The open list itself gets no chip on its own rows.
  await expect(row.getByTestId(`list-chip-${LIST_TODAY}`)).toHaveCount(0);

  // Keyboard: the chip is a button.
  await chip.focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await sentOfType(page, 'openLists')).length).toBe(2);
  expect((await sentOfType(page, 'openLists'))[1].containerIds).toEqual([LIST_PAYMENTS]);
  await expect(page.getByTestId('detail-pane')).toHaveCount(0);
});

test('compact rows and board cards show list chips', async ({ page }) => {
  await openJira(page, listPayload({ view: { ...defaultViewState(), mode: 'compact' } }));
  await page.getByTestId('row-BETA-8').getByTestId(`list-chip-${LIST_PAYMENTS}`).click();
  expect(await expectSent(page, 'openLists')).toEqual({
    type: 'openLists',
    containerIds: [LIST_PAYMENTS],
  });

  await page.getByTestId('view-board').click();
  await page
    .getByTestId(`card-${LIST_LATER}-GAMMA-1`)
    .getByTestId(`list-chip-${LIST_LATER}`)
    .click();
  await expect.poll(async () => (await sentOfType(page, 'openLists')).length).toBe(2);
  expect((await sentOfType(page, 'openLists'))[1].containerIds).toEqual([LIST_LATER]);
});

test('list bar: the list chip is fixed and a facet narrows the selection', async ({ page }) => {
  await openJira(page, listPayload());
  const bar = page.getByTestId('list-bar');
  await expect(bar.getByTestId(`selected-list-${LIST_TODAY}`)).toHaveText('Work / Today');
  await expect(bar.getByTestId(`remove-list-${LIST_TODAY}`)).toHaveCount(0);

  await bar.getByTestId(`facet-${LIST_PAYMENTS}`).click();
  expect(await expectSent(page, 'openLists')).toEqual({
    type: 'openLists',
    containerIds: [LIST_TODAY, LIST_PAYMENTS],
  });
});

test('list bar is hidden for a list without facets', async ({ page }) => {
  await openJira(page, listPayload({ listFacets: [] }));
  await expect(page.getByTestId('list-bar')).toHaveCount(0);
});

test('intersection: removing a selected list sends the remaining ids', async ({ page }) => {
  await openJira(page, listsPayload());
  const bar = page.getByTestId('list-bar');
  await expect(page.getByTestId('row-BETA-7')).toBeVisible();
  await expect(page.getByTestId('row-ALPHA-1')).toHaveCount(0);
  await expect(page.getByTestId('drag-handle-BETA-7')).toHaveCount(0);

  await bar.getByTestId(`remove-list-${LIST_TODAY}`).click();
  expect(await expectSent(page, 'openLists')).toEqual({
    type: 'openLists',
    containerIds: [LIST_PAYMENTS],
  });

  await bar.getByTestId(`facet-${LIST_LATER}`).click();
  await expect.poll(async () => (await sentOfType(page, 'openLists')).length).toBe(2);
  expect((await sentOfType(page, 'openLists'))[1].containerIds).toEqual([
    LIST_TODAY,
    LIST_PAYMENTS,
    LIST_LATER,
  ]);
});

test('intersection with no lists left shows "All my lists"', async ({ page }) => {
  await openJira(page, { ...listsPayload(), selectedLists: [], listFacets: [] });
  await expect(page.getByTestId('list-bar')).toContainText('All my lists');
});

test('search submits the query and shows results with an incomplete banner', async ({ page }) => {
  await openJira(page, searchPayload());
  await page.getByTestId('search-input').fill('jql: project = BETA');
  await page.getByTestId('search-input').press('Enter');
  expect(await expectSent(page, 'search')).toEqual({
    type: 'search',
    query: 'jql: project = BETA',
  });

  await host(page, {
    type: 'search',
    state: searchState({ loading: true, rows: [], progress: 'Page 1' }),
  });
  await expect(page.getByTestId('search-loading')).toContainText('Page 1');

  await host(page, { type: 'search', state: searchState() });
  await expect(page.getByTestId('search-jql')).toContainText('text ~ "payment"');
  await expect(page.getByTestId('search-incomplete')).toContainText(
    'Incomplete: more results in Jira'
  );
  await expect(page.getByTestId('row-BETA-7')).toBeVisible();
  await expect(page.getByTestId('row-ALPHA-1')).toHaveCount(0);

  await page.getByTestId('row-BETA-7').click();
  await expect(page.getByTestId('bulk-move')).toHaveCount(0);
  await page.getByTestId('bulk-add').click();
  expect(await expectSent(page, 'pickTarget')).toEqual({
    type: 'pickTarget',
    mode: 'add',
    issueIds: ['20007'],
  });
});
