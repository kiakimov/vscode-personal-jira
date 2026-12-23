/**
 * List chips stay visible next to long text, show the list name, and the
 * Lists filter stays usable for lists that hold no visible row.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { defaultViewState, type IssueRow } from '../src/shared/types';
import { listPayload, LIST_LATER, LIST_PAYMENTS } from './fixtures/jira-data';
import { expectSent, openJira } from './fixtures/jira-page';

const LONG_SUMMARY = Array.from(
  { length: 40 },
  (_, index) => `very long summary part ${index}`
).join(' ');

function withLongSummary() {
  const payload = listPayload();
  const beta7 = payload.rows[3];
  payload.rows[3] = { ...beta7, issue: { ...beta7.issue, summary: LONG_SUMMARY } };
  return payload;
}

/** Asserts that the chip is in the viewport and inside the box of its container. */
async function expectInside(chip: Locator, container: Locator) {
  await expect(chip).toBeInViewport({ ratio: 1 });
  const chipBox = await chip.boundingBox();
  const containerBox = await container.boundingBox();
  expect(chipBox).not.toBeNull();
  expect(containerBox).not.toBeNull();
  expect(chipBox!.x).toBeGreaterThanOrEqual(containerBox!.x);
  expect(chipBox!.x + chipBox!.width).toBeLessThanOrEqual(
    containerBox!.x + containerBox!.width + 0.5
  );
}

async function visibleKeys(page: Page): Promise<string[]> {
  return page
    .locator('tbody tr')
    .evaluateAll((rows) =>
      rows.map((row) => row.getAttribute('data-testid')?.replace('row-', '') ?? '')
    );
}

test.describe('narrow viewport', () => {
  test.use({ viewport: { width: 700, height: 600 } });

  test('table: the chip stays visible after a very long summary', async ({ page }) => {
    await openJira(page, withLongSummary());
    const chip = page.getByTestId('row-BETA-7').getByTestId(`list-chip-${LIST_PAYMENTS}`);
    await expectInside(chip, chip.locator('xpath=ancestor::td[1]'));
  });

  test('compact: the chip stays visible after a very long summary', async ({ page }) => {
    const payload = withLongSummary();
    payload.view = { ...defaultViewState(), mode: 'compact' };
    await openJira(page, payload);
    const row = page.getByTestId('row-BETA-7');
    await expectInside(row.getByTestId(`list-chip-${LIST_PAYMENTS}`), row);
  });

  test('without the Summary column the chips move to the Key cell', async ({ page }) => {
    await openJira(
      page,
      listPayload({
        view: { ...defaultViewState(), columns: ['personalPriority', 'key', 'status'] },
      })
    );
    const chip = page.getByTestId('row-BETA-7').getByTestId(`list-chip-${LIST_PAYMENTS}`);
    await expectInside(chip, chip.locator('xpath=ancestor::td[1]'));
    await expect(chip.locator('xpath=ancestor::td[1]')).toContainText('BETA-7');
  });
});

test.describe('wide viewport', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('more than three chips collapse into +N with the full list in the tooltip', async ({
    page,
  }) => {
    const payload = listPayload();
    const extra = ['one', 'two', 'three', 'four'].map((name) => ({
      containerId: `list-${name}`,
      path: `Extra / ${name}`,
      name,
    }));
    payload.rows[4] = { ...payload.rows[4], placements: [...payload.rows[4].placements, ...extra] };
    await openJira(page, payload);

    const row = page.getByTestId('row-BETA-8');
    await expect(row.locator('[data-testid^="list-chip-"]')).toHaveCount(3);
    const more = row.getByTestId('list-chips-more');
    await expect(more).toHaveText('+2');
    await expect(more).toHaveAttribute('title', 'Also in: Extra / three, Extra / four');
  });

  test('the chip shows the list name, which may contain " / "', async ({ page }) => {
    const payload = listPayload();
    const qa = { containerId: 'list-qa', path: 'Design / QA', name: 'Design / QA' };
    const row: IssueRow = { ...payload.rows[4], placements: [...payload.rows[4].placements, qa] };
    payload.rows[4] = row;
    payload.containers = [
      ...payload.containers,
      { id: 'list-qa', kind: 'list', path: 'Design / QA', parentId: null },
    ];
    await openJira(page, payload);

    const chip = page.getByTestId('row-BETA-8').getByTestId('list-chip-list-qa');
    await expect(chip).toHaveText('Design / QA');
    await expect(chip).toHaveAttribute('title', 'Open Design / QA');
  });

  test('an active filter on a list without visible rows can be seen and cleared', async ({
    page,
  }) => {
    await openJira(
      page,
      listPayload({
        view: { ...defaultViewState(), filters: { lists: [LIST_LATER, 'deleted-list'] } },
      })
    );
    await expect(page.getByTestId('list-empty')).toContainText('No issues match the filters.');
    await expect(page.getByTestId('filter-lists')).toHaveText('Lists (1)');

    await page.getByTestId('filter-lists').click();
    const options = page.getByTestId('filter-lists-options');
    await expect(options.getByLabel('Work / Later', { exact: true })).toBeChecked();
    await expect(options.getByText('deleted-list')).toHaveCount(0);
    await options.getByLabel('Work / Later', { exact: true }).click();
    // "Later" holds none of the rows, so the option goes away once it is not selected.
    await expect(options.getByLabel('Work / Later', { exact: true })).toHaveCount(0);

    const message = await expectSent(page, 'setView');
    expect(message.patch).toEqual({ filters: {} });
    expect(await visibleKeys(page)).toEqual(['ALPHA-1', 'ALPHA-2', 'ALPHA-3', 'BETA-7', 'BETA-8']);
  });

  test('a filter on a deleted list is ignored', async ({ page }) => {
    await openJira(
      page,
      listPayload({ view: { ...defaultViewState(), filters: { lists: ['deleted-list'] } } })
    );
    expect(await visibleKeys(page)).toEqual(['ALPHA-1', 'ALPHA-2', 'ALPHA-3', 'BETA-7', 'BETA-8']);
    await expect(page.getByTestId('filter-lists')).toHaveText('Lists');
  });

  test('board: list filter offers lists of board-only cards', async ({ page }) => {
    await openJira(page, listPayload());
    await page.getByTestId('filter-lists').click();
    await expect(
      page.getByTestId('filter-lists-options').getByLabel('Work / Later', { exact: true })
    ).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByTestId('view-board').click();
    await page.getByTestId('filter-lists').click();
    await page
      .getByTestId('filter-lists-options')
      .getByLabel('Work / Later', { exact: true })
      .check();
    await page.keyboard.press('Escape');

    await expect(page.getByTestId(`card-${LIST_LATER}-GAMMA-1`)).toBeVisible();
    await expect(page.locator('[data-testid^="card-list-today-"]')).toHaveCount(0);
  });
});
