import { execFileSync } from 'child_process';
import path from 'path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { shell } from '../__mocks__/electron';
import {
  createSandbox,
  disposeSandbox,
  PROJECT_ID,
  registerProject,
  removeUserData,
  type Sandbox,
  writeText,
} from '../test/sandbox';
import { FLOORPLAN_PATH, getFloorplanInfo, openFloorplan } from './floorplan';

let sb: Sandbox;

const FIXTURE_CONFIG = [
  'user.name=Alice',
  'user.email=alice@example.com',
  'commit.gpgsign=false',
  'core.hooksPath=no-hooks',
];

const git = (...args: string[]) =>
  // The developer's own signing and hooks must not reach these fixture commits
  execFileSync('git', [...FIXTURE_CONFIG.flatMap((entry) => ['-c', entry]), ...args], {
    cwd: sb.repo,
    stdio: 'pipe',
  });

beforeEach(async () => {
  sb = await createSandbox();
  shell.openPath.mockClear();
  await registerProject(sb);
});
afterEach(() => disposeSandbox(sb));
afterAll(() => removeUserData());

describe('getFloorplanInfo', () => {
  it('reports no floorplan when the clone has none', async () => {
    await expect(getFloorplanInfo(PROJECT_ID)).resolves.toEqual({ available: false });
  });

  it('does not guess the commit state when Git cannot read the folder', async () => {
    await writeText(sb.local(FLOORPLAN_PATH), '<html></html>');
    const info = await getFloorplanInfo(PROJECT_ID);
    expect(info).toMatchObject({ available: true, gitUnavailable: true });
    expect(info.uncommitted).toBeUndefined();
  });

  it('flags a floorplan that has not been committed', async () => {
    git('init', '-q');
    await writeText(sb.local(FLOORPLAN_PATH), '<html></html>');
    await expect(getFloorplanInfo(PROJECT_ID)).resolves.toMatchObject({
      available: true,
      uncommitted: true,
    });
  });

  it('reports the commit that last changed it, then notices local edits', async () => {
    git('init', '-q');
    await writeText(sb.local(FLOORPLAN_PATH), '<html></html>');
    git('add', FLOORPLAN_PATH);
    git('commit', '-q', '--no-verify', '-m', 'map');

    const committed = await getFloorplanInfo(PROJECT_ID);
    expect(committed).toMatchObject({ available: true, author: 'Alice' });
    expect(committed.commit).toBeTruthy();
    expect(committed.uncommitted).toBeUndefined();

    await writeText(sb.local(FLOORPLAN_PATH), '<html>new</html>');
    await expect(getFloorplanInfo(PROJECT_ID)).resolves.toMatchObject({ uncommitted: true });
  });

  it('rejects an unknown project', async () => {
    await expect(getFloorplanInfo('nope')).rejects.toThrow(/not found/);
  });
});

describe('openFloorplan', () => {
  it("opens the clone's floorplan", async () => {
    await writeText(sb.local(FLOORPLAN_PATH), '<html></html>');
    await expect(openFloorplan(PROJECT_ID)).resolves.toBe(true);
    expect(shell.openPath).toHaveBeenCalledWith(path.join(sb.repo, FLOORPLAN_PATH));
  });

  it('refuses when there is none', async () => {
    await expect(openFloorplan(PROJECT_ID)).rejects.toThrow(/no floorplan/);
    expect(shell.openPath).not.toHaveBeenCalled();
  });
});
