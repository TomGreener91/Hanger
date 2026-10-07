import { app, BrowserWindow, ipcMain, dialog, shell } from 'electron'
import path from 'path'
import fs from 'fs'
import crypto from 'crypto'
import fg from 'fast-glob'
import { exec, execSync, spawn, ChildProcess } from 'child_process'
import type {
  AppConfig,
  ConflictResolution,
  FileSyncItem,
  FileSyncResult,
  GitStatus,
  LinkSyncResult,
  ProjectEntry,
  ProjectLink,
  ProjectManifest,
  ProjectScanResult,
  SyncAllResult,
  SyncDirection,
  SyncStatus
} from '../src/types'
import { mergeSecretContent } from '../src/utils/secretParser'
import { mergeLinks } from '../src/utils/linkMerge'

const fsp = fs.promises

process.env.DIST = path.join(__dirname, '../dist')

let win: BrowserWindow | null = null

const CONFIG_FILE = path.join(app.getPath('userData'), 'env-sync-config.json')
// Per-machine sync state (merge bases, local bookmarks, local backups). Kept out of the repo on purpose.
const STATE_DIR = path.join(app.getPath('userData'), 'project-state')
const DEFAULT_NETWORK_ROOT =
  'O:\\Environment\\GBEMB\\EP\\Creative Design\\03_Useful Bits\\09_Resources\\Development_Envs'
const DEFAULT_EXCLUDE = [
  '**/.env.example',
  '**/.envsync.json',
  '**/node_modules/**',
  '**/.git/**',
  '**/.history/**',
  '**/.~*.tmp'
]

const author = () => process.env.USERNAME || process.env.USER || 'developer'
const timestamp = () => new Date().toISOString().replace(/[:.]/g, '-')
const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))
const isMissing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOENT'

// --- File helpers ---

let tmpCounter = 0

/** Write via temp file + rename so a crash or a dropped share never leaves a truncated file. */
async function writeFileAtomic(file: string, data: string | Buffer): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  // `.~` prefix keeps tracked patterns like `.env*` from ever matching the temp file
  const tmp = path.join(path.dirname(file), `.~${path.basename(file)}.${process.pid}.${++tmpCounter}.tmp`)
  try {
    await fsp.writeFile(tmp, data)
    await fsp.rename(tmp, file)
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

async function readOptional(file: string): Promise<{ data: Buffer; mtimeMs: number } | null> {
  try {
    const [data, stat] = await Promise.all([fsp.readFile(file), fsp.stat(file)])
    return { data, mtimeMs: stat.mtimeMs }
  } catch (err) {
    if (isMissing(err)) return null
    throw err
  }
}

function parseJsonText<T>(raw: string, file: string): T {
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, '')) as T
  } catch (err) {
    throw new Error(`${file} is not valid JSON: ${errorMessage(err)}`)
  }
}

/** null when the file doesn't exist; throws (with the path) when it exists but is unreadable or corrupt. */
async function readJson<T>(file: string): Promise<T | null> {
  const found = await readOptional(file)
  return found ? parseJsonText<T>(found.data.toString('utf-8'), file) : null
}

const writeJson = (file: string, data: unknown) => writeFileAtomic(file, JSON.stringify(data, null, 2) + '\n')

