/**
 * Detail pane: safe rich text, links, personal edits and focus return.
 */
import { test, expect } from '@playwright/test';
import { details, listPayload, LIST_PAYMENTS, LIST_TODAY } from './fixtures/jira-data';
import { expectSent, host, openJira, sentOfType } from './fixtures/jira-page';

test.use({ viewport: { width: 1280, height: 800 } });

test('renders rich text as text and links through the host', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-ALPHA-1').dblclick();
  const load = await expectSent(page, 'loadDetails');
  expect(load).toEqual({ type: 'loadDetails', issueId: '10001' });

  const pane = page.getByTestId('detail-pane');
  await expect(pane.getByTestId('detail-loading')).toHaveText('Loading…');
  await host(page, { type: 'details', details: details('10001') });

  const description = pane.getByTestId('detail-description');
  await expect(description).toContainText('Payload: <img src=x onerror=alert(1)>');
  await expect(description).toContainText('<script>alert(2)</script>');
  await expect(page.locator('img')).toHaveCount(0);
  await expect(page.locator('[data-testid="detail-description"] script')).toHaveCount(0);
  await expect(description.locator('ol > li')).toHaveCount(2);
  await expect(description.locator('ol ul li')).toHaveText('Nested item');
  await expect(description).toContainText('[table not shown]');
  await expect(pane.getByTestId('comment-count')).toHaveText('(1 of 3)');
  await expect(pane.getByTestId('comment')).toContainText('Grace Sample');

  await description.getByTestId('rich-link').click();
  const link = await expectSent(page, 'openLink');
  expect(link).toEqual({ type: 'openLink', href: 'https://example.com/docs' });
  expect(page.url()).toContain('/jira.html');

  await pane.getByTestId('detail-key').click();
  expect(await expectSent(page, 'openInJira')).toEqual({ type: 'openInJira', issueId: '10001' });
});

test('shows the details error', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-ALPHA-2').click();
  await page.keyboard.press('Enter');
  await host(page, {
    type: 'details',
    details: { ...details('10002'), error: 'Jira did not answer' },
  });
  await expect(page.getByTestId('detail-error')).toHaveText('Jira did not answer');
});

test('"Only for me" edits send setMeta', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-ALPHA-2').dblclick();
  const pane = page.getByTestId('detail-pane');
  await expect(pane.getByTestId('only-for-me')).toContainText('Only for me');
  await expect(pane.getByTestId('only-for-me')).toContainText('This is not a Jira comment.');

  await pane.getByTestId('detail-priority').selectOption('P3');
  await pane.getByTestId('detail-favorite').click();
  await pane.getByTestId('detail-due').fill('2026-04-01');
  await pane.getByTestId('detail-note').fill('Ask Ada about scope');
  await pane.getByTestId('detail-note').blur();

  await expect.poll(async () => (await sentOfType(page, 'setMeta')).length).toBe(4);
  const patches = (await sentOfType(page, 'setMeta')).map((message) => message.patch);
  expect(patches).toEqual([
    { personalPriority: 'P3' },
    { favorite: true },
    { personalDue: '2026-04-01' },
    { note: 'Ask Ada about scope' },
  ]);
  for (const message of await sentOfType(page, 'setMeta')) {
    expect(message.issueIds).toEqual(['10002']);
  }

  await pane.getByTestId('detail-due-clear').click();
  await expect.poll(async () => (await sentOfType(page, 'setMeta')).length).toBe(5);
  expect((await sentOfType(page, 'setMeta'))[4].patch).toEqual({ personalDue: null });
});

test('note is saved after a pause', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-ALPHA-2').dblclick();
  await page.getByTestId('detail-note').fill('Draft');
  const message = await expectSent(page, 'setMeta');
  expect(message.patch).toEqual({ note: 'Draft' });
});

test('placements can be removed and closing returns focus to the row', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-ALPHA-1').dblclick();
  const pane = page.getByTestId('detail-pane');
  await expect(pane.getByTestId('detail-placements')).toContainText('Work / Today');
  await pane.getByTestId(`detail-remove-${LIST_TODAY}`).click();
  expect(await expectSent(page, 'remove')).toEqual({
    type: 'remove',
    issueIds: ['10001'],
    containerId: LIST_TODAY,
  });

  await pane.getByTestId('detail-move').click();
  expect(await expectSent(page, 'pickTarget')).toEqual({
    type: 'pickTarget',
    mode: 'move',
    issueIds: ['10001'],
    fromContainerId: LIST_TODAY,
  });

  await pane.getByTestId('detail-close').click();
  await expect(pane).toHaveCount(0);
  await expect(page.getByTestId('row-ALPHA-1')).toBeFocused();
  await expect(page.getByTestId('selection-count')).toHaveText('1 selected');
});

