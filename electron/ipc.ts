import fs from 'fs';
import path from 'path';
import { exec, spawn } from 'child_process';
import { dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import type {
  AppConfig,
  ConflictResolution,
  GitStatus,
  ProjectLink,
  ProjectManifest,
  ProjectScript,
  SyncDirection,
} from '../src/types';
import { openExternalSafe, readJson, requireDirectory, writeJson } from './lib/files';
import { loadConfig, MANIFEST_FILE, removeCentralProject, saveConfig } from './lib/projects';
import {
  getFileDiff,
  saveLocalFile,
  scanProject,
  syncAllFiles,
  syncProjectFile,
  trackSecretFile,
} from './lib/secretsSync';
import { getLinks, saveLinks, syncPortal } from './lib/hubLinks';
import { runScript, stopScript } from './lib/scriptRunner';

/** Run a shell command and report only whether it succeeded. */
const runCommand = (command: string, cwd?: string) =>
  new Promise<boolean>((resolve) => exec(command, { cwd }, (err) => resolve(!err)));

/** Run a git command in a folder and return trimmed stdout, or null on failure. */
const gitOutput = (args: string, cwd: string) =>
  new Promise<string | null>((resolve) =>
    exec(`git ${args}`, { cwd }, (err, stdout) => resolve(err ? null : stdout.trim())),
  );

/** Open a folder in WebStorm, falling back to the Toolbox launcher and then Explorer. */
async function openInWebStorm(localPath: unknown): Promise<boolean> {
  // An existing Windows folder can't contain `"`, so quoting it below can't be broken out of
  const dir = await requireDirectory(localPath);
  if (await runCommand(`webstorm.cmd "${dir}"`)) return true;
  const toolboxCmd = path.join(
    process.env.LOCALAPPDATA || '',
    'JetBrains',
    'Toolbox',
    'scripts',
    'webstorm.cmd',
  );
  if (fs.existsSync(toolboxCmd) && (await runCommand(`"${toolboxCmd}" "${dir}"`))) return true;
  await shell.openPath(dir);
  return false;
}

/** Open Windows Terminal in a folder, falling back to a PowerShell window. */
async function openTerminal(localPath: unknown): Promise<boolean> {
  const dir = await requireDirectory(localPath);
  if (!(await runCommand(`wt.exe -d "${dir}"`))) {
    spawn('powershell.exe', ['-NoExit'], { cwd: dir, detached: true, stdio: 'ignore' }).unref();
  }
  return true;
}

/** Current branch, remote URL and uncommitted file count for a repo folder. */
async function getGitStatus(localPath: string): Promise<GitStatus> {
  if (!localPath || typeof localPath !== 'string' || !path.isAbsolute(localPath)) {
    return { branch: 'No local clone', isClean: true, modifiedCount: 0, remoteUrl: null };
  }
  const branch = await gitOutput('rev-parse --abbrev-ref HEAD', localPath);
  if (branch === null) return { branch: 'Not a Git Repo', isClean: true, modifiedCount: 0, remoteUrl: null };
  const status = await gitOutput('status --porcelain', localPath);
  const modifiedCount = status ? status.split('\n').filter((l) => l.trim()).length : 0;
  const remoteUrl = await gitOutput('config --get remote.origin.url', localPath);
  return { branch, isClean: modifiedCount === 0, modifiedCount, remoteUrl };
}

/** npm scripts declared in a project's package.json. */
async function getScripts(localPath: string): Promise<ProjectScript[]> {
  if (!localPath || typeof localPath !== 'string' || !path.isAbsolute(localPath) || !fs.existsSync(localPath)) {
    return [];
  }
  const pkg = await readJson<{ scripts?: Record<string, unknown> }>(
    path.join(localPath, 'package.json'),
  ).catch(() => null);
  return Object.entries(pkg?.scripts ?? {}).map(([name, command]) => ({
    name,
    command: String(command),
  }));
}

/** The project's README, or an empty string when there isn't one. */
async function getReadme(localPath: string): Promise<string> {
  if (!localPath || typeof localPath !== 'string' || !path.isAbsolute(localPath) || !fs.existsSync(localPath)) {
    return '';
  }
  for (const name of ['README.md', 'readme.md', 'Readme.md', 'README.MD']) {
    try {
      return await fs.promises.readFile(path.join(localPath, name), 'utf-8');
    } catch {
      // try the next casing
    }
  }
  return '';
}

/** Register every renderer → main IPC handler. */
export function registerIpcHandlers(getWindow: () => BrowserWindow | null): void {
  const send = (channel: string, payload: unknown) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  ipcMain.handle('app:get-config', () => loadConfig());
  ipcMain.handle('app:save-config', async (_, config: AppConfig) => {
    await saveConfig(config);
    return true;
  });
  ipcMain.handle('dialog:select-directory', async () => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle('dialog:select-file', async (_, options?: { defaultPath?: string }) => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      defaultPath: options?.defaultPath,
      properties: ['openFile', 'showHiddenFiles'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle('project:detect-config', (_, localPath: string) =>
    readJson<ProjectManifest>(path.join(localPath, MANIFEST_FILE)),
  );
  ipcMain.handle(
    'project:save-manifest',
    async (_, localPath: string, manifest: ProjectManifest) => {
      const dir = await requireDirectory(localPath);
      if (!manifest || !Array.isArray(manifest.files)) throw new Error('Invalid manifest');
      await writeJson(path.join(dir, MANIFEST_FILE), manifest);
      return true;
    },
  );

  ipcMain.handle('project:scan', (_, projectId: string) => scanProject(projectId));
  ipcMain.handle('project:get-diff', (_, projectId: string, relativePath: string) =>
    getFileDiff(projectId, relativePath),
  );
  ipcMain.handle(
    'project:sync-file',
    (_, projectId: string, relativePath: string, direction: SyncDirection) =>
      syncProjectFile(projectId, relativePath, direction),
  );
  ipcMain.handle('project:sync-all', (_, projectId: string, direction: SyncDirection) =>
    syncAllFiles(projectId, direction),
  );
  ipcMain.handle(
    'project:save-file-content',
    async (_, projectId: string, relativePath: string, content: string) => {
      await saveLocalFile(projectId, relativePath, content);
      return true;
    },
  );
  ipcMain.handle(
    'project:track-secret-file',
    async (_, projectId: string, relativePath: string, initialContent?: string) => {
      return trackSecretFile(projectId, relativePath, initialContent);
    },
  );

  ipcMain.handle('project:open-webstorm', (_, localPath: string) => openInWebStorm(localPath));
  ipcMain.handle('project:open-terminal', (_, localPath: string) => openTerminal(localPath));
  // Folders only: shell.openPath on a file would execute it
  ipcMain.handle('project:open-path', async (_, targetPath: string) =>
    shell.openPath(await requireDirectory(targetPath)),
  );
  ipcMain.handle('project:open-url', (_, url: string) => {
    if (!openExternalSafe(url)) throw new Error(`Only http(s) links can be opened: ${url}`);
    return true;
  });

  ipcMain.handle('project:get-git-status', (_, localPath: string) => getGitStatus(localPath));
  ipcMain.handle('project:get-scripts', (_, localPath: string) => getScripts(localPath));
  ipcMain.handle('project:get-readme', (_, localPath: string) => getReadme(localPath));

  ipcMain.handle('project:get-links', (_, projectId: string) => getLinks(projectId));
  ipcMain.handle('project:save-links', (_, projectId: string, links: ProjectLink[]) =>
    saveLinks(projectId, links),
  );
  ipcMain.handle('project:sync-portal', (_, projectId: string) => syncPortal(projectId));
  ipcMain.handle(
    'project:resolve-portal-conflict',
    (_, projectId: string, resolutions: Record<string, ConflictResolution>) =>
      syncPortal(projectId, resolutions),
  );

  ipcMain.handle('project:run-script', async (_, projectId: string, scriptName: string) => {
    await runScript(projectId, scriptName, send);
    return true;
  });
  ipcMain.handle('project:stop-script', (_, projectId: string) => stopScript(projectId));

  ipcMain.handle(
    'project:clone-remote',
    async (
      _,
      payload: { gitRemote: string; destinationParentDir: string; customFolderName?: string },
    ) => {
      const { gitRemote, destinationParentDir, customFolderName } = payload;
      if (!gitRemote || !gitRemote.trim()) throw new Error('Git remote URL is required');
      const parentDir = await requireDirectory(destinationParentDir);

      let folderName = (customFolderName && customFolderName.trim()) || '';
      if (!folderName) {
        try {
          const parts = gitRemote.trim().replace(/[/\\]+$/, '').split(/[/\\]/).filter(Boolean);
          const last = parts.pop() || '';
          folderName = last.replace(/\.git$/i, '').trim();
        } catch {
          // Ignore parse failure and fallback
        }
      }
      folderName = folderName.replace(/[/\\?%*:|"<>]/g, '-').trim() || 'project';
      const targetLocalPath = path.join(parentDir, folderName);

      if (fs.existsSync(targetLocalPath)) {
        const files = await fs.promises.readdir(targetLocalPath);
        if (files.length > 0) {
          throw new Error(`Folder "${targetLocalPath}" already exists and is not empty.`);
        }
      }

      await new Promise<void>((resolve, reject) => {
        exec(`git clone "${gitRemote}" "${targetLocalPath}"`, { cwd: parentDir }, (err, stdout, stderr) => {
          if (err) return reject(new Error(`Git clone failed: ${stderr || stdout || err.message}`));
          resolve();
        });
      });

      return { localPath: targetLocalPath, folderName };
    },
  );

  ipcMain.handle('project:delete-remote', async (_, projectId: string) => {
    const config = await loadConfig();
    const project = config.projects.find((p) => p.id === projectId);
    if (!project) throw new Error(`Project "${projectId}" not found`);

    if (config.globalNetworkRoot) {
      const remoteFolder = project.remoteFolder || project.id;
      const remoteDir = path.join(config.globalNetworkRoot, remoteFolder);
      if (fs.existsSync(remoteDir)) {
        await fs.promises.rm(remoteDir, { recursive: true, force: true });
      }
      await removeCentralProject(config.globalNetworkRoot, projectId);
    }

    config.projects = config.projects.filter((p) => p.id !== projectId);
    await saveConfig(config);
    return true;
  });
}
