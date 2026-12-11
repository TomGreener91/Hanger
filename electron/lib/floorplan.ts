import fs from 'fs';
import path from 'path';
import { shell } from 'electron';
import type { FloorplanInfo } from '../../src/types';
import { errorMessage, readJson } from './files';
import { assertShareReachable, getProjectContext } from './projects';

/** Share-side layout, written by `npm run floorplan` (scripts/floorplan.mjs). Keep both in step. */
export const FLOORPLAN_DIR = 'floorplan';
export const FLOORPLAN_FILE = 'index.html';
export const FLOORPLAN_META_FILE = 'floorplan.meta.json';

interface FloorplanMeta {
  generatedAt?: unknown;
  commit?: unknown;
  dirty?: unknown;
  generatedBy?: unknown;
}

const optionalString = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

async function floorplanPaths(projectId: string) {
  const ctx = await getProjectContext(projectId);
  await assertShareReachable(ctx.config);
  const dir = path.join(ctx.remoteProjectRoot, FLOORPLAN_DIR);
  return { page: path.join(dir, FLOORPLAN_FILE), meta: path.join(dir, FLOORPLAN_META_FILE) };
}

/** Whether the project has a published floorplan on the share, and when/from which commit. */
export async function getFloorplanInfo(projectId: string): Promise<FloorplanInfo> {
  const { page, meta } = await floorplanPaths(projectId);
  const stat = await fs.promises.stat(page).catch(() => null);
  if (!stat?.isFile()) return { available: false };

  // A missing or corrupt meta file only costs the "generated" line, never the page itself
  const info = await readJson<FloorplanMeta>(meta).catch(() => null);
  return {
    available: true,
    generatedAt: optionalString(info?.generatedAt) ?? stat.mtime.toISOString(),
    commit: optionalString(info?.commit),
    dirty: info?.dirty === true,
    generatedBy: optionalString(info?.generatedBy),
  };
}

/** Open the shared floorplan in the default browser. The path is built here, never taken from the renderer. */
export async function openFloorplan(projectId: string): Promise<boolean> {
  const { page } = await floorplanPaths(projectId);
  if (!(await fs.promises.stat(page).catch(() => null))?.isFile()) {
    throw new Error('No floorplan has been published for this project yet.');
  }
  const failure = await shell.openPath(page);
  if (failure) throw new Error(`Could not open the floorplan: ${errorMessage(failure)}`);
  return true;
}