/** Resolve `relative` under `root`, refusing anything that escapes it (`..`, absolute paths, other drives). */
function resolveInside(root: string, relative: string): string {
  const full = path.resolve(root, relative)
  const rel = path.relative(root, full)
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Refusing path outside ${root}: ${relative}`)
  }
  return full
}

async function requireDirectory(dir: unknown): Promise<string> {
  const stat = typeof dir === 'string' ? await fsp.stat(dir).catch(() => null) : null
  if (!stat?.isDirectory()) throw new Error(`Folder not found: ${dir}`)
  return dir as string
}

function openExternalSafe(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false
  shell.openExternal(url)
  return true
}

// --- Config & project context ---

async function loadConfig(): Promise<AppConfig> {
  const config = await readJson<AppConfig>(CONFIG_FILE)
  if (config) return config

  // Fallback migration from legacy AppData folders if name changed
  const legacyCandidates = [
    path.join(app.getPath('appData'), 'env-sync-desktop', 'env-sync-config.json'),
    path.join(app.getPath('appData'), 'cd-dev-project-management', 'env-sync-config.json'),
    path.join(app.getPath('appData'), 'CD Dev Project Management', 'env-sync-config.json')
  ]
  for (const legacyPath of legacyCandidates) {
    const legacy = await readJson<AppConfig>(legacyPath).catch(() => null)
    if (legacy) {
      await saveConfig(legacy)
      return legacy
    }
  }

  return { globalNetworkRoot: DEFAULT_NETWORK_ROOT, projects: [] }
}

async function saveConfig(config: AppConfig): Promise<void> {
  if (typeof config?.globalNetworkRoot !== 'string' || !Array.isArray(config.projects)) {
    throw new Error('Refusing to save a malformed config')
  }
  await writeJson(CONFIG_FILE, config)
}

async function getProject(projectId: string): Promise<{ config: AppConfig; project: ProjectEntry }> {
  const config = await loadConfig()
  const project = config.projects.find((p) => p.id === projectId)
  if (!project) throw new Error(`Project "${projectId}" not found`)
  return { config, project }
}

interface ProjectContext {
  config: AppConfig
  project: ProjectEntry
  manifest: ProjectManifest
  remoteProjectRoot: string
  remoteSecretsRoot: string
  stateDir: string
}

async function getProjectContext(projectId: string): Promise<ProjectContext> {
  const { config, project } = await getProject(projectId)
  const manifest: ProjectManifest = (await readJson<ProjectManifest>(path.join(project.localPath, '.envsync.json'))) ?? {
    projectId: project.id,
    remoteFolder: project.remoteFolder || project.id,
    files: [{ pattern: '**/.env*' }],
    exclude: DEFAULT_EXCLUDE
  }
  // remoteFolder comes from a committed file, so it must stay inside the share root
  const remoteProjectRoot = resolveInside(
    config.globalNetworkRoot,
    manifest.remoteFolder || project.remoteFolder || project.id
  )
  return {
    config,
    project,
    manifest,
    remoteProjectRoot,
    remoteSecretsRoot: path.join(remoteProjectRoot, 'secrets'),
    stateDir: resolveInside(STATE_DIR, project.id.replace(/[^\w.-]/g, '_'))
  }
}

async function assertShareReachable(config: AppConfig): Promise<void> {
  try {
    await fsp.access(config.globalNetworkRoot)
  } catch {
    throw new Error(`Network share is not reachable: ${config.globalNetworkRoot}`)
  }
}

/** Refuse to overwrite a server file that someone else changed after we read it. */
async function assertUnchanged(file: string, expectedMtimeMs: number | null): Promise<void> {
  // ponytail: check-then-write leaves a tiny race window; a lock file on the share closes it if teams ever hit it
  const stat = await fsp.stat(file).catch((err) => (isMissing(err) ? null : Promise.reject(err)))
  if ((stat?.mtimeMs ?? null) !== expectedMtimeMs) {
    throw new Error(`${path.basename(file)} changed on the server during sync; refresh and try again`)
  }
}

// --- Secrets sync ---

async function listTrackedFiles(ctx: ProjectContext): Promise<string[]> {
  const patterns = (ctx.manifest.files ?? []).map((f) => f.pattern)
  const ignore = Array.from(new Set([...(ctx.manifest.exclude ?? []), ...DEFAULT_EXCLUDE]))
  // fast-glob treats a missing cwd as empty, so a project without a server folder yet is fine
  const glob = (cwd: string) => fg(patterns, { cwd, dot: true, ignore })
  const [local, remote] = await Promise.all([glob(ctx.project.localPath), glob(ctx.remoteSecretsRoot)])
  // Manifests come from the repo: drop anything a `../` pattern reached outside the roots
  return Array.from(new Set([...local, ...remote].map((p) => p.replace(/\\/g, '/')))).filter(
    (p) => !p.split('/').includes('..')
  )
}

const baseFile = (ctx: ProjectContext, relPath: string) =>
  resolveInside(path.join(ctx.stateDir, 'secrets-base'), relPath)

const sha256 = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex')

async function fileStatus(ctx: ProjectContext, relPath: string): Promise<FileSyncItem> {
  const [local, remote, base] = await Promise.all([
    readOptional(resolveInside(ctx.project.localPath, relPath)),
    readOptional(resolveInside(ctx.remoteSecretsRoot, relPath)),
    readOptional(baseFile(ctx, relPath))
  ])
  const localHash = local ? sha256(local.data) : undefined
  const remoteHash = remote ? sha256(remote.data) : undefined

  let status: SyncStatus
  if (!local) status = 'REMOTE_ONLY'
  else if (!remote) status = 'LOCAL_ONLY'
  else if (localHash === remoteHash) status = 'IN_SYNC'
  else if (base) {
    // The last-synced copy says which side actually changed
    const baseHash = sha256(base.data)
    status = baseHash === localHash ? 'REMOTE_AHEAD' : baseHash === remoteHash ? 'LOCAL_AHEAD' : 'CONFLICT'
  } else {
    status = local.mtimeMs > remote.mtimeMs ? 'LOCAL_AHEAD' : 'REMOTE_AHEAD'
  }

  return {
    relativePath: relPath,
    localExists: !!local,
    remoteExists: !!remote,
    localHash,
    remoteHash,
    localMtime: local ? new Date(local.mtimeMs).toISOString() : undefined,
    remoteMtime: remote ? new Date(remote.mtimeMs).toISOString() : undefined,
    localSize: local?.data.length,
    remoteSize: remote?.data.length,
    status
  }
}

async function backupRemote(ctx: ProjectContext, relPath: string, data: Buffer): Promise<void> {
  const dir = path.join(ctx.remoteSecretsRoot, '.history', path.dirname(relPath))
  await writeFileAtomic(path.join(dir, `${path.basename(relPath)}_${timestamp()}_${author()}`), data)
}

async function backupLocal(ctx: ProjectContext, relPath: string, data: Buffer): Promise<void> {
  // ponytail: local backups are never pruned; env files are tiny, add pruning if AppData ever grows noticeably
  const dir = path.join(ctx.stateDir, 'history', path.dirname(relPath))
  await writeFileAtomic(path.join(dir, `${path.basename(relPath)}_${timestamp()}`), data)
}

async function syncFile(ctx: ProjectContext, relPath: string, direction: SyncDirection): Promise<FileSyncResult> {
  const localFile = resolveInside(ctx.project.localPath, relPath)
  const remoteFile = resolveInside(ctx.remoteSecretsRoot, relPath)
  const [local, remote, base] = await Promise.all([
    readOptional(localFile),
    readOptional(remoteFile),
    readOptional(baseFile(ctx, relPath))
  ])

  let next: Buffer
  if (direction === 'push' || (direction === 'sync' && local && !remote)) {
    if (!local) return { success: false, error: 'Local file not found' }
    next = local.data
  } else if (direction === 'pull' || (direction === 'sync' && remote && !local)) {
    if (!remote) return { success: false, error: 'Remote file not found' }
    next = remote.data
  } else if (!local || !remote) {
    return { success: false, error: 'File does not exist locally or on the server' }
  } else {
    const merged = mergeSecretContent(
      base ? base.data.toString('utf-8') : null,
      local.data.toString('utf-8'),
      remote.data.toString('utf-8'),
      relPath
    )
    if ('conflicts' in merged) return { success: false, conflict: true, conflictingKeys: merged.conflicts }
    next = Buffer.from(merged.content, 'utf-8')
  }

  const writeLocal = !local || !local.data.equals(next)
  const writeRemote = !remote || !remote.data.equals(next)
  if (writeRemote) await assertUnchanged(remoteFile, remote?.mtimeMs ?? null)
  if (writeLocal) {
    if (local) await backupLocal(ctx, relPath, local.data)
    await writeFileAtomic(localFile, next)
  }
  if (writeRemote) {
    if (remote) await backupRemote(ctx, relPath, remote.data)
    await writeFileAtomic(remoteFile, next)
  }
  await writeFileAtomic(baseFile(ctx, relPath), next)

  return {
    success: true,
    action: writeLocal && writeRemote ? 'merged' : writeRemote ? 'pushed' : writeLocal ? 'pulled' : 'already-synced'
  }
}

// --- Project hub bookmarks ---

interface LinkState {
  links: ProjectLink[]
  base: ProjectLink[] | null
}

const linkStateFile = (ctx: ProjectContext) => path.join(ctx.stateDir, 'links.json')

async function readLinkState(ctx: ProjectContext): Promise<LinkState> {
  const state = await readJson<LinkState>(linkStateFile(ctx))
  if (state) return state
  // Migration: bookmarks used to live in the committed .envsync.json
  const legacy = ctx.manifest as ProjectManifest & { links?: ProjectLink[]; syncedLinks?: ProjectLink[] }
  return {
    links: Array.isArray(legacy.links) ? legacy.links : [],
    base: Array.isArray(legacy.syncedLinks) ? legacy.syncedLinks : null
  }
}

async function readRemoteLinks(ctx: ProjectContext): Promise<{ links: ProjectLink[]; mtimeMs: number | null }> {
  await assertShareReachable(ctx.config)
  const portalFile = path.join(ctx.remoteProjectRoot, 'portal.json')
  const portal = await readOptional(portalFile)
  const data = portal
    ? parseJsonText<{ links?: ProjectLink[] }>(portal.data.toString('utf-8'), portalFile)
    : // Older shares kept bookmarks in a remote .envsync.json
      await readJson<{ links?: ProjectLink[] }>(path.join(ctx.remoteProjectRoot, '.envsync.json'))
  return { links: Array.isArray(data?.links) ? data.links : [], mtimeMs: portal?.mtimeMs ?? null }
}

async function syncLinks(
  ctx: ProjectContext,
  local: ProjectLink[],
  resolutions?: Record<string, ConflictResolution>
): Promise<LinkSyncResult> {
  if (!Array.isArray(local)) throw new Error('Invalid bookmark list')
  const state = await readLinkState(ctx)
  // Keep local edits even if the server turns out to be unreachable
  await writeJson(linkStateFile(ctx), { links: local, base: state.base })

  let remote: Awaited<ReturnType<typeof readRemoteLinks>>
  try {
    remote = await readRemoteLinks(ctx)
  } catch (err) {
    return { success: true, serverSynced: false, links: local, error: errorMessage(err) }
  }

  const merged = mergeLinks(local, remote.links, state.base ?? [], resolutions)
  if (merged.conflicts.length) {
    return { success: false, serverSynced: false, links: local, conflict: true, conflicts: merged.conflicts }
  }

  if (JSON.stringify(merged.links) !== JSON.stringify(remote.links)) {
    const portalFile = path.join(ctx.remoteProjectRoot, 'portal.json')
    await assertUnchanged(portalFile, remote.mtimeMs)
    await writeJson(portalFile, {
      projectId: ctx.project.id,
      name: ctx.project.name,
      updatedAt: new Date().toISOString(),
      updatedBy: author(),
      links: merged.links
    })
  }
  await writeJson(linkStateFile(ctx), { links: merged.links, base: merged.links })
  return { success: true, serverSynced: true, links: merged.links }
}

// --- Script runner ---

const runningScripts = new Map<string, ChildProcess>()

function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return
  try {
    if (process.platform === 'win32') execSync(`taskkill /pid ${child.pid} /f /t`, { stdio: 'ignore' })
    else child.kill()
  } catch {}
}

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

// --- IPC ---

function registerIpcHandlers() {
  ipcMain.handle('app:get-config', () => loadConfig())

  ipcMain.handle('app:save-config', async (_, config: AppConfig) => {
    await saveConfig(config)
    return true
  })

  ipcMain.handle('dialog:select-directory', async () => {
    if (!win) return null
    const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
    return res.canceled ? null : res.filePaths[0]
  })

  ipcMain.handle('project:detect-config', (_, localPath: string) =>
    readJson<ProjectManifest>(path.join(localPath, '.envsync.json'))
  )

  ipcMain.handle('project:save-manifest', async (_, localPath: string, manifest: ProjectManifest) => {
    const dir = await requireDirectory(localPath)
    if (!manifest || !Array.isArray(manifest.files)) throw new Error('Invalid manifest')
    await writeJson(path.join(dir, '.envsync.json'), manifest)
    return true
  })

  ipcMain.handle('project:scan', async (_, projectId: string): Promise<ProjectScanResult> => {
    const ctx = await getProjectContext(projectId)
    await assertShareReachable(ctx.config)
    const files = await Promise.all((await listTrackedFiles(ctx)).map((rel) => fileStatus(ctx, rel)))
    return { projectId: ctx.project.id, localRoot: ctx.project.localPath, remoteRoot: ctx.remoteSecretsRoot, files }
  })

  ipcMain.handle('project:get-diff', async (_, projectId: string, relativePath: string) => {
    const ctx = await getProjectContext(projectId)
    await assertShareReachable(ctx.config)
    const read = async (file: string) => (await readOptional(file))?.data.toString('utf-8') ?? ''
    const [localContent, remoteContent] = await Promise.all([
      read(resolveInside(ctx.project.localPath, relativePath)),
      read(resolveInside(ctx.remoteSecretsRoot, relativePath))
    ])
    return { localContent, remoteContent }
  })

  ipcMain.handle('project:sync-file', async (_, projectId: string, relativePath: string, direction: SyncDirection) => {
    const ctx = await getProjectContext(projectId)
    await assertShareReachable(ctx.config)
    return syncFile(ctx, relativePath, direction)
  })

  ipcMain.handle('project:sync-all', async (_, projectId: string, direction: SyncDirection): Promise<SyncAllResult> => {
    const ctx = await getProjectContext(projectId)
    await assertShareReachable(ctx.config)
    const paths = await listTrackedFiles(ctx)
    const results = await Promise.all(
      paths.map((p) =>
        syncFile(ctx, p, direction).catch((err): FileSyncResult => ({ success: false, error: errorMessage(err) }))
      )
    )
    return {
      success: results.every((r) => r.success),
      conflicts: paths.filter((_, i) => results[i].conflict),
      errors: paths.flatMap((p, i) =>
        !results[i].success && !results[i].conflict ? [{ path: p, error: results[i].error || 'Unknown error' }] : []
      )
    }
  })

  ipcMain.handle('project:save-file-content', async (_, projectId: string, relativePath: string, content: string) => {
    const ctx = await getProjectContext(projectId)
    const localFile = resolveInside(ctx.project.localPath, relativePath)
    const existing = await readOptional(localFile)
    if (existing) await backupLocal(ctx, relativePath, existing.data)
    await writeFileAtomic(localFile, content)
    return true
  })

  ipcMain.handle('project:open-webstorm', async (_, localPath: string) => {
    // An existing Windows folder can't contain `"`, so quoting it below can't be broken out of
    const dir = await requireDirectory(localPath)
    const run = (cmd: string) => new Promise<boolean>((resolve) => exec(cmd, (err) => resolve(!err)))
    if (await run(`webstorm.cmd "${dir}"`)) return true
    const toolboxCmd = path.join(process.env.LOCALAPPDATA || '', 'JetBrains', 'Toolbox', 'scripts', 'webstorm.cmd')
    if (fs.existsSync(toolboxCmd) && (await run(`"${toolboxCmd}" "${dir}"`))) return true
    await shell.openPath(dir)
    return false
  })

  ipcMain.handle('project:open-terminal', async (_, localPath: string) => {
    const dir = await requireDirectory(localPath)
    exec(`wt.exe -d "${dir}"`, (err) => {
      if (err) spawn('powershell.exe', ['-NoExit'], { cwd: dir, detached: true, stdio: 'ignore' }).unref()
    })
    return true
  })

  // Folders only: shell.openPath on a file would execute it
  ipcMain.handle('project:open-path', async (_, targetPath: string) => shell.openPath(await requireDirectory(targetPath)))

  ipcMain.handle('project:open-url', (_, url: string) => {
    if (!openExternalSafe(url)) throw new Error(`Only http(s) links can be opened: ${url}`)
    return true
  })

  ipcMain.handle('project:get-git-status', (_, localPath: string) => {
    return new Promise<GitStatus>((resolve) => {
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
          resolve({ branch, isClean: lines.length === 0, modifiedCount: lines.length })
        })
      })
    })
  })

  ipcMain.handle('project:get-scripts', async (_, localPath: string) => {
    const pkg = await readJson<{ scripts?: Record<string, unknown> }>(path.join(localPath, 'package.json')).catch(
      () => null
    )
    return Object.entries(pkg?.scripts ?? {}).map(([name, command]) => ({ name, command: String(command) }))
  })

  ipcMain.handle('project:get-readme', async (_, localPath: string) => {
    for (const name of ['README.md', 'readme.md', 'Readme.md', 'README.MD']) {
      try {
        return await fsp.readFile(path.join(localPath, name), 'utf-8')
      } catch {}
    }
    return ''
  })

  ipcMain.handle('project:get-links', async (_, projectId: string) => {
    const ctx = await getProjectContext(projectId)
    const state = await readLinkState(ctx)
    let remote: Awaited<ReturnType<typeof readRemoteLinks>>
    try {
      remote = await readRemoteLinks(ctx)
    } catch {
      return { links: state.links, serverSynced: false }
    }
    const merged = mergeLinks(state.links, remote.links, state.base ?? [])
    // Pull-only: fold server changes into the local copy. The server is only written by an explicit save/sync.
    if (!merged.conflicts.length) {
      await writeJson(linkStateFile(ctx), { links: merged.links, base: remote.links })
    }
    return { links: merged.links, serverSynced: !merged.conflicts.length }
  })

  ipcMain.handle('project:save-links', async (_, projectId: string, links: ProjectLink[]) =>
    syncLinks(await getProjectContext(projectId), links)
  )

  ipcMain.handle('project:sync-portal', async (_, projectId: string) => {
    const ctx = await getProjectContext(projectId)
    return syncLinks(ctx, (await readLinkState(ctx)).links)
  })

  ipcMain.handle(
    'project:resolve-portal-conflict',
    async (_, projectId: string, resolutions: Record<string, ConflictResolution>) => {
      const ctx = await getProjectContext(projectId)
      return syncLinks(ctx, (await readLinkState(ctx)).links, resolutions)
    }
  )

  ipcMain.handle('project:run-script', async (_, projectId: string, scriptName: string) => {
    const { project } = await getProject(projectId)
    const pkg = await readJson<{ scripts?: Record<string, string> }>(path.join(project.localPath, 'package.json'))
    if (!pkg?.scripts || !Object.hasOwn(pkg.scripts, scriptName)) {
      throw new Error(`No script "${scriptName}" in package.json`)
    }

    const existing = runningScripts.get(projectId)
    if (existing) killTree(existing)

    // No .env injection: Vite, dotenv, func etc. load their own files with the right per-mode precedence
    const child = spawn(`npm run ${scriptName}`, {
      cwd: project.localPath,
      shell: true,
      env: { ...process.env, FORCE_COLOR: '1' }
    })
    runningScripts.set(projectId, child)

    const output = (data: string, isError: boolean) =>
      send('project:script-output', { projectId, scriptName, data, isError })
    const finish = (code: number | null) => {
      if (runningScripts.get(projectId) !== child) return // stopped or replaced by a newer run
      runningScripts.delete(projectId)
      send('project:script-exit', { projectId, scriptName, code })
    }

    child.stdout?.on('data', (chunk) => output(chunk.toString(), false))
    child.stderr?.on('data', (chunk) => output(chunk.toString(), true))
    child.on('error', (err) => {
      output(`${err.message}\n`, true)
      finish(1)
    })
    child.on('close', finish)
    return true
  })

  ipcMain.handle('project:stop-script', (_, projectId: string) => {
    const child = runningScripts.get(projectId)
    if (!child) return false
    runningScripts.delete(projectId)
    killTree(child)
    return true
  })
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

  // Any page loaded in this window gets window.api, so links (README, console output) must never
  // navigate it. They open in the default browser instead.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event) => {
    if (win && event.url.split('#')[0] === win.webContents.getURL().split('#')[0]) return
    event.preventDefault()
    openExternalSafe(event.url)
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    win.loadFile(path.join(process.env.DIST!, 'index.html'))
  }
}

app.whenReady().then(() => {
  app.setName('CD Dev Project Management')
  registerIpcHandlers()
  createWindow()
})

// Don't leave dev servers running (and holding ports) after the app closes
app.on('before-quit', () => {
  for (const child of runningScripts.values()) killTree(child)
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
