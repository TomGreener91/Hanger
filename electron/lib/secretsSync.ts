import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { glob as findFiles } from 'tinyglobby';
import type {
  FileSyncItem,
  FileSyncResult,
  ProjectScanResult,
  SecretResolution,
  SyncAllResult,
  SyncDirection,
  SyncStatus,
} from '../../src/types';
import { describeSecretConflicts, mergeSecretContent } from '../../src/utils/secretParser';
import {
  errorMessage,
  readJson,
  readOptional,
  resolveInside,
  updateJsonFile,
  writeFileAtomic,
  writeJson,
} from './files';
import {
  assertShareReachable,
  assertUnchanged,
  DEFAULT_EXCLUDE,
  getProjectContext,
  MANIFEST_FILE,
  type ProjectContext,
} from './projects';
import { openShareStore, ShareLockedError, type ShareStore } from './shareStore';

const PLAIN_FOLDER_WARNING =
  "This share is encrypted, but the project also has a plain 'secrets' folder, probably from an older version of Hangar. Any files in it are not encrypted and are not synced.";

/** The project's secrets on the share, which must be reachable. */
async function openStore(ctx: ProjectContext): Promise<ShareStore> {
  await assertShareReachable(ctx.config);
  return openShareStore(ctx.config.globalNetworkRoot, ctx.remoteProjectRoot);
}

const timestamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const sha256 = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex');

/** Union of tracked files found locally and on the share, as forward-slash relative paths. */
async function listTrackedFiles(ctx: ProjectContext, store: ShareStore): Promise<string[]> {
  const patterns = (ctx.manifest.files ?? []).map((f) => f.pattern);
  const ignore = Array.from(new Set([...(ctx.manifest.exclude ?? []), ...DEFAULT_EXCLUDE]));
  // A missing cwd simply matches nothing, so a project without a server folder yet is fine
  const glob = (cwd: string) =>
    findFiles(patterns, { cwd, dot: true, ignore, expandDirectories: false });
  const [local, remote] = await Promise.all([
    ctx.project.localPath ? glob(ctx.project.localPath) : Promise.resolve([]),
    findFiles('**/*', {
      cwd: store.root,
      dot: true,
      ignore: ['**/.history/**', ...DEFAULT_EXCLUDE],
      expandDirectories: false,
    }).catch(() => []),
  ]);
  // Manifests come from the repo: drop anything a `../` pattern reached outside the roots
  return Array.from(new Set([...local, ...remote].map((p) => p.replace(/\\/g, '/')))).filter(
    (p) => !p.split('/').includes('..'),
  );
}

/** Where this machine keeps the last-synced copy of a file (the 3-way merge base). */
const baseFile = (ctx: ProjectContext, relPath: string) =>
  resolveInside(path.join(ctx.stateDir, 'secrets-base'), relPath);

/** The share copy, or why it can't be read; a locked share still throws, as no file is usable. */
async function readShareCopy(store: ShareStore, relPath: string) {
  try {
    return { remote: await store.read(relPath) };
  } catch (err) {
    if (err instanceof ShareLockedError) throw err;
    return { remote: null, error: errorMessage(err) };
  }
}

/** Compare local, server and last-synced copies to label one tracked file. */
async function fileStatus(
  ctx: ProjectContext,
  store: ShareStore,
  relPath: string,
): Promise<FileSyncItem> {
  const [local, { remote, error }, base] = await Promise.all([
    ctx.project.localPath
      ? readOptional(resolveInside(ctx.project.localPath, relPath))
      : Promise.resolve(null),
    readShareCopy(store, relPath),
    readOptional(baseFile(ctx, relPath)),
  ]);
  const localHash = local ? sha256(local.data) : undefined;
  const remoteHash = remote ? sha256(remote.data) : undefined;

  let status: SyncStatus;
  // First, so a file that is there but unreadable never looks missing and ready to push
  if (error !== undefined) status = 'UNREADABLE';
  else if (!local) status = 'REMOTE_ONLY';
  else if (!remote) status = 'LOCAL_ONLY';
  else if (localHash === remoteHash) status = 'IN_SYNC';
  else if (base) {
    // The last-synced copy says which side actually changed
    const baseHash = sha256(base.data);
    if (baseHash === localHash) status = 'REMOTE_AHEAD';
    else if (baseHash === remoteHash) status = 'LOCAL_AHEAD';
    else status = 'CONFLICT';
  } else {
    status = local.mtimeMs > remote.mtimeMs ? 'LOCAL_AHEAD' : 'REMOTE_AHEAD';
  }

  return {
    relativePath: relPath,
    localExists: !!local,
    remoteExists: !!remote || error !== undefined,
    localHash,
    remoteHash,
    localMtime: local ? new Date(local.mtimeMs).toISOString() : undefined,
    remoteMtime: remote ? new Date(remote.mtimeMs).toISOString() : undefined,
    localSize: local?.data.length,
    remoteSize: remote?.data.length,
    status,
    error,
  };
}

