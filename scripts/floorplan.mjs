// Regenerate this project's floorplan and publish it to the team share, where Hangar's
// Overview page opens it from.
//
//   npm run floorplan                 refresh, build, export, publish
//   npm run floorplan -- --dry-run    do everything except write to the share
//   npm run floorplan -- --force      publish even when files still lack descriptions
//
// Everything here is mechanical (scan, build, export). Describing new files is the one step that
// needs an AI: when refresh reports undescribed files this stops and says so, so the share never
// gets a half-described map. Run `/floorplan` in Claude Code, then run this again.
//
// The map's source of truth is floorplan/architecture.json and floorplan/descriptions/. The skill
// ignores the whole floorplan/ folder, so commit those once with:
//   git add -f floorplan/architecture.json floorplan/descriptions
// Git keeps tracking them after that, so teammates regenerate from the same source.
//
// Share location comes from Hangar's own config (%APPDATA%\Hangar\config.json, or
// HANGAR_USER_DATA) plus `remoteFolder` from .hangar.json, matching the app's own resolution.
// FLOORPLAN_SKILL points at the floorplan skill folder when it isn't in a default location.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SHARE_SUBFOLDER = 'floorplan';
const PAGE_FILE = 'index.html';
const META_FILE = 'floorplan.meta.json';
/** `refresh.mjs` NEXT codes that mean the map isn't ready to publish. */
const BLOCKING = {
  fix_build: 'the map failed to build (see errors above)',
  assign_new_files: 'new files are not placed in architecture.json yet',
  describe: 'some files or routes have no description yet',
};

const fail = (message) => {
  console.error(`✗ ${message}`);
  process.exit(1);
};

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const force = args.has('--force');

