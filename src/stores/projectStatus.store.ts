import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { FileSyncItem, GitStatus } from '@/types';
import { portalService } from '@/services/portal.service';
import { logger } from '@/utils/logger';
import type { ProjectSyncSummary } from '@/utils/projectHealth';
import { isLinkedProject, summariseFiles } from '@/utils/projectHealth';
import { useConfigStore } from './config.store';
import { readableMessage, useNoticeStore } from './notice.store';

/** Git scans run locally, so a few can run at once; the share scan stays one at a time. */
const GIT_SCAN_CONCURRENCY = 4;

/**
 * Sync and git state of every linked project, for the sidebar and the Projects page. Scans run on
 * demand (startup, Check All, after a sync) rather than on focus, so the share isn't scanned per
 * alt-tab; only the open project's git status refreshes on focus.
 */
export const useProjectStatusStore = defineStore('projectStatus', () => {
  const summaries = ref<Record<string, ProjectSyncSummary>>({});
  const checkingIds = ref<string[]>([]);
  const isBulkRunning = ref(false);
  const gitStatuses = ref<Record<string, GitStatus>>({});

  const isChecking = (projectId: string) => checkingIds.value.includes(projectId);

  function summaryFor(projectId: string): ProjectSyncSummary | null {
    return summaries.value[projectId] ?? null;
  }

  /** Linked projects whose last scan found something to push, pull or resolve. */
  const needsSyncCount = computed(
    () => Object.values(summaries.value).filter((s) => s.outOfSync > 0).length,
  );

  /** Record a scan made elsewhere (the Secrets tab), so the sidebar matches what that tab shows. */
  function recordScan(projectId: string, files: FileSyncItem[]) {
    summaries.value = { ...summaries.value, [projectId]: summariseFiles(files) };
  }

  function gitStatusFor(projectId: string): GitStatus | null {
    return gitStatuses.value[projectId] ?? null;
  }

  /** Record a git status read elsewhere (the Git tab), so the sidebar matches it. */
  function recordGit(projectId: string, status: GitStatus) {
    gitStatuses.value = { ...gitStatuses.value, [projectId]: status };
  }

  /** Read one clone's git status; failures (no git, not a repo) just leave no indicator. */
  async function checkGit(projectId: string) {
    const project = useConfigStore().findProject(projectId);
    if (!project || !isLinkedProject(project)) return;
    try {
      recordGit(projectId, await portalService.getGitStatus(project.localPath));
    } catch {
      const { [projectId]: _dropped, ...rest } = gitStatuses.value;
      gitStatuses.value = rest;
    }
  }

  /** Git status for many clones, a few at a time. */
  async function checkAllGit(projectIds: string[]) {
    const queue = [...projectIds];
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) await checkGit(id);
    };
    await Promise.all(Array.from({ length: GIT_SCAN_CONCURRENCY }, worker));
  }

  /** Scan one linked project's secrets and git; a failure is kept on the summary, not raised. */
  async function check(projectId: string) {
    await Promise.all([checkSecrets(projectId), checkGit(projectId)]);
  }

  async function checkSecrets(projectId: string) {
    if (isChecking(projectId)) return;
    checkingIds.value = [...checkingIds.value, projectId];
    try {
      const res = await portalService.scanProject(projectId);
      recordScan(projectId, res.files);
    } catch (err) {
      summaries.value = {
        ...summaries.value,
        [projectId]: {
          health: 'error',
          fileCount: 0,
          outOfSync: 0,
          conflicts: 0,
          unreadable: 0,
          checkedAt: new Date().toISOString(),
          error: err instanceof Error ? err.message : String(err),
        },
      };
    } finally {
      checkingIds.value = checkingIds.value.filter((id) => id !== projectId);
    }
  }

  /**
   * Check the given projects (default: every linked one). Share scans go one at a time to go easy
   * on the share, while the local git scans run alongside them.
   */
  async function checkAll(projectIds?: string[]) {
    const configStore = useConfigStore();
    const ids =
      projectIds ?? configStore.projects.filter(isLinkedProject).map((project) => project.id);
    isBulkRunning.value = true;
    try {
      await Promise.all([
        (async () => {
          for (const id of ids) await checkSecrets(id);
        })(),
        checkAllGit(ids),
      ]);
    } finally {
      isBulkRunning.value = false;
    }
  }

  /**
   * Sync every file of each project both ways. Conflicts are not walked through here (that needs the
   * project's diff dialog), so they are counted and the user is pointed at the project to resolve them.
   */
  async function syncProjects(projectIds: string[]) {
    const configStore = useConfigStore();
    const notice = useNoticeStore();
    const conflicted: string[] = [];
    const failed: string[] = [];
    isBulkRunning.value = true;
    try {
      for (const id of projectIds) {
        const name = configStore.findProject(id)?.name ?? id;
        try {
          const res = await portalService.syncAll(id, 'sync');
          if (res.conflicts.length) conflicted.push(`${name} (${res.conflicts.length})`);
          if (res.errors.length)
            failed.push(`${name}: ${res.errors.map((e) => e.path).join(', ')}`);
        } catch (err) {
          logger.error(name, err);
          failed.push(`${name}: ${readableMessage(err)}`);
        }
        await check(id);
      }
    } finally {
      isBulkRunning.value = false;
    }

    if (failed.length) notice.showError(failed.join('; '), 'Some projects could not be synced');
    else if (conflicted.length) {
      notice.showInfo(
        `Both sides changed files in ${conflicted.join(', ')}. Open the project's Secrets tab to choose which values to keep.`,
      );
    } else {
      notice.showInfo(
        `Synced ${projectIds.length} ${projectIds.length === 1 ? 'project' : 'projects'}.`,
      );
    }
  }

  return {
    summaries,
    isBulkRunning,
    needsSyncCount,
    isChecking,
    summaryFor,
    recordScan,
    gitStatuses,
    gitStatusFor,
    recordGit,
    checkGit,
    check,
    checkAll,
    syncProjects,
  };
});
