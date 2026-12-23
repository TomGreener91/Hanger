import fs from 'fs';
import path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareState } from '../../src/types';
import { safeStorage } from '../__mocks__/electron';
import {
  createSandbox,
  disposeSandbox,
  exists,
  PROJECT_ID,
  readText,
  registerProject,
  removeUserData,
  type Sandbox,
  writeText,
} from '../test/sandbox';
import {
  acknowledgePlain,
  disableEncryption,
  enableEncryption,
  encryptPlainFolders,
  listPlainFolders,
  resumeChange,
  unlockShare,
} from './encryptionAdmin';
import { KEY_FILE, type KeyFile, readKeyFile, type WrappedKey, writeKeyFile } from './keyFile';
import { forgetStored, loadStored, saveLastState, saveStored } from './keyStore';
import { scanProject } from './secretsSync';
import { openShareStore, PLACEHOLDER, ShareLockedError } from './shareStore';
import {
  decryptBytes,
  encryptBytes,
  isEncrypted,
  newDataKey,
  newRecoveryKey,
  recoveryKeyBytes,
  wrapWithKey,
  wrapWithPassphrase,
} from './vaultCrypto';

const fsp = fs.promises;
const PASSPHRASE = 'correct horse battery';
const KEY_ID = '0a1b2c3d';
const OLD = new Date('2024-03-01T10:00:00Z');
const NEWER = new Date('2024-06-01T10:00:00Z');
const key = newDataKey();
const recoveryKey = newRecoveryKey();
const recovery = { recoveryKey };

let sb: Sandbox;
let wrapped: WrappedKey;

beforeAll(async () => {
  wrapped = {
    passphrase: await wrapWithPassphrase(key, PASSPHRASE),
    recovery: wrapWithKey(key, recoveryKeyBytes(recoveryKey)),
  };
});
beforeEach(async () => {
  sb = await createSandbox();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await disposeSandbox(sb);
});
afterAll(() => removeUserData());

const at = (rel: string) => path.join(sb.share, rel);
const seal = (text: string) => encryptBytes(Buffer.from(text), key, KEY_ID);
const enable = () => enableEncryption(sb.share, PASSPHRASE, recoveryKey);
const stateNow = async () => (await readKeyFile(sb.share))?.state;

/** Write bytes on the share with a fixed modified time. */
async function put(rel: string, data: string | Buffer, mtime = OLD): Promise<void> {
  await fsp.mkdir(path.dirname(at(rel)), { recursive: true });
  await fsp.writeFile(at(rel), data);
  await fsp.utimes(at(rel), mtime, mtime);
}

/** Put the key file in a state without the cost of deriving a key, as the PC that holds the key. */
async function setShare(state: ShareState): Promise<void> {
  const off = state === 'off';
  await writeKeyFile(sb.share, {
    version: 1,
    state,
    passphraseVersion: 1,
    activeKeyId: off ? '' : KEY_ID,
    keys: off ? {} : { [KEY_ID]: wrapped },
  });
  await saveStored(sb.share, {
    lastState: state,
    passphraseVersion: 1,
    keys: new Map([[KEY_ID, key]]),
  });
}

/** Every file on the share except the key file, by forward-slash path. */
async function shareFiles(): Promise<Map<string, { data: Buffer; mtimeMs: number }>> {
  const files = new Map<string, { data: Buffer; mtimeMs: number }>();
  for (const entry of await fsp.readdir(sb.share, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith(KEY_FILE)) continue;
    const file = path.join(entry.parentPath, entry.name);
    files.set(path.relative(sb.share, file).replaceAll('\\', '/'), {
      data: await fsp.readFile(file),
      mtimeMs: (await fsp.stat(file)).mtimeMs,
    });
  }
  return files;
}

/** Text of every finished secrets file, decrypting vault ones, keyed as if all were in `secrets`. */
async function readableSecrets(dataKey = key): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  for (const [rel, { data }] of await shareFiles()) {
    const inVault = rel.includes('/vault/');
    if (path.basename(rel).startsWith('.~') || !(inVault || rel.includes('/secrets/'))) continue;
    const text = (inVault ? decryptBytes(data, () => dataKey) : data).toString();
    const id = rel.replace('/vault/', '/secrets/');
    found.set(id, [...(found.get(id) ?? []), text]);
  }
  return found;
}