const git = (cwd, ...gitArgs) => {
  try {
    return execFileSync('git', gitArgs, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
};

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/** Same rule as the app's isSafeFolderName: one plain folder name, no leading dot. */
function isSafeFolderName(name) {
  return (
    typeof name === 'string' &&
    name.trim() === name &&
    name.length > 0 &&
    !name.startsWith('.') &&
    !name.endsWith('.') &&
    !/[\\/:*?"<>|]/.test(name) &&
    [...name].every((c) => c.charCodeAt(0) >= 32)
  );
}

function findSkill() {
  const home = os.homedir();
  const candidates = [
    process.env.FLOORPLAN_SKILL,
    path.join(home, '.claude', 'skills', 'floorplan'),
    path.join(home, '.gemini', 'config', 'skills', 'floorplan'),
    path.join(home, '.gemini', 'antigravity-cli', 'skills', 'floorplan'),
  ].filter(Boolean);
  const found = candidates.find((dir) => fs.existsSync(path.join(dir, 'scripts', 'refresh.mjs')));
  if (!found) {
    fail(
      `Floorplan skill not found. Looked in:\n  ${candidates.join('\n  ')}\nSet FLOORPLAN_SKILL to its folder.`,
    );
  }
  return found;
}

function userDataDir() {
  if (process.env.HANGAR_USER_DATA) return path.resolve(process.env.HANGAR_USER_DATA);
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Hangar');
}

/** Where on the share this repo's folder is: share root from Hangar's config, folder from the manifest or registry. */
function resolveShareFolder(root) {
  const config = readJson(path.join(userDataDir(), 'config.json'));
  const shareRoot = config?.globalNetworkRoot;
  if (!shareRoot || !path.isAbsolute(shareRoot)) {
    fail('No network share is set on this machine. Open Hangar → Settings and choose one.');
  }
  if (!fs.existsSync(shareRoot)) fail(`Network share is not reachable: ${shareRoot}`);

  const manifest = readJson(path.join(root, '.hangar.json'));
  const here = path.resolve(root).toLowerCase();
  const registered = config.projects?.find(
    (p) => p.localPath && path.resolve(p.localPath).toLowerCase() === here,
  );
  const folder =
    manifest?.remoteFolder || registered?.remoteFolder || registered?.id || manifest?.projectId;
  if (!folder) {
    fail(
      'This repo is not a registered Hangar project (no .hangar.json, not in Hangar). Add it in Hangar first.',
    );
  }
  if (!isSafeFolderName(folder)) fail(`Invalid share folder name "${folder}"`);
  const projectDir = path.join(shareRoot, folder);
  if (!fs.existsSync(projectDir)) {
    fail(
      `Project folder not found on the share: ${projectDir}. Sync the project once from Hangar first.`,
    );
  }
  return projectDir;
}

/** Write via a temp file in the same folder so a reader never opens a half-written page. */
function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

const runNode = (script, scriptArgs, cwd) =>
  execFileSync(process.execPath, [script, ...scriptArgs], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  });

const root = git(process.cwd(), 'rev-parse', '--show-toplevel') ?? process.cwd();
const mapDir = path.join(root, 'floorplan');
if (!fs.existsSync(path.join(mapDir, 'architecture.json'))) {
  fail(
    'No floorplan here yet. Run /floorplan in Claude Code once to create it, then use this command to republish.',
  );
}

const skill = findSkill();
const shareDir = dryRun ? null : resolveShareFolder(root);

/** Run a skill script that reports as JSON, failing with its own output when it can't. */
function runSkill(name, scriptArgs) {
  try {
    return JSON.parse(runNode(path.join(skill, 'scripts', name), scriptArgs, root));
  } catch (err) {
    return fail(`${name} failed: ${err.stdout ? String(err.stdout).slice(0, 2000) : err.message}`);
  }
}

/** A fresh clone has only the committed source (no graph.json), so there is nothing to refresh. */
function buildFromSource() {
  runSkill('scan.mjs', [root, '--json']);
  const build = runSkill('build.mjs', [root, '--json']);
  const next = [];
  if (build.files?.unassigned > 0) {
    next.push({ code: 'assign_new_files', text: 'Add them in architecture.json.' });
  }
  if (!build.descriptions?.complete) {
    next.push({ code: 'describe', text: 'Run describe.mjs to list them.' });
  }
  return { ok: build.ok !== false, errors: build.errors ?? [], next, build };
}

console.log('Refreshing the floorplan…');
const refresh = fs.existsSync(path.join(mapDir, 'graph.json'))
  ? runSkill('refresh.mjs', [root, '--json', '--unattended'])
  : buildFromSource();

const blockers = (refresh.next ?? []).filter((item) => item.code in BLOCKING);
if (!refresh.ok || blockers.length) {
  for (const error of refresh.errors ?? []) console.error(`  ${error}`);
  for (const item of blockers) console.error(`  - ${BLOCKING[item.code]}: ${item.text}`);
  if (!force || !refresh.ok) {
    fail(
      refresh.ok
        ? 'Not publishing a half-described map. Run /floorplan in Claude Code to fill in the gaps, or pass --force.'
        : 'The map did not build.',
    );
  }
  console.warn('! --force: publishing despite the gaps above.');
}

const exportFile = path.join(os.tmpdir(), `hangar-floorplan-${process.pid}.html`);
try {
  runNode(path.join(mapDir, 'serve.mjs'), ['--export', exportFile], root);
  const html = fs.readFileSync(exportFile);

  const meta = {
    generatedAt: new Date().toISOString(),
    generatedBy: process.env.USERNAME || process.env.USER || 'developer',
    commit: git(root, 'rev-parse', '--short', 'HEAD') ?? undefined,
    dirty: Boolean(git(root, 'status', '--porcelain', '--untracked-files=no')),
    files: refresh.build?.files?.total,
  };

  if (dryRun) {
    console.log(
      `✓ Dry run: exported ${Math.round(html.length / 1024)} KB, nothing written to the share.`,
    );
  } else {
    const targetDir = path.join(shareDir, SHARE_SUBFOLDER);
    fs.mkdirSync(targetDir, { recursive: true });
    writeAtomic(path.join(targetDir, PAGE_FILE), html);
    writeAtomic(path.join(targetDir, META_FILE), JSON.stringify(meta, null, 2) + '\n');
    console.log(`✓ Published to ${path.join(targetDir, PAGE_FILE)}`);
  }
} finally {
  fs.rmSync(exportFile, { force: true });
}
