import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { FileSyncItem } from '@/types';
import { portalService } from '@/services/portal.service';
import type { ProjectSyncSummary } from '@/utils/projectHealth';
import { isLinkedProject, summariseFiles } from '@/utils/projectHealth';
import { useConfigStore } from './config.store';
import { useNoticeStore } from './notice.store';

/**
 * Sync state of every linked project, for the sidebar dots and the Projects page. Scans run on demand
 * (startup, Check All, or after a sync) rather than on focus, so the share isn't scanned per alt-tab.
 */
export const useProjectStatusStore = defineStore('projectStatus', () => {
  const summaries = ref<Record<string, ProjectSyncSummary>>({});
  const checkingIds = ref<string[]>([]);
  const isBulkRunning = ref(false);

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

  /** Scan one linked project; a failure is kept on the summary rather than raised as a notice. */
  async function check(projectId: string) {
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
          checkedAt: new Date().toISOString(),
          error: err instanceof Error ? err.message : String(err),
        },
      };
    } finally {
      checkingIds.value = checkingIds.value.filter((id) => id !== projectId);
    }
  }

  /** Scan the given projects (default: every linked one) one at a time, to go easy on the share. */
  async function checkAll(projectIds?: string[]) {
    const configStore = useConfigStore();
    const ids =
      projectIds ?? configStore.projects.filter(isLinkedProject).map((project) => project.id);
    isBulkRunning.value = true;
    try {
      for (const id of ids) await check(id);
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
          failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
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
    check,
    checkAll,
    syncProjects,
  };
});
