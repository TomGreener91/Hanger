import crypto from 'crypto';
import path from 'path';
import { glob as findFiles } from 'tinyglobby';
import type {
  FileSyncItem,
  FileSyncResult,
  ProjectScanResult,
  SyncAllResult,
  SyncDirection,
  SyncStatus,
} from '../../src/types';
import { mergeSecretContent } from '../../src/utils/secretParser';
import { errorMessage, readOptional, resolveInside, writeFileAtomic } from './files';
import {
  assertShareReachable,
  assertUnchanged,
  DEFAULT_EXCLUDE,
  getProjectContext,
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
    glob(ctx.project.localPath),
    glob(ctx.remoteSecretsRoot),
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
    readOptional(resolveInside(ctx.project.localPath, relPath)),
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

/** Push, pull or 3-way merge one file, backing up whatever gets overwritten. */
async function syncFile(
  ctx: ProjectContext,
  relPath: string,
  direction: SyncDirection,
): Promise<FileSyncResult> {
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
    const merged = mergeSecretContent(
      base ? base.data.toString('utf-8') : null,
      local.data.toString('utf-8'),
      remote.data.toString('utf-8'),
      relPath,
    );
    if ('conflicts' in merged) {
      return { success: false, conflict: true, conflictingKeys: merged.conflicts };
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
    read(resolveInside(ctx.project.localPath, relativePath)),
    read(resolveInside(ctx.remoteSecretsRoot, relativePath)),
  ]);
  return { localContent, remoteContent };
}

/** Sync one tracked file in the given direction. */
export async function syncProjectFile(
  projectId: string,
  relativePath: string,
  direction: SyncDirection,
): Promise<FileSyncResult> {
  const ctx = await getProjectContext(projectId);
  await assertShareReachable(ctx.config);
  return syncFile(ctx, relativePath, direction);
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