/** Snapshot the local copy into the app's data folder before overwriting it. */
export async function backupLocal(
  ctx: ProjectContext,
  relPath: string,
  data: Buffer,
): Promise<void> {
  // ponytail: local backups are never pruned; env files are tiny, add pruning if AppData ever grows noticeably
  const dir = path.join(ctx.stateDir, 'history', path.dirname(relPath));
  await writeFileAtomic(path.join(dir, `${path.basename(relPath)}_${timestamp()}`), data);
}

/**
 * Push, pull or 3-way merge one file, backing up whatever gets overwritten. `resolutions` picks a
 * side for keys an earlier sync reported as conflicting; every other key still merges.
 */
async function syncFile(
  ctx: ProjectContext,
  store: ShareStore,
  relPath: string,
  direction: SyncDirection,
  resolutions: Record<string, SecretResolution> = {},
): Promise<FileSyncResult> {
  // Without a clone there is nothing to write locally, and recording a merge base anyway would later
  // make a stale clone look newer than the team's copy
  if (!ctx.project.localPath) {
    return {
      success: false,
      error: 'Clone or link the repository on this computer before syncing its files.',
    };
  }
  const localFile = resolveInside(ctx.project.localPath, relPath);
  const [local, remote, base] = await Promise.all([
    readOptional(localFile),
    store.read(relPath),
    readOptional(baseFile(ctx, relPath)),
  ]);

  let next: Buffer;
  if (direction === 'push' || (direction === 'sync' && local && !remote)) {
    if (!local) return { success: false, error: 'Local file not found' };
    next = local.data;
  } else if (direction === 'pull' || (direction === 'sync' && remote && !local)) {
    if (!remote) return { success: false, error: 'Remote file not found' };
    next = remote.data;
  } else if (!local || !remote) {
    return { success: false, error: 'File does not exist locally or on the server' };
  } else {
    const localText = local.data.toString('utf-8');
    const remoteText = remote.data.toString('utf-8');
    const merged = mergeSecretContent(
      base ? base.data.toString('utf-8') : null,
      localText,
      remoteText,
      relPath,
      resolutions,
    );
    if ('conflicts' in merged) {
      return {
        success: false,
        conflict: true,
        conflictingKeys: merged.conflicts,
        conflictDetails: describeSecretConflicts(localText, remoteText, relPath, merged.conflicts),
      };
    }
    next = Buffer.from(merged.content, 'utf-8');
  }

  const writeLocal = !local || !local.data.equals(next);
  const writeRemote = !remote || !remote.data.equals(next);
  if (writeRemote) {
    await assertUnchanged(store.path(relPath), remote?.mtimeMs ?? null);
    // Before the local write, so a share that refuses writes doesn't leave a merge half applied
    if (remote) await store.backup(relPath, remote.data);
  }
  if (writeLocal) {
    if (local) await backupLocal(ctx, relPath, local.data);
    await writeFileAtomic(localFile, next);
  }
  if (writeRemote) await store.write(relPath, next);
  await writeFileAtomic(baseFile(ctx, relPath), next);

  let action: FileSyncResult['action'] = 'already-synced';
  if (writeLocal && writeRemote) action = 'merged';
  else if (writeRemote) action = 'pushed';
  else if (writeLocal) action = 'pulled';
  return { success: true, action };
}

/** Status of every tracked file for the Secrets view. */
export async function scanProject(projectId: string): Promise<ProjectScanResult> {
  const ctx = await getProjectContext(projectId);
  const store = await openStore(ctx);
  const tracked = await listTrackedFiles(ctx, store);
  const files = await Promise.all(tracked.map((rel) => fileStatus(ctx, store, rel)));
  return {
    projectId: ctx.project.id,
    localRoot: ctx.project.localPath,
    remoteRoot: store.root,
    files,
    ...(store.hasPlainFolder && { shareWarning: PLAIN_FOLDER_WARNING }),
  };
}

/** Raw local and server content of one tracked file. */
export async function getFileDiff(
  projectId: string,
  relativePath: string,
): Promise<{ localContent: string; remoteContent: string }> {
  const ctx = await getProjectContext(projectId);
  const store = await openStore(ctx);
  const [local, remote] = await Promise.all([
    ctx.project.localPath
      ? readOptional(resolveInside(ctx.project.localPath, relativePath))
      : Promise.resolve(null),
    store.read(relativePath),
  ]);
  return {
    localContent: local?.data.toString('utf-8') ?? '',
    remoteContent: remote?.data.toString('utf-8') ?? '',
  };
}

