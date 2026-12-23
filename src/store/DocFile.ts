/**
 * One JSON document on disk, shared by all VS Code windows of a host.
 *
 * Every change takes an inter-process lock, reads the latest version, applies
 * the operation and writes the result atomically (temporary file + rename).
 * Because operations run on the latest version, two windows that change
 * different issues do not overwrite each other.
 */
import { promises as fs, watchFile, unwatchFile, type Stats } from 'node:fs';
import * as path from 'node:path';
import lockfile from 'proper-lockfile';

/** A document with a revision counter. */
export interface Revisioned {
  revision: number;
}

/** Listener for document changes. */
export type DocListener<T> = (doc: T) => void;

/** Lock settings: wait up to ~5 s, treat a lock older than 10 s as stale. */
const LOCK_OPTIONS = {
  stale: 10_000,
  retries: { retries: 50, factor: 1.2, minTimeout: 20, maxTimeout: 200 },
  realpath: false,
};

/** Error for a write that lost its lock to another window. */
export class LockLostError extends Error {
  constructor() {
    super('Saving took too long and another window took over. Try again.');
    this.name = 'LockLostError';
  }
}

/** Shared JSON document with locking, atomic writes and change events. */
export class DocFile<T extends Revisioned> {
  private doc: T | undefined;
  private readonly listeners = new Set<DocListener<T>>();
  private watching = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly filePath: string,
    private readonly migrate: (raw: unknown) => T
  ) {}

  /** Latest document known to this window. */
  get current(): T {
    if (!this.doc) {
      throw new Error('Document is not loaded');
    }
    return this.doc;
  }

  /** Registers a change listener. Returns a function that removes it. */
  onDidChange(listener: DocListener<T>): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(doc: T): void {
    for (const listener of this.listeners) {
      listener(doc);
    }
  }

  /** Reads the file. A missing file gives an empty document. */
  private async readDisk(): Promise<T> {
    let text: string;
    try {
      text = await fs.readFile(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return this.migrate(undefined);
      }
      throw error;
    }
    if (!text.trim()) {
      return this.migrate(undefined);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      await this.keepCorruptCopy(text);
      raw = undefined;
    }
    return this.migrate(raw);
  }

  /** Keeps an unreadable file next to the document for manual recovery. */
  private async keepCorruptCopy(text: string): Promise<void> {
    const copy = `${this.filePath}.corrupt-${Date.now()}`;
    await fs.writeFile(copy, text, 'utf8').catch(() => undefined);
  }

  /** Loads the document and starts change detection. */
  load(): Promise<T> {
    return this.enqueue(async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      this.doc = await this.readDisk();
      return this.doc;
    });
  }

  /** Runs reads and writes of this window one after another. */
  private enqueue<R>(run: () => Promise<R>): Promise<R> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Reloads the document and emits a change when the revision differs. */
  reload(): Promise<void> {
    return this.enqueue(async () => {
      const next = await this.readDisk();
      if (!this.doc || next.revision !== this.doc.revision) {
        this.doc = next;
        this.emit(next);
      }
    });
  }

  /**
   * Applies a change to the latest version on disk.
   * Changes from this window run one after another.
   *
   * @returns The new document and the operation result.
   */
  update<R>(
    operation: (doc: T) => R,
    options: {
      /** Return false to skip the write when the operation changed nothing. */
      write?: (result: R) => boolean;
    } = {}
  ): Promise<{ doc: T; result: R }> {
    return this.enqueue(async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      let lost = false;
      const release = await lockfile.lock(this.filePath, {
        ...LOCK_OPTIONS,
        // The default handler throws from a timer. Instead, refuse to publish this write.
        onCompromised: () => {
          lost = true;
        },
      });
      try {
        const doc = await this.readDisk();
        const result = operation(doc);
        if (options.write && !options.write(result)) {
          return { doc, result };
        }
        doc.revision += 1;
        const temporary = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(temporary, JSON.stringify(doc), 'utf8');
        if (lost) {
          await fs.rm(temporary, { force: true });
          throw new LockLostError();
        }
        await fs.rename(temporary, this.filePath);
        this.doc = doc;
        this.emit(doc);
        return { doc, result };
      } finally {
        await release().catch(() => undefined);
      }
    });
  }

  /**
   * Watches the file for changes from other windows.
   * Polling works the same way for local and remote extension hosts.
   */
  watch(intervalMs = 1000): () => void {
    if (this.watching) {
      return () => undefined;
    }
    this.watching = true;
    const listener = (current: Stats, previous: Stats) => {
      if (current.mtimeMs !== previous.mtimeMs) {
        void this.reload().catch(() => undefined);
      }
    };
    watchFile(this.filePath, { interval: intervalMs }, listener);
    return () => {
      unwatchFile(this.filePath, listener);
      this.watching = false;
    };
  }
}
