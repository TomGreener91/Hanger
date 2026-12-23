import { AsyncLocalStorage } from 'async_hooks';
import fs from 'fs';
import path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareState } from '../../src/types';
import { safeStorage, userDataDir } from '../__mocks__/electron';
import {
  createSandbox,
  disposeSandbox,
  exists,
  OTHER_PROJECT_ID,
  PROJECT_ID,
  projectEntry,
  readText,
  registerProject,
  removeUserData,
  type Sandbox,
  writeText,
} from '../test/sandbox';
import {
  acknowledgePlain,
  changePassphrase,
  disableEncryption,
  enableEncryption,
  encryptPlainFolders,
  getEncryptionStatus,
  listPlainFolders,
  resumeChange,
  rotateKey,
  unlockShare,
} from './encryptionAdmin';
import {
  KEY_FILE,
  type KeyFile,
  readKeyFile,
  unlockKeys,
  type WrappedKey,
  writeKeyFile,
} from './keyFile';
import { forgetStored, loadStored, saveLastState, saveStored } from './keyStore';
import { saveConfig } from './projects';
import { scanProject, syncProjectFile } from './secretsSync';
import { openShareStore, PLACEHOLDER, ShareLockedError } from './shareStore';
import {
  decryptBytes,
  encryptBytes,
  isEncrypted,
  keyIdOf,
  newDataKey,
  newKeyId,
  newRecoveryKey,
  recoveryKeyBytes,
  wrapWithKey,
  wrapWithPassphrase,
} from './vaultCrypto';

vi.mock('./vaultCrypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./vaultCrypto')>();
  return { ...actual, newKeyId: vi.fn(actual.newKeyId) };
});

const fsp = fs.promises;
const PASSPHRASE = 'correct horse battery';
const NEXT_PASSPHRASE = 'another horse battery';
const KEY_ID = '0a1b2c3d';
/** The least that marks a folder as Hangar's, as Track file writes it when nothing else is there. */
const PROJECT_JSON = '{"trackedProjectSecrets":[]}';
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

/** Refuse every rename onto a file already on the share, as some SMB shares do. */
function denyReplacing(): void {
  const real = fsp.rename;
  vi.spyOn(fsp, 'rename').mockImplementation((from, to) =>
    String(to).startsWith(sb.share) && fs.existsSync(to)
      ? Promise.reject(denied())
      : real(from, to),
  );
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
  await put('billing/project.json', PROJECT_JSON);
  for (const [rel, text] of Object.entries(SEEDED)) await put(rel, text);
}

