/**
 * Table and compact list: priorities, manual order, sorting, selection and keyboard.
 */
import { test, expect } from '@playwright/test';
import { listPayload, LIST_TODAY } from './fixtures/jira-data';
import { expectSent, host, openJira, sentOfType, hideDone } from './fixtures/jira-page';

test.use({ viewport: { width: 1280, height: 800 } });

test('shows the title and both priorities as text in the same row', async ({ page }) => {
  await openJira(page, listPayload());

  await expect(page.getByTestId('collection-title')).toHaveText('Work / Today');
  const row = page.getByTestId('row-ALPHA-1');
  await expect(row.getByTestId('personal-ALPHA-1')).toHaveText('P0');
  await expect(row.getByTestId('personal-ALPHA-1')).toHaveAttribute(
    'data-testid',
    'personal-ALPHA-1'
  );
  await expect(row.getByTestId('jira-priority-ALPHA-1')).toHaveText('Medium');
  await expect(row.getByTestId('jira-priority-ALPHA-1')).toHaveAttribute(
    'title',
    'Jira priority (team field, read-only)'
  );
  await expect(page.getByTestId('personal-ALPHA-3')).toHaveText('—');
});

test('compact view shows the personal badge and "Jira: <priority>"', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('view-compact').click();

  const row = page.getByTestId('row-ALPHA-1');
  await expect(row.getByTestId('personal-ALPHA-1')).toHaveText('P0');
  await expect(row.getByTestId('jira-priority-ALPHA-1')).toHaveText('Jira: Medium');
  const view = await expectSent(page, 'setView');
  expect(view.patch).toEqual({ mode: 'compact' });
});

test('drag reorder sends the visible target, also with a filter that hides a row', async ({
  page,
}) => {
  await openJira(page, listPayload());

  await page
    .getByTestId('drag-handle-BETA-8')
    .dragTo(page.getByTestId('row-ALPHA-2'), { targetPosition: { x: 200, y: 3 } });
  const first = await expectSent(page, 'reorder');
  expect(first).toEqual({
    type: 'reorder',
    containerId: LIST_TODAY,
    issueIds: ['20008'],
    beforeIssueId: '10002',
  });

  // "e" hides ALPHA-3 ("Sort old builds"), which lies between ALPHA-2 and BETA-7.
  await page.getByTestId('filter-text').fill('e');
  await expect(page.getByTestId('row-ALPHA-3')).toHaveCount(0);
  await page
    .getByTestId('drag-handle-ALPHA-1')
    .dragTo(page.getByTestId('row-ALPHA-2'), { targetPosition: { x: 200, y: 20 } });

  await expect.poll(async () => (await sentOfType(page, 'reorder')).length).toBe(2);
  const second = (await sentOfType(page, 'reorder'))[1];
  expect(second).toEqual({
    type: 'reorder',
    containerId: LIST_TODAY,
    issueIds: ['10001'],
    beforeIssueId: '20007',
  });
});

test('sorting by a column disables drag handles and My order enables them', async ({ page }) => {
  await openJira(page, listPayload());
  const handle = page.getByTestId('drag-handle-ALPHA-1');
  await expect(handle).toHaveAttribute('aria-disabled', 'false');

  await page.getByTestId('column-summary').getByRole('button').click();
  const sort = await expectSent(page, 'setView');
  expect(sort.patch).toEqual({ sort: { column: 'summary', direction: 'asc' } });
  await expect(handle).toHaveAttribute('aria-disabled', 'true');
  await expect(handle).toHaveAttribute(
    'title',
    'Sorting by column — switch to My order to reorder'
  );
  await expect(page.getByTestId('row-ALPHA-1')).toHaveAttribute('draggable', 'false');
  // Sorted ascending by summary: "Fix login timeout" comes first.
  await expect(page.locator('tbody tr').first()).toHaveAttribute('data-testid', 'row-ALPHA-1');
  await expect(page.locator('tbody tr').nth(1)).toHaveAttribute('data-testid', 'row-BETA-7');

  await page.getByTestId('my-order').click();
  await expect(handle).toHaveAttribute('aria-disabled', 'false');
  await expect(page.getByTestId('row-ALPHA-1')).toHaveAttribute('draggable', 'true');
  const messages = await sentOfType(page, 'setView');
  expect(messages[messages.length - 1].patch).toEqual({ sort: null });
});

