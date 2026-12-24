import fs from 'fs';
import path from 'path';
import { exec, execFile, spawn } from 'child_process';
import { dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import type {
  AppConfig,
  ConflictResolution,
  GitStatus,
  MasterSecret,
  ProjectLink,
  ProjectManifest,
  ProjectScript,
  SecretResolution,
  ShareSecret,
  SyncDirection,
} from '../src/types';
import { getCloseBehavior, isCloseBehavior, setCloseBehavior } from './lib/closeBehavior';
import {
  acknowledgePlain,
  changePassphrase,
  type ChangeProgress,
  disableEncryption,
  enableEncryption,
  encryptPlainFolders,
  getEncryptionStatus,
  replaceMasterKey,
  resumeChange,
  rotateKey,
  unlockShare,
} from './lib/encryptionAdmin';
import {
  openExternalSafe,
  readJson,
  requireDirectory,
  resolveInside,
  writeJson,
} from './lib/files';
import {
  assertShareReachable,
  getProjectContext,
  loadConfig,
  loadConfigCached,
  MANIFEST_FILE,
  removeCentralProject,
  saveConfig,
} from './lib/projects';
import {
  getFileDiff,
  saveLocalFile,
  scanProject,
  syncAllFiles,
  syncProjectFile,
  trackSecretFile,
} from './lib/secretsSync';
import { getFloorplanInfo, openFloorplan } from './lib/floorplan';
import { getLinks, saveLinks, syncPortal } from './lib/hubLinks';
import { MASTER_KEY_FILE, writeMasterKeyFile } from './lib/masterKeyFile';
import { runScript, stopScript } from './lib/scriptRunner';
import {
  checkForUpdate,
  downloadUpdate,
  getUpdateState,
  initUpdater,
  installUpdate,
} from './lib/updater';
import { guardWrite } from './lib/writeGuard';
import { parseGitStatus } from '../src/utils/gitStatus';

/** IPC arguments are only typed at compile time; check them at the boundary. */
function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value) throw new Error(`Invalid ${name}`);
  return value;
}

const SYNC_DIRECTIONS: readonly SyncDirection[] = ['push', 'pull', 'sync'];

function requireDirection(value: unknown): SyncDirection {
  if (!SYNC_DIRECTIONS.includes(value as SyncDirection)) {
    throw new Error(`Invalid sync direction: ${String(value)}`);
  }
  return value as SyncDirection;
}

function requireObject<T extends object>(value: unknown, name: string): T {
  if (typeof value !== 'object' || value === null) throw new Error(`Invalid ${name}`);
  return value as T;
}

/** Per-variable conflict choices: absent, or an object of key -> 'local' | 'remote'. */
function optionalResolutions(value: unknown): Record<string, SecretResolution> | undefined {
  if (value === undefined || value === null) return undefined;
  const choices = requireObject<Record<string, unknown>>(value, 'conflict choices');
  if (Array.isArray(choices)) throw new Error('Invalid conflict choices');
  for (const choice of Object.values(choices)) {
    if (choice !== 'local' && choice !== 'remote') throw new Error('Invalid conflict choice');
  }
  return choices as Record<string, SecretResolution>;
}

/** A passphrase or a master key, never both, rebuilt so nothing else travels with it. */
function requireSecret(value: unknown): ShareSecret {
  const { passphrase, masterKey } = requireObject<Record<string, unknown>>(value, 'secret');
  if ((passphrase === undefined) === (masterKey === undefined)) {
    throw new Error('Invalid secret');
  }
  return passphrase === undefined
    ? { masterKey: requireString(masterKey, 'master key') }
    : { passphrase: requireString(passphrase, 'passphrase') };
}

/** For replacing either key, which locks others out of the share: the passphrase is not enough. */
function requireMasterSecret(value: unknown): MasterSecret {
  const secret = requireSecret(value);
  if (!('masterKey' in secret)) throw new Error('This needs the master key, not the passphrase');
  return secret;
}

/** The share from saved settings; the renderer never chooses which folder gets encrypted. */
async function requireShareRoot(): Promise<string> {
  const config = await loadConfigCached();
  await assertShareReachable(config);
  return config.globalNetworkRoot;
}

/** A folder that is some registered project's local clone. */
async function requireProjectFolder(dir: unknown): Promise<string> {
  const folder = await requireDirectory(dir);
  const config = await loadConfigCached();
  const target = path.resolve(folder).toLowerCase();
  if (
    !config.projects.some((p) => p.localPath && path.resolve(p.localPath).toLowerCase() === target)
  ) {
    throw new Error(`Not a registered project folder: ${folder}`);
  }
  return folder;
}

