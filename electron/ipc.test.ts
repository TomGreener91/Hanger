import fs from 'fs';
import path from 'path';
import type { BrowserWindow } from 'electron';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dialog, ipcMain, shell, type IpcHandler } from './__mocks__/electron';
import { registerIpcHandlers } from './ipc';
import { KEY_FILE, readKeyFile, writeKeyFile } from './lib/keyFile';
import { forgetStored } from './lib/keyStore';
import { loadConfig, saveConfig } from './lib/projects';
import {
  createSandbox,
  disposeSandbox,
  exists,
  PROJECT_ID,
  readJsonFile,
  readText,
  registerProject,
  REMOTE_FOLDER,
  removeUserData,
  type Sandbox,
  writeText,
} from './test/sandbox';

// Only the installed app updates itself, so nothing here reaches the real package
vi.mock('electron-updater', () => ({ default: { autoUpdater: {} } }));

const send = vi.fn<(channel: string, payload: unknown) => void>();
const appWindow = { isDestroyed: () => false, webContents: { send } };
registerIpcHandlers(() => appWindow as unknown as BrowserWindow);
const handlers = new Map<string, IpcHandler>(ipcMain.handle.mock.calls);

/** Call a handler the way the renderer would, turning synchronous throws into rejections. */
function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`No IPC handler for ${channel}`);
  return Promise.resolve().then(() => handler({}, ...args));
}

let sb: Sandbox;

beforeEach(async () => {
  sb = await createSandbox();
  shell.openExternal.mockClear();
  shell.openPath.mockClear();
  send.mockClear();
});
afterEach(() => disposeSandbox(sb));
afterAll(() => removeUserData());

describe('argument validation', () => {
  it.each([
    ['project:scan', [42], /Invalid project id/],
    ['project:sync-file', [PROJECT_ID, '.env', 'sideways'], /Invalid sync direction/],
    ['project:sync-all', [PROJECT_ID, undefined], /Invalid sync direction/],
    ['project:sync-file', [PROJECT_ID, '.env', 'sync', { A: 'both' }], /Invalid conflict choice/],
    ['project:sync-file', [PROJECT_ID, '.env', 'sync', ['local']], /Invalid conflict choices/],
    ['project:get-diff', [PROJECT_ID, ''], /Invalid file path/],
    ['project:save-file-content', [PROJECT_ID, '.env', { not: 'text' }], /Invalid file content/],
    ['app:save-config', ['not an object'], /Invalid config/],
    ['project:save-links', [PROJECT_ID, {}], /Invalid bookmark list/],
    ['project:save-manifest', [process.cwd(), { files: 'nope' }], /Invalid manifest/],
  ] as const)('%s rejects bad arguments', async (channel, args, error) => {
    await expect(invoke(channel, ...args)).rejects.toThrow(error);
  });

  it('only reads a manifest from an existing folder', async () => {
    await expect(invoke('project:detect-config', path.join(sb.root, 'missing'))).rejects.toThrow(
      /Folder not found/,
    );
  });
});

describe('clone', () => {
  it.each([
    'ext::sh -c touch% /tmp/pwned',
    '--upload-pack=touch /tmp/pwned',
    '-u evil',
    'https://example.com/team/billing.git\n--upload-pack=x',
    'relative/folder',
    '',
    42,
  ])('refuses the remote %j before running git', async (gitRemote) => {
    await expect(
      invoke('project:clone-remote', { gitRemote, destinationParentDir: sb.root }),
    ).rejects.toThrow(/Not a supported Git remote/);
  });

  it('refuses a folder name that escapes the chosen parent folder', async () => {
    await expect(
      invoke('project:clone-remote', {
        gitRemote: 'https://example.com/team/billing.git',
        destinationParentDir: sb.repo,
        customFolderName: '..',
      }),
    ).rejects.toThrow(/Refusing path outside/);
  });
});

