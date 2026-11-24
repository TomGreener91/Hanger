import path from 'path';
import { execSync, spawn, type ChildProcess } from 'child_process';
import { readJson } from './files';
import { getProject } from './projects';

type Send = (channel: string, payload: unknown) => void;

const runningScripts = new Map<string, ChildProcess>();
const SAFE_SCRIPT_NAME = /^[\w.:@/+-]+$/;

/** Kill a script and everything it spawned (dev servers, watchers). */
function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${child.pid} /f /t`, { stdio: 'ignore' });
    } else {
      child.kill();
    }
  } catch {
    // Already exited between the check and the kill
  }
}

/** Start `npm run <script>` for a project, streaming output to the renderer. Replaces any running script. */
export async function runScript(projectId: string, scriptName: string, send: Send): Promise<void> {
  const { project } = await getProject(projectId);
  if (!project.localPath || !path.isAbsolute(project.localPath)) {
    throw new Error('Cannot run scripts: project is not cloned locally.');
  }
  const pkg = await readJson<{ scripts?: Record<string, string> }>(
    path.join(project.localPath, 'package.json'),
  );
  if (!pkg?.scripts || !Object.hasOwn(pkg.scripts, scriptName)) {
    throw new Error(`No script "${scriptName}" in package.json`);
  }

  // The name reaches cmd.exe, and package.json comes from the repo, so only plain names are passed through
  if (!SAFE_SCRIPT_NAME.test(scriptName)) {
    throw new Error(
      `Script "${scriptName}" has characters Hangar won't pass to a shell; run it from a terminal`,
    );
  }

  const existing = runningScripts.get(projectId);
  if (existing) killTree(existing);

  // No .env injection: Vite, dotenv, func etc. load their own files with the right per-mode precedence
  const child = spawn(`npm run ${scriptName}`, {
    cwd: project.localPath,
    shell: true,
    env: { ...process.env, FORCE_COLOR: '1' },
  });
  runningScripts.set(projectId, child);

  const output = (data: string, isError: boolean) =>
    send('project:script-output', { projectId, scriptName, data, isError });
  const finish = (code: number | null) => {
    if (runningScripts.get(projectId) !== child) return; // stopped or replaced by a newer run
    runningScripts.delete(projectId);
    send('project:script-exit', { projectId, scriptName, code });
  };

  child.stdout?.on('data', (chunk: Buffer) => output(chunk.toString(), false));
  child.stderr?.on('data', (chunk: Buffer) => output(chunk.toString(), true));
  child.on('error', (err) => {
    output(`${err.message}\n`, true);
    finish(1);
  });
  child.on('close', finish);
}

/** Stop a project's running script; false when nothing was running. */
export function stopScript(projectId: string): boolean {
  const child = runningScripts.get(projectId);
  if (!child) return false;
  runningScripts.delete(projectId);
  killTree(child);
  return true;
}

/** Kill every running script so dev servers don't outlive the app (and keep holding ports). */
export function stopAllScripts(): void {
  for (const child of runningScripts.values()) killTree(child);
  runningScripts.clear();
}
