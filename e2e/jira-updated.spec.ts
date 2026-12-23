/**
 * "Notifications" collection and change markers.
 */
import { test, expect, type Page } from '@playwright/test';
import { localDay } from '../src/shared/filters';
import { defaultViewState } from '../src/shared/types';
import { LIST_TODAY, listWithUpdatesPayload, updatedPayload } from './fixtures/jira-data';
import { expectSent, openJira, sentOfType } from './fixtures/jira-page';

test.use({ viewport: { width: 1280, height: 800 } });

test('changed rows show a change marker in table, compact and board', async ({ page }) => {
  await openJira(page, listWithUpdatesPayload());

  const marker = page.getByTestId('row-ALPHA-2').getByTestId('changed-ALPHA-2');
  await expect(marker).toHaveText('New');
  await expect(marker).toHaveAttribute(
    'title',
    /^Unread change: Status: To Do → In Progress \(\+1 more\) · /
  );
  await expect(marker).toHaveAttribute('aria-label', /^Unread change: /);
  await expect(page.getByTestId('row-ALPHA-1').getByTestId('changed-ALPHA-1')).toHaveCount(0);
  // Outside "Notifications" the change line and the dismiss button are not shown.
  await expect(page.getByTestId('what-changed-ALPHA-2')).toHaveCount(0);
  await expect(page.getByTestId('dismiss-update-ALPHA-2')).toHaveCount(0);

  await page.getByTestId('view-compact').click();
  await expect(page.getByTestId('row-BETA-7').getByTestId('changed-BETA-7')).toBeVisible();

  await page.getByTestId('view-board').click();
  await expect(
    page.getByTestId(`card-${LIST_TODAY}-ALPHA-2`).getByTestId('changed-ALPHA-2')
  ).toBeVisible();
});

test('Updated shows what changed, with "you" for my own changes', async ({ page }) => {
  await openJira(page, updatedPayload());
  await expect(page.locator('tbody tr').first()).toHaveAttribute('data-testid', 'row-ALPHA-2');

  const line = page.getByTestId('what-changed-ALPHA-2');
  await expect(line).toContainText(/Status: To Do → In Progress · you · .+/);
  await expect(line).toContainText('+1 more');
  const title = await line.getAttribute('title');
  expect(title?.split('\n')).toEqual([
    expect.stringMatching(/^Status: To Do → In Progress · you · /),
    expect.stringMatching(/^Priority: Medium → High · Grace Sample · /),
  ]);

  await expect(page.getByTestId('what-changed-BETA-7')).toContainText(/^New in Inbox · .+/);
  await expect(page.getByTestId('drag-handle-ALPHA-2')).toHaveCount(0);

  await page.getByTestId('view-compact').click();
  await expect(page.getByTestId('what-changed-ALPHA-2')).toContainText('you');
});

test('the row × dismisses without selecting or opening the row', async ({ page }) => {
  await openJira(page, updatedPayload());
  await page.getByTestId('dismiss-update-ALPHA-2').click();

  expect(await expectSent(page, 'dismissUpdates')).toEqual({
    type: 'dismissUpdates',
    issueIds: ['10002'],
    seen: { '10002': 'ch-2' },
  });
  await expect(page.getByTestId('selection-hint')).toBeVisible();
  await expect(page.getByTestId('detail-pane')).toHaveCount(0);
  expect(await sentOfType(page, 'loadDetails')).toHaveLength(0);
  await expect(page.getByTestId('row-ALPHA-2')).toHaveCount(0);
});

test('bulk Dismiss sends both selected issues', async ({ page }) => {
  await openJira(page, updatedPayload());
  await page.getByTestId('row-ALPHA-2').click();
  await page.getByTestId('row-BETA-7').click({ modifiers: ['ControlOrMeta'] });
  await page.getByTestId('bulk-dismiss').click();
  expect(await expectSent(page, 'dismissUpdates')).toEqual({
    type: 'dismissUpdates',
    issueIds: ['10002', '20007'],
    seen: { '10002': 'ch-2', '20007': 'ch-3' },
  });
  await expect(page.getByTestId('list-empty')).toHaveText(
    'No notifications. Changes and new issues appear here until you dismiss them.'
  );
});

test('Delete dismisses the selected row and moves focus to the next one', async ({ page }) => {
  await openJira(page, updatedPayload());
  await page.getByTestId('row-BETA-7').click();
  await page.keyboard.press('Delete');
  expect(await expectSent(page, 'dismissUpdates')).toEqual({
    type: 'dismissUpdates',
    issueIds: ['20007'],
    seen: { '20007': 'ch-3' },
  });
  await expect(page.getByTestId('row-ALPHA-2')).toBeFocused();
  await expect(page.getByTestId('row-ALPHA-2')).toHaveAttribute('aria-selected', 'true');
});

