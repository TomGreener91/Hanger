import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { app } from 'electron';
import type { AppConfig, ProjectEntry, ProjectManifest } from '../../src/types';
import { areGitRemotesMatching, normalizeGitRemote } from '../../src/utils/git';
import { isMissing, readJson, resolveInside, writeJson } from './files';

const CONFIG_FILE = path.join(app.getPath('userData'), 'config.json');
/** The manifest each repo commits to say which files Hangar tracks and where they live on the share. */
export const MANIFEST_FILE = '.hangar.json';
// Per-machine sync state (merge bases, local bookmarks, local backups). Kept out of the repo on purpose.
const STATE_DIR = path.join(app.getPath('userData'), 'project-state');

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
  remoteSecretsRoot: string;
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
  }>;
}

/** Load the app config and merge with the network share's projects.json registry if reachable. */
export async function loadConfig(): Promise<AppConfig> {
  const localConfig: AppConfig = (await readJson<AppConfig>(CONFIG_FILE)) ?? {
    globalNetworkRoot: '',
    projects: [],
  };

  if (!localConfig.globalNetworkRoot) {
    return localConfig;
  }

  try {
    const registryPath = path.join(localConfig.globalNetworkRoot, 'projects.json');
    const centralRaw = await readJson<CentralRegistry | Array<ProjectEntry>>(registryPath);
    if (!centralRaw) return localConfig;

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
          (p.gitRemote &&
            cp.gitRemote &&
            p.gitRemote.toLowerCase() === cp.gitRemote.toLowerCase()),
      );

      if (localMatch) {
        matchedLocalIds.add(localMatch.id);
        merged.push({
          id: cp.id,
          name: localMatch.name || cp.name,
          localPath: localMatch.localPath || '',
          remoteFolder: cp.remoteFolder || localMatch.remoteFolder || cp.id,
          gitRemote: cp.gitRemote || localMatch.gitRemote,
          isRemoteOnly: !localMatch.localPath,
        });
      } else {
        merged.push({
          id: cp.id,
          name: cp.name,
          localPath: '',
          remoteFolder: cp.remoteFolder || cp.id,
          gitRemote: cp.gitRemote,
          isRemoteOnly: true,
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

    return finalConfig;
  } catch {
    return localConfig;
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ensure a project has a valid UUID, assigning one if missing. */
export function ensureProjectUuid(project: ProjectEntry): boolean {
  let changed = false;
  if (!project.id || !UUID_REGEX.test(project.id)) {
    project.id = crypto.randomUUID();
    changed = true;
  }
  if (!project.remoteFolder || !UUID_REGEX.test(project.remoteFolder)) {
    project.remoteFolder = project.id;
    changed = true;
  }
  return changed;
}

/** Ensure server partition exists on the network share: <remoteFolder>/secrets, project.json, and seed initial secrets if any. */
export async function ensureServerProjectStructure(
  networkRoot: string,
  project: ProjectEntry,
): Promise<void> {
  if (!networkRoot || !path.isAbsolute(networkRoot)) return;

  const remoteFolder = project.remoteFolder || project.id;
  const remoteProjectRoot = path.join(networkRoot, remoteFolder);
  const remoteSecretsRoot = path.join(remoteProjectRoot, 'secrets');
  const projectJsonPath = path.join(remoteProjectRoot, 'project.json');

  await fs.promises.mkdir(remoteSecretsRoot, { recursive: true });

  // Read existing remote project.json if present
  const existingProjectData = (await readJson<Record<string, unknown>>(projectJsonPath)) ?? {};

  // Auto-discover any local .env* or secret files if localPath exists
  const localSecrets: string[] = [];
  if (project.localPath && fs.existsSync(project.localPath)) {
    try {
      const dirents = await fs.promises.readdir(project.localPath, { withFileTypes: true });
      for (const ent of dirents) {
        if (!ent.isFile()) continue;
        const name = ent.name;
        if (
          name.startsWith('.env') &&
          name !== '.env.example' &&
          !name.endsWith('.example')
        ) {
          localSecrets.push(name);
        }
      }
    } catch {
      // Ignore if local directory cannot be read
    }

    // Seed any missing files from local into the server's secrets/ folder
    for (const rel of localSecrets) {
      try {
        const dest = path.join(remoteSecretsRoot, rel);
        if (!fs.existsSync(dest)) {
          const src = path.join(project.localPath, rel);
          await fs.promises.mkdir(path.dirname(dest), { recursive: true });
          await fs.promises.copyFile(src, dest);
        }
      } catch {
        // Ignore copy failures for individual secret files
      }
    }
  }

  // Combine tracked secrets list
  const currentTracked = Array.isArray(existingProjectData.trackedProjectSecrets)
    ? (existingProjectData.trackedProjectSecrets as string[])
    : [];
  const updatedTracked = Array.from(new Set([...currentTracked, ...localSecrets])).sort();

  const author = process.env.USERNAME || process.env.USER || 'developer';
  const updatedProjectJson = {
    ...existingProjectData,
    id: project.id,
    name: project.name,
    remoteFolder,
    gitRemote: project.gitRemote || (existingProjectData.gitRemote as string) || '',
    gitFingerprint: project.gitRemote ? normalizeGitRemote(project.gitRemote) : (existingProjectData.gitFingerprint as string) || '',
    createdAt: (existingProjectData.createdAt as string) || new Date().toISOString(),
    createdBy: (existingProjectData.createdBy as string) || author,
    updatedAt: new Date().toISOString(),
    updatedBy: author,
    trackedProjectSecrets: updatedTracked,
    links: Array.isArray(existingProjectData.links) ? existingProjectData.links : [],
  };

  await writeJson(projectJsonPath, updatedProjectJson);
}

/** Update or register projects in the central team projects.json on the network share. */
export async function syncCentralRegistry(
  networkRoot: string,
  projects: ProjectEntry[],
): Promise<void> {
  const registryPath = path.join(networkRoot, 'projects.json');
  const registry: CentralRegistry = (await readJson<CentralRegistry>(registryPath)) ?? {
    version: '1.0',
    updatedAt: new Date().toISOString(),
    projects: [],
  };
  if (!Array.isArray(registry.projects)) {
    registry.projects = [];
  }

  for (const project of projects) {
    // 1. Ensure server folder, project.json, and secrets exist on the share
    try {
      await ensureServerProjectStructure(networkRoot, project);
    } catch {
      // Continue even if server folder creation fails temporarily
    }

    // 2. Add or update in registry list
    const existingIdx = registry.projects.findIndex(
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
      lastSynced: new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      registry.projects[existingIdx] = {
        ...registry.projects[existingIdx],
        ...centralEntry,
      };
    } else {
      registry.projects.push(centralEntry);
    }
  }

  registry.updatedAt = new Date().toISOString();
  await writeJson(registryPath, registry);
}

/** Remove a project from the central team projects.json registry on the network share. */
export async function removeCentralProject(
  networkRoot: string,
  projectId: string,
): Promise<void> {
  const registryPath = path.join(networkRoot, 'projects.json');
  const registry = await readJson<CentralRegistry>(registryPath);
  if (registry && Array.isArray(registry.projects)) {
    registry.projects = registry.projects.filter(
      (p) => p.id !== projectId && p.remoteFolder !== projectId,
    );
    registry.updatedAt = new Date().toISOString();
    await writeJson(registryPath, registry);
  }
}

/** Query the git remote origin url for a folder, or null if not a repo / no remote. */
function getGitRemoteOrigin(localPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    exec('git config --get remote.origin.url', { cwd: localPath }, (err, stdout) => {
      if (err || !stdout?.trim()) return resolve(null);
      resolve(stdout.trim());
    });
  });
}

/** Validate that a project's local path exists and matches the project's expected Git origin. */
export async function validateProjectLocalPath(
  config: AppConfig,
  project: ProjectEntry,
): Promise<void> {
  const localDir = project.localPath.trim();
  if (!fs.existsSync(localDir)) {
    throw new Error(`Local directory "${localDir}" does not exist.`);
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

/** Persist the app config locally and update the central projects.json on the network share. */
export async function saveConfig(config: AppConfig): Promise<void> {
  if (typeof config?.globalNetworkRoot !== 'string' || !Array.isArray(config.projects)) {
    throw new Error('Refusing to save a malformed config');
  }
  if (config.globalNetworkRoot && !path.isAbsolute(config.globalNetworkRoot)) {
    throw new Error(
      `Network share must be a full path such as O:\\Shared or \\\\server\\share, not "${config.globalNetworkRoot}"`,
    );
  }

  // Ensure all projects have valid UUIDs
  for (const project of config.projects) {
    ensureProjectUuid(project);
  }

  // Verify any project with a localPath matches the project's Git origin
  for (const project of config.projects) {
    if (project.localPath && project.localPath.trim()) {
      await validateProjectLocalPath(config, project);
    }
  }

  // 1. Save locally (preserving user's localPath mappings)
  await writeJson(CONFIG_FILE, config);

  // 2. If network share is set and reachable, update central projects.json and ensure structure
  if (config.globalNetworkRoot) {
    try {
      await syncCentralRegistry(config.globalNetworkRoot, config.projects);
    } catch {
      // Don't fail local save if network share is temporarily unreachable
    }
  }
}

/** Look up a registered project by its exact id. */
export async function getProject(
  projectId: string,
): Promise<{ config: AppConfig; project: ProjectEntry }> {
  const config = await loadConfig();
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
  // remoteFolder comes from a committed file, so it must stay inside the share root
  const remoteProjectRoot = resolveInside(
    config.globalNetworkRoot,
    manifest.remoteFolder || project.remoteFolder || project.id,
  );
  return {
    config,
    project,
    manifest,
    remoteProjectRoot,
    remoteSecretsRoot: path.join(remoteProjectRoot, 'secrets'),
    stateDir: resolveInside(STATE_DIR, project.id.replace(/[^\w.-]/g, '_')),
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
