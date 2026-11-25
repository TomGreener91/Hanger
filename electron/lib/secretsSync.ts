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

const author = () => process.env.USERNAME || process.env.USER || 'developer';
const timestamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const sha256 = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex');

/** Union of tracked files found locally and on the share, as forward-slash relative paths. */
async function listTrackedFiles(ctx: ProjectContext): Promise<string[]> {
  const patterns = (ctx.manifest.files ?? []).map((f) => f.pattern);
  const ignore = Array.from(new Set([...(ctx.manifest.exclude ?? []), ...DEFAULT_EXCLUDE]));
  // A missing cwd simply matches nothing, so a project without a server folder yet is fine
  const glob = (cwd: string) =>
    findFiles(patterns, { cwd, dot: true, ignore, expandDirectories: false });
  const [local, remote] = await Promise.all([
    ctx.project.localPath ? glob(ctx.project.localPath) : Promise.resolve([]),
    findFiles('**/*', {
      cwd: ctx.remoteSecretsRoot,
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

/** Compare local, server and last-synced copies to label one tracked file. */
async function fileStatus(ctx: ProjectContext, relPath: string): Promise<FileSyncItem> {
  const [local, remote, base] = await Promise.all([
    ctx.project.localPath
      ? readOptional(resolveInside(ctx.project.localPath, relPath))
      : Promise.resolve(null),
    readOptional(resolveInside(ctx.remoteSecretsRoot, relPath)),
    readOptional(baseFile(ctx, relPath)),
  ]);
  const localHash = local ? sha256(local.data) : undefined;
  const remoteHash = remote ? sha256(remote.data) : undefined;

  let status: SyncStatus;
  if (!local) status = 'REMOTE_ONLY';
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
    remoteExists: !!remote,
    localHash,
    remoteHash,
    localMtime: local ? new Date(local.mtimeMs).toISOString() : undefined,
    remoteMtime: remote ? new Date(remote.mtimeMs).toISOString() : undefined,
    localSize: local?.data.length,
    remoteSize: remote?.data.length,
    status,
  };
}

/** Snapshot the server copy into secrets/.history before overwriting it. */
async function backupRemote(ctx: ProjectContext, relPath: string, data: Buffer): Promise<void> {
  const dir = path.join(ctx.remoteSecretsRoot, '.history', path.dirname(relPath));
  await writeFileAtomic(
    path.join(dir, `${path.basename(relPath)}_${timestamp()}_${author()}`),
    data,
  );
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
  const remoteFile = resolveInside(ctx.remoteSecretsRoot, relPath);
  const [local, remote, base] = await Promise.all([
    readOptional(localFile),
    readOptional(remoteFile),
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
  if (writeRemote) await assertUnchanged(remoteFile, remote?.mtimeMs ?? null);
  if (writeLocal) {
    if (local) await backupLocal(ctx, relPath, local.data);
    await writeFileAtomic(localFile, next);
  }
  if (writeRemote) {
    if (remote) await backupRemote(ctx, relPath, remote.data);
    await writeFileAtomic(remoteFile, next);
  }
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
  await assertShareReachable(ctx.config);
  const files = await Promise.all((await listTrackedFiles(ctx)).map((rel) => fileStatus(ctx, rel)));
  return {
    projectId: ctx.project.id,
    localRoot: ctx.project.localPath,
    remoteRoot: ctx.remoteSecretsRoot,
    files,
  };
}

/** Raw local and server content of one tracked file. */
export async function getFileDiff(
  projectId: string,
  relativePath: string,
): Promise<{ localContent: string; remoteContent: string }> {
  const ctx = await getProjectContext(projectId);
  await assertShareReachable(ctx.config);
  const read = async (file: string) => (await readOptional(file))?.data.toString('utf-8') ?? '';
  const [localContent, remoteContent] = await Promise.all([
    ctx.project.localPath
      ? read(resolveInside(ctx.project.localPath, relativePath))
      : Promise.resolve(''),
    read(resolveInside(ctx.remoteSecretsRoot, relativePath)),
  ]);
  return { localContent, remoteContent };
}

/** Sync one tracked file in the given direction, with optional per-key conflict choices. */
export async function syncProjectFile(
  projectId: string,
  relativePath: string,
  direction: SyncDirection,
  resolutions?: Record<string, SecretResolution>,
): Promise<FileSyncResult> {
  const ctx = await getProjectContext(projectId);
  await assertShareReachable(ctx.config);
  return syncFile(ctx, relativePath, direction, resolutions);
}

/** Sync every tracked file, collecting conflicts and per-file errors instead of stopping at the first. */
export async function syncAllFiles(
  projectId: string,
  direction: SyncDirection,
): Promise<SyncAllResult> {
  const ctx = await getProjectContext(projectId);
  await assertShareReachable(ctx.config);
  const paths = await listTrackedFiles(ctx);
  const results = await Promise.all(
    paths.map((p) =>
      syncFile(ctx, p, direction).catch((err): FileSyncResult => ({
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

  // 2. Seed the file on the share. An offline share is fine (the file shows as local-only and can be
  // pushed later); any other failure (permissions, a corrupt project.json) is reported.
  const shareReachable = await assertShareReachable(ctx.config).then(
    () => true,
    () => false,
  );
  if (shareReachable) {
    const serverFile = resolveInside(ctx.remoteSecretsRoot, cleanPath);
    const existingServer = await readOptional(serverFile);
    if (!existingServer) {
      let contentToWrite = initialContent ?? '';
      if (ctx.project.localPath) {
        const local = await readOptional(resolveInside(ctx.project.localPath, cleanPath));
        if (local) contentToWrite = local.data.toString('utf-8');
      }
      await fs.promises.mkdir(path.dirname(serverFile), { recursive: true });
      await writeFileAtomic(serverFile, Buffer.from(contentToWrite, 'utf-8'));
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
