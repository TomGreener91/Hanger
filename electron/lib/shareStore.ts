// The only reader and writer of secrets on the share. Callers always see plain text; the share's key
// file decides which folder is used, and is read again before every write.
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import type { BlockReason } from '../../src/types';
import { LOCK_MESSAGES } from '../../src/utils/shareLock';
import {
  errorMessage,
  isMissing,
  isRefused,
  readJson,
  readOptional,
  renameWithRetry,
  resolveInside,
  writeFileAtomic,
} from './files';
import { type KeyFile, readKeyFile } from './keyFile';
import { loadStored, saveLastState, type StoredShare } from './keyStore';
import { decryptBytes, encryptBytes, isEncrypted } from './vaultCrypto';

export type { BlockReason };

export const PLAIN_FOLDER = 'secrets';
export const VAULT_FOLDER = 'vault';
export const PLACEHOLDER =
  'Encrypted by Hangar. Update Hangar to the latest version to read these secrets.';

/** Secrets on the share can't be used until someone acts; `reason` says what is needed. */
export class ShareLockedError extends Error {
  reason: BlockReason;

  /** Uses the standard message for the reason. */
  constructor(reason: BlockReason) {
    super(LOCK_MESSAGES[reason]);
    this.name = 'ShareLockedError';
    this.reason = reason;
  }
}

export interface ShareStore {
  /** `<project>\secrets`, or `<project>\vault` when encrypted. */
  root: string;
  /** Where a file lives on the share; its contents may be encrypted. */
  path(rel: string): string;
  /** A file as plain text, or null when the share doesn't have it. */
  read(rel: string): Promise<{ data: Buffer; mtimeMs: number } | null>;
  /** Replace a file, encrypting it if the share requires that right now. */
  write(rel: string, data: Buffer): Promise<void>;
  /** Keep a version about to be overwritten in `.history`, protected like any other write. */
  backup(rel: string, data: Buffer): Promise<void>;
  /** An encrypted share that also has a `secrets` folder, left by an older version. */
  hasPlainFolder: boolean;
}

/** What the share's state and this PC's keys allow at one moment. */
interface ShareAccess {
  folder: typeof PLAIN_FOLDER | typeof VAULT_FOLDER;
  /** No key file, and neither this PC nor this project suggests there should be one. */
  keyFileAbsent: boolean;
  /** Share bytes to plain text. */
  unseal(data: Buffer): Buffer;
  /** Plain text to share bytes; throws when writing isn't allowed. */
  seal(data: Buffer): Buffer;
}

/** Stat that tells "not there" apart from "could not look". */
export const statOptional = (file: string): Promise<fs.Stats | null> =>
  fs.promises.stat(file).catch((err: unknown) => {
    if (isMissing(err)) return null;
    throw err;
  });

/**
 * Whether a `project.json` is Hangar's, as other tools use that name too. Every version has written
 * `trackedProjectSecrets`; the other two fields cover a file someone edited. Throws when it can't tell.
 */
export async function isHangarProjectFile(file: string): Promise<boolean> {
  let parsed: unknown;
  try {
    parsed = await readJson<unknown>(file);
  } catch (cause) {
    throw new Error(
      `Hangar cannot tell whether this folder is one of its projects, as project.json could not be read: ${errorMessage(cause)}. Repair or restore that file, then try again`,
      { cause },
    );
  }
  const { id, remoteFolder, trackedProjectSecrets } = (parsed ?? {}) as Record<string, unknown>;
  return (
    Array.isArray(trackedProjectSecrets) ||
    (typeof id === 'string' && typeof remoteFolder === 'string')
  );
}

/** Ciphertext in a plain folder must never reach a developer's local file. */
export function requirePlain(data: Buffer): Buffer {
  if (isEncrypted(data)) throw new Error('it is encrypted but the share is not');
  return data;
}

/** Any state but `off` counts as encrypted, since a change in progress leaves encrypted files too. */
export const lastSawEncrypted = (stored: StoredShare | null): boolean =>
  stored !== null && stored.lastState !== 'off';

