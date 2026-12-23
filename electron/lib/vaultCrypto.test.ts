import { randomBytes } from 'crypto';
import { beforeAll, describe, expect, it } from 'vitest';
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
  type PassphraseWrap,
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

  it.each(['', 'ABCD-EFGH', `${'A'.repeat(51)}1`, 'A'.repeat(53), `${'A'.repeat(51)}B`])(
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

/** Base64 of the given number of zero bytes, to stand in for a field of the wrong size. */
const zeros = (length: number) => Buffer.alloc(length).toString('base64');

/** Values a damaged or edited file could hold where base64 of a fixed size belongs. */
const corruptions = (length: number): unknown[] => [
  undefined,
  null,
  42,
  [],
  '',
  zeros(length - 1),
  zeros(length + 1),
  `!${zeros(length)}`,
];

describe('damaged key file', () => {
  const passphrase = 'correct-horse-battery';
  let wrap: PassphraseWrap;

  beforeAll(async () => {
    wrap = await wrapWithPassphrase(key, passphrase);
  });

  /** The error from unlocking a wrap holding whatever an edited key file might. */
  const failure = (changed: unknown) =>
    unwrapWithPassphrase(changed as PassphraseWrap, passphrase).then(
      () => 'unlocked',
      (error: Error) => error.message,
    );

  it.each([
    ['a huge p', { p: 1_000_000 }],
    ['a slow p', { p: 130_000 }],
    ['a low N', { N: 2 }],
    ['a high N', { N: 2 ** 18 }],
    ['another r', { r: 1 }],
    ['no N', { N: undefined }],
    ['no r', { r: undefined }],
    ['no p', { p: undefined }],
    ['a string N', { N: String(2 ** 17) }],
    ['a string r', { r: '8' }],
    ['a string p', { p: '1' }],
  ])('refuses %s before deriving', async (_name, change) => {
    await expect(failure({ ...wrap, ...change })).resolves.toMatch(
      /key file is damaged or unsupported/i,
    );
  });

  it.each([
    ['iv', 12],
    ['tag', 16],
    ['salt', 16],
    ['data', 32],
  ])('reports a corrupt %s as damage, not a wrong passphrase', async (field, length) => {
    for (const value of corruptions(length)) {
      const message = await failure({ ...wrap, [field]: value });

      expect(message, String(value)).toMatch(/key file is damaged or unsupported/i);
      expect(message).not.toMatch(/wrong passphrase/i);
    }
  });

  it.each([null, undefined, 'wrap'])('reports %j in place of a wrap as damage', async (value) => {
    await expect(failure(value)).resolves.toMatch(/key file is damaged or unsupported/i);
  });

  it.each([
    ['iv', 12],
    ['tag', 16],
    ['data', 32],
  ])('rejects a corrupt %s when unwrapping with a key', (field, length) => {
    const sealed = wrapWithKey(key, key);

    for (const value of corruptions(length)) {
      expect(
        () => unwrapWithKey({ ...sealed, [field]: value as string }, key),
        String(value),
      ).toThrow(/key file is damaged or unsupported/i);
    }
  });
});

describe('damaged file header', () => {
  const iv = zeros(12);

  /** An encrypted-looking file with the given text as its header. */
  const withHeader = (header: string) =>
    Buffer.concat([Buffer.from(`HGRENC1 ${header}\n`), Buffer.alloc(32)]);

  it.each([
    'not json',
    '',
    'null',
    '7',
    '{}',
    JSON.stringify({ keyId, iv }),
    JSON.stringify({ v: '2', keyId, iv }),
    JSON.stringify({ v: 0, keyId, iv }),
    JSON.stringify({ v: 1, iv }),
    JSON.stringify({ v: 1, keyId: 'DEADBEEF', iv }),
    JSON.stringify({ v: 1, keyId: 'abc', iv }),
    JSON.stringify({ v: 1, keyId: '__proto__', iv }),
    JSON.stringify({ v: 1, keyId: 12345678, iv }),
    ...corruptions(12).map((value) => JSON.stringify({ v: 1, keyId, iv: value })),
  ])('calls %j invalid', (header) => {
    expect(() => keyIdOf(withHeader(header))).toThrow('Damaged encrypted file: header is invalid');
    expect(() => decryptBytes(withHeader(header), keyFor)).toThrow(
      'Damaged encrypted file: header is invalid',
    );
  });

  it('asks for an update only for a later format version', () => {
    expect(() => keyIdOf(withHeader(JSON.stringify({ v: 2 })))).toThrow(
      /needs a newer version of Hangar/,
    );
  });
});
