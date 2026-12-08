import type { FileSyncItem, ProjectEntry } from '@/types';

/**
 * One project's overall sync state, worst first: a file changed on both sides, local changes to push,
 * server changes to pull, everything in sync. `unchecked` until a scan has run on this machine.
 */
export type ProjectHealth = 'error' | 'conflict' | 'push' | 'pull' | 'in-sync' | 'unchecked';

export interface ProjectSyncSummary {
  health: ProjectHealth;
  fileCount: number;
  /** Files that differ from the server, conflicts included. */
  outOfSync: number;
  conflicts: number;
  checkedAt: string;
  error?: string;
}

export const isLinkedProject = (project: ProjectEntry) =>
  !!project.localPath && !project.isRemoteOnly;

/** Reduce a scan to one summary; the worst file decides the project's health. */
export function summariseFiles(files: FileSyncItem[]): ProjectSyncSummary {
  const conflicts = files.filter((f) => f.status === 'CONFLICT').length;
  const push = files.filter((f) => f.status === 'LOCAL_AHEAD' || f.status === 'LOCAL_ONLY').length;
  const pull = files.filter(
    (f) => f.status === 'REMOTE_AHEAD' || f.status === 'REMOTE_ONLY',
  ).length;
  let health: ProjectHealth = 'in-sync';
  if (conflicts) health = 'conflict';
  else if (push) health = 'push';
  else if (pull) health = 'pull';
  return {
    health,
    fileCount: files.length,
    outOfSync: conflicts + push + pull,
    conflicts,
    checkedAt: new Date().toISOString(),
  };
}

export interface HealthBadge {
  /** Tailwind classes for the status dot. */
  dotClass: string;
  /** Short text label; status is never shown by colour alone. */
  label: string;
  /** Longer explanation for a tooltip. */
  title: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Dot and label for a project, following DESIGN.md's status vocabulary: green in sync, amber both
 * changed, violet local ahead (push), indigo server ahead (pull), mist not on this machine.
 */
export function healthBadge(
  project: ProjectEntry,
  summary: ProjectSyncSummary | null,
): HealthBadge {
  if (!isLinkedProject(project)) {
    return {
      dotClass: 'bg-text-subtle',
      label: 'Not cloned here',
      title: 'Team project on the share; clone or link it to sync secrets',
    };
  }
  if (!summary || summary.health === 'unchecked') {
    return {
      dotClass: 'border border-text-subtle bg-transparent',
      label: 'Not checked',
      title: 'Sync status not checked yet',
    };
  }
  switch (summary.health) {
    case 'error':
      return {
        dotClass: 'bg-danger',
        label: 'Check failed',
        title: summary.error ?? 'Could not scan this project',
      };
    case 'conflict':
      return {
        dotClass: 'bg-warning',
        label: `${summary.conflicts} both changed`,
        title: `${plural(summary.conflicts, 'file')} changed on both sides; open Secrets to choose values`,
      };
    case 'push':
      return {
        dotClass: 'bg-accent-fg',
        label: `${summary.outOfSync} to sync`,
        title: `${plural(summary.outOfSync, 'file')} out of sync, with local changes to push`,
      };
    case 'pull':
      return {
        dotClass: 'bg-primary-fg',
        label: `${summary.outOfSync} to sync`,
        title: `${plural(summary.outOfSync, 'file')} out of sync, with server changes to pull`,
      };
    default:
      return {
        dotClass: 'bg-success',
        label: 'In sync',
        title: `${plural(summary.fileCount, 'tracked file')}, all in sync`,
      };
  }
}
