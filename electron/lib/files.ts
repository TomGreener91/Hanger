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

/** Write via temp file + rename so a crash or a dropped share never leaves a truncated file. */
export async function writeFileAtomic(file: string, data: string | Buffer): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  // `.~` prefix keeps tracked patterns like `.env*` from ever matching the temp file
  const tmp = path.join(
    path.dirname(file),
    `.~${path.basename(file)}.${process.pid}.${++tmpCounter}.tmp`,
  );
  try {
    await fsp.writeFile(tmp, data);
    await fsp.rename(tmp, file);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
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