/** The key file, unless it is missing from a share that shows signs of having been encrypted. */
async function readShareState(shareRoot: string, projectRoot: string) {
  // Checked first: a change writes the key file before any vault, so this order can't miss both
  const hasVault = (await statOptional(path.join(projectRoot, VAULT_FOLDER))) !== null;
  const file = await readKeyFile(shareRoot);
  const stored = await loadStored(shareRoot);
  return { file, stored, keyFileMissing: !file && (hasVault || lastSawEncrypted(stored)) };
}

/**
 * Whether a folder on the share is a Hangar project with a vault. The folder name alone isn't enough:
 * the drive holds other teams' files, and an unrelated `vault` must not lock an unencrypted share.
 */
async function isEncryptedProject(folder: string): Promise<boolean> {
  // Shares hold unrelated folders this user may not be allowed to open. Any other error could hide a
  // vault, and taking that for "never encrypted" would let plain text be written.
  const stat = (name: string) =>
    statOptional(path.join(folder, name)).catch((err: unknown) => {
      if (isRefused(err)) return null;
      throw err;
    });
  if (!(await stat(VAULT_FOLDER))?.isDirectory()) return false;
  if ((await stat(PLAIN_FOLDER))?.isFile()) return true;
  if (!(await stat('project.json'))) return false;
  return isHangarProjectFile(path.join(folder, 'project.json')).catch((err: unknown) => {
    if (isRefused((err as Error).cause)) return false;
    throw err;
  });
}

/**
 * Whether any project on the share has a vault, which means a missing key file was lost rather than
 * never made. Looks across the whole share, so it runs once per operation and not per write.
 */
export async function hasVaultAnywhere(shareRoot: string): Promise<boolean> {
  const entries = await fs.promises.readdir(shareRoot, { withFileTypes: true });
  const found = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => isEncryptedProject(path.join(shareRoot, entry.name))),
  );
  return found.includes(true);
}

/** Whether `secrets` is a file, as an encrypted share leaves it, instead of a folder. */
const hasPlaceholder = async (projectRoot: string): Promise<boolean> =>
  (await statOptional(path.join(projectRoot, PLAIN_FOLDER)))?.isFile() ?? false;

/** The active key, if this PC has it and has been given the current passphrase. */
export function activeKey(file: KeyFile, stored: StoredShare | null): Buffer {
  const key = stored?.keys.get(file.activeKeyId);
  if (!stored || !key || stored.passphraseVersion < file.passphraseVersion) {
    throw new ShareLockedError('needs-passphrase');
  }
  return key;
}

/** Work out where secrets live and how to read and write them, throwing when they are off limits. */
async function resolveAccess(shareRoot: string, projectRoot: string): Promise<ShareAccess> {
  const { file, stored, keyFileMissing } = await readShareState(shareRoot, projectRoot);
  const unseal = (data: Buffer): Buffer => decryptBytes(data, (keyId) => stored?.keys.get(keyId));
  /** Stands in for `seal` when the share can be read but not written. */
  const refuse = (reason: BlockReason) => (): never => {
    throw new ShareLockedError(reason);
  };

  if (keyFileMissing) {
    if (!stored?.keys.size) throw new ShareLockedError('key-file-missing');
    return {
      folder: VAULT_FOLDER,
      keyFileAbsent: false,
      unseal,
      seal: refuse('key-file-missing'),
    };
  }
  if (!file || file.state === 'off') {
    const seal = lastSawEncrypted(stored) ? refuse('confirm-plain') : (data: Buffer) => data;
    return { folder: PLAIN_FOLDER, keyFileAbsent: !file, unseal: requirePlain, seal };
  }

  // Remembered even without the key, so a later missing key file or `off` is noticed on this PC
  if (stored?.lastState !== file.state) await saveLastState(shareRoot, file.state);
  if (file.state !== 'on') throw new ShareLockedError('change-in-progress');
  const key = activeKey(file, stored);
  return {
    folder: VAULT_FOLDER,
    keyFileAbsent: false,
    unseal,
    seal: (data) => encryptBytes(data, key, file.activeKeyId),
  };
}

/** Name a version in `.history` by when it was replaced and by whom. */
function historyName(rel: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `${rel}_${stamp}_${process.env.USERNAME || process.env.USER || 'developer'}`;
}

