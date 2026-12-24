/**
 * Calendar: personal due dates by drag and drop, Jira due dates read-only.
 */
import { test, expect } from '@playwright/test';
import { addDays, localDay } from '../src/shared/filters';
import { defaultViewState } from '../src/shared/types';
import { listPayload } from './fixtures/jira-data';
import { expectSent, openJira, sentOfType } from './fixtures/jira-page';

test.use({ viewport: { width: 1280, height: 900 } });

const today = localDay(new Date());
const monthStart = `${today.slice(0, 8)}01`;
const day10 = `${today.slice(0, 8)}10`;
const day12 = `${today.slice(0, 8)}12`;

function calendarPayload() {
  const payload = listPayload({ view: { ...defaultViewState(), mode: 'calendar' } });
  payload.rows[0] = { ...payload.rows[0], meta: { ...payload.rows[0].meta, personalDue: day10 } };
  payload.rows[1] = { ...payload.rows[1], issue: { ...payload.rows[1].issue, dueDate: day12 } };
  return payload;
}

test('dropping an unscheduled issue on a day sets the personal due date', async ({ page }) => {
  await openJira(page, calendarPayload());
  await expect(
    page.getByTestId(`calendar-day-${day10}`).getByTestId('calendar-item-ALPHA-1')
  ).toBeVisible();
  await expect(
    page.getByTestId(`calendar-day-${day12}`).getByTestId('jira-due-ALPHA-2')
  ).toContainText('Jira due');

  const target = addDays(monthStart, 14);
  await page.getByTestId('unscheduled-BETA-8').dragTo(page.getByTestId(`calendar-day-${target}`));
  const message = await expectSent(page, 'setMeta');
  expect(message).toEqual({ type: 'setMeta', issueIds: ['20008'], patch: { personalDue: target } });
  await expect(
    page.getByTestId(`calendar-day-${target}`).getByTestId('calendar-item-BETA-8')
  ).toBeVisible();
});

test('personal items move by drag and clear with the button; Jira items do not move', async ({
  page,
}) => {
  await openJira(page, calendarPayload());
  const target = addDays(monthStart, 20);
  await page
    .getByTestId('calendar-item-ALPHA-1')
    .dragTo(page.getByTestId(`calendar-day-${target}`));
  await expect.poll(async () => (await sentOfType(page, 'setMeta')).length).toBe(1);
  expect((await sentOfType(page, 'setMeta'))[0].patch).toEqual({ personalDue: target });

  await page.getByTestId('clear-due-ALPHA-1').click();
  await expect.poll(async () => (await sentOfType(page, 'setMeta')).length).toBe(2);
  expect((await sentOfType(page, 'setMeta'))[1].patch).toEqual({ personalDue: null });

  await expect(page.getByTestId('jira-due-ALPHA-2')).not.toHaveAttribute('draggable', 'true');
});

test('month navigation changes the shown month', async ({ page }) => {
  await openJira(page, calendarPayload());
  const label = page.getByTestId('calendar-month');
  const current = await label.textContent();
  await page.getByTestId('calendar-next').click();
  await expect(label).not.toHaveText(current ?? '');
  await page.getByTestId('calendar-today').click();
  await expect(label).toHaveText(current ?? '');
});

