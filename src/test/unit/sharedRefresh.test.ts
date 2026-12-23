/**
 * Automatic refreshes shared by several windows of one profile.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollectionBuilder } from '../../core/collections';
import { SyncService } from '../../core/SyncService';
import { JiraClient } from '../../jira/JiraClient';
import { ProfileStore } from '../../store/ProfileStore';
import { FakeJira } from '../fakes/fakeJira';

const SITE = 'https://example.atlassian.net';
const INTERVAL = 5 * 60_000;
const stores: ProfileStore[] = [];
let time = 0;
const clock = () => new Date(time);

beforeEach(() => {
  time = Date.parse('2026-12-23T10:00:00.000Z');
});

afterEach(() => stores.splice(0).forEach((store) => store.dispose()));

async function openWindow(storageRoot: string, jira: FakeJira) {
  const store = new ProfileStore(storageRoot, { siteUrl: SITE, accountId: jira.me });
  await store.open();
  stores.push(store);
  const client = new JiraClient(jira.transport, { sleep: async () => undefined, now: clock });
  const sync = new SyncService(client, store, { maxIssues: () => 1000, now: clock });
  return { store, sync };
}

async function twoWindows() {
  const root = mkdtempSync(path.join(tmpdir(), 'jira-personal-shared-'));
  const jira = new FakeJira([{ id: '1', key: 'A-1', summary: 'First', assignee: 'acc-me' }]);
  return { jira, a: await openWindow(root, jira), b: await openWindow(root, jira) };
}

const searches = (jira: FakeJira) =>
  jira.requests.filter((request) => request.path === '/rest/api/3/search/jql').length;

describe('shared automatic refresh', () => {
  it('lets only one window refresh per interval', async () => {
    const { jira, a, b } = await twoWindows();

    expect(await a.sync.refreshIfDue(INTERVAL)).toBe(true);
    const afterA = searches(jira);
    expect(afterA).toBeGreaterThan(0);
    expect(a.store.cache.current.refreshLease).toBeUndefined();
    expect(a.store.cache.current.lastAttemptAt).toBe(clock().toISOString());

    time += 60_000;
    expect(await b.sync.refreshIfDue(INTERVAL)).toBe(false);
    expect(searches(jira)).toBe(afterA);
    await b.store.cache.reload();
    expect(
      new CollectionBuilder(b.store.personal.current, b.store.cache.current).inboxIds()
    ).toEqual(['1']);

    time += INTERVAL;
    expect(await b.sync.refreshIfDue(INTERVAL)).toBe(true);
    expect(searches(jira)).toBeGreaterThan(afterA);
  });

  it('skips automatic refreshes during a lease of another window but not manual ones', async () => {
    const { jira, a, b } = await twoWindows();
    await a.store.cache.update((cache) => {
      cache.refreshLease = { owner: 'other-window', until: new Date(time + 60_000).toISOString() };
    });

    expect(await b.sync.refreshIfDue(INTERVAL)).toBe(false);
    expect(searches(jira)).toBe(0);

    await b.sync.refresh();
    expect(searches(jira)).toBeGreaterThan(0);
    await a.store.cache.reload();
    expect(a.store.cache.current.lastSyncAt).toBe(clock().toISOString());
    // A manual refresh takes over the lease and releases it at the end.
    expect(a.store.cache.current.refreshLease).toBeUndefined();
  });

  it('takes over an expired lease of a crashed window', async () => {
    const { jira, a, b } = await twoWindows();
    await a.store.cache.update((cache) => {
      cache.refreshLease = { owner: 'crashed-window', until: new Date(time - 1).toISOString() };
      cache.lastAttemptAt = new Date(time - INTERVAL).toISOString();
    });

    expect(await b.sync.refreshIfDue(INTERVAL)).toBe(true);
    expect(searches(jira)).toBeGreaterThan(0);
    expect(b.store.cache.current.refreshLease).toBeUndefined();
  });

  it('releases the lease after a failure and shares the error without retries', async () => {
    const { jira, a, b } = await twoWindows();
    jira.offline = true;

    await expect(a.sync.refreshIfDue(INTERVAL)).rejects.toBeDefined();
    const attempts = jira.requests.length;
    const cache = a.store.cache.current;
    expect(cache.refreshLease).toBeUndefined();
    expect(cache.lastAttemptAt).toBe(clock().toISOString());
    expect(cache.lastError).toBeTruthy();

    time += 60_000;
    expect(await b.sync.refreshIfDue(INTERVAL)).toBe(false);
    expect(jira.requests.length).toBe(attempts);
    await b.store.cache.reload();
    expect(b.sync.info.error).toBe(cache.lastError);
  });

  it('skips while this window refreshes', async () => {
    const { a } = await twoWindows();
    const running = a.sync.refresh();
    expect(await a.sync.refreshIfDue(INTERVAL)).toBe(false);
    await running;
  });
});

describe('review regressions of the shared refresh', () => {
  it('R1: reads the time under the lock, so a window that waited for it does not refresh again', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'jira-personal-shared-'));
    const jira = new FakeJira([{ id: '1', key: 'A-1', summary: 'First', assignee: 'acc-me' }]);
    const b = await openWindow(root, jira);
    // Window A started its timer 10 ms before B but gets the lock after B.
    const store = new ProfileStore(root, { siteUrl: SITE, accountId: jira.me });
    await store.open();
    stores.push(store);
    let aTime = time - 10;
    const a = new SyncService(
      new JiraClient(jira.transport, { now: () => new Date(aTime) }),
      store,
      {
        maxIssues: () => 1000,
        now: () => new Date(aTime),
      }
    );

    expect(await b.sync.refreshIfDue(INTERVAL)).toBe(true);
    const afterB = searches(jira);
    // A's refresh starts at an earlier time; the lock is granted later.
    const pending = a.refreshIfDue(INTERVAL);
    aTime = time + 20;
    expect(await pending).toBe(false);
    expect(searches(jira)).toBe(afterB);
  });

  it('R4: an older failed refresh does not show an error over a newer success', async () => {
    const { jira, a, b } = await twoWindows();
    // Window B finished a successful refresh that started after A's attempt.
    await b.store.cache.update((cache) => {
      cache.lastSyncAt = new Date(time + 60_000).toISOString();
    });
    jira.offline = true;
    await expect(a.sync.refresh()).rejects.toMatchObject({ kind: 'network' });
    await b.store.cache.reload();
    expect(b.store.cache.current.lastError).toBeUndefined();
    // Without a newer success the error is shared as before.
    time += 120_000;
    await expect(a.sync.refresh()).rejects.toMatchObject({ kind: 'network' });
    expect(a.store.cache.current.lastError).toMatch(/not reachable/);
  });

  it('R5: an older refresh keeps the result of a smart list created meanwhile', async () => {
    const { a } = await twoWindows();
    await a.store.cache.update((cache) => {
      cache.queries['smart:new'] = {
        jql: 'project = A',
        ids: ['1'],
        complete: true,
        fetchedAt: new Date(time + 60_000).toISOString(),
      };
    });
    await a.sync.refresh();
    expect(a.store.cache.current.queries['smart:new']).toBeDefined();
  });

  it('R6: a skipped automatic refresh does not rewrite the cache', async () => {
    const { a, b } = await twoWindows();
    await a.sync.refreshIfDue(INTERVAL);
    const revision = a.store.cache.current.revision;
    time += 60_000;
    // B has a stale copy, so only the check under the lock can skip it.
    expect(await b.sync.refreshIfDue(INTERVAL)).toBe(false);
    await a.store.cache.reload();
    expect(a.store.cache.current.revision).toBe(revision);
  });
});

describe('lease of a long refresh', () => {
  it('R1: renews the lease, so another window does not start a refresh meanwhile', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'jira-personal-shared-'));
    const jira = new FakeJira([{ id: '1', key: 'A-1', summary: 'First', assignee: 'acc-me' }]);
    const b = await openWindow(root, jira);
    const store = new ProfileStore(root, { siteUrl: SITE, accountId: jira.me });
    await store.open();
    stores.push(store);
    // Window A waits for Jira (for example after HTTP 429) until the test lets it go.
    let release = () => {};
    let started = () => {};
    const waiting = new Promise<void>((resolve) => (started = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow: typeof jira.transport = async (request) => {
      started();
      await gate;
      return jira.transport(request);
    };
    let renew: (() => Promise<void>) | undefined;
    const stop = vi.fn();
    const a = new SyncService(new JiraClient(slow, { now: clock }), store, {
      maxIssues: () => 1000,
      now: clock,
      leaseTimer: (callback) => {
        renew = callback;
        return stop;
      },
    });

    const running = a.refreshIfDue(60_000);
    await waiting;
    // Past the first lease and the recent-attempt window of a 1-minute interval.
    time += 3 * 60_000;
    await renew!();
    await b.store.cache.reload();
    expect(await b.sync.refreshIfDue(60_000)).toBe(false);

    release();
    expect(await running).toBe(true);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(store.cache.current.refreshLease).toBeUndefined();
    // A late renewal after the end does not bring the lease back.
    await renew!();
    expect(store.cache.current.refreshLease).toBeUndefined();
  });
});
