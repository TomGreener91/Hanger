import { app, BrowserWindow, ipcMain, dialog, shell } from 'electron'
import path from 'path'
import fs from 'fs'
const fsp = fs.promises
import crypto from 'crypto'
import fg from 'fast-glob'
import { exec, spawn, ChildProcess } from 'child_process'

process.env.DIST = path.join(__dirname, '../dist')
process.env.VITE_PUBLIC = app.isPackaged ? process.env.DIST : path.join(process.env.DIST, '../public')

let win: BrowserWindow | null = null

interface AppConfig {
  globalNetworkRoot: string
  projects: Array<{
    id: string
    name: string
    localPath: string
    remoteFolder?: string
    lastSynced?: string
  }>
}

interface ProjectManifest {
  projectId: string
  remoteFolder: string
  files: Array<{ pattern: string; description?: string }>
  exclude?: string[]
}

const CONFIG_FILE = path.join(app.getPath('userData'), 'env-sync-config.json')

async function loadConfig(): Promise<AppConfig> {
  try {
    const raw = await fsp.readFile(CONFIG_FILE, 'utf-8')
    return JSON.parse(raw)
  } catch {}

  // Fallback migration from legacy AppData folders if name changed
  const legacyCandidates = [
    path.join(app.getPath('appData'), 'env-sync-desktop', 'env-sync-config.json'),
    path.join(app.getPath('appData'), 'cd-dev-project-management', 'env-sync-config.json'),
    path.join(app.getPath('appData'), 'CD Dev Project Management', 'env-sync-config.json')
  ]

  for (const legacyPath of legacyCandidates) {
    try {
      const rawLegacy = await fsp.readFile(legacyPath, 'utf-8')
      const config = JSON.parse(rawLegacy)
      await saveConfig(config)
      return config
    } catch {}
  }

  return {
    globalNetworkRoot: 'O:\\Environment\\GBEMB\\EP\\Creative Design\\03_Useful Bits\\09_Resources\\Development_Envs',
    projects: []
  }
}

async function saveConfig(config: AppConfig): Promise<void> {
  await fsp.mkdir(path.dirname(CONFIG_FILE), { recursive: true })
  await fsp.writeFile(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf-8')
}

function createWindow() {
  const preloadMjs = path.join(__dirname, 'preload.mjs')
  const preloadJs = path.join(__dirname, 'preload.js')
  const preloadPath = fs.existsSync(preloadMjs) ? preloadMjs : preloadJs
  const iconPath = path.join(__dirname, '../public/icon.png')

  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'CD Dev Project Management',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: preloadPath,
      nodeIntegration: false,
      contextIsolation: true
    }
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    win.loadFile(path.join(process.env.DIST, 'index.html'))
  }
}