const denied = () => Object.assign(new Error('EPERM: denied'), { code: 'EPERM' });

/** Make a folder, and everything in it, refuse to be looked at. */
function denyStat(name: string): void {
  const real = fsp.stat;
  vi.spyOn(fsp, 'stat').mockImplementation(((file: string) =>
    file === at(name) || file.startsWith(at(name) + path.sep)
      ? Promise.reject(denied())
      : real(file)) as typeof fsp.stat);
}

/** Make a project's plain folder refuse to be listed. */
function denyReaddir(name: string): void {
  const real = fsp.readdir as (...args: unknown[]) => Promise<never>;
  vi.spyOn(fsp, 'readdir').mockImplementation((...args: unknown[]) =>
    args[0] === at(`${name}/secrets`) ? Promise.reject(denied()) : real(...args),
  );
}

const SEEDED: Record<string, string> = {
  'billing/secrets/.env': 'A=1\n',
  'billing/secrets/apps/web/.env': 'A=1\nWEB=2\n',
  'billing/secrets/.history/.env_old': 'A=1\nOLD=3\n',
  '.trash/gone_2024/secrets/.env': 'A=1\nGONE=4\n',
  '.trash/gone_2024/secrets/.history/.env_old': 'A=1\nGONE=5\n',
};

/** A project and a trashed one, each with history, all with a fixed modified time. */
async function seed(): Promise<void> {
  await put('billing/project.json', '{}');
  for (const [rel, text] of Object.entries(SEEDED)) await put(rel, text);
}

/** The same files as `seed`, already encrypted. */
async function seedEncrypted(): Promise<void> {
  await put('billing/project.json', '{}');
  for (const [rel, text] of Object.entries(SEEDED)) {
    await put(rel.replace('/secrets/', '/vault/'), seal(text));
  }
  await put('billing/secrets', PLACEHOLDER);
  await put('.trash/gone_2024/secrets', PLACEHOLDER);
}

const seededIds = () => Object.keys(SEEDED).sort();

