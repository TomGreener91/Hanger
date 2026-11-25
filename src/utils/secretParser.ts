// Shared by the renderer (display/editing) and the Electron main process (sync merging).
import type { SecretConflict, SecretResolution } from '../types';

export interface ParsedSecret {
  key: string;
  localValue?: string;
  remoteValue?: string;
  status: 'IN_SYNC' | 'DIFFERS' | 'LOCAL_ONLY' | 'REMOTE_ONLY';
  sourceFile: string;
}

export function fileKind(filePath: string): 'json' | 'env' | 'other' {
  const name = (filePath.split(/[\\/]/).pop() || '').toLowerCase();
  if (name.endsWith('.json')) return 'json';
  if (name.startsWith('.env') || name.endsWith('.env')) return 'env';
  return 'other';
}

const eolOf = (content: string) => (content.includes('\r\n') ? '\r\n' : '\n');

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(content: string): unknown {
  try {
    return JSON.parse(content || '{}');
  } catch {
    return undefined;
  }
}

function parseJsonObject(content: string, filePath: string): Record<string, unknown> {
  const data = parseJson(content);
  if (!isPlainObject(data))
    throw new Error(`${filePath} is not a valid JSON object; edit it manually`);
  return data;
}

function envLineKey(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  const eq = trimmed.indexOf('=');
  if (eq <= 0) return null;
  return trimmed
    .slice(0, eq)
    .trim()
    .replace(/^export\s+/, '');
}

const ENV_QUOTES = ['"', "'", '`'];

const ENV_KEY = /^[A-Za-z_][\w.-]*$/;

/** A name dotenv tools accept: letters, digits, `_`, `.` or `-`, not starting with a digit. */
export const isValidEnvKey = (key: string) => ENV_KEY.test(key);

/** One variable (possibly a multi-line quoted value) or one comment/blank line. */
interface EnvEntry {
  key: string | null;
  lines: string[];
}

const rawEnvValue = (text: string) => text.slice(text.indexOf('=') + 1).trim();

/** Group lines so a quoted value spanning several lines (PEM keys, JSON) stays one entry. */
function splitEnvEntries(content: string): EnvEntry[] {
  const lines = (content || '').split(/\r?\n/);
  const entries: EnvEntry[] = [];
  for (let i = 0; i < lines.length; i++) {
    const key = envLineKey(lines[i]);
    const entry: EnvEntry = { key, lines: [lines[i]] };
    entries.push(entry);
    if (!key) continue;
    const raw = rawEnvValue(lines[i]);
    const quote = raw[0];
    if (!ENV_QUOTES.includes(quote) || raw.indexOf(quote, 1) !== -1) continue;
    // Opened but not closed on this line: the value runs to the next line containing that quote
    const end = lines.findIndex((l, j) => j > i && l.includes(quote));
    if (end === -1) continue;
    entry.lines.push(...lines.slice(i + 1, end + 1));
    i = end;
  }
  return entries;
}

function envEntryValue(entry: EnvEntry): string {
  const raw = rawEnvValue(entry.lines.join('\n'));
  const quote = raw[0];
  if (raw.length >= 2 && ENV_QUOTES.includes(quote)) {
    if (raw.endsWith(quote)) return raw.slice(1, -1);
    // `KEY="value" # comment`
    const close = raw.indexOf(quote, 1);
    if (close !== -1) return raw.slice(1, close);
  }
  return raw;
}

function parseEnv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of splitEnvEntries(content)) {
    if (entry.key) result[entry.key] = envEntryValue(entry);
  }
  return result;
}

