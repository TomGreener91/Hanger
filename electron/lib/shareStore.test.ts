import fs from 'fs';
import path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockReason, ShareState, SyncDirection } from '../../src/types';
import {
  createSandbox,
  disposeSandbox,
  exists,
  PROJECT_ID,
  projectEntry,
  readText,
  registerProject,
  REMOTE_FOLDER,
  removeUserData,
  type Sandbox,
  writeText,
} from '../test/sandbox';
import { KEY_FILE, type KeyFile, type WrappedKey, writeKeyFile } from './keyFile';
import { loadStored, saveStored } from './keyStore';
import { saveConfig } from './projects';
import {
  getFileDiff,
  scanProject,
  syncAllFiles,
  syncProjectFile,
  trackSecretFile,
} from './secretsSync';
import { openShareStore, ShareLockedError } from './shareStore';
import {
  decryptBytes,
  encryptBytes,
  isEncrypted,
  keyIdOf,
  newDataKey,
  newMasterKeyPair,
  sealToMaster,
  wrapWithKey,
  wrapWithPassphrase,
} from './vaultCrypto';

const KEY_ID = '0a1b2c3d';
const NEW_KEY_ID = '4e5f6a7b';
const PLACEHOLDER =
  'Encrypted by Hangar. Update Hangar to the latest version to read these secrets.';
const key = newDataKey();
const newKey = newDataKey();
const { publicKey } = await newMasterKeyPair();

let sb: Sandbox;
let wrapped: WrappedKey;