test('Delete does nothing outside Updated', async ({ page }) => {
  await openJira(page, listWithUpdatesPayload());
  await page.getByTestId('row-ALPHA-2').click();
  await page.keyboard.press('Delete');
  await page.waitForTimeout(100);
  expect(await sentOfType(page, 'dismissUpdates')).toHaveLength(0);
});

test('context menu offers Dismiss for changed issues', async ({ page }) => {
  await openJira(page, listWithUpdatesPayload());
  await page.getByTestId('row-BETA-7').click({ button: 'right' });
  await page.getByTestId('menu-dismiss').click();
  expect(await expectSent(page, 'dismissUpdates')).toEqual({
    type: 'dismissUpdates',
    issueIds: ['20007'],
    seen: { '20007': 'ch-3' },
  });
  await expect(page.getByTestId('changed-BETA-7')).toHaveCount(0);
  await expect(page.getByTestId('row-BETA-7')).toBeVisible();
});

test('detail pane lists changes newest first and can dismiss them', async ({ page }) => {
  await openJira(page, updatedPayload());
  await page.getByTestId('row-ALPHA-2').dblclick();
  const section = page.getByTestId('detail-changes');
  const items = section.getByTestId('detail-change');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Status: To Do → In Progress');
  await expect(items.nth(0)).toContainText('you');
  await expect(items.nth(1)).toContainText('Priority: Medium → High');
  await expect(items.nth(1)).toContainText('Grace Sample');

  await section.getByTestId('detail-dismiss').click();
  expect(await expectSent(page, 'dismissUpdates')).toEqual({
    type: 'dismissUpdates',
    issueIds: ['10002'],
    seen: { '10002': 'ch-2' },
  });
});

test('empty Updated collection explains itself', async ({ page }) => {
  await openJira(page, updatedPayload({ rows: [] }));
  await expect(page.getByTestId('list-empty')).toHaveText(
    'No notifications. Changes and new issues appear here until you dismiss them.'
  );
});

test('unread and read changes differ by text, not only by color', async ({ page }) => {
  await openJira(page, updatedPayload());
  const unread = page.getByTestId('changed-ALPHA-2');
  await expect(unread).toHaveAttribute('data-state', 'unread');
  await expect(unread).toHaveText('New');
  const summary = page.getByTestId('row-ALPHA-2').locator('.cell-text').first();
  expect(await summary.evaluate((el) => getComputedStyle(el).fontWeight)).toBe('600');

  const read = page.getByTestId('changed-BETA-7');
  await expect(read).toHaveAttribute('data-state', 'read');
  await expect(read).toHaveText('Changed');
  await expect(read).toHaveAttribute('aria-label', /^Read change: New in Inbox · /);
  const readSummary = page.getByTestId('row-BETA-7').locator('.cell-text').first();
  expect(await readSummary.evaluate((el) => getComputedStyle(el).fontWeight)).toBe('400');
});

test('bulk Mark as read / unread follow the selection state', async ({ page }) => {
  await openJira(page, updatedPayload());
  await page.getByTestId('row-ALPHA-2').click();
  await expect(page.getByTestId('bulk-mark-unread')).toBeDisabled();
  await page.getByTestId('bulk-mark-read').click();
  expect(await expectSent(page, 'markUpdatesRead')).toEqual({
    type: 'markUpdatesRead',
    issueIds: ['10002'],
    read: true,
    seen: { '10002': 'ch-2' },
  });
  await expect(page.getByTestId('changed-ALPHA-2')).toHaveAttribute('data-state', 'read');
  await expect(page.getByTestId('bulk-mark-read')).toBeDisabled();

  await page.getByTestId('row-BETA-7').click({ modifiers: ['ControlOrMeta'] });
  await page.getByTestId('bulk-mark-unread').click();
  await expect.poll(async () => (await sentOfType(page, 'markUpdatesRead')).length).toBe(2);
  expect((await sentOfType(page, 'markUpdatesRead'))[1]).toEqual({
    type: 'markUpdatesRead',
    issueIds: ['10002', '20007'],
    read: false,
    seen: { '10002': 'ch-2', '20007': 'ch-3' },
  });
});

test('context menu offers only the applicable read action', async ({ page }) => {
  await openJira(page, updatedPayload());
  await page.getByTestId('row-BETA-7').click({ button: 'right' });
  await expect(page.getByTestId('menu-mark-read')).toHaveCount(0);
  await page.getByTestId('menu-mark-unread').click();
  expect(await expectSent(page, 'markUpdatesRead')).toEqual({
    type: 'markUpdatesRead',
    issueIds: ['20007'],
    read: false,
    seen: { '20007': 'ch-3' },
  });
});

