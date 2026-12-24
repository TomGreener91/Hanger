// Pure crypto and on-disk formats for share encryption. Imports only `crypto` and stays
// erasable TypeScript so Node can load it directly.
import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPair,
  type KeyObject,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  scrypt,
} from 'crypto';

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
const MASTER_KEY_BITS = 3072;
const SCRYPT_COST = { N: 2 ** 17, r: 8, p: 1 };
const SCRYPT_MAX_MEMORY = 256 * 1024 * 1024;
const MIN_PASSPHRASE_LENGTH = 12;
const MAGIC = Buffer.from('HGRENC1 ');
const KEY_ID_PATTERN = /^[0-9a-f]{8}$/;
const DAMAGED_KEY_FILE = 'The key file is damaged or unsupported';
const DAMAGED_HEADER = 'Damaged encrypted file: header is invalid';

/** A fresh key for encrypting files; passphrases only ever wrap it. */
export const newDataKey = (): Buffer => randomBytes(KEY_BYTES);

/** Short ID that lets a file say which key encrypted it. */
export const newKeyId = (): string => randomBytes(4).toString('hex');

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

/**
 * Decode a field read from the share. Node's decoder skips junk silently, so the text must also
 * be exactly what encoding those bytes would give.
 */
function decodeBase64(value: unknown, length: number, problem: string): Buffer {
  if (typeof value === 'string') {
    const bytes = Buffer.from(value, 'base64');
    if (bytes.length === length && bytes.toString('base64') === value) return bytes;
  }
  throw new Error(problem);
}

/** Check a stored wrap's shape up front, so damage is never mistaken for a wrong secret. */
function decodeSealed(sealed: Sealed) {
  return {
    iv: decodeBase64(sealed?.iv, IV_BYTES, DAMAGED_KEY_FILE),
    tag: decodeBase64(sealed?.tag, TAG_BYTES, DAMAGED_KEY_FILE),
    data: decodeBase64(sealed?.data, KEY_BYTES, DAMAGED_KEY_FILE),
  };
}

/** Recover what `wrapWithKey` stored; throws if the wrapping key is wrong. */
export function unwrapWithKey(sealed: Sealed, wrappingKey: Buffer): Buffer {
  const { data, iv, tag } = decodeSealed(sealed);
  return open(data, wrappingKey, iv, tag);
}

/** Slow, salted derivation so a copied key file is costly to guess against. */
function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      passphrase,
      salt,
      KEY_BYTES,
      { ...SCRYPT_COST, maxmem: SCRYPT_MAX_MEMORY },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

/** Lock the data key behind the team passphrase, recording the cost used. */
export async function wrapWithPassphrase(key: Buffer, passphrase: string): Promise<PassphraseWrap> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await deriveKey(normalisePassphrase(passphrase), salt);
  return { ...wrapWithKey(key, derived), salt: salt.toString('base64'), ...SCRYPT_COST };
}

/**
 * Unlock the data key. The stored cost must match ours: anyone with share access can edit it,
 * and a large value would tie up the PC for hours.
 */