/** The same files as `seed`, already encrypted. */
async function seedEncrypted(): Promise<void> {
  await put('billing/project.json', PROJECT_JSON);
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
    await put('other/project.json', PROJECT_JSON);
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

  it.each([
    ['Nx', JSON.stringify({ name: 'website', $schema: 'x', targets: {} })],
    ['empty', '{}'],
    ['non-object', '[]'],
  ])("does not take another team's %s project.json for Hangar's", async (_, content) => {
    await seed();
    await put('website/project.json', content);
    await put('website/secrets/their.key', 'THEIRS');
    await put('nosecrets/project.json', content);

    expect(await enable()).toEqual({ success: true, failures: [], skipped: ['website'] });
    expect((await fsp.readdir(at('website'))).sort()).toEqual(['project.json', 'secrets']);
    expect(await readText(at('website/secrets/their.key'))).toBe('THEIRS');
    expect(await fsp.readdir(at('nosecrets'))).toEqual(['project.json']);
  });

  it('knows an unregistered project by the project.json Hangar writes', async () => {
    await registerProject(sb);
    await put('billing/secrets/.env', 'A=1\n');
    await fsp.rm(at('projects.json'));

    expect(await enable()).toEqual({ success: true, failures: [], skipped: [] });
    expect(await exists(at('billing/vault/.env'))).toBe(true);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['damaged', () => put('odd/project.json', '{"id":')],
    [
      'unreadable',
      async () => {
        await put('odd/project.json', PROJECT_JSON);
        const real = fsp.readFile;
        vi.spyOn(fsp, 'readFile').mockImplementation((...args: Parameters<typeof real>) =>
          args[0] === at('odd/project.json') ? Promise.reject(denied()) : real(...args),
        );
      },
    ],
  ])('reports project.json that is %s instead of guessing whose it is', async (_, prepare) => {
    await seed();
    await put('odd/secrets/.env', 'O=1\n');
    await prepare();
    const result = await enable();
    vi.restoreAllMocks();

    expect(result.success).toBe(false);
    expect(result.failures).toMatchObject([
      { path: 'odd', error: expect.stringContaining('project.json') as string },
    ]);
    expect(await exists(at(KEY_FILE))).toBe(false);
    expect(await readText(at('odd/secrets/.env'))).toBe('O=1\n');
  });

  it('covers a registered project that lost its project.json', async () => {
    await put('projects.json', JSON.stringify({ projects: [{ id: 'x', remoteFolder: 'Legacy' }] }));
    await put('legacy/secrets/.env', 'A=1\n');
    await enable();

    expect(await exists(at('legacy/vault/.env'))).toBe(true);
    expect(await readText(at('legacy/secrets'))).toBe(PLACEHOLDER);
  });

  it('gives a project without any secrets a vault and the placeholder', async () => {
    await put('empty/project.json', PROJECT_JSON);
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
      started: true,
      failures: [
        {
          path: path.join('billing', 'secrets', '.env'),
          error: expect.stringMatching(
            /^EPERM: in use\. Close .* resume .* can modify it$/,
          ) as string,
        },
      ],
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

    // The other PC finished the same change, so the key this one holds is the one in use
    expect(await resumeChange(sb.share, recovery)).toMatchObject({
      success: false,
      started: true,
      error: expect.stringMatching(/another PC/) as string,
    });
    vi.restoreAllMocks();
    expect(await fsp.readFile(at('billing/vault/.env'))).toEqual(before);
    expect(await exists(at('billing/vault/.history'))).toBe(true);
    expect([...(await readableSecrets()).keys()].filter((rel) => /conflict/.test(rel))).toEqual([]);
  });

  it('follows a project moved to the trash meanwhile', async () => {
    await seed();
    await put('alpha/project.json', PROJECT_JSON);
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
    await setShare('disabling');
    const result = await resumeChange(sb.share, recovery);

    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].path).toContain('.env.bad');
    const file = await readKeyFile(sb.share);
    expect(file).toMatchObject({ state: 'disabling', activeKeyId: KEY_ID });
    expect(await exists(at('billing/vault/.env.bad'))).toBe(true);
  });

  it.each<[string, string, () => Buffer]>([
    ['is damaged', 'vault', () => seal('B=1\n').subarray(0, -3)],
    ['needs an earlier key', 'vault', () => encryptBytes(Buffer.from('B'), key, '4e5f6a7b')],
    [
      'was moved and needs an earlier key',
      'secrets',
      () => encryptBytes(Buffer.from('B'), key, '4e5f6a7b'),
    ],
  ])('does not lock the share when a file %s', async (_, folder, data) => {
    await seedEncrypted();
    await put('moved/project.json', PROJECT_JSON);
    await put(`moved/${folder}/.env.bad`, data());
    await setShare('on');
    const file = (await readKeyFile(sb.share))!;
    await writeKeyFile(sb.share, { ...file, keys: { ...file.keys, '4e5f6a7b': wrapped } });
    const before = await shareFiles();
    const result = await disableEncryption(sb.share, recovery);

    expect(result.success).toBe(false);
    expect(result.failures).toMatchObject([{ path: path.join('moved', folder, '.env.bad') }]);
    expect(await stateNow()).toBe('on');
    expect(await shareFiles()).toEqual(before);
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

describe('copies left by replacing the key, when turning encryption off', () => {
  const COPY = 'billing/vault/.~rekey-.env.tmp';
  const vaultFile = () => at('billing/vault/.env');
  beforeEach(seedEncrypted);

  it.each<[string, () => Promise<void>]>([
    ['missing', () => fsp.rename(vaultFile(), at(COPY))],
    [
      'cut off',
      async () => {
        await fsp.rename(vaultFile(), at(COPY));
        await put('billing/vault/.env', seal('A=1\n').subarray(0, -5));
      },
    ],
  ])('restores a file that is %s from its copy', async (state, prepare) => {
    await prepare();
    // A damaged file is refused beforehand, so only a change already started can meet one
    await setShare(state === 'missing' ? 'on' : 'disabling');
    const run = state === 'missing' ? disableEncryption : resumeChange;

    expect(await run(sb.share, recovery)).toEqual({ success: true, failures: [], skipped: [] });
    expect(await readText(at('billing/secrets/.env'))).toBe('A=1\n');
    expect((await fsp.stat(at('billing/secrets/.env'))).mtimeMs).toBe(OLD.getTime());
    expect(await exists(at('billing/vault'))).toBe(false);
  });

  it('refuses beforehand when a lone copy does not open', async () => {
    await fsp.rm(vaultFile());
    await put(COPY, seal('A=1\n').subarray(0, -3));
    await setShare('on');
    const before = await shareFiles();

    expect((await disableEncryption(sb.share, recovery)).failures).toMatchObject([
      { path: path.join('billing', 'vault', '.~rekey-.env.tmp') },
    ]);
    expect(await stateNow()).toBe('on');
    expect(await shareFiles()).toEqual(before);
  });

  it('keeps a lone copy it cannot open once started', async () => {
    await fsp.rm(vaultFile());
    await put(COPY, seal('A=1\n').subarray(0, -3));
    await setShare('disabling');

    expect((await resumeChange(sb.share, recovery)).success).toBe(false);
    expect(await exists(at(COPY))).toBe(true);
    expect(await stateNow()).toBe('disabling');
  });

  it('drops a copy whose file is whole', async () => {
    await put(COPY, seal('STALE=1\n'));
    await setShare('on');

    expect((await disableEncryption(sb.share, recovery)).success).toBe(true);
    expect(await readText(at('billing/secrets/.env'))).toBe('A=1\n');
  });
});

describe('starting again after the key is lost', () => {
  it.each(['the key file is lost', 'both secrets are lost'])(
    'works as the README says when %s',
    async (lost) => {
      const config = await registerProject(sb);
      await writeText(sb.local('.env'), 'A=1\n');
      await syncProjectFile(PROJECT_ID, '.env', 'push');
      await fsp.mkdir(at('.trash'));
      await put('.trash/gone/secrets/.env', 'GONE=1\n');
      await enable();
      if (lost === 'the key file is lost') await fsp.rm(at(KEY_FILE));

      // Step 1: this PC still has the key, so it can pull
      await fsp.rm(sb.local('.env'));
      expect(await syncProjectFile(PROJECT_ID, '.env', 'pull')).toMatchObject({ success: true });
      expect(await readText(sb.local('.env'))).toBe('A=1\n');

      // Step 2: vaults and key file off the share
      const away = path.join(sb.root, 'away');
      await fsp.mkdir(away);
      await fsp.rename(at('billing/vault'), path.join(away, 'billing'));
      await fsp.rename(at('.trash/gone/vault'), path.join(away, 'gone'));
      await fsp.rm(at(KEY_FILE), { force: true });
      expect((await getEncryptionStatus(sb.share)).blocked).toBe('key-file-missing');

      // Step 3: this share's entry out of share-keys.json
      const storeFile = path.join(userDataDir, 'share-keys.json');
      const store = JSON.parse(await readText(storeFile)) as Record<string, unknown>;
      expect(Object.keys(store)).toEqual([sb.share.toLowerCase()]);
      delete store[sb.share.toLowerCase()];
      await writeText(storeFile, JSON.stringify(store));
      expect(await getEncryptionStatus(sb.share)).toEqual({
        state: 'off',
        blocked: null,
        plainFolders: [],
      });

      // Step 4: turn it on with new secrets, then push
      const again = await enableEncryption(sb.share, NEXT_PASSPHRASE, newRecoveryKey());
      expect(again).toEqual({ success: true, failures: [], skipped: [] });
      expect(await syncProjectFile(PROJECT_ID, '.env', 'push')).toMatchObject({ success: true });
      const shared = await openShareStore(sb.share, at(config.projects[0].remoteFolder!));
      expect((await shared.read('.env'))?.data.toString()).toBe('A=1\n');
      expect(isEncrypted(await fsp.readFile(at('billing/vault/.env')))).toBe(true);
    },
  );

  it('can go on without encryption once the placeholder is deleted too', async () => {
    await registerProject(sb);
    await writeText(sb.local('.env'), 'A=1\n');
    await enable();
    await fsp.rm(at('billing/vault'), { recursive: true });
    await fsp.rm(at(KEY_FILE));
    await forgetStored(sb.share);
    await fsp.rm(at('billing/secrets'));

    expect(await syncProjectFile(PROJECT_ID, '.env', 'push')).toMatchObject({ success: true });
    expect(await readText(at('billing/secrets/.env'))).toBe('A=1\n');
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

describe('a project folder whose secrets cannot be opened', () => {
  it.each(['vault', 'secrets'])(
    'is a failure when %s is refused but project.json is readable',
    async (folder) => {
      await seedEncrypted();
      await put('unlisted/project.json', PROJECT_JSON);
      await put('unlisted/vault/.env', seal('U=1\n'));
      await setShare('on');
      denyStat(`unlisted/${folder}`);

      const result = await disableEncryption(sb.share, recovery);
      vi.restoreAllMocks();
      expect(result).toMatchObject({ success: false, skipped: [] });
      expect(result.failures[0].path).toContain('unlisted');
      expect(await stateNow()).toBe('on');
    },
  );
});

describe('plain folders on an encrypted share', () => {
  beforeEach(async () => {
    await put('billing/project.json', PROJECT_JSON);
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

  it('does not unlock while this PC is changing encryption', async () => {
    await put('billing/project.json', PROJECT_JSON);
    await setShare('on');
    const change = disableEncryption(sb.share, recovery);
    await expect(unlockShare(sb.share, recovery)).rejects.toThrow(/already being changed/);
    expect((await change).success).toBe(true);
  });

  it('accepts plain text only when encryption was turned off on purpose', async () => {
    await put('billing/project.json', PROJECT_JSON);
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

describe('whether a failed change was started', () => {
  const keyFile = () => at(KEY_FILE);

  /** Run something right after this PC's key file is first written. */
  function afterKeyFile(then: () => Promise<void>): void {
    const real = fsp.writeFile;
    vi.spyOn(fsp, 'writeFile').mockImplementation(async (file, ...rest) => {
      await real(file, ...rest);
      if (file !== keyFile()) return;
      vi.restoreAllMocks();
      await then();
    });
  }

  it('leaves it out when the change was refused', async () => {
    await put('billing/project.json', PROJECT_JSON);
    await put('billing/secrets/.env', encryptBytes(Buffer.from('X'), key, 'ffffffff'));
    const result = await enable();
    expect(result.success).toBe(false);
    expect(result).not.toHaveProperty('started');
    expect(await stateNow()).toBeUndefined();
  });

  it('says so when an error follows the key file, whose secrets are then in use', async () => {
    await put('billing/project.json', PROJECT_JSON);
    afterKeyFile(() => {
      safeStorage.encryptString.mockImplementationOnce(() => {
        throw new Error('store failed');
      });
      return Promise.resolve();
    });
    const result = await enable();
    vi.restoreAllMocks();
    expect(result).toMatchObject({ success: false, started: true, error: 'store failed' });
    expect(await resumeChange(sb.share, { passphrase: PASSPHRASE })).toEqual({
      success: true,
      failures: [],
      skipped: [],
    });
  });

  it("is replaced when another PC's change that began at the same time was kept", async () => {
    await put('billing/project.json', PROJECT_JSON);
    afterKeyFile(async () => {
      const file = JSON.parse(await readText(keyFile())) as KeyFile;
      const other = { ...file, activeKeyId: KEY_ID, keys: { [KEY_ID]: wrapped } };
      await fsp.writeFile(keyFile(), JSON.stringify(other));
    });
    expect(await enable()).toMatchObject({
      success: false,
      started: 'replaced',
      error: expect.stringMatching(/another PC/) as string,
    });
    expect((await readKeyFile(sb.share))?.activeKeyId).toBe(KEY_ID);
  });

  it('is unknown when the key file cannot be read back', async () => {
    await put('billing/project.json', PROJECT_JSON);
    afterKeyFile(() => fsp.writeFile(keyFile(), 'cut off'));
    expect(await enable()).toMatchObject({ success: false, started: 'unknown' });
  });
});

it('stops older versions writing plain text in a project registered during a change', async () => {
  await registerProject(sb);
  await enable();
  await writeKeyFile(sb.share, { ...(await readKeyFile(sb.share))!, state: 'enabling' });
  const repo = path.join(sb.root, 'repo2');
  await writeText(path.join(repo, '.env'), 'B=1\n');
  const two = { id: OTHER_PROJECT_ID, name: 'Two', localPath: repo, remoteFolder: 'two' };
  const saved = await saveConfig({
    globalNetworkRoot: sb.share,
    projects: [projectEntry(sb), two],
  });
  expect(saved.shareError).toMatch(/being changed/);
  expect((await resumeChange(sb.share, recovery)).success).toBe(true);

  expect(await syncProjectFile(OTHER_PROJECT_ID, '.env', 'push')).toMatchObject({ success: true });

  expect(await readText(at('two/secrets'))).toBe(PLACEHOLDER);
  expect(isEncrypted(await fsp.readFile(at('two/vault/.env')))).toBe(true);
});

describe('getEncryptionStatus', () => {
  it('still gives the state when the share cannot be searched for plain folders', async () => {
    await setShare('on');
    vi.spyOn(fsp, 'readdir').mockRejectedValue(new Error('EBUSY: resource busy'));

    expect(await getEncryptionStatus(sb.share)).toEqual({
      state: 'on',
      blocked: null,
      plainFolders: [],
      plainFoldersError: expect.stringContaining('EBUSY') as string,
    });
  });
});

describe('changePassphrase', () => {
  beforeEach(async () => {
    await seedEncrypted();
    await setShare('on');
  });

  it.each([{ passphrase: PASSPHRASE }, recovery])(
    'replaces only the passphrase, given either secret',
    async (secret) => {
      const before = await shareFiles();
      await changePassphrase(sb.share, secret, NEXT_PASSPHRASE);

      expect(await shareFiles()).toEqual(before);
      const file = (await readKeyFile(sb.share))!;
      expect(file).toMatchObject({ state: 'on', passphraseVersion: 2, activeKeyId: KEY_ID });
      await expect(unlockKeys(file, { passphrase: PASSPHRASE })).rejects.toThrow(/Wrong/);
      const keys = new Map([[KEY_ID, key]]);
      expect(await unlockKeys(file, { passphrase: NEXT_PASSPHRASE })).toEqual(keys);
      expect(await unlockKeys(file, recovery)).toEqual(keys);
      expect(await exists(at(`${KEY_FILE}.bak`))).toBe(false);
      const store = await openShareStore(sb.share, at('billing'));
      expect((await store.read('.env'))?.data.toString()).toBe('A=1\n');
    },
  );

  it('makes other PCs ask for the new passphrase', async () => {
    const otherPc = (await loadStored(sb.share))!;
    await changePassphrase(sb.share, recovery, NEXT_PASSPHRASE);
    await saveStored(sb.share, otherPc);

    const open = () => openShareStore(sb.share, at('billing'));
    await expect(open()).rejects.toMatchObject({ reason: 'needs-passphrase' });
    await unlockShare(sb.share, { passphrase: NEXT_PASSPHRASE });
    expect((await (await open()).read('.env'))?.data.toString()).toBe('A=1\n');
  });

  it('keeps earlier keys and never lowers the version', async () => {
    const file = (await readKeyFile(sb.share))!;
    await writeKeyFile(sb.share, { ...file, keys: { ...file.keys, '4e5f6a7b': wrapped } });
    await saveStored(sb.share, { lastState: 'on', passphraseVersion: 6, keys: new Map() });
    await changePassphrase(sb.share, recovery, NEXT_PASSPHRASE);

    const after = await readKeyFile(sb.share);
    expect(after?.passphraseVersion).toBe(7);
    expect(after?.keys['4e5f6a7b']).toEqual(wrapped);
  });

  it('changes nothing for a wrong secret, a short passphrase or an unsettled share', async () => {
    const before = await readText(at(KEY_FILE));
    const wrong = { passphrase: 'wrong horse battery' };
    await expect(changePassphrase(sb.share, wrong, NEXT_PASSPHRASE)).rejects.toThrow(/Wrong/);
    await expect(changePassphrase(sb.share, recovery, 'short')).rejects.toThrow(/12/);
    expect(await readText(at(KEY_FILE))).toBe(before);
    await setShare('disabling');
    await expect(changePassphrase(sb.share, recovery, NEXT_PASSPHRASE)).rejects.toMatchObject({
      reason: 'change-in-progress',
    });
  });

  it('does not undo a passphrase change made meanwhile on another PC', async () => {
    const file = (await readKeyFile(sb.share))!;
    const real = fsp.readFile;
    vi.spyOn(fsp, 'readFile').mockImplementationOnce(async (...args) => {
      const data = await real(...args);
      await fsp.writeFile(at(KEY_FILE), JSON.stringify({ ...file, passphraseVersion: 2 }));
      return data;
    });

    await expect(changePassphrase(sb.share, recovery, NEXT_PASSPHRASE)).rejects.toMatchObject({
      reason: 'needs-passphrase',
    });
    expect((await readKeyFile(sb.share))?.keys).toEqual(file.keys);
  });
});

describe('rotateKey', () => {
  const NEXT_ID = '4e5f6a7b';
  const nextKey = newDataKey();
  const nextRecoveryKey = newRecoveryKey();
  const nextRecovery = { recoveryKey: nextRecoveryKey };
  const bothKeys = new Map([
    [KEY_ID, key],
    [NEXT_ID, nextKey],
  ]);
  const DONE = { success: true, failures: [], skipped: [] };
  const COPY = 'billing/vault/.~rekey-.env.tmp';
  let nextWrapped: WrappedKey;

  beforeAll(async () => {
    nextWrapped = {
      passphrase: await wrapWithPassphrase(nextKey, NEXT_PASSPHRASE),
      recovery: wrapWithKey(nextKey, recoveryKeyBytes(nextRecoveryKey)),
    };
  });
  beforeEach(seedEncrypted);

  const rotate = () =>
    rotateKey(sb.share, { passphrase: PASSPHRASE }, NEXT_PASSPHRASE, nextRecoveryKey);
  const resume = () => resumeChange(sb.share, nextRecovery);
  const sealNext = (text: string) => encryptBytes(Buffer.from(text), nextKey, NEXT_ID);

  /** Put the share partway through a rotation that has not touched any file. */
  const setRotating = () =>
    writeKeyFile(sb.share, {
      version: 1,
      state: 'rotating',
      passphraseVersion: 2,
      activeKeyId: NEXT_ID,
      keys: { [KEY_ID]: wrapped, [NEXT_ID]: nextWrapped },
      previous: { ...wrapWithKey(key, nextKey), keyId: KEY_ID },
    });

  /** Every seeded file is whole, has its old modified time and needs the new key; nothing is left over. */
  async function expectRotated(): Promise<void> {
    const files = await shareFiles();
    for (const [rel, text] of Object.entries(SEEDED)) {
      const file = files.get(rel.replace('/secrets/', '/vault/'))!;
      expect(keyIdOf(file.data)).toBe(NEXT_ID);
      expect(decryptBytes(file.data, () => nextKey).toString()).toBe(text);
      expect(file.mtimeMs).toBe(OLD.getTime());
    }
    expect([...files.keys()].filter((rel) => rel.includes('/.~'))).toEqual([]);
    const { state, previous, keys } = (await readKeyFile(sb.share))!;
    expect({ state, previous }).toEqual({ state: 'on', previous: undefined });
    expect(keys).toEqual({ [KEY_ID]: wrapped, [NEXT_ID]: nextWrapped });
  }

  /** Copies of the old bytes of `billing/vault/.env`, whichever PC made them. */
  const copiesOfEnv = async () =>
    (await fsp.readdir(at('billing/vault')))
      .filter((name) => /^\.~rekey-.*\.env\.tmp$/.test(name))
      .map((name) => at(`billing/vault/${name}`));

  it('re-encrypts every file so the old secrets no longer open them', async () => {
    await setShare('on');
    const progress: [number, number][] = [];
    const result = await rotateKey(sb.share, recovery, NEXT_PASSPHRASE, nextRecoveryKey, (p) =>
      progress.push([p.done, p.total]),
    );

    expect(result).toEqual(DONE);
    expect([progress.at(0), progress.at(-1)]).toEqual([
      [0, 5],
      [5, 5],
    ]);
    const file = (await readKeyFile(sb.share))!;
    expect(file).toMatchObject({ state: 'on', passphraseVersion: 2 });
    expect(file.previous).toBeUndefined();
    expect(file.change).toBeUndefined();
    expect(file.keys[KEY_ID]).toEqual(wrapped);
    await expect(unlockKeys(file, { passphrase: PASSPHRASE })).rejects.toThrow(/Wrong/);
    await expect(unlockKeys(file, recovery)).rejects.toThrow(/Wrong/);
    const keys = await unlockKeys(file, { passphrase: NEXT_PASSPHRASE });
    expect(await unlockKeys(file, nextRecovery)).toEqual(keys);
    expect([...keys.keys()]).toEqual([file.activeKeyId]);

    const files = await shareFiles();
    for (const [rel, text] of Object.entries(SEEDED)) {
      const { data, mtimeMs } = files.get(rel.replace('/secrets/', '/vault/'))!;
      expect(keyIdOf(data)).toBe(file.activeKeyId);
      expect(decryptBytes(data, (id) => keys.get(id)).toString()).toBe(text);
      expect(mtimeMs).toBe(OLD.getTime());
    }
    expect([...files.keys()].filter((rel) => rel.includes('.~'))).toEqual([]);
    const store = await openShareStore(sb.share, at('billing'));
    expect((await store.read('.env'))?.data.toString()).toBe('A=1\n');
  });

  it('can be finished by another PC with only the new passphrase', async () => {
    await setShare('on');
    const real = fsp.rename;
    vi.spyOn(fsp, 'rename').mockImplementation((from, to) =>
      /[\\/]vault[\\/]/.test(String(to)) ? Promise.reject(new Error('share lost')) : real(from, to),
    );
    expect((await rotate()).success).toBe(false);
    vi.restoreAllMocks();
    expect(await stateNow()).toBe('rotating');
    await forgetStored(sb.share);

    expect(await resumeChange(sb.share, { passphrase: NEXT_PASSPHRASE })).toEqual(DONE);
    const { activeKeyId } = (await readKeyFile(sb.share))!;
    for (const rel of seededIds()) {
      const file = await fsp.readFile(at(rel.replace('/secrets/', '/vault/')));
      expect(keyIdOf(file)).toBe(activeKeyId);
    }
    const store = await openShareStore(sb.share, at('billing'));
    expect((await store.read('.env'))?.data.toString()).toBe('A=1\n');
  });

  it('refuses the current passphrase or recovery key as the new one', async () => {
    await setShare('on');
    const before = await readText(at(KEY_FILE));
    const attempts: [string, string, RegExp][] = [
      [` ${PASSPHRASE} `, nextRecoveryKey, /different/],
      [NEXT_PASSPHRASE, recoveryKey.toLowerCase(), /different/],
      ['short', nextRecoveryKey, /12/],
      [NEXT_PASSPHRASE, 'nope', /recovery key/],
    ];
    for (const [next, nextRecover, message] of attempts) {
      await expect(rotateKey(sb.share, recovery, next, nextRecover)).rejects.toThrow(message);
    }
    expect(await readText(at(KEY_FILE))).toBe(before);
  });

  it.each<[string, () => Buffer]>([
    ['damaged', () => seal('B=1\n').subarray(0, -3)],
    ['plain', () => Buffer.from('B=1\n')],
    ['encrypted with an unknown key', () => encryptBytes(Buffer.from('B'), key, 'ffffffff')],
  ])('does not lock the share when a vault file is %s', async (_, data) => {
    const bad = data();
    await put('billing/vault/.env.bad', bad);
    await setShare('on');
    const before = await shareFiles();
    const result = await rotate();

    expect(result.success).toBe(false);
    expect(result.failures).toMatchObject([{ path: path.join('billing', 'vault', '.env.bad') }]);
    expect(await stateNow()).toBe('on');
    expect(await shareFiles()).toEqual(before);
  });

  it.each<[string, () => Promise<void>, string[]]>([
    ['missing', () => fsp.rm(at('billing/vault/.env')), ['.~rekey-.env.tmp']],
    ['damaged', () => put('billing/vault/.env', ''), ['.env', '.~rekey-.env.tmp']],
    ['readable', () => Promise.resolve(), []],
  ])('reports a copy it cannot open only if its file is %s', async (state, prepare, names) => {
    await put(COPY, seal('A=1\n').subarray(0, -3));
    await prepare();
    await setShare('on');
    const result = await rotate();

    expect(result.success).toBe(state === 'readable');
    const paths = names.map((name) => path.join('billing', 'vault', name));
    expect(result.failures.map((failure) => failure.path).sort()).toEqual(paths.sort());
    expect(await stateNow()).toBe('on');
  });

  it('leaves no copy behind once another PC has taken over', async () => {
    await setRotating();
    const real = fsp.readFile;
    vi.spyOn(fsp, 'readFile').mockImplementation(async (...args: Parameters<typeof real>) => {
      const data = await real(...args);
      if (args[0] === at('billing/vault/.env')) {
        const file = JSON.parse(String(await real(at(KEY_FILE)))) as KeyFile;
        await fsp.writeFile(at(KEY_FILE), JSON.stringify({ ...file, state: 'on' }));
      }
      return data;
    });

    expect(await resume()).toMatchObject({ success: false, started: true });
    vi.restoreAllMocks();
    expect([...(await shareFiles()).keys()].filter((rel) => rel.includes('/.~'))).toEqual([]);
  });

  it('never reuses the ID of a key already in the key file', async () => {
    await setShare('on');
    vi.mocked(newKeyId).mockReturnValueOnce(KEY_ID);
    expect(await rotate()).toEqual(DONE);
    const rotated = (await readKeyFile(sb.share))!;
    expect(rotated.keys[KEY_ID]).toEqual(wrapped);
    expect(rotated.activeKeyId).not.toBe(KEY_ID);

    await disableEncryption(sb.share, nextRecovery);
    vi.mocked(newKeyId).mockReturnValueOnce(KEY_ID).mockReturnValueOnce(rotated.activeKeyId);
    expect((await enable()).success).toBe(true);
    const enabled = (await readKeyFile(sb.share))!;
    expect(enabled.keys).toMatchObject(rotated.keys);
    expect(Object.keys(enabled.keys)).toHaveLength(3);
  });

  it('covers encrypted files outside known vaults and leaves plain ones alone', async () => {
    await fsp.rm(at('billing/secrets'));
    await put('billing/secrets/moved.env', seal('MOVED=1\n'));
    await put('billing/secrets/plain.env', 'PLAIN=1\n');
    await put('unknown/vault/.env', seal('U=1\n'));
    await put('marketing/secrets/plan.txt', 'plan');
    await setRotating();

    expect(await resume()).toEqual(DONE);
    for (const rel of ['billing/secrets/moved.env', 'unknown/vault/.env']) {
      expect(keyIdOf(await fsp.readFile(at(rel)))).toBe(NEXT_ID);
    }
    expect(await readText(at('billing/secrets/plain.env'))).toBe('PLAIN=1\n');
    expect(await readText(at('marketing/secrets/plan.txt'))).toBe('plan');
  });

  it('resumes with only the new passphrase after stopping at each file', async () => {
    for (let nth = 1; nth <= seededIds().length; nth++) {
      await seedEncrypted();
      await setRotating();
      const real = fsp.rename;
      let renames = 0;
      vi.spyOn(fsp, 'rename').mockImplementation((from, to) =>
        /[\\/]vault[\\/]/.test(String(to)) && ++renames >= nth
          ? Promise.reject(new Error('share lost'))
          : real(from, to),
      );
      expect((await resume()).success).toBe(false);
      vi.restoreAllMocks();
      expect(await stateNow()).toBe('rotating');

      const old = { passphrase: PASSPHRASE };
      await expect(resumeChange(sb.share, old)).rejects.toThrow(/Wrong passphrase/);
      expect(await resumeChange(sb.share, { passphrase: NEXT_PASSPHRASE })).toEqual(DONE);
      await expectRotated();
      await fsp.rm(sb.share, { recursive: true });
      await fsp.mkdir(sb.share);
    }
  }, 60_000);

  it('survives stopping dead at any step', async () => {
    const steps = ['writeFile', 'rename', 'rm', 'mkdir', 'utimes'] as const;
    let completed = false;
    for (let limit = 0; !completed; limit++) {
      await seedEncrypted();
      await setRotating();
      let used = 0;
      for (const step of steps) {
        const real = fsp[step] as (...args: unknown[]) => Promise<unknown>;
        vi.spyOn(fsp, step as 'rm').mockImplementation(((...args: unknown[]) => {
          if (!String(args[0]).startsWith(sb.share)) return real(...args);
          return used++ < limit ? real(...args) : Promise.reject(new Error('share lost'));
        }) as typeof fsp.rm);
      }
      completed = await resume().then(
        (result) => result.success,
        () => false,
      );
      vi.restoreAllMocks();

      const during = await shareFiles();
      for (const [rel, text] of Object.entries(SEEDED)) {
        const { data } = during.get(rel.replace('/secrets/', '/vault/'))!;
        expect(decryptBytes(data, (id) => bothKeys.get(id)).toString()).toBe(text);
      }
      if ((await stateNow()) === 'rotating') expect(await resume()).toEqual(DONE);
      await expectRotated();
      await fsp.rm(sb.share, { recursive: true });
      await fsp.mkdir(sb.share);
    }
  }, 120_000);

  it.each<[string, () => Promise<void>]>([
    ['cut off', () => put('billing/vault/.env', sealNext('A=1\n').subarray(0, -5), NEWER)],
    ['cut off in its header', () => put('billing/vault/.env', sealNext('A=1\n').subarray(0, 20))],
    ['empty', () => put('billing/vault/.env', '', NEWER)],
    ['missing', () => fsp.rm(at('billing/vault/.env'))],
  ])('recovers a file that is %s from its copy', async (_, damage) => {
    await put(COPY, seal('A=1\n'));
    await damage();
    await setRotating();

    expect(await resume()).toEqual(DONE);
    await expectRotated();
  });

  it('never restores a copy over something else put there by hand', async () => {
    await put(COPY, seal('A=1\n'));
    await put('billing/vault/.env', 'MINE=1\n');
    await setRotating();

    expect((await resume()).success).toBe(false);
    expect(await readText(at('billing/vault/.env'))).toBe('MINE=1\n');
    await fsp.rm(at('billing/vault/.env'));
    expect(await resume()).toEqual(DONE);
    await expectRotated();
  });

  it('ignores a copy that was itself cut off or already replaced', async () => {
    await put(COPY, seal('A=1\n').subarray(0, 30));
    await put('billing/vault/apps/web/.~rekey-.env.tmp', seal('STALE=1\n'));
    await put('billing/vault/apps/web/.env', sealNext('A=1\nWEB=2\n'));
    await setRotating();

    expect(await resume()).toEqual(DONE);
    await expectRotated();
  });

  it('keeps the old bytes until the new file has been read back', async () => {
    await setRotating();
    const target = at('billing/vault/.env');
    const real = fsp.rename;
    vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      await real(from, to);
      if (to === target) await fsp.truncate(target, 40);
    });
    const result = await resume();
    vi.restoreAllMocks();

    expect(result.failures).toMatchObject([{ path: path.join('billing', 'vault', '.env') }]);
    const [copy] = await copiesOfEnv();
    expect(decryptBytes(await fsp.readFile(copy), () => key).toString()).toBe('A=1\n');
    expect(await resume()).toEqual(DONE);
    await expectRotated();
  });

  it('does not overwrite a version saved while its file was being converted', async () => {
    await setRotating();
    const target = at('billing/vault/.env');
    const real = fsp.utimes;
    vi.spyOn(fsp, 'utimes').mockImplementation(async (file, atime, mtime) => {
      await real(file, atime, mtime);
      if (/\.~\.env\./.test(String(file)) && path.dirname(String(file)) === path.dirname(target)) {
        await fsp.writeFile(target, seal('NEW=1\n'));
      }
    });
    const result = await resume();
    vi.restoreAllMocks();

    expect(result.failures).toMatchObject([{ path: path.join('billing', 'vault', '.env') }]);
    expect(await resume()).toEqual(DONE);
    expect(decryptBytes(await fsp.readFile(target), () => nextKey).toString()).toBe('NEW=1\n');
  });

  it('picks up a file saved with the old key after its folder was done', async () => {
    await setRotating();
    const real = fsp.rename;
    vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      await real(from, to);
      if (String(to).includes('gone_2024')) {
        await fsp.writeFile(at('billing/vault/.env.late'), seal('LATE=1\n'));
      }
    });
    expect(await resume()).toEqual(DONE);
    vi.restoreAllMocks();
    expect(keyIdOf(await fsp.readFile(at('billing/vault/.env.late')))).toBe(NEXT_ID);
  });

  describe('on a share that denies renaming over an existing file', () => {
    beforeEach(() => denyReplacing());

    it('replaces the key by writing in place', async () => {
      await setShare('on');
      expect(await rotate()).toEqual(DONE);
      const { activeKeyId } = (await readKeyFile(sb.share))!;
      const files = await shareFiles();
      for (const rel of seededIds()) {
        const file = files.get(rel.replace('/secrets/', '/vault/'))!;
        expect(keyIdOf(file.data)).toBe(activeKeyId);
        expect(file.mtimeMs).toBe(OLD.getTime());
      }
      expect([...files.keys()].filter((rel) => rel.includes('.~'))).toEqual([]);
      const store = await openShareStore(sb.share, at('billing'));
      expect((await store.read('.env'))?.data.toString()).toBe('A=1\n');
    }, 60_000);

    it.each<[string, () => Promise<void>]>([
      ['cut off', () => put('billing/vault/.env', sealNext('A=1\n').subarray(0, -5), NEWER)],
      ['written but not yet dated', () => put('billing/vault/.env', sealNext('A=1\n'), NEWER)],
    ])(
      'resumes after an in-place write was %s',
      async (_, damage) => {
        await put(COPY, seal('A=1\n'));
        await damage();
        await setRotating();

        expect(await resume()).toEqual(DONE);
        await expectRotated();
      },
      60_000,
    );

    it('does not write over a version saved while the rename was being retried', async () => {
      await setRotating();
      const target = at('billing/vault/.env');
      vi.spyOn(fsp, 'rename').mockImplementation(async (_, to) => {
        if (to === target) await put('billing/vault/.env', seal('NEW=1\n'), NEWER);
        throw denied();
      });
      expect((await resume()).success).toBe(false);
      vi.restoreAllMocks();

      expect(decryptBytes(await fsp.readFile(target), () => key).toString()).toBe('NEW=1\n');
    }, 60_000);

    describe('while two PCs resume the change', () => {
      type Step = 'writeFile' | 'rename' | 'rm' | 'readFile' | 'utimes' | 'mkdir';
      const pc = new AsyncLocalStorage<'first' | 'second'>();
      const target = () => at('billing/vault/.env');
      let lost: Set<string | undefined>;
      /** Runs before a PC's file operation on the share, or after it for `rm`. */
      let onStep: (step: Step, file: string, to: unknown) => Promise<void>;

      beforeEach(async () => {
        // Spying twice on one function would make it call itself, so renames are denied below
        vi.restoreAllMocks();
        await setRotating();
        lost = new Set();
        for (const step of ['writeFile', 'rename', 'rm', 'readFile', 'utimes', 'mkdir'] as const) {
          const real = fsp[step] as (...args: unknown[]) => Promise<unknown>;
          vi.spyOn(fsp, step as 'rm').mockImplementation((async (...args: unknown[]) => {
            const file = String(args[0]);
            if (!pc.getStore() || !file.startsWith(sb.share)) return real(...args);
            if (lost.has(pc.getStore())) throw new Error('share lost');
            if (step !== 'rm') await onStep(step, file, args[1]);
            if (step === 'rename' && fs.existsSync(String(args[1]))) throw denied();
            const result = await real(...args);
            if (step === 'rm') await onStep(step, file, args[1]);
            return result;
          }) as typeof fsp.rm);
        }
      });

      /** Resume from another PC, which has its own copy of the app. */
      async function resumeOnSecond(): Promise<void> {
        vi.resetModules();
        const other = await import('./encryptionAdmin');
        await pc.run('second', () => other.resumeChange(sb.share, nextRecovery)).catch(() => null);
      }

      /** Leave a cut-off file, as a PC that loses the share while writing in place does. */
      async function cutOff(data: unknown): Promise<never> {
        await pc.exit(() => fsp.writeFile(target(), (data as Buffer).subarray(0, 60)));
        lost.add('first');
        throw new Error('share lost');
      }

      async function expectRecoverable(): Promise<void> {
        expect(lost).toContain('first');
        vi.restoreAllMocks();
        denyReplacing();
        expect(await resume()).toEqual(DONE);
        await expectRotated();
      }

      it("keeps the other PC's copy while the file still has the old key", async () => {
        let copies: string[] = [];
        let hasMet = false;
        onStep = async (step, file, to) => {
          if (pc.getStore() === 'second') {
            // Stops after settling copies, before it rewrites anything
            if (step === 'writeFile') {
              lost.add('second');
              throw new Error('share lost');
            }
          } else if (step === 'rename' && to === target() && !hasMet) {
            hasMet = true;
            await resumeOnSecond();
            copies = await pc.exit(copiesOfEnv);
          } else if (step === 'writeFile' && file === target()) {
            await cutOff(to);
          }
        };
        await pc.run('first', resume);

        expect(copies).toHaveLength(1);
        await expectRecoverable();
      }, 60_000);

      it('writes its copy again if that went missing before writing in place', async () => {
        onStep = async (step, file, to) => {
          if (step === 'rename' && to === target()) {
            for (const copy of await pc.exit(copiesOfEnv)) await pc.exit(() => fsp.rm(copy));
          } else if (step === 'writeFile' && file === target()) {
            await cutOff(to);
          }
        };
        await pc.run('first', resume);

        await expectRecoverable();
      }, 60_000);

      it('has its own copy, which the other PC does not delete with its own', async () => {
        onStep = async (step, file, to) => {
          if (pc.getStore() === 'second') {
            // Stops once it has proven its new version and deleted its copy of the old one
            if (step === 'rm' && /[\\/]billing[\\/]vault[\\/]\.~rekey-/.test(file))
              lost.add('second');
          } else if (step === 'writeFile' && file === target()) {
            await resumeOnSecond();
            expect(keyIdOf(await pc.exit(() => fsp.readFile(target())))).toBe(NEXT_ID);
            await cutOff(to);
          }
        };
        await pc.run('first', resume);

        expect(lost).toContain('second');
        await expectRecoverable();
      }, 60_000);

      it('leaves nothing behind when the other PC finishes first', async () => {
        let hasMet = false;
        onStep = async (step, _, to) => {
          if (pc.getStore() !== 'first' || step !== 'rename' || to !== target() || hasMet) return;
          hasMet = true;
          await resumeOnSecond();
        };
        await pc.run('first', resume);
        vi.restoreAllMocks();

        await expectRotated();
      }, 60_000);
    });

    it('refuses to turn encryption off or encrypt plain folders before starting', async () => {
      await setShare('on');
      const before = await shareFiles();
      await expect(disableEncryption(sb.share, recovery)).rejects.toThrow(/replace files/);
      await expect(encryptPlainFolders(sb.share)).rejects.toThrow(/replace files/);

      expect(await shareFiles()).toEqual(before);
      expect(await stateNow()).toBe('on');
    });

    it('refuses to turn encryption on before starting', async () => {
      await fsp.rm(sb.share, { recursive: true });
      await seed();
      const before = await shareFiles();
      await expect(enable()).rejects.toThrow(/replace files/);

      expect(await shareFiles()).toEqual(before);
      expect(await exists(at(KEY_FILE))).toBe(false);
    });
  });
});
