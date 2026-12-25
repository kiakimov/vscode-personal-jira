/**
 * Central state of the extension in one window.
 *
 * It owns the Jira session, the profile storage of the signed-in account,
 * synchronization and the undo history. Views read data from here and send
 * personal changes through `mutate`.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { CollectionBuilder } from '../core/collections';
import {
  diffStep,
  isEmptyStep,
  revertStep,
  type PersonalDoc,
  type UndoStep,
} from '../core/personal';
import { SyncService } from '../core/SyncService';
import { sameSession, type AuthService, type Session } from '../jira/AuthService';
import { JiraError } from '../jira/JiraClient';
import type { CacheDoc } from '../store/cache';
import { ProfileStore } from '../store/ProfileStore';

/** Maximum number of undo steps per window. */
const UNDO_LIMIT = 50;

/** Interval for the start-up refresh check when the refresh timer is off. */
const DEFAULT_REFRESH_MINUTES = 5;

/** Extension state shared by the sidebar, the editor tab and the commands. */
export class JiraPersonal implements vscode.Disposable {
  private sessionValue: Session | undefined;
  private storeValue: ProfileStore | undefined;
  private syncValue: SyncService | undefined;
  private undoStack: UndoStep[] = [];
  private generationValue = 0;
  private builderCache:
    | { personal: PersonalDoc; cache: CacheDoc; updates: boolean; builder: CollectionBuilder }
    | undefined;
  private signInPromptOpen = false;
  private sessionCheck: Promise<void> = Promise.resolve();
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  private readonly profileDisposers: Array<() => void> = [];
  private readonly authWatch: () => void;

  /** Fires when any data, the session or the sync status changes. */
  readonly onDidChange = this.changeEmitter.event;

  constructor(
    private readonly auth: AuthService,
    private readonly storageRoot: string,
    private readonly settings: () => {
      maxIssues: number;
      refreshMinutes?: number;
      updatesEnabled?: boolean;
      selectionToolbar?: boolean;
      listFontSize?: number;
    }
  ) {
    // Another window may sign in, switch the account or sign out.
    this.authWatch = auth.onDidChange?.(() => this.checkSavedSession()) ?? (() => undefined);
  }

  /** Current session. */
  get session(): Session | undefined {
    return this.sessionValue;
  }

  /** Storage of the signed-in profile. */
  get store(): ProfileStore | undefined {
    return this.storeValue;
  }

  /** Sync service of the signed-in profile. */
  get sync(): SyncService | undefined {
    return this.syncValue;
  }

  /**
   * Incremented whenever the profile opens or closes. Async work compares it
   * before it publishes a result, so results of a previous account are dropped.
   */
  get generation(): number {
    return this.generationValue;
  }

  /** Directory name of the open profile, or undefined when signed out. */
  get profileKey(): string | undefined {
    return this.storeValue ? path.basename(this.storeValue.directory) : undefined;
  }

  /** Whether Notifications are on (setting jiraPersonal.notifications.enabled). */
  get updatesEnabled(): boolean {
    return this.settings().updatesEnabled ?? true;
  }

  /** Whether the editor tab shows the selection bar (setting jiraPersonal.showSelectionToolbar). */
  get selectionToolbar(): boolean {
    return this.settings().selectionToolbar ?? false;
  }

  /**
   * Font size in pixels of the Table and Compact views (setting
   * jiraPersonal.listFontSize), or undefined for the VS Code UI font size.
   */
  get listFontSize(): number | undefined {
    return this.settings().listFontSize;
  }

  /** Tells the views that a setting changed. */
  settingsChanged(): void {
    this.fire();
  }

  /** True when an undo step is available. */
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** Builder over the latest local data, or undefined when signed out. */
  builder(): CollectionBuilder | undefined {
    const store = this.storeValue;
    if (!store) {
      return undefined;
    }
    const personal = store.personal.current;
    const cache = store.cache.current;
    const updates = this.updatesEnabled;
    if (
      this.builderCache?.personal !== personal ||
      this.builderCache.cache !== cache ||
      this.builderCache.updates !== updates
    ) {
      this.builderCache = {
        personal,
        cache,
        updates,
        builder: new CollectionBuilder(personal, cache, new Date(), updates),
      };
    }
    return this.builderCache.builder;
  }

  private fire(): void {
    this.changeEmitter.fire();
  }

  /** Restores the saved session at startup. */
  async start(): Promise<void> {
    const session = await this.auth.restore();
    if (session) {
      await this.openProfile(session);
    } else {
      await this.closeProfile();
    }
  }

  /** Follows sign-in, account switch and sign-out from other windows. */
  private checkSavedSession(): void {
    this.sessionCheck = this.sessionCheck.then(async () => {
      const saved = await this.auth.restore().catch(() => undefined);
      const current = this.sessionValue;
      if (!saved) {
        if (current) {
          await this.closeProfile();
        }
      } else if (!current || !sameSession(saved, current)) {
        await this.openProfile(saved);
      }
    });
  }

