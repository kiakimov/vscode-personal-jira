import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { JiraPersonal } from '../../app/JiraPersonal';
import { addIssues, createContainer, membershipsOf } from '../../core/personal';
import { AuthService } from '../../jira/AuthService';
import { JiraClient } from '../../jira/JiraClient';
import { pickPlacementTarget } from '../../providers/pickers';
import { FakeJira } from '../fakes/fakeJira';

function secrets() {
  const values = new Map<string, string>();
  return {
    values,
    get: vi.fn(async (key: string) => values.get(key)),
    store: vi.fn(async (key: string, value: string) => void values.set(key, value)),
    delete: vi.fn(async (key: string) => void values.delete(key)),
  };
}

describe('AuthService (R7)', () => {
  it('signs out only the account of the calling window', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'jira-personal-auth-'));
    const store = secrets();
    const auth = new AuthService(store as never, root);
    const other = {
      siteUrl: 'https://example.atlassian.net',
      email: 'b@example.com',
      accountId: 'acc-b',
      displayName: 'B',
    };
    writeFileSync(path.join(root, 'connection.json'), JSON.stringify(other));
    store.values.set('jiraPersonal.token:https://example.atlassian.net|b@example.com', 'token-b');

    await auth.signOut({ ...other, email: 'a@example.com', accountId: 'acc-a' });

    expect(JSON.parse(readFileSync(path.join(root, 'connection.json'), 'utf8')).accountId).toBe(
      'acc-b'
    );
    expect(store.values.size).toBe(1);
    expect((await auth.restore())?.fingerprint).toBeDefined();
  });
});

describe('JiraClient auth listeners (R12)', () => {
  it('reports a rejected token from any request, including the sprint field lookup', async () => {
    const jira = new FakeJira([], { failures: [{ status: 401 }] });
    const client = new JiraClient(jira.transport);
    const listener = vi.fn();
    client.onAuthFailure(listener);
    await expect(client.fetchByIds(['1'])).rejects.toMatchObject({ kind: 'auth' });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('Move to… with issues from different lists (R10)', () => {
  it('moves each issue from its own list', async () => {
    const jira = new FakeJira([]);
    const auth = {
      restore: async () => ({
        connection: {
          siteUrl: 'https://example.atlassian.net',
          email: 'me@example.com',
          accountId: 'acc-me',
          displayName: 'Me',
        },
        client: new JiraClient(jira.transport),
      }),
    };
    const app = new JiraPersonal(
      auth as never,
      mkdtempSync(path.join(tmpdir(), 'jira-personal-move-')),
      () => ({ maxIssues: 10 })
    );
    await app.start();
    const a = (await app.mutate(undefined, (doc) =>
      createContainer(doc, { kind: 'list', name: 'A', parentId: null })
    ))!;
    const b = (await app.mutate(undefined, (doc) =>
      createContainer(doc, { kind: 'list', name: 'B', parentId: null })
    ))!;
    const target = (await app.mutate(undefined, (doc) =>
      createContainer(doc, { kind: 'list', name: 'T', parentId: null })
    ))!;
    await app.mutate(undefined, (doc) => {
      addIssues(doc, a, ['1'], null);
      addIssues(doc, b, ['2'], null);
    });
    vi.mocked(vscode.window.showQuickPick).mockResolvedValueOnce({
      id: target,
      label: 'T',
    } as never);

    await pickPlacementTarget(app, 'move', ['1', '2']);

    const doc = app.store!.personal.current;
    expect(membershipsOf(doc, target).map((item) => item.issueId)).toEqual(['1', '2']);
    expect(membershipsOf(doc, a)).toEqual([]);
    expect(membershipsOf(doc, b)).toEqual([]);
    app.store!.dispose();
  });
});

describe('Sign-in after rejected credentials (R2)', () => {
  it('refreshes at once even though a failed attempt was recent', async () => {
    const jira = new FakeJira([{ id: '1', key: 'A-1', summary: 's', assignee: 'acc-me' }]);
    const session = () => ({
      connection: {
        siteUrl: 'https://example.atlassian.net',
        email: 'me@example.com',
        accountId: 'acc-me',
        displayName: 'Me',
      },
      client: new JiraClient(jira.transport),
    });
    const auth = { restore: async () => session(), signIn: async () => session() };
    (vscode.window as unknown as { showInformationMessage: unknown }).showInformationMessage =
      vi.fn();
    const app = new JiraPersonal(
      auth as never,
      mkdtempSync(path.join(tmpdir(), 'jira-personal-r2-')),
      () => ({ maxIssues: 10, refreshMinutes: 0 })
    );
    jira.failures.push({ status: 401 });
    await app.start();
    await app.refreshIfDue();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.sync!.info.error).toMatch(/rejected/);

    await app.signIn();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(app.sync!.info.error).toBeUndefined();
    expect(app.builder()!.inboxIds()).toEqual(['1']);
    app.store!.dispose();
  });
});