test('header click cycles asc, desc and My order', async ({ page }) => {
  await openJira(page, listPayload());
  const header = page.getByTestId('column-key').getByRole('button');
  await header.click();
  await header.click();
  await header.click();
  const patches = (await sentOfType(page, 'setView')).map((message) => message.patch);
  expect(patches).toEqual([
    { sort: { column: 'key', direction: 'asc' } },
    { sort: { column: 'key', direction: 'desc' } },
    { sort: null },
  ]);
});

test('Alt+ArrowDown moves the selected row one visible position', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-ALPHA-2').click();
  await page.keyboard.press('Alt+ArrowDown');

  const message = await expectSent(page, 'reorder');
  expect(message).toEqual({
    type: 'reorder',
    containerId: LIST_TODAY,
    issueIds: ['10002'],
    beforeIssueId: '20007',
  });
  // The row moved locally and keeps focus, so a second press moves it again.
  await expect(page.locator('tbody tr').nth(2)).toHaveAttribute('data-testid', 'row-ALPHA-2');
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(async () => (await sentOfType(page, 'reorder')).length).toBe(2);
  expect((await sentOfType(page, 'reorder'))[1].beforeIssueId).toBe('10003');
});

test('multi-select and Move to… send pickTarget with both IDs', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-ALPHA-1').click();
  await page.getByTestId('row-BETA-7').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('selection-count')).toHaveText('2 selected');

  await page.getByTestId('bulk-move').click();
  const message = await expectSent(page, 'pickTarget');
  expect(message).toEqual({
    type: 'pickTarget',
    mode: 'move',
    issueIds: ['10001', '20007'],
    fromContainerId: LIST_TODAY,
  });
});

test('Shift+click selects a range and Ctrl/Cmd+A selects all visible rows', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-ALPHA-1').click();
  await page.getByTestId('row-ALPHA-3').click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('selection-count')).toHaveText('3 selected');

  await hideDone(page);
  await page.getByTestId('row-ALPHA-1').click();
  await page.keyboard.press('ControlOrMeta+a');
  await expect(page.getByTestId('selection-count')).toHaveText('4 selected');
});

test('keyboard 0-3 and Backspace set personal priority of selected rows', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-ALPHA-3').click();
  await page.keyboard.press('2');
  let message = await expectSent(page, 'setMeta');
  expect(message).toEqual({
    type: 'setMeta',
    issueIds: ['10003'],
    patch: { personalPriority: 'P2' },
  });
  await expect(page.getByTestId('personal-ALPHA-3')).toHaveText('P2');

  await page.keyboard.press('Backspace');
  await expect.poll(async () => (await sentOfType(page, 'setMeta')).length).toBe(2);
  message = (await sentOfType(page, 'setMeta'))[1];
  expect(message.patch).toEqual({ personalPriority: null });
  await expect(page.getByTestId('personal-ALPHA-3')).toHaveText('—');
});

test('inline personal priority select sends setMeta', async ({ page }) => {
  await openJira(page, listPayload());
  await page
    .getByTestId('row-BETA-8')
    .getByLabel('Personal priority (only for you)')
    .selectOption('P3');
  const message = await expectSent(page, 'setMeta');
  expect(message).toEqual({
    type: 'setMeta',
    issueIds: ['20008'],
    patch: { personalPriority: 'P3' },
  });
});