describe('enableEncryption', () => {
  it('encrypts current, history and trashed files', async () => {
    await seed();
    const progress: [number, number][] = [];
    const result = await enableEncryption(sb.share, PASSPHRASE, recoveryKey, (p) =>
      progress.push([p.done, p.total]),
    );

    expect(result).toEqual({ success: true, failures: [], skipped: [] });
    expect(progress.at(0)).toEqual([0, 5]);
    expect(progress.at(-1)).toEqual([5, 5]);
    const files = await shareFiles();
    for (const { data } of files.values()) expect(data.includes('A=1')).toBe(false);
    for (const rel of seededIds()) {
      expect(isEncrypted(files.get(rel.replace('/secrets/', '/vault/'))!.data)).toBe(true);
    }
    expect(files.get('billing/secrets')?.data.toString()).toBe(PLACEHOLDER);
    expect(files.get('.trash/gone_2024/secrets')?.data.toString()).toBe(PLACEHOLDER);

    const file = await readKeyFile(sb.share);
    expect(file).toMatchObject({ state: 'on', passphraseVersion: 1 });
    expect(file?.change).toBeUndefined();
    expect((await loadStored(sb.share))?.lastState).toBe('on');
    const store = await openShareStore(sb.share, at('billing'));
    expect((await store.read('.env'))?.data.toString()).toBe('A=1\n');
  });

  it('is undone exactly by disableEncryption, and raises the version when turned on again', async () => {
    await seed();
    const before = await shareFiles();
    await enable();
    const firstKeyId = (await readKeyFile(sb.share))?.activeKeyId;
    const result = await disableEncryption(sb.share, { passphrase: PASSPHRASE });

    expect(result).toEqual({ success: true, failures: [], skipped: [] });
    expect(await shareFiles()).toEqual(before);
    expect(await readKeyFile(sb.share)).toEqual({
      version: 1,
      state: 'off',
      passphraseVersion: 1,
      activeKeyId: '',
      keys: { [firstKeyId!]: expect.any(Object) as WrappedKey },
    });
    const store = await openShareStore(sb.share, at('billing'));
    await store.write('.env', Buffer.from('B=1\n'));

    await enable();
    const again = await readKeyFile(sb.share);
    expect(again).toMatchObject({ state: 'on', passphraseVersion: 2 });
    expect(again?.activeKeyId).not.toBe(firstKeyId);
    expect(Object.keys(again!.keys).sort()).toEqual([firstKeyId, again!.activeKeyId].sort());
  });

  it.each([
    ['REMOTE_AHEAD', OLD, NEWER],
    ['LOCAL_AHEAD', NEWER, OLD],
  ])('keeps the %s status of a file with no merge base', async (status, local, remote) => {
    await registerProject(sb);
    await writeText(sb.local('.env'), 'A=local\n');
    await fsp.utimes(sb.local('.env'), local, local);
    await put('billing/secrets/.env', 'A=1\n', remote);
    expect((await scanProject(PROJECT_ID)).files).toMatchObject([{ status }]);

    await enable();

    expect((await scanProject(PROJECT_ID)).files).toMatchObject([{ status }]);
  });

  it.each<ShareState>(['on', 'enabling', 'rotating', 'disabling'])(
    'refuses when the state is %s',
    async (state) => {
      await seed();
      await writeKeyFile(sb.share, {
        version: 1,
        state,
        passphraseVersion: 1,
        activeKeyId: KEY_ID,
        keys: { [KEY_ID]: wrapped },
        ...(state === 'rotating' && {
          previous: { keyId: '4e5f6a7b', ...wrapWithKey(newDataKey(), key) },
        }),
      });
      const before = await shareFiles();

      await expect(enable()).rejects.toThrow(/already/);
      expect(await shareFiles()).toEqual(before);
      expect(await stateNow()).toBe(state);
    },
  );

  it('changes nothing for bad input, no secure storage or an unwritable share', async () => {
    await seed();
    const before = await shareFiles();
    await expect(enableEncryption(sb.share, 'short', recoveryKey)).rejects.toThrow(/12/);
    await expect(enableEncryption(sb.share, PASSPHRASE, 'nope')).rejects.toThrow(/recovery key/);
    safeStorage.isEncryptionAvailable.mockReturnValueOnce(false);
    await expect(enable()).rejects.toThrow(/securely/);
    vi.spyOn(fsp, 'writeFile').mockRejectedValue(
      Object.assign(new Error('denied'), { code: 'EACCES' }),
    );
    await expect(enable()).rejects.toThrow(/cannot be written/);
    vi.restoreAllMocks();

    expect(await shareFiles()).toEqual(before);
    expect(await exists(at(KEY_FILE))).toBe(false);
  });

  it.each([
    ['this PC last saw it encrypted', () => saveLastState(sb.share, 'on')],
    ['a trashed project has a vault', () => put('.trash/x/vault/.env', seal('A=1\n'))],
  ])('refuses to replace a lost key file when %s', async (_, prepare) => {
    await seed();
    await prepare();

    await expect(enable()).rejects.toMatchObject({ reason: 'key-file-missing' });
    expect(await exists(at(KEY_FILE))).toBe(false);
  });

  it('refuses to start over vault files made with an earlier key', async () => {
    await seed();
    await setShare('off');
    await put('billing/vault/.env', seal('A=0\n'));

    expect((await enable()).failures).toMatchObject([{ path: path.join('billing', 'vault') }]);
    expect(await stateNow()).toBe('off');
  });

  it.each<[string, string, () => Promise<unknown>]>([
    [
      'a file encrypted with an unknown key',
      '.env.odd',
      () => put('billing/secrets/.env.odd', encryptBytes(Buffer.from('X=1'), key, 'ffffffff')),
    ],
    [
      'a link',
      'linked',
      async () => {
        await fsp.mkdir(at('elsewhere'));
        await fsp.symlink(at('elsewhere'), at('billing/secrets/linked'), 'junction');
      },
    ],
    ['a file named secrets', 'other', () => put('other/secrets', 'notes')],
    ['a folder that cannot be listed', 'billing', () => Promise.resolve(denyReaddir('billing'))],
    ['a registered folder it cannot open', 'other', () => Promise.resolve(denyStat('other'))],
    [
      'a registered folder the share does not list',
      'hidden',
      () => Promise.resolve(denyStat('hidden')),
    ],
  ])('does not lock the share when it can already see %s', async (_, name, prepare) => {
    await seed();
    await put('other/project.json', '{}');
    await put(
      'projects.json',
      JSON.stringify({ projects: [{ remoteFolder: 'other' }, { remoteFolder: 'hidden' }] }),
    );
    await prepare();
    const result = await enable();
    vi.restoreAllMocks();

    expect(result.success).toBe(false);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].path).toContain(name);
    expect(await exists(at(KEY_FILE))).toBe(false);
    expect(await readText(at('billing/secrets/.env'))).toBe('A=1\n');
  });

  it('names a leftover key file backup instead of touching it', async () => {
    await seed();
    await put(`${KEY_FILE}.bak`, 'x');

    await expect(enable()).rejects.toThrow(/\.bak/);
    expect(await readText(at(`${KEY_FILE}.bak`))).toBe('x');
  });

  it("leaves other teams' folders alone", async () => {
    await seed();
    await put('marketing/secrets/plan.txt', 'A=1');
    await put('photos/vault/a.jpg', 'jpg');
    expect(await enable()).toEqual({ success: true, failures: [], skipped: ['marketing'] });
    expect((await disableEncryption(sb.share, recovery)).skipped).toEqual([]);

    expect(await readText(at('marketing/secrets/plan.txt'))).toBe('A=1');
    expect(await readText(at('photos/vault/a.jpg'))).toBe('jpg');
  });

  it('covers a registered project that lost its project.json', async () => {
    await put('projects.json', JSON.stringify({ projects: [{ id: 'x', remoteFolder: 'Legacy' }] }));
    await put('legacy/secrets/.env', 'A=1\n');
    await enable();

    expect(await exists(at('legacy/vault/.env'))).toBe(true);
    expect(await readText(at('legacy/secrets'))).toBe(PLACEHOLDER);
  });

  it('gives a project without any secrets a vault and the placeholder', async () => {
    await put('empty/project.json', '{}');
    await enable();

    expect((await fsp.stat(at('empty/vault'))).isDirectory()).toBe(true);
    expect(await readText(at('empty/secrets'))).toBe(PLACEHOLDER);
  });

  it('runs one change at a time', async () => {
    await seed();
    const first = enable();
    await expect(enable()).rejects.toThrow(/already/);
    expect((await first).success).toBe(true);
  });
});

