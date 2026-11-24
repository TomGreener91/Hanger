// Temp folders standing in for a repo clone and the network share, for main-process tests.
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AppConfig, ProjectEntry } from '../../src/types';
import { userDataDir } from '../__mocks__/electron';
import { saveConfig } from '../lib/projects';

const fsp = fs.promises;

export const PROJECT_ID = '3f2b8c1e-6a4d-4e7b-9c2a-1d5e8f0a7b6c';
export const OTHER_PROJECT_ID = '9a7e5c3b-1d2f-4a6b-8c9d-0e1f2a3b4c5d';
export const REMOTE_FOLDER = 'billing';

export interface Sandbox {
  root: string;
  share: string;
  repo: string;
  /** A path inside the local clone. */
  local(rel: string): string;
  /** A path inside the project's secrets folder on the share. */
  remote(rel: string): string;
  /** A path inside this machine's per-project state (merge bases, local backups). */
  state(rel: string): string;
}

const removeDir = (dir: string) =>
  fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

/** Fresh share and repo folders, and an empty AppData (it's shared by every test in a file). */
export async function createSandbox(): Promise<Sandbox> {
  await removeDir(userDataDir);
  await fsp.mkdir(userDataDir, { recursive: true });
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'hangar-test-'));
  const share = path.join(root, 'share');
  const repo = path.join(root, 'repo');
  await fsp.mkdir(share, { recursive: true });
  await fsp.mkdir(repo, { recursive: true });
  return {
    root,
    share,
    repo,
    local: (rel) => path.join(repo, rel),
    remote: (rel) => path.join(share, REMOTE_FOLDER, 'secrets', rel),
    state: (rel) => path.join(userDataDir, 'project-state', PROJECT_ID, rel),
  };
}

export const disposeSandbox = (sb: Sandbox) => removeDir(sb.root);
export const removeUserData = () => removeDir(userDataDir);

export async function writeText(file: string, content: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content);
}

export const readText = (file: string) => fsp.readFile(file, 'utf-8');

export const readJsonFile = async <T>(file: string): Promise<T> =>
  JSON.parse(await readText(file)) as T;

export const exists = (file: string) =>
  fsp.access(file).then(
    () => true,
    () => false,
  );

export function projectEntry(sb: Sandbox, overrides: Partial<ProjectEntry> = {}): ProjectEntry {
  return {
    id: PROJECT_ID,
    name: 'Billing',
    localPath: sb.repo,
    remoteFolder: REMOTE_FOLDER,
    ...overrides,
  };
}

/** Save settings with one project, failing the test if the share wasn't updated. */
export async function registerProject(
  sb: Sandbox,
  overrides: Partial<ProjectEntry> = {},
): Promise<AppConfig> {
  const result = await saveConfig({
    globalNetworkRoot: sb.share,
    projects: [projectEntry(sb, overrides)],
  });
  if (result.shareError) throw new Error(result.shareError);
  return result.config;
}
