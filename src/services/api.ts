import type {
  AppConfig,
  ProjectScanResult,
  DiffResult,
  ProjectManifest,
  GitStatus,
  ProjectScript,
  ProjectLink
} from '../types'

declare global {
  interface Window {
    api?: {
      getAppConfig: () => Promise<AppConfig>
      saveAppConfig: (config: AppConfig) => Promise<boolean>
      scanProject: (projectId: string) => Promise<ProjectScanResult>
      getFileDiff: (projectId: string, relativePath: string) => Promise<DiffResult>
      syncFile: (projectId: string, relativePath: string, direction: 'push' | 'pull' | 'sync') => Promise<any>
      syncAll: (projectId: string, direction: 'push' | 'pull' | 'sync') => Promise<any>
      selectDirectory: () => Promise<string | null>
      detectProjectConfig: (localPath: string) => Promise<ProjectManifest | null>
      saveProjectManifest: (localPath: string, manifest: ProjectManifest) => Promise<boolean>
      saveFileContent: (projectId: string, relativePath: string, content: string) => Promise<boolean>
      openWebStorm: (localPath: string) => Promise<boolean>
      openTerminal: (localPath: string) => Promise<boolean>
      openPath: (targetPath: string) => Promise<string>
      openUrl: (url: string) => Promise<boolean>
      getGitStatus: (localPath: string) => Promise<GitStatus>
      getScripts: (localPath: string) => Promise<ProjectScript[]>
      getReadme: (localPath: string) => Promise<string>
      getManifest: (localPath: string) => Promise<ProjectManifest | null>
      getLinks: (projectId: string) => Promise<ProjectLink[]>
      saveLinks: (projectId: string, links: ProjectLink[]) => Promise<boolean>
      runScript: (projectId: string, scriptName: string) => Promise<boolean>
      stopScript: (projectId: string) => Promise<boolean>
      onScriptOutput: (
        callback: (data: { projectId: string; scriptName: string; data: string; isError: boolean }) => void
      ) => () => void
      onScriptExit: (
        callback: (data: { projectId: string; scriptName: string; code: number | null }) => void
      ) => () => void
    }
  }
}

// In-browser mock data for preview/development when not running inside Electron
const mockState = {
  config: {
    globalNetworkRoot: 'O:\\Environment\\GBEMB\\EP\\Creative Design\\03_Useful Bits\\09_Resources\\Development_Envs',
    projects: [
      {
        id: 'billing-platform',
        name: 'Billing Platform',
        localPath: 'C:\\projects\\billing-platform',
        remoteFolder: 'billing-platform',
        lastSynced: new Date(Date.now() - 1000 * 60 * 25).toISOString()
      },
      {
        id: 'auth-service',
        name: 'Auth Service',
        localPath: 'C:\\projects\\auth-service',
        remoteFolder: 'auth-service',
        lastSynced: new Date(Date.now() - 1000 * 60 * 60 * 4).toISOString()
      }
    ]
  },
  files: {
    'billing-platform': [
      {
        relativePath: '.env',
        localExists: true,
        remoteExists: true,
        status: 'IN_SYNC' as const,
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
        status: 'REMOTE_AHEAD' as const,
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
        status: 'LOCAL_AHEAD' as const,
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
        status: 'REMOTE_ONLY' as const,
        remoteMtime: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
        remoteSize: 850
      },
      {
        relativePath: 'scripts/temp.env',
        localExists: true,
        remoteExists: false,
        status: 'LOCAL_ONLY' as const,
        localMtime: new Date().toISOString(),
        localSize: 120
      }
    ],
    'auth-service': [
      {
        relativePath: '.env',
        localExists: true,
        remoteExists: true,
        status: 'IN_SYNC' as const,
        localHash: 'h_auth',
        remoteHash: 'h_auth',
        localMtime: new Date().toISOString(),
        remoteMtime: new Date().toISOString(),
        localSize: 320,
        remoteSize: 320
      }
    ]
  },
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
  }
}