test('context menu opens with Shift+F10 and runs actions', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-ALPHA-2').click();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByTestId('context-menu')).toBeVisible();
  await page.getByTestId('menu-add').click();
  const message = await expectSent(page, 'pickTarget');
  expect(message).toEqual({ type: 'pickTarget', mode: 'add', issueIds: ['10002'] });
  await expect(page.getByTestId('context-menu')).toHaveCount(0);

  await page.getByTestId('row-BETA-7').click({ button: 'right' });
  await page.getByTestId('menu-remove').click();
  const remove = await expectSent(page, 'remove');
  expect(remove).toEqual({ type: 'remove', issueIds: ['20007'], containerId: LIST_TODAY });
});

test('column menu hides and moves columns', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('columns-menu').click();
  await page.getByTestId('column-toggle-assignee').uncheck();
  await expect(page.getByTestId('column-assignee')).toHaveCount(0);
  await page.getByLabel('Move Key left').click();
  const patches = (await sentOfType(page, 'setView')).map((message) => message.patch);
  expect(patches).toEqual([
    { columns: ['personalPriority', 'key', 'summary', 'jiraPriority', 'status'] },
    { columns: ['key', 'personalPriority', 'summary', 'jiraPriority', 'status'] },
  ]);
});

test('unavailable issues show the key and an Unavailable label only', async ({ page }) => {
  const payload = listPayload();
  payload.rows[4] = {
    ...payload.rows[4],
    issue: { ...payload.rows[4].issue, unavailable: true },
  };
  await openJira(page, payload);
  const row = page.getByTestId('row-BETA-8');
  await expect(row).toContainText('BETA-8');
  await expect(row).toContainText('Unavailable');
  await expect(row).not.toContainText('Payment webhook docs');
  await expect(row.getByTestId('jira-priority-BETA-8')).toHaveText('');
});

test('keeps selection for the same collection and resets it for another', async ({ page }) => {
  const payload = listPayload();
  await openJira(page, payload);
  await page.getByTestId('row-ALPHA-2').click();
  await page.evaluate((data) => {
    window.dispatchEvent(
      new MessageEvent('message', { data: { type: 'collection', payload: data } })
    );
  }, payload);
  await expect(page.getByTestId('selection-count')).toHaveText('1 selected');

  const other = { ...listPayload(), id: 'container:other' as const, title: 'Other' };
  await page.evaluate((data) => {
    window.dispatchEvent(
      new MessageEvent('message', { data: { type: 'collection', payload: data } })
    );
  }, other);
  await expect(page.getByTestId('collection-title')).toHaveText('Other');
  await expect(page.getByTestId('selection-hint')).toBeVisible();
});

test('important priorities and issue types are colored; odd lines are darker', async ({ page }) => {
  await openJira(page, listPayload());
  // ALPHA-1: Medium, P0, Task. The Low issue BETA-8 keeps the text color.
  await expect(page.getByTestId('jira-priority-ALPHA-1')).toHaveClass(/tone-medium/);
  await expect(page.getByTestId('jira-priority-BETA-8')).not.toHaveClass(/tone-/);
  await expect(page.getByTestId('personal-ALPHA-1')).toHaveClass(/level-p0/);
  await expect(page.getByTestId('personal-BETA-8')).toHaveClass(/empty/);

  const rows = page.locator('tbody tr');
  const background = (index: number) =>
    rows.nth(index).evaluate((row) => getComputedStyle(row).backgroundColor);
  expect(await background(0)).not.toBe(await background(1));
  expect(await background(0)).toBe(await background(2));
  const padding = await page
    .getByTestId('jira-priority-ALPHA-1')
    .locator('xpath=ancestor::td')
    .evaluate((cell) => [getComputedStyle(cell).paddingTop, getComputedStyle(cell).paddingBottom]);
  expect(padding).toEqual(['4px', '4px']);
});

