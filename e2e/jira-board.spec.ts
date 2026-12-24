/**
 * Board: moves between lists, Alt copies, reorder in a column, status grouping.
 */
import { test, expect } from '@playwright/test';
import { defaultViewState } from '../src/shared/types';
import { listPayload, LIST_LATER, LIST_TODAY, statusBoardPayload } from './fixtures/jira-data';
import { expectSent, openJira, sent, sentOfType, hideDone } from './fixtures/jira-page';

test.use({ viewport: { width: 1280, height: 800 } });

function boardPayload() {
  return listPayload({ view: { ...defaultViewState(), mode: 'board' } });
}

test('dragging a card to another list sends move', async ({ page }) => {
  await openJira(page, boardPayload());
  const card = page.getByTestId(`card-${LIST_TODAY}-ALPHA-2`);
  await expect(card).toContainText('Jira: High');
  await expect(card.getByTestId('personal-ALPHA-2')).toHaveText('P1');

  await card.dragTo(page.getByTestId(`card-${LIST_LATER}-GAMMA-1`), {
    targetPosition: { x: 20, y: 3 },
  });
  const message = await expectSent(page, 'move');
  expect(message).toEqual({
    type: 'move',
    issueIds: ['10002'],
    fromContainerId: LIST_TODAY,
    toContainerId: LIST_LATER,
    beforeIssueId: '30001',
  });
});

test('Alt/Option + drop sends add', async ({ page }) => {
  await openJira(page, boardPayload());
  await page.keyboard.down('Alt');
  await page
    .getByTestId(`card-${LIST_TODAY}-BETA-7`)
    .dragTo(page.getByTestId(`board-column-${LIST_LATER}`).getByRole('listbox'), {
      targetPosition: { x: 40, y: 100 },
    });
  await page.keyboard.up('Alt');

  const message = await expectSent(page, 'add');
  expect(message).toEqual({
    type: 'add',
    issueIds: ['20007'],
    toContainerId: LIST_LATER,
    beforeIssueId: null,
  });
  expect(await sentOfType(page, 'move')).toHaveLength(0);
});

test('dropping in the same column reorders', async ({ page }) => {
  await openJira(page, boardPayload());
  await page
    .getByTestId(`card-${LIST_TODAY}-ALPHA-3`)
    .dragTo(page.getByTestId(`card-${LIST_TODAY}-ALPHA-1`), { targetPosition: { x: 20, y: 3 } });
  const message = await expectSent(page, 'reorder');
  expect(message).toEqual({
    type: 'reorder',
    containerId: LIST_TODAY,
    issueIds: ['10003'],
    beforeIssueId: '10001',
  });
});

test('non-droppable columns refuse drops', async ({ page }) => {
  await openJira(page, boardPayload());
  const target = page.getByTestId('board-column-smart-1');
  await expect(target).toHaveAttribute('title', 'This column does not accept issues');
  await page
    .getByTestId(`card-${LIST_TODAY}-ALPHA-1`)
    .dragTo(target.getByRole('listbox'), { targetPosition: { x: 40, y: 20 } });
  await page.waitForTimeout(200);
  expect(
    (await sent(page)).filter((message) => ['move', 'add', 'reorder'].includes(message.type))
  ).toEqual([]);
});

test('status grouping prevents moving cards between columns', async ({ page }) => {
  await openJira(page, statusBoardPayload());
  await expect(page.getByTestId('status-hint')).toHaveText(
    'Grouped by Jira status — moving between statuses is not possible here'
  );
  const card = page.getByTestId('card-To Do-ALPHA-2');
  await expect(card).toHaveAttribute('draggable', 'false');
  await card.dragTo(page.getByTestId('board-column-In Progress').getByRole('listbox'));
  await page.waitForTimeout(200);
  expect(
    (await sent(page)).filter((message) => ['move', 'add', 'reorder'].includes(message.type))
  ).toEqual([]);
});

test('card menu offers Move to… as a keyboard alternative', async ({ page }) => {
  await openJira(page, boardPayload());
  await page.getByTestId('card-menu-ALPHA-1').click();
  await page.getByTestId('menu-move').click();
  const message = await expectSent(page, 'pickTarget');
  expect(message).toEqual({
    type: 'pickTarget',
    mode: 'move',
    issueIds: ['10001'],
    fromContainerId: LIST_TODAY,
  });
});

test('group by and column picker send setView', async ({ page }) => {
  await openJira(page, boardPayload());
  await page.getByTestId('board-columns').click();
  await page.getByTestId('board-columns-popup').getByLabel('Work / Later').check();
  await page.getByTestId('group-status').click();
  const patches = (await sentOfType(page, 'setView')).map((message) => message.patch);
  expect(patches).toEqual([{ boardColumns: [LIST_LATER] }, { boardGroupBy: 'status' }]);
});

test('filters hide cards without changing their order', async ({ page }) => {
  await openJira(page, boardPayload());
  await hideDone(page);
  const column = page.getByTestId(`board-column-${LIST_TODAY}`);
  await expect(column.getByTestId(`card-${LIST_TODAY}-ALPHA-3`)).toHaveCount(0);
  await expect(column.locator('[data-card-id]')).toHaveCount(4);
  await expect(column.locator('[data-card-id]').first()).toHaveAttribute('data-card-id', '10001');
});

test('the menu of a selected card acts on all selected cards', async ({ page }) => {
  await openJira(page, boardPayload());
  await page.getByTestId(`card-${LIST_TODAY}-ALPHA-1`).click();
  await page.getByTestId(`card-${LIST_LATER}-GAMMA-1`).click({ modifiers: ['ControlOrMeta'] });
  await page.getByTestId(`card-${LIST_LATER}-GAMMA-1`).press('Shift+F10');
  await page.getByTestId('menu-move').click();
  // Cards of different lists: the host finds the source of each.
  expect(await expectSent(page, 'pickTarget')).toEqual({
    type: 'pickTarget',
    mode: 'move',
    issueIds: ['10001', '30001'],
  });

  await page.getByTestId('card-menu-ALPHA-1').click();
  await page.getByTestId('menu-clear-selection').click();
  await expect(page.locator('[aria-selected="true"]')).toHaveCount(0);
});

test('the board count includes the cards of other lists', async ({ page }) => {
  await openJira(page, boardPayload());
  await page.getByTestId('filter-text').fill('Later item');
  await expect(page.getByTestId('filter-count')).toHaveText('1 of 6');
});

test('the board Columns button sits in the header while the board is grouped by lists', async ({
  page,
}) => {
  await openJira(page, boardPayload());
  const button = page.locator('header').getByTestId('board-columns');
  await expect(button).toBeVisible();
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: 'Board columns' })).toBeVisible();
  // Escape from inside the menu returns the focus to the button.
  await page.getByTestId('board-columns-popup').getByRole('checkbox').first().focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('board-columns-popup')).toHaveCount(0);
  await expect(button).toBeFocused();

  await page.getByTestId('group-status').click();
  await expect(page.getByTestId('board-columns')).toHaveCount(0);
});

test('the board Columns menu stays inside a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 300 });
  await openJira(page, boardPayload());
  await page.getByTestId('board-columns').click();
  const box = (await page.getByTestId('board-columns-popup').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y + box.height).toBeLessThanOrEqual(300);
});
