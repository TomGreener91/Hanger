import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppConfig, ProjectEntry } from '../../src/types';
import { userDataDir } from '../__mocks__/electron';
import {
  createSandbox,
  disposeSandbox,
  OTHER_PROJECT_ID,
  PROJECT_ID,
  projectEntry,
  readJsonFile,
  registerProject,
  REMOTE_FOLDER,
  removeUserData,
  type Sandbox,
  writeText,
} from '../test/sandbox';
import {
  assertShareReachable,
  assertUnchanged,
  ensureProjectUuid,
  getProjectContext,
  isSafeFolderName,
  loadConfig,
  removeCentralProject,
  saveConfig,
} from './projects';

interface Registry {
  projects: Array<{ id: string; name: string; remoteFolder?: string }>;
}

let sb: Sandbox;

beforeEach(async () => {
  sb = await createSandbox();
});
afterEach(() => disposeSandbox(sb));
afterAll(() => removeUserData());

const registryFile = () => path.join(sb.share, 'projects.json');
const projectJsonFile = (folder = REMOTE_FOLDER) => path.join(sb.share, folder, 'project.json');
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });

describe('isSafeFolderName', () => {
  it.each(['billing', 'billing-service', 'My Project', 'v1.2', 'a_b'])('accepts "%s"', (name) => {
    expect(isSafeFolderName(name)).toBe(true);
  });

  it.each([
    '',
    ' billing',
    'billing ',
    '.trash',
    '..',
    'billing.',
    'a/b',
    'a\\b',
    'C:',
    'a*b',
    'a?b',
    'a<b',
    'a|b',
    'a\u0001b',
    42,
    null,
    undefined,
  ])('refuses %j', (name) => {
    expect(isSafeFolderName(name)).toBe(false);
  });
});

describe('ensureProjectUuid', () => {
  const legacy = (id: string, extra: Partial<ProjectEntry> = {}): ProjectEntry => ({
    id,
    name: 'Legacy',
    localPath: '',
    ...extra,
  });
  const UUID_V5 = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('gives a legacy id the same v5 UUID on every machine and keeps its share folder', () => {
    const a = legacy('billing-service');
    const b = legacy('billing-service');

    expect(ensureProjectUuid(a)).toBe(true);
    ensureProjectUuid(b);

    expect(a.id).toMatch(UUID_V5);
    expect(b.id).toBe(a.id);
    expect(a.remoteFolder).toBe('billing-service');
  });

  it('keeps an explicit share folder when migrating the id', () => {
    const p = legacy('billing-service', { remoteFolder: 'billing' });
    ensureProjectUuid(p);
    expect(p.remoteFolder).toBe('billing');
  });

  it('leaves a project that already has a UUID and a safe folder untouched', () => {
    const p = legacy(PROJECT_ID, { remoteFolder: 'billing' });
    expect(ensureProjectUuid(p)).toBe(false);
    expect(p).toEqual(legacy(PROJECT_ID, { remoteFolder: 'billing' }));
  });

  it('replaces an unsafe share folder with the project id', () => {
    const p = legacy(PROJECT_ID, { remoteFolder: '../other-team' });
    expect(ensureProjectUuid(p)).toBe(true);
    expect(p.remoteFolder).toBe(PROJECT_ID);
  });

  it('does not reuse an unsafe legacy id as a share folder', () => {
    const p = legacy('team/billing');
    ensureProjectUuid(p);
    expect(p.remoteFolder).toBe(p.id);
  });
});

