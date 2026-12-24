// Turns encryption on and off for a whole share, and changes its passphrase and key. These files may be the only copies of a team's
// secrets, so a file is deleted only after its replacement has been read back, and a change that stops
// at any point can be resumed.
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  BlockReason,
  ChangeProgress,
  ChangeResult,
  EncryptionStatus,
  MasterSecret,
  ShareState,
} from '../../src/types';
import {
  errorMessage,
  isMissing,
  isRefused,
  isRetryableRename,
  readJson,
  readOptional,
  renameWithRetry,
  requireDirectory,
} from './files';
import {
  type KeyFile,
  readKeyFile,
  requireBackupCovered,
  type ShareSecret,
  StaleKeyFileError,
  SupersededError,
  unlockKeys,
  type WrappedKey,
  writeKeyFile,
} from './keyFile';
import { isSafeFolderName } from './projects';
import {
  loadStored,
  requireSecureStorage,
  saveLastState,
  saveStored,
  type StoredShare,
} from './keyStore';
import {
  activeKey,
  hasVaultAnywhere,
  isHangarProjectFile,
  lastSawEncrypted,
  PLACEHOLDER,
  PLAIN_FOLDER,
  requirePlain,
  ShareLockedError,
  statOptional,
  VAULT_FOLDER,
  writePlaceholder,
} from './shareStore';
import {
  decryptBytes,
  encryptBytes,
  isEncrypted,
  keyIdOf,
  newDataKey,
  newKeyId,
  masterKeyFingerprint,
  masterPublicKey,
  newMasterKeyPair,
  openWithMaster,
  sealToMaster,
  unwrapWithPassphrase,
  wrapWithKey,
  wrapWithPassphrase,
} from './vaultCrypto';

export type { ChangeProgress, ChangeResult };

type OnProgress = (p: ChangeProgress) => void;

/** Keeps the private half of a new master key off the share; false when the user cancels. */
type SaveMasterKey = (privateKey: string) => Promise<boolean>;

type FileVersion = NonNullable<Awaited<ReturnType<typeof readOptional>>>;

/** One run over the share, in one direction. */
interface Change {
  root: string;
  /** The key file must keep this state and key throughout, or another PC has taken over. */
  state: ShareState;
  keyId: string;
  /** Every key this run can open files with, by key ID. */
  keys: Map<string, Buffer>;
  /** The same as `to` when replacing the key, which rewrites files where they are. */
  from: typeof PLAIN_FOLDER | typeof VAULT_FOLDER;
  to: typeof PLAIN_FOLDER | typeof VAULT_FOLDER;
  /** Source bytes to plain text. */
  openSource: (data: Buffer) => Buffer;
  /** Destination bytes to plain text. */
  openTarget: (data: Buffer) => Buffer;
  /** Plain text to destination bytes. */
  seal: (plain: Buffer) => Buffer;
  failures: ChangeResult['failures'];
  progress: ChangeProgress;
  onProgress?: OnProgress;
}

/** Contents of a secrets folder, as full paths. */
interface Tree {
  files: string[];
  temps: string[];
  links: string[];
  /** Parents before children. */
  dirs: string[];
}

const TRASH_FOLDER = '.trash';
const HISTORY_FOLDER = '.history';
const TEMP_FILE = /^\.~.*\.tmp$/;
/** A file's bytes from before its key was replaced, kept until the new ones have been read back. */
const REKEY_COPY = /^\.~rekey-(.+)\.tmp$/;
const MAGIC_BYTES = 8;
/** Older versions can add files during a change, so the share is checked again this many times. */
const MAX_PASSES = 3;

const LINK_ERROR = 'It is a link, which cannot be converted. Move it, then try again';
const NOT_PLACEHOLDER_ERROR = 'It is a file that Hangar did not create. Move it, then try again';

let changing = false;

/** Refuse a second change from this app while one is running. */
async function exclusively<T>(run: () => Promise<T>): Promise<T> {
  if (changing) throw new Error('Encryption is already being changed from this PC');
  changing = true;
  try {
    return await run();
  } finally {
    changing = false;
  }
}

/** Name in the hidden form that every reader skips, unique across PCs working on the same folder. */
const tempBeside = (file: string): string =>
  path.join(path.dirname(file), `.~${path.basename(file)}.${randomUUID()}.tmp`);

/** Where a file's old bytes are kept while its key is replaced; fixed, so a resumed change finds it. */
const rekeyCopyOf = (file: string): string =>
  path.join(path.dirname(file), `.~rekey-${path.basename(file)}.tmp`);

/** The file that a copy made by `rekeyCopyOf` belongs to. */
const originalOf = (copy: string): string =>
  path.join(path.dirname(copy), path.basename(copy).replace(REKEY_COPY, '$1'));

/** Whether a path is a folder, following links. */
const isDirectory = async (file: string): Promise<boolean> =>
  (await statOptional(file))?.isDirectory() ?? false;

/** Whether a path holds exactly the file Hangar leaves in place of the plain folder. */
async function isPlaceholder(file: string): Promise<boolean> {
  const stat = await statOptional(file);
  if (!stat?.isFile() || stat.size !== Buffer.byteLength(PLACEHOLDER)) return false;
  return (await fs.promises.readFile(file, 'utf-8')) === PLACEHOLDER;
}

/** Folder names in the team registry by lower-case name, so projects without project.json are known. */
async function registeredFolders(root: string): Promise<Map<string, string>> {
  const registry = await readJson<unknown>(path.join(root, 'projects.json'));
  const list: unknown = Array.isArray(registry)
    ? registry
    : (registry as { projects?: unknown } | null)?.projects;
  const names = (Array.isArray(list) ? list : []).map((entry: unknown) => {
    const { remoteFolder, id } = (entry ?? {}) as Record<string, unknown>;
    return remoteFolder || id;
  });
  return new Map(
    names.filter((name) => typeof name === 'string').map((name) => [name.toLowerCase(), name]),
  );
}

/** List a secrets folder without following links; a missing one is empty. */
async function walk(dir: string, tree?: Tree): Promise<Tree> {
  const found = tree ?? { files: [], temps: [], links: [], dirs: [] };
  if (!tree && !(await isDirectory(dir))) return found;
  found.dirs.push(dir);
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, found);
    else if (!entry.isFile()) found.links.push(full);
    else (TEMP_FILE.test(entry.name) ? found.temps : found.files).push(full);
  }
  return found;
}

