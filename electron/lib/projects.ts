import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { app } from 'electron';
import type { AppConfig, ProjectEntry, ProjectManifest, SaveConfigResult } from '../../src/types';
import { areGitRemotesMatching, normalizeGitRemote } from '../../src/utils/git';
import { normalizeTags } from '../../src/utils/tags';
import {
  errorMessage,
  isMissing,
  readJson,
  resolveInside,
  updateJsonFile,
  writeJson,
} from './files';
import { ensureSecretsFolder } from './shareStore';

// Resolved on use, not at import, so main can redirect userData first (HANGAR_USER_DATA)
const configFile = () => path.join(app.getPath('userData'), 'config.json');
/** The manifest each repo commits to say which files Hangar tracks and where they live on the share. */
export const MANIFEST_FILE = '.hangar.json';
// Per-machine sync state (merge bases, local bookmarks, local backups). Kept out of the repo on purpose.
const stateDir = () => path.join(app.getPath('userData'), 'project-state');
/** How long sync/script operations reuse a config read instead of hitting the share again. */
const CONFIG_CACHE_MS = 5_000;

export const DEFAULT_EXCLUDE = [
  '**/.env.example',
  `**/${MANIFEST_FILE}`,
  '**/node_modules/**',
  '**/.git/**',
  '**/.history/**',
  '**/.~*.tmp',
];

export interface ProjectContext {
  config: AppConfig;
  project: ProjectEntry;
  manifest: ProjectManifest;
  remoteProjectRoot: string;
  stateDir: string;
}

interface CentralRegistry {
  version?: string;
  updatedAt?: string;
  rev?: string;
  projects?: Array<{
    id: string;
    name: string;
    remoteFolder?: string;
    gitRemote?: string;
    gitFingerprint?: string;
    createdAt?: string;
    createdBy?: string;
    lastSynced?: string;
    tags?: string[];
  }>;
}

const author = () => process.env.USERNAME || process.env.USER || 'developer';

let cachedConfig: { at: number; value: Promise<AppConfig> } | null = null;

/** Remember a fresh config read for loadConfigCached. */
function remember(config: AppConfig): AppConfig {
  cachedConfig = { at: Date.now(), value: Promise.resolve(config) };
  return config;
}

/** Load the app config and merge with the network share's projects.json registry if reachable. */
export async function loadConfig(): Promise<AppConfig> {
  const localConfig: AppConfig = (await readJson<AppConfig>(configFile())) ?? {
    globalNetworkRoot: '',
    projects: [],
  };
  delete localConfig.registryError;

  if (!localConfig.globalNetworkRoot) {
    return remember(localConfig);
  }

  let centralRaw: CentralRegistry | Array<ProjectEntry> | null;
  try {
    // An offline or unmapped share reads as a missing file (null); anything else is a real problem
    centralRaw = await readJson<CentralRegistry | Array<ProjectEntry>>(
      path.join(localConfig.globalNetworkRoot, 'projects.json'),
    );
  } catch (err) {
    return remember({
      ...localConfig,
      registryError: `The team project list on the share could not be read: ${errorMessage(err)}`,
    });
  }
  if (!centralRaw) return remember(localConfig);

  const centralList = Array.isArray(centralRaw)
    ? centralRaw
    : Array.isArray(centralRaw.projects)
      ? centralRaw.projects
      : [];

  const merged: ProjectEntry[] = [];
  const matchedLocalIds = new Set<string>();

  for (const cp of centralList) {
    if (!cp || !cp.id) continue;
    const localMatch = localConfig.projects.find(
      (p) =>
        p.id === cp.id ||
        (p.remoteFolder &&
          cp.remoteFolder &&
          p.remoteFolder.toLowerCase() === cp.remoteFolder.toLowerCase()) ||
        (p.gitRemote && cp.gitRemote && p.gitRemote.toLowerCase() === cp.gitRemote.toLowerCase()),
    );

    if (localMatch) {
      matchedLocalIds.add(localMatch.id);
      merged.push({
        id: cp.id,
        // The name is shared: a rename on any machine is saved to the registry for everyone
        name: cp.name || localMatch.name,
        localPath: localMatch.localPath || '',
        remoteFolder: cp.remoteFolder || localMatch.remoteFolder || cp.id,
        gitRemote: cp.gitRemote || localMatch.gitRemote,
        isRemoteOnly: !localMatch.localPath,
        // Shared like the name; an entry written before tags existed falls back to this machine's
        tags: normalizeTags(Array.isArray(cp.tags) ? cp.tags : localMatch.tags),
      });
    } else {
      merged.push({
        id: cp.id,
        name: cp.name,
        localPath: '',
        remoteFolder: cp.remoteFolder || cp.id,
        gitRemote: cp.gitRemote,
        isRemoteOnly: true,
        tags: normalizeTags(cp.tags),
      });
    }
  }

  // Preserve any local-only projects not yet in the central registry
  for (const lp of localConfig.projects) {
    if (!matchedLocalIds.has(lp.id)) {
      merged.push(lp);
    }
  }

  // Auto-normalize any legacy non-UUID project IDs
  let hasLocalUuidMigration = false;
  for (const p of merged) {
    if (ensureProjectUuid(p)) {
      hasLocalUuidMigration = true;
    }
  }

  const finalConfig = {
    ...localConfig,
    projects: merged,
  };

  if (hasLocalUuidMigration) {
    void saveConfig(finalConfig).catch(() => {});
  }

  return remember(finalConfig);
}