describe('project folder access', () => {
  it('serves README and scripts only for registered project folders', async () => {
    const other = path.join(sb.root, 'other');
    await writeText(sb.local('README.md'), '# Billing');
    await writeText(path.join(other, 'README.md'), '# Not a project');
    await writeText(path.join(other, 'package.json'), JSON.stringify({ scripts: { x: 'y' } }));
    await registerProject(sb);

    expect(await invoke('project:get-readme', sb.repo)).toBe('# Billing');
    expect(await invoke('project:get-readme', other)).toBe('');
    expect(await invoke('project:get-scripts', other)).toEqual([]);
  });

  it('refuses to run a script whose name contains shell characters', async () => {
    await writeText(
      sb.local('package.json'),
      JSON.stringify({ scripts: { 'build & calc': 'echo hi' } }),
    );
    await registerProject(sb);

    await expect(invoke('project:run-script', PROJECT_ID, 'build & calc')).rejects.toThrow(
      /won't pass to a shell/,
    );
  });

  it('opens only folders, never files', async () => {
    await writeText(sb.local('run-me.cmd'), 'echo hi');

    await expect(invoke('project:open-path', sb.local('run-me.cmd'))).rejects.toThrow(
      /Folder not found/,
    );
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  it('opens only http(s) links', async () => {
    await expect(invoke('project:open-url', 'javascript:alert(1)')).rejects.toThrow(
      /Only http\(s\) links/,
    );
    await expect(invoke('project:open-url', 'https://example.com')).resolves.toBe(true);
    expect(shell.openExternal).toHaveBeenCalledTimes(1);
  });
});

describe('delete from share', () => {
  it('moves the project folder to .trash and unregisters it everywhere', async () => {
    await registerProject(sb);
    await writeText(sb.remote('.env'), 'A=1\n');

    await expect(invoke('project:delete-remote', PROJECT_ID)).resolves.toBe(true);

    expect(await exists(path.join(sb.share, REMOTE_FOLDER))).toBe(false);
    const trashed = await fs.promises.readdir(path.join(sb.share, '.trash'));
    expect(trashed).toHaveLength(1);
    expect(trashed[0]).toMatch(new RegExp(`^${REMOTE_FOLDER}_`));
    expect(await readText(path.join(sb.share, '.trash', trashed[0], 'secrets', '.env'))).toBe(
      'A=1\n',
    );

    expect(
      (await readJsonFile<{ projects: unknown[] }>(path.join(sb.share, 'projects.json'))).projects,
    ).toEqual([]);
    expect((await loadConfig()).projects).toEqual([]);
  });

  it('refuses an unknown project', async () => {
    await saveConfig({ globalNetworkRoot: sb.share, projects: [] });
    await expect(invoke('project:delete-remote', PROJECT_ID)).rejects.toThrow(/not found/);
  });
});

describe('share encryption', () => {
  const PASSPHRASE = 'correct horse battery';
  const NEXT = 'another long passphrase';
  const secret = { passphrase: PASSPHRASE };
  const master = { masterKey: 'K' };
  const FINGERPRINT = expect.stringMatching(/^[0-9A-F-]{19}$/) as string;
  const status = () => invoke('encryption:get-status');

  /** Answer the next save dialog with a file on this PC, or cancel it. */
  const chooseFile = (filePath = '') =>
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: !filePath, filePath });
  const keyPath = (name = 'hangar-master-key.pem') => path.join(sb.root, name);

  /** A registered project with one secret, on a share with encryption on; gives the master key. */
  async function enable(): Promise<string> {
    await registerProject(sb);
    await writeText(sb.remote('.env'), 'A=1\n');
    chooseFile(keyPath());
    await expect(invoke('encryption:enable', PASSPHRASE)).resolves.toEqual({
      success: true,
      savedMasterKey: true,
      failures: [],
      skipped: [],
    });
    return readText(keyPath());
  }

  it.each([
    ['encryption:enable', [42], /Invalid passphrase/],
    ['encryption:unlock', [PASSPHRASE], /Invalid secret/],
    ['encryption:unlock', [null], /Invalid secret/],
    ['encryption:unlock', [{}], /Invalid secret/],
    ['encryption:unlock', [{ passphrase: 42 }], /Invalid passphrase/],
    ['encryption:unlock', [{ masterKey: ['K'] }], /Invalid master key/],
    ['encryption:disable', [{ passphrase: PASSPHRASE, masterKey: 'K' }], /Invalid secret/],
    ['encryption:resume', [[PASSPHRASE]], /Invalid secret/],
    ['encryption:rotate-key', [{}, NEXT], /Invalid secret/],
    ['encryption:rotate-key', [master, 42], /Invalid new passphrase/],
    ['encryption:change-passphrase', [master, { not: 'text' }], /Invalid new passphrase/],
    // Only whoever holds the master key may replace either key
    ['encryption:rotate-key', [secret, NEXT], /needs the master key/],
    ['encryption:replace-master-key', [secret], /needs the master key/],
  ] as const)('%s rejects bad arguments %j', async (channel, args, error) => {
    await registerProject(sb);
    await expect(invoke(channel, ...args)).rejects.toThrow(error);
  });

  it.each([
    ['encryption:get-status', []],
    ['encryption:enable', [PASSPHRASE]],
    ['encryption:disable', [master]],
    ['encryption:resume', [secret]],
    ['encryption:rotate-key', [master, NEXT]],
    ['encryption:replace-master-key', [master]],
    ['encryption:encrypt-plain-folders', []],
    ['encryption:change-passphrase', [master, NEXT]],
    ['encryption:unlock', [secret]],
    ['encryption:acknowledge-plain', []],
  ] as const)('%s refuses to run without a share folder', async (channel, args) => {
    await saveConfig({ globalNetworkRoot: '', projects: [] });
    await expect(invoke(channel, ...args)).rejects.toThrow(/No network share folder/);
  });

  it('turns on, reporting progress and status', async () => {
    await registerProject(sb);
    await expect(status()).resolves.toEqual({ state: 'off', blocked: null, plainFolders: [] });

    await enable();

    await expect(status()).resolves.toEqual({
      state: 'on',
      blocked: null,
      plainFolders: [],
      masterKeyFingerprint: FINGERPRINT,
    });
    expect(send).toHaveBeenCalledWith('encryption:progress', { done: 1, total: 1 });
  });

  it('asks for the passphrase on a PC without the key, then lists plain folders', async () => {
    const masterKey = await enable();
    await forgetStored(sb.share);
    await writeText(path.join(sb.share, 'old', 'project.json'), '{"trackedProjectSecrets":[]}');
    await writeText(path.join(sb.share, 'old', 'secrets', '.env'), 'B=2\n');

    await expect(status()).resolves.toEqual({
      state: 'on',
      blocked: 'needs-passphrase',
      plainFolders: [],
      masterKeyFingerprint: FINGERPRINT,
    });

    await invoke('encryption:unlock', { masterKey, passphrase: undefined });
    await expect(status()).resolves.toMatchObject({ blocked: null, plainFolders: ['old'] });
    await expect(invoke('encryption:encrypt-plain-folders')).resolves.toMatchObject({
      success: true,
    });
    await expect(status()).resolves.toMatchObject({ plainFolders: [] });
  });

  it('reports a change in progress so it can be resumed', async () => {
    await enable();
    const change = { by: 'alice', startedAt: '2026-01-02T03:04:05.000Z' };
    await writeKeyFile(sb.share, { ...(await readKeyFile(sb.share))!, state: 'enabling', change });

    await expect(status()).resolves.toEqual({
      state: 'enabling',
      blocked: 'change-in-progress',
      plainFolders: [],
      change,
      masterKeyFingerprint: FINGERPRINT,
    });
    await expect(invoke('encryption:resume', secret)).resolves.toMatchObject({ success: true });
    await expect(status()).resolves.toMatchObject({ state: 'on', blocked: null });
  });

  it('notices a key file that has gone, even on a PC that never used the share', async () => {
    await enable();
    await fs.promises.rm(path.join(sb.share, KEY_FILE));
    const missing = { state: 'off', blocked: 'key-file-missing', plainFolders: [] };

    await expect(status()).resolves.toEqual(missing);
    await forgetStored(sb.share);
    await expect(status()).resolves.toEqual(missing);
  });

  it('asks for confirmation after another PC turned encryption off', async () => {
    await enable();
    const file = (await readKeyFile(sb.share))!;
    await writeKeyFile(sb.share, { ...file, state: 'off', activeKeyId: '' });

    await expect(status()).resolves.toMatchObject({ state: 'off', blocked: 'confirm-plain' });
    await invoke('encryption:acknowledge-plain');
    await expect(status()).resolves.toMatchObject({ state: 'off', blocked: null });
  });

  it('changes nothing when the master key file is not saved, or would be on the share', async () => {
    await registerProject(sb);
    await writeText(keyPath(), 'an older master key');
    chooseFile();
    await expect(invoke('encryption:enable', PASSPHRASE)).resolves.toBeNull();
    chooseFile(path.join(sb.share.toUpperCase(), 'key.pem'));
    await expect(invoke('encryption:enable', PASSPHRASE)).rejects.toThrow(
      /not be saved on the share/,
    );
    chooseFile(keyPath());
    await expect(invoke('encryption:enable', PASSPHRASE)).rejects.toThrow(/already exists/);

    expect(await readText(keyPath())).toBe('an older master key');
    expect(await exists(path.join(sb.share, KEY_FILE))).toBe(false);
    expect(await exists(path.join(sb.share, 'key.pem'))).toBe(false);
  });

  it('replaces the master key', async () => {
    const masterKey = await enable();
    chooseFile(keyPath('new.pem'));
    await expect(invoke('encryption:replace-master-key', { masterKey })).resolves.toBe(true);

    await expect(invoke('encryption:unlock', { masterKey })).rejects.toThrow(/^Wrong master key$/);
    await invoke('encryption:unlock', { masterKey: await readText(keyPath('new.pem')) });
  });

  it('changes the passphrase and turns off with the passphrase alone', async () => {
    await enable();
    await invoke('encryption:change-passphrase', secret, NEXT);
    await expect(invoke('encryption:disable', { passphrase: NEXT })).resolves.toMatchObject({
      success: true,
    });
  });

  it('changes the passphrase, replaces the key and turns off', async () => {
    const masterKey = await enable();
    await invoke('encryption:change-passphrase', { masterKey }, NEXT);
    await expect(invoke('encryption:unlock', secret)).rejects.toThrow(/^Wrong passphrase$/);

    await expect(invoke('encryption:rotate-key', { masterKey }, PASSPHRASE)).resolves.toMatchObject(
      { success: true },
    );
    await expect(invoke('encryption:disable', { masterKey })).resolves.toMatchObject({
      success: true,
    });

    await expect(status()).resolves.toEqual({
      state: 'off',
      blocked: null,
      plainFolders: [],
      masterKeyFingerprint: FINGERPRINT,
    });
    expect(await readText(sb.remote('.env'))).toBe('A=1\n');
  });
});
