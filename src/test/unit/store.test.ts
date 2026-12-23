import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addIssues, createContainer, membershipsOf, setMeta } from '../../core/personal';
import { ProfileStore, profileDirName } from '../../store/ProfileStore';

const stores: ProfileStore[] = [];

function root(): string {
  return mkdtempSync(path.join(tmpdir(), 'jira-personal-'));
}

async function open(
  storageRoot: string,
  accountId = 'acc-me',
  siteUrl = 'https://example.atlassian.net'
): Promise<ProfileStore> {
  const store = new ProfileStore(storageRoot, { siteUrl, accountId });
  await store.open();
  stores.push(store);
  return store;
}

afterEach(() => {
  stores.splice(0).forEach((store) => store.dispose());
});

describe('ProfileStore', () => {
  it('keeps parallel changes of two windows to different issues', async () => {
    const storageRoot = root();
    const first = await open(storageRoot);
    const second = await open(storageRoot);
    const { result: listId } = await first.personal.update((doc) =>
      createContainer(doc, { kind: 'list', name: 'Today', parentId: null })
    );
    await second.personal.reload();

    // Both windows start from the same revision and change different issues.
    await Promise.all([
      first.personal.update((doc) => setMeta(doc, ['1'], { personalPriority: 'P0' })),
      second.personal.update((doc) => setMeta(doc, ['2'], { personalPriority: 'P2' })),
      first.personal.update((doc) => addIssues(doc, listId, ['1'], null)),
      second.personal.update((doc) => addIssues(doc, listId, ['2'], null)),
    ]);

    await first.personal.reload();
    const doc = first.personal.current;
    expect(doc.meta['1'].personalPriority).toBe('P0');
    expect(doc.meta['2'].personalPriority).toBe('P2');
    expect(
      membershipsOf(doc, listId)
        .map((membership) => membership.issueId)
        .sort()
    ).toEqual(['1', '2']);
    expect(doc.revision).toBe(5);
  });

  it('notifies the other window about a change', async () => {
    const storageRoot = root();
    const first = await open(storageRoot);
    const second = await open(storageRoot);
    const seen: number[] = [];
    second.personal.onDidChange((doc) => seen.push(doc.revision));

    await first.personal.update((doc) => setMeta(doc, ['1'], { favorite: true }));
    await second.personal.reload();

    expect(seen).toEqual([1]);
    expect(second.personal.current.meta['1'].favorite).toBe(true);
  });

  it('writes atomically and leaves no temporary files', async () => {
    const store = await open(root());
    for (let index = 0; index < 20; index++) {
      await store.personal.update((doc) => setMeta(doc, [String(index)], { favorite: true }));
    }
    const files = readdirSync(store.directory);
    expect(files.filter((file) => file.endsWith('.tmp'))).toEqual([]);
    expect(
      JSON.parse(readFileSync(path.join(store.directory, 'personal.json'), 'utf8')).revision
    ).toBe(20);
  });

  it('keeps a copy of an unreadable file and starts empty', async () => {
    const storageRoot = root();
    const first = await open(storageRoot);
    first.dispose();
    writeFileSync(path.join(first.directory, 'personal.json'), '{ broken');
    const second = await open(storageRoot);
    expect(second.personal.current.containers).toEqual([]);
    expect(
      readdirSync(second.directory).some((file) => file.startsWith('personal.json.corrupt-'))
    ).toBe(true);
  });

  it('separates sites and accounts', async () => {
    const storageRoot = root();
    const mine = await open(storageRoot, 'acc-me');
    await mine.personal.update((doc) => setMeta(doc, ['1'], { note: 'private' }));
    const other = await open(storageRoot, 'acc-other');
    const otherSite = await open(storageRoot, 'acc-me', 'https://other.atlassian.net');
    expect(other.personal.current.meta).toEqual({});
    expect(otherSite.personal.current.meta).toEqual({});
    expect(
      profileDirName({ siteUrl: 'https://example.atlassian.net', accountId: 'acc-me' })
    ).not.toContain('acc-me');
  });

  it('does not rewrite the Jira cache on a personal change', async () => {
    const store = await open(root());
    await store.cache.update((cache) => {
      cache.lastSyncAt = '2026-12-01T00:00:00Z';
    });
    const before = readFileSync(path.join(store.directory, 'cache.json'), 'utf8');
    await store.personal.update((doc) => setMeta(doc, ['1'], { favorite: true }));
    expect(readFileSync(path.join(store.directory, 'cache.json'), 'utf8')).toBe(before);
  });
});
