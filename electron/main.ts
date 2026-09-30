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

    const remoteRoot = path.join(config.globalNetworkRoot, manifest.remoteFolder)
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
    const remoteCwd = fg.convertPathToPattern(remoteRoot)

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
        const remoteFile = path.join(remoteRoot, relPath)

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
      remoteRoot,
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

    const localFile = path.join(project.localPath, relativePath)
    const remoteFile = path.join(config.globalNetworkRoot, remoteFolder, relativePath)

    const [localContent, remoteContent] = await Promise.all([
      fsp.readFile(localFile, 'utf-8').catch(() => ''),
      fsp.readFile(remoteFile, 'utf-8').catch(() => '')
    ])

    return { localContent, remoteContent }
  })

async function syncSingleFile(
  localRoot: string,
  remoteRoot: string,
  relativePath: string,
  direction: 'push' | 'pull'
): Promise<boolean> {
  const localFile = path.join(localRoot, relativePath)
  const remoteFile = path.join(remoteRoot, relativePath)
  const author = process.env.USERNAME || process.env.USER || 'developer'
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')

  if (direction === 'push') {
    const localStat = await fsp.stat(localFile).catch(() => null)
    if (!localStat) return false

    await fsp.mkdir(path.dirname(remoteFile), { recursive: true })
    try {
      const historyDir = path.join(remoteRoot, '.history', path.dirname(relativePath))
      await fsp.mkdir(historyDir, { recursive: true })
      const backupName = `${path.basename(relativePath)}_${timestamp}_${author}`
      await fsp.copyFile(remoteFile, path.join(historyDir, backupName))
    } catch {}

    const content = await fsp.readFile(localFile)
    const tmp = `${remoteFile}.tmp`
    await fsp.writeFile(tmp, content)
    await fsp.rename(tmp, remoteFile)
    return true
  } else {
    const remoteStat = await fsp.stat(remoteFile).catch(() => null)
    if (!remoteStat) return false

    await fsp.mkdir(path.dirname(localFile), { recursive: true })
    const content = await fsp.readFile(remoteFile)
    const tmp = `${localFile}.tmp`
    await fsp.writeFile(tmp, content)
    await fsp.rename(tmp, localFile)
    return true
  }
}

  ipcMain.handle('project:sync-file', async (_, projectId: string, relativePath: string, direction: 'push' | 'pull') => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    const manifestPath = path.join(project.localPath, '.envsync.json')
    let remoteFolder = project.remoteFolder || project.id
    try {
      const manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
      remoteFolder = manifest.remoteFolder || remoteFolder
    } catch {}

    const remoteRoot = path.join(config.globalNetworkRoot, remoteFolder)
    return await syncSingleFile(project.localPath, remoteRoot, relativePath, direction)
  })

  ipcMain.handle('project:sync-all', async (_, projectId: string, direction: 'push' | 'pull') => {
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
    const remoteRoot = path.join(config.globalNetworkRoot, remoteFolder)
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
    const remoteCwd = fg.convertPathToPattern(remoteRoot)

    const [localFiles, remoteFiles] = await Promise.all([
      fg(patterns, { cwd: localCwd, dot: true, ignore: exclude }).catch(() => []),
      fg(patterns, { cwd: remoteCwd, dot: true, ignore: exclude }).catch(() => [])
    ])

    const allPaths = Array.from(
      new Set([...localFiles, ...remoteFiles].map((p) => p.replace(/\\/g, '/')))
    )

    await Promise.all(
      allPaths.map((relPath) => syncSingleFile(project.localPath, remoteRoot, relPath, direction))
    )

    return true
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

  ipcMain.handle('project:get-links', async (_, projectId: string) => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) return []

    const manifestPath = path.join(project.localPath, '.envsync.json')
    let localManifest: any = null
    try {
      localManifest = JSON.parse(await fsp.readFile(manifestPath, 'utf-8'))
    } catch {}

    const remoteFolder = localManifest?.remoteFolder || project.remoteFolder || project.id
    const remoteManifestPath = path.join(config.globalNetworkRoot, remoteFolder, '.envsync.json')
    let remoteManifest: any = null
    try {
      remoteManifest = JSON.parse(await fsp.readFile(remoteManifestPath, 'utf-8'))
    } catch {}

    const localLinks: any[] = Array.isArray(localManifest?.links) ? localManifest.links : []
    const remoteLinks: any[] = Array.isArray(remoteManifest?.links) ? remoteManifest.links : []

    // Merge unique links by URL or ID (remote shared bookmarks + local bookmarks)
    const mergedMap = new Map<string, any>()
    for (const link of remoteLinks) {
      if (link && link.url) mergedMap.set(link.url.toLowerCase().trim(), link)
    }
    for (const link of localLinks) {
      if (link && link.url) mergedMap.set(link.url.toLowerCase().trim(), link)
    }

    const mergedLinks = Array.from(mergedMap.values())

    // If remote had links that local didn't have, sync into local .envsync.json
    if (mergedLinks.length > localLinks.length && localManifest) {
      try {
        localManifest.links = mergedLinks
        await fsp.writeFile(manifestPath, JSON.stringify(localManifest, null, 2), 'utf-8')
      } catch {}
    }

    // If local had links that remote didn't have and remote is reachable, sync to network share
    if (mergedLinks.length > remoteLinks.length) {
      try {
        await fsp.mkdir(path.dirname(remoteManifestPath), { recursive: true })
        const targetRemoteManifest = remoteManifest || {
          projectId: project.id,
          remoteFolder,
          files: [{ pattern: '**/.env*' }],
          exclude: ['**/.env.example', '**/.envsync.json', '**/node_modules/**', '**/.git/**']
        }
        targetRemoteManifest.links = mergedLinks
        await fsp.writeFile(remoteManifestPath, JSON.stringify(targetRemoteManifest, null, 2), 'utf-8')
      } catch {}
    }

    return mergedLinks
  })

  ipcMain.handle('project:save-links', async (_, projectId: string, links: any[]) => {
    const config = await loadConfig()
    const project = findProject(config, projectId)
    if (!project) throw new Error('Project not found')

    // 1. Save to local project .envsync.json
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
    manifest.links = links
    await fsp.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8')

    // 2. Save and sync to remote network share .envsync.json (O:\...)
    const remoteFolder = manifest.remoteFolder || project.remoteFolder || project.id
    const remoteRoot = path.join(config.globalNetworkRoot, remoteFolder)
    const remoteManifestPath = path.join(remoteRoot, '.envsync.json')
    try {
      await fsp.mkdir(remoteRoot, { recursive: true })
      let remoteManifest: any = {}
      try {
        remoteManifest = JSON.parse(await fsp.readFile(remoteManifestPath, 'utf-8'))
      } catch {
        remoteManifest = { ...manifest }
      }
      remoteManifest.links = links
      await fsp.writeFile(remoteManifestPath, JSON.stringify(remoteManifest, null, 2), 'utf-8')
    } catch (err) {
      console.warn('Network share save-links offline or failed:', err)
    }

    return true
  })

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
