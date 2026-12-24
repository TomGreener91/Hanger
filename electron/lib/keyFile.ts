// The share's key file. Anyone with share access can edit it, so nothing in it is trusted, and a
// damaged file always throws: reading it as absent would let a PC write plain text.
import fs from 'fs';
import path from 'path';
import type { ShareSecret, ShareState } from '../../src/types';
import { parseJsonText, readOptional, requireDirectory, writeFileAtomic } from './files';
import {
  openWithMaster,
  type PassphraseWrap,
  type Sealed,
  unwrapWithKey,
  unwrapWithPassphrase,
} from './vaultCrypto';

export type { ShareSecret, ShareState };

export interface WrappedKey {
  passphrase: PassphraseWrap;
  master: string; // sealed to the master key's public half
}

export interface KeyFile {
  version: 1;
  state: ShareState;
  passphraseVersion: number;
  activeKeyId: string; // '' when off
  keys: Record<string, WrappedKey>; // the active key and every earlier one, each under its own passphrase
  master: { publicKey: string }; // the private half is never on the share
  previous?: Sealed & { keyId: string }; // old key sealed by the new one, while rotating
  change?: { by: string; startedAt: string };
}

/** Another PC's change to the key file was kept instead of this one's. */
export class SupersededError extends Error {
  /** Says that nothing was lost and what to do next. */
  constructor() {
    super(
      'Encryption was changed from another PC, so this stopped. No files were lost; check the current state and try again',
    );
  }
}

/** The key file changed after it was read, so this PC's version was never put in its place. */
export class StaleKeyFileError extends SupersededError {}

export const KEY_FILE = '.hangar-key.json';

const STATES: readonly string[] = ['off', 'enabling', 'on', 'rotating', 'disabling'];
const KEY_ID_PATTERN = /^[0-9a-f]{8}$/;

/** Narrow parsed JSON to an object with named fields. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A key ID as `newKeyId` makes them. */
const isKeyId = (value: unknown): value is string =>
  typeof value === 'string' && KEY_ID_PATTERN.test(value);

/** True when every named field is a string; lengths and encoding are checked on unwrap. */
const hasStrings = (value: unknown, ...fields: string[]): boolean =>
  isRecord(value) && fields.every((field) => typeof value[field] === 'string');

/** The fields every wrapped key has. */
const isSealed = (value: unknown): boolean => hasStrings(value, 'iv', 'tag', 'data');

/** A data key locked by the passphrase, and separately by the master key. */
function isWrappedKey(value: unknown): boolean {
  if (!isRecord(value) || typeof value.master !== 'string') return false;
  const wrap = value.passphrase;
  return (
    isRecord(wrap) &&
    isSealed(wrap) &&
    hasStrings(wrap, 'salt') &&
    [wrap.N, wrap.r, wrap.p].every((cost) => typeof cost === 'number')
  );
}

/** Whole-file shape check, including which parts each state requires. */
function isKeyFile(value: Record<string, unknown>): boolean {
  const { version, state, passphraseVersion, activeKeyId, keys, previous, change } = value;
  if (version !== 1 || typeof state !== 'string' || !STATES.includes(state)) return false;
  if (!Number.isInteger(passphraseVersion) || (passphraseVersion as number) < 0) return false;
  if (!isRecord(keys)) return false;
  if (!Object.entries(keys).every(([id, key]) => isKeyId(id) && isWrappedKey(key))) return false;
  if (state === 'off') {
    if (activeKeyId !== '') return false;
  } else if (!isKeyId(activeKeyId) || !Object.hasOwn(keys, activeKeyId)) {
    return false;
  }
  // Without the old key a rotation could never be finished
  if (state === 'rotating' && previous === undefined) return false;
  if (previous !== undefined) {
    if (!isRecord(previous) || !isSealed(previous) || !isKeyId(previous.keyId)) return false;
  }
  if (!hasStrings(value.master, 'publicKey')) return false;
  return change === undefined || hasStrings(change, 'by', 'startedAt');
}

/** The key file's contents, or null when damaged; a newer format throws so it is never replaced. */
function parseKeyFile(data: Buffer, file: string): KeyFile | null {
  let parsed: unknown;
  try {
    parsed = parseJsonText<unknown>(data.toString('utf-8'), file);
  } catch {
    return null;
  }
  if (isRecord(parsed) && typeof parsed.version === 'number' && parsed.version > 1) {
    throw new Error(`${file} needs a newer version of Hangar`);
  }
  return isRecord(parsed) && isKeyFile(parsed) ? (parsed as unknown as KeyFile) : null;
}

/**
 * The share's key file, or null only when the share is reachable and has none. A leftover backup
 * means a write failed, so it is named for someone to restore rather than used automatically.
 */
export async function readKeyFile(root: string): Promise<KeyFile | null> {
  const file = path.join(root, KEY_FILE);
  const found = await readOptional(file);
  const parsed = found && parseKeyFile(found.data, file);
  if (parsed) return parsed;
  // A disconnected drive also reports the file as missing
  if (!found) await requireDirectory(root);
  const backup = `${file}.bak`;
  if (await readOptional(backup)) {
    const problem = found ? 'damaged or unsupported' : 'missing';
    throw new Error(`${file} is ${problem}. An earlier copy was kept at ${backup}`);
  }
  if (found) throw new Error(`${file} is damaged or unsupported`);
  return null;
}

