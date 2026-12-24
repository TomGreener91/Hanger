import { describe, expect, it } from 'vitest';
import { friendlyError, summariseFailures } from './friendlyError';

const SHARE = '\\\\server\\team\\billing-api';

describe('friendlyError', () => {
  it.each([
    ['EPERM', 'operation not permitted', /permission or the file is in use/i],
    ['EACCES', 'permission denied', /permission or the file is in use/i],
    ['EBUSY', 'resource busy or locked', /open in another program/i],
    ['ENOENT', 'no such file or directory', /could not be found/i],
    ['ENOSPC', 'no space left on device', /disk is full/i],
    ['EROFS', 'read-only file system', /read-only/i],
    ['ETIMEDOUT', 'connection timed out', /network share can't be reached/i],
    ['UNKNOWN', 'unknown error', /network share can't be reached/i],
    ['EEXIST', 'file already exists', /already exists/i],
    ['ENOTDIR', 'not a directory', /file is where a folder should be/i],
  ])('explains %s and names the file rather than the path', (code, description, expected) => {
    const text = friendlyError(`${code}: ${description}, open '${SHARE}\\secrets\\.env'`);

    expect(text).toMatch(expected);
    expect(text).toContain('.env');
    expect(text).not.toContain(code);
    expect(text).not.toContain('server');
  });

  it('names the destination of a rename', () => {
    const text = friendlyError(
      `EPERM: operation not permitted, rename '${SHARE}\\.env.123.tmp' -> '${SHARE}\\.env'`,
    );

    expect(text).toMatch(/\(\.env\)$/);
  });

  it('copes with an apostrophe in the path', () => {
    const text = friendlyError(
      "EBUSY: resource busy or locked, open 'C:\\Users\\O'Brien\\app\\.env'",
    );

    expect(text).toMatch(/\(\.env\)$/);
    expect(text).not.toContain('Brien');
  });

  it('keeps the words around the system error', () => {
    const text = friendlyError(
      "Could not read the vault: EPERM: operation not permitted, scandir 'X:\\v'",
    );

    expect(text).toMatch(/^Could not read the vault: Windows refused/);
  });

  it('works without a path', () => {
    expect(friendlyError('ENOSPC: no space left on device, write')).toBe('The disk is full.');
  });

  it('leaves other messages alone', () => {
    expect(friendlyError('Wrong passphrase')).toBe('Wrong passphrase');
    expect(friendlyError('EWHAT: something new, open')).toBe('EWHAT: something new, open');
  });
});

describe('summariseFailures', () => {
  it('states a shared cause once and lists the files', () => {
    const text = summariseFailures([
      { name: '.env', error: `EBUSY: resource busy or locked, open '${SHARE}\\a'` },
      { name: 'config.json', error: `EBUSY: resource busy or locked, open '${SHARE}\\b'` },
      { name: 'other.env', error: 'Wrong passphrase' },
    ]);

    expect(text).toBe(
      '.env, config.json: The file is open in another program. Close it and try again. ' +
        'other.env: Wrong passphrase',
    );
  });
});