/** Run a program without a shell and report whether it succeeded, with its output. */
const runFile = (file: string, args: string[], cwd?: string) =>
  new Promise<{ ok: boolean; stdout: string; stderr: string; message: string }>((resolve) =>
    execFile(file, args, { cwd, windowsHide: true }, (err, stdout, stderr) =>
      resolve({ ok: !err, stdout, stderr, message: err?.message ?? '' }),
    ),
  );

/** Run a git command in a folder and return trimmed stdout, or null on failure. */
const gitOutput = async (args: string[], cwd: string) => {
  const result = await runFile('git', args, cwd);
  return result.ok ? result.stdout.trim() : null;
};

/** Run a `.cmd` launcher (needs cmd.exe) and report only whether it succeeded. */
const runCmdLauncher = (command: string) =>
  new Promise<boolean>((resolve) => exec(command, { windowsHide: true }, (err) => resolve(!err)));

/** Open a folder in WebStorm, falling back to the Toolbox launcher and then Explorer. */
async function openInWebStorm(localPath: unknown): Promise<boolean> {
  // `.cmd` launchers need cmd.exe. An existing Windows folder can't contain `"`, so quoting it can't be broken out of
  const dir = await requireDirectory(localPath);
  if (await runCmdLauncher(`webstorm.cmd "${dir}"`)) return true;
  const toolboxCmd = path.join(
    process.env.LOCALAPPDATA || '',
    'JetBrains',
    'Toolbox',
    'scripts',
    'webstorm.cmd',
  );
  if (fs.existsSync(toolboxCmd) && (await runCmdLauncher(`"${toolboxCmd}" "${dir}"`))) return true;
  await shell.openPath(dir);
  return false;
}

/** Open Windows Terminal in a folder, falling back to a PowerShell window. */
async function openTerminal(localPath: unknown): Promise<boolean> {
  const dir = await requireDirectory(localPath);
  if (!(await runFile('wt.exe', ['-d', dir])).ok) {
    spawn('powershell.exe', ['-NoExit'], { cwd: dir, detached: true, stdio: 'ignore' }).unref();
  }
  return true;
}

/** When the clone last fetched, from FETCH_HEAD's mtime; null if it never has. */
async function lastFetchedAt(localPath: string): Promise<string | null> {
  const fetchHeadAt = async (gitDir: string) =>
    (await fs.promises.stat(path.join(gitDir, 'FETCH_HEAD')).catch(() => null))?.mtime ?? null;
  // Plain clones keep it in .git/; worktrees and submodules need git to say where their dir is
  let mtime = await fetchHeadAt(path.join(localPath, '.git'));
  if (!mtime) {
    const gitDir = await gitOutput(['rev-parse', '--absolute-git-dir'], localPath);
    if (gitDir) mtime = await fetchHeadAt(gitDir);
  }
  return mtime ? mtime.toISOString() : null;
}

/**
 * Branch, upstream drift, changed files and remote URL for a repo folder. `status --porcelain=v2`
 * covers everything but the remote in one local call, so scanning many clones stays cheap.
 */
async function getGitStatus(localPath: unknown): Promise<GitStatus> {
  if (!localPath || typeof localPath !== 'string' || !path.isAbsolute(localPath)) {
    return { branch: 'No local clone', isClean: true, modifiedCount: 0, remoteUrl: null };
  }
  const [status, remoteUrl, fetchedAt] = await Promise.all([
    gitOutput(['status', '--porcelain=v2', '--branch', '-z'], localPath),
    gitOutput(['config', '--get', 'remote.origin.url'], localPath),
    lastFetchedAt(localPath),
  ]);
  if (status === null) {
    return { branch: 'Not a Git Repo', isClean: true, modifiedCount: 0, remoteUrl: null };
  }
  return { ...parseGitStatus(status), remoteUrl, lastFetchedAt: fetchedAt };
}

/** `git fetch --prune` in a registered clone (network), then its refreshed status. */
async function gitFetch(localPath: unknown): Promise<GitStatus> {
  const dir = await requireProjectFolder(localPath);
  const result = await runFile('git', ['fetch', '--prune'], dir);
  if (!result.ok) throw new Error(result.stderr.trim() || result.message || 'git fetch failed');
  return getGitStatus(dir);
}

