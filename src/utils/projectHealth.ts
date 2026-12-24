import { friendlyError } from './friendlyError';
import type { FileSyncItem, ProjectEntry } from '@/types';

/**
 * One project's overall sync state, worst first: a failed check or a share file that can't be read,
 * a file changed on both sides, local changes to push,
 * server changes to pull, everything in sync. `unchecked` until a scan has run on this machine.
 */
export type ProjectHealth = 'error' | 'conflict' | 'push' | 'pull' | 'in-sync' | 'unchecked';

export interface ProjectSyncSummary {
  health: ProjectHealth;
  fileCount: number;
  /** Files that differ from the server, conflicts included. */
  outOfSync: number;
  conflicts: number;
  /** Files on the share that couldn't be read; not part of `outOfSync`, as syncing can't fix them. */
  unreadable: number;
  checkedAt: string;
  error?: string;
}

export const isLinkedProject = (project: ProjectEntry) =>
  !!project.localPath && !project.isRemoteOnly;

/** Reduce a scan to one summary; the worst file decides the project's health. */
export function summariseFiles(files: FileSyncItem[]): ProjectSyncSummary {
  const unreadable = files.filter((f) => f.status === 'UNREADABLE').length;
  const conflicts = files.filter((f) => f.status === 'CONFLICT').length;
  const push = files.filter((f) => f.status === 'LOCAL_AHEAD' || f.status === 'LOCAL_ONLY').length;
  const pull = files.filter(
    (f) => f.status === 'REMOTE_AHEAD' || f.status === 'REMOTE_ONLY',
  ).length;
  let health: ProjectHealth = 'in-sync';
  if (unreadable) health = 'error';
  else if (conflicts) health = 'conflict';
  else if (push) health = 'push';
  else if (pull) health = 'pull';
  return {
    health,
    fileCount: files.length,
    outOfSync: conflicts + push + pull,
    conflicts,
    unreadable,
    checkedAt: new Date().toISOString(),
  };
}

/** What the Secrets indicator should show; `none` means in sync, so nothing is drawn. */
export type SecretsSignal = 'none' | 'sync' | 'conflict' | 'error' | 'remote' | 'unchecked';

export interface HealthBadge {
  signal: SecretsSignal;
  /** Text colour for the indicator icon and its count. */
  toneClass: string;
  /** Files out of sync (conflicts included), or unreadable ones on an error; shown beside the icon. */
  count: number;
  /** Short text label; status is never shown by colour alone. */
  label: string;
  /** Longer explanation for a tooltip. */
  title: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Secrets indicator for a project, following DESIGN.md's status vocabulary: nothing when in sync,
 * indigo when there is something to push or pull, amber when a file changed on both sides, red when
 * the check failed, and a cloud for a team project not cloned here.
 */
export function healthBadge(
  project: ProjectEntry,
  summary: ProjectSyncSummary | null,
): HealthBadge {
  const quiet = 'text-text-subtle';
  if (!isLinkedProject(project)) {
    return {
      signal: 'remote',
      toneClass: quiet,
      count: 0,
      label: 'Not cloned here',
      title: 'Team project on the share; clone or link it to sync secrets',
    };
  }
  if (!summary || summary.health === 'unchecked') {
    return {
      signal: 'unchecked',
      toneClass: quiet,
      count: 0,
      label: 'Not checked',
      title: 'Sync status not checked yet',
    };
  }
  switch (summary.health) {
    case 'error':
      if (summary.unreadable) {
        return {
          signal: 'error',
          toneClass: 'text-danger',
          count: summary.unreadable,
          label: `${summary.unreadable} unreadable`,
          title: `${plural(summary.unreadable, 'file')} on the share can't be read; open Secrets for what to do`,
        };
      }
      return {
        signal: 'error',
        toneClass: 'text-danger',
        count: 0,
        label: 'Check failed',
        title: friendlyError(summary.error ?? 'Could not scan this project'),
      };
    case 'conflict':
      return {
        signal: 'conflict',
        toneClass: 'text-warning',
        count: summary.outOfSync,
        label: `${summary.conflicts} both changed`,
        title: `${plural(summary.conflicts, 'file')} changed on both sides; open Secrets to choose values`,
      };
    case 'push':
    case 'pull':
      return {
        signal: 'sync',
        toneClass: 'text-primary-fg',
        count: summary.outOfSync,
        label: `${summary.outOfSync} to sync`,
        title: `${plural(summary.outOfSync, 'secret file')} to sync, with ${
          summary.health === 'push' ? 'local changes to push' : 'server changes to pull'
        }`,
      };
    default:
      return {
        signal: 'none',
        toneClass: quiet,
        count: 0,
        label: 'In sync',
        title: `${plural(summary.fileCount, 'tracked file')}, all in sync`,
      };
  }
}
