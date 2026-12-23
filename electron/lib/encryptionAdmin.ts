// Turns encryption on and off for a whole share. These files may be the only copies of a team's
// secrets, so a file is deleted only after its replacement has been read back, and a change that stops
// at any point can be resumed.
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ShareState } from '../../src/types';
import {
  errorMessage,
  isMissing,
  readJson,
  readOptional,
  renameWithRetry,
  requireDirectory,
} from './files';
import { type KeyFile, readKeyFile, type ShareSecret, unlockKeys, writeKeyFile } from './keyFile';
import { isSafeFolderName } from './projects';
import { loadStored, requireSecureStorage, saveLastState, saveStored } from './keyStore';
import {
  activeKey,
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
  newDataKey,
  newKeyId,
  recoveryKeyBytes,
  wrapWithKey,
  wrapWithPassphrase,
} from './vaultCrypto';

export interface ChangeProgress {
  done: number;
  total: number;
}

export interface ChangeResult {
  success: boolean;
  /** Files or folders left as they were, by path relative to the share. */
  failures: { path: string; error: string }[];
  /** Folders with a `secrets` folder left plain because nothing shows they are Hangar projects. */
  skipped: string[];
}

type OnProgress = (p: ChangeProgress) => void;

type FileVersion = NonNullable<Awaited<ReturnType<typeof readOptional>>>;

/** One run over the share, in one direction. */
interface Change {
  root: string;
  /** The key file must keep this state and key throughout, or another PC has taken over. */
  state: ShareState;
  keyId: string;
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
const MAGIC_BYTES = 8;
/** Older versions can add files during a change, so the share is checked again this many times. */
const MAX_PASSES = 3;

const LINK_ERROR = 'It is a link, which cannot be converted. Move it, then try again';
const NOT_PLACEHOLDER_ERROR = 'It is a file that Hangar did not create. Move it, then try again';

/** The change can't go on at all, unlike a problem with one file. */
class SupersededError extends Error {}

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
  const [projectJson, plain, vault] = await Promise.all(
    ['project.json', PLAIN_FOLDER, VAULT_FOLDER].map((name) => statOptional(path.join(dir, name))),
  );
  if (projectJson) return true;
  if (inTrash) return plain !== null || vault !== null;
  if (!vault?.isDirectory()) return false;
  if (plain?.isFile() && (await isPlaceholder(path.join(dir, PLAIN_FOLDER)))) return true;
  if (!searchVaults && !plain?.isDirectory()) return false;
  return holdsEncryptedFiles(path.join(dir, VAULT_FOLDER));
}

/** How hard to look for Hangar folders that nothing else identifies. */
interface SearchOptions {
  /** Also report folders this user can't open. Implies `searchVaults`. */
  thorough?: boolean;
  /** Look for encrypted files inside every unknown `vault` folder. */
  searchVaults?: boolean;
}

/** What a look over the share found. */
interface Findings {
  projects: string[];
  /** Folders that can't be checked and might be Hangar's. */
  failures: ChangeResult['failures'];
  /** Folders with a `secrets` folder that are not known to be Hangar's, by relative path. */
  others: string[];
}

/**
 * Every Hangar project folder on the share, trashed ones included. `thorough` also looks inside every
 * unknown `vault` folder and reports folders this user can't open: slow, and strict, but needed
 * before the share's files stop being decrypted.
 */
async function findProjects(
  root: string,
  registered: Map<string, string>,
  options: SearchOptions = {},
): Promise<Findings> {
  const thorough = options.thorough ?? false;
  const searchVaults = options.searchVaults ?? thorough;
  const failures: ChangeResult['failures'] = [];
  const others: string[] = [];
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
          // Shares hold unrelated folders this user may not be allowed to open
          const denied = ['EPERM', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '');
          if (known || thorough || !denied) {
            failures.push({ path: path.relative(root, dir), error: errorMessage(err) });
          }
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
  return { projects, failures, others };
}

/** The key file, provided this change is still the one it describes. */
async function requireCurrent(change: Change): Promise<KeyFile> {
  const file = await readKeyFile(change.root);
  if (file?.state !== change.state || file.activeKeyId !== change.keyId) {
    throw new SupersededError(
      'Encryption was changed from another PC, so this stopped. No files were lost; check the current state and try again',
    );
  }
  return file;
}

