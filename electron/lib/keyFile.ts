// The share's key file. Anyone with share access can edit it, so nothing in it is trusted, and a
// damaged file always throws: reading it as absent would let a PC write plain text.
import path from 'path';
import type { ShareState } from '../../src/types';
import { parseJsonText, readOptional, writeJson } from './files';
import {
  type PassphraseWrap,
  recoveryKeyBytes,
  type Sealed,
  unwrapWithKey,
  unwrapWithPassphrase,
} from './vaultCrypto';

export type { ShareState };

export type ShareSecret = { passphrase: string } | { recoveryKey: string };

export interface WrappedKey {
  passphrase: PassphraseWrap;
  recovery: Sealed;
}

export interface KeyFile {
  version: 1;
  state: ShareState;
  passphraseVersion: number;
  activeKeyId: string; // '' when off
  keys: Record<string, WrappedKey>; // only the active key
  previous?: Sealed & { keyId: string }; // old key sealed by the new one, while rotating
  change?: { by: string; startedAt: string };
}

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

/** A data key locked by both the passphrase and the recovery key. */
function isWrappedKey(value: unknown): boolean {
  if (!isRecord(value) || !isSealed(value.recovery)) return false;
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
  return change === undefined || hasStrings(change, 'by', 'startedAt');
}

/** The share's key file, or null only when there isn't one. */
export async function readKeyFile(root: string): Promise<KeyFile | null> {
  const file = path.join(root, KEY_FILE);
  const found = await readOptional(file);
  if (!found) return null;
  const parsed = parseJsonText<unknown>(found.data.toString('utf-8'), file);
  if (isRecord(parsed) && typeof parsed.version === 'number' && parsed.version > 1) {
    throw new Error(`${file} needs a newer version of Hangar`);
  }
  if (!isRecord(parsed) || !isKeyFile(parsed)) {
    throw new Error(`${file} is damaged or unsupported`);
  }
  return parsed as unknown as KeyFile;
}

/** Replace the share's key file atomically. */
export const writeKeyFile = (root: string, file: KeyFile): Promise<void> =>
  writeJson(path.join(root, KEY_FILE), file);

/** Open the active data key with whichever secret the user has. */
async function unlockActiveKey(wrapped: WrappedKey, secret: ShareSecret): Promise<Buffer> {
  if ('passphrase' in secret) {
    return unwrapWithPassphrase(wrapped.passphrase, secret.passphrase);
  }
  const recovery = recoveryKeyBytes(secret.recoveryKey);
  try {
    return unwrapWithKey(wrapped.recovery, recovery);
  } catch (cause) {
    // Damage is reported as such; only a failed authentication means the key is wrong
    if (cause instanceof Error && cause.message.includes('damaged')) throw cause;
    throw new Error('Wrong recovery key', { cause });
  }
}

/** Every data key this secret gives access to, by key ID: the active one, plus the old one mid-rotation. */
export async function unlockKeys(file: KeyFile, secret: ShareSecret): Promise<Map<string, Buffer>> {
  if (file.state === 'off') throw new Error('Encryption is off for this share');
  const key = await unlockActiveKey(file.keys[file.activeKeyId], secret);
  const keys = new Map([[file.activeKeyId, key]]);
  if (file.previous) keys.set(file.previous.keyId, unwrapWithKey(file.previous, key));
  return keys;
}
