import fs from 'fs';
import path from 'path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ipcMain, shell, type IpcHandler } from './__mocks__/electron';
import { registerIpcHandlers } from './ipc';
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

registerIpcHandlers(() => null);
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