  /**
   * Opens the storage of a session's profile. Data of other profiles is not loaded.
   *
   * @param forceRefresh Refresh even if another window refreshed recently, for
   *                     example after a new sign-in that replaced rejected credentials.
   */
  private async openProfile(session: Session, forceRefresh = false): Promise<void> {
    await this.closeProfile();
    const store = new ProfileStore(this.storageRoot, {
      siteUrl: session.connection.siteUrl,
      accountId: session.connection.accountId,
    });
    await store.open();
    const sync = new SyncService(session.client, store, {
      maxIssues: () => this.settings().maxIssues,
      updatesEnabled: () => this.updatesEnabled,
    });
    this.generationValue++;
    this.sessionValue = session;
    this.storeValue = store;
    this.syncValue = sync;
    this.profileDisposers.push(
      store.personal.onDidChange(() => this.fire()),
      store.cache.onDidChange(() => this.fire()),
      sync.onDidChangeStatus(() => this.fire()),
      session.client.onAuthFailure(() => void this.promptSignIn())
    );
    await vscode.commands.executeCommand('setContext', 'jiraPersonal.signedIn', true);
    this.fire();
    void (forceRefresh ? this.refresh(false) : this.refreshIfDue());
  }

  private async closeProfile(): Promise<void> {
    this.profileDisposers.splice(0).forEach((dispose) => dispose());
    this.storeValue?.dispose();
    if (this.storeValue) {
      this.generationValue++;
    }
    this.sessionValue = undefined;
    this.storeValue = undefined;
    this.syncValue = undefined;
    this.builderCache = undefined;
    this.undoStack = [];
    await vscode.commands.executeCommand('setContext', 'jiraPersonal.signedIn', false);
    this.fire();
  }

  /** Runs the sign-in flow. */
  async signIn(): Promise<void> {
    try {
      const session = await this.auth.signIn();
      if (session) {
        await this.openProfile(session, true);
        void vscode.window.showInformationMessage(
          `Personal Jira: Signed in as ${session.connection.displayName}.`
        );
      }
    } catch (error) {
      void vscode.window.showErrorMessage(
        `Personal Jira: Sign-in failed. ${error instanceof Error ? error.message : ''}`
      );
    }
  }

  /** Signs out of the account of this window. Personal data stays on disk. */
  async signOut(): Promise<void> {
    const session = this.sessionValue;
    await this.closeProfile();
    if (session) {
      await this.auth.signOut(session.connection);
    }
  }

  /** Offers a new sign-in once, however many requests were rejected. */
  private async promptSignIn(): Promise<void> {
    if (this.signInPromptOpen) {
      return;
    }
    this.signInPromptOpen = true;
    try {
      const choice = await vscode.window.showWarningMessage(
        'Personal Jira: Jira rejected the saved credentials. Your lists are kept.',
        'Sign in again'
      );
      if (choice === 'Sign in again') {
        await this.signIn();
      }
    } finally {
      this.signInPromptOpen = false;
    }
  }

  /**
   * Refreshes Jira data unless another window refreshes now or did recently.
   * Errors stay in the cache and show in the views of all windows.
   */
  async refreshIfDue(): Promise<void> {
    const minutes = this.settings().refreshMinutes || DEFAULT_REFRESH_MINUTES;
    await this.syncValue?.refreshIfDue(minutes * 60_000).catch(() => undefined);
  }

  /**
   * Refreshes Jira data. Runs also while another window refreshes.
   *
   * @param notify Show errors as notifications.
   */
  async refresh(notify = true): Promise<void> {
    try {
      await this.syncValue?.refresh();
    } catch (error) {
      if (notify && !(error instanceof JiraError && error.kind === 'auth')) {
        void vscode.window.showWarningMessage(
          `Personal Jira: ${error instanceof Error ? error.message : 'Refresh failed.'}`
        );
      }
    }
  }

  /**
   * Applies a personal change to the latest data on disk.
   *
   * @param label  Undo label. Without a label the change cannot be undone.
   * @param change Operation on the document.
   */
  async mutate<R>(
    label: string | undefined,
    change: (doc: PersonalDoc) => R
  ): Promise<R | undefined> {
    const store = this.storeValue;
    if (!store) {
      void vscode.window.showWarningMessage('Personal Jira: Sign in first.');
      return undefined;
    }
    try {
      const { result } = await store.personal.update((doc) => {
        const before = label ? structuredClone(doc) : undefined;
        const value = change(doc);
        const step = label && before ? diffStep(label, before, doc) : undefined;
        return { value, step };
      });
      if (result.step && !isEmptyStep(result.step)) {
        this.undoStack.push(result.step);
        this.undoStack.splice(0, Math.max(0, this.undoStack.length - UNDO_LIMIT));
        this.fire();
      }
      return result.value;
    } catch (error) {
      void vscode.window.showWarningMessage(
        `Personal Jira: ${error instanceof Error ? error.message : 'The change failed.'}`
      );
      // The webview may show the change already. Send the stored state again.
      this.fire();
      return undefined;
    }
  }

  /**
   * Reverts the last undoable change of this window.
   * A step that conflicts with changes from another window is dropped.
   */
  async undo(): Promise<void> {
    const step = this.undoStack.at(-1);
    const store = this.storeValue;
    if (!step || !store) {
      return;
    }
    try {
      await store.personal.update((doc) => revertStep(doc, step));
      void vscode.window.setStatusBarMessage(`Personal Jira: Undid "${step.label}"`, 3000);
    } catch (error) {
      void vscode.window.showWarningMessage(
        `Personal Jira: ${error instanceof Error ? error.message : 'Undo failed.'}`
      );
    } finally {
      if (this.undoStack.at(-1) === step) {
        this.undoStack.pop();
      }
      this.fire();
    }
  }

  dispose(): void {
    this.authWatch();
    void this.closeProfile();
    this.changeEmitter.dispose();
  }
}
