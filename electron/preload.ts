import { contextBridge, ipcRenderer } from 'electron';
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
} from '../src/types';

export interface ScriptOutputEvent {
  projectId: string;
  scriptName: string;
  data: string;
  isError: boolean;
}

export interface ScriptExitEvent {
  projectId: string;
  scriptName: string;
  code: number | null;
}

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_: unknown, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

export const api = {
  getAppConfig: (): Promise<AppConfig> => ipcRenderer.invoke('app:get-config'),
  saveAppConfig: (config: AppConfig): Promise<SaveConfigResult> =>
    ipcRenderer.invoke('app:save-config', config),
  getCloseBehavior: (): Promise<CloseBehavior> => ipcRenderer.invoke('window:get-close-behavior'),
  setCloseBehavior: (behavior: CloseBehavior): Promise<void> =>
    ipcRenderer.invoke('window:set-close-behavior', behavior),
  onCloseBehavior: (callback: (behavior: CloseBehavior) => void) =>
    subscribe('window:close-behavior', callback),
  scanProject: (projectId: string): Promise<ProjectScanResult> =>
    ipcRenderer.invoke('project:scan', projectId),
  getFileDiff: (projectId: string, relativePath: string): Promise<DiffResult> =>
    ipcRenderer.invoke('project:get-diff', projectId, relativePath),
  syncFile: (
    projectId: string,
    relativePath: string,
    direction: SyncDirection,
    resolutions?: Record<string, SecretResolution>,
  ): Promise<FileSyncResult> =>
    ipcRenderer.invoke('project:sync-file', projectId, relativePath, direction, resolutions),
  syncAll: (projectId: string, direction: SyncDirection): Promise<SyncAllResult> =>
    ipcRenderer.invoke('project:sync-all', projectId, direction),
  selectDirectory: (): Promise<string | null> => ipcRenderer.invoke('dialog:select-directory'),
  selectFile: (options?: { defaultPath?: string }): Promise<string | null> =>
    ipcRenderer.invoke('dialog:select-file', options),
  detectProjectConfig: (localPath: string): Promise<ProjectManifest | null> =>
    ipcRenderer.invoke('project:detect-config', localPath),
  saveProjectManifest: (localPath: string, manifest: ProjectManifest): Promise<boolean> =>
    ipcRenderer.invoke('project:save-manifest', localPath, manifest),
  saveFileContent: (projectId: string, relativePath: string, content: string): Promise<boolean> =>
    ipcRenderer.invoke('project:save-file-content', projectId, relativePath, content),
  trackSecretFile: (
    projectId: string,
    relativePath: string,
    initialContent?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke('project:track-secret-file', projectId, relativePath, initialContent),
  openWebStorm: (localPath: string): Promise<boolean> =>
    ipcRenderer.invoke('project:open-webstorm', localPath),
  openTerminal: (localPath: string): Promise<boolean> =>
    ipcRenderer.invoke('project:open-terminal', localPath),
  openPath: (targetPath: string): Promise<string> =>
    ipcRenderer.invoke('project:open-path', targetPath),
  openUrl: (url: string): Promise<boolean> => ipcRenderer.invoke('project:open-url', url),
  getGitStatus: (localPath: string): Promise<GitStatus> =>
    ipcRenderer.invoke('project:get-git-status', localPath),
  gitFetch: (localPath: string): Promise<GitStatus> =>
    ipcRenderer.invoke('project:git-fetch', localPath),
  getScripts: (localPath: string): Promise<ProjectScript[]> =>
    ipcRenderer.invoke('project:get-scripts', localPath),
  getReadme: (localPath: string): Promise<string> =>
    ipcRenderer.invoke('project:get-readme', localPath),
  getFloorplan: (projectId: string): Promise<FloorplanInfo> =>
    ipcRenderer.invoke('project:get-floorplan', projectId),
  openFloorplan: (projectId: string): Promise<boolean> =>
    ipcRenderer.invoke('project:open-floorplan', projectId),
  getLinks: (projectId: string): Promise<{ links: ProjectLink[]; serverSynced: boolean }> =>
    ipcRenderer.invoke('project:get-links', projectId),
  saveLinks: (projectId: string, links: ProjectLink[]): Promise<LinkSyncResult> =>
    ipcRenderer.invoke('project:save-links', projectId, links),
  syncPortal: (projectId: string): Promise<LinkSyncResult> =>
    ipcRenderer.invoke('project:sync-portal', projectId),
  resolvePortalConflict: (
    projectId: string,
    resolutions: Record<string, ConflictResolution>,
  ): Promise<LinkSyncResult> =>
    ipcRenderer.invoke('project:resolve-portal-conflict', projectId, resolutions),
  runScript: (projectId: string, scriptName: string): Promise<boolean> =>
    ipcRenderer.invoke('project:run-script', projectId, scriptName),
  stopScript: (projectId: string): Promise<boolean> =>
    ipcRenderer.invoke('project:stop-script', projectId),
  cloneRemoteProject: (payload: {
    gitRemote: string;
    destinationParentDir: string;
    customFolderName?: string;
  }): Promise<{ localPath: string; folderName: string }> =>
    ipcRenderer.invoke('project:clone-remote', payload),
  deleteRemoteProject: (projectId: string): Promise<boolean> =>
    ipcRenderer.invoke('project:delete-remote', projectId),
  onScriptOutput: (callback: (data: ScriptOutputEvent) => void) =>
    subscribe('project:script-output', callback),
  onScriptExit: (callback: (data: ScriptExitEvent) => void) =>
    subscribe('project:script-exit', callback),
  getEncryptionStatus: (): Promise<EncryptionStatus> => ipcRenderer.invoke('encryption:get-status'),
  newRecoveryKey: (): Promise<string> => ipcRenderer.invoke('encryption:new-recovery-key'),
  enableEncryption: (passphrase: string, recoveryKey: string): Promise<ChangeResult> =>
    ipcRenderer.invoke('encryption:enable', passphrase, recoveryKey),
  disableEncryption: (secret: ShareSecret): Promise<ChangeResult> =>
    ipcRenderer.invoke('encryption:disable', secret),
  resumeEncryption: (secret: ShareSecret): Promise<ChangeResult> =>
    ipcRenderer.invoke('encryption:resume', secret),
  rotateEncryptionKey: (
    secret: ShareSecret,
    next: string,
    recoveryKey: string,
  ): Promise<ChangeResult> =>
    ipcRenderer.invoke('encryption:rotate-key', secret, next, recoveryKey),
  encryptPlainFolders: (): Promise<ChangeResult> =>
    ipcRenderer.invoke('encryption:encrypt-plain-folders'),
  changePassphrase: (secret: ShareSecret, next: string): Promise<void> =>
    ipcRenderer.invoke('encryption:change-passphrase', secret, next),
  unlockShare: (secret: ShareSecret): Promise<void> =>
    ipcRenderer.invoke('encryption:unlock', secret),
  acknowledgePlainShare: (): Promise<void> => ipcRenderer.invoke('encryption:acknowledge-plain'),
  onEncryptionProgress: (callback: (progress: ChangeProgress) => void) =>
    subscribe('encryption:progress', callback),
  getUpdateState: (): Promise<UpdateState> => ipcRenderer.invoke('update:get-state'),
  checkForUpdate: (): Promise<UpdateState> => ipcRenderer.invoke('update:check'),
  downloadUpdate: (): Promise<UpdateState> => ipcRenderer.invoke('update:download'),
  installUpdate: (): Promise<void> => ipcRenderer.invoke('update:install'),
  onUpdateState: (callback: (state: UpdateState) => void) => subscribe('update:state', callback),
};

export type Api = typeof api;

contextBridge.exposeInMainWorld('api', api);