function formatEnvValue(key: string, value: string): string {
  if (!/[\s#"'`]/.test(value)) return value;
  const quote = ENV_QUOTES.find((q) => !value.includes(q));
  if (!quote) {
    throw new Error(`${key} contains ", ' and \` together, which a .env file can't hold`);
  }
  return `${quote}${value}${quote}`;
}

function setEnvVar(content: string, key: string, value: string): string {
  const eol = eolOf(content);
  const assignment = `${key}=${formatEnvValue(key, value.replace(/\r\n/g, '\n'))}`.split('\n');
  let updated = false;
  const lines = splitEnvEntries(content).flatMap((entry) => {
    if (entry.key !== key) return entry.lines;
    updated = true;
    const exported = /^\s*export\s/.test(entry.lines[0]);
    return exported ? [`export ${assignment[0]}`, ...assignment.slice(1)] : assignment;
  });
  if (!updated) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push(...assignment);
  }
  return lines.join(eol).trim() + eol;
}

function removeEnvVar(content: string, key: string): string {
  const eol = eolOf(content);
  const lines = splitEnvEntries(content).flatMap((entry) => (entry.key === key ? [] : entry.lines));
  return lines.join(eol).trim() + eol;
}

/** A parsed JSON value as display text: strings as-is, everything else as JSON. */
const displayValue = (value: unknown): string =>
  typeof value === 'string' ? value : (JSON.stringify(value) ?? '');

/**
 * Universal parser supporting:
 * 1. Dotenv (.env, .env.development, .env.local, etc.)
 * 2. JSON (Azure Functions local.settings.json, config.json, etc.)
 */
export function parseVariablesFromFile(content: string, filePath: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!content || !content.trim()) return result;

  if (fileKind(filePath) !== 'json') return parseEnv(content);

  const data = parseJson(content);
  if (!isPlainObject(data)) return result;
  // Azure Functions local.settings.json convention
  const values = isPlainObject(data.Values) ? data.Values : data;
  for (const [k, v] of Object.entries(values)) {
    result[k] = displayValue(v);
  }
  if (values !== data && data.IsEncrypted !== undefined) {
    result['IsEncrypted'] = displayValue(data.IsEncrypted);
  }
  return result;
}

/**
 * Compare local and remote files and return unified secret list with diff status
 */
export function buildSecretList(
  localContent: string,
  remoteContent: string,
  filePath: string,
): ParsedSecret[] {
  const localMap = parseVariablesFromFile(localContent, filePath);
  const remoteMap = parseVariablesFromFile(remoteContent, filePath);

  const allKeys = Array.from(new Set([...Object.keys(localMap), ...Object.keys(remoteMap)])).sort();

  return allKeys.map((key) => {
    const hasLocal = Object.hasOwn(localMap, key);
    const hasRemote = Object.hasOwn(remoteMap, key);

    let status: ParsedSecret['status'] = 'IN_SYNC';
    if (hasLocal && !hasRemote) {
      status = 'LOCAL_ONLY';
    } else if (!hasLocal && hasRemote) {
      status = 'REMOTE_ONLY';
    } else if (localMap[key] !== remoteMap[key]) {
      status = 'DIFFERS';
    }

    return {
      key,
      localValue: localMap[key],
      remoteValue: remoteMap[key],
      status,
      sourceFile: filePath,
    };
  });
}

/**
 * Add or update a variable inside raw file content.
 * Throws for JSON files that don't parse, rather than replacing their content.
 */
export function setVariableInContent(
  content: string,
  filePath: string,
  key: string,
  value: string,
): string {
  if (fileKind(filePath) !== 'json') {
    // `A=B` or `#A` would be written as a different key or a comment
    if (!isValidEnvKey(key)) {
      throw new Error(
        `"${key}" isn't a valid variable name: use letters, digits, _ . or -, not starting with a digit`,
      );
    }
    return setEnvVar(content, key, value);
  }
  if (!key) throw new Error('Variable name is empty');

  const data = parseJsonObject(content, filePath);
  if (isPlainObject(data.Values)) {
    data.Values[key] = value;
  } else if (key === 'IsEncrypted') {
    data.IsEncrypted = value === 'true';
  } else {
    data[key] = value;
  }
  return JSON.stringify(data, null, 2) + eolOf(content);
}

/**
 * Remove a variable from raw file content
 */
