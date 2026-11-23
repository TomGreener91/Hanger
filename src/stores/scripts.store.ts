import { markRaw, ref } from 'vue';
import { defineStore } from 'pinia';
import { portalService } from '@/services/portal.service';
import { ansiToHtml, isEffectivelyEmpty } from '@/utils/ansi';

export interface TerminalLine {
  id: number;
  html: string;
  raw: string;
  isError: boolean;
  isEmpty: boolean;
}

export interface ScriptSession {
  runningScript: string | null;
  lines: TerminalLine[];
  pendingBuffer: string;
}

const MAX_LINES = 2500;
const TRIMMED_LINES = 2000;
const PORTAL_TAG = '\x1b[35m[PORTAL]\x1b[39m';

/**
 * Running npm scripts and their console output, per project. Lives in a store (not the Scripts view)
 * so output keeps streaming in while the user is on another tab or project.
 */
export const useScriptsStore = defineStore('scripts', () => {
  const sessions = ref<Record<string, ScriptSession>>({});
  let nextLineId = 1;
  let isListening = false;

  /** The session for a project, created on first use. */
  function session(projectId: string): ScriptSession {
    sessions.value[projectId] ??= { runningScript: null, lines: [], pendingBuffer: '' };
    return sessions.value[projectId];
  }

  /** Append one rendered console line, collapsing blank runs and capping memory use. */
  function addLine(projectId: string, raw: string, isError: boolean) {
    const { lines } = session(projectId);
    const isEmpty = isEffectivelyEmpty(raw);
    if (isEmpty && (!lines.length || lines[lines.length - 1].isEmpty)) return;

    // Lines never change once written, so skip deep reactivity on up to 2,500 of them
    lines.push(
      markRaw({
        id: nextLineId++,
        html: isEmpty ? '&nbsp;' : ansiToHtml(raw),
        raw,
        isError,
        isEmpty,
      }),
    );
    if (lines.length > MAX_LINES) lines.splice(0, lines.length - TRIMMED_LINES);
  }

  /** Split a streamed chunk into lines, holding back an unterminated last line. */
  function appendOutput(projectId: string, chunk: string, isError: boolean) {
    const current = session(projectId);
    const parts = (current.pendingBuffer + chunk).split(/\r?\n/);
    current.pendingBuffer = parts.pop() ?? '';
    for (const line of parts) addLine(projectId, line, isError);
  }

  /** Emit any held-back partial line. */
  function flush(projectId: string) {
    const current = session(projectId);
    if (!current.pendingBuffer) return;
    addLine(projectId, current.pendingBuffer, false);
    current.pendingBuffer = '';
  }

  /** Subscribe to main-process script events once for the app's lifetime. */
  function ensureListening() {
    if (isListening) return;
    isListening = true;
    portalService.onScriptOutput(({ projectId, data, isError }) =>
      appendOutput(projectId, data, isError),
    );
    portalService.onScriptExit(({ projectId, scriptName, code }) => {
      flush(projectId);
      session(projectId).runningScript = null;
      const isFailed = (code ?? 0) !== 0;
      const tag = isFailed ? '\x1b[31m[PORTAL]\x1b[39m' : '\x1b[32m[PORTAL]\x1b[39m';
      addLine(projectId, `${tag} Process "${scriptName}" exited with code ${code ?? 0}`, isFailed);
    });
  }

  /** Start an npm script for a project. */
  async function run(projectId: string, scriptName: string) {
    ensureListening();
    session(projectId).runningScript = scriptName;
    addLine(projectId, `${PORTAL_TAG} Started "npm run ${scriptName}"...`, false);
    try {
      await portalService.runScript(projectId, scriptName);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      addLine(projectId, `\x1b[31m[ERROR]\x1b[39m Failed to run ${scriptName}: ${message}`, true);
      session(projectId).runningScript = null;
    }
  }

  /** Stop a project's running script. */
  async function stop(projectId: string) {
    const current = session(projectId);
    const scriptName = current.runningScript;
    if (!scriptName) return;
    try {
      await portalService.stopScript(projectId);
      flush(projectId);
      addLine(projectId, `${PORTAL_TAG} Script "${scriptName}" stopped by user.`, false);
    } finally {
      current.runningScript = null;
    }
  }

  /** Clear a project's console. */
  function clear(projectId: string) {
    const current = session(projectId);
    current.lines = [];
    current.pendingBuffer = '';
  }

  return { sessions, session, ensureListening, run, stop, clear };
});