test('"In lists" opens a list and adds the issue to a list by name', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-BETA-7').dblclick();
  const pane = page.getByTestId('detail-pane');

  await pane.getByTestId(`detail-open-list-${LIST_PAYMENTS}`).click();
  expect(await expectSent(page, 'openLists')).toEqual({
    type: 'openLists',
    containerIds: [LIST_PAYMENTS],
  });

  const options = await pane
    .locator('#detail-list-paths option')
    .evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value));
  expect(options).toEqual(['Work', 'Work / Today', 'Work / Later', 'Work / Payments']);

  const input = pane.getByTestId('detail-add-list-input');
  await input.fill('Work / Later');
  await input.press('Enter');
  expect(await expectSent(page, 'addToListByName')).toEqual({
    type: 'addToListByName',
    issueIds: ['20007'],
    name: 'Work / Later',
  });
  await expect(input).toHaveValue('');

  await input.fill('  Reading  ');
  await pane.getByTestId('detail-add-list').click();
  await expect.poll(async () => (await sentOfType(page, 'addToListByName')).length).toBe(2);
  expect((await sentOfType(page, 'addToListByName'))[1]).toEqual({
    type: 'addToListByName',
    issueIds: ['20007'],
    name: 'Reading',
  });
});

test('the "Add to list" draft is cleared when another issue opens or the pane closes', async ({
  page,
}) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-BETA-7').dblclick();
  const input = page.getByTestId('detail-add-list-input');
  await input.fill('Draft for BETA-7');

  await page.getByTestId('row-ALPHA-1').click();
  await expect(page.getByTestId('detail-key')).toHaveText('ALPHA-1');
  await expect(input).toHaveValue('');

  await input.fill('Draft for ALPHA-1');
  await page.getByTestId('detail-close').click();
  await page.getByTestId('row-ALPHA-1').dblclick();
  await expect(input).toHaveValue('');
  expect(await sentOfType(page, 'addToListByName')).toHaveLength(0);
});

test('a second double click closes the details; on another row it switches', async ({ page }) => {
  await openJira(page, listPayload());
  const pane = page.getByTestId('detail-pane');
  await page.getByTestId('row-ALPHA-1').dblclick();
  await expect(pane).toBeVisible();
  const loads = (await sentOfType(page, 'loadDetails')).length;
  await page.getByTestId('row-ALPHA-2').dblclick();
  await expect(pane).toBeVisible();
  // Switching loads the details once (R3).
  expect((await sentOfType(page, 'loadDetails')).slice(loads)).toEqual([
    expect.objectContaining({ issueId: '10002' }),
  ]);
  await page.getByTestId('row-ALPHA-2').dblclick();
  await expect(pane).toHaveCount(0);
  await expect(page.getByTestId('row-ALPHA-2')).toBeFocused();
});

test('the issue key opens the issue in Jira', async ({ page }) => {
  await openJira(page, listPayload());
  const before = (await sentOfType(page, 'loadDetails')).length;
  await page.getByTestId('key-link-ALPHA-2').click();
  expect(await expectSent(page, 'openInJira')).toEqual({ type: 'openInJira', issueId: '10002' });
  await expect(page.getByTestId('row-ALPHA-2')).not.toHaveAttribute('aria-selected', 'true');

  // A double click on the key opens Jira once and does not open the details (R1).
  const opened = (await sentOfType(page, 'openInJira')).length;
  await page.getByTestId('key-link-ALPHA-2').dblclick();
  await expect(page.getByTestId('detail-pane')).toHaveCount(0);
  expect((await sentOfType(page, 'loadDetails')).length).toBe(before);
  expect((await sentOfType(page, 'openInJira')).length).toBe(opened + 1);

  // Enter on the focused key opens Jira, not the details (R5).
  await page.getByTestId('key-link-ALPHA-2').focus();
  await page.keyboard.press('Enter');
  expect((await sentOfType(page, 'openInJira')).length).toBe(opened + 2);
  await expect(page.getByTestId('detail-pane')).toHaveCount(0);

  // With Cmd or Ctrl the key selects like the rest of the row.
  const count = (await sentOfType(page, 'openInJira')).length;
  await page.getByTestId('key-link-ALPHA-2').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('row-ALPHA-2')).toHaveAttribute('aria-selected', 'true');
  expect((await sentOfType(page, 'openInJira')).length).toBe(count);
});
