/**
 * Detail pane: safe rich text, links, personal edits and focus return.
 */
import { test, expect } from '@playwright/test';
import { details, listPayload, LIST_TODAY } from './fixtures/jira-data';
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
  await pane.getByTestId('detail-tag-input').fill('waiting');
  await pane.getByTestId('detail-tag-input').press('Enter');
  await pane.getByTestId('detail-due').fill('2026-04-01');
  await pane.getByTestId('detail-note').fill('Ask Ada about scope');
  await pane.getByTestId('detail-note').blur();

  await expect.poll(async () => (await sentOfType(page, 'setMeta')).length).toBe(5);
  const patches = (await sentOfType(page, 'setMeta')).map((message) => message.patch);
  expect(patches).toEqual([
    { personalPriority: 'P3' },
    { favorite: true },
    { tags: ['waiting'] },
    { personalDue: '2026-04-01' },
    { note: 'Ask Ada about scope' },
  ]);
  for (const message of await sentOfType(page, 'setMeta')) {
    expect(message.issueIds).toEqual(['10002']);
  }

  await pane.getByTestId('detail-due-clear').click();
  await pane.getByTestId('detail-tag-remove-waiting').click();
  await expect.poll(async () => (await sentOfType(page, 'setMeta')).length).toBe(7);
  const later = (await sentOfType(page, 'setMeta')).slice(5).map((message) => message.patch);
  expect(later).toEqual([{ personalDue: null }, { tags: null }]);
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

test('note tags can be switched in the detail pane', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('row-BETA-7').dblclick();
  const pane = page.getByTestId('detail-pane');
  await pane.getByTestId('note-toggle-later-maybe').click();
  await pane.getByTestId('note-toggle-focus').click();
  const messages = await sentOfType(page, 'setNoteTag');
  expect(messages).toEqual([
    { type: 'setNoteTag', tag: 'later-maybe', note: false },
    { type: 'setNoteTag', tag: 'focus', note: true },
  ]);
});