describe('saveConfig', () => {
  it('refuses a relative share path', async () => {
    await expect(saveConfig({ globalNetworkRoot: 'share', projects: [] })).rejects.toThrow(
      /must be a full path/,
    );
  });

  it('registers the project on the share without copying local files there', async () => {
    await writeText(sb.local('.env'), 'SECRET=1\n');

    await registerProject(sb);

    expect(await readJsonFile<Registry>(registryFile())).toMatchObject({
      projects: [{ id: PROJECT_ID, name: 'Billing', remoteFolder: REMOTE_FOLDER }],
    });
    expect(await readJsonFile(projectJsonFile())).toMatchObject({
      id: PROJECT_ID,
      remoteFolder: REMOTE_FOLDER,
    });
    expect(await fs.promises.readdir(sb.remote(''))).toEqual([]);
  });

  it('stops calling a project remote-only once it has a local folder', async () => {
    // What the clone dialog saves: the share's entry plus the folder it cloned into
    const saved = await registerProject(sb, { isRemoteOnly: true });

    expect(saved.projects[0].isRemoteOnly).toBe(false);
  });

  it('does not rewrite an unchanged project.json on every save', async () => {
    await registerProject(sb);
    const before = await fs.promises.stat(projectJsonFile());

    await registerProject(sb);

    expect((await fs.promises.stat(projectJsonFile())).mtimeMs).toBe(before.mtimeMs);
  });

  it('saves locally and reports a share error when the share is unreachable', async () => {
    const result = await saveConfig({
      globalNetworkRoot: path.join(sb.root, 'offline'),
      projects: [projectEntry(sb)],
    });

    expect(result.shareError).toMatch(/not reachable/);
    expect((await loadConfig()).projects.map((p) => p.id)).toEqual([PROJECT_ID]);
  });

  it('never persists registryError and migrates legacy ids', async () => {
    const result = await saveConfig({
      globalNetworkRoot: sb.share,
      projects: [projectEntry(sb, { id: 'legacy-billing' })],
      registryError: 'stale warning',
    });

    const saved = await readJsonFile<AppConfig>(path.join(userDataDir, 'config.json'));
    expect(saved).not.toHaveProperty('registryError');
    expect(saved.projects[0].id).toBe(result.config.projects[0].id);
    expect(saved.projects[0].id).not.toBe('legacy-billing');
  });

  it('takes the share folder from the committed manifest', async () => {
    await writeText(
      sb.local('.hangar.json'),
      JSON.stringify({ projectId: PROJECT_ID, remoteFolder: 'billing-shared', files: [] }),
    );

    const config = await registerProject(sb);

    expect(config.projects[0].remoteFolder).toBe('billing-shared');
    expect(await readJsonFile(projectJsonFile('billing-shared'))).toMatchObject({
      id: PROJECT_ID,
    });
  });

  it('refuses a manifest share folder that is not a plain folder name', async () => {
    await writeText(
      sb.local('.hangar.json'),
      JSON.stringify({ projectId: PROJECT_ID, remoteFolder: '../other-team', files: [] }),
    );

    await expect(registerProject(sb)).rejects.toThrow(/invalid remoteFolder/);
  });

  it('refuses to link a folder whose git origin is a different repository', async () => {
    git(sb.repo, 'init', '-q');
    git(sb.repo, 'remote', 'add', 'origin', 'https://example.com/team/payroll.git');

    await expect(
      registerProject(sb, { gitRemote: 'https://example.com/team/billing.git' }),
    ).rejects.toThrow(/remote mismatch/i);
  });

  it('only re-checks the git origin when the link changes', async () => {
    git(sb.repo, 'init', '-q');
    git(sb.repo, 'remote', 'add', 'origin', 'https://example.com/team/billing.git');
    await registerProject(sb, { gitRemote: 'https://example.com/team/billing.git' });

    // The clone was re-pointed after linking; an unrelated settings save must not be blocked by it
    git(sb.repo, 'remote', 'set-url', 'origin', 'https://example.com/team/payroll.git');

    await expect(
      registerProject(sb, { gitRemote: 'https://example.com/team/billing.git', name: 'Renamed' }),
    ).resolves.toBeDefined();
  });

  it('registers a project without a repository, listed as remote until a folder is linked', async () => {
    await registerProject(sb, { localPath: '', isRemoteOnly: true });

    expect(await readJsonFile<Registry>(registryFile())).toMatchObject({
      projects: [{ id: PROJECT_ID, remoteFolder: REMOTE_FOLDER }],
    });
    expect(fs.existsSync(path.join(sb.share, REMOTE_FOLDER, 'secrets'))).toBe(true);
    expect((await loadConfig()).projects).toContainEqual(
      expect.objectContaining({ id: PROJECT_ID, localPath: '', isRemoteOnly: true }),
    );

    // Linked later: a fresh repo with no origin is accepted while the project has no git URL
    git(sb.repo, 'init', '-q');
    await expect(registerProject(sb)).resolves.toBeDefined();
  });

  it("refuses to link a folder that is another project's clone", async () => {
    const other = projectEntry(sb, {
      id: OTHER_PROJECT_ID,
      name: 'Payroll',
      remoteFolder: 'payroll',
    });

    await expect(
      saveConfig({ globalNetworkRoot: sb.share, projects: [other, projectEntry(sb)] }),
    ).rejects.toThrow(/is already linked to the project/);
  });

  it('refuses to link a repo whose manifest names a different project', async () => {
    await writeText(
      sb.local('.hangar.json'),
      JSON.stringify({ projectId: OTHER_PROJECT_ID, remoteFolder: 'payroll', files: [] }),
    );

    await expect(registerProject(sb)).rejects.toThrow(/belongs to a different Hangar project/);
    // The share folder must not have been switched to the other project's
    expect(fs.existsSync(path.join(sb.share, 'payroll'))).toBe(false);
  });

  it("accepts a manifest that still carries the project's legacy id", async () => {
    const migrated: ProjectEntry = { ...projectEntry(sb), id: 'legacy-billing' };
    ensureProjectUuid(migrated);
    await writeText(
      sb.local('.hangar.json'),
      JSON.stringify({ projectId: 'legacy-billing', remoteFolder: REMOTE_FOLDER, files: [] }),
    );

    await expect(registerProject(sb, { id: migrated.id })).resolves.toBeDefined();
  });
});