/** Sync one tracked file in the given direction, with optional per-key conflict choices. */
export async function syncProjectFile(
  projectId: string,
  relativePath: string,
  direction: SyncDirection,
  resolutions?: Record<string, SecretResolution>,
): Promise<FileSyncResult> {
  const ctx = await getProjectContext(projectId);
  return syncFile(ctx, await openStore(ctx), relativePath, direction, resolutions);
}

/** Sync every tracked file, collecting conflicts and per-file errors instead of stopping at the first. */
export async function syncAllFiles(
  projectId: string,
  direction: SyncDirection,
): Promise<SyncAllResult> {
  const ctx = await getProjectContext(projectId);
  const store = await openStore(ctx);
  const paths = await listTrackedFiles(ctx, store);
  const results = await Promise.all(
    paths.map((p) =>
      syncFile(ctx, store, p, direction).catch((err): FileSyncResult => ({
        success: false,
        error: errorMessage(err),
      })),
    ),
  );
  return {
    success: results.every((r) => r.success),
    conflicts: paths.filter((_, i) => results[i].conflict),
    errors: paths.flatMap((p, i) =>
      !results[i].success && !results[i].conflict
        ? [{ path: p, error: results[i].error || 'Unknown error' }]
        : [],
    ),
  };
}

/** Save an edited local file (from the Secrets view), backing up the previous version. */
export async function saveLocalFile(
  projectId: string,
  relativePath: string,
  content: string,
): Promise<void> {
  const ctx = await getProjectContext(projectId);
  const localFile = resolveInside(ctx.project.localPath, relativePath);
  const existing = await readOptional(localFile);
  if (existing) await backupLocal(ctx, relativePath, existing.data);
  await writeFileAtomic(localFile, content);
}

/** Manually track a file by relative path, creating it if missing and updating the project manifest. */
export async function trackSecretFile(
  projectId: string,
  relativePath: string,
  initialContent?: string,
): Promise<boolean> {
  const ctx = await getProjectContext(projectId);
  const cleanPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanPath || cleanPath.split('/').includes('..')) {
    throw new Error(`Invalid secret file path: "${relativePath}"`);
  }

  // An offline share is fine (the file shows as local-only and can be pushed later). A locked one is
  // reported before anything changes locally.
  const shareReachable = await assertShareReachable(ctx.config).then(
    () => true,
    () => false,
  );
  const store = shareReachable ? await openStore(ctx) : null;

  // 1. If local path exists, ensure the file and .hangar.json manifest are updated
  if (ctx.project.localPath && fs.existsSync(ctx.project.localPath)) {
    const fullLocalPath = resolveInside(ctx.project.localPath, cleanPath);
    const existing = await readOptional(fullLocalPath);
    if (!existing) {
      await fs.promises.mkdir(path.dirname(fullLocalPath), { recursive: true });
      await writeFileAtomic(fullLocalPath, Buffer.from(initialContent ?? '', 'utf-8'));
    }

    const manifestPath = path.join(ctx.project.localPath, MANIFEST_FILE);
    const manifest = (await readJson<{
      projectId?: string;
      remoteFolder?: string;
      files?: Array<{ pattern: string }>;
    }>(manifestPath)) ?? {
      projectId: ctx.project.id,
      remoteFolder: ctx.project.remoteFolder || ctx.project.id,
      files: [{ pattern: '**/.env*' }],
      exclude: DEFAULT_EXCLUDE,
    };
    if (!Array.isArray(manifest.files)) manifest.files = [{ pattern: '**/.env*' }];
    const existsInManifest = manifest.files.some((f) => f.pattern === cleanPath);
    if (!existsInManifest) {
      manifest.files.push({ pattern: cleanPath });
      await writeJson(manifestPath, manifest);
    }
  }

  // 2. Seed the file on the share. Any failure (permissions, a corrupt project.json) is reported.
  if (store) {
    const existingServer = await store.read(cleanPath);
    if (!existingServer) {
      let contentToWrite = initialContent ?? '';
      if (ctx.project.localPath) {
        const local = await readOptional(resolveInside(ctx.project.localPath, cleanPath));
        if (local) contentToWrite = local.data.toString('utf-8');
      }
      await store.write(cleanPath, Buffer.from(contentToWrite, 'utf-8'));
    }

    await updateJsonFile<Record<string, unknown>>(
      path.join(ctx.remoteProjectRoot, 'project.json'),
      (projectData) => {
        const data = projectData ?? {};
        const currentTracked = Array.isArray(data.trackedProjectSecrets)
          ? (data.trackedProjectSecrets as string[])
          : [];
        if (currentTracked.includes(cleanPath)) return null;
        return { ...data, trackedProjectSecrets: [...currentTracked, cleanPath].sort() };
      },
    );
  }

  return true;
}