test('Shift+U toggles read and unread for the selected rows', async ({ page }) => {
  await openJira(page, updatedPayload());
  await page.getByTestId('row-ALPHA-2').click();
  await page.keyboard.press('Shift+U');
  await page.keyboard.press('Shift+U');
  await expect.poll(async () => (await sentOfType(page, 'markUpdatesRead')).length).toBe(2);
  expect((await sentOfType(page, 'markUpdatesRead')).map((message) => message.read)).toEqual([
    true,
    false,
  ]);
});

test('Mark all as read sends only the visible unread issues', async ({ page }) => {
  const payload = updatedPayload();
  const beta8 = listWithUpdatesPayload().rows[4];
  payload.rows = [
    ...payload.rows,
    {
      ...beta8,
      sourceContainerId: undefined,
      update: {
        issueId: '20008',
        unread: true,
        lastChangedAt: '2026-03-08T07:00:00.000Z',
        changes: [{ id: 'ch-4', at: '2026-03-08T07:00:00.000Z', field: 'priority', to: 'Low' }],
      },
    },
  ];
  // BETA-8 (Low) is hidden by the filter, BETA-7 is already read.
  payload.view = { ...payload.view, filters: { jiraPriorities: ['High', 'Medium'] } };
  await openJira(page, payload);

  await page.getByTestId('mark-all-read').click();
  expect(await expectSent(page, 'markUpdatesRead')).toEqual({
    type: 'markUpdatesRead',
    issueIds: ['10002'],
    read: true,
    seen: { '10002': 'ch-2' },
  });
  await expect(page.getByTestId('mark-all-read')).toBeDisabled();
  expect(await sentOfType(page, 'dismissUpdates')).toHaveLength(0);
});

test('Mark all as read is only in Updated', async ({ page }) => {
  await openJira(page, listWithUpdatesPayload());
  await expect(page.getByTestId('mark-all-read')).toHaveCount(0);
});

test('opening details does not send markUpdatesRead; the pane can mark unread', async ({
  page,
}) => {
  await openJira(page, updatedPayload());
  await page.getByTestId('row-ALPHA-2').dblclick();
  await expectSent(page, 'loadDetails');
  expect(await sentOfType(page, 'markUpdatesRead')).toHaveLength(0);

  const state = page.getByTestId('detail-read-state');
  await expect(state).toHaveText('Read');
  await page.getByTestId('detail-toggle-read').click();
  expect(await expectSent(page, 'markUpdatesRead')).toEqual({
    type: 'markUpdatesRead',
    issueIds: ['10002'],
    read: false,
    seen: { '10002': 'ch-2' },
  });
  await expect(state).toHaveText('Unread');
  await expect(page.getByTestId('detail-toggle-read')).toHaveText('Mark as read');
});

/** Updated payload where BETA-7 is unread too. */
function allUnreadPayload(overrides: Parameters<typeof updatedPayload>[0] = {}) {
  const payload = updatedPayload(overrides);
  payload.rows = payload.rows.map((row) =>
    row.update ? { ...row, update: { ...row.update, unread: true } } : row
  );
  return payload;
}

test('loadDetails carries the newest seen change', async ({ page }) => {
  await openJira(page, updatedPayload());
  await page.getByTestId('row-ALPHA-2').dblclick();
  expect(await expectSent(page, 'loadDetails')).toEqual({
    type: 'loadDetails',
    issueId: '10002',
    seenChangeId: 'ch-2',
  });
});

test('Shift+U sends the seen changes', async ({ page }) => {
  await openJira(page, updatedPayload());
  await page.getByTestId('row-ALPHA-2').click();
  await page.getByTestId('row-BETA-7').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('Shift+U');
  expect(await expectSent(page, 'markUpdatesRead')).toEqual({
    type: 'markUpdatesRead',
    issueIds: ['10002', '20007'],
    read: true,
    seen: { '10002': 'ch-2', '20007': 'ch-3' },
  });
});

test('board: Mark all as read covers only cards in the shown columns', async ({ page }) => {
  await openJira(
    page,
    allUnreadPayload({
      view: { ...defaultViewState(), mode: 'board', boardGroupBy: 'status' },
      board: [{ id: 'To Do', title: 'To Do', issueIds: ['10002'], droppable: false }],
    })
  );
  await expect(page.getByTestId('card-To Do-ALPHA-2')).toBeVisible();
  await page.getByTestId('mark-all-read').click();
  expect(await expectSent(page, 'markUpdatesRead')).toEqual({
    type: 'markUpdatesRead',
    issueIds: ['10002'],
    read: true,
    seen: { '10002': 'ch-2' },
  });
});

