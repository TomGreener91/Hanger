import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { shell } from '../__mocks__/electron';
import {
  openExternalSafe,
  readJson,
  readOptional,
  resolveInside,
  updateJsonFile,
  writeFileAtomic,
  writeJson,
} from './files';

let dir: string;

beforeEach(async () => {
  dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hangar-files-'));
});
afterEach(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5 }));

/** Simulate another machine writing the file: the mtime moves even on coarse-timestamp filesystems. */
let bump = 0;
function writeFromAnotherMachine(file: string, data: unknown): void {
  fs.writeFileSync(file, JSON.stringify(data));
  const later = new Date(Date.now() + 10_000 + ++bump * 1_000);
  fs.utimesSync(file, later, later);
}

describe('resolveInside', () => {
  it('resolves nested relative paths under the root', () => {
    expect(resolveInside(dir, 'apps/api/.env')).toBe(path.join(dir, 'apps', 'api', '.env'));
  });

  it.each(['..', '../x', 'apps/../../x', '', '.'])('refuses "%s"', (rel) => {
    expect(() => resolveInside(dir, rel)).toThrow(/Refusing path outside/);
  });

  it('refuses an absolute path elsewhere', () => {
    expect(() => resolveInside(dir, path.resolve(dir, '..', 'other'))).toThrow(
      /Refusing path outside/,
    );
  });
});

describe('atomic writes and reads', () => {
  it('creates parent folders and leaves no temp files behind', async () => {
    const file = path.join(dir, 'a', 'b', '.env');
    await writeFileAtomic(file, 'A=1\n');

    expect(await fs.promises.readFile(file, 'utf-8')).toBe('A=1\n');
    expect(await fs.promises.readdir(path.dirname(file))).toEqual(['.env']);
  });

  it('reads a missing file as null', async () => {
    expect(await readOptional(path.join(dir, 'missing'))).toBeNull();
    expect(await readJson(path.join(dir, 'missing.json'))).toBeNull();
  });

  it('tolerates a byte-order mark in JSON', async () => {
    const file = path.join(dir, 'bom.json');
    await fs.promises.writeFile(file, '\uFEFF{"a":1}');
    expect(await readJson(file)).toEqual({ a: 1 });
  });

  it('names the file when JSON is corrupt', async () => {
    const file = path.join(dir, 'corrupt.json');
    await fs.promises.writeFile(file, '{ not json');
    await expect(readJson(file)).rejects.toThrow(/corrupt\.json is not valid JSON/);
  });
});

describe('updateJsonFile', () => {
  it('creates the file when it does not exist', async () => {
    const file = path.join(dir, 'new.json');
    await updateJsonFile<{ n: number }>(file, (current) => {
      expect(current).toBeNull();
      return { n: 1 };
    });
    expect(await readJson(file)).toEqual({ n: 1 });
  });

  it('skips the write when the update returns null', async () => {
    const file = path.join(dir, 'same.json');
    await writeJson(file, { n: 1 });
    const before = (await fs.promises.stat(file)).mtimeMs;

    await updateJsonFile(file, () => null);

    expect((await fs.promises.stat(file)).mtimeMs).toBe(before);
  });

  it('re-applies the update on top of a concurrent write instead of clobbering it', async () => {
    const file = path.join(dir, 'registry.json');
    await writeJson(file, { projects: ['a'] });
    let calls = 0;

    await updateJsonFile<{ projects: string[] }>(file, (current) => {
      if (++calls === 1) writeFromAnotherMachine(file, { projects: ['a', 'b'] });
      return { projects: [...(current?.projects ?? []), 'c'] };
    });

    expect(calls).toBe(2);
    expect(await readJson(file)).toEqual({ projects: ['a', 'b', 'c'] });
  });

  it('gives up with a clear error when the file keeps changing', async () => {
    const file = path.join(dir, 'busy.json');
    await writeJson(file, { n: 0 });
    let calls = 0;

    await expect(
      updateJsonFile<{ n: number }>(file, () => {
        writeFromAnotherMachine(file, { n: ++calls });
        return { n: -1 };
      }),
    ).rejects.toThrow(/busy\.json kept changing/);
    expect(calls).toBe(3);
    expect(await readJson(file)).toEqual({ n: 3 });
  });
});

describe('openExternalSafe', () => {
  it.each(['https://example.com', 'http://intranet/page'])('opens %s', (url) => {
    expect(openExternalSafe(url)).toBe(true);
    expect(shell.openExternal).toHaveBeenCalledWith(url);
  });

  it.each(['javascript:alert(1)', 'file:///C:/Windows/System32/calc.exe', 'ms-settings:'])(
    'refuses %s',
    (url) => {
      shell.openExternal.mockClear();
      expect(openExternalSafe(url)).toBe(false);
      expect(shell.openExternal).not.toHaveBeenCalled();
    },
  );
});