/**
 * loadConfig for sync, link and script operations: reuses a read from the last few seconds so each
 * IPC call doesn't re-read projects.json over the network. Returns a copy callers may mutate.
 */
export async function loadConfigCached(): Promise<AppConfig> {
  if (!cachedConfig || Date.now() - cachedConfig.at >= CONFIG_CACHE_MS) {
    const value = loadConfig();
    cachedConfig = { at: Date.now(), value };
    value.catch(() => {
      if (cachedConfig?.value === value) cachedConfig = null;
    });
  }
  return structuredClone(await cachedConfig.value);
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Fixed namespace so every machine derives the same UUID from the same legacy id
const LEGACY_ID_NAMESPACE = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex');

/** RFC 4122 version-5 (name-based) UUID. */
function uuidFromName(name: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(LEGACY_ID_NAMESPACE)
    .update(`hangar:${name}`)
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * A single share subfolder name: no separators, no Windows-reserved characters, and no leading dot
 * (`.trash` and `.history` are Hangar's own).
 */
export function isSafeFolderName(name: unknown): boolean {
  return (
    typeof name === 'string' &&
    name.trim() === name &&
    name.length > 0 &&
    !name.startsWith('.') &&
    !name.endsWith('.') &&
    !/[\\/:*?"<>|]/.test(name) &&
    [...name].every((c) => c.charCodeAt(0) >= 32)
  );
}

/** Give a project a UUID id and a usable share folder, keeping legacy share folders where they are. */
export function ensureProjectUuid(project: ProjectEntry): boolean {
  let changed = false;
  if (!project.id || !UUID_REGEX.test(project.id)) {
    const legacyId = project.id;
    // Older entries without a remoteFolder lived in a share folder named after their id
    if (!project.remoteFolder && isSafeFolderName(legacyId)) project.remoteFolder = legacyId;
    project.id = legacyId ? uuidFromName(legacyId) : crypto.randomUUID();
    changed = true;
  }
  if (!isSafeFolderName(project.remoteFolder)) {
    project.remoteFolder = project.id;
    changed = true;
  }
  return changed;
}

/** The project's folder on the share, refusing anything that isn't a plain subfolder name. */
function remoteProjectRootFor(networkRoot: string, remoteFolder: string): string {
  if (!isSafeFolderName(remoteFolder)) {
    throw new Error(`Invalid share folder name "${remoteFolder}"`);
  }
  return resolveInside(networkRoot, remoteFolder);
}

/**
 * Ensure the project's folder exists on the share with a project.json describing it.
 * Never copies local files to the share: that only happens through an explicit push.
 */
export async function ensureServerProjectStructure(
  networkRoot: string,
  project: ProjectEntry,
): Promise<void> {
  if (!networkRoot || !path.isAbsolute(networkRoot)) return;

  const remoteFolder = project.remoteFolder || project.id;
  const remoteProjectRoot = remoteProjectRootFor(networkRoot, remoteFolder);
  await ensureSecretsFolder(networkRoot, remoteProjectRoot);

  await updateJsonFile<Record<string, unknown>>(
    path.join(remoteProjectRoot, 'project.json'),
    (existing) => {
      const data = existing ?? {};
      const identity = {
        id: project.id,
        name: project.name,
        remoteFolder,
        gitRemote: project.gitRemote || (data.gitRemote as string) || '',
        gitFingerprint: project.gitRemote
          ? normalizeGitRemote(project.gitRemote)
          : (data.gitFingerprint as string) || '',
      };
      // Rewriting an unchanged file on every settings save just churns the share
      if (existing && Object.entries(identity).every(([k, v]) => existing[k] === v)) return null;
      const now = new Date().toISOString();
      return {
        ...data,
        ...identity,
        createdAt: data.createdAt || now,
        createdBy: data.createdBy || author(),
        updatedAt: now,
        updatedBy: author(),
        trackedProjectSecrets: Array.isArray(data.trackedProjectSecrets)
          ? data.trackedProjectSecrets
          : [],
        links: Array.isArray(data.links) ? data.links : [],
      };
    },
  );
}

/**
 * Update or register projects in the central team projects.json on the network share.
 * Returns per-project folder errors; a registry write failure throws.
 */
export async function syncCentralRegistry(
  networkRoot: string,
  projects: ProjectEntry[],
): Promise<string[]> {
  const errors: string[] = [];
  for (const project of projects) {
    try {
      await ensureServerProjectStructure(networkRoot, project);
    } catch (err) {
      errors.push(`${project.name}: ${errorMessage(err)}`);
    }
  }

  await updateJsonFile<CentralRegistry>(path.join(networkRoot, 'projects.json'), (current) => {
    const registry: CentralRegistry = current ?? { version: '1.0', projects: [] };
    const list = Array.isArray(registry.projects) ? registry.projects : (registry.projects = []);

    for (const project of projects) {
      const existingIdx = list.findIndex(
        (p) =>
          p.id === project.id ||
          (p.remoteFolder &&
            project.remoteFolder &&
            p.remoteFolder.toLowerCase() === project.remoteFolder.toLowerCase()) ||
          (p.gitRemote &&
            project.gitRemote &&
            areGitRemotesMatching(p.gitRemote, project.gitRemote)),
      );

      const centralEntry = {
        id: project.id,
        name: project.name,
        remoteFolder: project.remoteFolder || project.id,
        gitRemote: project.gitRemote,
        gitFingerprint: project.gitRemote ? normalizeGitRemote(project.gitRemote) : undefined,
        tags: normalizeTags(project.tags),
        lastSynced: new Date().toISOString(),
      };

      if (existingIdx >= 0) {
        list[existingIdx] = { ...list[existingIdx], ...centralEntry };
      } else {
        list.push(centralEntry);
      }
    }

    registry.updatedAt = new Date().toISOString();
    return registry;
  });

  return errors;
}

/** Remove a project from the central team projects.json registry on the network share. */
export async function removeCentralProject(networkRoot: string, projectId: string): Promise<void> {
  await updateJsonFile<CentralRegistry>(path.join(networkRoot, 'projects.json'), (registry) => {
    if (!registry || !Array.isArray(registry.projects)) return null;
    registry.projects = registry.projects.filter(
      (p) => p.id !== projectId && p.remoteFolder !== projectId,
    );
    registry.updatedAt = new Date().toISOString();
    return registry;
  });
}

/** Query the git remote origin url for a folder, or null if not a repo / no remote. */
function getGitRemoteOrigin(localPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['config', '--get', 'remote.origin.url'],
      { cwd: localPath, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout?.trim()) return resolve(null);
        resolve(stdout.trim());
      },
    );
  });
}