/** Whether every key wrapped in `other` can also be had from `file`. */
const holdsKeysOf = (file: KeyFile, other: KeyFile): boolean =>
  Object.keys(other.keys).every(
    (keyId) => Object.hasOwn(file.keys, keyId) || file.previous?.keyId === keyId,
  );

/** Create the first key file, failing if another PC got there first. */
async function createKeyFile(target: string, content: Buffer): Promise<void> {
  try {
    await fs.promises.writeFile(target, content, { flag: 'wx', flush: true });
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`${target} was just created by another PC. Refresh and try again`, { cause });
    }
    // A cut-off file would block the whole share, so clear it away if it is ours
    const partial = await readOptional(target).catch(() => null);
    if (partial && content.subarray(0, partial.data.length).equals(partial.data)) {
      await fs.promises.rm(target, { force: true }).catch(() => undefined);
    }
    throw cause;
  }
}

/** Whether bytes from the share are still the key file that was read earlier; null when there was none. */
const isStill = (expected: KeyFile | null, data: Buffer | undefined, file: string): boolean =>
  JSON.stringify(data ? parseKeyFile(data, file) : null) === JSON.stringify(expected) &&
  (data !== undefined || expected === null);

/** Fail if a backup holds a key that neither the share's key file nor, without one, `file` holds. */
export async function requireBackupCovered(root: string, file: KeyFile): Promise<void> {
  const target = path.join(root, KEY_FILE);
  const backup = `${target}.bak`;
  const current = await readOptional(target);
  const parsed = current && parseKeyFile(current.data, target);
  const earlier = await readOptional(backup);
  const earlierFile = earlier && parseKeyFile(earlier.data, backup);
  if (earlierFile && !holdsKeysOf(parsed ?? file, earlierFile)) {
    const keyIds = Object.keys(earlierFile.keys).join(', ');
    throw new Error(
      `${backup} holds a key that the key file does not (${keyIds}). Move it somewhere safe off the share, then try again`,
    );
  }
}

/**
 * Replace the share's key file, which holds the only copy of the wrapped data key. The atomic
 * write can fall back to writing in place on SMB, so the old file is kept until the new one reads
 * back intact. A backup that holds a key found nowhere else is never overwritten or removed.
 *
 * `expected` is the key file that `file` was made from, or null for none: if another PC has changed it
 * since, theirs is kept. Leaving it out replaces whatever is there.
 */
export async function writeKeyFile(
  root: string,
  file: KeyFile,
  expected?: KeyFile | null,
): Promise<void> {
  const target = path.join(root, KEY_FILE);
  const backup = `${target}.bak`;
  const current = await readOptional(target);
  const parsed = current && parseKeyFile(current.data, target);
  /** Stop if the key file is no longer the one this change was made from. */
  const requireExpected = async (): Promise<void> => {
    if (expected === undefined) return;
    const now = await readOptional(target);
    if (!isStill(expected, now?.data, target)) throw new StaleKeyFileError();
  };
  await requireExpected();
  await requireBackupCovered(root, file);
  // A damaged file must not replace a backup that may be the last good copy
  const backedUp = current !== null && parsed !== null;
  if (backedUp) await writeFileAtomic(backup, current.data);

  const content = Buffer.from(JSON.stringify(file, null, 2) + '\n');
  // ponytail: a write landing between the last check and the rename is not seen; the share has no lock
  if (current) await writeFileAtomic(target, content, requireExpected);
  else await createKeyFile(target, content);
  const written = await readOptional(target);
  if (!written?.data.equals(content)) {
    const isEarlier = current && written?.data.equals(current.data);
    if (written && !isEarlier && parseKeyFile(written.data, target)) throw new SupersededError();
    const kept = backedUp ? `. The previous one is at ${backup}` : '';
    throw new Error(`${target} did not save correctly${kept}`);
  }
  // An old passphrase wrap should not linger; failing to remove it doesn't undo the save
  if (parsed && holdsKeysOf(file, parsed)) {
    await fs.promises.rm(backup, { force: true }).catch(() => undefined);
  }
}

/** Open the active data key with whichever secret the user has. */
async function unlockActiveKey(wrapped: WrappedKey, secret: ShareSecret): Promise<Buffer> {
  return 'passphrase' in secret
    ? unwrapWithPassphrase(wrapped.passphrase, secret.passphrase)
    : openWithMaster(wrapped.master, secret.masterKey);
}

/** Every data key this secret gives access to, by key ID: the active one, plus the old one mid-rotation. */
export async function unlockKeys(file: KeyFile, secret: ShareSecret): Promise<Map<string, Buffer>> {
  if (file.state === 'off') throw new Error('Encryption is off for this share');
  const key = await unlockActiveKey(file.keys[file.activeKeyId], secret);
  const keys = new Map([[file.activeKeyId, key]]);
  if (file.previous) keys.set(file.previous.keyId, unwrapWithKey(file.previous, key));
  return keys;
}