describe('interrupted changes', () => {
  const directions: ['enabling' | 'disabling', () => Promise<void>, ShareState][] = [
    ['enabling', seed, 'on'],
    ['disabling', seedEncrypted, 'off'],
  ];

  it.each(directions)('%s survives each file write failing', async (state, prepare, end) => {
    for (let nth = 1; nth <= seededIds().length; nth++) {
      await prepare();
      await setShare(state);
      const real = fsp.writeFile;
      let writes = 0;
      const spy = vi.spyOn(fsp, 'writeFile').mockImplementation((file, ...rest) => {
        const isSecret = /[\\/](vault|secrets)[\\/]/.test(file as string);
        if (isSecret && ++writes === nth) return Promise.reject(new Error('disk full'));
        return real(file, ...rest);
      });
      const result = await resumeChange(sb.share, recovery);
      spy.mockRestore();

      expect(result.success).toBe(false);
      expect(result.failures).toEqual([{ path: expect.any(String) as string, error: 'disk full' }]);
      expect(await stateNow()).toBe(state);
      expect([...(await readableSecrets()).keys()].sort()).toEqual(seededIds());

      expect(await resumeChange(sb.share, recovery)).toEqual({
        success: true,
        failures: [],
        skipped: [],
      });
      expect(await stateNow()).toBe(end);
      const after = await readableSecrets();
      for (const [rel, text] of Object.entries(SEEDED)) expect(after.get(rel)).toEqual([text]);
      await fsp.rm(sb.share, { recursive: true });
      await fsp.mkdir(sb.share);
    }
  });

  it.each(directions)(
    '%s survives stopping dead at any step',
    async (state, prepare, end) => {
      const steps = ['writeFile', 'rename', 'rm', 'rmdir', 'mkdir', 'utimes'] as const;
      let completed = false;
      for (let limit = 0; !completed; limit++) {
        await prepare();
        await setShare(state);
        let used = 0;
        for (const step of steps) {
          const real = fsp[step] as (...args: unknown[]) => Promise<unknown>;
          vi.spyOn(fsp, step as 'rm').mockImplementation(((...args: unknown[]) => {
            // Only the share goes away; this PC's own files still work
            if (!String(args[0]).startsWith(sb.share)) return real(...args);
            return used++ < limit ? real(...args) : Promise.reject(new Error('share lost'));
          }) as typeof fsp.rm);
        }
        completed = await resumeChange(sb.share, recovery).then(
          (result) => result.success,
          () => false,
        );
        vi.restoreAllMocks();

        const during = await readableSecrets();
        for (const [rel, text] of Object.entries(SEEDED)) {
          const copies = during.get(rel) ?? [];
          expect(copies.length, `${rel} after ${limit} steps`).toBeGreaterThan(0);
          for (const copy of copies) expect(copy).toBe(text);
        }
        if ((await stateNow()) === state) {
          expect(await resumeChange(sb.share, recovery)).toEqual({
            success: true,
            failures: [],
            skipped: [],
          });
        }
        expect(await stateNow()).toBe(end);
        const files = await shareFiles();
        for (const [rel, text] of Object.entries(SEEDED)) {
          const file = files.get(end === 'on' ? rel.replace('/secrets/', '/vault/') : rel)!;
          const plain = end === 'on' ? decryptBytes(file.data, () => key) : file.data;
          expect(plain.toString()).toBe(text);
          expect(file.mtimeMs).toBe(OLD.getTime());
        }
        await fsp.rm(sb.share, { recursive: true });
        await fsp.mkdir(sb.share);
      }
    },
    120_000,
  );

  it('lists a source it cannot delete and stays resumable', async () => {
    await seed();
    const real = fsp.rm;
    const locked = at('billing/secrets/.env');
    vi.spyOn(fsp, 'rm').mockImplementation((file, options) =>
      file === locked
        ? Promise.reject(Object.assign(new Error('EPERM: in use'), { code: 'EPERM' }))
        : real(file, options),
    );
    const result = await enable();
    vi.restoreAllMocks();

    expect(result).toEqual({
      success: false,
      failures: [{ path: path.join('billing', 'secrets', '.env'), error: 'EPERM: in use' }],
      skipped: [],
    });
    expect(await stateNow()).toBe('enabling');
    expect(await readText(locked)).toBe('A=1\n');
    expect(await resumeChange(sb.share, { passphrase: PASSPHRASE })).toMatchObject({
      success: true,
    });
    expect(await stateNow()).toBe('on');
  });

  it('keeps a version written while its file was being converted', async () => {
    await seed();
    await setShare('enabling');
    const real = fsp.rename;
    vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      await real(from, to);
      if (to === at('billing/vault/.env'))
        await fsp.writeFile(at('billing/secrets/.env'), 'NEW=1\n');
    });
    const result = await resumeChange(sb.share, recovery);
    vi.restoreAllMocks();

    expect(result.failures).toMatchObject([{ path: path.join('billing', 'secrets', '.env') }]);
    expect(await readText(at('billing/secrets/.env'))).toBe('NEW=1\n');
    expect((await resumeChange(sb.share, recovery)).success).toBe(true);
    const texts = [...(await readableSecrets()).values()].flat();
    expect(texts).toContain('NEW=1\n');
    expect(texts).toContain('A=1\n');
    expect((await readableSecrets()).get('billing/secrets/.env')).toEqual(['NEW=1\n']);
  });

  it('replaces nothing once another PC has taken over', async () => {
    await seed();
    await put('billing/vault/.env', seal('VAULT=1\n'), OLD);
    await put('billing/secrets/.env', 'PLAIN=1\n', NEWER);
    await setShare('enabling');
    const before = await fsp.readFile(at('billing/vault/.env'));
    const real = fsp.utimes;
    vi.spyOn(fsp, 'utimes').mockImplementation(async (file, atime, mtime) => {
      await real(file, atime, mtime);
      const current = JSON.parse(await readText(at(KEY_FILE))) as KeyFile;
      await fsp.writeFile(at(KEY_FILE), JSON.stringify({ ...current, state: 'on' }));
    });

    await expect(resumeChange(sb.share, recovery)).rejects.toThrow(/another PC/);
    vi.restoreAllMocks();
    expect(await fsp.readFile(at('billing/vault/.env'))).toEqual(before);
    expect(await exists(at('billing/vault/.history'))).toBe(true);
    expect([...(await readableSecrets()).keys()].filter((rel) => /conflict/.test(rel))).toEqual([]);
  });

  it('follows a project moved to the trash meanwhile', async () => {
    await seed();
    await put('alpha/project.json', '{}');
    await put('alpha/secrets/.env', 'ALPHA=1\n');
    await setShare('enabling');
    const real = fsp.rename;
    vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      await real(from, to);
      if (to === at('alpha/vault/.env')) await real(at('billing'), at('.trash/billing_2024'));
    });
    const result = await resumeChange(sb.share, recovery);
    vi.restoreAllMocks();

    expect(result).toEqual({ success: true, failures: [], skipped: [] });
    expect(await exists(at('billing'))).toBe(false);
    expect(await exists(at('.trash/billing_2024/vault/.env'))).toBe(true);
    expect(await readText(at('.trash/billing_2024/secrets'))).toBe(PLACEHOLDER);
  });

  it('stops before deleting when another PC has taken over the key file', async () => {
    await seed();
    await setShare('enabling');
    const real = fsp.rename;
    vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      await real(from, to);
      if (!String(to).includes('vault')) return;
      const file = JSON.parse(await readText(at(KEY_FILE))) as KeyFile;
      const other = { ...file, activeKeyId: '4e5f6a7b', keys: { '4e5f6a7b': wrapped } };
      await fsp.writeFile(at(KEY_FILE), JSON.stringify(other));
    });

    await expect(resumeChange(sb.share, recovery)).rejects.toThrow(/another PC/);
    vi.restoreAllMocks();
    for (const [rel, text] of Object.entries(SEEDED)) expect(await readText(at(rel))).toBe(text);
  });

  it('refuses to resume when nothing was in progress', async () => {
    await seed();
    await setShare('on');
    await expect(resumeChange(sb.share, recovery)).rejects.toThrow(/No change/);
  });

  it('removes leftover temp files with the folder', async () => {
    await seed();
    await put('billing/secrets/.~.env.1.1.tmp', 'A=1');
    expect((await enable()).success).toBe(true);

    const files = [...(await shareFiles()).keys()];
    expect(files.filter((rel) => rel.includes('.~'))).toEqual([]);
  });

  it('does not turn a file encrypted with an unknown key into nonsense', async () => {
    await seed();
    await setShare('enabling');
    await put(
      'billing/secrets/.env.odd',
      encryptBytes(Buffer.from('X=1'), newDataKey(), 'ffffffff'),
    );
    const result = await resumeChange(sb.share, recovery);

    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].path).toContain('.env.odd');
    expect(await exists(at('billing/secrets/.env.odd'))).toBe(true);
    expect(await stateNow()).toBe('enabling');
  });
});

