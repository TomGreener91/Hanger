// Regenerate this project's floorplan and export it to floorplan/map.html, which is committed and
// is what Hangar's Overview page opens. Works from inside any repo that has a floorplan.
//
//   npm run floorplan              refresh, build, export
//   npm run floorplan -- --force   export even when files still lack descriptions
//
// Everything here is mechanical. Describing new files is the one step that needs an AI: when some
// are undescribed this stops and says so. Run `/floorplan` in Claude Code, then run it again.
//
// The skill ignores the whole floorplan/ folder, so always add the committed parts with -f:
//   git add -f floorplan/map.html floorplan/architecture.json floorplan/descriptions
// FLOORPLAN_SKILL points at the floorplan skill folder when it isn't in a default location.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUTPUT = 'floorplan/map.html';
/** NEXT codes that mean the map isn't ready to export. */
const BLOCKING = {
  fix_build: 'the map failed to build (see errors above)',
  assign_new_files: 'new files are not placed in architecture.json yet',
  describe: 'some files or routes have no description yet',
};

const fail = (message) => {
  console.error(`✗ ${message}`);
  process.exit(1);
};

const force = process.argv.includes('--force');

const git = (cwd, ...args) => {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
};

/** Where `claude plugin install` put the plugin; its folder name carries the version. */
function claudePluginSkill(home) {
  try {
    const file = path.join(home, '.claude', 'plugins', 'installed_plugins.json');
    const installs = JSON.parse(fs.readFileSync(file, 'utf8')).plugins['floorplan@floorplan'];
    return path.join(installs[0].installPath, 'skills', 'floorplan');
  } catch {
    return null;
  }
}

function findSkill() {
  const home = os.homedir();
  const candidates = [
    process.env.FLOORPLAN_SKILL,
    path.join(home, '.claude', 'skills', 'floorplan'),
    path.join(home, '.gemini', 'config', 'skills', 'floorplan'),
    path.join(home, '.gemini', 'antigravity-cli', 'skills', 'floorplan'),
    claudePluginSkill(home),
    path.join(home, '.gemini', 'config', 'plugins', 'floorplan', 'skills', 'floorplan'),
  ].filter(Boolean);
  const found = candidates.find((dir) => fs.existsSync(path.join(dir, 'scripts', 'refresh.mjs')));
  if (!found) {
    fail(
      `Floorplan skill not found. Looked in:\n  ${candidates.join('\n  ')}\nSet FLOORPLAN_SKILL to its folder.`,
    );
  }
  // Skill scripts run from the repo root, so a relative FLOORPLAN_SKILL must be pinned here
  return path.resolve(found);
}

const root = git(process.cwd(), 'rev-parse', '--show-toplevel') ?? process.cwd();
const mapDir = path.join(root, 'floorplan');
if (!fs.existsSync(path.join(mapDir, 'architecture.json'))) {
  fail('No floorplan here yet. Run /floorplan in Claude Code once to create it.');
}
const skill = findSkill();

const runNode = (script, args) =>
  execFileSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  });

/** Run a skill script that reports as JSON, failing with its own output when it can't. */
function runSkill(name, args) {
  try {
    return JSON.parse(runNode(path.join(skill, 'scripts', name), args));
  } catch (err) {
    return fail(`${name} failed: ${err.stdout ? String(err.stdout).slice(0, 2000) : err.message}`);
  }
}

/** A fresh clone has no graph.json (only the committed parts), so there is nothing to refresh. */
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
  return { ok: build.ok !== false, errors: build.errors ?? [], next };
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
        ? 'Not exporting a half-described map. Run /floorplan in Claude Code to fill in the gaps, or pass --force.'
        : 'The map did not build.',
    );
  }
  console.warn('! --force: exporting despite the gaps above.');
}

runNode(path.join(mapDir, 'serve.mjs'), ['--export', path.join(root, OUTPUT)]);
console.log(`✓ Wrote ${OUTPUT}`);
// -f every time: the folder ignores itself, so a new descriptions file would otherwise be left out
console.log(`Commit with: git add -f ${OUTPUT} floorplan/architecture.json floorplan/descriptions`);
