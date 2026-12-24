/**
 * Sign-in to Jira Cloud with an email and an API token.
 *
 * The token is stored only in VS Code SecretStorage. The site URL, email and
 * account ID are stored in the extension's global storage, not in settings,
 * so Settings Sync does not copy them.
 */
import { createHash } from 'node:crypto';
import { promises as fs, unwatchFile, watchFile } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { JiraClient } from './JiraClient';
import { createFetchTransport, normalizeSiteUrl, type JiraTransport } from './transport';

/** Saved connection without the token. */
export interface Connection {
  /** Normalized site origin. */
  siteUrl: string;
  /** Account email. */
  email: string;
  /** Atlassian account ID. */
  accountId: string;
  /** Account display name. */
  displayName: string;
}

/** A connection with a ready client. */
export interface Session {
  /** Saved connection. */
  connection: Connection;
  /** Read-only client. */
  client: JiraClient;
  /** Hash of the token, to notice a new token. The token itself is not kept here. */
  fingerprint?: string;
}

/** True when two sessions use the same site, account, email and token. */
export function sameSession(a: Session, b: Session): boolean {
  return (
    a.connection.siteUrl === b.connection.siteUrl &&
    a.connection.accountId === b.connection.accountId &&
    a.connection.email.toLowerCase() === b.connection.email.toLowerCase() &&
    a.fingerprint === b.fingerprint
  );
}

/** Creates a transport for credentials. Tests replace it. */
export type TransportFactory = (credentials: {
  siteUrl: string;
  email: string;
  token: string;
}) => JiraTransport;

function fingerprint(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Manages the Jira connection of this host. */
export class AuthService {
  private readonly connectionFile: string;

  constructor(
    private readonly secrets: vscode.SecretStorage,
    storageRoot: string,
    private readonly transportFactory: TransportFactory = createFetchTransport
  ) {
    this.connectionFile = path.join(storageRoot, 'connection.json');
  }

  private secretKey(connection: Pick<Connection, 'siteUrl' | 'email'>): string {
    return `jiraPersonal.token:${connection.siteUrl}|${connection.email.toLowerCase()}`;
  }

  /**
   * Calls the listener when another window changes the saved connection or
   * the token. Returns a function that stops listening.
   */
  onDidChange(listener: () => void): () => void {
    const secretWatch = this.secrets.onDidChange?.((event) => {
      if (event.key.startsWith('jiraPersonal.token:')) {
        listener();
      }
    });
    const fileListener = () => listener();
    watchFile(this.connectionFile, { interval: 2000 }, fileListener);
    return () => {
      secretWatch?.dispose();
      unwatchFile(this.connectionFile, fileListener);
    };
  }

  /** Reads the saved connection. */
  async connection(): Promise<Connection | undefined> {
    try {
      const value = JSON.parse(
        await fs.readFile(this.connectionFile, 'utf8')
      ) as Partial<Connection>;
      if (value.siteUrl && value.email && value.accountId) {
        return {
          siteUrl: value.siteUrl,
          email: value.email,
          accountId: value.accountId,
          displayName: value.displayName ?? value.email,
        };
      }
    } catch {
      // No saved connection.
    }
    return undefined;
  }

  /** Restores the saved session, if the token is still stored. */
  async restore(): Promise<Session | undefined> {
    const connection = await this.connection();
    if (!connection) {
      return undefined;
    }
    const token = await this.secrets.get(this.secretKey(connection));
    if (!token) {
      return undefined;
    }
    return {
      connection,
      client: new JiraClient(this.transportFactory({ ...connection, token })),
      fingerprint: fingerprint(token),
    };
  }

  /**
   * Asks for the site, email and token, checks them with Jira and saves them.
   * Returns undefined when the user cancels.
   */
  async signIn(): Promise<Session | undefined> {
    const previous = await this.connection();
    const siteInput = await vscode.window.showInputBox({
      title: 'Personal Jira: Sign in (1/3)',
      prompt: 'Jira Cloud site URL',
      placeHolder: 'https://your-company.atlassian.net',
      value: previous?.siteUrl,
      ignoreFocusOut: true,
      validateInput: (value) =>
        normalizeSiteUrl(value)
          ? undefined
          : 'Enter an HTTPS site address, for example your-company.atlassian.net',
    });
    const siteUrl = siteInput === undefined ? undefined : normalizeSiteUrl(siteInput);
    if (!siteUrl) {
      return undefined;
    }
    const email = await vscode.window.showInputBox({
      title: 'Personal Jira: Sign in (2/3)',
      prompt: 'Atlassian account email',
      value: previous?.siteUrl === siteUrl ? previous.email : undefined,
      ignoreFocusOut: true,
      validateInput: (value) =>
        /^\S+@\S+$/.test(value.trim()) ? undefined : 'Enter an email address',
    });
    if (!email) {
      return undefined;
    }
    const token = await vscode.window.showInputBox({
      title: 'Personal Jira: Sign in (3/3)',
      prompt:
        'Atlassian API token (id.atlassian.com → Security → API tokens). It is stored in the system keychain.',
      password: true,
      ignoreFocusOut: true,
      validateInput: (value) => (value.trim() ? undefined : 'Enter the API token'),
    });
    if (!token) {
      return undefined;
    }

    const credentials = { siteUrl, email: email.trim(), token: token.trim() };
    const client = new JiraClient(this.transportFactory(credentials));
    const user = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Personal Jira: Checking the sign-in',
      },
      () => client.myself()
    );

    if (previous) {
      await this.secrets.delete(this.secretKey(previous));
    }
    const connection: Connection = {
      siteUrl,
      email: credentials.email,
      accountId: user.accountId,
      displayName: user.displayName,
    };
    await this.secrets.store(this.secretKey(connection), credentials.token);
    await this.writeConnection(connection);
    return { connection, client, fingerprint: fingerprint(credentials.token) };
  }

  /** Writes the connection file atomically. */
  private async writeConnection(connection: Connection): Promise<void> {
    await fs.mkdir(path.dirname(this.connectionFile), { recursive: true });
    const temporary = `${this.connectionFile}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(connection, null, 2), 'utf8');
    await fs.rename(temporary, this.connectionFile);
  }

  /**
   * Removes the token of this connection. The saved connection is removed only
   * when it still belongs to the same account, so a sign-out in an old window
   * does not sign out an account that another window signed in later.
   * Personal data stays on disk.
   */
  async signOut(connection: Connection): Promise<void> {
    const saved = await this.connection();
    const same =
      saved &&
      saved.siteUrl === connection.siteUrl &&
      saved.accountId === connection.accountId &&
      saved.email.toLowerCase() === connection.email.toLowerCase();
    if (!saved || same) {
      await this.secrets.delete(this.secretKey(connection));
      await fs.rm(this.connectionFile, { force: true });
    }
  }
}