describe('disableEncryption', () => {
  it.each([
    [{ passphrase: 'wrong horse battery' }, /Wrong passphrase/],
    [{ recoveryKey: newRecoveryKey() }, /Wrong recovery key/],
  ])('changes nothing for a wrong secret', async (secret, message) => {
    await seedEncrypted();
    await setShare('on');
    const before = await shareFiles();
    const keyFile = await readText(at(KEY_FILE));

    await expect(disableEncryption(sb.share, secret)).rejects.toThrow(message);
    expect(await shareFiles()).toEqual(before);
    expect(await readText(at(KEY_FILE))).toBe(keyFile);
  });

  it('refuses unless encryption is on', async () => {
    await expect(disableEncryption(sb.share, recovery)).rejects.toThrow(ShareLockedError);
    await setShare('off');
    await expect(disableEncryption(sb.share, recovery)).rejects.toThrow(/not on/);
  });

  it('keeps the key while any file cannot be decrypted', async () => {
    await seedEncrypted();
    await put('billing/vault/.env.bad', seal('B=1\n').subarray(0, -3));
    await setShare('on');
    const result = await disableEncryption(sb.share, recovery);

    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].path).toContain('.env.bad');
    const file = await readKeyFile(sb.share);
    expect(file).toMatchObject({ state: 'disabling', activeKeyId: KEY_ID });
    expect(await exists(at('billing/vault/.env.bad'))).toBe(true);
  });

  it('decrypts every file before dropping the key, wherever it was moved', async () => {
    await seedEncrypted();
    await fsp.rm(at('billing/secrets'));
    await put('billing/secrets/moved.env', seal('MOVED=1\n'));
    await put('unknown/vault/.env', seal('U=1\n'));
    await setShare('on');

    expect((await disableEncryption(sb.share, recovery)).success).toBe(true);
    expect(await readText(at('billing/secrets/moved.env'))).toBe('MOVED=1\n');
    expect((await fsp.stat(at('billing/secrets/moved.env'))).mtimeMs).toBe(OLD.getTime());
    expect(await readText(at('unknown/secrets/.env'))).toBe('U=1\n');
  });

  it.each(['my own notes', '', PLACEHOLDER.slice(0, 20)])(
    'does not delete a file named secrets containing "%s"',
    async (content) => {
      await seedEncrypted();
      await put('billing/secrets', content);
      await setShare('on');

      expect((await disableEncryption(sb.share, recovery)).success).toBe(false);
      expect(await stateNow()).toBe('on');
      await setShare('disabling');
      expect((await resumeChange(sb.share, recovery)).success).toBe(false);
      expect(await readText(at('billing/secrets'))).toBe(content);
      expect(await stateNow()).toBe('disabling');
    },
  );

  it.each([
    ['a registered folder it cannot open', 'private'],
    ['a registered folder the share does not list', 'hidden'],
  ])('is refused, and never finishes, with %s', async (_, name) => {
    await seedEncrypted();
    await put('projects.json', JSON.stringify([{ id: 'hidden' }, { id: 'private' }]));
    await put('private/vault/.env', seal('P=1\n'));
    await setShare('on');
    denyStat(name);
    const refused = await disableEncryption(sb.share, recovery);
    expect(refused.failures).toMatchObject([{ path: name }]);
    expect(await stateNow()).toBe('on');
    expect(await exists(at('billing/vault/.env'))).toBe(true);
    vi.restoreAllMocks();

    await setShare('disabling');
    denyStat(name);
    const result = await resumeChange(sb.share, recovery);
    vi.restoreAllMocks();
    expect(result.failures).toMatchObject([{ path: name }]);
    expect(await readKeyFile(sb.share)).toMatchObject({ state: 'disabling', activeKeyId: KEY_ID });
  });
});

