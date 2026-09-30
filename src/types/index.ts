export type SyncStatus =
  | 'IN_SYNC'
  | 'LOCAL_AHEAD'
  | 'REMOTE_AHEAD'
  | 'LOCAL_ONLY'
  | 'REMOTE_ONLY'
  | 'CONFLICT'

export interface FileSyncItem {
  relativePath: string
  localExists: boolean
  remoteExists: boolean
  localHash?: string
  remoteHash?: string
  localMtime?: string
  remoteMtime?: string
  localSize?: number
  remoteSize?: number
  status: SyncStatus
}

export interface ProjectManifest {
  projectId: string
  remoteFolder: string
  files: Array<{ pattern: string; description?: string }>
  exclude?: string[]
}

export interface ProjectEntry {
  id: string
  name: string
  localPath: string
  remoteFolder?: string
  lastSynced?: string
}

export interface AppConfig {
  globalNetworkRoot: string
  projects: ProjectEntry[]
}

export interface ProjectScanResult {
  projectId: string
  localRoot: string
  remoteRoot: string
  files: FileSyncItem[]
}

export interface DiffResult {
  localContent: string
  remoteContent: string
}
