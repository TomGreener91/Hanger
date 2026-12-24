import type { Api, ScriptExitEvent, ScriptOutputEvent } from '../../electron/preload';
import type {
  AppConfig,
  ChangeProgress,
  ChangeResult,
  CloseBehavior,
  ConflictResolution,
  DiffResult,
  EncryptionStatus,
  FileSyncResult,
  FloorplanInfo,
  GitStatus,
  LinkSyncResult,
  MasterSecret,
  ProjectLink,
  ProjectManifest,
  ProjectScanResult,
  ProjectScript,
  SaveConfigResult,
  SecretResolution,
  ShareSecret,
  SyncAllResult,
  SyncDirection,
  UpdateState,
} from '@/types';
import { logger } from '@/utils/logger';
import {
  mockAcknowledgePlainShare,
  mockEnableEncryption,
  mockEncryptionChange,
  mockGetEncryptionStatus,
  mockGitFetch,
  mockGitStatus,
  mockOnEncryptionProgress,
  mockReplaceMasterKey,
  mockResumeEncryption,
  mockShareWarning,
  mockState,
  mockSyncFile,
  mockTrackSecretFile,
  mockUnlockShare,
  refreshMockStatus,
  seedMockPreferences,
} from './mockPortal.service';

declare global {
  interface Window {
    api?: Api;
  }
}

const ipc = window.api;
if (!ipc) seedMockPreferences();
let mockCloseBehavior: CloseBehavior = 'ask';

/** Strip Vue reactive proxies, which can't cross the IPC structured-clone boundary. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * Renderer access to the Electron main process. In browser preview (`npm run dev`) there is no
 * preload, so every call falls back to the in-memory mock.
 */
