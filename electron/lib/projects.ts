import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import type { AppConfig, ProjectEntry, ProjectManifest } from '../../src/types';
import { isMissing, readJson, resolveInside, writeJson } from './files';

const CONFIG_FILE = path.join(app.getPath('userData'), 'env-sync-config.json');
// Per-machine sync state (merge bases, local bookmarks, local backups). Kept out of the repo on purpose.
const STATE_DIR = path.join(app.getPath('userData'), 'project-state');

export const DEFAULT_EXCLUDE = [
  '**/.env.example',
  '**/.envsync.json',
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

/** Load the app config, migrating from the app's former AppData folders on first run. */
export async function loadConfig(): Promise<AppConfig> {
  const config = await readJson<AppConfig>(CONFIG_FILE);
  if (config) return config;

  // Newest former name first: "CD Dev Project Management" became "Hangar"
  const legacyFolders = [
    'CD Dev Project Management',
    'cd-dev-project-management',
    'env-sync-desktop',
  ];
  for (const folder of legacyFolders) {
    const legacyDir = path.join(app.getPath('appData'), folder);
    const legacy = await readJson<AppConfig>(path.join(legacyDir, 'env-sync-config.json')).catch(
      () => null,
    );
    if (!legacy) continue;
    // Bring the per-machine sync state along so merge bases and backups survive the rename
    await fs.promises
      .cp(path.join(legacyDir, 'project-state'), STATE_DIR, { recursive: true, force: false })
      .catch(() => undefined);
    await saveConfig(legacy);
    return legacy;
  }

  // No default share: each machine picks its own folder in Settings (it's stored only in this file)
  return { globalNetworkRoot: '', projects: [] };
}

/** Persist the app config after a minimal shape check. */
export async function saveConfig(config: AppConfig): Promise<void> {
  if (typeof config?.globalNetworkRoot !== 'string' || !Array.isArray(config.projects)) {
    throw new Error('Refusing to save a malformed config');
  }
  if (config.globalNetworkRoot && !path.isAbsolute(config.globalNetworkRoot)) {
    throw new Error(
      `Network share must be a full path such as O:\\Shared or \\\\server\\share, not "${config.globalNetworkRoot}"`,
    );
  }
  await writeJson(CONFIG_FILE, config);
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
  const manifest: ProjectManifest = (await readJson<ProjectManifest>(
    path.join(project.localPath, '.envsync.json'),
  )) ?? {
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