/** Open a project's secrets on the share, or throw `ShareLockedError` when they can't be read. */
export async function openShareStore(shareRoot: string, projectRoot: string): Promise<ShareStore> {
  const access = await resolveAccess(shareRoot, projectRoot);
  if (access.keyFileAbsent && (await hasVaultAnywhere(shareRoot))) {
    throw new ShareLockedError('key-file-missing');
  }
  // Nothing can be read through a placeholder, so opening is harmless; only writes are refused
  const refusesWrites = access.keyFileAbsent && (await hasPlaceholder(projectRoot));
  const root = path.join(projectRoot, access.folder);

  /** Protect bytes the way the share requires now, which may differ from when it was opened. */
  async function sealForNow(data: Buffer): Promise<Buffer> {
    if (refusesWrites) throw new ShareLockedError('key-file-missing');
    // ponytail: a change starting between this check and the write is not seen; the share has no lock
    const current = await resolveAccess(shareRoot, projectRoot);
    if (current.folder !== access.folder) {
      throw new Error('Encryption was turned on or off on the share; refresh and try again');
    }
    return current.seal(data);
  }

  /** Write a file, first making sure older versions can't create a plain folder beside the vault. */
  async function save(target: string, data: Buffer): Promise<void> {
    const sealed = await sealForNow(data);
    if (access.folder === VAULT_FOLDER) {
      // Missing for a project registered while encryption was being changed
      await fs.promises.mkdir(projectRoot, { recursive: true });
      await writePlaceholder(projectRoot);
    }
    await writeFileAtomic(target, sealed);
  }

  return {
    root,
    path: (rel) => resolveInside(root, rel),
    async read(rel) {
      const found = await readOptional(resolveInside(root, rel));
      if (!found) return null;
      try {
        return { data: access.unseal(found.data), mtimeMs: found.mtimeMs };
      } catch (cause) {
        throw new Error(
          `Could not read ${rel} on the share: ${errorMessage(cause)}. If it is damaged or was not saved by Hangar, move it off the share, then push your copy again.`,
          { cause },
        );
      }
    },
    async write(rel, data) {
      await save(resolveInside(root, rel), data);
    },
    async backup(rel, data) {
      await save(resolveInside(path.join(root, '.history'), historyName(rel)), data);
    },
    hasPlainFolder:
      access.folder === VAULT_FOLDER &&
      ((await statOptional(path.join(projectRoot, PLAIN_FOLDER)))?.isDirectory() ?? false),
  };
}

/**
 * Put a file where the plain folder would be, which stops older versions from creating that folder
 * and writing plain text. Anything already there is kept. Renamed into place, so it is never cut off.
 */
export async function writePlaceholder(projectRoot: string): Promise<void> {
  const target = path.join(projectRoot, PLAIN_FOLDER);
  // Already the placeholder, or a plain folder that must be kept for someone to encrypt
  if (await statOptional(target)) return;
  const temp = path.join(projectRoot, `.~${PLAIN_FOLDER}.${randomUUID()}.tmp`);
  try {
    await fs.promises.writeFile(temp, PLACEHOLDER);
    await renameWithRetry(temp, target);
  } catch (err) {
    if (!(await statOptional(target))) throw err;
  } finally {
    await fs.promises.rm(temp, { force: true }).catch(() => undefined);
  }
}

/**
 * Create the folder a project's secrets go in. An encrypted share also gets the placeholder.
 * Needs no key.
 */
export async function ensureSecretsFolder(shareRoot: string, projectRoot: string): Promise<void> {
  const { file, keyFileMissing } = await readShareState(shareRoot, projectRoot);
  const looksEncrypted =
    keyFileMissing ||
    (!file && ((await hasPlaceholder(projectRoot)) || (await hasVaultAnywhere(shareRoot))));
  if (looksEncrypted) throw new ShareLockedError('key-file-missing');
  const plainFolder = path.join(projectRoot, PLAIN_FOLDER);
  if (!file || file.state === 'off') {
    await fs.promises.mkdir(plainFolder, { recursive: true });
    return;
  }
  if (file.state !== 'on') throw new ShareLockedError('change-in-progress');
  await fs.promises.mkdir(path.join(projectRoot, VAULT_FOLDER), { recursive: true });
  await writePlaceholder(projectRoot);
}
