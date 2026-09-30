import { contextBridge, ipcRenderer } from 'electron'

export const api = {
  getAppConfig: () => ipcRenderer.invoke('app:get-config'),
  saveAppConfig: (config: any) => ipcRenderer.invoke('app:save-config', config),
  scanProject: (projectId: string) => ipcRenderer.invoke('project:scan', projectId),
  getFileDiff: (projectId: string, relativePath: string) => ipcRenderer.invoke('project:get-diff', projectId, relativePath),
  syncFile: (projectId: string, relativePath: string, direction: 'push' | 'pull' | 'sync') =>
    ipcRenderer.invoke('project:sync-file', projectId, relativePath, direction),
  syncAll: (projectId: string, direction: 'push' | 'pull' | 'sync') =>
    ipcRenderer.invoke('project:sync-all', projectId, direction),
  selectDirectory: () => ipcRenderer.invoke('dialog:select-directory'),
  detectProjectConfig: (localPath: string) => ipcRenderer.invoke('project:detect-config', localPath),
  saveProjectManifest: (localPath: string, manifest: any) => ipcRenderer.invoke('project:save-manifest', localPath, manifest),
  saveFileContent: (projectId: string, relativePath: string, content: string) =>
    ipcRenderer.invoke('project:save-file-content', projectId, relativePath, content),
  openWebStorm: (localPath: string) => ipcRenderer.invoke('project:open-webstorm', localPath),
  openTerminal: (localPath: string) => ipcRenderer.invoke('project:open-terminal', localPath),
  openPath: (targetPath: string) => ipcRenderer.invoke('project:open-path', targetPath),
  openUrl: (url: string) => ipcRenderer.invoke('project:open-url', url),
  getGitStatus: (localPath: string) => ipcRenderer.invoke('project:get-git-status', localPath),
  getScripts: (localPath: string) => ipcRenderer.invoke('project:get-scripts', localPath),
  getReadme: (localPath: string) => ipcRenderer.invoke('project:get-readme', localPath),
  getManifest: (localPath: string) => ipcRenderer.invoke('project:get-manifest', localPath),
  getLinks: (projectId: string, cachedLinks?: any[]) => ipcRenderer.invoke('project:get-links', projectId, cachedLinks),
  saveLinks: (projectId: string, links: any[]) => ipcRenderer.invoke('project:save-links', projectId, links),
  pullPortal: (projectId: string) => ipcRenderer.invoke('project:pull-portal', projectId),
  pushPortal: (projectId: string, portalData?: any) => ipcRenderer.invoke('project:push-portal', projectId, portalData),
  syncPortal: (projectId: string) => ipcRenderer.invoke('project:sync-portal', projectId),
  resolvePortalConflict: (projectId: string, resolutions: Record<string, 'local' | 'remote' | 'both'>) =>
    ipcRenderer.invoke('project:resolve-portal-conflict', projectId, resolutions),
  runScript: (projectId: string, scriptName: string) => ipcRenderer.invoke('project:run-script', projectId, scriptName),
  stopScript: (projectId: string) => ipcRenderer.invoke('project:stop-script', projectId),
  onScriptOutput: (callback: (data: { projectId: string; scriptName: string; data: string; isError: boolean }) => void) => {
    const listener = (_: any, payload: any) => callback(payload)
    ipcRenderer.on('project:script-output', listener)
    return () => ipcRenderer.removeListener('project:script-output', listener)
  },
  onScriptExit: (callback: (data: { projectId: string; scriptName: string; code: number | null }) => void) => {
    const listener = (_: any, payload: any) => callback(payload)
    ipcRenderer.on('project:script-exit', listener)
    return () => ipcRenderer.removeListener('project:script-exit', listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
