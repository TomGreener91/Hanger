import path from 'path';
import fs from 'fs';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeStorage, userDataDir } from '../__mocks__/electron';
import {
  createSandbox,
  disposeSandbox,
  exists,
  readText,
  removeUserData,
  type Sandbox,
  writeText,
} from '../test/sandbox';
import {
  KEY_FILE,
  type KeyFile,
  readKeyFile,
  SupersededError,
  unlockKeys,
  writeKeyFile,
} from './keyFile';
import { forgetStored, loadStored, saveStored, type StoredShare } from './keyStore';
import {
  newDataKey,
  newKeyId,
  newMasterKeyPair,
  sealToMaster,
  wrapWithKey,
  wrapWithPassphrase,
} from './vaultCrypto';

const PASSPHRASE = 'correct horse battery';
const { publicKey, privateKey: masterKey } = await newMasterKeyPair();

let sb: Sandbox;

beforeEach(async () => {
  sb = await createSandbox();
});
afterEach(() => disposeSandbox(sb));
afterAll(() => removeUserData());

/** A key file as `enableEncryption` would leave it, with the secrets that open it. */
async function encryptedShare() {
  const key = newDataKey();
  const keyId = newKeyId();
  const file: KeyFile = {
    version: 1,
    state: 'on',
    passphraseVersion: 1,
    activeKeyId: keyId,
    keys: {
      [keyId]: {
        passphrase: await wrapWithPassphrase(key, PASSPHRASE),
        master: sealToMaster(key, publicKey),
      },
    },
    master: { publicKey },
  };
  return { file, key, keyId };
}

/** Put arbitrary text where the key file lives. */
const writeRawKeyFile = (content: string) => writeText(path.join(sb.share, KEY_FILE), content);

describe('unlockKeys', () => {
  it('gives the same data key for the passphrase and the master key', async () => {
    const { file, key, keyId } = await encryptedShare();
    await writeKeyFile(sb.share, file);
    const read = (await readKeyFile(sb.share))!;

    expect(read).toEqual(file);
    expect(await unlockKeys(read, { passphrase: PASSPHRASE })).toEqual(new Map([[keyId, key]]));
    expect(await unlockKeys(read, { masterKey })).toEqual(new Map([[keyId, key]]));
  });

  it('returns the old key too while rotating', async () => {
    const { file, key, keyId } = await encryptedShare();
    const oldKey = newDataKey();
    const oldKeyId = newKeyId();
    const rotating: KeyFile = {
      ...file,
      state: 'rotating',
      previous: { keyId: oldKeyId, ...wrapWithKey(oldKey, key) },
      change: { by: 'Alice', startedAt: '2026-12-23T10:00:00.000Z' },
    };
    await writeKeyFile(sb.share, rotating);

    const keys = await unlockKeys((await readKeyFile(sb.share))!, { passphrase: PASSPHRASE });
    expect(keys).toEqual(
      new Map([
        [keyId, key],
        [oldKeyId, oldKey],
      ]),
    );
  });

  it('rejects a wrong passphrase or master key, and an unencrypted share', async () => {
    const { file } = await encryptedShare();

    await expect(unlockKeys(file, { passphrase: 'wrong horse battery' })).rejects.toThrow(
      'Wrong passphrase',
    );
    const other = await newMasterKeyPair();
    await expect(unlockKeys(file, { masterKey: other.privateKey })).rejects.toThrow(
      'Wrong master key',
    );
    await expect(
      unlockKeys({ ...file, state: 'off', activeKeyId: '', keys: {} }, { passphrase: PASSPHRASE }),
    ).rejects.toThrow('Encryption is off');
  });
});

describe('readKeyFile', () => {
  it('returns null only when the file is absent', async () => {
    expect(await readKeyFile(sb.share)).toBeNull();
  });

  it('throws when the share itself cannot be reached', async () => {
    await expect(readKeyFile(path.join(sb.root, 'missing'))).rejects.toThrow(/Folder not found/);
  });

  it.each(['', '{', '{}', 'null', '[]'])('throws for %j', async (content) => {
    await writeRawKeyFile(content);
    await expect(readKeyFile(sb.share)).rejects.toThrow(KEY_FILE);
  });

  it('accepts a share with encryption turned off', async () => {
    const off = {
      version: 1,
      state: 'off',
      passphraseVersion: 2,
      activeKeyId: '',
      keys: {},
      master: { publicKey },
    };
    await writeRawKeyFile(JSON.stringify(off));
    expect(await readKeyFile(sb.share)).toEqual(off);
  });

  it('asks for an update on a newer format', async () => {
    await writeRawKeyFile(JSON.stringify({ version: 2 }));
    await expect(readKeyFile(sb.share)).rejects.toThrow(/newer version of Hangar/);
  });

  it('throws when any part of the shape is damaged', async () => {
    const { file, keyId } = await encryptedShare();
    const wrap = file.keys[keyId];
    const damaged: unknown[] = [
      { ...file, state: 'paused' },
      { ...file, passphraseVersion: -1 },
      { ...file, passphraseVersion: 1.5 },
      { ...file, activeKeyId: '' },
      { ...file, activeKeyId: '0000000g' },
      { ...file, activeKeyId: newKeyId() },
      { ...file, state: 'off' },
      { ...file, keys: [] },
      { ...file, keys: undefined },
      { ...file, keys: { ...file.keys, nothex: wrap } },
      { ...file, keys: { [keyId]: { passphrase: wrap.passphrase } } },
      { ...file, keys: { [keyId]: { ...wrap, passphrase: { ...wrap.passphrase, salt: 1 } } } },
      { ...file, keys: { [keyId]: { ...wrap, passphrase: { ...wrap.passphrase, N: '2' } } } },
      { ...file, keys: { [keyId]: { ...wrap, master: undefined } } },
      { ...file, master: undefined },
      { ...file, master: { publicKey: 1 } },
      { ...file, state: 'rotating' },
      { ...file, previous: { ...wrap.passphrase, keyId: 'short' } },
      { ...file, previous: null },
      { ...file, change: { by: 'Alice' } },
    ];
    for (const content of damaged) {
      await writeRawKeyFile(JSON.stringify(content));
      await expect(readKeyFile(sb.share), JSON.stringify(content)).rejects.toThrow(/damaged/);
    }
  });
});