app.whenReady().then(() => {
  app.setName('CD Dev Project Management')
  createWindow()

  // IPC Handlers
  ipcMain.handle('app:get-config', async () => {
    return await loadConfig()
  })

  ipcMain.handle('app:save-config', async (_, config: AppConfig) => {
    await saveConfig(config)
    return true
  })

  ipcMain.handle('dialog:select-directory', async () => {
    if (!win) return null
    const res = await dialog.showOpenDialog(win, {
      properties: ['openDirectory']
    })
    return res.canceled ? null : res.filePaths[0]
  })

  function getRemoteProjectRoot(globalNetworkRoot: string, remoteFolder: string): string {
    return path.join(globalNetworkRoot, remoteFolder)
  }

  function getRemoteSecretsRoot(globalNetworkRoot: string, remoteFolder: string): string {
    return path.join(globalNetworkRoot, remoteFolder, 'secrets')
  }

  ipcMain.handle('project:detect-config', async (_, localPath: string) => {
    const manifestPath = path.join(localPath, '.envsync.json')
    try {
      const raw = await fsp.readFile(manifestPath, 'utf-8')
      return JSON.parse(raw) as ProjectManifest
    } catch {
      return null
    }
  })

  ipcMain.handle('project:save-manifest', async (_, localPath: string, manifest: ProjectManifest) => {
    const manifestPath = path.join(localPath, '.envsync.json')
    await fsp.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8')
    return true
  })

  ipcMain.handle('project:scan', async (_, projectId: string) => {
    const config = await loadConfig()
    const project = config.projects.find(
      (p) =>
        p.id === projectId ||
        p.id.toLowerCase() === projectId.toLowerCase() ||
        p.name.toLowerCase() === projectId.toLowerCase()
    )
    if (!project) throw new Error(`Project ${projectId} not found`)

    // Load in-repo manifest if present
    const manifestPath = path.join(project.localPath, '.envsync.json')
    let manifest: ProjectManifest | null = null
    try {
      manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
    } catch {
      manifest = {
        projectId: project.id,
        remoteFolder: project.remoteFolder || project.id,
        files: [{ pattern: '**/.env*' }],
        exclude: ['**/.env.example', '**/.envsync.json', '**/node_modules/**', '**/.git/**']
      }
    }

    const remoteFolder = manifest.remoteFolder || project.remoteFolder || project.id
    const remoteSecretsRoot = getRemoteSecretsRoot(config.globalNetworkRoot, remoteFolder)
    const patterns = manifest.files.map((f) => f.pattern)
    const exclude = Array.from(
      new Set([
        ...(manifest.exclude || []),
        '**/.env.example',
        '**/.envsync.json',
        '**/node_modules/**',
        '**/.git/**'
      ])
    )

    const localCwd = fg.convertPathToPattern(project.localPath)
    const remoteCwd = fg.convertPathToPattern(remoteSecretsRoot)

    const [localFiles, remoteFiles] = await Promise.all([
      fg(patterns, { cwd: localCwd, dot: true, ignore: exclude }).catch(() => []),
      fg(patterns, { cwd: remoteCwd, dot: true, ignore: exclude }).catch(() => [])
    ])

    const allPaths = Array.from(
      new Set([...localFiles, ...remoteFiles].map((p) => p.replace(/\\/g, '/')))
    )

    const fileStatuses = await Promise.all(
      allPaths.map(async (relPath) => {
        const localFile = path.join(project.localPath, relPath)
        const remoteFile = path.join(remoteSecretsRoot, relPath)

        const [localStat, remoteStat] = await Promise.all([
          fsp.stat(localFile).catch(() => null),
          fsp.stat(remoteFile).catch(() => null)
        ])

        if (!localStat && remoteStat) {
          return {
            relativePath: relPath,
            localExists: false,
            remoteExists: true,
            status: 'REMOTE_ONLY',
            remoteMtime: remoteStat.mtime.toISOString(),
            remoteSize: remoteStat.size
          }
        }

        if (localStat && !remoteStat) {
          return {
            relativePath: relPath,
            localExists: true,
            remoteExists: false,
            status: 'LOCAL_ONLY',
            localMtime: localStat.mtime.toISOString(),
            localSize: localStat.size
          }
        }

        const [localBuf, remoteBuf] = await Promise.all([
          fsp.readFile(localFile),
          fsp.readFile(remoteFile)
        ])

        const localHash = crypto.createHash('sha256').update(localBuf).digest('hex')
        const remoteHash = crypto.createHash('sha256').update(remoteBuf).digest('hex')

        let status = 'IN_SYNC'
        if (localHash !== remoteHash) {
          status = localStat!.mtime > remoteStat!.mtime ? 'LOCAL_AHEAD' : 'REMOTE_AHEAD'
        }

        return {
          relativePath: relPath,
          localExists: true,
          remoteExists: true,
          localHash,
          remoteHash,
          localMtime: localStat!.mtime.toISOString(),
          remoteMtime: remoteStat!.mtime.toISOString(),
          localSize: localStat!.size,
          remoteSize: remoteStat!.size,
          status
        }
      })
    )

    return {
      projectId: project.id,
      localRoot: project.localPath,
      remoteRoot: remoteSecretsRoot,
      files: fileStatuses
    }
  })

function findProject(config: AppConfig, projectId: string) {
  return config.projects.find(
    (p) =>
      p.id === projectId ||
      p.id.toLowerCase() === projectId.toLowerCase() ||
      p.name.toLowerCase() === projectId.toLowerCase()
  )
}

  ipcMain.handle('project:get-diff', async (_, projectId: string, relativePath: string) => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    const manifestPath = path.join(project.localPath, '.envsync.json')
    let remoteFolder = project.remoteFolder || project.id
    try {
      const manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
      remoteFolder = manifest.remoteFolder || remoteFolder
    } catch {}

    const remoteSecretsRoot = getRemoteSecretsRoot(config.globalNetworkRoot, remoteFolder)
    const localFile = path.join(project.localPath, relativePath)
    const remoteFile = path.join(remoteSecretsRoot, relativePath)

    const [localContent, remoteContent] = await Promise.all([
      fsp.readFile(localFile, 'utf-8').catch(() => ''),
      fsp.readFile(remoteFile, 'utf-8').catch(() => '')
    ])

    return { localContent, remoteContent }
  })

interface SyncResult {
  success: boolean
  conflict?: boolean
  conflictingKeys?: string[]
  action?: 'pushed' | 'pulled' | 'merged' | 'already-synced'
  error?: string
}

function parseSecretVarsFromContent(content: string, isJson: boolean): Record<string, string> {
  const result: Record<string, string> = {}
  if (!content || !content.trim()) return result
  if (isJson) {
    try {
      const data = JSON.parse(content)
      const values = data?.Values && typeof data.Values === 'object' ? data.Values : data
      if (values && typeof values === 'object') {
        for (const [k, v] of Object.entries(values)) {
          result[k] = typeof v === 'object' ? JSON.stringify(v) : String(v)
        }
      }
      return result
    } catch {
      return result
    }
  }

  const lines = content.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim()
      let val = trimmed.slice(eqIdx + 1).trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1)
      }
      result[key] = val
    }
  }
  return result
}

