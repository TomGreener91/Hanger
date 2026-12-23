import { randomBytes } from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptBytes,
  encryptBytes,
  isEncrypted,
  keyIdOf,
  newDataKey,
  newKeyId,
  newRecoveryKey,
  normalisePassphrase,
  recoveryKeyBytes,
  unwrapWithKey,
  unwrapWithPassphrase,
  wrapWithKey,
  wrapWithPassphrase,
} from './vaultCrypto';

const key = newDataKey();
const keyId = newKeyId();

/** Resolve only the key these tests encrypt with, as the key file would. */
const keyFor = (id: string) => (id === keyId ? key : undefined);

/** Copy the bytes with one bit changed, to stand in for damage or tampering. */
const flip = (data: Buffer, index: number) => {
  const copy = Buffer.from(data);
  copy[index] = copy[index] ^ 1;
  return copy;
};

describe('keys', () => {
  it('makes 32-byte data keys and 8 hex character IDs', () => {
    expect(newDataKey()).toHaveLength(32);
    expect(newKeyId()).toMatch(/^[0-9a-f]{8}$/);
  });

  it('makes a recovery key of dash-grouped base32 holding 32 bytes', () => {
    const recoveryKey = newRecoveryKey();

    expect(recoveryKey).toMatch(/^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/);
    expect(recoveryKeyBytes(recoveryKey)).toHaveLength(32);
  });

  it('reads a recovery key typed in lower case, without dashes or with spaces', () => {
    const recoveryKey = newRecoveryKey();
    const bytes = recoveryKeyBytes(recoveryKey);

    expect(recoveryKeyBytes(recoveryKey.toLowerCase().replaceAll('-', ''))).toEqual(bytes);
    expect(recoveryKeyBytes(` ${recoveryKey.replaceAll('-', ' ')} `)).toEqual(bytes);
  });

  it.each(['', 'ABCD-EFGH', `${'A'.repeat(51)}1`, 'A'.repeat(53)])(
    'rejects %j as a recovery key',
    (value) => {
      expect(() => recoveryKeyBytes(value)).toThrow(/recovery key/i);
    },
  );
});

describe('file encryption', () => {
  it.each([
    ['an empty file', Buffer.from('')],
    ['CRLF text', Buffer.from('A=1\r\n')],
    ['1 MB of random bytes', randomBytes(1024 * 1024)],
  ])('round-trips %s', (_name, plain) => {
    const sealed = encryptBytes(plain, key, keyId);

    expect(isEncrypted(sealed)).toBe(true);
    expect(keyIdOf(sealed)).toBe(keyId);
    expect(decryptBytes(sealed, keyFor).equals(plain)).toBe(true);
  });

  it('writes a readable header line', () => {
    const sealed = encryptBytes(Buffer.from('A=1'), key, keyId);
    const header = sealed.subarray(0, sealed.indexOf('\n')).toString('utf-8');

    expect(header.startsWith('HGRENC1 ')).toBe(true);
    expect(JSON.parse(header.slice('HGRENC1 '.length))).toEqual({
      v: 1,
      keyId,
      iv: expect.any(String) as string,
    });
  });

  it('gives different bytes each time the same text is encrypted', () => {
    const plain = Buffer.from('A=1');

    expect(encryptBytes(plain, key, keyId).equals(encryptBytes(plain, key, keyId))).toBe(false);
  });

  it('throws when any header byte, a body byte or a tag byte is changed', () => {
    const sealed = encryptBytes(Buffer.from('A=1\r\n'), key, keyId);
    const bodyStart = sealed.indexOf('\n') + 1;
    const positions = [...Array(bodyStart + 1).keys(), sealed.length - 1];

    for (const index of positions) {
      expect(() => decryptBytes(flip(sealed, index), keyFor), `byte ${index}`).toThrow();
    }
  });

  it('throws on a truncated file', () => {
    const sealed = encryptBytes(Buffer.from('A=1'), key, keyId);

    expect(() => decryptBytes(sealed.subarray(0, sealed.indexOf('\n') + 5), keyFor)).toThrow();
    expect(() => decryptBytes(sealed.subarray(0, 12), keyFor)).toThrow();
  });

  it('names the key ID it has no key for', () => {
    const sealed = encryptBytes(Buffer.from('A=1'), key, 'deadbeef');

    expect(() => decryptBytes(sealed, keyFor)).toThrow(/deadbeef/);
  });

  it('does not treat plain text as encrypted', () => {
    const plain = Buffer.from('A=1\n');

    expect(isEncrypted(plain)).toBe(false);
    expect(() => keyIdOf(plain)).toThrow(/not an encrypted/i);
    expect(() => decryptBytes(plain, keyFor)).toThrow(/not an encrypted/i);
  });
});

describe('passphrases', () => {
  it('rejects fewer than 12 characters', () => {
    expect(() => normalisePassphrase('short')).toThrow(/12 characters/);
    expect(() => normalisePassphrase('   eleven char   ')).toThrow(/12 characters/);
  });

  it('unlocks a wrapped key with the same passphrase only', async () => {
    const wrap = await wrapWithPassphrase(key, 'correct-horse-battery');

    expect(wrap).toMatchObject({ N: 2 ** 17, r: 8, p: 1 });
    await expect(unwrapWithPassphrase(wrap, 'correct-horse-battery')).resolves.toEqual(key);
    await expect(unwrapWithPassphrase(wrap, 'incorrect-horse-battery')).rejects.toThrow(
      /passphrase/i,
    );
  });

  it('ignores stray spaces and composed accents from another PC', async () => {
    const composed = 'caf\u00e9-passphrase-1';
    const wrap = await wrapWithPassphrase(key, composed);

    await expect(unwrapWithPassphrase(wrap, `  ${composed.normalize('NFD')}  `)).resolves.toEqual(
      key,
    );
  });
});

describe('wrapping with a key', () => {
  it('unwraps with the recovery key that wrapped it', () => {
    const wrappingKey = recoveryKeyBytes(newRecoveryKey());
    const sealed = wrapWithKey(key, wrappingKey);

    expect(unwrapWithKey(sealed, wrappingKey)).toEqual(key);
    expect(() => unwrapWithKey(sealed, newDataKey())).toThrow();
  });

  it('refuses a shortened authentication tag', () => {
    const sealed = wrapWithKey(key, key);
    const tag = Buffer.from(sealed.tag, 'base64').subarray(0, 4).toString('base64');

    expect(() => unwrapWithKey({ ...sealed, tag }, key)).toThrow();
  });
});