test('calendar items open the issue actions menu by right click and Shift+F10', async ({
  page,
}) => {
  await openJira(page, { ...calendarPayload(), selectionToolbar: false });
  const item = page.getByTestId('calendar-item-ALPHA-1');
  await item.click({ button: 'right' });
  await expect(item).toHaveClass(/selected/);
  await expect(page.getByTestId('context-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('context-menu')).toHaveCount(0);

  await page.getByTestId('unscheduled-BETA-7').focus();
  await page.keyboard.press('Shift+F10');
  await page.getByTestId('menu-favorite').click();
  expect(await expectSent(page, 'setMeta')).toMatchObject({ issueIds: ['20007'] });
});

test('calendar tiles have no frame and alternate two backgrounds', async ({ page }) => {
  await openJira(page, calendarPayload());
  const style = (testId: string) =>
    page.getByTestId(testId).evaluate((element) => {
      const css = getComputedStyle(element);
      return { border: css.borderLeftWidth, background: css.backgroundColor };
    });
  const page0 = await page
    .getByTestId('unscheduled-strip')
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  // The strip holds ALPHA-2, ALPHA-3, BETA-7, BETA-8 (ALPHA-1 has a personal date).
  const tiles = await Promise.all(
    ['ALPHA-2', 'ALPHA-3', 'BETA-7'].map((key) => style(`unscheduled-${key}`))
  );
  expect(tiles.map((tile) => tile.border)).toEqual(['0px', '0px', '0px']);
  expect(tiles[0].background).not.toBe(tiles[1].background);
  expect(new Set(tiles.map((tile) => tile.background)).has(page0)).toBe(false);
  expect((await style('calendar-item-ALPHA-1')).border).toBe('0px');
  expect((await style('jira-due-ALPHA-2')).border).toBe('0px');
  // No empty personal priority badge on a tile.
  await expect(page.getByTestId('unscheduled-ALPHA-3').getByText('—')).toHaveCount(0);

  // The legend shows small tiles of both kinds.
  const legend = await page
    .locator('.legend .sample')
    .evaluateAll((samples) =>
      samples.map((sample) => [
        getComputedStyle(sample).borderLeftWidth,
        getComputedStyle(sample).fontStyle,
      ])
    );
  expect(legend).toEqual([
    ['0px', 'normal'],
    ['0px', 'italic'],
  ]);
});

test('the unscheduled strip scrolls and its splitter changes the height', async ({ page }) => {
  const payload = calendarPayload();
  const many = Array.from({ length: 40 }, (_, index) => ({
    ...payload.rows[4],
    issue: { ...payload.rows[4].issue, id: `9${index}`, key: `MANY-${index}` },
  }));
  await openJira(page, { ...payload, rows: [...payload.rows, ...many] });
  const strip = page.getByTestId('unscheduled-strip');
  const height = () => strip.evaluate((element) => element.getBoundingClientRect().height);
  expect(await strip.evaluate((element) => getComputedStyle(element).overflowY)).toBe('scroll');
  expect(await strip.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  expect(await height()).toBe(96);

  const splitter = page.getByTestId('unscheduled-splitter');
  await splitter.focus();
  await page.keyboard.press('ArrowDown');
  expect(await height()).toBe(112);
  await expect(splitter).toHaveAttribute('aria-valuenow', '112');
  await expect(splitter).toHaveAttribute('aria-valuemax', String(Math.round(900 * 0.7)));

  const box = (await splitter.boundingBox())!;
  await page.mouse.move(box.x + 50, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 50, box.y + 102);
  await page.mouse.up();
  expect(await height()).toBe(212);
  // After the release the splitter no longer follows the pointer.
  await page.mouse.move(box.x + 50, box.y + 200);
  expect(await height()).toBe(212);
});

test('the splitter follows the pointer also with few tiles', async ({ page }) => {
  await openJira(page, calendarPayload());
  const strip = page.getByTestId('unscheduled-strip');
  const height = () => strip.evaluate((element) => element.getBoundingClientRect().height);
  const splitter = page.getByTestId('unscheduled-splitter');
  const box = (await splitter.boundingBox())!;
  await page.mouse.move(box.x + 50, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 50, box.y - 30);
  expect(await height()).toBe(64);
  await page.mouse.move(box.x + 50, box.y + 50);
  expect(await height()).toBe(144);
  await page.mouse.up();
});

test('unscheduled tiles form a chessboard; tiles of a day alternate', async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 900 });
  const payload = calendarPayload();
  // ALPHA-1 and ALPHA-2 share day 10; the strip keeps ALPHA-3, BETA-7, BETA-8.
  payload.rows[1] = { ...payload.rows[1], meta: { ...payload.rows[1].meta, personalDue: day10 } };
  const extra = {
    ...payload.rows[4],
    issue: { ...payload.rows[4].issue, id: '90001', key: 'EXTRA-1' },
  };
  await openJira(page, { ...payload, rows: [...payload.rows, extra] });
  const background = (testId: string) =>
    page.getByTestId(testId).evaluate((element) => getComputedStyle(element).backgroundColor);
  const body = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  // Two columns: ALPHA-3 BETA-7 / BETA-8 EXTRA-1.
  const [a, b, c, d] = await Promise.all(
    ['ALPHA-3', 'BETA-7', 'BETA-8', 'EXTRA-1'].map((key) => background(`unscheduled-${key}`))
  );
  expect(a).not.toBe(b);
  expect([c, d]).toEqual([b, a]);
  expect([a, b]).not.toContain(body);
  expect(await background('calendar-item-ALPHA-1')).not.toBe(
    await background('calendar-item-ALPHA-2')
  );
});