describe("another team's folder that cannot be opened", () => {
  beforeEach(() => put('hr/vault/a.txt', 'private'));

  it('is skipped by name when turning encryption on and off', async () => {
    await seed();
    denyStat('hr');
    const skipped = { success: true, failures: [], skipped: ['hr'] };

    expect(await enable()).toEqual(skipped);
    expect(await disableEncryption(sb.share, recovery)).toEqual(skipped);
    expect(await stateNow()).toBe('off');
    expect(await readText(at('billing/secrets/.env'))).toBe('A=1\n');
  });

  it('is skipped when only a file inside it is refused', async () => {
    await seedEncrypted();
    await setShare('on');
    const real = fsp.open;
    vi.spyOn(fsp, 'open').mockImplementation((file, ...rest) =>
      file === at('hr/vault/a.txt') ? Promise.reject(denied()) : real(file, ...rest),
    );

    const result = await disableEncryption(sb.share, recovery);
    expect(result).toEqual({ success: true, failures: [], skipped: ['hr'] });
  });
});

describe('plain folders on an encrypted share', () => {
  beforeEach(async () => {
    await put('billing/project.json', '{}');
    await setShare('on');
  });

  it.each([
    ['older', OLD, NEWER, 'VAULT=1\n', 'PLAIN=1\n'],
    ['newer', NEWER, OLD, 'PLAIN=1\n', 'VAULT=1\n'],
    ['the same age', NEWER, NEWER, 'PLAIN=1\n', 'VAULT=1\n'],
  ])('keeps both versions when the plain file is %s', async (_, plain, vault, current, other) => {
    await put('billing/vault/.env', seal('VAULT=1\n'), vault);
    await put('billing/secrets/.env', 'PLAIN=1\n', plain);
    expect(await listPlainFolders(sb.share)).toEqual(['billing']);

    expect(await encryptPlainFolders(sb.share)).toEqual({
      success: true,
      failures: [],
      skipped: [],
    });

    const secrets = await readableSecrets();
    expect(secrets.get('billing/secrets/.env')).toEqual([current]);
    const history = [...secrets].filter(([rel]) => rel.includes('/.history/.env_'));
    expect(history.map(([, texts]) => texts)).toEqual([[other]]);
    expect((await fsp.stat(at('billing/vault/.env'))).mtimeMs).toBe(NEWER.getTime());
    expect(await readText(at('billing/secrets'))).toBe(PLACEHOLDER);
    expect(await listPlainFolders(sb.share)).toEqual([]);
    expect(await stateNow()).toBe('on');
  });

  it('does not overwrite a vault file it cannot read', async () => {
    const foreign = encryptBytes(Buffer.from('X=1'), newDataKey(), 'ffffffff');
    await put('billing/vault/.env', foreign);
    await put('billing/secrets/.env', 'PLAIN=1\n', NEWER);

    expect((await encryptPlainFolders(sb.share)).failures).toHaveLength(1);
    expect(await fsp.readFile(at('billing/vault/.env'))).toEqual(foreign);
    expect(await readText(at('billing/secrets/.env'))).toBe('PLAIN=1\n');
  });

  it('recognises a project by its encrypted vault and names other secrets folders', async () => {
    await put('renamed/secrets/.env', 'PLAIN=1\n');
    await put('renamed/vault/.env.b', seal('B=1\n'));
    await put('marketing/secrets/plan.txt', 'plan');
    await put('design/secrets/a.txt', 'a');
    await put('design/vault/b.txt', 'not ours');
    expect((await listPlainFolders(sb.share)).sort()).toEqual(['renamed']);

    const result = await encryptPlainFolders(sb.share);

    expect(result).toMatchObject({ success: true, failures: [] });
    expect(result.skipped.sort()).toEqual(['design', 'marketing']);
    expect(await exists(at('renamed/vault/.env'))).toBe(true);
    expect(await readText(at('marketing/secrets/plan.txt'))).toBe('plan');
  });

  it('completes a project registered during a change', async () => {
    expect((await encryptPlainFolders(sb.share)).success).toBe(true);
    expect((await fsp.stat(at('billing/vault'))).isDirectory()).toBe(true);
    expect(await readText(at('billing/secrets'))).toBe(PLACEHOLDER);
  });

  it('needs the share to be on and this PC to be unlocked', async () => {
    await put('billing/secrets/.env', 'PLAIN=1\n');
    await forgetStored(sb.share);
    await expect(encryptPlainFolders(sb.share)).rejects.toMatchObject({
      reason: 'needs-passphrase',
    });
    await setShare('disabling');
    await expect(encryptPlainFolders(sb.share)).rejects.toMatchObject({
      reason: 'change-in-progress',
    });
    await setShare('off');
    await expect(encryptPlainFolders(sb.share)).rejects.toThrow(/not on/);
    expect(await listPlainFolders(sb.share)).toEqual([]);
    expect(await readText(at('billing/secrets/.env'))).toBe('PLAIN=1\n');
  });
});