describe('loadConfig', () => {
  it("merges the share's registry, marking projects not cloned here as remote-only", async () => {
    await registerProject(sb);
    const registry = await readJsonFile<Registry>(registryFile());
    registry.projects.push({ id: OTHER_PROJECT_ID, name: 'Payroll', remoteFolder: 'payroll' });
    await writeText(registryFile(), JSON.stringify(registry));

    const { projects } = await loadConfig();

    expect(projects).toHaveLength(2);
    expect(projects).toContainEqual(
      expect.objectContaining({ id: PROJECT_ID, localPath: sb.repo, isRemoteOnly: false }),
    );
    expect(projects).toContainEqual(
      expect.objectContaining({ id: OTHER_PROJECT_ID, localPath: '', isRemoteOnly: true }),
    );
  });

  it("shows a teammate's rename, since the name is shared through the registry", async () => {
    await registerProject(sb);
    const registry = await readJsonFile<Registry>(registryFile());
    registry.projects[0].name = 'Billing API (renamed)';
    await writeText(registryFile(), JSON.stringify(registry));

    const { projects } = await loadConfig();

    expect(projects[0].name).toBe('Billing API (renamed)');
  });

  it("saves cleaned-up tags to the registry and shows a teammate's tag changes", async () => {
    await registerProject(sb, { tags: [' Web ', 'web', 'C#'] });
    const registry = await readJsonFile<Registry & { projects: Array<{ tags?: string[] }> }>(
      registryFile(),
    );
    expect(registry.projects[0].tags).toEqual(['Web', 'C#']);

    registry.projects[0].tags = ['Unity'];
    await writeText(registryFile(), JSON.stringify(registry));

    expect((await loadConfig()).projects[0].tags).toEqual(['Unity']);
  });

  it('keeps local tags when the registry entry predates tags', async () => {
    await registerProject(sb, { tags: ['web'] });
    const registry = await readJsonFile<Registry & { projects: Array<{ tags?: string[] }> }>(
      registryFile(),
    );
    delete registry.projects[0].tags;
    await writeText(registryFile(), JSON.stringify(registry));

    expect((await loadConfig()).projects[0].tags).toEqual(['web']);
  });

  it('reports a corrupt registry instead of silently dropping the team list', async () => {
    await registerProject(sb);
    await writeText(registryFile(), '{ not json');

    const config = await loadConfig();

    expect(config.registryError).toMatch(/could not be read/);
    expect(config.projects.map((p) => p.id)).toEqual([PROJECT_ID]);
  });
});

describe('share helpers', () => {
  it('removes a project from the registry', async () => {
    await registerProject(sb);

    await removeCentralProject(sb.share, PROJECT_ID);

    expect((await readJsonFile<Registry>(registryFile())).projects).toEqual([]);
  });

  it('keeps per-machine state in AppData, outside the repo and the share', async () => {
    await registerProject(sb);

    const ctx = await getProjectContext(PROJECT_ID);

    expect(ctx.stateDir).toBe(path.join(userDataDir, 'project-state', PROJECT_ID));
    expect(ctx.remoteProjectRoot).toBe(path.join(sb.share, REMOTE_FOLDER));
  });

  it('explains a missing or unreachable share', async () => {
    const config = (root: string): AppConfig => ({ globalNetworkRoot: root, projects: [] });

    await expect(assertShareReachable(config(''))).rejects.toThrow(/No network share folder/);
    await expect(assertShareReachable(config(path.join(sb.root, 'gone')))).rejects.toThrow(
      /not reachable/,
    );
    await expect(assertShareReachable(config(sb.share))).resolves.toBeUndefined();
  });

  it('refuses to overwrite a share file that changed after it was read', async () => {
    const file = path.join(sb.share, 'secret.env');
    await writeText(file, 'A=1\n');
    const { mtimeMs } = await fs.promises.stat(file);

    await expect(assertUnchanged(file, mtimeMs)).resolves.toBeUndefined();

    const later = new Date(mtimeMs + 10_000);
    await fs.promises.utimes(file, later, later);
    await expect(assertUnchanged(file, mtimeMs)).rejects.toThrow(/changed on the server/);
    await expect(assertUnchanged(file, null)).rejects.toThrow(/changed on the server/);
    await expect(assertUnchanged(path.join(sb.share, 'new.env'), null)).resolves.toBeUndefined();
  });
});
