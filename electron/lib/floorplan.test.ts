import path from 'path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { shell } from '../__mocks__/electron';
import {
  createSandbox,
  disposeSandbox,
  PROJECT_ID,
  registerProject,
  REMOTE_FOLDER,
  removeUserData,
  type Sandbox,
  writeText,
} from '../test/sandbox';
import {
  FLOORPLAN_DIR,
  FLOORPLAN_FILE,
  FLOORPLAN_META_FILE,
  getFloorplanInfo,
  openFloorplan,
} from './floorplan';

let sb: Sandbox;
const published = (file: string) => path.join(sb.share, REMOTE_FOLDER, FLOORPLAN_DIR, file);

beforeEach(async () => {
  sb = await createSandbox();
  shell.openPath.mockClear();
  await registerProject(sb);
});
afterEach(() => disposeSandbox(sb));
afterAll(() => removeUserData());

describe('getFloorplanInfo', () => {
  it('reports no floorplan before one is published', async () => {
    await expect(getFloorplanInfo(PROJECT_ID)).resolves.toEqual({ available: false });
  });

  it('reads the publish details from the meta file', async () => {
    await writeText(published(FLOORPLAN_FILE), '<html></html>');
    await writeText(
      published(FLOORPLAN_META_FILE),
      JSON.stringify({ generatedAt: '2026-12-01T10:00:00.000Z', commit: 'abc1234', dirty: true }),
    );
    await expect(getFloorplanInfo(PROJECT_ID)).resolves.toMatchObject({
      available: true,
      generatedAt: '2026-12-01T10:00:00.000Z',
      commit: 'abc1234',
      dirty: true,
    });
  });

  it('still reports the page when the meta file is missing or corrupt', async () => {
    await writeText(published(FLOORPLAN_FILE), '<html></html>');
    await writeText(published(FLOORPLAN_META_FILE), '{ not json');
    const info = await getFloorplanInfo(PROJECT_ID);
    expect(info.available).toBe(true);
    expect(info.generatedAt).toBeTruthy();
    expect(info.commit).toBeUndefined();
  });

  it('rejects an unknown project', async () => {
    await expect(getFloorplanInfo('nope')).rejects.toThrow(/not found/);
  });
});

describe('openFloorplan', () => {
  it('opens the published page', async () => {
    await writeText(published(FLOORPLAN_FILE), '<html></html>');
    await expect(openFloorplan(PROJECT_ID)).resolves.toBe(true);
    expect(shell.openPath).toHaveBeenCalledWith(published(FLOORPLAN_FILE));
  });

  it('refuses when nothing is published', async () => {
    await expect(openFloorplan(PROJECT_ID)).rejects.toThrow(/No floorplan/);
    expect(shell.openPath).not.toHaveBeenCalled();
  });
});