test('calendar: Mark all as read covers only items of the shown month', async ({ page }) => {
  const payload = allUnreadPayload({ view: { ...defaultViewState(), mode: 'calendar' } });
  const day = `${localDay(new Date()).slice(0, 8)}10`;
  payload.rows = payload.rows.map((row) =>
    row.issue.id === '10002'
      ? { ...row, meta: { ...row.meta, personalDue: day } }
      : { ...row, meta: { ...row.meta, personalDue: '2031-01-15' } }
  );
  await openJira(page, payload);
  await page.getByTestId('mark-all-read').click();
  expect(await expectSent(page, 'markUpdatesRead')).toEqual({
    type: 'markUpdatesRead',
    issueIds: ['10002'],
    read: true,
    seen: { '10002': 'ch-2' },
  });
});

test('calendar items show the change marker', async ({ page }) => {
  const payload = listWithUpdatesPayload({ view: { ...defaultViewState(), mode: 'calendar' } });
  const day = `${localDay(new Date()).slice(0, 8)}12`;
  payload.rows = payload.rows.map((row) =>
    row.issue.id === '10002'
      ? { ...row, meta: { ...row.meta, personalDue: day } }
      : row.issue.id === '20007'
        ? { ...row, issue: { ...row.issue, dueDate: day } }
        : row
  );
  await openJira(page, payload);
  await expect(
    page.getByTestId('calendar-item-ALPHA-2').getByTestId('changed-ALPHA-2')
  ).toHaveAttribute('data-state', 'unread');
  // BETA-7 appears twice: unscheduled (no personal due) and as a Jira due item.
  await expect(page.getByTestId('jira-due-BETA-7').getByTestId('changed-BETA-7')).toHaveAttribute(
    'data-state',
    'read'
  );
  await expect(page.getByTestId('unscheduled-BETA-7').getByTestId('changed-BETA-7')).toBeVisible();
});

test('table without Key and Summary puts marker, chips and change line in the first column', async ({
  page,
}) => {
  await openJira(
    page,
    updatedPayload({ view: { ...defaultViewState(), columns: ['status', 'assignee'] } })
  );
  const first = page.getByTestId('row-BETA-7').locator('td').first();
  await expect(first).toContainText('In Review');
  await expect(first.getByTestId('changed-BETA-7')).toBeVisible();
  await expect(first.getByTestId('what-changed-BETA-7')).toContainText('New in Inbox');
  await expect(first.getByTestId(`list-chip-${LIST_TODAY}`)).toBeVisible();
});

test('table without Key puts the marker in the first column', async ({ page }) => {
  await openJira(
    page,
    listWithUpdatesPayload({
      view: { ...defaultViewState(), columns: ['personalPriority', 'summary', 'status'] },
    })
  );
  // The first cell holds the drag handle; the first column (Personal) follows it.
  const cells = page.getByTestId('row-ALPHA-2').locator('td');
  await expect(cells.nth(1)).toContainText('P1');
  await expect(cells.nth(1).getByTestId('changed-ALPHA-2')).toHaveAttribute('data-state', 'unread');
  await expect(page.getByTestId('row-ALPHA-2').getByTestId('changed-ALPHA-2')).toHaveCount(1);
});

test('a row that stays selected alone for 2 seconds is read', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-11T09:00:00Z') });
  await openJira(page, updatedPayload());
  await page.clock.pauseAt(new Date('2026-03-11T10:00:00Z'));
  const row = page.getByTestId('row-ALPHA-2');
  const marks = () => sentOfType(page, 'markUpdatesRead');

  // Moving on before 2 seconds does not read it.
  await row.click();
  await page.clock.runFor(1500);
  await page.getByTestId('row-BETA-7').click();
  await page.clock.runFor(3000);
  expect(await marks()).toEqual([]);

  // Several selected rows are not read either.
  await row.click({ modifiers: ['ControlOrMeta'] });
  await page.clock.runFor(3000);
  expect(await marks()).toEqual([]);

  await row.click();
  await page.clock.runFor(1999);
  expect(await marks()).toEqual([]);
  await page.clock.runFor(1);
  expect(await expectSent(page, 'markUpdatesRead')).toEqual({
    type: 'markUpdatesRead',
    issueIds: ['10002'],
    read: true,
    seen: { '10002': 'ch-2' },
  });

  // Marked unread again while still selected: it stays unread.
  await row.press('Shift+U');
  await page.clock.runFor(5000);
  expect((await marks()).at(-1)).toMatchObject({ read: false });
  expect(await marks()).toHaveLength(2);
});

