/**
 * Tag navigation and the Jira search collection.
 */
import { test, expect } from '@playwright/test';
import { listPayload, searchPayload, searchState, tagsPayload } from './fixtures/jira-data';
import { expectSent, host, openJira, sentOfType } from './fixtures/jira-page';

test.use({ viewport: { width: 1280, height: 800 } });

test('clicking a facet adds the tag', async ({ page }) => {
  await openJira(page, tagsPayload());
  await expect(page.getByTestId('selected-tag-focus')).toBeVisible();
  await page.getByTestId('facet-urgent').click();
  expect(await expectSent(page, 'openTags')).toEqual({
    type: 'openTags',
    tags: ['focus', 'urgent'],
  });
});

test('removing a selected tag sends the remaining tags', async ({ page }) => {
  await openJira(page, tagsPayload());
  await page.getByTestId('remove-tag-focus').click();
  expect(await expectSent(page, 'openTags')).toEqual({ type: 'openTags', tags: [] });
});

test('tag chips open the tag selection; note tags are plain text', async ({ page }) => {
  await openJira(page, listPayload());
  await page.getByTestId('columns-menu').click();
  await page.getByTestId('column-toggle-tags').check();
  await page.keyboard.press('Escape');

  const row = page.getByTestId('row-BETA-7');
  const note = row.getByTestId('note-tag-later-maybe');
  await expect(note).toHaveAttribute('title', 'Note tag — not used for grouping');
  await expect(row.locator('button', { hasText: 'later-maybe' })).toHaveCount(0);
  await note.click();
  await page.waitForTimeout(100);
  expect(await sentOfType(page, 'openTags')).toHaveLength(0);

  await row.getByTestId('tag-focus').click();
  expect(await expectSent(page, 'openTags')).toEqual({ type: 'openTags', tags: ['focus'] });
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
