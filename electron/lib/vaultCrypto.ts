// Pure crypto and on-disk formats for share encryption. Imports only `crypto` and stays
// erasable TypeScript so Node can load it directly.
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'crypto';

export interface Sealed {
  iv: string;
  tag: string;
  data: string;
}

export interface PassphraseWrap extends Sealed {
  salt: string;
  N: number;
  r: number;
  p: number;
}

const CIPHER = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SALT_BYTES = 16;
const SCRYPT_COST = { N: 2 ** 17, r: 8, p: 1 };
const SCRYPT_MAX_MEMORY = 256 * 1024 * 1024;
const MIN_PASSPHRASE_LENGTH = 12;
const MAGIC = Buffer.from('HGRENC1 ');
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_KEY_LENGTH = Math.ceil((KEY_BYTES * 8) / 5);

/** A fresh key for encrypting files; passphrases only ever wrap it. */
export const newDataKey = (): Buffer => randomBytes(KEY_BYTES);

/** Short ID that lets a file say which key encrypted it. */
export const newKeyId = (): string => randomBytes(4).toString('hex');

/** Random key for a password manager, in a form that can also be typed by hand. */
export function newRecoveryKey(): string {
  let bits = 0;
  let value = 0;
  let encoded = '';
  for (const byte of randomBytes(KEY_BYTES)) {
    value = ((value << 8) | byte) & 0xfff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += BASE32[(value >> bits) & 31];
    }
  }
  if (bits > 0) encoded += BASE32[(value << (5 - bits)) & 31];
  return encoded.match(/.{1,4}/g)!.join('-');
}

/** The 32 bytes of a recovery key, however the user typed or pasted it. */
export function recoveryKeyBytes(recoveryKey: string): Buffer {
  const text = recoveryKey.replace(/[\s-]/g, '').toUpperCase();
  if (text.length !== RECOVERY_KEY_LENGTH || [...text].some((char) => !BASE32.includes(char))) {
    throw new Error('That is not a valid recovery key');
  }
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of text) {
    value = ((value << 5) | BASE32.indexOf(char)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

/** Make the same passphrase match across PCs that compose accents or pad input differently. */
export function normalisePassphrase(value: string): string {
  const passphrase = value.normalize('NFC').trim();
  if ([...passphrase].length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`The passphrase needs at least ${MIN_PASSPHRASE_LENGTH} characters`);
  }
  return passphrase;
}

/** AES-256-GCM with a new IV, optionally authenticating a header alongside the data. */
function seal(plain: Buffer, key: Buffer, iv: Buffer, header?: Buffer) {
  const cipher = createCipheriv(CIPHER, key, iv, { authTagLength: TAG_BYTES });
  if (header) cipher.setAAD(header);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { data, tag: cipher.getAuthTag() };
}

/** Reverse of `seal`; throws unless the key, data, tag and header all match. */
function open(data: Buffer, key: Buffer, iv: Buffer, tag: Buffer, header?: Buffer): Buffer {
  // A fixed tag length stops a shortened tag from being accepted
  const decipher = createDecipheriv(CIPHER, key, iv, { authTagLength: TAG_BYTES });
  if (header) decipher.setAAD(header);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/** Encrypt a small secret such as the data key, for storing as JSON. */
export function wrapWithKey(key: Buffer, wrappingKey: Buffer): Sealed {
  const iv = randomBytes(IV_BYTES);
  const { data, tag } = seal(key, wrappingKey, iv);
  return { iv: iv.toString('base64'), tag: tag.toString('base64'), data: data.toString('base64') };
}

/** Recover what `wrapWithKey` stored; throws if the wrapping key is wrong. */
export function unwrapWithKey(sealed: Sealed, wrappingKey: Buffer): Buffer {
  return open(
    Buffer.from(sealed.data, 'base64'),
    wrappingKey,
    Buffer.from(sealed.iv, 'base64'),
    Buffer.from(sealed.tag, 'base64'),
  );
}

/** Slow, salted derivation so a copied key file is costly to guess against. */
function deriveKey(
  passphrase: string,
  salt: Buffer,
  { N, r, p }: { N: number; r: number; p: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passphrase, salt, KEY_BYTES, { N, r, p, maxmem: SCRYPT_MAX_MEMORY }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

/** Lock the data key behind the team passphrase, recording the cost used. */
export async function wrapWithPassphrase(key: Buffer, passphrase: string): Promise<PassphraseWrap> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await deriveKey(normalisePassphrase(passphrase), salt, SCRYPT_COST);
  return { ...wrapWithKey(key, derived), salt: salt.toString('base64'), ...SCRYPT_COST };
}

/** Unlock the data key with the cost stored beside it, so the defaults can change later. */
export async function unwrapWithPassphrase(
  wrap: PassphraseWrap,
  passphrase: string,
): Promise<Buffer> {
  const salt = Buffer.from(wrap.salt, 'base64');
  const derived = await deriveKey(normalisePassphrase(passphrase), salt, wrap);
  try {
    return unwrapWithKey(wrap, derived);
  } catch (cause) {
    throw new Error('Wrong passphrase', { cause });
  }
}

/** Encrypt a share file behind a readable, authenticated header naming its key. */
export function encryptBytes(plain: Buffer, key: Buffer, keyId: string): Buffer {
  const iv = randomBytes(IV_BYTES);
  const header = Buffer.concat([
    MAGIC,
    Buffer.from(`${JSON.stringify({ v: 1, keyId, iv: iv.toString('base64') })}\n`),
  ]);
  const { data, tag } = seal(plain, key, iv, header);
  return Buffer.concat([header, data, tag]);
}

/** Tells encrypted share files from plain ones written before encryption or by old apps. */
export const isEncrypted = (data: Buffer): boolean => data.subarray(0, MAGIC.length).equals(MAGIC);

/** Split off and validate the header line of an encrypted file. */
function readHeader(data: Buffer) {
  if (!isEncrypted(data)) throw new Error('Not an encrypted Hangar file');
  const end = data.indexOf('\n') + 1;
  if (end === 0) throw new Error('Damaged encrypted file: header is incomplete');
  const fields: unknown = JSON.parse(data.toString('utf-8', MAGIC.length, end));
  const { v, keyId, iv } = (fields ?? {}) as Record<string, unknown>;
  if (v !== 1) throw new Error('This encrypted file needs a newer version of Hangar');
  if (typeof keyId !== 'string' || typeof iv !== 'string') {
    throw new Error('Damaged encrypted file: header is invalid');
  }
  return { keyId, iv: Buffer.from(iv, 'base64'), header: data.subarray(0, end) };
}

/** Which key a file was encrypted with, without needing that key. */
export function keyIdOf(data: Buffer): string {
  return readHeader(data).keyId;
}

/** Decrypt a share file, asking the caller for whichever key its header names. */
export function decryptBytes(data: Buffer, keyFor: (keyId: string) => Buffer | undefined): Buffer {
  const { keyId, iv, header } = readHeader(data);
  const key = keyFor(keyId);
  if (!key) throw new Error(`No key for key ID ${keyId}`);
  if (data.length < header.length + TAG_BYTES) {
    throw new Error('Damaged encrypted file: contents are incomplete');
  }
  return open(data.subarray(header.length, -TAG_BYTES), key, iv, data.subarray(-TAG_BYTES), header);
}