/** A manifest id names this project, directly or as the legacy id it was migrated from. */
const isSameProjectId = (manifestId: string, projectId: string) =>
  manifestId.toLowerCase() === projectId.toLowerCase() ||
  (!UUID_REGEX.test(manifestId) && uuidFromName(manifestId) === projectId);

/**
 * Validate that a project's local path exists, isn't another project's folder or repo, and matches
 * the project's expected Git origin.
 */
export async function validateProjectLocalPath(
  config: AppConfig,
  project: ProjectEntry,
): Promise<void> {
  const localDir = project.localPath.trim();
  if (!fs.existsSync(localDir)) {
    throw new Error(`Local directory "${localDir}" does not exist.`);
  }

  const target = path.resolve(localDir).toLowerCase();
  const otherLink = config.projects.find(
    (p) =>
      p.id !== project.id &&
      p.localPath?.trim() &&
      path.resolve(p.localPath.trim()).toLowerCase() === target,
  );
  if (otherLink) {
    throw new Error(`"${localDir}" is already linked to the project "${otherLink.name}".`);
  }

  // A committed manifest names the project the repo belongs to; linking it elsewhere would cross-wire share folders
  const manifest = await readJson<ProjectManifest>(path.join(localDir, MANIFEST_FILE)).catch(
    () => null,
  );
  const manifestId = manifest?.projectId?.trim();
  if (manifestId && !isSameProjectId(manifestId, project.id)) {
    throw new Error(
      `${MANIFEST_FILE} in "${localDir}" belongs to a different Hangar project (${manifestId}).`,
    );
  }

  // Find expected git remote: either in project itself or in central registry
  let expectedRemote = project.gitRemote?.trim() || '';
  if (!expectedRemote && config.globalNetworkRoot) {
    try {
      const registryPath = path.join(config.globalNetworkRoot, 'projects.json');
      const central = await readJson<CentralRegistry>(registryPath);
      const match = central?.projects?.find(
        (p) => p.id === project.id || (p.remoteFolder && p.remoteFolder === project.remoteFolder),
      );
      if (match?.gitRemote) expectedRemote = match.gitRemote.trim();
    } catch {
      // Ignore if registry is unreadable
    }
  }

  if (expectedRemote) {
    const localRemote = await getGitRemoteOrigin(localDir);
    if (!localRemote) {
      throw new Error(
        `Selected folder "${localDir}" is not a Git repository or has no remote.origin.url configured.`,
      );
    }
    if (!areGitRemotesMatching(localRemote, expectedRemote)) {
      throw new Error(
        `Git remote mismatch! Selected folder origin (${localRemote}) does not match this project (${expectedRemote}).`,
      );
    }
  }
}