export function removeVariableFromContent(content: string, filePath: string, key: string): string {
  if (fileKind(filePath) !== 'json') return removeEnvVar(content, key);

  const data = parseJsonObject(content, filePath);
  if (isPlainObject(data.Values)) delete data.Values[key];
  delete data[key];
  return JSON.stringify(data, null, 2) + eolOf(content);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

type Resolutions = Record<string, SecretResolution>;

function merge3(
  base: unknown,
  local: unknown,
  remote: unknown,
  keyPath: string,
  conflicts: string[],
  resolutions: Resolutions,
): unknown {
  if (same(local, remote) || same(remote, base)) return local;
  if (same(local, base)) return remote;
  if (isPlainObject(local) && isPlainObject(remote)) {
    const b = isPlainObject(base) ? base : {};
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      const value = merge3(
        b[key],
        local[key],
        remote[key],
        keyPath ? `${keyPath}.${key}` : key,
        conflicts,
        resolutions,
      );
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  const path = keyPath || '(whole file)';
  // The user already picked a side for this key
  if (Object.hasOwn(resolutions, path)) return resolutions[path] === 'local' ? local : remote;
  conflicts.push(path);
  return local;
}

/**
 * 3-way merge of a tracked file. `base` is the content both sides last agreed on
 * (null when this machine has never synced the file, so additions win and changed values conflict).
 * Keys deleted on one side and untouched on the other are deleted. `resolutions` settles conflicting
 * keys (by the names this returns in `conflicts`); everything else still merges from both sides.
 */
export function mergeSecretContent(
  base: string | null,
  local: string,
  remote: string,
  filePath: string,
  resolutions: Resolutions = {},
): { content: string } | { conflicts: string[] } {
  if (local === remote) return { content: local };
  if (base !== null && local === base) return { content: remote };
  if (base !== null && remote === base) return { content: local };

  const kind = fileKind(filePath);
  const conflicts: string[] = [];

  if (kind === 'json') {
    const l = parseJson(local);
    const r = parseJson(remote);
    if (!isPlainObject(l) || !isPlainObject(r)) return { conflicts: ['(file is not valid JSON)'] };
    const merged = merge3(base === null ? {} : parseJson(base), l, r, '', conflicts, resolutions);
    return conflicts.length
      ? { conflicts }
      : { content: JSON.stringify(merged, null, 2) + eolOf(local) };
  }

  if (kind === 'env') {
    const l = parseEnv(local);
    const merged = merge3(
      base === null ? {} : parseEnv(base),
      l,
      parseEnv(remote),
      '',
      conflicts,
      resolutions,
    ) as Record<string, string>;
    if (conflicts.length) return { conflicts };
    let content = local;
    for (const key of Object.keys(l)) {
      if (!Object.hasOwn(merged, key)) content = removeEnvVar(content, key);
    }
    for (const [key, value] of Object.entries(merged)) {
      if (l[key] !== value) content = setEnvVar(content, key, value);
    }
    return { content };
  }

  // Unknown format: can't merge by key, so both-sides-changed is a whole-file conflict
  return { conflicts: ['(whole file)'] };
}

/** A value inside parsed JSON at a merge key path (`Values.API_KEY`), as display text. */
function valueAtPath(data: unknown, keyPath: string): string | undefined {
  let current = data;
  for (const part of keyPath.split('.')) {
    if (!isPlainObject(current) || !Object.hasOwn(current, part)) return undefined;
    current = current[part];
  }
  return displayValue(current);
}

/**
 * Each side's value for the keys mergeSecretContent reported as conflicting, so the user can choose.
 * Whole-file conflicts (`(whole file)`, invalid JSON) have no per-key values and are left out.
 */
export function describeSecretConflicts(
  local: string,
  remote: string,
  filePath: string,
  keys: string[],
): SecretConflict[] {
  const perKey = keys.filter((k) => !k.startsWith('('));
  if (fileKind(filePath) === 'json') {
    const l = parseJson(local);
    const r = parseJson(remote);
    return perKey.map((key) => ({
      key,
      local: valueAtPath(l, key),
      remote: valueAtPath(r, key),
    }));
  }
  const l = parseEnv(local);
  const r = parseEnv(remote);
  return perKey.map((key) => ({
    key,
    local: Object.hasOwn(l, key) ? l[key] : undefined,
    remote: Object.hasOwn(r, key) ? r[key] : undefined,
  }));
}