test('R2, R8: tone colors in a row, plain on the selection, P3 and Task', async ({ page }) => {
  const payload = listPayload();
  payload.view = {
    ...payload.view,
    columns: [...payload.view.columns.filter((column) => column !== 'type'), 'type'],
  };
  payload.rows = payload.rows.map((row) =>
    row.issue.key === 'BETA-8' ? { ...row, meta: { ...row.meta, personalPriority: 'P3' } } : row
  );
  await openJira(page, payload);
  const color = (testId: string) =>
    page.getByTestId(testId).evaluate((element) => getComputedStyle(element).color);
  const rowColor = (key: string) =>
    page.getByTestId(`row-${key}`).evaluate((element) => getComputedStyle(element).color);

  await expect(page.getByTestId('type-ALPHA-1')).toHaveClass(/tone-task/);
  await expect(page.getByTestId('personal-BETA-8')).toHaveText('P3');
  await expect(page.getByTestId('personal-BETA-8')).toHaveClass(/level-p3/);
  // A colored value differs from the row text; on a selected row it takes the selection color.
  expect(await color('jira-priority-ALPHA-1')).not.toBe(await rowColor('ALPHA-1'));
  expect(await color('type-ALPHA-1')).not.toBe(await rowColor('ALPHA-1'));
  // A task does not look like the issue key link.
  expect(await color('type-ALPHA-1')).not.toBe(await color('key-link-ALPHA-1'));
  await page.getByTestId('row-ALPHA-1').click();
  expect(await color('jira-priority-ALPHA-1')).toBe(await rowColor('ALPHA-1'));
  expect(await color('type-ALPHA-1')).toBe(await rowColor('ALPHA-1'));
});

for (const light of [false, true]) {
  test(`personal priorities are outline badges in different colors (${light ? 'light' : 'dark'})`, async ({
    page,
  }) => {
    const payload = listPayload();
    payload.rows = payload.rows.map((row) =>
      row.issue.key === 'BETA-8'
        ? {
            ...row,
            issue: { ...row.issue, priority: 'Highest' },
            meta: { ...row.meta, personalPriority: 'P3' },
          }
        : row
    );
    await openJira(page, payload, { light });
    const jiraColor = (key: string) =>
      page
        .getByTestId(`jira-priority-${key}`)
        .evaluate((element) => getComputedStyle(element).color);
    const style = (key: string) =>
      page.getByTestId(`personal-${key}`).evaluate((element) => {
        const computed = getComputedStyle(element);
        return {
          background: computed.backgroundColor,
          border: computed.borderTopColor,
          borderWidth: computed.borderTopWidth,
          color: computed.color,
        };
      });
    // P0, P1, P2, P3 in this order.
    const keys = ['ALPHA-1', 'ALPHA-2', 'BETA-7', 'BETA-8'];
    const styles = await Promise.all(keys.map(style));

    for (const item of styles) {
      expect(item.background).toBe('rgba(0, 0, 0, 0)');
      expect(item.borderWidth).toBe('1px');
      expect(item.border).toBe(item.color);
    }
    // P0 and P1 have the colors of the Jira priorities Highest and Medium.
    expect(styles[0].color).toBe(await jiraColor('BETA-8'));
    expect(styles[1].color).toBe(await jiraColor('ALPHA-1'));
    // P2 is blue and P3 is gray.
    const [p2, p3] = styles.slice(2).map((item) => toRgb(item.color));
    expect(p2.b).toBeGreaterThan(Math.max(p2.r, p2.g));
    expect(Math.max(p3.r, p3.g, p3.b) - Math.min(p3.r, p3.g, p3.b)).toBeLessThan(10);
    expect(new Set(styles.map((item) => item.color)).size).toBe(4);
    if (light) {
      // The small blue text stays readable on a white background.
      expect(contrast(p2, { r: 255, g: 255, b: 255 })).toBeGreaterThanOrEqual(4.5);
    }

    // On a selected row the badge takes the selection text color.
    await page.getByTestId('row-ALPHA-1').click();
    const rowColor = await page
      .getByTestId('row-ALPHA-1')
      .evaluate((element) => getComputedStyle(element).color);
    expect((await style('ALPHA-1')).color).toBe(rowColor);
  });
}

