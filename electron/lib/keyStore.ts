// What this PC remembers about each share it has used: the data keys, protected by the OS, and the
// last state seen, so a share that quietly loses its encryption is noticed.
import path from 'path';
import { app, safeStorage } from 'electron';
import type { ShareState } from '../../src/types';
import { readJson, writeJson } from './files';

export interface StoredShare {
  lastState: ShareState;
  passphraseVersion: number;
  keys: Map<string, Buffer>;
}

interface StoredEntry {
  lastState: ShareState;
  passphraseVersion: number;
  keys: Record<string, string>; // key ID to safeStorage-encrypted key, base64
}

type StoreFile = Record<string, StoredEntry>;

/** Kept beside the other per-user settings, never on the share. */
const storeFile = (): string => path.join(app.getPath('userData'), 'share-keys.json');

/** Windows paths ignore case and trailing separators, so the same share must match either way. */
const shareId = (root: string): string => path.resolve(root).toLowerCase();

/** A corrupt store throws: reading it as empty would forget that a share was encrypted. */
const readStore = async (): Promise<StoreFile> => (await readJson<StoreFile>(storeFile())) ?? {};

let queue: Promise<unknown> = Promise.resolve();

/** Run store access one at a time: every share is in one file, so overlapping updates lose changes. */
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(run);
  queue = result.catch(() => undefined);
  return result;
}

/** What was last saved for this share, or null if this PC has never used it. */
export async function loadStored(root: string): Promise<StoredShare | null> {
  const entry = (await inTurn(readStore))[shareId(root)];
  if (!entry) return null;
  const keys = new Map<string, Buffer>();
  for (const [keyId, sealed] of Object.entries(entry.keys)) {
    try {
      const encoded = safeStorage.decryptString(Buffer.from(sealed, 'base64'));
      keys.set(keyId, Buffer.from(encoded, 'base64'));
    } catch {
      // The OS can no longer open it (profile reset or copied), so the passphrase is asked for again
    }
  }
  return { lastState: entry.lastState, passphraseVersion: entry.passphraseVersion, keys };
}

/** Throws when the OS can't protect keys, so nothing falls back to storing them in plain text. */
export function requireSecureStorage(): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('This PC cannot store the share key securely');
  }
}

/** Remember a share, with its keys protected by the OS. */
export async function saveStored(root: string, share: StoredShare): Promise<void> {
  requireSecureStorage();
  const keys = Object.fromEntries(
    [...share.keys].map(([keyId, key]) => [
      keyId,
      safeStorage.encryptString(key.toString('base64')).toString('base64'),
    ]),
  );
  const { lastState, passphraseVersion } = share;
  await inTurn(async () => {
    const store = await readStore();
    await writeJson(storeFile(), {
      ...store,
      [shareId(root)]: { lastState, passphraseVersion, keys },
    });
  });
}

/**
 * Record the state a share was seen in and nothing else. Stored keys stay as they are on disk, so
 * this can't undo an unlock happening at the same time, and a share seen without one has no keys.
 */
export async function saveLastState(root: string, lastState: ShareState): Promise<void> {
  await inTurn(async () => {
    const store = await readStore();
    const entry = store[shareId(root)] ?? { lastState, passphraseVersion: 0, keys: {} };
    await writeJson(storeFile(), { ...store, [shareId(root)]: { ...entry, lastState } });
  });
}

/** Drop everything remembered about a share. */
export async function forgetStored(root: string): Promise<void> {
  await inTurn(async () => {
    const store = await readStore();
    delete store[shareId(root)];
    await writeJson(storeFile(), store);
  });
}
