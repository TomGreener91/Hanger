import fs from 'fs';
import path from 'path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SyncDirection } from '../../src/types';
import {
  createSandbox,
  disposeSandbox,
  exists,
  PROJECT_ID,
  projectEntry,
  readJsonFile,
  readText,
  registerProject,
  REMOTE_FOLDER,
  removeUserData,
  type Sandbox,
  writeText,
} from '../test/sandbox';
import { saveConfig } from './projects';
import { scanProject, syncAllFiles, syncProjectFile, trackSecretFile } from './secretsSync';

let sb: Sandbox;

beforeEach(async () => {
  sb = await createSandbox();
  await registerProject(sb);
});
afterEach(() => disposeSandbox(sb));
afterAll(() => removeUserData());

const sync = (rel: string, direction: SyncDirection) => syncProjectFile(PROJECT_ID, rel, direction);

/** Make the local copy, the share copy and the merge base agree, as after an earlier sync. */
async function syncedBaseline(rel: string, content: string): Promise<void> {
  await writeText(sb.local(rel), content);
  expect(await sync(rel, 'push')).toMatchObject({ success: true });
}

const listDir = (dir: string) => fs.promises.readdir(dir).catch(() => [] as string[]);

describe('push and pull', () => {
  it('push copies the local file to the share and records the merge base', async () => {
    await writeText(sb.local('.env'), 'A=1\n');

    expect(await sync('.env', 'push')).toEqual({ success: true, action: 'pushed' });
    expect(await readText(sb.remote('.env'))).toBe('A=1\n');
    expect(await readText(sb.state('secrets-base/.env'))).toBe('A=1\n');
  });

  it('pull overwrites the local copy and keeps a backup of what it replaced', async () => {
    await writeText(sb.local('.env'), 'A=1\n');
    await writeText(sb.remote('.env'), 'A=2\n');

    expect(await sync('.env', 'pull')).toEqual({ success: true, action: 'pulled' });
    expect(await readText(sb.local('.env'))).toBe('A=2\n');

    const backups = await listDir(sb.state('history'));
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(/^\.env_/);
    expect(await readText(path.join(sb.state('history'), backups[0]))).toBe('A=1\n');
  });

  it('push backs up the share copy it overwrites into secrets/.history', async () => {
    await writeText(sb.remote('.env'), 'A=old\n');
    await writeText(sb.local('.env'), 'A=new\n');

    await sync('.env', 'push');

    const backups = await listDir(sb.remote('.history'));
    expect(backups).toHaveLength(1);
    expect(await readText(path.join(sb.remote('.history'), backups[0]))).toBe('A=old\n');
  });

  it.each<SyncDirection>(['push', 'pull', 'sync'])(
    '%s without a linked local folder is refused and records no merge base',
    async (direction) => {
      await registerProject(sb, { localPath: '' });
      await writeText(sb.remote('.env'), 'A=1\n');

      const result = await sync('.env', direction);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/Clone or link the repository/);
      // A base recorded here would later make a stale clone look newer than the team's copy
      expect(await exists(sb.state('secrets-base/.env'))).toBe(false);
    },
  );
});

describe('three-way sync', () => {
  it('merges changes to different keys on each side and writes the result to both', async () => {
    await syncedBaseline('.env', 'A=1\nB=1\n');
    await writeText(sb.local('.env'), 'A=2\nB=1\n');
    await writeText(sb.remote('.env'), 'A=1\nB=2\n');

    expect(await sync('.env', 'sync')).toEqual({ success: true, action: 'merged' });
    expect(await readText(sb.local('.env'))).toBe('A=2\nB=2\n');
    expect(await readText(sb.remote('.env'))).toBe('A=2\nB=2\n');
  });

  it('pulls when only the share changed since the last sync', async () => {
    await syncedBaseline('.env', 'A=1\n');
    await writeText(sb.remote('.env'), 'A=1\nB=2\n');

    expect(await sync('.env', 'sync')).toEqual({ success: true, action: 'pulled' });
    expect(await readText(sb.local('.env'))).toBe('A=1\nB=2\n');
  });

  it('pushes when only the local copy changed since the last sync', async () => {
    await syncedBaseline('.env', 'A=1\n');
    await writeText(sb.local('.env'), 'A=1\nB=2\n');

    expect(await sync('.env', 'sync')).toEqual({ success: true, action: 'pushed' });
    expect(await readText(sb.remote('.env'))).toBe('A=1\nB=2\n');
  });

  it('reports conflicting keys and leaves both copies untouched', async () => {
    await syncedBaseline('.env', 'A=1\n');
    await writeText(sb.local('.env'), 'A=2\n');
    await writeText(sb.remote('.env'), 'A=3\n');

    expect(await sync('.env', 'sync')).toMatchObject({
      success: false,
      conflict: true,
      conflictingKeys: ['A'],
    });
    expect(await readText(sb.local('.env'))).toBe('A=2\n');
    expect(await readText(sb.remote('.env'))).toBe('A=3\n');
  });

  it("reports each side's value for conflicting keys", async () => {
    await syncedBaseline('.env', 'A=1\nB=1\n');
    await writeText(sb.local('.env'), 'A=2\n');
    await writeText(sb.remote('.env'), 'A=3\n');

    expect((await sync('.env', 'sync')).conflictDetails).toEqual([
      { key: 'A', local: '2', remote: '3' },
    ]);
  });

  it('settles conflicts per key and still merges every other change from both sides', async () => {
    await syncedBaseline('.env', 'A=1\nB=1\nC=1\n');
    await writeText(sb.local('.env'), 'A=2\nB=1\nC=1\nMINE=x\n');
    await writeText(sb.remote('.env'), 'A=3\nB=2\nC=1\n');

    expect(await syncProjectFile(PROJECT_ID, '.env', 'sync', { A: 'remote' })).toEqual({
      success: true,
      action: 'merged',
    });

    const expected = 'A=3\nB=2\nC=1\nMINE=x\n';
    expect(await readText(sb.local('.env'))).toBe(expected);
    expect(await readText(sb.remote('.env'))).toBe(expected);
  });

  it('keeps reporting conflicts the choices did not cover', async () => {
    await syncedBaseline('.env', 'A=1\nB=1\n');
    await writeText(sb.local('.env'), 'A=2\nB=2\n');
    await writeText(sb.remote('.env'), 'A=3\nB=3\n');

    const result = await syncProjectFile(PROJECT_ID, '.env', 'sync', { A: 'local' });

    expect(result).toMatchObject({ success: false, conflict: true, conflictingKeys: ['B'] });
    expect(await readText(sb.local('.env'))).toBe('A=2\nB=2\n');
  });

  it('sync all keeps going past a conflict and reports it per file', async () => {
    await syncedBaseline('.env', 'A=1\n');
    await writeText(sb.local('.env'), 'A=2\n');
    await writeText(sb.remote('.env'), 'A=3\n');
    await writeText(sb.local('.env.local'), 'B=1\n');

    expect(await syncAllFiles(PROJECT_ID, 'sync')).toEqual({
      success: false,
      conflicts: ['.env'],
      errors: [],
    });
    expect(await readText(sb.remote('.env.local'))).toBe('B=1\n');
  });
});

