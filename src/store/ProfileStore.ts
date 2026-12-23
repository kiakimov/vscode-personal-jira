/**
 * Storage of one Jira site and account on this host.
 *
 * Each site and account pair has its own directory under the extension's
 * global storage. Data of another account is never loaded.
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { migrate, type PersonalDoc } from '../core/personal';
import { migrateCache, type CacheDoc } from './cache';
import { DocFile } from './DocFile';

/** Identity of a profile. */
export interface ProfileIdentity {
  /** Normalized site origin. */
  siteUrl: string;
  /** Atlassian account ID. */
  accountId: string;
}

/** Directory name of a profile. It does not reveal the account. */
export function profileDirName(identity: ProfileIdentity): string {
  return createHash('sha256')
    .update(`${identity.siteUrl}\n${identity.accountId}`)
    .digest('hex')
    .slice(0, 24);
}

/** Personal document and cache of one profile. */
export class ProfileStore {
  /** Personal organization data. */
  readonly personal: DocFile<PersonalDoc>;
  /** Jira snapshot cache. */
  readonly cache: DocFile<CacheDoc>;
  /** Profile directory. */
  readonly directory: string;
  private readonly stopWatching: Array<() => void> = [];

  constructor(
    storageRoot: string,
    readonly identity: ProfileIdentity
  ) {
    this.directory = path.join(storageRoot, 'profiles', profileDirName(identity));
    this.personal = new DocFile(path.join(this.directory, 'personal.json'), migrate);
    this.cache = new DocFile(path.join(this.directory, 'cache.json'), migrateCache);
  }

  /**
   * Starts watching both documents for other windows, then loads them.
   * Watching first means a change made during loading is not missed.
   *
   * @param watchIntervalMs Polling interval of the file watcher.
   */
  async open(watchIntervalMs = 1000): Promise<void> {
    await fs.mkdir(this.directory, { recursive: true });
    this.stopWatching.push(this.personal.watch(watchIntervalMs), this.cache.watch(watchIntervalMs));
    await this.personal.load();
    await this.cache.load();
  }

  /** Stops watching the files. */
  dispose(): void {
    this.stopWatching.splice(0).forEach((stop) => stop());
  }
}
