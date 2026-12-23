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