test('R3: a manual read and unread mark stops the read timer', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-11T09:00:00Z') });
  await openJira(page, updatedPayload());
  await page.clock.pauseAt(new Date('2026-03-11T10:00:00Z'));
  const row = page.getByTestId('row-ALPHA-2');
  await row.click();
  await page.clock.runFor(500);
  await row.press('Shift+U');
  await row.press('Shift+U');
  await page.clock.runFor(5000);
  expect((await sentOfType(page, 'markUpdatesRead')).map((mark) => mark.read)).toEqual([
    true,
    false,
  ]);
});

test('R2: a page without the focus does not read', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-11T09:00:00Z') });
  await openJira(page, updatedPayload());
  await page.clock.pauseAt(new Date('2026-03-11T10:00:00Z'));
  await page.getByTestId('row-ALPHA-2').click();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.clock.runFor(5000);
  expect(await sentOfType(page, 'markUpdatesRead')).toEqual([]);
  // Back in focus, the 2 seconds start again.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.runFor(2000);
  expect(await sentOfType(page, 'markUpdatesRead')).toHaveLength(1);
});

test('R4: a selection restored after a reload is read only after the user acts', async ({
  browser,
}) => {
  const first = await browser.newPage();
  await openJira(first, updatedPayload());
  await first.getByTestId('row-ALPHA-2').click();
  const state = await first.evaluate(() =>
    (
      window as unknown as { __vscodeTestHelpers: { getState: () => unknown } }
    ).__vscodeTestHelpers.getState()
  );
  await first.close();

  const page = await browser.newPage();
  await page.clock.install({ time: new Date('2026-03-11T09:00:00Z') });
  await openJira(page, updatedPayload(), { state });
  await page.clock.pauseAt(new Date('2026-03-11T10:00:00Z'));
  await expect(page.getByTestId('row-ALPHA-2')).toHaveAttribute('aria-selected', 'true');
  await page.clock.runFor(5000);
  expect(await sentOfType(page, 'markUpdatesRead')).toEqual([]);
  await page.getByTestId('row-ALPHA-2').click();
  await page.clock.runFor(2000);
  expect(await sentOfType(page, 'markUpdatesRead')).toHaveLength(1);
  await page.close();
});

test.describe('read timer review regressions', () => {
  async function open(page: Page, payload = updatedPayload()) {
    await page.clock.install({ time: new Date('2026-03-11T09:00:00Z') });
    await openJira(page, payload);
    await page.clock.pauseAt(new Date('2026-03-11T10:00:00Z'));
  }
  const marks = (page: Page) => sentOfType(page, 'markUpdatesRead');

  test('R3: a manual unread mark survives a focus change', async ({ page }) => {
    await open(page);
    const row = page.getByTestId('row-ALPHA-2');
    await row.click();
    await row.press('Shift+U');
    await row.press('Shift+U');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.clock.runFor(5000);
    expect((await marks(page)).map((mark) => mark.read)).toEqual([true, false]);
  });

  test('R4: an unscheduled issue in the calendar is read', async ({ page }) => {
    await open(page, updatedPayload({ view: { ...defaultViewState(), mode: 'calendar' } }));
    await page.getByTestId('unscheduled-ALPHA-2').click();
    await page.clock.runFor(2000);
    expect(await marks(page)).toHaveLength(1);
  });

  test('R5: hiding the row with a filter restarts the 2 seconds', async ({ page }) => {
    await open(page);
    await page.getByTestId('row-ALPHA-2').click();
    await page.clock.runFor(1500);
    await page.getByTestId('filter-text').fill('BETA');
    await page.clock.runFor(1000);
    await expect(page.getByTestId('row-ALPHA-2')).toHaveCount(0);
    expect(await marks(page)).toEqual([]);
    // The text filter applies after a short pause (at most 500 ms here).
    await page.getByTestId('filter-text').fill('');
    await page.clock.runFor(500);
    await expect(page.getByTestId('row-ALPHA-2')).toBeVisible();
    await page.clock.runFor(1400);
    expect(await marks(page)).toEqual([]);
    await page.clock.runFor(600);
    expect(await marks(page)).toHaveLength(1);
  });

  test('R6: a manual mark of another issue does not stop the timer', async ({ page }) => {
    await open(page);
    await page.getByTestId('row-ALPHA-2').click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.press('Shift+U');
    await page.clock.runFor(2000);
    expect((await marks(page)).map((mark) => mark.issueIds)).toEqual([['20007'], ['10002']]);
  });
});