/** npm scripts declared in a registered project's package.json. */
async function getScripts(localPath: unknown): Promise<ProjectScript[]> {
  const dir = await requireProjectFolder(localPath).catch(() => null);
  if (!dir) return [];
  const pkg = await readJson<{ scripts?: Record<string, unknown> }>(
    path.join(dir, 'package.json'),
  ).catch(() => null);
  return Object.entries(pkg?.scripts ?? {}).map(([name, command]) => ({
    name,
    command: String(command),
  }));
}

/** A registered project's README, or an empty string when there isn't one. */
async function getReadme(localPath: unknown): Promise<string> {
  const dir = await requireProjectFolder(localPath).catch(() => null);
  if (!dir) return '';
  for (const name of ['README.md', 'readme.md', 'Readme.md', 'README.MD']) {
    try {
      return await fs.promises.readFile(path.join(dir, name), 'utf-8');
    } catch {
      // try the next casing
    }
  }
  return '';
}

/** URL schemes, scp-style `user@host:path`, or a local/UNC path. Anything else (`ext::`, `-…`) is refused. */
function requireGitRemote(value: unknown): string {
  const remote = typeof value === 'string' ? value.trim() : '';
  const looksValid =
    /^(https?|ssh|git|file):\/\/[^\s]+$/i.test(remote) ||
    /^[\w.-]+@[\w.-]+:[^\s]+$/.test(remote) ||
    path.isAbsolute(remote);
  if (!remote || remote.startsWith('-') || /[\r\n\0]/.test(remote) || !looksValid) {
    throw new Error(`Not a supported Git remote: ${remote || '(empty)'}`);
  }
  return remote;
}

/** Clone a remote into a new (or empty) folder under a chosen parent folder. */
async function cloneRemote(payload: unknown) {
  const { gitRemote, destinationParentDir, customFolderName } = requireObject<{
    gitRemote?: unknown;
    destinationParentDir?: unknown;
    customFolderName?: unknown;
  }>(payload, 'clone request');
  const remote = requireGitRemote(gitRemote);
  const parentDir = await requireDirectory(destinationParentDir);

  let folderName = typeof customFolderName === 'string' ? customFolderName.trim() : '';
  if (!folderName) {
    const last =
      remote
        .replace(/[/\\]+$/, '')
        .split(/[/\\:]/)
        .filter(Boolean)
        .pop() || '';
    folderName = last.replace(/\.git$/i, '').trim();
  }
  folderName = folderName.replace(/[/\\?%*:|"<>]/g, '-').trim() || 'project';
  const targetLocalPath = resolveInside(parentDir, folderName);

  if (fs.existsSync(targetLocalPath)) {
    const files = await fs.promises.readdir(targetLocalPath);
    if (files.length > 0) {
      throw new Error(`Folder "${targetLocalPath}" already exists and is not empty.`);
    }
  }

  // No shell, `--` ends option parsing, and the ext:: transport (runs commands) stays off
  const result = await runFile(
    'git',
    ['-c', 'protocol.ext.allow=never', 'clone', '--', remote, targetLocalPath],
    parentDir,
  );
  if (!result.ok) {
    throw new Error(`Git clone failed: ${result.stderr || result.stdout || result.message}`);
  }
  return { localPath: targetLocalPath, folderName };
}

/**
 * Remove a project from the share for everyone. The folder is moved to `<share>\.trash`, never
 * deleted, so a wrong click can be undone by moving it back.
 */
async function deleteRemoteProject(projectId: string): Promise<boolean> {
  const config = await loadConfig();
  if (!config.projects.some((p) => p.id === projectId)) {
    throw new Error(`Project "${projectId}" not found`);
  }

  if (config.globalNetworkRoot) {
    await assertShareReachable(config);
    const { remoteProjectRoot } = await getProjectContext(projectId);
    if (fs.existsSync(remoteProjectRoot)) {
      const trashDir = path.join(config.globalNetworkRoot, '.trash');
      await fs.promises.mkdir(trashDir, { recursive: true });
      const user = process.env.USERNAME || process.env.USER || 'developer';
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      await fs.promises.rename(
        remoteProjectRoot,
        path.join(trashDir, `${path.basename(remoteProjectRoot)}_${stamp}_${user}`),
      );
    }
    await removeCentralProject(config.globalNetworkRoot, projectId);
  }

  // Re-read so the registry merge no longer includes the removed project
  const latest = await loadConfig();
  await saveConfig({ ...latest, projects: latest.projects.filter((p) => p.id !== projectId) });
  return true;
}

/** Register a handler that writes to disk or the share, so an update restart waits for it. */
function handleWrite(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => guardWrite(() => handler(event, ...args)));
}

/** Ask where to keep a new master key and save it there; false when the user cancels. */
async function saveMasterKey(
  win: BrowserWindow | null,
  shareRoot: string,
  privateKey: string,
): Promise<boolean> {
  if (!win) return false;
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Save the master key file',
    defaultPath: MASTER_KEY_FILE,
    filters: [{ name: 'Master key', extensions: ['pem'] }],
  });
  if (canceled || !filePath) return false;
  await writeMasterKeyFile(shareRoot, filePath, privateKey);
  return true;
}