async function syncSingleFile(
  localRoot: string,
  remoteSecretsRoot: string,
  relativePath: string,
  direction: 'push' | 'pull' | 'sync'
): Promise<SyncResult> {
  const localFile = path.join(localRoot, relativePath)
  const remoteFile = path.join(remoteSecretsRoot, relativePath)
  const author = process.env.USERNAME || process.env.USER || 'developer'
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')

  if (direction === 'push') {
    const localStat = await fsp.stat(localFile).catch(() => null)
    if (!localStat) return { success: false, error: 'Local file not found' }

    await fsp.mkdir(path.dirname(remoteFile), { recursive: true })
    try {
      const historyDir = path.join(remoteSecretsRoot, '.history', path.dirname(relativePath))
      await fsp.mkdir(historyDir, { recursive: true })
      const backupName = `${path.basename(relativePath)}_${timestamp}_${author}`
      await fsp.copyFile(remoteFile, path.join(historyDir, backupName))
    } catch {}

    const content = await fsp.readFile(localFile)
    const tmp = `${remoteFile}.tmp`
    await fsp.writeFile(tmp, content)
    await fsp.rename(tmp, remoteFile)
    return { success: true, action: 'pushed' }
  } else if (direction === 'pull') {
    const remoteStat = await fsp.stat(remoteFile).catch(() => null)
    if (!remoteStat) return { success: false, error: 'Remote file not found' }

    await fsp.mkdir(path.dirname(localFile), { recursive: true })
    const content = await fsp.readFile(remoteFile)
    const tmp = `${localFile}.tmp`
    await fsp.writeFile(tmp, content)
    await fsp.rename(tmp, localFile)
    return { success: true, action: 'pulled' }
  } else {
    // direction === 'sync' (smart bi-directional merge)
    const localStat = await fsp.stat(localFile).catch(() => null)
    const remoteStat = await fsp.stat(remoteFile).catch(() => null)

    if (localStat && !remoteStat) {
      await fsp.mkdir(path.dirname(remoteFile), { recursive: true })
      await fsp.copyFile(localFile, remoteFile)
      return { success: true, action: 'pushed' }
    }

    if (!localStat && remoteStat) {
      await fsp.mkdir(path.dirname(localFile), { recursive: true })
      await fsp.copyFile(remoteFile, localFile)
      return { success: true, action: 'pulled' }
    }

    if (!localStat && !remoteStat) {
      return { success: false, error: 'File does not exist on local or server' }
    }

    const localContent = await fsp.readFile(localFile, 'utf-8')
    const remoteContent = await fsp.readFile(remoteFile, 'utf-8')

    if (localContent === remoteContent) {
      return { success: true, action: 'already-synced' }
    }

    const isJson = relativePath.endsWith('.json')
    const localVars = parseSecretVarsFromContent(localContent, isJson)
    const remoteVars = parseSecretVarsFromContent(remoteContent, isJson)

    // Check for conflicting keys
    const conflictingKeys: string[] = []
    for (const [k, v] of Object.entries(localVars)) {
      if (Object.prototype.hasOwnProperty.call(remoteVars, k) && remoteVars[k] !== v) {
        conflictingKeys.push(k)
      }
    }

    if (conflictingKeys.length > 0) {
      return { success: false, conflict: true, conflictingKeys }
    }

    // Auto-merge non-conflicting keys
    let mergedContent = localContent
    if (isJson) {
      try {
        const localData = JSON.parse(localContent || '{}')
        const remoteData = JSON.parse(remoteContent || '{}')
        const target = localData.Values || localData
        const source = remoteData.Values || remoteData
        for (const [k, v] of Object.entries(source)) {
          if (!Object.prototype.hasOwnProperty.call(target, k)) {
            target[k] = v
          }
        }
        mergedContent = JSON.stringify(localData, null, 2) + '\n'
      } catch {
        return { success: false, conflict: true }
      }
    } else {
      const missingKeysFromRemote: string[] = []
      for (const [k, v] of Object.entries(remoteVars)) {
        if (!Object.prototype.hasOwnProperty.call(localVars, k)) {
          const formatted = v.includes(' ') || v.includes('"') ? `"${v}"` : v
          missingKeysFromRemote.push(`${k}=${formatted}`)
        }
      }
      if (missingKeysFromRemote.length > 0) {
        const trimmed = mergedContent.trimEnd()
        mergedContent = `${trimmed}\n\n# Synced from server\n${missingKeysFromRemote.join('\n')}\n`
      }
    }

    // Backup remote to .history before writing
    try {
      const historyDir = path.join(remoteSecretsRoot, '.history', path.dirname(relativePath))
      await fsp.mkdir(historyDir, { recursive: true })
      const backupName = `${path.basename(relativePath)}_${timestamp}_${author}`
      await fsp.copyFile(remoteFile, path.join(historyDir, backupName))
    } catch {}

    await fsp.writeFile(localFile, mergedContent, 'utf-8')
    await fsp.writeFile(remoteFile, mergedContent, 'utf-8')

    return { success: true, action: 'merged' }
  }
}

  ipcMain.handle('project:sync-file', async (_, projectId: string, relativePath: string, direction: 'push' | 'pull' | 'sync') => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    const manifestPath = path.join(project.localPath, '.envsync.json')
    let remoteFolder = project.remoteFolder || project.id
    try {
      const manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
      remoteFolder = manifest.remoteFolder || remoteFolder
    } catch {}

    const remoteSecretsRoot = getRemoteSecretsRoot(config.globalNetworkRoot, remoteFolder)
    return await syncSingleFile(project.localPath, remoteSecretsRoot, relativePath, direction)
  })

  ipcMain.handle('project:sync-all', async (_, projectId: string, direction: 'push' | 'pull' | 'sync') => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    const manifestPath = path.join(project.localPath, '.envsync.json')
    let manifest: ProjectManifest | null = null
    try {
      manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
    } catch {
      manifest = {
        projectId: project.id,
        remoteFolder: project.remoteFolder || project.id,
        files: [{ pattern: '**/.env*' }],
        exclude: ['**/.env.example', '**/.envsync.json', '**/node_modules/**', '**/.git/**']
      }
    }

    const remoteFolder = manifest.remoteFolder || project.remoteFolder || project.id
    const remoteSecretsRoot = getRemoteSecretsRoot(config.globalNetworkRoot, remoteFolder)
    const patterns = manifest.files.map((f) => f.pattern)
    const exclude = Array.from(
      new Set([
        ...(manifest.exclude || []),
        '**/.env.example',
        '**/.envsync.json',
        '**/node_modules/**',
        '**/.git/**'
      ])
    )

    const localCwd = fg.convertPathToPattern(project.localPath)
    const remoteCwd = fg.convertPathToPattern(remoteSecretsRoot)

    const [localFiles, remoteFiles] = await Promise.all([
      fg(patterns, { cwd: localCwd, dot: true, ignore: exclude }).catch(() => []),
      fg(patterns, { cwd: remoteCwd, dot: true, ignore: exclude }).catch(() => [])
    ])

    const allPaths = Array.from(
      new Set([...localFiles, ...remoteFiles].map((p) => p.replace(/\\/g, '/')))
    )

    const results = await Promise.all(
      allPaths.map((relPath) => syncSingleFile(project.localPath, remoteSecretsRoot, relPath, direction))
    )

    const conflicts = allPaths.filter((_, idx) => results[idx]?.conflict)

    return {
      success: conflicts.length === 0,
      conflicts,
      results
    }
  })

  ipcMain.handle('project:save-file-content', async (_, projectId: string, relativePath: string, content: string) => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    const localFile = path.join(project.localPath, relativePath)
    await fsp.mkdir(path.dirname(localFile), { recursive: true })
    const tmp = `${localFile}.tmp`
    await fsp.writeFile(tmp, content, 'utf-8')
    await fsp.rename(tmp, localFile)
    return true
  })

  // --- Portal & Developer Hub Handlers ---
  const runningScripts = new Map<string, ChildProcess>()

  async function loadLocalEnvVariables(localPath: string): Promise<Record<string, string>> {
    const envVars: Record<string, string> = {}
    try {
      const envFiles = await fg(['**/.env*', '!**/.env.example', '!**/node_modules/**'], {
        cwd: fg.convertPathToPattern(localPath),
        dot: true,
        absolute: true
      })
      for (const filePath of envFiles) {
        try {
          const content = await fsp.readFile(filePath, 'utf-8')
          const lines = content.split(/\r?\n/)
          for (const line of lines) {
            const trimmed = line.trim()
            if (!trimmed || trimmed.startsWith('#')) continue
            const eqIdx = trimmed.indexOf('=')
            if (eqIdx > 0) {
              const key = trimmed.slice(0, eqIdx).trim()
              let val = trimmed.slice(eqIdx + 1).trim()
              if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.slice(1, -1)
              }
              envVars[key] = val
            }
          }
        } catch {}
      }
    } catch {}
    return envVars
  }

  ipcMain.handle('project:open-webstorm', async (_, localPath: string) => {
    return new Promise<boolean>((resolve) => {
      exec(`webstorm.cmd "${localPath}"`, (err) => {
        if (!err) return resolve(true)
        const toolboxCmd = path.join(process.env.LOCALAPPDATA || '', 'JetBrains', 'Toolbox', 'scripts', 'webstorm.cmd')
        if (fs.existsSync(toolboxCmd)) {
          exec(`"${toolboxCmd}" "${localPath}"`, (err2) => {
            if (!err2) return resolve(true)
            shell.openPath(localPath)
            resolve(false)
          })
        } else {
          shell.openPath(localPath)
          resolve(false)
        }
      })
    })
  })

  ipcMain.handle('project:open-terminal', async (_, localPath: string) => {
    exec(`wt.exe -d "${localPath}"`, (err) => {
      if (err) {
        spawn('powershell.exe', ['-NoExit', '-Command', `Set-Location "${localPath}"`], {
          detached: true,
          stdio: 'ignore'
        }).unref()
      }
    })
    return true
  })

  ipcMain.handle('project:open-path', async (_, targetPath: string) => {
    return await shell.openPath(targetPath)
  })

  ipcMain.handle('project:open-url', async (_, url: string) => {
    await shell.openExternal(url)
    return true
  })

  ipcMain.handle('project:get-git-status', async (_, localPath: string) => {
    return new Promise((resolve) => {
      exec('git rev-parse --abbrev-ref HEAD', { cwd: localPath }, (err, stdout) => {
        if (err) {
          return resolve({ branch: 'Not a Git Repo', isClean: true, modifiedCount: 0 })
        }
        const branch = stdout.trim()
        exec('git status --porcelain', { cwd: localPath }, (statusErr, statusOut) => {
          if (statusErr) {
            return resolve({ branch, isClean: true, modifiedCount: 0 })
          }
          const lines = statusOut.split('\n').filter((l) => l.trim().length > 0)
          resolve({
            branch,
            isClean: lines.length === 0,
            modifiedCount: lines.length
          })
        })
      })
    })
  })

  ipcMain.handle('project:get-scripts', async (_, localPath: string) => {
    const pkgPath = path.join(localPath, 'package.json')
    try {
      const raw = await fsp.readFile(pkgPath, 'utf-8')
      const pkg = JSON.parse(raw)
      if (pkg.scripts && typeof pkg.scripts === 'object') {
        return Object.entries(pkg.scripts).map(([name, command]) => ({
          name,
          command: String(command)
        }))
      }
    } catch {}
    return []
  })

  ipcMain.handle('project:get-readme', async (_, localPath: string) => {
    const candidates = ['README.md', 'readme.md', 'Readme.md', 'README.MD']
    for (const name of candidates) {
      const p = path.join(localPath, name)
      try {
        return await fsp.readFile(p, 'utf-8')
      } catch {}
    }
    return ''
  })

  ipcMain.handle('project:get-manifest', async (_, localPath: string) => {
    const manifestPath = path.join(localPath, '.envsync.json')
    try {
      const raw = await fsp.readFile(manifestPath, 'utf-8')
      return JSON.parse(raw)
    } catch {
      return null
    }
  })

