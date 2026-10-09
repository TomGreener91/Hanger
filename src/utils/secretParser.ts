// Shared by the renderer (display/editing) and the Electron main process (sync merging).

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

function parseEnv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const key = envLineKey(line);
    if (!key) continue;
    const trimmed = line.trim();
    let val = trimmed.slice(trimmed.indexOf('=') + 1).trim();
    if (
      val.length >= 2 &&
      ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

function formatEnvValue(value: string): string {
  if (!/[\s#"']/.test(value)) return value;
  if (!value.includes('"')) return `"${value}"`;
  if (!value.includes("'")) return `'${value}'`;
  return value;
}

function setEnvVar(content: string, key: string, value: string): string {
  const eol = eolOf(content);
  const line = `${key}=${formatEnvValue(value)}`;
  let updated = false;
  const lines = (content || '').split(/\r?\n/).map((l) => {
    if (envLineKey(l) !== key) return l;
    updated = true;
    return line;
  });
  if (!updated) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push(line);
  }
  return lines.join(eol).trim() + eol;
}

function removeEnvVar(content: string, key: string): string {
  const eol = eolOf(content);
  const lines = (content || '').split(/\r?\n/).filter((l) => envLineKey(l) !== key);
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
  if (fileKind(filePath) !== 'json') return setEnvVar(content, key, value);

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

function merge3(
  base: unknown,
  local: unknown,
  remote: unknown,
  keyPath: string,
  conflicts: string[],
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
      );
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  conflicts.push(keyPath || '(whole file)');
  return local;
}

/**
 * 3-way merge of a tracked file. `base` is the content both sides last agreed on
 * (null when this machine has never synced the file, so additions win and changed values conflict).
 * Keys deleted on one side and untouched on the other are deleted.
 */
export function mergeSecretContent(
  base: string | null,
  local: string,
  remote: string,
  filePath: string,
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
    const merged = merge3(base === null ? {} : parseJson(base), l, r, '', conflicts);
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