test('without the selection bar the context menu has the actions', async ({ page }) => {
  await openJira(page, listPayload({ selectionToolbar: false }));
  await page.getByTestId('row-ALPHA-1').click();
  await expect(page.getByTestId('bulk-toolbar')).toHaveCount(0);
  await page.getByTestId('row-ALPHA-1').press('Shift+F10');
  await expect(page.getByTestId('menu-favorite')).toBeVisible();
  await expect(page.getByTestId('menu-open-jira')).toBeVisible();
  await page.getByTestId('menu-clear-selection').click();
  await expect(page.getByTestId('row-ALPHA-1')).toHaveAttribute('aria-selected', 'false');
});

test('a long menu near the bottom stays inside the window and scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 220 });
  await openJira(page, listPayload({ selectionToolbar: false }));
  await page.getByTestId('row-ALPHA-1').click({ button: 'right' });
  const menu = page.getByTestId('context-menu');
  const box = (await menu.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(220);
  await page.getByTestId('menu-clear-selection').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('menu-clear-selection')).toBeInViewport();
});

test('the list font size follows the setting; the board keeps its sizes', async ({ page }) => {
  const fontSize = (testId: string) =>
    page.getByTestId(testId).evaluate((element) => getComputedStyle(element).fontSize);
  const keySize = (rowTestId: string) =>
    page
      .getByTestId(rowTestId)
      .evaluate((element) => getComputedStyle(element.querySelector('.key')!).fontSize);
  const height = async (testId: string) =>
    Math.round((await page.getByTestId(testId).boundingBox())!.height);

  // Without the setting the sizes are the original ones.
  await openJira(page, listPayload());
  expect(await fontSize('issue-table')).toBe('13px');
  expect(await keySize('row-ALPHA-1')).toBe('12px');
  expect(await fontSize('personal-ALPHA-1')).toBe('11px');
  const tableRow = await height('row-ALPHA-1');

  // The setting arrives with the next payload and scales every size of the row.
  await host(page, { type: 'collection', payload: listPayload({ listFontSize: 16 }) });
  await expect.poll(() => fontSize('issue-table')).toBe('16px');
  expect(await keySize('row-ALPHA-1')).toBe('15px');
  expect(await fontSize('personal-ALPHA-1')).toBe('14px');
  expect(await height('row-ALPHA-1')).toBeGreaterThanOrEqual(tableRow + 3);

  await page.getByTestId('view-compact').click();
  expect(await fontSize('compact-list')).toBe('16px');
  expect(await height('row-ALPHA-1')).toBe(27);

  // At the largest size the row grows with its content instead of letting it overflow.
  const compactView = { ...listPayload().view, mode: 'compact' as const };
  await host(page, {
    type: 'collection',
    payload: listPayload({ listFontSize: 24, view: compactView }),
  });
  await expect.poll(() => fontSize('compact-list')).toBe('24px');
  const overflow = await page.getByTestId('row-ALPHA-1').evaluate((row) => {
    const box = row.getBoundingClientRect();
    return [...row.children].some((child) => {
      const inner = child.getBoundingClientRect();
      return inner.top < box.top - 0.01 || inner.bottom > box.bottom + 0.01;
    });
  });
  expect(overflow).toBe(false);

  // The board is not a list: its cards keep 12px keys and 11px badges.
  await page.getByTestId('view-board').click();
  const card = `card-${LIST_TODAY}-ALPHA-1`;
  expect(await keySize(card)).toBe('12px');
  expect(await fontSize('personal-ALPHA-1')).toBe('11px');
});

/** A computed CSS color ("rgb(...)" or "color(srgb ...)") as 0–255 channels. */
function toRgb(color: string): { r: number; g: number; b: number } {
  const values = (color.match(/[\d.]+/g) ?? []).map(Number);
  const scale = color.startsWith('color(') ? 255 : 1;
  const [r, g, b] = values.slice(0, 3).map((value) => value * scale);
  return { r, g, b };
}

/** WCAG contrast ratio of two colors. */
function contrast(
  first: { r: number; g: number; b: number },
  second: { r: number; g: number; b: number }
): number {
  const luminance = ({ r, g, b }: { r: number; g: number; b: number }) => {
    const [red, green, blue] = [r, g, b].map((channel) => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}