/** Register the handlers that read and change the share's encryption. */
function registerEncryptionHandlers(
  getWindow: () => BrowserWindow | null,
  send: (channel: string, payload: unknown) => void,
): void {
  /** Pass a change's progress on to the window. */
  const report = (progress: ChangeProgress) => send('encryption:progress', progress);

  ipcMain.handle('encryption:get-status', async () =>
    getEncryptionStatus(await requireShareRoot()),
  );
  handleWrite('encryption:enable', async (_, passphrase: unknown) => {
    const next = requireString(passphrase, 'passphrase');
    const root = await requireShareRoot();
    return enableEncryption(root, next, (pem) => saveMasterKey(getWindow(), root, pem), report);
  });
  handleWrite('encryption:disable', async (_, secret: unknown) => {
    const current = requireSecret(secret);
    return disableEncryption(await requireShareRoot(), current, report);
  });
  handleWrite('encryption:resume', async (_, secret: unknown) => {
    const current = requireSecret(secret);
    return resumeChange(await requireShareRoot(), current, report);
  });
  handleWrite('encryption:rotate-key', async (_, secret: unknown, passphrase: unknown) => {
    const current = requireMasterSecret(secret);
    const next = requireString(passphrase, 'new passphrase');
    return rotateKey(await requireShareRoot(), current, next, report);
  });
  handleWrite('encryption:replace-master-key', async (_, secret: unknown) => {
    const current = requireMasterSecret(secret);
    const root = await requireShareRoot();
    return replaceMasterKey(root, current, (pem) => saveMasterKey(getWindow(), root, pem));
  });
  handleWrite('encryption:encrypt-plain-folders', async () =>
    encryptPlainFolders(await requireShareRoot(), report),
  );
  handleWrite('encryption:change-passphrase', async (_, secret: unknown, passphrase: unknown) => {
    const current = requireSecret(secret);
    const next = requireString(passphrase, 'new passphrase');
    await changePassphrase(await requireShareRoot(), current, next);
  });
  handleWrite('encryption:unlock', async (_, secret: unknown) => {
    const current = requireSecret(secret);
    await unlockShare(await requireShareRoot(), current);
  });
  handleWrite('encryption:acknowledge-plain', async () =>
    acknowledgePlain(await requireShareRoot()),
  );
}