export const apiService = {
  isElectron: (): boolean => !!window.api,

  async getAppConfig(): Promise<AppConfig> {
    if (window.api) return window.api.getAppConfig()
    return JSON.parse(JSON.stringify(mockState.config))
  },

  async saveAppConfig(config: AppConfig): Promise<boolean> {
    const raw = JSON.parse(JSON.stringify(config))
    if (window.api) return window.api.saveAppConfig(raw)
    mockState.config = raw
    return true
  },

  async scanProject(projectId: string): Promise<ProjectScanResult> {
    if (window.api) return window.api.scanProject(projectId)
    const project = mockState.config.projects.find((p) => p.id === projectId)
    return {
      projectId,
      localRoot: project?.localPath || `C:\\projects\\${projectId}`,
      remoteRoot: `${mockState.config.globalNetworkRoot}\\${project?.remoteFolder || projectId}`,
      files: (mockState.files as any)[projectId] || []
    }
  },

  async getFileDiff(projectId: string, relativePath: string): Promise<DiffResult> {
    if (window.api) return window.api.getFileDiff(projectId, relativePath)
    const contents = (mockState.fileContents as any)[relativePath]
    if (contents) {
      return { localContent: contents.local, remoteContent: contents.remote }
    }
    return {
      localContent: `# Local ${relativePath}\nSAMPLE_KEY=local_value\n`,
      remoteContent: `# Remote ${relativePath}\nSAMPLE_KEY=remote_value_updated\n`
    }
  },

  async syncFile(
    projectId: string,
    relativePath: string,
    direction: 'push' | 'pull' | 'sync'
  ): Promise<any> {
    if (window.api) return window.api.syncFile(projectId, relativePath, direction)
    const list = (mockState.files as any)[projectId] || []
    const item = list.find((f: any) => f.relativePath === relativePath)
    if (item) {
      item.status = 'IN_SYNC'
      item.localExists = true
      item.remoteExists = true
      const now = new Date().toISOString()
      item.localMtime = now
      item.remoteMtime = now
    }
    return { success: true, action: 'merged' }
  },

  async syncAll(projectId: string, direction: 'push' | 'pull' | 'sync'): Promise<any> {
    if (window.api) return window.api.syncAll(projectId, direction)
    const list = (mockState.files as any)[projectId] || []
    list.forEach((item: any) => {
      item.status = 'IN_SYNC'
      item.localExists = true
      item.remoteExists = true
      const now = new Date().toISOString()
      item.localMtime = now
      item.remoteMtime = now
    })
    return { success: true, conflicts: [] }
  },

  async selectDirectory(): Promise<string | null> {
    if (window.api) return window.api.selectDirectory()
    return 'C:\\projects\\new-service'
  },

  async detectProjectConfig(localPath: string): Promise<ProjectManifest | null> {
    if (window.api) return window.api.detectProjectConfig(localPath)
    return null
  },

  async saveProjectManifest(localPath: string, manifest: ProjectManifest): Promise<boolean> {
    if (window.api) return window.api.saveProjectManifest(localPath, manifest)
    return true
  },

  async saveFileContent(projectId: string, relativePath: string, content: string): Promise<boolean> {
    if (window.api) return window.api.saveFileContent(projectId, relativePath, content)
    if ((mockState.fileContents as any)[relativePath]) {
      ;(mockState.fileContents as any)[relativePath].local = content
    }
    return true
  },

  async openWebStorm(localPath: string): Promise<boolean> {
    if (window.api) return window.api.openWebStorm(localPath)
    console.log('[Mock] Open WebStorm at:', localPath)
    return true
  },

  async openTerminal(localPath: string): Promise<boolean> {
    if (window.api) return window.api.openTerminal(localPath)
    console.log('[Mock] Open Terminal at:', localPath)
    return true
  },

  async openPath(targetPath: string): Promise<string> {
    if (window.api) return window.api.openPath(targetPath)
    console.log('[Mock] Open Explorer path:', targetPath)
    return ''
  },

  async openUrl(url: string): Promise<boolean> {
    if (window.api) return window.api.openUrl(url)
    window.open(url, '_blank')
    return true
  },

  async getGitStatus(localPath: string): Promise<GitStatus> {
    if (window.api) return window.api.getGitStatus(localPath)
    return { branch: 'main', isClean: true, modifiedCount: 0 }
  },

  async getScripts(localPath: string): Promise<ProjectScript[]> {
    if (window.api) return window.api.getScripts(localPath)
    return [
      { name: 'dev', command: 'vite' },
      { name: 'build', command: 'vue-tsc && vite build' },
      { name: 'test', command: 'vitest run' }
    ]
  },

  async getReadme(localPath: string): Promise<string> {
    if (window.api) return window.api.getReadme(localPath)
    return `# Project Portal\n\nWelcome to the internal developer workspace.\n\n- Secrets are synced automatically\n- Scripts run with loaded environment variables\n`
  },

  async getManifest(localPath: string): Promise<ProjectManifest | null> {
    if (window.api && typeof window.api.getManifest === 'function') {
      try {
        return await window.api.getManifest(localPath)
      } catch (err) {
        console.warn('IPC getManifest error:', err)
      }
    }
    return null
  },

  async getProjectLinks(projectId: string, localPath: string): Promise<{ links: ProjectLink[]; serverSynced: boolean }> {
    // 1. Read existing localStorage cache first
    let cachedLinks: ProjectLink[] = []
    try {
      const cached = localStorage.getItem(`envsync_links_${projectId}`)
      if (cached) {
        const parsed = JSON.parse(cached)
        if (Array.isArray(parsed)) cachedLinks = parsed
      }
    } catch {}

    // 2. Pass local cache to IPC getLinks so main process can auto-sync/reconcile with remote portal.json
    if (window.api && typeof window.api.getLinks === 'function') {
      try {
        const res = await window.api.getLinks(projectId, cachedLinks)
        if (res && Array.isArray(res.links)) {
          try {
            localStorage.setItem(`envsync_links_${projectId}`, JSON.stringify(res.links))
          } catch {}
          return { links: res.links, serverSynced: !!res.serverSynced }
        } else if (Array.isArray(res)) {
          try {
            localStorage.setItem(`envsync_links_${projectId}`, JSON.stringify(res))
          } catch {}
          return { links: res, serverSynced: true }
        }
      } catch (err) {
        console.warn('IPC getLinks error:', err)
      }
    }

    // 3. Fallback to local manifest via IPC
    if (window.api && typeof window.api.getManifest === 'function') {
      try {
        const manifest = await window.api.getManifest(localPath)
        if (manifest && Array.isArray(manifest.links) && manifest.links.length > 0) {
          try {
            localStorage.setItem(`envsync_links_${projectId}`, JSON.stringify(manifest.links))
          } catch {}
          return { links: manifest.links, serverSynced: false }
        }
      } catch (err) {
        console.warn('IPC getManifest links error:', err)
      }
    }

    return { links: cachedLinks, serverSynced: false }
  },

  async saveLinks(projectId: string, links: ProjectLink[]): Promise<{ success: boolean; serverSynced: boolean }> {
    const plainLinks = JSON.parse(JSON.stringify(links))
    // 1. Immediately cache in localStorage for instant persistence
    try {
      localStorage.setItem(`envsync_links_${projectId}`, JSON.stringify(plainLinks))
    } catch {}

    // 2. Persist to project manifest file and remote portal.json
    if (window.api && typeof window.api.saveLinks === 'function') {
      try {
        const res = await window.api.saveLinks(projectId, plainLinks)
        if (typeof res === 'object' && res !== null) {
          return { success: !!res.success, serverSynced: !!res.serverSynced }
        }
        return { success: true, serverSynced: true }
      } catch (err) {
        console.warn('IPC saveLinks error:', err)
        return { success: true, serverSynced: false }
      }
    }
    return { success: true, serverSynced: false }
  },

  async pullPortal(projectId: string): Promise<{ success: boolean; portalData?: any; error?: string }> {
    if (window.api && typeof window.api.pullPortal === 'function') {
      try {
        const res = await window.api.pullPortal(projectId)
        if (res && res.success && res.portalData && Array.isArray(res.portalData.links)) {
          try {
            localStorage.setItem(`envsync_links_${projectId}`, JSON.stringify(res.portalData.links))
          } catch {}
        }
        return res
      } catch (err: any) {
        console.warn('IPC pullPortal error:', err)
        return { success: false, error: err?.message || 'Failed to pull portal metadata' }
      }
    }
    return { success: false, error: 'IPC not available' }
  },

  async pushPortal(projectId: string, portalData?: any): Promise<{ success: boolean; portalData?: any; error?: string }> {
    const plainData = portalData ? JSON.parse(JSON.stringify(portalData)) : undefined
    if (window.api && typeof window.api.pushPortal === 'function') {
      try {
        const res = await window.api.pushPortal(projectId, plainData)
        if (res && res.success && res.portalData && Array.isArray(res.portalData.links)) {
          try {
            localStorage.setItem(`envsync_links_${projectId}`, JSON.stringify(res.portalData.links))
          } catch {}
        }
        return res
      } catch (err: any) {
        console.warn('IPC pushPortal error:', err)
        return { success: false, error: err?.message || 'Failed to push portal metadata' }
      }
    }
    return { success: false, error: 'IPC not available' }
  },

  async syncPortal(projectId: string): Promise<{ success: boolean; portalData?: any; error?: string }> {
    if (window.api && typeof window.api.syncPortal === 'function') {
      try {
        const res = await window.api.syncPortal(projectId)
        if (res && res.success && res.portalData && Array.isArray(res.portalData.links)) {
          try {
            localStorage.setItem(`envsync_links_${projectId}`, JSON.stringify(res.portalData.links))
          } catch {}
        }
        return res
      } catch (err: any) {
        console.warn('IPC syncPortal error:', err)
        return { success: false, error: err?.message || 'Failed to sync portal' }
      }
    }
    return { success: false, error: 'IPC not available' }
  },

  async resolvePortalConflict(
    projectId: string,
    resolutions: Record<string, 'local' | 'remote' | 'both'>
  ): Promise<any> {
    if (window.api && (window.api as any).resolvePortalConflict) {
      try {
        const cleanResolutions = JSON.parse(JSON.stringify(resolutions))
        const res = await (window.api as any).resolvePortalConflict(projectId, cleanResolutions)
        if (res && res.success && Array.isArray(res.links)) {
          try {
            localStorage.setItem(`envsync_links_${projectId}`, JSON.stringify(res.links))
          } catch {}
        }
        return res
      } catch (err: any) {
        console.warn('IPC resolvePortalConflict error:', err)
        return { success: false, error: err?.message || 'Failed to resolve portal conflict' }
      }
    }
    return { success: false, error: 'IPC not available' }
  },

  async runScript(projectId: string, scriptName: string): Promise<boolean> {
    if (window.api) return window.api.runScript(projectId, scriptName)
    console.log('[Mock] Run script:', scriptName)
    return true
  },

  async stopScript(projectId: string): Promise<boolean> {
    if (window.api) return window.api.stopScript(projectId)
    console.log('[Mock] Stop script for project:', projectId)
    return true
  },

  onScriptOutput(callback: (data: { projectId: string; scriptName: string; data: string; isError: boolean }) => void): () => void {
    if (window.api) return window.api.onScriptOutput(callback)
    return () => {}
  },

  onScriptExit(callback: (data: { projectId: string; scriptName: string; code: number | null }) => void): () => void {
    if (window.api) return window.api.onScriptExit(callback)
    return () => {}
  }
}