/** Whether a file starts like one of ours, without reading what may be another team's large file. */
async function looksEncrypted(file: string): Promise<boolean> {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(MAGIC_BYTES), 0, MAGIC_BYTES, 0);
    return isEncrypted(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

/** Whether any file in a folder is one Hangar encrypted. */
async function holdsEncryptedFiles(dir: string): Promise<boolean> {
  for (const file of (await walk(dir)).files) {
    if (await looksEncrypted(file)) return true;
  }
  return false;
}

/**
 * Whether an unregistered folder is Hangar's. The drive also holds other teams' files, and a folder
 * of theirs called `secrets` must never be encrypted.
 */
async function isHangarFolder(
  dir: string,
  inTrash: boolean,
  searchVaults: boolean,
): Promise<boolean> {
  // On its own, so a project whose secrets are refused is reported instead of taken for another team's
  const projectFile = path.join(dir, 'project.json');
  if ((await statOptional(projectFile)) && (inTrash || (await isHangarProjectFile(projectFile)))) {
    return true;
  }
  const [plain, vault] = await Promise.all(
    [PLAIN_FOLDER, VAULT_FOLDER].map((name) => statOptional(path.join(dir, name))),
  );
  if (inTrash) return plain !== null || vault !== null;
  if (!vault?.isDirectory()) return false;
  if (plain?.isFile() && (await isPlaceholder(path.join(dir, PLAIN_FOLDER)))) return true;
  if (!searchVaults && !plain?.isDirectory()) return false;
  return holdsEncryptedFiles(path.join(dir, VAULT_FOLDER));
}

/** What a look over the share found. */
interface Findings {
  projects: string[];
  /** Folders that can't be checked and might be Hangar's. */
  failures: ChangeResult['failures'];
  /** Folders with a `secrets` folder that are not known to be Hangar's, by relative path. */
  others: string[];
  /** Unregistered folders this user can't open, by relative path. */
  denied: string[];
}

/**
 * Every Hangar project folder on the share, trashed ones included. `searchVaults` also looks for
 * encrypted files inside every unknown `vault` folder: slow, but needed before the share's files stop
 * being decrypted.
 */
async function findProjects(
  root: string,
  registered: Map<string, string>,
  searchVaults = false,
): Promise<Findings> {
  const failures: ChangeResult['failures'] = [];
  const others: string[] = [];
  const denied: string[] = [];
  const listed = new Set<string>();

  /** Hangar folders directly inside `base`. */
  async function search(base: string, inTrash: boolean): Promise<string[]> {
    const entries = await fs.promises.readdir(base, { withFileTypes: true });
    const checked = await Promise.all(
      entries.map(async (entry) => {
        const dir = path.join(base, entry.name);
        const known = inTrash || registered.has(entry.name.toLowerCase());
        if (!inTrash) listed.add(entry.name.toLowerCase());
        if (!inTrash && entry.name === TRASH_FOLDER) return [];
        if (!entry.isDirectory() && !entry.isSymbolicLink()) return [];
        try {
          if (!(await isDirectory(dir))) return [];
          if (!inTrash && known) return [dir];
          if (await isHangarFolder(dir, inTrash, searchVaults)) return [dir];
          if (await isDirectory(path.join(dir, PLAIN_FOLDER))) {
            others.push(path.relative(root, dir));
          }
          return [];
        } catch (err) {
          const folder = path.relative(root, dir);
          // Other teams' folders must not block a change, and the kept keys open anything missed
          if (!known && isRefused(err)) denied.push(folder);
          else failures.push({ path: folder, error: errorMessage(err) });
          return [];
        }
      }),
    );
    return checked.flat();
  }

  const trash = path.join(root, TRASH_FOLDER);
  const projects = await search(root, false);
  if (await isDirectory(trash)) projects.push(...(await search(trash, true)));

  // A share can hide folders this user may not open, so ask for each missing one by name
  for (const [id, name] of registered) {
    if (listed.has(id) || !isSafeFolderName(name)) continue;
    const error = await fs.promises.stat(path.join(root, name)).then(
      () => 'It exists but the share does not list it',
      (err: unknown) => (isMissing(err) ? null : errorMessage(err)),
    );
    if (error) failures.push({ path: name, error });
  }
  return { projects, failures, others, denied };
}

/** The key file, provided this change is still the one it describes. */
async function requireCurrent(change: Change): Promise<KeyFile> {
  const file = await readKeyFile(change.root);
  if (file?.state !== change.state || file.activeKeyId !== change.keyId) {
    throw new SupersededError();
  }
  return file;
}

/** What went wrong with one file, and what to do when something else holds it or this user may not. */
function describeFailure(change: Change, err: unknown): string {
  const message = errorMessage(err);
  if (!isRetryableRename(err)) return message;
  const again = change.state === 'on' ? 'try again' : 'resume';
  return `${message}. Close whatever has the file open, then ${again}, or ${again} from an account that can modify it`;
}

/** Run one step, recording a failure instead of stopping the rest of the share. */
async function attempt(change: Change, target: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (err) {
    if (err instanceof SupersededError) throw err;
    change.failures.push({
      path: path.relative(change.root, target),
      error: describeFailure(change, err),
    });
  }
}

/** Decode a file, saying what to do about one that can never be converted. */
function decode(open: (data: Buffer) => Buffer, data: Buffer, file: string): Buffer {
  try {
    return open(data);
  } catch (cause) {
    throw new Error(
      `Could not read ${file}: ${errorMessage(cause)}. If it is damaged or was not saved by Hangar, move it off the share, then try again.`,
      { cause },
    );
  }
}

/** Fail if a file is no longer the version that was read; contents too, as some shares round times. */
async function requireUnchanged(file: string, expected: FileVersion | null): Promise<void> {
  const now = await readOptional(file);
  const same =
    now && expected
      ? now.mtimeMs === expected.mtimeMs && now.data.equals(expected.data)
      : now === expected;
  if (!same) throw new Error('It was changed while being converted. Try again');
}

/**
 * Write one destination file and prove it can be read. Unlike `writeFileAtomic` this never writes in
 * place, so an interrupted change can't leave a cut-off file that looks like the newest version. The
 * modified time is set first, because sync uses it to label files that have no merge base.
 */
async function place(
  change: Change,
  target: string,
  plain: Buffer,
  mtimeMs: number,
  replacing: FileVersion | null,
): Promise<void> {
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  const temp = tempBeside(target);
  try {
    // Flushed, as the original is about to be deleted
    await fs.promises.writeFile(temp, change.seal(plain), { flush: true });
    await fs.promises.utimes(temp, mtimeMs / 1000, mtimeMs / 1000);
    if (!change.openTarget(await fs.promises.readFile(temp)).equals(plain)) {
      throw new Error('The converted copy did not save correctly');
    }
    // ponytail: a write landing between this check and the rename is not seen; the share has no lock
    await requireCurrent(change);
    await requireUnchanged(target, replacing);
    await renameWithRetry(temp, target);
  } finally {
    await fs.promises.rm(temp, { force: true }).catch(() => undefined);
  }
  if (!change.openTarget(await fs.promises.readFile(target)).equals(plain)) {
    throw new Error('The converted copy did not save correctly');
  }
}

/**
 * Keep the losing version of a conflict in the destination's history. Named by its own modified time
 * so a resumed change finds the copy it already made.
 */
async function setAside(
  change: Change,
  targetRoot: string,
  rel: string,
  plain: Buffer,
  mtimeMs: number,
): Promise<void> {
  const inHistory = rel.split(path.sep)[0] === HISTORY_FOLDER;
  const stamp = new Date(mtimeMs).toISOString().replace(/[:.]/g, '-');
  const base = path.join(targetRoot, inHistory ? '' : HISTORY_FOLDER, `${rel}_${stamp}_conflict`);
  for (let copy = 1; ; copy++) {
    const target = copy === 1 ? base : `${base}-${copy}`;
    const existing = await readOptional(target);
    if (!existing) return place(change, target, plain, mtimeMs, null);
    if (decode(change.openTarget, existing.data, path.basename(target)).equals(plain)) return;
  }
}

/** Move one file to the other folder, keeping both versions if a different one is already there. */
async function convertFile(change: Change, project: string, source: string): Promise<void> {
  const targetRoot = path.join(project, change.to);
  const rel = path.relative(path.join(project, change.from), source);
  const target = path.join(targetRoot, rel);

  const original = await readOptional(source);
  if (!original) return; // Another PC resuming the same change got here first
  const plain = decode(change.openSource, original.data, rel);
  const existing = await readOptional(target);
  const existingPlain = existing && decode(change.openTarget, existing.data, `the copy of ${rel}`);

  if (!existing || !existingPlain) {
    await place(change, target, plain, original.mtimeMs, null);
  } else if (!existingPlain.equals(plain)) {
    if (original.mtimeMs >= existing.mtimeMs) {
      await setAside(change, targetRoot, rel, existingPlain, existing.mtimeMs);
      await place(change, target, plain, original.mtimeMs, existing);
    } else {
      await setAside(change, targetRoot, rel, plain, original.mtimeMs);
    }
  }

  await requireCurrent(change);
  // Last, so a version saved meanwhile by an older app is not deleted
  await requireUnchanged(source, original);
  await fs.promises.rm(source, { force: true });
}

/** Make `secrets` a folder again, removing only a file that Hangar put there. */
async function openPlainFolder(plainFolder: string): Promise<void> {
  if ((await statOptional(plainFolder))?.isFile()) {
    if (!(await isPlaceholder(plainFolder))) throw new Error(NOT_PLACEHOLDER_ERROR);
    await fs.promises.rm(plainFolder);
  }
  await fs.promises.mkdir(plainFolder, { recursive: true });
}

/** Decrypt files someone moved into the plain folder by hand, before the key that opens them goes. */
async function decryptStrays(change: Change, plainFolder: string): Promise<void> {
  for (const file of (await walk(plainFolder)).files) {
    await attempt(change, file, async () => {
      const found = await readOptional(file);
      if (!found || !isEncrypted(found.data)) return;
      const plain = decode(change.openSource, found.data, path.basename(file));
      await place(change, file, plain, found.mtimeMs, found);
    });
  }
}

/** Count one more file as dealt with. */
function reportDone(change: Change): void {
  const done = change.progress.done + 1;
  change.progress = { done, total: Math.max(done, change.progress.total) };
  change.onProgress?.(change.progress);
}

/** Convert one project, leaving the old folder in place if anything in it could not be moved. */
async function convertProject(change: Change, project: string): Promise<void> {
  const source = path.join(project, change.from);
  const encrypting = change.to === VAULT_FOLDER;
  const failuresBefore = change.failures.length;
  await attempt(change, source, async () => {
    // Moved to the trash since it was listed; the next pass finds it there
    if (!(await isDirectory(project))) return;
    if (encrypting) {
      if ((await statOptional(source))?.isFile() && !(await isPlaceholder(source))) {
        throw new Error(NOT_PLACEHOLDER_ERROR);
      }
      await fs.promises.mkdir(path.join(project, VAULT_FOLDER), { recursive: true });
    } else {
      await openPlainFolder(path.join(project, PLAIN_FOLDER));
      // First, so a file that only has its copy is converted too instead of deleted with the vault
      for (const copy of (await rekeyTree(project)).copies) {
        await attempt(change, copy, () => settleCopy(change, copy));
      }
      if (change.failures.length > failuresBefore) return;
      await decryptStrays(change, path.join(project, PLAIN_FOLDER));
    }

    const tree = await walk(source);
    for (const link of tree.links) {
      change.failures.push({ path: path.relative(change.root, link), error: LINK_ERROR });
    }
    for (const file of tree.files) {
      await attempt(change, file, () => convertFile(change, project, file));
      reportDone(change);
    }
    if (change.failures.length > failuresBefore) return;

    // Left by a write that failed; whoever made it was told so and still has the file locally
    for (const temp of tree.temps) await fs.promises.rm(temp, { force: true });
    // Not recursive, so a file that arrived meanwhile stops this instead of being deleted
    for (const dir of tree.dirs.reverse()) {
      await fs.promises.rmdir(dir).catch((err: unknown) => {
        if (!isMissing(err)) throw err;
      });
    }
    if (encrypting) await writePlaceholder(project);
  });
}

/** Encrypted files of one project, wherever they are, and what an earlier attempt left. */
interface RekeyTree {
  files: string[];
  copies: string[];
  /** Other unfinished writes in the vault. */
  temps: string[];
  links: string[];
}

/** Everything in the vault, and any encrypted file moved into the plain folder by hand. */
async function rekeyTree(project: string): Promise<RekeyTree> {
  const vault = await walk(path.join(project, VAULT_FOLDER));
  const plain = await walk(path.join(project, PLAIN_FOLDER));
  const files = [...vault.files];
  for (const file of plain.files) if (await looksEncrypted(file)) files.push(file);
  const isCopy = (file: string): boolean => REKEY_COPY.test(path.basename(file));
  return {
    files,
    copies: [...vault.temps, ...plain.temps].filter(isCopy),
    temps: vault.temps.filter((file) => !isCopy(file)),
    links: vault.links,
  };
}

/**
 * Whether bytes that won't open are what an interrupted write leaves. Anything else may have been put
 * there by hand, so it is never replaced automatically.
 */
function isInterruptedWrite(change: Change, data: Buffer): boolean {
  if (data.every((byte) => byte === 0)) return true;
  if (!isEncrypted(data)) return false;
  return !data.includes('\n') || change.keys.has(keyIdOf(data));
}

/** Whether a file has to be restored from its copy; throws if it is unreadable for another reason. */
function needsRestoring(change: Change, found: FileVersion | null, name: string): boolean {
  if (!found) return true;
  try {
    decode(change.openSource, found.data, name);
    return false;
  } catch (err) {
    if (isInterruptedWrite(change, found.data)) return true;
    throw err;
  }
}

/** Deal with a copy left by an earlier attempt, restoring the file from it if the file is damaged. */
async function settleCopy(change: Change, copy: string): Promise<void> {
  const file = originalOf(copy);
  const name = path.basename(file);
  const found = await readOptional(file);
  if (needsRestoring(change, found, name)) {
    const kept = await readOptional(copy);
    if (!kept) return; // Another PC resuming the same change got here first
    const plain = decode(change.openSource, kept.data, `the copy of ${name}`);
    // Turning encryption off converts the file afterwards, so it goes back exactly as it was
    const restoring: Change =
      change.state === 'rotating'
        ? change
        : { ...change, openTarget: change.openSource, seal: () => kept.data };
    await place(restoring, file, plain, kept.mtimeMs, found);
  }
  await fs.promises.rm(copy, { force: true });
}

/** Encrypt one file with the new key, keeping its old bytes beside it until that has been proven. */
async function rekeyFile(change: Change, file: string): Promise<void> {
  const original = await readOptional(file);
  if (!original) return;
  const plain = decode(change.openSource, original.data, path.basename(file));
  if (keyIdOf(original.data) === change.keyId) return;

  const copy = rekeyCopyOf(file);
  // Otherwise a copy could be left on a share where the change is already over
  await requireCurrent(change);
  await fs.promises.writeFile(copy, original.data, { flush: true });
  await fs.promises.utimes(copy, original.mtimeMs / 1000, original.mtimeMs / 1000);
  if (!(await fs.promises.readFile(copy)).equals(original.data)) {
    throw new Error('A copy of the old version did not save correctly');
  }
  await place(change, file, plain, original.mtimeMs, original);
  await fs.promises.rm(copy, { force: true });
}

/** Replace the key of every encrypted file in one project. */
async function rekeyProject(change: Change, project: string): Promise<void> {
  const failuresBefore = change.failures.length;
  await attempt(change, project, async () => {
    const tree = await rekeyTree(project);
    for (const link of tree.links) {
      change.failures.push({ path: path.relative(change.root, link), error: LINK_ERROR });
    }
    // First, so a damaged file is whole again before it is read
    for (const copy of tree.copies) await attempt(change, copy, () => settleCopy(change, copy));
    for (const file of tree.files) {
      await attempt(change, file, () => rekeyFile(change, file));
      reportDone(change);
    }
    if (change.failures.length > failuresBefore) return;
    // Left by a write that failed, and the old secrets may still open them
    for (const temp of tree.temps) await fs.promises.rm(temp, { force: true });
  });
}

/** Whether a project still has a file that the new key can't open, or a copy of an old one. */
async function needsRekey(change: Change, project: string): Promise<boolean> {
  const { files, copies } = await rekeyTree(project);
  if (copies.length) return true;
  for (const file of files) {
    const found = await readOptional(file);
    if (found && (!isEncrypted(found.data) || keyIdOf(found.data) !== change.keyId)) return true;
  }
  return false;
}

/** Whether a project is not yet laid out the way the change leaves it. */
async function isUnfinished(change: Change, project: string): Promise<boolean> {
  if (change.state === 'rotating') {
    // One that can't be checked is looked at again, which reports what is wrong with it
    return needsRekey(change, project).catch(() => true);
  }
  const [plain, vault] = await Promise.all(
    [PLAIN_FOLDER, VAULT_FOLDER].map((name) => statOptional(path.join(project, name))),
  );
  if (change.to === VAULT_FOLDER) return !plain?.isFile() || !vault?.isDirectory();
  return !plain?.isDirectory() || vault !== null;
}

/** Convert every project, then look again until nothing is left or something can't be converted. */
async function convertShare(change: Change): Promise<ChangeResult> {
  const registered = await registeredFolders(change.root);
  const encrypting = change.from === PLAIN_FOLDER;
  const convert = change.state === 'rotating' ? rekeyProject : convertProject;
  const search = () => findProjects(change.root, registered, !encrypting);
  let found = await search();
  for (const project of found.projects) {
    // A folder that can't be listed is reported when it is converted
    const tree = await walk(path.join(project, change.from)).catch(() => null);
    change.progress.total += tree?.files.length ?? 0;
  }
  change.onProgress?.(change.progress);

  for (let pass = 1; ; pass++) {
    change.failures.push(...found.failures);
    for (const project of found.projects) await convert(change, project);
    const skipped = [...(encrypting ? found.others : []), ...found.denied];
    if (change.failures.length) return { success: false, failures: change.failures, skipped };

    found = await search();
    const unfinished: string[] = [];
    for (const project of found.projects) {
      if (await isUnfinished(change, project)) unfinished.push(project);
    }
    if (!unfinished.length && !found.failures.length) {
      return { success: true, failures: [], skipped };
    }
    if (pass === MAX_PASSES) {
      const error = 'Files keep being added here. Close older versions of Hangar, then try again';
      const failures = unfinished.map((dir) => ({ path: path.relative(change.root, dir), error }));
      return { success: false, failures: [...found.failures, ...failures], skipped };
    }
    found.projects = unfinished;
  }
}

/** The key that new files are encrypted with, from keys already unlocked. */
function activeKeyOf(file: KeyFile, keys: Map<string, Buffer>): Buffer {
  const key = keys.get(file.activeKeyId);
  if (!key) throw new ShareLockedError('needs-passphrase');
  return key;
}

/** Describe a run that matches the key file's state, using keys already unlocked. */
function newChange(
  root: string,
  file: KeyFile,
  keys: Map<string, Buffer>,
  onProgress?: OnProgress,
): Change {
  const key = activeKeyOf(file, keys);
  const decrypt = (data: Buffer): Buffer => decryptBytes(data, (keyId) => keys.get(keyId));
  const decryptIfNeeded = (data: Buffer): Buffer => (isEncrypted(data) ? decrypt(data) : data);
  const shared = {
    root,
    state: file.state,
    keyId: file.activeKeyId,
    keys,
    failures: [],
    progress: { done: 0, total: 0 },
    onProgress,
  };
  if (file.state === 'disabling') {
    return {
      ...shared,
      from: VAULT_FOLDER,
      to: PLAIN_FOLDER,
      openSource: decrypt,
      openTarget: requirePlain,
      seal: (plain) => plain,
    };
  }
  const seal = (plain: Buffer): Buffer => encryptBytes(plain, key, file.activeKeyId);
  if (file.state === 'rotating') {
    return {
      ...shared,
      from: VAULT_FOLDER,
      to: VAULT_FOLDER,
      openSource: decrypt,
      // Only the new key counts, as it is the only one others will have
      openTarget: (data) =>
        decryptBytes(data, (keyId) => (keyId === file.activeKeyId ? key : undefined)),
      seal,
    };
  }
  return {
    ...shared,
    from: PLAIN_FOLDER,
    to: VAULT_FOLDER,
    // Encrypted files copied into the plain folder by hand must not be encrypted twice
    openSource: decryptIfNeeded,
    openTarget: decrypt,
    seal,
  };
}

/** Do the work the key file says is in progress, and record the end state once nothing is left. */
async function runChange(
  root: string,
  file: KeyFile,
  keys: Map<string, Buffer>,
  onProgress?: OnProgress,
): Promise<ChangeResult> {
  const change = newChange(root, file, keys, onProgress);
  // Two PCs may have started at once; only the one whose key file was kept goes on
  await requireCurrent(change);
  const { state, passphraseVersion } = file;
  if (state === 'disabling') await saveLastState(root, state);
  else await saveStored(root, { lastState: state, passphraseVersion, keys });

  const result = await convertShare(change);
  if (!result.success) return result;

  const current = await requireCurrent(change);
  const finished: KeyFile = {
    version: 1,
    state: state === 'disabling' ? 'off' : 'on',
    passphraseVersion: current.passphraseVersion,
    activeKeyId: state === 'disabling' ? '' : current.activeKeyId,
    // All kept, so an encrypted file found later, or in a backup, can still be opened
    keys: current.keys,
    master: current.master,
  };
  await writeKeyFile(root, finished, current);
  await saveLastState(root, finished.state);
  return result;
}

/**
 * Whether the share's key file holds this change, even if another PC has finished it since; null when
 * that can't be read. Compares key IDs, as two PCs can start at once and only one key file is kept.
 */
async function isRecorded(root: string, file: KeyFile): Promise<boolean | null> {
  try {
    const now = await readKeyFile(root);
    if (!now) return false;
    if (file.state === 'disabling' && now.state === 'off') return true;
    if (file.state === 'disabling' && now.state !== 'disabling') return false;
    return now.activeKeyId === file.activeKeyId;
  } catch {
    return null;
  }
}

/**
 * Record a change and run it. An error is thrown only when the change certainly never reached the
 * share; otherwise it is returned, so nobody discards secrets that are, or may be, in use. `before` is the
 * key file that `file` replaces; leave it out to go on with a change that is already recorded.
 */
async function carryOut(
  root: string,
  file: KeyFile,
  keys: Map<string, Buffer>,
  onProgress?: OnProgress,
  before?: KeyFile | null,
): Promise<ChangeResult> {
  const isNew = before !== undefined;
  let isWritten = !isNew;
  try {
    if (isNew) await writeKeyFile(root, file, before);
    isWritten = true;
    const result = await runChange(root, file, keys, onProgress);
    return result.success ? result : { ...result, started: true };
  } catch (err) {
    if (!isWritten && err instanceof StaleKeyFileError) throw err;
    const recorded = await isRecorded(root, file);
    // Two PCs began at once and the other's key file was kept, but this one's may have been in use
    const isReplaced = isNew && recorded === false && err instanceof SupersededError;
    if (recorded === false && !isReplaced) throw err;
    return {
      success: false,
      started: isReplaced ? 'replaced' : recorded || 'unknown',
      error: errorMessage(err),
      failures: [],
      skipped: [],
    };
  }
}

/**
 * Find out that the share is read-only, or denies renaming one file over another, before anything on it
 * is changed. No change writes a secret in place, as one cut off could leave no readable version.
 */
async function requireWritable(root: string): Promise<void> {
  const probe = tempBeside(path.join(root, 'hangar-write-check'));
  const next = tempBeside(probe);
  try {
    await fs.promises.writeFile(probe, '');
    await fs.promises.writeFile(next, '');
    await renameWithRetry(next, probe).catch((cause: unknown) => {
      throw new Error(
        `it does not let Hangar replace files (${errorMessage(cause)}). Nothing was changed. Ask whoever runs the file server to give this account the Modify permission, which includes deleting files`,
        { cause },
      );
    });
    await fs.promises.rm(probe);
  } catch (cause) {
    throw new Error(`The share cannot be written to: ${errorMessage(cause)}`, { cause });
  } finally {
    for (const file of [probe, next]) {
      await fs.promises.rm(file, { force: true }).catch(() => undefined);
    }
  }
}

/** Who started a change and when, for the other PCs it blocks. */
const startedNow = (): NonNullable<KeyFile['change']> => ({
  by: process.env.USERNAME || process.env.USER || 'developer',
  startedAt: new Date().toISOString(),
});

/** The key file of a share where encryption may be turned on, or null if it never had one. */
async function requireOff(root: string): Promise<KeyFile | null> {
  const file = await readKeyFile(root);
  if (file && file.state !== 'off') {
    throw new Error('Encryption is already on, or being changed, for this share');
  }
  if (!file && lastSawEncrypted(await loadStored(root))) {
    throw new ShareLockedError('key-file-missing');
  }
  return file;
}

/** Report a `secrets` file that Hangar did not put there, which converting would have to delete. */
async function checkPlaceholder(
  project: string,
  fail: (file: string, error: string) => void,
): Promise<void> {
  const plain = path.join(project, PLAIN_FOLDER);
  if ((await statOptional(plain))?.isFile() && !(await isPlaceholder(plain))) {
    fail(plain, NOT_PLACEHOLDER_ERROR);
  }
}

/**
 * Look, without writing, for anything that would stop a change partway: once it starts, nobody can
 * sync until it finishes. Null when there is nothing.
 */
async function precheck(
  root: string,
  encrypting: boolean,
  inspect: (project: string, fail: (file: string, error: string) => void) => Promise<void>,
): Promise<ChangeResult | null> {
  const found = await findProjects(root, await registeredFolders(root), true);
  const failures = [...found.failures];
  /** Record a problem by its path on the share. */
  const fail = (file: string, error: string): void => {
    failures.push({ path: path.relative(root, file), error });
  };
  for (const project of found.projects) {
    try {
      await inspect(project, fail);
    } catch (err) {
      if (err instanceof ShareLockedError) throw err;
      fail(project, errorMessage(err));
    }
  }
  const skipped = [...(encrypting ? found.others : []), ...found.denied];
  return failures.length ? { success: false, failures, skipped } : null;
}

/** What would stop encryption being turned on, including files that only a lost key can read. */
const checkBeforeEnabling = (root: string, file: KeyFile | null): Promise<ChangeResult | null> =>
  precheck(root, true, async (project, fail) => {
    await checkPlaceholder(project, fail);
    const vault = path.join(project, VAULT_FOLDER);
    if ((await walk(vault)).files.length) {
      if (!file) throw new ShareLockedError('key-file-missing');
      fail(vault, 'It holds files that a new key cannot read. Move it, then try again');
    }
    const plain = await walk(path.join(project, PLAIN_FOLDER));
    for (const link of plain.links) fail(link, LINK_ERROR);
    for (const secret of plain.files) {
      if (await looksEncrypted(secret)) {
        fail(secret, 'It is already encrypted with another key. Move it, then try again');
      }
    }
  });

/** Report a file these keys don't open, and tell whether it is there and opens. */
async function checkOpens(
  file: string,
  keys: Map<string, Buffer>,
  fail: (file: string, error: string) => void,
): Promise<boolean> {
  try {
    const found = await readOptional(file);
    if (!found) return false;
    decode(
      (data) => decryptBytes(data, (keyId) => keys.get(keyId)),
      found.data,
      path.basename(file),
    );
    return true;
  } catch (err) {
    fail(file, errorMessage(err));
    return false;
  }
}

/** Report links and encrypted files that would leave a change unfinished. */
async function checkEncryptedFiles(
  project: string,
  keys: Map<string, Buffer>,
  fail: (file: string, error: string) => void,
): Promise<void> {
  const tree = await rekeyTree(project);
  for (const link of tree.links) fail(link, LINK_ERROR);
  const readable = new Set<string>();
  for (const file of tree.files) if (await checkOpens(file, keys, fail)) readable.add(file);
  // A copy only matters when its file can't be used
  for (const copy of tree.copies) {
    if (!readable.has(originalOf(copy))) await checkOpens(copy, keys, fail);
  }
}

/** What would stop encryption being turned off, including any file the current key does not open. */
const checkBeforeDisabling = (
  root: string,
  keys: Map<string, Buffer>,
): Promise<ChangeResult | null> =>
  precheck(root, false, async (project, fail) => {
    await checkPlaceholder(project, fail);
    await checkEncryptedFiles(project, keys, fail);
  });

/** What would stop the key being replaced, including any file the current key does not open. */
const checkBeforeRotating = (
  root: string,
  keys: Map<string, Buffer>,
): Promise<ChangeResult | null> =>
  precheck(root, false, (project, fail) => checkEncryptedFiles(project, keys, fail));

/** An ID for a new key that no key in the file has, as reusing one would replace that key. */
function unusedKeyId(file: KeyFile | null): string {
  for (;;) {
    const keyId = newKeyId();
    if (!file || !Object.hasOwn(file.keys, keyId)) return keyId;
  }
}

/** One above any version seen, so every PC that knows an earlier passphrase asks for the new one. */
const nextPassphraseVersion = (file: KeyFile | null, stored: StoredShare | null): number =>
  Math.max(file?.passphraseVersion ?? 0, stored?.passphraseVersion ?? 0) + 1;

/** An error for a master key file that was saved for a change that did not happen. */
const unusedMasterKey = (cause: unknown): Error =>
  new Error(
    `${errorMessage(cause).replace(/\.$/, '')}. The master key file you just saved is not in use, so you can delete it.`,
    { cause },
  );

/**
 * Turn encryption on with a new data key and encrypt every project on the share. Problems that can be
 * seen beforehand are returned as failures with the state still `off`. A share that never had a master
 * key gets one, which `save` must keep first; null when the user cancels that.
 */
export function enableEncryption(
  root: string,
  passphrase: string,
  save: SaveMasterKey,
  onProgress?: OnProgress,
): Promise<ChangeResult | null> {
  return exclusively(async () => {
    requireSecureStorage();
    await requireDirectory(root);
    const before = await requireOff(root);
    const refused = await checkBeforeEnabling(root, before);
    if (refused) return refused;
    const key = newDataKey();
    const passphraseWrap = await wrapWithPassphrase(key, passphrase);
    await requireWritable(root);

    /** Record the change and run it, with the data key also sealed to this master key. */
    const start = async (master: KeyFile['master']): Promise<ChangeResult> => {
      const stored = await loadStored(root);
      // Read again right before writing: the steps before this take long enough for another PC to start
      const previous = await requireOff(root);
      if (previous && previous.master.publicKey !== master.publicKey) throw new SupersededError();
      const keyId = unusedKeyId(previous);
      const wrapped = { passphrase: passphraseWrap, master: sealToMaster(key, master.publicKey) };
      const file: KeyFile = {
        version: 1,
        state: 'enabling',
        passphraseVersion: nextPassphraseVersion(previous, stored),
        activeKeyId: keyId,
        keys: { ...previous?.keys, [keyId]: wrapped },
        master,
        change: startedNow(),
      };
      return carryOut(root, file, new Map([[keyId, key]]), onProgress, previous);
    };

    if (before) return start(before.master);
    const { publicKey, privateKey } = await newMasterKeyPair();
    if (!(await save(privateKey))) return null;
    try {
      return { ...(await start({ publicKey })), savedMasterKey: true };
    } catch (cause) {
      // `carryOut` only throws when nothing reached the share
      throw unusedMasterKey(cause);
    }
  });
}

/**
 * Turn encryption off and put every project's secrets back as plain text. Problems that can be seen
 * beforehand are returned as failures with the state still `on`.
 */
export function disableEncryption(
  root: string,
  secret: ShareSecret,
  onProgress?: OnProgress,
): Promise<ChangeResult> {
  return exclusively(async () => {
    const file = await requireOn(root);
    const keys = await unlockKeys(file, secret);
    const refused = await checkBeforeDisabling(root, keys);
    if (refused) return refused;
    await requireWritable(root);
    // Read again, as checking the secret takes long enough for another PC to change something
    const current = await requireOn(root);
    if (current.activeKeyId !== file.activeKeyId) throw new ShareLockedError('needs-passphrase');
    const next: KeyFile = { ...current, state: 'disabling', change: startedNow() };
    return carryOut(root, next, keys, onProgress, current);
  });
}

/** The key file again, right before replacing it, provided no other PC changed what opens it. */
async function requireSameSecrets(root: string, file: KeyFile): Promise<KeyFile> {
  const current = await requireOn(root);
  if (
    current.activeKeyId !== file.activeKeyId ||
    current.passphraseVersion !== file.passphraseVersion
  ) {
    throw new ShareLockedError('needs-passphrase');
  }
  if (current.master.publicKey !== file.master.publicKey) throw new SupersededError();
  return current;
}

/**
 * Give the share a new passphrase, using the current one or the master key. The data key stays the
 * same, so no file is touched and the master key still works.
 */
export function changePassphrase(root: string, secret: ShareSecret, next: string): Promise<void> {
  return exclusively(async () => {
    requireSecureStorage();
    const file = await requireOn(root);
    const keys = await unlockKeys(file, secret);
    const passphrase = await wrapWithPassphrase(activeKeyOf(file, keys), next);

    const stored = await loadStored(root);
    const current = await requireSameSecrets(root, file);
    const { activeKeyId } = current;
    const passphraseVersion = nextPassphraseVersion(current, stored);
    const updated: KeyFile = {
      ...current,
      passphraseVersion,
      keys: { ...current.keys, [activeKeyId]: { ...current.keys[activeKeyId], passphrase } },
    };
    await writeKeyFile(root, updated, current);
    await saveStored(root, { lastState: 'on', passphraseVersion, keys });
  });
}

/** Refuse a passphrase that already opens the current key: whoever is being locked out may know it. */
async function requireNewPassphrase(current: WrappedKey, passphrase: string): Promise<void> {
  const isSame = await unwrapWithPassphrase(current.passphrase, passphrase).then(
    () => true,
    () => false,
  );
  if (isSame) throw new Error('The new passphrase must be different from the current one');
}

/**
 * Replace the data key and passphrase, and encrypt every file again, so that the old ones no longer
 * open the share's files. The master key stays the same. Problems that can be seen beforehand are
 * returned as failures with the state still `on`.
 */
export function rotateKey(
  root: string,
  secret: MasterSecret,
  next: string,
  onProgress?: OnProgress,
): Promise<ChangeResult> {
  return exclusively(async () => {
    requireSecureStorage();
    const file = await requireOn(root);
    const oldKeys = await unlockKeys(file, secret);
    const oldKey = activeKeyOf(file, oldKeys);
    const { publicKey } = file.master;
    // Sealing the new key to someone else's master key would lock this one out
    if (masterPublicKey(secret.masterKey) !== publicKey) {
      throw new Error(
        'The key file names a different master key, so someone may have changed it. Use Replace Master Key first, then try again',
      );
    }
    await requireNewPassphrase(file.keys[file.activeKeyId], next);
    const key = newDataKey();
    const wrapped: WrappedKey = {
      passphrase: await wrapWithPassphrase(key, next),
      master: sealToMaster(key, publicKey),
    };
    const refused = await checkBeforeRotating(root, oldKeys);
    if (refused) return refused;
    await requireWritable(root);

    const stored = await loadStored(root);
    const current = await requireSameSecrets(root, file);
    const keyId = unusedKeyId(current);
    const rotating: KeyFile = {
      ...current,
      state: 'rotating',
      passphraseVersion: nextPassphraseVersion(current, stored),
      activeKeyId: keyId,
      keys: { ...current.keys, [keyId]: wrapped },
      // Lets the new passphrase alone finish the change
      previous: { ...wrapWithKey(oldKey, key), keyId: current.activeKeyId },
      change: startedNow(),
    };
    return carryOut(root, rotating, new Map([...oldKeys, [keyId, key]]), onProgress, current);
  });
}

/** Every data key in the key file, all of which are sealed to the master key. */
function openAllWithMaster(file: KeyFile, masterKey: string): Map<string, Buffer> {
  return new Map(
    Object.entries(file.keys).map(([keyId, { master }]) => {
      try {
        return [keyId, openWithMaster(master, masterKey)];
      } catch (cause) {
        // Leaving one behind would lose it once the old master key is thrown away
        throw new Error(`${errorMessage(cause)} (key ID ${keyId})`, { cause });
      }
    }),
  );
}

/** Whether the share's key file names this master key; null when that can't be read. */
const usesMasterKey = (root: string, publicKey: string): Promise<boolean | null> =>
  readKeyFile(root).then(
    (file) => file?.master.publicKey === publicKey,
    () => null,
  );

/**
 * Replace the master key, sealing every data key to the new one. No file is touched and the passphrase
 * stays the same. `save` must keep the new private half first; false when the user cancels that.
 */
export function replaceMasterKey(
  root: string,
  { masterKey }: MasterSecret,
  save: SaveMasterKey,
): Promise<boolean> {
  return exclusively(async () => {
    const file = await requireOn(root);
    // On its own first, so a wrong master key is reported without a key ID
    await unlockKeys(file, { masterKey });
    const dataKeys = openAllWithMaster(file, masterKey);
    await requireWritable(root);
    await requireBackupCovered(root, file);
    const { publicKey, privateKey } = await newMasterKeyPair();
    if (!(await save(privateKey))) return false;

    try {
      // Read again: choosing where to save it takes long enough for another PC to change something
      const current = await requireSameSecrets(root, file);
      const keys = Object.fromEntries(
        Object.entries(current.keys).map(([keyId, wrapped]) => {
          const key = dataKeys.get(keyId);
          if (!key) throw new SupersededError();
          return [keyId, { ...wrapped, master: sealToMaster(key, publicKey) }];
        }),
      );
      await writeKeyFile(root, { ...current, master: { publicKey }, keys }, current);
    } catch (cause) {
      const isInUse = await usesMasterKey(root, publicKey);
      if (isInUse === false) throw unusedMasterKey(cause);
      if (isInUse === null) {
        throw new Error(
          `${errorMessage(cause).replace(/\.$/, '')}. Hangar could not check whether the master key file you just saved is in use, so keep both it and the current one until you have tried them.`,
          { cause },
        );
      }
    }
    return true;
  });
}

/** Finish a change that stopped partway, from any PC that has the passphrase or master key. */
export function resumeChange(
  root: string,
  secret: ShareSecret,
  onProgress?: OnProgress,
): Promise<ChangeResult> {
  return exclusively(async () => {
    const file = await readKeyFile(root);
    if (!file) throw new ShareLockedError('key-file-missing');
    if (file.state === 'on' || file.state === 'off') {
      throw new Error('No change to encryption is waiting to be finished');
    }
    return carryOut(root, file, await unlockKeys(file, secret), onProgress);
  });
}

/** The key file of a share where encryption is on and settled. */
async function requireOn(root: string): Promise<KeyFile> {
  const file = await readKeyFile(root);
  if (!file) throw new ShareLockedError('key-file-missing');
  if (file.state === 'off') throw new Error('Encryption is not on for this share');
  if (file.state !== 'on') throw new ShareLockedError('change-in-progress');
  return file;
}

/** Encrypt what older versions wrote to an encrypted share, using the key this PC already holds. */
export function encryptPlainFolders(root: string, onProgress?: OnProgress): Promise<ChangeResult> {
  return exclusively(async () => {
    const file = await requireOn(root);
    const stored = await loadStored(root);
    activeKey(file, stored);
    await requireWritable(root);
    return convertShare(
      newChange(root, file, stored?.keys ?? new Map<string, Buffer>(), onProgress),
    );
  });
}

/** Project folders that still have a plain `secrets` folder although encryption is on. */
export async function listPlainFolders(root: string): Promise<string[]> {
  if ((await readKeyFile(root))?.state !== 'on') return [];
  // A damaged registry is reported elsewhere and only matters here for projects without project.json
  const registered = await registeredFolders(root).catch(() => new Map<string, string>());
  const { projects } = await findProjects(root, registered);
  const plain = await Promise.all(
    projects.map((project) => isDirectory(path.join(project, PLAIN_FOLDER)).catch(() => false)),
  );
  return projects.filter((_, i) => plain[i]).map((project) => path.relative(root, project));
}

/** Check a passphrase or master key and remember the share's key on this PC. */
export function unlockShare(root: string, secret: ShareSecret): Promise<void> {
  // A change saves this PC's keys too, and an older set must not replace them
  return exclusively(async () => {
    const file = await readKeyFile(root);
    if (!file) throw new ShareLockedError('key-file-missing');
    const keys = await unlockKeys(file, secret);
    const { state, passphraseVersion } = file;
    await saveStored(root, { lastState: state, passphraseVersion, keys });
  });
}

/** Accept that encryption was turned off, so this PC may write plain text to the share again. */
export async function acknowledgePlain(root: string): Promise<void> {
  const file = await readKeyFile(root);
  if (!file) throw new ShareLockedError('key-file-missing');
  if (file.state !== 'off') throw new Error('Encryption is not off for this share');
  await saveLastState(root, 'off');
}

/** What this PC has to do, if anything, before it can use a share that has a key file. */
function blockedBy(file: KeyFile, stored: StoredShare | null): BlockReason | null {
  if (file.state === 'off') return lastSawEncrypted(stored) ? 'confirm-plain' : null;
  if (file.state !== 'on') return 'change-in-progress';
  try {
    activeKey(file, stored);
    return null;
  } catch (err) {
    if (err instanceof ShareLockedError) return err.reason;
    throw err;
  }
}

/** Plain folders for the status. Not being able to look must not hide the rest of the status. */
async function plainFolderStatus(
  root: string,
): Promise<Pick<EncryptionStatus, 'plainFolders' | 'plainFoldersError'>> {
  try {
    return { plainFolders: await listPlainFolders(root) };
  } catch (err) {
    return { plainFolders: [], plainFoldersError: errorMessage(err) };
  }
}

/** Where encryption stands on a share. Changes nothing, and throws for a damaged key file. */
export async function getEncryptionStatus(root: string): Promise<EncryptionStatus> {
  const file = await readKeyFile(root);
  const stored = await loadStored(root);
  if (!file) {
    const lost = lastSawEncrypted(stored) || (await hasVaultAnywhere(root));
    return { state: 'off', blocked: lost ? 'key-file-missing' : null, plainFolders: [] };
  }
  const { state, change } = file;
  const blocked = blockedBy(file, stored);
  return {
    state,
    blocked,
    // They can't be encrypted until this PC is unlocked, so there is no reason to scan before that
    ...(blocked ? { plainFolders: [] } : await plainFolderStatus(root)),
    // Only the known fields, as anyone with share access can edit the file
    ...(change && { change: { by: change.by, startedAt: change.startedAt } }),
    masterKeyFingerprint: masterKeyFingerprint(file.master.publicKey),
  };
}