/** Register every renderer → main IPC handler. */
export function registerIpcHandlers(getWindow: () => BrowserWindow | null): void {
  const send = (channel: string, payload: unknown) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  registerEncryptionHandlers(getWindow, send);
  initUpdater((state) => send('update:state', state));
  ipcMain.handle('update:get-state', () => getUpdateState());
  ipcMain.handle('update:check', () => checkForUpdate());
  ipcMain.handle('update:download', () => downloadUpdate());
  ipcMain.handle('update:install', () => installUpdate());

  ipcMain.handle('app:get-config', () => loadConfig());
  handleWrite('app:save-config', (_, config: unknown) =>
    saveConfig(requireObject<AppConfig>(config, 'config')),
  );
  ipcMain.handle('window:get-close-behavior', () => getCloseBehavior());
  ipcMain.handle('window:set-close-behavior', async (_, behavior: unknown) => {
    if (!isCloseBehavior(behavior)) throw new Error('Invalid close behavior');
    await setCloseBehavior(behavior);
  });
  ipcMain.handle('dialog:select-directory', async () => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle('dialog:select-file', async (_, options?: { defaultPath?: unknown }) => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      defaultPath: typeof options?.defaultPath === 'string' ? options.defaultPath : undefined,
      properties: ['openFile', 'showHiddenFiles'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle('project:detect-config', async (_, localPath: unknown) =>
    readJson<ProjectManifest>(path.join(await requireDirectory(localPath), MANIFEST_FILE)),
  );
  handleWrite('project:save-manifest', async (_, localPath: unknown, manifest: unknown) => {
    const dir = await requireDirectory(localPath);
    const parsed = requireObject<ProjectManifest>(manifest, 'manifest');
    if (!Array.isArray(parsed.files)) throw new Error('Invalid manifest');
    await writeJson(path.join(dir, MANIFEST_FILE), parsed);
    return true;
  });

  ipcMain.handle('project:scan', (_, projectId: unknown) =>
    scanProject(requireString(projectId, 'project id')),
  );
  ipcMain.handle('project:get-diff', (_, projectId: unknown, relativePath: unknown) =>
    getFileDiff(requireString(projectId, 'project id'), requireString(relativePath, 'file path')),
  );
  handleWrite(
    'project:sync-file',
    (_, projectId: unknown, relativePath: unknown, direction: unknown, resolutions: unknown) =>
      syncProjectFile(
        requireString(projectId, 'project id'),
        requireString(relativePath, 'file path'),
        requireDirection(direction),
        optionalResolutions(resolutions),
      ),
  );
  handleWrite('project:sync-all', (_, projectId: unknown, direction: unknown) =>
    syncAllFiles(requireString(projectId, 'project id'), requireDirection(direction)),
  );
  handleWrite(
    'project:save-file-content',
    async (_, projectId: unknown, relativePath: unknown, content: unknown) => {
      if (typeof content !== 'string') throw new Error('Invalid file content');
      await saveLocalFile(
        requireString(projectId, 'project id'),
        requireString(relativePath, 'file path'),
        content,
      );
      return true;
    },
  );
  handleWrite(
    'project:track-secret-file',
    (_, projectId: unknown, relativePath: unknown, initialContent: unknown) =>
      trackSecretFile(
        requireString(projectId, 'project id'),
        requireString(relativePath, 'file path'),
        typeof initialContent === 'string' ? initialContent : undefined,
      ),
  );

  ipcMain.handle('project:open-webstorm', (_, localPath: unknown) => openInWebStorm(localPath));
  ipcMain.handle('project:open-terminal', (_, localPath: unknown) => openTerminal(localPath));
  // Folders only: shell.openPath on a file would execute it
  ipcMain.handle('project:open-path', async (_, targetPath: unknown) =>
    shell.openPath(await requireDirectory(targetPath)),
  );
  ipcMain.handle('project:open-url', (_, url: unknown) => {
    if (typeof url !== 'string' || !openExternalSafe(url)) {
      throw new Error(`Only http(s) links can be opened: ${String(url)}`);
    }
    return true;
  });

  ipcMain.handle('project:get-git-status', (_, localPath: unknown) => getGitStatus(localPath));
  ipcMain.handle('project:git-fetch', (_, localPath: unknown) => gitFetch(localPath));
  ipcMain.handle('project:get-scripts', (_, localPath: unknown) => getScripts(localPath));
  ipcMain.handle('project:get-readme', (_, localPath: unknown) => getReadme(localPath));

  ipcMain.handle('project:get-floorplan', (_, projectId: unknown) =>
    getFloorplanInfo(requireString(projectId, 'project id')),
  );
  ipcMain.handle('project:open-floorplan', (_, projectId: unknown) =>
    openFloorplan(requireString(projectId, 'project id')),
  );

  ipcMain.handle('project:get-links', (_, projectId: unknown) =>
    getLinks(requireString(projectId, 'project id')),
  );
  handleWrite('project:save-links', (_, projectId: unknown, links: unknown) => {
    if (!Array.isArray(links)) throw new Error('Invalid bookmark list');
    return saveLinks(requireString(projectId, 'project id'), links as ProjectLink[]);
  });
  handleWrite('project:sync-portal', (_, projectId: unknown) =>
    syncPortal(requireString(projectId, 'project id')),
  );
  handleWrite('project:resolve-portal-conflict', (_, projectId: unknown, resolutions: unknown) =>
    syncPortal(
      requireString(projectId, 'project id'),
      requireObject<Record<string, ConflictResolution>>(resolutions, 'resolutions'),
    ),
  );

  ipcMain.handle('project:run-script', async (_, projectId: unknown, scriptName: unknown) => {
    await runScript(
      requireString(projectId, 'project id'),
      requireString(scriptName, 'script name'),
      send,
    );
    return true;
  });
  ipcMain.handle('project:stop-script', (_, projectId: unknown) =>
    stopScript(requireString(projectId, 'project id')),
  );

  handleWrite('project:clone-remote', (_, payload: unknown) => cloneRemote(payload));
  handleWrite('project:delete-remote', (_, projectId: unknown) =>
    deleteRemoteProject(requireString(projectId, 'project id')),
  );
}