export async function unwrapWithPassphrase(
  wrap: PassphraseWrap,
  passphrase: string,
): Promise<Buffer> {
  if (wrap?.N !== SCRYPT_COST.N || wrap.r !== SCRYPT_COST.r || wrap.p !== SCRYPT_COST.p) {
    throw new Error(DAMAGED_KEY_FILE);
  }
  const salt = decodeBase64(wrap.salt, SALT_BYTES, DAMAGED_KEY_FILE);
  const { data, iv, tag } = decodeSealed(wrap);
  const derived = await deriveKey(normalisePassphrase(passphrase), salt);
  try {
    return open(data, derived, iv, tag);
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

/** Parse the header's JSON without letting a parser error reach the user. */
function parseHeaderFields(json: string): Record<string, unknown> {
  try {
    return (JSON.parse(json) ?? {}) as Record<string, unknown>;
  } catch (cause) {
    throw new Error(DAMAGED_HEADER, { cause });
  }
}

/** Split off and validate the header line of an encrypted file. */
function readHeader(data: Buffer) {
  if (!isEncrypted(data)) throw new Error('Not an encrypted Hangar file');
  const end = data.indexOf('\n') + 1;
  if (end === 0) throw new Error('Damaged encrypted file: header is incomplete');
  const { v, keyId, iv } = parseHeaderFields(data.toString('utf-8', MAGIC.length, end));
  if (typeof v === 'number' && v > 1) {
    throw new Error('This encrypted file needs a newer version of Hangar');
  }
  if (v !== 1 || typeof keyId !== 'string' || !KEY_ID_PATTERN.test(keyId)) {
    throw new Error(DAMAGED_HEADER);
  }
  return {
    keyId,
    iv: decodeBase64(iv, IV_BYTES, DAMAGED_HEADER),
    header: data.subarray(0, end),
  };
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

// The master key is a key pair, so new data keys can be locked to it by PCs that never saw the
// private half. Only the public half is ever on the share.
const MASTER_PADDING = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };

/** Short text that tells master keys apart, from the public half as the key file holds it. */
export const masterKeyFingerprint = (publicKey: string): string =>
  createHash('sha256')
    .update(Buffer.from(publicKey, 'base64'))
    .digest('hex')
    .slice(0, 16)
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, '$1-');

/**
 * A master key: the public half as base64 for the key file, the private half as PEM to keep. The PEM
 * starts with its fingerprint, as text before the key is ignored when it is read.
 */
export function newMasterKeyPair(): Promise<{ publicKey: string; privateKey: string }> {
  return new Promise((resolve, reject) => {
    generateKeyPair(
      'rsa',
      {
        modulusLength: MASTER_KEY_BITS,
        publicKeyEncoding: { type: 'spki', format: 'der' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      },
      (error, der, pem) => {
        if (error) return reject(error);
        const publicKey = der.toString('base64');
        const title = `Hangar master key, fingerprint ${masterKeyFingerprint(publicKey)}`;
        resolve({ publicKey, privateKey: `${title}\n${pem}` });
      },
    );
  });
}

/** Lock a data key so that only the master key's private half can open it. */
export function sealToMaster(key: Buffer, publicKey: string): string {
  try {
    const der = Buffer.from(publicKey, 'base64');
    const master = createPublicKey({ key: der, format: 'der', type: 'spki' });
    return publicEncrypt({ key: master, ...MASTER_PADDING }, key).toString('base64');
  } catch (cause) {
    throw new Error(DAMAGED_KEY_FILE, { cause });
  }
}

/** Parse the master key file's text, so choosing some other file is not reported as a wrong key. */
function readMasterKey(privateKey: string): KeyObject {
  let key: KeyObject | undefined;
  try {
    key = createPrivateKey(privateKey);
  } catch {
    // Reported below, without details of a file that may hold another secret
  }
  if (key?.asymmetricKeyType !== 'rsa') throw new Error('That is not a master key file');
  return key;
}

/** The public half of a master key file, in the form the key file holds. */
export const masterPublicKey = (privateKey: string): string =>
  createPublicKey(readMasterKey(privateKey))
    .export({ type: 'spki', format: 'der' })
    .toString('base64');

/** The data key inside `sealed`, given the master key file's text. */
export function openWithMaster(sealed: string, privateKey: string): Buffer {
  const master = readMasterKey(privateKey);
  const data = decodeBase64(sealed, MASTER_KEY_BITS / 8, DAMAGED_KEY_FILE);
  let key: Buffer;
  try {
    key = privateDecrypt({ key: master, ...MASTER_PADDING }, data);
  } catch (cause) {
    throw new Error('Wrong master key', { cause });
  }
  if (key.length !== KEY_BYTES) throw new Error(DAMAGED_KEY_FILE);
  return key;
}