describe('unlockShare and acknowledgePlain', () => {
  it.each([{ passphrase: PASSPHRASE }, recovery])('stores the key for this PC', async (secret) => {
    await setShare('on');
    await forgetStored(sb.share);
    await unlockShare(sb.share, secret);

    expect(await loadStored(sb.share)).toEqual({
      lastState: 'on',
      passphraseVersion: 1,
      keys: new Map([[KEY_ID, key]]),
    });
  });

  it('stores nothing for a wrong secret or a missing key file', async () => {
    await expect(unlockShare(sb.share, recovery)).rejects.toMatchObject({
      reason: 'key-file-missing',
    });
    await setShare('on');
    await forgetStored(sb.share);
    await expect(unlockShare(sb.share, { recoveryKey: newRecoveryKey() })).rejects.toThrow(/Wrong/);
    expect(await loadStored(sb.share)).toBeNull();
  });

  it('accepts plain text only when encryption was turned off on purpose', async () => {
    await put('billing/project.json', '{}');
    await setShare('off');
    await saveLastState(sb.share, 'on');
    const write = async () =>
      (await openShareStore(sb.share, at('billing'))).write('.env', Buffer.from('A=1\n'));
    await expect(write()).rejects.toMatchObject({ reason: 'confirm-plain' });
    await acknowledgePlain(sb.share);
    await write();

    await setShare('on');
    await expect(acknowledgePlain(sb.share)).rejects.toThrow(/not off/);
    await fsp.rm(at(KEY_FILE));
    await expect(acknowledgePlain(sb.share)).rejects.toMatchObject({ reason: 'key-file-missing' });
    expect((await loadStored(sb.share))?.lastState).toBe('on');
  });
});
