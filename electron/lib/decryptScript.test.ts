import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { afterAll, afterEach, beforeEach, expect, it } from 'vitest';
import {
  createSandbox,
  disposeSandbox,
  readText,
  removeUserData,
  type Sandbox,
  writeText,
} from '../test/sandbox';
import { changePassphrase, enableEncryption } from './encryptionAdmin';

const PASSPHRASE = 'correct horse battery';
const SCRIPT = path.resolve('scripts/decrypt.mjs');

let sb: Sandbox;
beforeEach(async () => {
  sb = await createSandbox();
});
afterEach(() => disposeSandbox(sb));
afterAll(() => removeUserData());

/** Run the script with the passphrase piped in, giving its exit code and everything it printed. */
function decrypt(...args: string[]): Promise<{ code: number; output: string }> {
  // Git Bash is refused, as it would show what is typed
  const { MSYSTEM: _, INIT_CWD: __, ...env } = process.env;
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [SCRIPT, ...args], { env }, (err, stdout, stderr) =>
      resolve({ code: Number(err?.code ?? 0), output: stdout + stderr }),
    );
    child.stdin?.end(`${PASSPHRASE}\n`);
  });
}

it('goes on after writing a secret named like a share file in another case', async () => {
  const project = path.join(sb.share, 'billing');
  await writeText(path.join(project, 'project.json'), '{"trackedProjectSecrets":[]}');
  await writeText(path.join(project, 'secrets', 'Projects.json'), 'P=1\n');
  await writeText(path.join(project, 'secrets', 'z.env'), 'Z=1\n');
  await enableEncryption(sb.share, PASSPHRASE, () => Promise.resolve(true));
  const out = path.join(sb.root, 'out');

  expect(await decrypt(sb.share, 'billing', out)).toMatchObject({ code: 0 });
  expect((await fs.promises.readdir(out)).sort()).toEqual(['Projects.json', 'z.env']);
  expect(await readText(path.join(out, 'z.env'))).toBe('Z=1\n');
});

it('opens files with the master key file, whatever the passphrase is now', async () => {
  const project = path.join(sb.share, 'billing');
  const pem = path.join(sb.root, 'key.pem');
  await writeText(path.join(project, 'project.json'), '{"trackedProjectSecrets":[]}');
  await writeText(path.join(project, 'secrets', '.env'), 'A=1\n');
  await enableEncryption(sb.share, PASSPHRASE, async (privateKey) => {
    await writeText(pem, privateKey);
    return true;
  });
  await changePassphrase(sb.share, { passphrase: PASSPHRASE }, 'only they know this');
  const out = path.join(sb.root, 'out');

  expect(await decrypt(sb.share, 'billing', out)).toMatchObject({ code: 1 });
  expect(await decrypt('--master-key', pem, sb.share, 'billing', out)).toMatchObject({ code: 0 });
  expect(await readText(path.join(out, '.env'))).toBe('A=1\n');
});
