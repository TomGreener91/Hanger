// Gate for share encryption: a project whose `secrets` folder was replaced by an ordinary file must
// make the folder-based code fail safely, so older versions cannot write plain secrets to the share.
import fs from 'fs';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SyncDirection } from '../../src/types';
import {
  createSandbox,
  disposeSandbox,
  exists,
  PROJECT_ID,
  projectEntry,
  readText,
  registerProject,
  removeUserData,
  type Sandbox,
  writeText,
} from '../test/sandbox';
import { saveConfig } from './projects';
import { scanProject, syncProjectFile, trackSecretFile } from './secretsSync';

const PLACEHOLDER =
  'Encrypted by Hangar. Update Hangar to the latest version to read these secrets.';

let sb: Sandbox;

beforeEach(async () => {
  sb = await createSandbox();
  await registerProject(sb);
  await writeText(sb.local('.env'), 'A=1\n');
  await fs.promises.rmdir(sb.remote(''));
  await writeText(sb.remote(''), PLACEHOLDER);
});
afterEach(() => disposeSandbox(sb));
afterAll(() => removeUserData());

/** The local copy, the placeholder and the missing merge base are all as they were set up. */
async function expectUntouched(): Promise<void> {
  expect(await readText(sb.local('.env'))).toBe('A=1\n');
  expect(await readText(sb.remote(''))).toBe(PLACEHOLDER);
  expect(await exists(sb.state('secrets-base/.env'))).toBe(false);
}

describe('a secrets placeholder file on the share', () => {
  it('scan reports the local file as not on the server', async () => {
    const { files } = await scanProject(PROJECT_ID);

    expect(files).toMatchObject([{ relativePath: '.env', status: 'LOCAL_ONLY' }]);
    await expectUntouched();
  });

  it.each<SyncDirection>(['push', 'pull', 'sync'])('%s writes nothing', async (direction) => {
    const result = await syncProjectFile(PROJECT_ID, '.env', direction).catch(() => ({
      success: false,
    }));

    expect(result).toMatchObject({ success: false });
    await expectUntouched();
  });

  it('track file does not write to the share', async () => {
    await expect(trackSecretFile(PROJECT_ID, '.env')).rejects.toThrow();

    await expectUntouched();
  });

  it('saving settings reports a share error', async () => {
    const result = await saveConfig({
      globalNetworkRoot: sb.share,
      projects: [projectEntry(sb)],
    });

    expect(result.shareError).toBeTruthy();
    await expectUntouched();
  });
});