/** Identifies a project's link to a local folder, so unchanged links skip re-validation. */
const localLinkKey = (p: ProjectEntry) =>
  `${path.resolve(p.localPath.trim()).toLowerCase()}|${(p.gitRemote ?? '').trim().toLowerCase()}`;

/** A repo's committed .hangar.json decides its share folder, so every machine and code path agrees. */
async function adoptManifestFolder(project: ProjectEntry): Promise<void> {
  const manifest = await readJson<ProjectManifest>(
    path.join(project.localPath, MANIFEST_FILE),
  ).catch(() => null);
  if (!manifest?.remoteFolder || manifest.remoteFolder === project.remoteFolder) return;
  if (!isSafeFolderName(manifest.remoteFolder)) {
    throw new Error(
      `${MANIFEST_FILE} in ${project.localPath} has an invalid remoteFolder "${manifest.remoteFolder}"`,
    );
  }
  project.remoteFolder = manifest.remoteFolder;
}

/** Persist the app config locally and update the central projects.json on the network share. */
export async function saveConfig(input: AppConfig): Promise<SaveConfigResult> {
  if (typeof input?.globalNetworkRoot !== 'string' || !Array.isArray(input.projects)) {
    throw new Error('Refusing to save a malformed config');
  }
  if (input.globalNetworkRoot && !path.isAbsolute(input.globalNetworkRoot)) {
    throw new Error(
      `Network share must be a full path such as O:\\Shared or \\\\server\\share, not "${input.globalNetworkRoot}"`,
    );
  }
  // registryError is a load-time warning and never persisted
  const config: AppConfig = {
    globalNetworkRoot: input.globalNetworkRoot,
    projects: input.projects,
  };

  for (const project of config.projects) {
    ensureProjectUuid(project);
    project.tags = normalizeTags(project.tags);
  }

  const previous = (await readJson<AppConfig>(configFile()).catch(() => null))?.projects ?? [];
  const unchangedLinks = new Set(previous.filter((p) => p.localPath?.trim()).map(localLinkKey));
  for (const project of config.projects) {
    if (!project.localPath?.trim()) continue;
    // A project listed from the share carries this until it gets a folder (clone, link)
    project.isRemoteOnly = false;
    // Only a new or re-pointed folder needs the git check, so one moved repo can't block every save
    if (!unchangedLinks.has(localLinkKey(project))) {
      await validateProjectLocalPath(config, project);
    }
    await adoptManifestFolder(project);
  }

  await writeJson(configFile(), config);
  cachedConfig = null;

  if (!config.globalNetworkRoot) return { config };
  try {
    await fs.promises.access(config.globalNetworkRoot);
  } catch {
    return { config, shareError: `Network share is not reachable: ${config.globalNetworkRoot}` };
  }
  try {
    const errors = await syncCentralRegistry(config.globalNetworkRoot, config.projects);
    return errors.length ? { config, shareError: errors.join('; ') } : { config };
  } catch (err) {
    return { config, shareError: errorMessage(err) };
  }
}

