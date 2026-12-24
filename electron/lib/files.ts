import fs from 'fs';
import path from 'path';
import { shell } from 'electron';

const fsp = fs.promises;

let tmpCounter = 0;

/** Message text from any thrown value. */
export const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/** True when a filesystem error means the path doesn't exist. */
export const isMissing = (err: unknown): boolean =>
  (err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';

/** True when a filesystem error means this user isn't allowed to look. */
export const isRefused = (err: unknown): boolean =>
  ['EPERM', 'EACCES'].includes((err as NodeJS.ErrnoException | undefined)?.code ?? '');

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_BACKOFF_MS = [50, 100, 200, 400];

/** True for errors that a lock on the target causes, or a share that denies renaming over a file. */
export const isRetryableRename = (err: unknown): boolean =>
  RETRYABLE_RENAME_CODES.has((err as NodeJS.ErrnoException | undefined)?.code ?? '');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Throws when a file must not be replaced after all; run right before each attempt to do so. */
type BeforeReplace = () => Promise<void>;

/** Rename a file, waiting out the brief locks antivirus and SMB put on new files. */
export async function renameWithRetry(
  from: string,
  to: string,
  beforeReplace?: BeforeReplace,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    await beforeReplace?.();
    try {
      await fsp.rename(from, to);
      return;
    } catch (err) {
      if (!isRetryableRename(err) || attempt >= RENAME_BACKOFF_MS.length) throw err;
      await sleep(RENAME_BACKOFF_MS[attempt]);
    }
  }
}

/** Rename `tmp` over `file`, retrying transient Windows/SMB lock errors before falling back to an in-place write. */
async function replaceFile(
  tmp: string,
  file: string,
  data: string | Buffer,
  beforeReplace?: BeforeReplace,
): Promise<void> {
  try {
    await renameWithRetry(tmp, file, beforeReplace);
  } catch (err) {
    if (!isRetryableRename(err)) throw err;
    // Some Windows SMB shares deny rename-over-existing while AV/oplocks or share permissions hold the target;
    // fall back to writing directly so we don't fail when the file is actually writable.
    await beforeReplace?.();
    await fsp.writeFile(file, data);
  }
}

/** Write via temp file + rename so a crash or a dropped share never leaves a truncated file. */
export async function writeFileAtomic(
  file: string,
  data: string | Buffer,
  beforeReplace?: BeforeReplace,
): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  // `.~` prefix keeps tracked patterns like `.env*` from ever matching the temp file
  const tmp = path.join(
    path.dirname(file),
    `.~${path.basename(file)}.${process.pid}.${++tmpCounter}.tmp`,
  );
  try {
    await fsp.writeFile(tmp, data);
    await replaceFile(tmp, file, data, beforeReplace);
  } finally {
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
  }
}

/** Read a file and its mtime, or null when it doesn't exist. */
export async function readOptional(
  file: string,
): Promise<{ data: Buffer; mtimeMs: number } | null> {
  try {
    const [data, stat] = await Promise.all([fsp.readFile(file), fsp.stat(file)]);
    return { data, mtimeMs: stat.mtimeMs };
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/** Parse JSON text (tolerating a BOM), naming the file in any error. */
export function parseJsonText<T>(raw: string, file: string): T {
  try {
    const withoutBom = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
    return JSON.parse(withoutBom) as T;
  } catch (err) {
    throw new Error(`${file} is not valid JSON: ${errorMessage(err)}`);
  }
}

/** null when the file doesn't exist; throws (with the path) when it exists but is unreadable or corrupt. */
export async function readJson<T>(file: string): Promise<T | null> {
  const found = await readOptional(file);
  return found ? parseJsonText<T>(found.data.toString('utf-8'), file) : null;
}

/** Pretty-print JSON to disk atomically. */
export const writeJson = (file: string, data: unknown): Promise<void> =>
  writeFileAtomic(file, JSON.stringify(data, null, 2) + '\n');

/**
 * Read-modify-write a JSON file that other machines also write (the share's registry and project.json).
 * `mutate` gets a fresh parse on every attempt and returns null to skip the write. When the file's mtime
 * moved between our read and our write, the update is re-applied to the newer copy instead of clobbering it.
 */
export async function updateJsonFile<T>(
  file: string,
  mutate: (current: T | null) => T | null,
  attempts = 3,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const found = await readOptional(file);
    const next = mutate(found ? parseJsonText<T>(found.data.toString('utf-8'), file) : null);
    if (next === null) return;
    const stat = await fsp.stat(file).catch((err: unknown) => {
      if (isMissing(err)) return null;
      throw err;
    });
    // ponytail: a tiny window remains between this check and the rename; a share lock file closes it
    if ((stat?.mtimeMs ?? null) === (found?.mtimeMs ?? null)) {
      await writeJson(file, next);
      return;
    }
    if (attempt >= attempts) {
      throw new Error(`${path.basename(file)} kept changing on the share; try again in a moment`);
    }
  }
}

/** Resolve `relative` under `root`, refusing anything that escapes it (`..`, absolute paths, other drives). */
export function resolveInside(root: string, relative: string): string {
  const full = path.resolve(root, relative);
  const rel = path.relative(root, full);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Refusing path outside ${root}: ${relative}`);
  }
  return full;
}

/** Validate that a renderer-supplied value is an existing folder. */
export async function requireDirectory(dir: unknown): Promise<string> {
  const stat = typeof dir === 'string' ? await fsp.stat(dir).catch(() => null) : null;
  if (typeof dir !== 'string' || !stat?.isDirectory()) {
    throw new Error(`Folder not found: ${String(dir)}`);
  }
  return dir;
}

/** Open http(s) links in the default browser; anything else is refused. */
export function openExternalSafe(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  void shell.openExternal(url);
  return true;
}
