import { contextBridge, ipcRenderer } from 'electron'

export const api = {
  getAppConfig: () => ipcRenderer.invoke('app:get-config'),
  saveAppConfig: (config: any) => ipcRenderer.invoke('app:save-config', config),
  scanProject: (projectId: string) => ipcRenderer.invoke('project:scan', projectId),
  getFileDiff: (projectId: string, relativePath: string) => ipcRenderer.invoke('project:get-diff', projectId, relativePath),
  syncFile: (projectId: string, relativePath: string, direction: 'push' | 'pull') =>
    ipcRenderer.invoke('project:sync-file', projectId, relativePath, direction),
  syncAll: (projectId: string, direction: 'push' | 'pull') =>
    ipcRenderer.invoke('project:sync-all', projectId, direction),
  selectDirectory: () => ipcRenderer.invoke('dialog:select-directory'),
  detectProjectConfig: (localPath: string) => ipcRenderer.invoke('project:detect-config', localPath),
  saveProjectManifest: (localPath: string, manifest: any) => ipcRenderer.invoke('project:save-manifest', localPath, manifest),
  saveFileContent: (projectId: string, relativePath: string, content: string) =>
    ipcRenderer.invoke('project:save-file-content', projectId, relativePath, content),
}

contextBridge.exposeInMainWorld('api', api)