describe('scan', () => {
  it('labels each file from its local, share and last-synced copies', async () => {
    await syncedBaseline('.env.same', 'A=1\n');

    await syncedBaseline('.env.localAhead', 'A=1\n');
    await writeText(sb.local('.env.localAhead'), 'A=2\n');

    await syncedBaseline('.env.remoteAhead', 'A=1\n');
    await writeText(sb.remote('.env.remoteAhead'), 'A=2\n');

    await syncedBaseline('.env.conflict', 'A=1\n');
    await writeText(sb.local('.env.conflict'), 'A=2\n');
    await writeText(sb.remote('.env.conflict'), 'A=3\n');

    await writeText(sb.local('.env.localOnly'), 'A=1\n');
    await writeText(sb.remote('.env.remoteOnly'), 'A=1\n');
    // Share backups are not tracked files
    await writeText(sb.remote('.history/.env.same_backup'), 'A=0\n');

    const { files } = await scanProject(PROJECT_ID);

    expect(Object.fromEntries(files.map((f) => [f.relativePath, f.status]))).toEqual({
      '.env.same': 'IN_SYNC',
      '.env.localAhead': 'LOCAL_AHEAD',
      '.env.remoteAhead': 'REMOTE_AHEAD',
      '.env.conflict': 'CONFLICT',
      '.env.localOnly': 'LOCAL_ONLY',
      '.env.remoteOnly': 'REMOTE_ONLY',
    });
  });

  it('ignores manifest patterns that reach outside the project folder', async () => {
    await writeText(
      sb.local('.hangar.json'),
      JSON.stringify({
        projectId: PROJECT_ID,
        files: [{ pattern: '.env' }, { pattern: '../*.env' }],
      }),
    );
    await writeText(sb.local('.env'), 'A=1\n');
    await writeText(path.join(sb.root, 'outside.env'), 'SECRET=1\n');

    const { files } = await scanProject(PROJECT_ID);

    expect(files.map((f) => f.relativePath)).toEqual(['.env']);
  });

  it('refuses a manifest share folder that is not a plain folder name', async () => {
    await writeText(
      sb.local('.hangar.json'),
      JSON.stringify({ projectId: PROJECT_ID, remoteFolder: '..', files: [{ pattern: '.env' }] }),
    );

    await expect(scanProject(PROJECT_ID)).rejects.toThrow(/Invalid share folder name/);
  });

  it('fails fast with a clear message when the share is unreachable', async () => {
    const result = await saveConfig({
      globalNetworkRoot: path.join(sb.root, 'offline-share'),
      projects: [projectEntry(sb)],
    });

    expect(result.shareError).toMatch(/not reachable/);
    await expect(syncAllFiles(PROJECT_ID, 'push')).rejects.toThrow(/not reachable/);
  });
});

describe('track file', () => {
  it('creates the file, adds it to the manifest and seeds the share', async () => {
    expect(await trackSecretFile(PROJECT_ID, 'apps/api/.env.local', 'X=1\n')).toBe(true);

    expect(await readText(sb.local('apps/api/.env.local'))).toBe('X=1\n');
    const manifest = await readJsonFile<{ files: Array<{ pattern: string }> }>(
      sb.local('.hangar.json'),
    );
    expect(manifest.files).toContainEqual({ pattern: 'apps/api/.env.local' });

    expect(await readText(sb.remote('apps/api/.env.local'))).toBe('X=1\n');
    const projectJson = await readJsonFile<{ trackedProjectSecrets: string[] }>(
      path.join(sb.share, REMOTE_FOLDER, 'project.json'),
    );
    expect(projectJson.trackedProjectSecrets).toContain('apps/api/.env.local');
  });

  it('leaves an existing share copy alone', async () => {
    await writeText(sb.remote('.env.shared'), 'X=team\n');

    await trackSecretFile(PROJECT_ID, '.env.shared', 'X=mine\n');

    expect(await readText(sb.remote('.env.shared'))).toBe('X=team\n');
  });

  it.each(['../escape.env', 'apps/../../escape.env', ''])('refuses the path "%s"', async (rel) => {
    await expect(trackSecretFile(PROJECT_ID, rel)).rejects.toThrow(/Invalid secret file path/);
    expect(await exists(path.join(sb.root, 'escape.env'))).toBe(false);
  });
});