/** Run one step, recording a failure instead of stopping the rest of the share. */
async function attempt(change: Change, target: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (err) {
    if (err instanceof SupersededError) throw err;
    change.failures.push({ path: path.relative(change.root, target), error: errorMessage(err) });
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
      await decryptStrays(change, path.join(project, PLAIN_FOLDER));
    }

    const tree = await walk(source);
    for (const link of tree.links) {
      change.failures.push({ path: path.relative(change.root, link), error: LINK_ERROR });
    }
    for (const file of tree.files) {
      await attempt(change, file, () => convertFile(change, project, file));
      const done = change.progress.done + 1;
      change.progress = { done, total: Math.max(done, change.progress.total) };
      change.onProgress?.(change.progress);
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

/** Whether a project is not yet laid out the way the change leaves it. */
async function isUnfinished(change: Change, project: string): Promise<boolean> {
  const [plain, vault] = await Promise.all(
    [PLAIN_FOLDER, VAULT_FOLDER].map((name) => statOptional(path.join(project, name))),
  );
  if (change.to === VAULT_FOLDER) return !plain?.isFile() || !vault?.isDirectory();
  return !plain?.isDirectory() || vault !== null;
}

/** Convert every project, then look again until nothing is left or something can't be converted. */
async function convertShare(change: Change): Promise<ChangeResult> {
  const registered = await registeredFolders(change.root);
  const encrypting = change.to === VAULT_FOLDER;
  const search = () => findProjects(change.root, registered, { thorough: !encrypting });
  let found = await search();
  for (const project of found.projects) {
    // A folder that can't be listed is reported when it is converted
    const tree = await walk(path.join(project, change.from)).catch(() => null);
    change.progress.total += tree?.files.length ?? 0;
  }
  change.onProgress?.(change.progress);

  for (let pass = 1; ; pass++) {
    change.failures.push(...found.failures);
    for (const project of found.projects) await convertProject(change, project);
    const skipped = encrypting ? found.others : [];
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

/** Describe a run that matches the key file's state, using keys already unlocked. */
function newChange(
  root: string,
  file: KeyFile,
  keys: Map<string, Buffer>,
  onProgress?: OnProgress,
): Change {
  const key = keys.get(file.activeKeyId);
  if (!key) throw new ShareLockedError('needs-passphrase');
  const decrypt = (data: Buffer): Buffer => decryptBytes(data, (keyId) => keys.get(keyId));
  const decryptIfNeeded = (data: Buffer): Buffer => (isEncrypted(data) ? decrypt(data) : data);
  const shared = {
    root,
    state: file.state,
    keyId: file.activeKeyId,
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
  return {
    ...shared,
    from: PLAIN_FOLDER,
    to: VAULT_FOLDER,
    // Encrypted files copied into the plain folder by hand must not be encrypted twice
    openSource: decryptIfNeeded,
    openTarget: decrypt,
    seal: (plain) => encryptBytes(plain, key, file.activeKeyId),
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
  if (state === 'enabling') await saveStored(root, { lastState: state, passphraseVersion, keys });
  else await saveLastState(root, state);

  const result = await convertShare(change);
  if (!result.success) return result;

  const current = await requireCurrent(change);
  const finished: KeyFile =
    state === 'enabling'
      ? {
          version: 1,
          state: 'on',
          passphraseVersion: current.passphraseVersion,
          activeKeyId: current.activeKeyId,
          keys: current.keys,
        }
      : {
          version: 1,
          state: 'off',
          passphraseVersion: current.passphraseVersion,
          activeKeyId: '',
          // Kept so an encrypted file found later, or in a backup, can still be opened
          keys: current.keys,
        };
  await writeKeyFile(root, finished);
  await saveLastState(root, finished.state);
  return result;
}

/** Find out that the share is read-only before anything on it is changed. */
async function requireWritable(root: string): Promise<void> {
  const probe = tempBeside(path.join(root, 'hangar-write-check'));
  try {
    await fs.promises.writeFile(probe, '');
    await fs.promises.rm(probe);
  } catch (cause) {
    throw new Error(`The share cannot be written to: ${errorMessage(cause)}`, { cause });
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

/**
 * Look, without writing, for anything that would stop a change partway: once it starts, nobody can
 * sync until it finishes. Null when there is nothing.
 */
async function precheck(
  root: string,
  options: SearchOptions,
  inspect: (project: string, fail: (file: string, error: string) => void) => Promise<void>,
): Promise<ChangeResult | null> {
  const found = await findProjects(root, await registeredFolders(root), options);
  const failures = [...found.failures];
  /** Record a problem by its path on the share. */
  const fail = (file: string, error: string): void => {
    failures.push({ path: path.relative(root, file), error });
  };
  for (const project of found.projects) {
    const plain = path.join(project, PLAIN_FOLDER);
    try {
      if ((await statOptional(plain))?.isFile() && !(await isPlaceholder(plain))) {
        fail(plain, NOT_PLACEHOLDER_ERROR);
      }
      await inspect(project, fail);
    } catch (err) {
      if (err instanceof ShareLockedError) throw err;
      fail(project, errorMessage(err));
    }
  }
  const skipped = options.thorough ? [] : found.others;
  return failures.length ? { success: false, failures, skipped } : null;
}

/** What would stop encryption being turned on, including files that only a lost key can read. */
const checkBeforeEnabling = (root: string, file: KeyFile | null): Promise<ChangeResult | null> =>
  precheck(root, { searchVaults: true }, async (project, fail) => {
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

/** What would stop encryption being turned off. */
const checkBeforeDisabling = (root: string): Promise<ChangeResult | null> =>
  precheck(root, { thorough: true }, async (project, fail) => {
    const vault = await walk(path.join(project, VAULT_FOLDER));
    for (const link of vault.links) fail(link, LINK_ERROR);
  });

/**
 * Turn encryption on with a new data key and encrypt every project on the share. Problems that can be
 * seen beforehand are returned as failures with the state still `off`.
 */
export function enableEncryption(
  root: string,
  passphrase: string,
  recoveryKey: string,
  onProgress?: OnProgress,
): Promise<ChangeResult> {
  return exclusively(async () => {
    requireSecureStorage();
    await requireDirectory(root);
    const refused = await checkBeforeEnabling(root, await requireOff(root));
    if (refused) return refused;
    const key = newDataKey();
    const keyId = newKeyId();
    const wrapped = {
      passphrase: await wrapWithPassphrase(key, passphrase),
      recovery: wrapWithKey(key, recoveryKeyBytes(recoveryKey)),
    };
    await requireWritable(root);

    const stored = await loadStored(root);
    // Read again right before writing: deriving the key takes long enough for another PC to start
    const previous = await requireOff(root);
    const lastVersion = Math.max(previous?.passphraseVersion ?? 0, stored?.passphraseVersion ?? 0);
    const file: KeyFile = {
      version: 1,
      state: 'enabling',
      passphraseVersion: lastVersion + 1,
      activeKeyId: keyId,
      keys: { ...previous?.keys, [keyId]: wrapped },
      change: startedNow(),
    };
    await writeKeyFile(root, file);
    return runChange(root, file, new Map([[keyId, key]]), onProgress);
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
    const refused = await checkBeforeDisabling(root);
    if (refused) return refused;
    await requireWritable(root);
    // Read again, as checking the secret takes long enough for another PC to change something
    const current = await requireOn(root);
    if (current.activeKeyId !== file.activeKeyId) throw new ShareLockedError('needs-passphrase');
    const next: KeyFile = { ...current, state: 'disabling', change: startedNow() };
    await writeKeyFile(root, next);
    return runChange(root, next, keys, onProgress);
  });
}

/** Finish a change that stopped partway, from any PC that has the passphrase or recovery key. */
export function resumeChange(
  root: string,
  secret: ShareSecret,
  onProgress?: OnProgress,
): Promise<ChangeResult> {
  return exclusively(async () => {
    const file = await readKeyFile(root);
    if (!file) throw new ShareLockedError('key-file-missing');
    if (file.state !== 'enabling' && file.state !== 'disabling') {
      throw new Error('No change to encryption is waiting to be finished');
    }
    return runChange(root, file, await unlockKeys(file, secret), onProgress);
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

/** Check a passphrase or recovery key and remember the share's key on this PC. */
export async function unlockShare(root: string, secret: ShareSecret): Promise<void> {
  const file = await readKeyFile(root);
  if (!file) throw new ShareLockedError('key-file-missing');
  const keys = await unlockKeys(file, secret);
  const { state, passphraseVersion } = file;
  await saveStored(root, { lastState: state, passphraseVersion, keys });
}

/** Accept that encryption was turned off, so this PC may write plain text to the share again. */
export async function acknowledgePlain(root: string): Promise<void> {
  const file = await readKeyFile(root);
  if (!file) throw new ShareLockedError('key-file-missing');
  if (file.state !== 'off') throw new Error('Encryption is not off for this share');
  await saveLastState(root, 'off');
}
