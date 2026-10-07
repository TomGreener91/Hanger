import type { Api, ScriptExitEvent, ScriptOutputEvent } from '../../electron/preload'
import type {
  AppConfig,
  ConflictResolution,
  DiffResult,
  FileSyncItem,
  FileSyncResult,
  GitStatus,
  LinkSyncResult,
  ProjectLink,
  ProjectManifest,
  ProjectScanResult,
  ProjectScript,
  SyncAllResult,
  SyncDirection
} from '../types'

declare global {
  interface Window {
    api?: Api
  }
}

const ipc = window.api

// Vue reactive proxies can't cross the IPC structured-clone boundary
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))

// In-browser mock data for preview/development when not running inside Electron
const mockState = {
  config: {
    globalNetworkRoot: '\\\\fileserver\\shared\\Development_Envs',
    projects: [
      {
        id: 'billing-platform',
        name: 'Billing Platform',
        localPath: 'C:\\projects\\billing-platform',
        remoteFolder: 'billing-platform'
      },
      {
        id: 'auth-service',
        name: 'Auth Service',
        localPath: 'C:\\projects\\auth-service',
        remoteFolder: 'auth-service'
      }
    ]
  } as AppConfig,
  links: [] as ProjectLink[],
  files: {
    'billing-platform': [
      {
        relativePath: '.env',
        localExists: true,
        remoteExists: true,
        status: 'IN_SYNC',
        localHash: 'hash1',
        remoteHash: 'hash1',
        localMtime: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
        remoteMtime: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
        localSize: 512,
        remoteSize: 512
      },
      {
        relativePath: 'apps/backend/.env.development',
        localExists: true,
        remoteExists: true,
        status: 'REMOTE_AHEAD',
        localHash: 'local_hash_2',
        remoteHash: 'remote_hash_2',
        localMtime: new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
        remoteMtime: new Date(Date.now() - 1000 * 60 * 30).toISOString(),
        localSize: 1024,
        remoteSize: 1120
      },
      {
        relativePath: 'apps/frontend/.env.local',
        localExists: true,
        remoteExists: true,
        status: 'CONFLICT',
        localHash: 'local_hash_3',
        remoteHash: 'remote_hash_3',
        localMtime: new Date(Date.now() - 1000 * 60 * 10).toISOString(),
        remoteMtime: new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString(),
        localSize: 420,
        remoteSize: 390
      },
      {
        relativePath: 'config/serversettings.json',
        localExists: false,
        remoteExists: true,
        status: 'REMOTE_ONLY',
        remoteMtime: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
        remoteSize: 850
      },
      {
        relativePath: 'scripts/temp.env',
        localExists: true,
        remoteExists: false,
        status: 'LOCAL_ONLY',
        localMtime: new Date().toISOString(),
        localSize: 120
      }
    ],
    'auth-service': [
      {
        relativePath: '.env',
        localExists: true,
        remoteExists: true,
        status: 'IN_SYNC',
        localHash: 'h_auth',
        remoteHash: 'h_auth',
        localMtime: new Date().toISOString(),
        remoteMtime: new Date().toISOString(),
        localSize: 320,
        remoteSize: 320
      }
    ]
  } as Record<string, FileSyncItem[]>,
  fileContents: {
    'apps/backend/.env.development': {
      local: `# Billing Backend Environment
PORT=8080
DATABASE_URL=postgresql://postgres:secret@localhost:5432/billing_dev
STRIPE_API_KEY=sk_test_51MockOldLocalKey
JWT_SECRET=supersecret123
ENABLE_DEBUG_LOGS=true
`,
      remote: `# Billing Backend Environment
PORT=8080
DATABASE_URL=postgresql://postgres:secret@localhost:5432/billing_dev
STRIPE_API_KEY=sk_test_51MockUpdatedRemoteKeyByAlice
JWT_SECRET=supersecret123
ENABLE_DEBUG_LOGS=true
NEW_FEATURE_FLAG_MIGRATION=true
RATE_LIMIT_RPM=600
`
    },
    'apps/frontend/.env.local': {
      local: `VITE_API_URL=http://localhost:8080
VITE_ENABLE_MOCK=false
VITE_THEME=dark
VITE_NEW_LOCAL_SETTING=experiment_a
`,
      remote: `VITE_API_URL=http://localhost:8080
VITE_ENABLE_MOCK=false
VITE_THEME=light
`
    }
  } as Record<string, { local: string; remote: string }>
}

function markMockSynced(item: FileSyncItem) {
  const now = new Date().toISOString()
  Object.assign(item, { status: 'IN_SYNC', localExists: true, remoteExists: true, localMtime: now, remoteMtime: now })
}