/** Look up a registered project by its exact id. */
export async function getProject(
  projectId: string,
): Promise<{ config: AppConfig; project: ProjectEntry }> {
  const config = await loadConfigCached();
  const project = config.projects.find((p) => p.id === projectId);
  if (!project) throw new Error(`Project "${projectId}" not found`);
  return { config, project };
}

/** Resolve everything a sync operation needs: manifest, server folders and local state folder. */
export async function getProjectContext(projectId: string): Promise<ProjectContext> {
  const { config, project } = await getProject(projectId);
  const manifest: ProjectManifest = (project.localPath
    ? await readJson<ProjectManifest>(path.join(project.localPath, MANIFEST_FILE))
    : null) ?? {
    projectId: project.id,
    remoteFolder: project.remoteFolder || project.id,
    files: [{ pattern: '**/.env*' }],
    exclude: DEFAULT_EXCLUDE,
  };
  // remoteFolder comes from a committed file, so it must be a plain folder inside the share root
  const remoteProjectRoot = remoteProjectRootFor(
    config.globalNetworkRoot,
    manifest.remoteFolder || project.remoteFolder || project.id,
  );
  return {
    config,
    project,
    manifest,
    remoteProjectRoot,
    stateDir: resolveInside(stateDir(), project.id.replace(/[^\w.-]/g, '_')),
  };
}

/** Fail fast with a clear message when the network share is offline or unmapped. */
export async function assertShareReachable(config: AppConfig): Promise<void> {
  // Also stops a blank root from resolving share paths relative to the app's working directory
  if (!path.isAbsolute(config.globalNetworkRoot)) {
    throw new Error('No network share folder is set on this machine. Choose one in Settings.');
  }
  try {
    await fs.promises.access(config.globalNetworkRoot);
  } catch {
    throw new Error(`Network share is not reachable: ${config.globalNetworkRoot}`);
  }
}

/** Refuse to overwrite a server file that someone else changed after we read it. */
export async function assertUnchanged(file: string, expectedMtimeMs: number | null): Promise<void> {
  // ponytail: check-then-write leaves a tiny race window; a lock file on the share closes it if teams ever hit it
  const stat = await fs.promises.stat(file).catch((err: unknown) => {
    if (isMissing(err)) return null;
    throw err;
  });
  if ((stat?.mtimeMs ?? null) !== expectedMtimeMs) {
    throw new Error(
      `${path.basename(file)} changed on the server during sync; refresh and try again`,
    );
  }
}