interface ReconcileLinksParams {
  localLinks: any[]
  remoteLinks: any[]
  localMtime: number
  remoteMtime: number
}

function reconcileProjectLinks(params: ReconcileLinksParams): any[] {
  const { localLinks, remoteLinks, localMtime, remoteMtime } = params

  const remoteMap = new Map<string, any>()
  for (const r of remoteLinks) {
    if (!r) continue
    const key = (r.id || r.url || '').toLowerCase().trim()
    if (key) remoteMap.set(key, r)
  }

  const localMap = new Map<string, any>()
  for (const l of localLinks) {
    if (!l) continue
    const key = (l.id || l.url || '').toLowerCase().trim()
    if (key) localMap.set(key, l)
  }

  const allKeys = Array.from(new Set([...remoteMap.keys(), ...localMap.keys()]))
  const result: any[] = []

  for (const key of allKeys) {
    const rLink = remoteMap.get(key)
    const lLink = localMap.get(key)

    if (rLink && !lLink) {
      result.push(rLink)
    } else if (lLink && !rLink) {
      result.push(lLink)
    } else if (rLink && lLink) {
      const rTime = rLink.updatedAt ? new Date(rLink.updatedAt).getTime() : 0
      const lTime = lLink.updatedAt ? new Date(lLink.updatedAt).getTime() : 0

      if (rTime > lTime) {
        result.push(rLink)
      } else if (lTime > rTime) {
        result.push(lLink)
      } else {
        // Equal updatedAt (e.g. manual edit in text editor outside the app)
        const rSig = `${rLink.title || ''}|${rLink.url || ''}|${rLink.category || ''}`
        const lSig = `${lLink.title || ''}|${lLink.url || ''}|${lLink.category || ''}`
        if (rSig === lSig) {
          result.push(rLink)
        } else {
          // Fields differ: check which file was modified on disk more recently
          if (remoteMtime > localMtime) {
            result.push(rLink)
          } else if (localMtime > remoteMtime) {
            result.push(lLink)
          } else {
            result.push(rLink)
          }
        }
      }
    }
  }

  return result
}

  ipcMain.handle('project:get-links', async (_, projectId: string) => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) return { links: [], serverSynced: false }

    // 1. Read local manifest
    const manifestPath = path.join(project.localPath, '.envsync.json')
    let localManifest: any = null
    let localStat: any = null
    try {
      localStat = await fsp.stat(manifestPath).catch(() => null)
      localManifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
    } catch {}

    // 2. Read remote portal.json (fallback to .envsync.json if not yet migrated)
    const remoteFolder = localManifest?.remoteFolder || project.remoteFolder || project.id
    const remoteProjectRoot = getRemoteProjectRoot(config.globalNetworkRoot, remoteFolder)
    const remotePortalPath = path.join(remoteProjectRoot, 'portal.json')
    const legacyRemotePath = path.join(remoteProjectRoot, '.envsync.json')

    let remotePortalData: any = null
    let remoteStat: any = null
    try {
      remoteStat = await fsp.stat(remotePortalPath).catch(() => null)
      remotePortalData = JSON.parse(await fsp.readFile(remotePortalPath, 'utf-8'))
    } catch {
      try {
        remoteStat = await fsp.stat(legacyRemotePath).catch(() => null)
        remotePortalData = JSON.parse(await fsp.readFile(legacyRemotePath, 'utf-8'))
      } catch {}
    }

    const localLinks: any[] = Array.isArray(localManifest?.links) ? localManifest.links : []
    const remoteLinks: any[] = Array.isArray(remotePortalData?.links) ? remotePortalData.links : []

    // 3. Reconcile links intelligently (mtime tie-breaking on equal timestamps)
    const mergedLinks = reconcileProjectLinks({
      localLinks,
      remoteLinks,
      localMtime: localStat?.mtimeMs || 0,
      remoteMtime: remoteStat?.mtimeMs || 0
    })

    // 4. Sync updates into local manifest if changed
    if (localManifest && JSON.stringify(localLinks) !== JSON.stringify(mergedLinks)) {
      try {
        localManifest.links = mergedLinks
        await fsp.writeFile(manifestPath, JSON.stringify(localManifest, null, 2), 'utf-8')
      } catch {}
    }

    return {
      links: mergedLinks,
      serverSynced: remotePortalData !== null
    }
  })