export const apiService = {
  async getAppConfig(): Promise<AppConfig> {
    return ipc ? ipc.getAppConfig() : plain(mockState.config)
  },

  async saveAppConfig(config: AppConfig): Promise<boolean> {
    if (ipc) return ipc.saveAppConfig(plain(config))
    mockState.config = plain(config)
    return true
  },

  async scanProject(projectId: string): Promise<ProjectScanResult> {
    if (ipc) return ipc.scanProject(projectId)
    const project = mockState.config.projects.find((p) => p.id === projectId)
    return {
      projectId,
      localRoot: project?.localPath || `C:\\projects\\${projectId}`,
      remoteRoot: `${mockState.config.globalNetworkRoot}\\${project?.remoteFolder || projectId}\\secrets`,
      files: plain(mockState.files[projectId] || [])
    }
  },

  async getFileDiff(projectId: string, relativePath: string): Promise<DiffResult> {
    if (ipc) return ipc.getFileDiff(projectId, relativePath)
    const contents = mockState.fileContents[relativePath]
    if (contents) return { localContent: contents.local, remoteContent: contents.remote }
    return {
      localContent: `# Local ${relativePath}\nSAMPLE_KEY=local_value\n`,
      remoteContent: `# Remote ${relativePath}\nSAMPLE_KEY=remote_value_updated\n`
    }
  },

  async syncFile(projectId: string, relativePath: string, direction: SyncDirection): Promise<FileSyncResult> {
    if (ipc) return ipc.syncFile(projectId, relativePath, direction)
    const item = (mockState.files[projectId] || []).find((f) => f.relativePath === relativePath)
    if (item) markMockSynced(item)
    return { success: true, action: 'merged' }
  },

  async syncAll(projectId: string, direction: SyncDirection): Promise<SyncAllResult> {
    if (ipc) return ipc.syncAll(projectId, direction)
    ;(mockState.files[projectId] || []).forEach(markMockSynced)
    return { success: true, conflicts: [], errors: [] }
  },

  async selectDirectory(): Promise<string | null> {
    return ipc ? ipc.selectDirectory() : 'C:\\projects\\new-service'
  },

  async detectProjectConfig(localPath: string): Promise<ProjectManifest | null> {
    return ipc ? ipc.detectProjectConfig(localPath) : null
  },

  async saveProjectManifest(localPath: string, manifest: ProjectManifest): Promise<boolean> {
    return ipc ? ipc.saveProjectManifest(localPath, plain(manifest)) : true
  },

  async saveFileContent(projectId: string, relativePath: string, content: string): Promise<boolean> {
    if (ipc) return ipc.saveFileContent(projectId, relativePath, content)
    if (mockState.fileContents[relativePath]) mockState.fileContents[relativePath].local = content
    return true
  },

  async openWebStorm(localPath: string): Promise<boolean> {
    if (ipc) return ipc.openWebStorm(localPath)
    console.log('[Mock] Open WebStorm at:', localPath)
    return true
  },

  async openTerminal(localPath: string): Promise<boolean> {
    if (ipc) return ipc.openTerminal(localPath)
    console.log('[Mock] Open Terminal at:', localPath)
    return true
  },

  async openPath(targetPath: string): Promise<string> {
    if (ipc) return ipc.openPath(targetPath)
    console.log('[Mock] Open Explorer path:', targetPath)
    return ''
  },

  async openUrl(url: string): Promise<boolean> {
    if (ipc) return ipc.openUrl(url)
    window.open(url, '_blank', 'noopener')
    return true
  },

  async getGitStatus(localPath: string): Promise<GitStatus> {
    return ipc ? ipc.getGitStatus(localPath) : { branch: 'main', isClean: true, modifiedCount: 0 }
  },

  async getScripts(localPath: string): Promise<ProjectScript[]> {
    if (ipc) return ipc.getScripts(localPath)
    return [
      { name: 'dev', command: 'vite' },
      { name: 'build', command: 'vue-tsc && vite build' },
      { name: 'test', command: 'vitest run' }
    ]
  },

  async getReadme(localPath: string): Promise<string> {
    if (ipc) return ipc.getReadme(localPath)
    return `# Project Portal\n\nWelcome to the internal developer workspace.\n\n- Secrets are synced with the network share\n- [Project board](https://example.com)\n`
  },

  async getProjectLinks(projectId: string): Promise<{ links: ProjectLink[]; serverSynced: boolean }> {
    return ipc ? ipc.getLinks(projectId) : { links: plain(mockState.links), serverSynced: false }
  },

  async saveLinks(projectId: string, links: ProjectLink[]): Promise<LinkSyncResult> {
    if (ipc) return ipc.saveLinks(projectId, plain(links))
    mockState.links = plain(links)
    return { success: true, serverSynced: false, links: plain(links) }
  },

  async syncPortal(projectId: string): Promise<LinkSyncResult> {
    return ipc ? ipc.syncPortal(projectId) : { success: true, serverSynced: false, links: plain(mockState.links) }
  },

  async resolvePortalConflict(
    projectId: string,
    resolutions: Record<string, ConflictResolution>
  ): Promise<LinkSyncResult> {
    if (ipc) return ipc.resolvePortalConflict(projectId, plain(resolutions))
    return { success: true, serverSynced: false, links: plain(mockState.links) }
  },

  async runScript(projectId: string, scriptName: string): Promise<boolean> {
    if (ipc) return ipc.runScript(projectId, scriptName)
    console.log('[Mock] Run script:', scriptName)
    return true
  },

  async stopScript(projectId: string): Promise<boolean> {
    if (ipc) return ipc.stopScript(projectId)
    console.log('[Mock] Stop script for project:', projectId)
    return true
  },

  onScriptOutput(callback: (data: ScriptOutputEvent) => void): () => void {
    return ipc ? ipc.onScriptOutput(callback) : () => {}
  },

  onScriptExit(callback: (data: ScriptExitEvent) => void): () => void {
    return ipc ? ipc.onScriptExit(callback) : () => {}
  }
}
