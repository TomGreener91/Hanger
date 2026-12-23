import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { shell } from 'electron';
import type { FloorplanInfo } from '../../src/types';
import { getProject } from './projects';

/** The shareable export each repo commits; written by scripts/floorplan.mjs. Keep both in step. */
export const FLOORPLAN_PATH = 'floorplan/map.html';

/** Path of the clone's floorplan, or null when there is no clone or no floorplan in it. */
async function findFloorplan(projectId: string) {
  const { project } = await getProject(projectId);
  if (!project.localPath) return null;
  const file = path.join(project.localPath, FLOORPLAN_PATH);
  const stat = await fs.promises.stat(file).catch(() => null);
  return stat?.isFile() ? { root: project.localPath, file, stat } : null;
}

/** Run git without a shell; null when it fails (not a repo, no git), unlike empty output. */
const git = (cwd: string, args: string[]) =>
  new Promise<string | null>((resolve) =>
    execFile('git', args, { cwd, windowsHide: true }, (err, stdout) =>
      resolve(err ? null : stdout.trim()),
    ),
  );

/** Whether the clone has a floorplan, and which commit last changed it. */
export async function getFloorplanInfo(projectId: string): Promise<FloorplanInfo> {
  const found = await findFloorplan(projectId);
  if (!found) return { available: false };

  const [log, changes] = await Promise.all([
    // --no-show-signature: log.showSignature would prepend lines to the fields parsed below
    git(found.root, [
      'log',
      '-1',
      '--no-show-signature',
      '--format=%cI%n%h%n%an',
      '--',
      FLOORPLAN_PATH,
    ]),
    git(found.root, ['status', '--porcelain', '--ignored', '--', FLOORPLAN_PATH]),
  ]);
  const modifiedAt = found.stat.mtime.toISOString();
  // A local regeneration is newer than whatever was last committed
  if (changes) return { available: true, updatedAt: modifiedAt, uncommitted: true };
  // log also fails in a repo with no commits, where status has already reported the file above
  if (changes === null || log === null) {
    return { available: true, updatedAt: modifiedAt, gitUnavailable: true };
  }
  const [committedAt, commit, author] = log.split('\n');
  if (!commit) return { available: true, updatedAt: modifiedAt, uncommitted: true };
  return { available: true, updatedAt: committedAt, commit, author };
}

/** Open the floorplan in the default browser. The path is built here, never taken from the renderer. */
export async function openFloorplan(projectId: string): Promise<boolean> {
  const found = await findFloorplan(projectId);
  if (!found) throw new Error('This project has no floorplan yet.');
  const failure = await shell.openPath(found.file);
  if (failure) throw new Error(`Could not open the floorplan: ${failure}`);
  return true;
}