interface LinkConflict {
  id: string
  local: any
  remote: any
}

interface ThreeWayResult {
  hasConflicts: boolean
  conflicts: LinkConflict[]
  mergedLinks: any[]
}

function reconcileWithThreeWay(
  localLinks: any[],
  remoteLinks: any[],
  baseLinks: any[]
): ThreeWayResult {
  const localMap = new Map<string, any>()
  for (const l of localLinks) {
    if (!l) continue
    const key = (l.id || l.url || '').toLowerCase().trim()
    if (key) localMap.set(key, l)
  }

  const remoteMap = new Map<string, any>()
  for (const r of remoteLinks) {
    if (!r) continue
    const key = (r.id || r.url || '').toLowerCase().trim()
    if (key) remoteMap.set(key, r)
  }

  const baseMap = new Map<string, any>()
  for (const b of (baseLinks || [])) {
    if (!b) continue
    const key = (b.id || b.url || '').toLowerCase().trim()
    if (key) baseMap.set(key, b)
  }

  const allKeys = Array.from(
    new Set([...localMap.keys(), ...remoteMap.keys(), ...baseMap.keys()])
  )

  const conflicts: LinkConflict[] = []
  const mergedLinks: any[] = []

  const isSame = (x: any, y: any) => {
    if (!x && !y) return true
    if (!x || !y) return false
    return (
      (x.title || '').trim() === (y.title || '').trim() &&
      (x.url || '').trim() === (y.url || '').trim() &&
      (x.category || '').trim() === (y.category || '').trim()
    )
  }

  for (const key of allKeys) {
    const l = localMap.get(key)
    const r = remoteMap.get(key)
    const b = baseMap.get(key)

    if (!b) {
      if (l && !r) {
        mergedLinks.push(l)
      } else if (!l && r) {
        mergedLinks.push(r)
      } else if (l && r) {
        if (isSame(l, r)) {
          mergedLinks.push(r)
        } else {
          conflicts.push({ id: key, local: l, remote: r })
        }
      }
    } else {
      const localChanged = !l || !isSame(l, b)
      const remoteChanged = !r || !isSame(r, b)

      if (!localChanged && !remoteChanged) {
        if (l) mergedLinks.push(l)
      } else if (localChanged && !remoteChanged) {
        if (l) mergedLinks.push(l)
      } else if (!localChanged && remoteChanged) {
        if (r) mergedLinks.push(r)
      } else {
        if (isSame(l, r)) {
          if (l) mergedLinks.push(l)
        } else {
          conflicts.push({ id: key, local: l, remote: r })
        }
      }
    }
  }

  return {
    hasConflicts: conflicts.length > 0,
    conflicts,
    mergedLinks
  }
}

  ipcMain.handle('project:save-links', async (_, projectId: string, links: any[]) => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    const manifestPath = path.join(project.localPath, '.envsync.json')
    let manifest: any = {}
    try {
      manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
    } catch {
      manifest = {
        projectId: project.id,
        remoteFolder: project.remoteFolder || project.id,
        files: [{ pattern: '**/.env*' }],
        exclude: ['**/.env.example', '**/.envsync.json', '**/node_modules/**', '**/.git/**']
      }
    }

    // Save to local project .envsync.json first
    manifest.links = links
    await fsp.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8')

    const remoteFolder = manifest.remoteFolder || project.remoteFolder || project.id
    const remoteProjectRoot = getRemoteProjectRoot(config.globalNetworkRoot, remoteFolder)
    const remotePortalPath = path.join(remoteProjectRoot, 'portal.json')

    let remotePortalData: any = null
    try {
      const existingRaw = await fsp.readFile(remotePortalPath, 'utf-8')
      remotePortalData = JSON.parse(existingRaw)
    } catch {}

    if (!remotePortalData) {
      try {
        await fsp.mkdir(remoteProjectRoot, { recursive: true })
        const portalPayload = {
          projectId: project.id,
          name: project.name,
          updatedAt: new Date().toISOString(),
          updatedBy: process.env.USERNAME || process.env.USER || 'developer',
          links
        }
        await fsp.writeFile(remotePortalPath, JSON.stringify(portalPayload, null, 2), 'utf-8')
        manifest.syncedLinks = links
        await fsp.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8')
        return { success: true, serverSynced: true, links }
      } catch {
        return { success: true, serverSynced: false, links }
      }
    }

    // Remote exists: perform 3-way conflict detection
    const remoteLinks = Array.isArray(remotePortalData.links) ? remotePortalData.links : []
    const baseLinks = Array.isArray(manifest.syncedLinks) ? manifest.syncedLinks : []

    const { hasConflicts, conflicts, mergedLinks } = reconcileWithThreeWay(links, remoteLinks, baseLinks)

    if (hasConflicts) {
      // Return conflict to UI without corrupting server portal.json
      return {
        success: false,
        conflict: true,
        conflicts,
        serverSynced: false,
        links
      }
    }

    manifest.links = mergedLinks
    manifest.syncedLinks = mergedLinks
    await fsp.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8')

    try {
      await fsp.mkdir(remoteProjectRoot, { recursive: true })
      const portalPayload = {
        projectId: project.id,
        name: project.name,
        updatedAt: new Date().toISOString(),
        updatedBy: process.env.USERNAME || process.env.USER || 'developer',
        links: mergedLinks
      }
      await fsp.writeFile(remotePortalPath, JSON.stringify(portalPayload, null, 2), 'utf-8')
      return { success: true, serverSynced: true, links: mergedLinks }
    } catch {
      return { success: true, serverSynced: false, links: mergedLinks }
    }
  })

  ipcMain.handle('project:pull-portal', async (_, projectId: string) => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    const manifestPath = path.join(project.localPath, '.envsync.json')
    let localManifest: any = {}
    try {
      localManifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
    } catch {
      localManifest = {
        projectId: project.id,
        remoteFolder: project.remoteFolder || project.id,
        files: [{ pattern: '**/.env*' }],
        exclude: ['**/.env.example', '**/.envsync.json', '**/node_modules/**', '**/.git/**']
      }
    }

    const remoteFolder = localManifest.remoteFolder || project.remoteFolder || project.id
    const remoteProjectRoot = getRemoteProjectRoot(config.globalNetworkRoot, remoteFolder)
    const remotePortalPath = path.join(remoteProjectRoot, 'portal.json')

    try {
      const raw = await fsp.readFile(remotePortalPath, 'utf-8')
      const portalData = JSON.parse(raw)
      localManifest.links = portalData.links || []
      localManifest.syncedLinks = portalData.links || []
      await fsp.writeFile(manifestPath, JSON.stringify(localManifest, null, 2), 'utf-8')
      return { success: true, portalData }
    } catch (err: any) {
      return { success: false, error: err?.message || 'Remote portal.json not found' }
    }
  })

  ipcMain.handle('project:push-portal', async (_, projectId: string, portalData?: any) => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    const manifestPath = path.join(project.localPath, '.envsync.json')
    let localManifest: any = {}
    try {
      localManifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
    } catch {
      localManifest = {
        projectId: project.id,
        remoteFolder: project.remoteFolder || project.id,
        files: [{ pattern: '**/.env*' }],
        exclude: ['**/.env.example', '**/.envsync.json', '**/node_modules/**', '**/.git/**']
      }
    }

    const localLinks: any[] = portalData?.links || localManifest.links || []
    const remoteFolder = localManifest.remoteFolder || project.remoteFolder || project.id
    const remoteProjectRoot = getRemoteProjectRoot(config.globalNetworkRoot, remoteFolder)
    const remotePortalPath = path.join(remoteProjectRoot, 'portal.json')

    let remotePortalData: any = null
    try {
      const existingRaw = await fsp.readFile(remotePortalPath, 'utf-8')
      remotePortalData = JSON.parse(existingRaw)
    } catch {}

    const remoteLinks: any[] = Array.isArray(remotePortalData?.links) ? remotePortalData.links : []
    const baseLinks: any[] = Array.isArray(localManifest.syncedLinks) ? localManifest.syncedLinks : []

    const { hasConflicts, conflicts, mergedLinks } = reconcileWithThreeWay(localLinks, remoteLinks, baseLinks)

    if (hasConflicts) {
      return { success: false, conflict: true, conflicts }
    }

    localManifest.links = mergedLinks
    localManifest.syncedLinks = mergedLinks
    await fsp.writeFile(manifestPath, JSON.stringify(localManifest, null, 2), 'utf-8')

    try {
      await fsp.mkdir(remoteProjectRoot, { recursive: true })
      const payload = {
        projectId: project.id,
        name: project.name,
        updatedAt: new Date().toISOString(),
        updatedBy: process.env.USERNAME || process.env.USER || 'developer',
        links: mergedLinks
      }
      await fsp.writeFile(remotePortalPath, JSON.stringify(payload, null, 2), 'utf-8')
      return { success: true, portalData: payload }
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to write remote portal.json' }
    }
  })

  ipcMain.handle('project:sync-portal', async (_, projectId: string) => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    const manifestPath = path.join(project.localPath, '.envsync.json')
    let localManifest: any = {}
    try {
      localManifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
    } catch {
      localManifest = {
        projectId: project.id,
        remoteFolder: project.remoteFolder || project.id,
        files: [{ pattern: '**/.env*' }],
        exclude: ['**/.env.example', '**/.envsync.json', '**/node_modules/**', '**/.git/**']
      }
    }

    const localLinks: any[] = Array.isArray(localManifest.links) ? localManifest.links : []
    const remoteFolder = localManifest.remoteFolder || project.remoteFolder || project.id
    const remoteProjectRoot = getRemoteProjectRoot(config.globalNetworkRoot, remoteFolder)
    const remotePortalPath = path.join(remoteProjectRoot, 'portal.json')

    let remotePortalData: any = null
    try {
      const existingRaw = await fsp.readFile(remotePortalPath, 'utf-8')
      remotePortalData = JSON.parse(existingRaw)
    } catch {}

    const remoteLinks: any[] = Array.isArray(remotePortalData?.links) ? remotePortalData.links : []
    const baseLinks: any[] = Array.isArray(localManifest.syncedLinks) ? localManifest.syncedLinks : []

    const { hasConflicts, conflicts, mergedLinks } = reconcileWithThreeWay(localLinks, remoteLinks, baseLinks)

    if (hasConflicts) {
      return {
        success: false,
        conflict: true,
        conflicts
      }
    }

    localManifest.links = mergedLinks
    localManifest.syncedLinks = mergedLinks
    await fsp.writeFile(manifestPath, JSON.stringify(localManifest, null, 2), 'utf-8')

    try {
      await fsp.mkdir(remoteProjectRoot, { recursive: true })
      const payload = {
        projectId: project.id,
        name: project.name,
        updatedAt: new Date().toISOString(),
        updatedBy: process.env.USERNAME || process.env.USER || 'developer',
        links: mergedLinks
      }
      await fsp.writeFile(remotePortalPath, JSON.stringify(payload, null, 2), 'utf-8')
      return { success: true, portalData: payload, links: mergedLinks }
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to sync portal.json' }
    }
  })

  ipcMain.handle(
    'project:resolve-portal-conflict',
    async (_, projectId: string, resolutions: Record<string, 'local' | 'remote' | 'both'>) => {
      const config = await loadConfig()
      const project = findProject(config, projectId)
      if (!project) throw new Error('Project not found')

      const manifestPath = path.join(project.localPath, '.envsync.json')
      let localManifest: any = {}
      try {
        localManifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
      } catch {
        localManifest = {}
      }

      const localLinks: any[] = Array.isArray(localManifest.links) ? localManifest.links : []
      const remoteFolder = localManifest.remoteFolder || project.remoteFolder || project.id
      const remoteProjectRoot = getRemoteProjectRoot(config.globalNetworkRoot, remoteFolder)
      const remotePortalPath = path.join(remoteProjectRoot, 'portal.json')

      let remotePortalData: any = null
      try {
        const existingRaw = await fsp.readFile(remotePortalPath, 'utf-8')
        remotePortalData = JSON.parse(existingRaw)
      } catch {}

      const remoteLinks: any[] = Array.isArray(remotePortalData?.links) ? remotePortalData.links : []
      const baseLinks: any[] = Array.isArray(localManifest.syncedLinks) ? localManifest.syncedLinks : []

      const localMap = new Map<string, any>()
      for (const l of localLinks) {
        if (!l) continue
        const key = (l.id || l.url || '').toLowerCase().trim()
        if (key) localMap.set(key, l)
      }

      const remoteMap = new Map<string, any>()
      for (const r of remoteLinks) {
        if (!r) continue
        const key = (r.id || r.url || '').toLowerCase().trim()
        if (key) remoteMap.set(key, r)
      }

      const { mergedLinks } = reconcileWithThreeWay(localLinks, remoteLinks, baseLinks)

      const finalMap = new Map<string, any>()
      for (const m of mergedLinks) {
        const key = (m.id || m.url || '').toLowerCase().trim()
        finalMap.set(key, m)
      }

      for (const [key, decision] of Object.entries(resolutions)) {
        const l = localMap.get(key)
        const r = remoteMap.get(key)

        if (decision === 'local' && l) {
          finalMap.set(key, { ...l, updatedAt: new Date().toISOString() })
        } else if (decision === 'remote' && r) {
          finalMap.set(key, { ...r, updatedAt: new Date().toISOString() })
        } else if (decision === 'both' && l && r) {
          finalMap.set(key, { ...l, updatedAt: new Date().toISOString() })
          const bothId = `${r.id || 'link'}_remote_${Date.now()}`
          finalMap.set(bothId.toLowerCase(), {
            ...r,
            id: bothId,
            title: `${r.title} (Server)`,
            updatedAt: new Date().toISOString()
          })
        }
      }

      const finalLinks = Array.from(finalMap.values())

      localManifest.links = finalLinks
      localManifest.syncedLinks = finalLinks
      await fsp.writeFile(manifestPath, JSON.stringify(localManifest, null, 2), 'utf-8')

      try {
        await fsp.mkdir(remoteProjectRoot, { recursive: true })
        const payload = {
          projectId: project.id,
          name: project.name,
          updatedAt: new Date().toISOString(),
          updatedBy: process.env.USERNAME || process.env.USER || 'developer',
          links: finalLinks
        }
        await fsp.writeFile(remotePortalPath, JSON.stringify(payload, null, 2), 'utf-8')
      } catch (err: any) {
        console.warn('Failed to write resolved portal.json:', err)
      }

      return { success: true, links: finalLinks }
    }
  )

  ipcMain.handle('project:run-script', async (_, projectId: string, scriptName: string) => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    const existingChild = runningScripts.get(projectId)
    if (existingChild && existingChild.pid) {
      try {
        exec(`taskkill /pid ${existingChild.pid} /f /t`)
      } catch {}
      runningScripts.delete(projectId)
    }

    const localEnvs = await loadLocalEnvVariables(project.localPath)
    const child = spawn(`npm run ${scriptName}`, {
      cwd: project.localPath,
      shell: true,
      env: {
        ...process.env,
        ...localEnvs,
        FORCE_COLOR: '1'
      }
    })

    runningScripts.set(projectId, child)

    child.stdout?.on('data', (chunk) => {
      const text = chunk.toString()
      win?.webContents.send('project:script-output', {
        projectId,
        scriptName,
        data: text,
        isError: false
      })
    })

    child.stderr?.on('data', (chunk) => {
      const text = chunk.toString()
      win?.webContents.send('project:script-output', {
        projectId,
        scriptName,
        data: text,
        isError: true
      })
    })

    child.on('close', (code) => {
      runningScripts.delete(projectId)
      win?.webContents.send('project:script-exit', {
        projectId,
        scriptName,
        code
      })
    })

    return true
  })

  ipcMain.handle('project:stop-script', async (_, projectId: string) => {
    const child = runningScripts.get(projectId)
    if (child && child.pid) {
      try {
        exec(`taskkill /pid ${child.pid} /f /t`)
      } catch {}
      runningScripts.delete(projectId)
      return true
    }
    return false
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