beforeAll(async () => {
  wrapped = {
    passphrase: await wrapWithPassphrase(key, 'correct horse battery'),
    master: sealToMaster(key, publicKey),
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

const projectRoot = () => path.join(sb.share, REMOTE_FOLDER);
const vault = (rel: string) => path.join(projectRoot(), 'vault', rel);
const open = () => openShareStore(sb.share, projectRoot());
const sync = (rel: string, direction: SyncDirection) => syncProjectFile(PROJECT_ID, rel, direction);
const encrypted = (text: string) => encryptBytes(Buffer.from(text), key, KEY_ID);
const decrypted = (data: Buffer) => decryptBytes(data, () => key).toString();

/** Put the share's key file in a given state. */
async function setShare(state: ShareState, overrides: Partial<KeyFile> = {}): Promise<void> {
  const file: KeyFile = {
    version: 1,
    state,
    passphraseVersion: 1,
    activeKeyId: state === 'off' ? '' : KEY_ID,
    keys: state === 'off' ? {} : { [KEY_ID]: wrapped },
    master: { publicKey },
    ...(state === 'rotating' && { previous: { keyId: NEW_KEY_ID, ...wrapWithKey(newKey, key) } }),
    ...overrides,
  };
  await writeKeyFile(sb.share, file);
}

/** Make this PC remember the share, holding the key unless told otherwise. */
const setStored = (lastState: ShareState, passphraseVersion = 1, keys = new Map([[KEY_ID, key]])) =>
  saveStored(sb.share, { lastState, passphraseVersion, keys });

/** Write raw bytes, creating folders. */
async function writeRaw(file: string, data: Buffer): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, data);
}

/** The reason a call was refused, failing the test when it was not. */
async function blockReason(run: Promise<unknown>): Promise<BlockReason> {
  const error: unknown = await run.then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(ShareLockedError);
  return (error as ShareLockedError).reason;
}

/** Every file under a folder of the share, so a test can prove nothing was written. */
const shareFiles = async (dir: string) =>
  (await fs.promises.readdir(dir, { recursive: true }).catch(() => [] as string[])).sort();

describe('openShareStore', () => {
  const plainText = Buffer.from('A=1\n');

  it('uses the plain secrets folder on a share that was never encrypted', async () => {
    const store = await open();
    await store.write('.env', plainText);

    expect(store.root).toBe(sb.remote(''));
    expect(store.hasPlainFolder).toBe(false);
    expect(await readText(sb.remote('.env'))).toBe('A=1\n');
    expect((await store.read('.env'))?.data).toEqual(plainText);
    expect(await store.read('.env.none')).toBeNull();
  });

  it('encrypts into vault when on and this PC holds the key', async () => {
    await setShare('on');
    await setStored('on');
    const store = await open();
    await store.write('apps/.env', plainText);
    await store.backup('apps/.env', plainText);

    expect(store.root).toBe(vault(''));
    expect(decrypted(await fs.promises.readFile(vault('apps/.env')))).toBe('A=1\n');
    const { mtimeMs } = await fs.promises.stat(store.path('apps/.env'));
    expect(await store.read('apps/.env')).toEqual({ data: plainText, mtimeMs });
    const [backup] = await fs.promises.readdir(vault('.history/apps'));
    expect(backup).toMatch(/^\.env_/);
    expect(isEncrypted(await fs.promises.readFile(vault(`.history/apps/${backup}`)))).toBe(true);
    expect(await readText(sb.remote(''))).toBe(PLACEHOLDER);
  });

  it.each<[string, () => Promise<void>]>([
    ['nothing stored', () => Promise.resolve()],
    ['no keys', () => setStored('on', 1, new Map())],
    ['only another key', () => setStored('on', 1, new Map([[NEW_KEY_ID, newKey]]))],
    ['an older passphrase version', () => setStored('on', 1)],
  ])('asks for the passphrase when on with %s', async (_, store) => {
    await setShare('on', { passphraseVersion: 2 });
    await store();

    expect(await blockReason(open())).toBe('needs-passphrase');
  });

  it.each<ShareState>(['enabling', 'rotating', 'disabling'])(
    'blocks while %s, even with the key',
    async (state) => {
      await setShare(state);
      await setStored('on');

      expect(await blockReason(open())).toBe('change-in-progress');
    },
  );

  it.each<ShareState>(['on', 'enabling', 'rotating', 'disabling'])(
    'reads plain files but needs confirmation to write when off after last seeing %s',
    async (lastState) => {
      await setShare('off');
      await setStored(lastState);
      await writeText(sb.remote('.env'), 'A=1\n');
      const store = await open();

      expect((await store.read('.env'))?.data).toEqual(plainText);
      expect(await blockReason(store.write('.env', Buffer.from('A=2\n')))).toBe('confirm-plain');
      expect(await blockReason(store.backup('.env', plainText))).toBe('confirm-plain');
      expect(await shareFiles(sb.remote(''))).toEqual(['.env']);
      expect(await readText(sb.remote('.env'))).toBe('A=1\n');
    },
  );

  it.each<[string, () => Promise<void>]>([
    ['never saw it encrypted', () => Promise.resolve()],
    ['last saw it off', () => setStored('off', 1, new Map())],
  ])('writes plain files when off and this PC %s', async (_, store) => {
    await setShare('off');
    await store();
    await (await open()).write('.env', plainText);

    expect(await readText(sb.remote('.env'))).toBe('A=1\n');
  });

  it.each([true, false])(
    'reads but never writes when the key file is missing (vault present: %s)',
    async (hasVault) => {
      await setStored('on');
      if (hasVault) await writeRaw(vault('.env'), encrypted('A=1\n'));
      const store = await open();

      expect(store.root).toBe(vault(''));
      expect((await store.read('.env'))?.data).toEqual(hasVault ? plainText : undefined);
      expect(await blockReason(store.write('.env', plainText))).toBe('key-file-missing');
      expect(await blockReason(store.backup('.env', plainText))).toBe('key-file-missing');
      expect(await exists(sb.remote(''))).toBe(false);
    },
  );

  it.each<[string, () => Promise<void>]>([
    ['a vault folder exists', () => writeRaw(vault('.env'), encrypted('A=1\n'))],
    ['this PC last saw it on', () => setStored('on', 1, new Map())],
  ])('refuses without the key when the key file is missing and %s', async (_, prepare) => {
    await prepare();
    expect(await blockReason(open())).toBe('key-file-missing');
  });

  it('blocks on a corrupt key file, including one that appears after opening', async () => {
    const store = await open();
    await writeText(path.join(sb.share, KEY_FILE), '{');

    await expect(open()).rejects.toThrow(/damaged/);
    await expect(store.write('.env', plainText)).rejects.toThrow(/damaged/);
    expect(await exists(sb.remote(''))).toBe(false);
  });

  it.each([true, false])(
    'refuses a plain write once encryption is turned on (this PC has the key: %s)',
    async (hasKey) => {
      const store = await open();
      await setShare('on');
      if (hasKey) await setStored('on');

      await expect(store.write('.env', plainText)).rejects.toThrow();
      await expect(store.backup('.env', plainText)).rejects.toThrow();
      expect(await exists(sb.remote(''))).toBe(false);
      expect(await exists(vault(''))).toBe(false);
    },
  );

  it('writes with the current key when it was replaced after opening', async () => {
    await setShare('on');
    await setStored('on');
    const store = await open();
    await setShare('on', { activeKeyId: NEW_KEY_ID, keys: { [NEW_KEY_ID]: wrapped } });
    await setStored('on', 1, new Map([[NEW_KEY_ID, newKey]]));
    await store.write('.env', plainText);

    expect(keyIdOf(await fs.promises.readFile(vault('.env')))).toBe(NEW_KEY_ID);
  });

  it('never returns encrypted bytes from a plain folder, or plain bytes from vault', async () => {
    await writeRaw(sb.remote('.env'), encrypted('A=1\n'));
    await expect((await open()).read('.env')).rejects.toThrow(/\.env.*encrypted/);

    await setShare('on');
    await setStored('on');
    await writeText(vault('.env'), 'A=1\n');
    await expect((await open()).read('.env')).rejects.toThrow(/\.env.*Not an encrypted/);
  });

  it('remembers seeing encryption on without unlocking or losing stored keys', async () => {
    await setShare('on', { passphraseVersion: 2 });
    await blockReason(open());
    expect(await loadStored(sb.share)).toEqual({
      lastState: 'on',
      passphraseVersion: 0,
      keys: new Map(),
    });

    await setStored('off');
    await blockReason(open());
    expect(await loadStored(sb.share)).toEqual({
      lastState: 'on',
      passphraseVersion: 1,
      keys: new Map([[KEY_ID, key]]),
    });
  });

  it('refuses paths outside the project folder', async () => {
    const store = await open();
    expect(() => store.path('../project.json')).toThrow(/Refusing path/);
    await expect(store.backup('../../x', plainText)).rejects.toThrow(/Refusing path/);
  });
});

describe.each([false, true])('sync with encryption on: %s', (on) => {
  beforeEach(async () => {
    if (on) {
      await setShare('on');
      await setStored('on');
    }
    await registerProject(sb);
  });

  const shareFile = (rel: string) => (on ? vault(rel) : sb.remote(rel));
  const writeShare = (rel: string, text: string) =>
    writeRaw(shareFile(rel), on ? encrypted(text) : Buffer.from(text));

  /** The share copy as plain text, checking it is stored the way the share's state requires. */
  async function readShare(rel: string): Promise<string> {
    const data = await fs.promises.readFile(shareFile(rel));
    expect(isEncrypted(data)).toBe(on);
    return on ? decrypted(data) : data.toString();
  }

  /** Make the local copy, the share copy and the merge base agree. */
  async function syncedBaseline(rel: string, content: string): Promise<void> {
    await writeText(sb.local(rel), content);
    expect(await sync(rel, 'push')).toEqual({ success: true, action: 'pushed' });
  }

  it('push writes the share copy and keeps the merge base plain', async () => {
    await syncedBaseline('.env', 'A=1\n');

    expect(await readShare('.env')).toBe('A=1\n');
    expect(await readText(sb.state('secrets-base/.env'))).toBe('A=1\n');
    expect(await sync('.env', 'push')).toEqual({ success: true, action: 'already-synced' });
  });

  it('push over an existing file keeps it in .history', async () => {
    await writeShare('.env', 'A=old\n');
    await writeText(sb.local('.env'), 'A=new\n');
    await sync('.env', 'push');

    const backups = await fs.promises.readdir(shareFile('.history'));
    expect(backups).toHaveLength(1);
    expect(await readShare(`.history/${backups[0]}`)).toBe('A=old\n');
    expect(await readShare('.env')).toBe('A=new\n');
  });

  it('pull writes plain text locally', async () => {
    await writeShare('.env', 'A=2\n');

    expect(await sync('.env', 'pull')).toEqual({ success: true, action: 'pulled' });
    expect(await readText(sb.local('.env'))).toBe('A=2\n');
  });

  it('merges different keys and writes the result to both sides', async () => {
    await syncedBaseline('.env', 'A=1\nB=1\n');
    await writeText(sb.local('.env'), 'A=2\nB=1\n');
    await writeShare('.env', 'A=1\nB=2\n');

    expect(await sync('.env', 'sync')).toEqual({ success: true, action: 'merged' });
    expect(await readText(sb.local('.env'))).toBe('A=2\nB=2\n');
    expect(await readShare('.env')).toBe('A=2\nB=2\n');
  });

  it('reports conflicts with both values, then settles them per key', async () => {
    await syncedBaseline('.env', 'A=1\n');
    await writeText(sb.local('.env'), 'A=2\n');
    await writeShare('.env', 'A=3\n');

    expect(await sync('.env', 'sync')).toEqual({
      success: false,
      conflict: true,
      conflictingKeys: ['A'],
      conflictDetails: [{ key: 'A', local: '2', remote: '3' }],
    });
    expect(await getFileDiff(PROJECT_ID, '.env')).toEqual({
      localContent: 'A=2\n',
      remoteContent: 'A=3\n',
    });
    expect(await readShare('.env')).toBe('A=3\n');

    await syncProjectFile(PROJECT_ID, '.env', 'sync', { A: 'remote' });
    expect(await readText(sb.local('.env'))).toBe('A=3\n');
  });

  it('scan labels files by their plain content', async () => {
    await syncedBaseline('.env.same', 'A=1\n');
    await syncedBaseline('.env.remote', 'A=1\n');
    await writeShare('.env.remote', 'A=2\n');
    await syncedBaseline('.env.conflict', 'A=1\n');
    await writeText(sb.local('.env.conflict'), 'A=2\n');
    await writeShare('.env.conflict', 'A=3\n');
    await writeShare('.env.new', 'A=1\n');
    await writeShare('.history/.env.same_backup', 'A=0\n');

    const scan = await scanProject(PROJECT_ID);
    expect(Object.fromEntries(scan.files.map((f) => [f.relativePath, f.status]))).toEqual({
      '.env.same': 'IN_SYNC',
      '.env.remote': 'REMOTE_AHEAD',
      '.env.conflict': 'CONFLICT',
      '.env.new': 'REMOTE_ONLY',
    });
    expect(scan.files.find((f) => f.relativePath === '.env.new')?.remoteSize).toBe(4);
    expect(scan.remoteRoot).toBe(shareFile(''));
    expect(scan.shareWarning).toBeUndefined();
  });

  it('track file seeds the share', async () => {
    await trackSecretFile(PROJECT_ID, 'apps/.env.local', 'X=1\n');

    expect(await readShare('apps/.env.local')).toBe('X=1\n');
  });
});

describe('sync on an encrypted share', () => {
  beforeEach(async () => {
    await setShare('on');
    await setStored('on');
    await registerProject(sb);
  });

  it.each(['write', 'backup'] as const)('%s puts back a missing placeholder first', async (how) => {
    await fs.promises.rm(projectRoot(), { recursive: true });
    await (await open())[how]('.env', Buffer.from('A=1\n'));

    expect(await readText(sb.remote(''))).toBe(PLACEHOLDER);
  });

  it('writes nothing when the placeholder cannot be put there', async () => {
    await fs.promises.rm(sb.remote(''));
    const store = await open();
    const real = fs.promises.rename;
    vi.spyOn(fs.promises, 'rename').mockImplementation((from, to) =>
      to === path.join(projectRoot(), 'secrets')
        ? Promise.reject(new Error('share lost'))
        : real(from, to),
    );

    await expect(store.write('.env', Buffer.from('A=1\n'))).rejects.toThrow('share lost');
    expect(await exists(vault('.env'))).toBe(false);
  });

  it('track file changes nothing locally when the share is locked', async () => {
    await setShare('rotating');

    expect(await blockReason(trackSecretFile(PROJECT_ID, 'new.env', 'X=1\n'))).toBe(
      'change-in-progress',
    );
    expect(await exists(sb.local('new.env'))).toBe(false);
    expect(await exists(sb.local('.hangar.json'))).toBe(false);
  });

  it('a tampered share file fails on its own and leaves the local file alone', async () => {
    const tampered = encrypted('A=2\n');
    tampered[tampered.length - 1] ^= 1;
    await writeRaw(vault('.env'), tampered);
    await writeText(sb.local('.env'), 'A=1\n');
    await writeRaw(vault('.env.good'), encrypted('B=1\n'));

    const result = await syncAllFiles(PROJECT_ID, 'pull');

    expect(result.errors.map((e) => e.path)).toEqual(['.env']);
    expect(result.errors[0].error).toMatch(/Could not read \.env on the share/);
    expect(await readText(sb.local('.env'))).toBe('A=1\n');
    expect(await exists(sb.state('secrets-base/.env'))).toBe(false);
    expect(await readText(sb.local('.env.good'))).toBe('B=1\n');
  });

  it('scan marks unreadable share files and still lists the good ones', async () => {
    const tampered = encrypted('A=2\n');
    tampered[tampered.length - 1] ^= 1;
    await writeRaw(vault('.env'), tampered);
    await writeText(sb.local('.env'), 'A=1\n');
    await writeText(vault('Thumbs.db'), 'not encrypted');
    await writeRaw(vault('.env.good'), encrypted('B=1\n'));

    const { files } = await scanProject(PROJECT_ID);
    const byPath = Object.fromEntries(files.map((f) => [f.relativePath, f]));

    expect(files).toHaveLength(3);
    expect(byPath['.env']).toMatchObject({
      status: 'UNREADABLE',
      localExists: true,
      remoteExists: true,
    });
    expect(byPath['.env'].error).toMatch(/move it off the share.*push/);
    expect(byPath['Thumbs.db']).toMatchObject({ status: 'UNREADABLE', localExists: false });
    expect(byPath['.env.good']).toMatchObject({ status: 'REMOTE_ONLY' });
    expect(byPath['.env.good'].error).toBeUndefined();
  });

  it('a lock still fails the whole scan', async () => {
    await writeRaw(vault('.env'), encrypted('A=1\n'));
    await setShare('rotating');

    expect(await blockReason(scanProject(PROJECT_ID))).toBe('change-in-progress');
  });

  it('scan warns about a plain secrets folder', async () => {
    await fs.promises.rm(sb.remote(''));
    await writeText(sb.remote('.env'), 'A=1\n');

    const scan = await scanProject(PROJECT_ID);
    expect(scan.shareWarning).toMatch(/plain/);
    expect(scan.files).toEqual([]);
  });
});

it('a merge that may not be written to the share changes nothing locally', async () => {
  await registerProject(sb);
  await writeText(sb.local('.env'), 'A=1\nB=1\n');
  await sync('.env', 'push');
  await setShare('off');
  await setStored('on');
  await writeText(sb.local('.env'), 'A=2\nB=1\n');
  await writeText(sb.remote('.env'), 'A=1\nB=2\n');

  expect(await blockReason(sync('.env', 'sync'))).toBe('confirm-plain');
  expect(await readText(sb.local('.env'))).toBe('A=2\nB=1\n');
  expect(await readText(sb.remote('.env'))).toBe('A=1\nB=2\n');
  expect(await exists(sb.remote('.history'))).toBe(false);
});

describe('a missing key file on a PC that never saw the share', () => {
  const other = (rel: string) => path.join(sb.share, 'payroll', rel);

  it.each([
    ['project.json', 'project.json', '{"trackedProjectSecrets":[]}'],
    ['a secrets placeholder but no project.json', 'secrets', PLACEHOLDER],
  ])('creates and writes nothing plain beside a vault with %s', async (_, marker, content) => {
    await writeRaw(other('vault/.env'), encrypted('P=1\n'));
    await writeText(other(marker), content);
    await writeText(sb.local('.env'), 'A=1\n');
    const result = await saveConfig({ globalNetworkRoot: sb.share, projects: [projectEntry(sb)] });

    expect(result.shareError).toMatch(/key file/);
    expect(await blockReason(sync('.env', 'push'))).toBe('key-file-missing');
    expect(await blockReason(syncAllFiles(PROJECT_ID, 'sync'))).toBe('key-file-missing');
    expect(await blockReason(trackSecretFile(PROJECT_ID, '.env'))).toBe('key-file-missing');
    expect(await exists(projectRoot())).toBe(false);
    expect(await exists(sb.state('secrets-base/.env'))).toBe(false);
  });

  it('refuses writes when secrets is a file rather than a folder', async () => {
    await writeText(sb.remote(''), PLACEHOLDER);
    const store = await open();

    expect(await blockReason(store.write('.env', Buffer.from('A=1\n')))).toBe('key-file-missing');
    expect(await blockReason(store.backup('.env', Buffer.from('A=1\n')))).toBe('key-file-missing');
    const result = await saveConfig({ globalNetworkRoot: sb.share, projects: [projectEntry(sb)] });
    expect(result.shareError).toMatch(/key file/);
    expect(await readText(sb.remote(''))).toBe(PLACEHOLDER);
  });

  it("is not triggered by another team's project.json beside a folder named vault", async () => {
    await writeText(other('vault/notes.txt'), 'x');
    await writeText(other('project.json'), '{"name":"payroll","targets":{}}');
    await registerProject(sb);

    await expect(open()).resolves.toBeDefined();
  });

  it('says so when a project.json beside a vault is damaged', async () => {
    await registerProject(sb);
    await writeText(other('vault/notes.txt'), 'x');
    await writeText(other('project.json'), '{"id":');

    await expect(open()).rejects.toThrow(/project\.json/);
  });

  it.each([
    ['EPERM', true],
    ['EACCES', true],
    ['EIO', false],
    ['EBUSY', false],
  ])('a folder that fails with %s is passed over: %s', async (code, isPassedOver) => {
    await registerProject(sb);
    await writeText(other('readme.txt'), 'x');
    const real = fs.promises.stat;
    vi.spyOn(fs.promises, 'stat').mockImplementation(((file: string) =>
      file === other('vault')
        ? Promise.reject(Object.assign(new Error(`${code}: failed`), { code }))
        : real(file)) as typeof real);
    const opened = open();

    if (isPassedOver) await expect(opened).resolves.toBeDefined();
    else await expect(opened).rejects.toThrow(code);
  });

  it('is not triggered by unrelated folders, even one named vault', async () => {
    await writeText(other('vault/notes.txt'), 'x');
    await writeText(other('secrets/readme.txt'), 'x');
    await writeText(path.join(sb.share, 'photos', 'team.txt'), 'x');
    await writeText(path.join(sb.share, 'notes.txt'), 'x');
    await registerProject(sb);
    await (await open()).write('.env', Buffer.from('A=1\n'));

    expect(await readText(sb.remote('.env'))).toBe('A=1\n');
  });
});

describe('registering a project', () => {
  const save = () => saveConfig({ globalNetworkRoot: sb.share, projects: [projectEntry(sb)] });

  it('creates vault and the placeholder on an encrypted share, without needing the key', async () => {
    await setShare('on');
    expect((await save()).shareError).toBeUndefined();
    expect((await save()).shareError).toBeUndefined();

    expect((await fs.promises.stat(vault(''))).isDirectory()).toBe(true);
    expect(await readText(sb.remote(''))).toBe(PLACEHOLDER);
  });

  it('leaves an existing secrets folder alone', async () => {
    await writeText(sb.remote('.env'), 'A=1\n');
    await setShare('on');
    expect((await save()).shareError).toBeUndefined();

    expect(await exists(vault(''))).toBe(true);
    expect(await readText(sb.remote('.env'))).toBe('A=1\n');
  });

  it.each<[string, () => Promise<void>]>([
    ['is being changed', () => setShare('enabling')],
    ['has lost its key file', () => setStored('on')],
    ['has a corrupt key file', () => writeText(path.join(sb.share, KEY_FILE), '{')],
  ])('creates no secrets folder when the share %s', async (_, prepare) => {
    await prepare();

    expect((await save()).shareError).toBeTruthy();
    expect(await exists(projectRoot())).toBe(false);
  });
});