describe('replacing a key file that another PC may have changed', () => {
  it('writes only over the version that was read', async () => {
    const { file } = await encryptedShare();
    await writeKeyFile(sb.share, file, null);
    const read = await readKeyFile(sb.share);
    const theirs = { ...file, passphraseVersion: 2 };
    await writeKeyFile(sb.share, theirs, read);

    for (const stale of [read, null]) {
      const write = writeKeyFile(sb.share, { ...file, passphraseVersion: 3 }, stale);
      await expect(write).rejects.toBeInstanceOf(SupersededError);
    }
    expect(await readKeyFile(sb.share)).toEqual(theirs);
  });
});

describe('key file backup', () => {
  const mainFile = () => path.join(sb.share, KEY_FILE);
  const backupFile = () => `${mainFile()}.bak`;

  afterEach(() => vi.restoreAllMocks());

  /** An existing key file, with its exact text and a changed version to write over it. */
  async function existingKeyFile() {
    const { file } = await encryptedShare();
    await writeKeyFile(sb.share, file);
    const next: KeyFile = { ...file, passphraseVersion: 2 };
    return { next, original: await readText(mainFile()) };
  }

  /** Stand in for the rename that replaces the main key file; other renames go through. */
  function interceptReplace(replace: () => Promise<void>) {
    const rename = fs.promises.rename;
    vi.spyOn(fs.promises, 'rename').mockImplementation((from, to) =>
      to === mainFile() ? replace() : rename(from, to),
    );
  }

  it('leaves no backup after a successful overwrite', async () => {
    const { next } = await existingKeyFile();
    await writeKeyFile(sb.share, next);

    expect(await readKeyFile(sb.share)).toEqual(next);
    expect(await exists(backupFile())).toBe(false);
  });

  it('keeps the old content in the backup when the write fails part way', async () => {
    const { next, original } = await existingKeyFile();
    interceptReplace(async () => {
      await fs.promises.writeFile(mainFile(), '{');
      throw Object.assign(new Error('share dropped'), { code: 'EIO' });
    });

    await expect(writeKeyFile(sb.share, next)).rejects.toThrow('share dropped');
    expect(await readText(backupFile())).toBe(original);
    await expect(readKeyFile(sb.share)).rejects.toThrow(`${KEY_FILE}.bak`);
  });

  it('keeps the backup when the new file does not read back as written', async () => {
    const { next, original } = await existingKeyFile();
    interceptReplace(() => fs.promises.writeFile(mainFile(), '{'));

    await expect(writeKeyFile(sb.share, next)).rejects.toThrow(`${KEY_FILE}.bak`);
    expect(await readText(backupFile())).toBe(original);
  });

  it("says so when another PC's key file is there instead of the one written", async () => {
    const { next } = await existingKeyFile();
    const others = JSON.stringify({ ...next, passphraseVersion: 99 });
    interceptReplace(() => fs.promises.writeFile(mainFile(), others));

    await expect(writeKeyFile(sb.share, next)).rejects.toThrow(SupersededError);
    expect(await readText(mainFile())).toBe(others);
  });

  it('never replaces the backup with a damaged main file', async () => {
    const { next, original } = await existingKeyFile();
    await writeText(backupFile(), original);
    await writeRawKeyFile('{');
    interceptReplace(() => Promise.reject(new Error('share dropped')));

    await expect(writeKeyFile(sb.share, next)).rejects.toThrow('share dropped');
    expect(await readText(backupFile())).toBe(original);
  });

  it.each([
    ['absent', null],
    ['corrupt', '{'],
    ['misshapen', '{}'],
  ])('names the backup when the main file is %s', async (_, content) => {
    const { original } = await existingKeyFile();
    await writeText(backupFile(), original);
    if (content === null) await fs.promises.rm(mainFile());
    else await writeRawKeyFile(content);

    await expect(readKeyFile(sb.share)).rejects.toThrow(`${KEY_FILE}.bak`);
    expect(await readText(backupFile())).toBe(original);
  });
});