export const portalService = {
  /** Load app settings and the registered project list. */
  getAppConfig(): Promise<AppConfig> {
    return ipc ? ipc.getAppConfig() : Promise.resolve(plain(mockState.config));
  },

  /** Save app settings and the registered project list. */
  saveAppConfig(config: AppConfig): Promise<SaveConfigResult> {
    if (ipc) return ipc.saveAppConfig(plain(config));
    mockState.config = plain(config);
    return Promise.resolve({ config: plain(config) });
  },

  /** What the window's close button does: ask, minimise to tray, or quit. */
  getCloseBehavior(): Promise<CloseBehavior> {
    return ipc ? ipc.getCloseBehavior() : Promise.resolve(mockCloseBehavior);
  },

  /** Choose what the window's close button does. */
  async setCloseBehavior(behavior: CloseBehavior): Promise<void> {
    if (ipc) return ipc.setCloseBehavior(behavior);
    mockCloseBehavior = behavior;
  },

  /** Subscribe to close behavior changes; returns an unsubscribe function. */
  onCloseBehavior(callback: (behavior: CloseBehavior) => void): () => void {
    return ipc ? ipc.onCloseBehavior(callback) : () => undefined;
  },

  /** Sync status of every tracked file in a project. */
  async scanProject(projectId: string): Promise<ProjectScanResult> {
    if (ipc) return ipc.scanProject(projectId);
    const project = mockState.config.projects.find((p) => p.id === projectId);
    const shareWarning = mockShareWarning(project?.remoteFolder ?? projectId);
    (mockState.files[projectId] ?? []).forEach(refreshMockStatus);
    return {
      projectId,
      localRoot: project?.localPath ?? `C:\\projects\\${projectId}`,
      remoteRoot: `${mockState.config.globalNetworkRoot}\\${project?.remoteFolder ?? projectId}\\secrets`,
      files: plain(mockState.files[projectId] ?? []),
      shareWarning,
    };
  },

  /** Local and server content of one tracked file. */
  getFileDiff(projectId: string, relativePath: string): Promise<DiffResult> {
    if (ipc) return ipc.getFileDiff(projectId, relativePath);
    const contents = mockState.fileContents[relativePath];
    return Promise.resolve(
      contents
        ? { localContent: contents.local, remoteContent: contents.remote }
        : {
            localContent: `# Local ${relativePath}\nSAMPLE_KEY=local_value\n`,
            remoteContent: `# Remote ${relativePath}\nSAMPLE_KEY=remote_value_updated\n`,
          },
    );
  },

  /** Push, pull or merge one tracked file, optionally choosing a side for conflicting keys. */
  syncFile(
    projectId: string,
    relativePath: string,
    direction: SyncDirection,
    resolutions?: Record<string, SecretResolution>,
  ): Promise<FileSyncResult> {
    if (ipc) {
      return ipc.syncFile(
        projectId,
        relativePath,
        direction,
        resolutions ? plain(resolutions) : undefined,
      );
    }
    return Promise.resolve(mockSyncFile(projectId, relativePath, direction, resolutions));
  },

  /** Sync every tracked file in a project. */
  syncAll(projectId: string, direction: SyncDirection): Promise<SyncAllResult> {
    if (ipc) return ipc.syncAll(projectId, direction);
    const conflicts: string[] = [];
    const errors: SyncAllResult['errors'] = [];
    for (const file of mockState.files[projectId] ?? []) {
      if (file.status === 'IN_SYNC') continue;
      const res = mockSyncFile(projectId, file.relativePath, direction);
      if (res.conflict) conflicts.push(file.relativePath);
      else if (!res.success) errors.push({ path: file.relativePath, error: res.error ?? 'Failed' });
    }
    return Promise.resolve({ success: errors.length === 0, conflicts, errors });
  },

  /** Native folder picker. */
  selectDirectory(): Promise<string | null> {
    return ipc ? ipc.selectDirectory() : Promise.resolve('C:\\projects\\new-service');
  },

  /** Native file picker (supports dot-files and hidden secret files). */
  selectFile(options?: { defaultPath?: string }): Promise<string | null> {
    return ipc ? ipc.selectFile(options) : Promise.resolve(null);
  },

  /** Manually track a file by relative path, creating it if missing and updating the project manifest. */
  trackSecretFile(
    projectId: string,
    relativePath: string,
    initialContent?: string,
  ): Promise<boolean> {
    if (ipc) return ipc.trackSecretFile(projectId, relativePath, initialContent);
    return Promise.resolve(mockTrackSecretFile(projectId, relativePath, initialContent));
  },

  /** Read a repo's .hangar.json, or null when it has none. */
  detectProjectConfig(localPath: string): Promise<ProjectManifest | null> {
    return ipc ? ipc.detectProjectConfig(localPath) : Promise.resolve(null);
  },

  /** Write a repo's .hangar.json. */
  saveProjectManifest(localPath: string, manifest: ProjectManifest): Promise<boolean> {
    return ipc ? ipc.saveProjectManifest(localPath, plain(manifest)) : Promise.resolve(true);
  },

  /** Save an edited local tracked file. */
  saveFileContent(projectId: string, relativePath: string, content: string): Promise<boolean> {
    if (ipc) return ipc.saveFileContent(projectId, relativePath, content);
    const contents = mockState.fileContents[relativePath];
    if (contents) contents.local = content;
    return Promise.resolve(true);
  },

  /** Open a project folder in WebStorm. */
  openWebStorm(localPath: string): Promise<boolean> {
    if (ipc) return ipc.openWebStorm(localPath);
    logger.info('[Mock] Open WebStorm at:', localPath);
    return Promise.resolve(true);
  },

  /** Open a terminal in a project folder. */
  openTerminal(localPath: string): Promise<boolean> {
    if (ipc) return ipc.openTerminal(localPath);
    logger.info('[Mock] Open Terminal at:', localPath);
    return Promise.resolve(true);
  },

  /** Open a folder in Explorer. */
  openPath(targetPath: string): Promise<string> {
    if (ipc) return ipc.openPath(targetPath);
    logger.info('[Mock] Open Explorer path:', targetPath);
    return Promise.resolve('');
  },

  /** Open an http(s) link in the default browser. */
  openUrl(url: string): Promise<boolean> {
    if (ipc) return ipc.openUrl(url);
    window.open(url, '_blank', 'noopener');
    return Promise.resolve(true);
  },

  /** Current branch and uncommitted file count. */
  getGitStatus(localPath: string): Promise<GitStatus> {
    return ipc ? ipc.getGitStatus(localPath) : Promise.resolve(mockGitStatus(localPath));
  },

  /** Fetch from origin (network), then return the refreshed status. */
  gitFetch(localPath: string): Promise<GitStatus> {
    return ipc ? ipc.gitFetch(localPath) : Promise.resolve(mockGitFetch(localPath));
  },

  /** npm scripts from a project's package.json. */
  getScripts(localPath: string): Promise<ProjectScript[]> {
    if (ipc) return ipc.getScripts(localPath);
    return Promise.resolve([
      { name: 'dev', command: 'vite' },
      { name: 'build', command: 'vue-tsc && vite build' },
      { name: 'test', command: 'vitest run' },
    ]);
  },

  /** A project's README markdown. */
  getReadme(localPath: string): Promise<string> {
    if (ipc) return ipc.getReadme(localPath);
    return Promise.resolve(
      '# Project Portal\n\nWelcome to the internal developer workspace.\n\n- Secrets are synced with the network share\n- [Project board](https://example.com)\n',
    );
  },

  /** Whether the project's clone has a floorplan, and which commit last changed it. */
  getFloorplan(projectId: string): Promise<FloorplanInfo> {
    if (ipc) return ipc.getFloorplan(projectId);
    return Promise.resolve({
      available: true,
      updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
      commit: '5aa7580',
      author: 'alice',
    });
  },

  /** Open the clone's floorplan in the default browser. */
  openFloorplan(projectId: string): Promise<boolean> {
    if (ipc) return ipc.openFloorplan(projectId);
    logger.info('[Mock] Open floorplan for:', projectId);
    return Promise.resolve(true);
  },

  /** Hub bookmarks with any server changes folded in. */
  getProjectLinks(projectId: string): Promise<{ links: ProjectLink[]; serverSynced: boolean }> {
    return ipc
      ? ipc.getLinks(projectId)
      : Promise.resolve({ links: plain(mockState.links), serverSynced: true });
  },

  /** Save edited hub bookmarks and sync them to the server. */
  saveLinks(projectId: string, links: ProjectLink[]): Promise<LinkSyncResult> {
    if (ipc) return ipc.saveLinks(projectId, plain(links));
    mockState.links = plain(links);
    return Promise.resolve({ success: true, serverSynced: true, links: plain(links) });
  },

  /** Sync hub bookmarks with the server. */
  syncPortal(projectId: string): Promise<LinkSyncResult> {
    return ipc
      ? ipc.syncPortal(projectId)
      : Promise.resolve({ success: true, serverSynced: true, links: plain(mockState.links) });
  },

  /** Sync hub bookmarks, applying the user's conflict decisions. */
  resolvePortalConflict(
    projectId: string,
    resolutions: Record<string, ConflictResolution>,
  ): Promise<LinkSyncResult> {
    if (ipc) return ipc.resolvePortalConflict(projectId, plain(resolutions));
    return Promise.resolve({ success: true, serverSynced: true, links: plain(mockState.links) });
  },

  /** Start `npm run <script>` in a project. */
  runScript(projectId: string, scriptName: string): Promise<boolean> {
    if (ipc) return ipc.runScript(projectId, scriptName);
    logger.info('[Mock] Run script:', scriptName);
    return Promise.resolve(true);
  },

  /** Stop a project's running script. */
  stopScript(projectId: string): Promise<boolean> {
    if (ipc) return ipc.stopScript(projectId);
    logger.info('[Mock] Stop script for project:', projectId);
    return Promise.resolve(true);
  },

  /** Subscribe to script output; returns an unsubscribe function. */
  onScriptOutput(callback: (data: ScriptOutputEvent) => void): () => void {
    return ipc ? ipc.onScriptOutput(callback) : () => undefined;
  },

  /** Subscribe to script exits; returns an unsubscribe function. */
  onScriptExit(callback: (data: ScriptExitEvent) => void): () => void {
    return ipc ? ipc.onScriptExit(callback) : () => undefined;
  },

  /** Clone a git remote repository into a local destination folder. */
  cloneRemoteProject(payload: {
    gitRemote: string;
    destinationParentDir: string;
    customFolderName?: string;
  }): Promise<{ localPath: string; folderName: string }> {
    if (ipc) return ipc.cloneRemoteProject(payload);
    logger.info('[Mock] Clone remote project:', payload);
    const folder = payload.customFolderName || 'cloned-repo';
    return Promise.resolve({
      localPath: `${payload.destinationParentDir}\\${folder}`,
      folderName: folder,
    });
  },

  /** Delete project share folder from server and unregister. */
  deleteRemoteProject(projectId: string): Promise<boolean> {
    if (ipc) return ipc.deleteRemoteProject(projectId);
    logger.info('[Mock] Delete remote project:', projectId);
    mockState.config.projects = mockState.config.projects.filter((p) => p.id !== projectId);
    return Promise.resolve(true);
  },

  /** Whether the share is encrypted, and what this PC must do before using it. */
  getEncryptionStatus(): Promise<EncryptionStatus> {
    return ipc ? ipc.getEncryptionStatus() : mockGetEncryptionStatus();
  },

  /**
   * Encrypt every project on the share. Asks where to save a master key file if the share never had
   * one; null when that is cancelled.
   */
  enableEncryption(passphrase: string): Promise<ChangeResult | null> {
    return ipc ? ipc.enableEncryption(passphrase) : mockEnableEncryption();
  },

  /** Put every project's secrets back as plain text. */
  disableEncryption(secret: ShareSecret): Promise<ChangeResult> {
    if (ipc) return ipc.disableEncryption(plain(secret));
    return mockEncryptionChange('disabling', secret);
  },

  /** Finish a change that stopped partway. */
  resumeEncryption(secret: ShareSecret): Promise<ChangeResult> {
    if (ipc) return ipc.resumeEncryption(plain(secret));
    return mockResumeEncryption(secret);
  },

  /** Replace the key and passphrase, and encrypt every file again. */
  rotateEncryptionKey(secret: MasterSecret, next: string): Promise<ChangeResult> {
    if (ipc) return ipc.rotateEncryptionKey(plain(secret), next);
    return mockEncryptionChange('rotating', secret);
  },

  /** Save a new master key file and stop the current one working; false when saving is cancelled. */
  replaceMasterKey(secret: MasterSecret): Promise<boolean> {
    return ipc ? ipc.replaceMasterKey(plain(secret)) : mockReplaceMasterKey(secret);
  },

  /** Encrypt the folders older versions wrote as plain text. */
  encryptPlainFolders(): Promise<ChangeResult> {
    if (ipc) return ipc.encryptPlainFolders();
    return mockEncryptionChange('on');
  },

  /** Give the share a new passphrase without touching any file. */
  changePassphrase(secret: ShareSecret, next: string): Promise<void> {
    return ipc ? ipc.changePassphrase(plain(secret), next) : mockUnlockShare(secret);
  },

  /** Check a passphrase or master key and remember the share's key on this PC. */
  unlockShare(secret: ShareSecret): Promise<void> {
    return ipc ? ipc.unlockShare(plain(secret)) : mockUnlockShare(secret);
  },

  /** Accept that encryption was turned off, so this PC may write plain text again. */
  acknowledgePlainShare(): Promise<void> {
    return ipc ? ipc.acknowledgePlainShare() : Promise.resolve(mockAcknowledgePlainShare());
  },

  /** Subscribe to the progress of an encryption change; returns an unsubscribe function. */
  onEncryptionProgress(callback: (progress: ChangeProgress) => void): () => void {
    return ipc ? ipc.onEncryptionProgress(callback) : mockOnEncryptionProgress(callback);
  },

  /** Where the app update flow currently is (checked, downloading, ready to restart...). */
  getUpdateState(): Promise<UpdateState> {
    return ipc ? ipc.getUpdateState() : Promise.resolve(mockUpdateState('idle'));
  },

  /** Ask GitHub whether a newer release exists. Never downloads. */
  checkForUpdate(): Promise<UpdateState> {
    return ipc ? ipc.checkForUpdate() : Promise.resolve(mockUpdateState('up-to-date'));
  },

  /** Download the available update in the background. */
  downloadUpdate(): Promise<UpdateState> {
    if (ipc) return ipc.downloadUpdate();
    return Promise.reject(new Error('Updates can only be installed in an installed build'));
  },

  /** Wait for running syncs, then restart into the downloaded update. */
  installUpdate(): Promise<void> {
    if (ipc) return ipc.installUpdate();
    return Promise.reject(new Error('No update has been downloaded'));
  },

  /** Subscribe to update state changes; returns an unsubscribe function. */
  onUpdateState(callback: (state: UpdateState) => void): () => void {
    return ipc ? ipc.onUpdateState(callback) : () => undefined;
  },
};

function mockUpdateState(status: UpdateState['status']): UpdateState {
  return { status, currentVersion: import.meta.env.APP_VERSION, canInstall: false };
}