describe('keys only a backup holds', () => {
  const target = () => path.join(sb.share, KEY_FILE);
  const backup = () => `${target()}.bak`;

  it('refuses to write over a backup that holds another key', async () => {
    const [current, foreign] = [await encryptedShare(), await encryptedShare()];
    await writeKeyFile(sb.share, current.file);
    await writeText(backup(), JSON.stringify(foreign.file));
    const before = await readText(target());

    await expect(writeKeyFile(sb.share, { ...current.file, passphraseVersion: 2 })).rejects.toThrow(
      new RegExp(`${foreign.keyId}.*\\.bak|\\.bak.*${foreign.keyId}`),
    );
    expect(await readText(target())).toBe(before);
    expect(JSON.parse(await readText(backup()))).toEqual(foreign.file);

    await fs.promises.rm(target());
    await expect(writeKeyFile(sb.share, current.file)).rejects.toThrow(/\.bak/);
    expect(await exists(target())).toBe(false);
  });

  it('keeps the backup when the new file drops a key, and not when it is kept as previous', async () => {
    const [old, next] = [await encryptedShare(), await encryptedShare()];
    await writeKeyFile(sb.share, old.file);
    const previous = { keyId: old.keyId, ...wrapWithKey(old.key, next.key) };
    await writeKeyFile(sb.share, { ...next.file, state: 'rotating', previous });
    expect(await exists(backup())).toBe(false);
    await writeKeyFile(sb.share, next.file);
    expect(await exists(backup())).toBe(false);

    await writeKeyFile(sb.share, old.file);
    expect(JSON.parse(await readText(backup()))).toEqual(next.file);
  });

  it('never replaces a key file another PC created first', async () => {
    const [ours, theirs] = [await encryptedShare(), await encryptedShare()];
    const real = fs.promises.writeFile;
    vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async (file, ...rest) => {
      await real(target(), JSON.stringify(theirs.file));
      return real(file, ...rest);
    });

    await expect(writeKeyFile(sb.share, ours.file)).rejects.toThrow(/another PC/);
    vi.restoreAllMocks();
    expect(await readKeyFile(sb.share)).toEqual(theirs.file);
  });
});

describe('stored keys', () => {
  const storeFile = () => path.join(userDataDir, 'share-keys.json');

  it('round-trips without writing the key in plain text', async () => {
    const key = newDataKey();
    const share: StoredShare = {
      lastState: 'on',
      passphraseVersion: 3,
      keys: new Map([['0a1b2c3d', key]]),
    };
    expect(await loadStored(sb.share)).toBeNull();
    await saveStored(sb.share, share);

    expect(await loadStored(sb.share)).toEqual(share);
    expect(await loadStored(sb.share.toUpperCase() + path.sep)).toEqual(share);
    expect(await readText(storeFile())).not.toContain(key.toString('base64'));
  });

  it('forgets one share and leaves the others', async () => {
    const share: StoredShare = { lastState: 'off', passphraseVersion: 0, keys: new Map() };
    await saveStored(sb.share, share);
    await saveStored(sb.repo, share);
    await forgetStored(sb.share);

    expect(await loadStored(sb.share)).toBeNull();
    expect(await loadStored(sb.repo)).toEqual(share);
  });

  it('keeps every change when several are made at once', async () => {
    const share: StoredShare = { lastState: 'on', passphraseVersion: 1, keys: new Map() };
    const roots = ['a', 'b', 'c', 'd'].map((name) => path.join(sb.root, name));
    await saveStored(sb.share, share);
    await Promise.all([...roots.map((root) => saveStored(root, share)), forgetStored(sb.share)]);

    expect(await Promise.all(roots.map(loadStored))).toEqual(roots.map(() => share));
    expect(await loadStored(sb.share)).toBeNull();
  });

  it('refuses to save when the OS cannot protect the key', async () => {
    safeStorage.isEncryptionAvailable.mockReturnValueOnce(false);
    const share: StoredShare = { lastState: 'on', passphraseVersion: 1, keys: new Map() };

    await expect(saveStored(sb.share, share)).rejects.toThrow(/cannot store/);
    expect(await loadStored(sb.share)).toBeNull();
  });

  it('drops a key it can no longer decrypt but remembers the share was encrypted', async () => {
    await saveStored(sb.share, {
      lastState: 'on',
      passphraseVersion: 1,
      keys: new Map([['0a1b2c3d', newDataKey()]]),
    });
    safeStorage.decryptString.mockImplementationOnce(() => {
      throw new Error('DPAPI failure');
    });

    expect(await loadStored(sb.share)).toEqual({
      lastState: 'on',
      passphraseVersion: 1,
      keys: new Map(),
    });
  });

  it('throws rather than forgetting when its own file is corrupt', async () => {
    await writeText(storeFile(), '{');
    await expect(loadStored(sb.share)).rejects.toThrow(/not valid JSON/);
  });
});
