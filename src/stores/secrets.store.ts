import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { FileSyncItem, SyncDirection } from '@/types';
import { portalService } from '@/services/portal.service';
import { useNoticeStore } from './notice.store';

export interface OpenDiff {
  filePath: string;
  localContent: string;
  remoteContent: string;
}

/** Tracked secret files for the open project, plus sync actions and the diff dialog. */
export const useSecretsStore = defineStore('secrets', () => {
  const projectId = ref<string | null>(null);
  const files = ref<FileSyncItem[]>([]);
  const isLoading = ref(false);
  const isSyncing = ref(false);
  const diff = ref<OpenDiff | null>(null);

  /** Rescan a project's tracked files (switching project clears the previous list first). */
  async function refresh(targetProjectId = projectId.value) {
    if (!targetProjectId) return;
    if (targetProjectId !== projectId.value) {
      projectId.value = targetProjectId;
      files.value = [];
    }
    isLoading.value = true;
    try {
      const res = await portalService.scanProject(targetProjectId);
      // Ignore a slow scan that finishes after the user switched projects
      if (targetProjectId === projectId.value) files.value = res.files;
    } catch (err) {
      useNoticeStore().showError(err, 'Could not scan project files');
    } finally {
      isLoading.value = false;
    }
  }

  /** Load local vs server content for the diff dialog. */
  async function openDiff(filePath: string) {
    if (!projectId.value) return;
    isLoading.value = true;
    try {
      const res = await portalService.getFileDiff(projectId.value, filePath);
      diff.value = { filePath, ...res };
    } catch (err) {
      useNoticeStore().showError(err, `Could not load diff for ${filePath}`);
    } finally {
      isLoading.value = false;
    }
  }

  /** Close the diff dialog. */
  function closeDiff() {
    diff.value = null;
  }

  /** Sync one file; a merge conflict opens its diff so the user can pick Pull or Push. */
  async function syncFile(filePath: string, direction: SyncDirection) {
    if (!projectId.value) return;
    const notice = useNoticeStore();
    isSyncing.value = true;
    try {
      const res = await portalService.syncFile(projectId.value, filePath, direction);
      if (res.conflict) {
        notice.showInfo(
          `${filePath}: both sides changed ${res.conflictingKeys?.join(', ') || 'this file'}. Pick Pull or Push.`,
        );
        await openDiff(filePath);
        return;
      }
      if (res.success) closeDiff();
      else notice.showError(res.error ?? 'Unknown error', `Could not sync ${filePath}`);
      await refresh();
    } catch (err) {
      notice.showError(err, `Could not sync ${filePath}`);
    } finally {
      isSyncing.value = false;
    }
  }

  /** Sync every tracked file, reporting failures and opening the first conflict. */
  async function syncAll(direction: SyncDirection) {
    if (!projectId.value) return;
    const notice = useNoticeStore();
    isSyncing.value = true;
    try {
      const res = await portalService.syncAll(projectId.value, direction);
      await refresh();
      const problems = [
        ...res.errors.map((e) => `${e.path}: ${e.error}`),
        ...(res.conflicts.length ? [`both sides changed ${res.conflicts.join(', ')}`] : []),
      ].join('; ');
      if (res.errors.length) notice.showError(problems, 'Sync All');
      else if (res.conflicts.length) {
        notice.showInfo(`Sync All: ${problems}. Resolve each from its diff.`);
      }
      if (res.conflicts.length) await openDiff(res.conflicts[0]);
    } catch (err) {
      notice.showError(err, 'Sync All failed');
    } finally {
      isSyncing.value = false;
    }
  }

  return {
    projectId,
    files,
    isLoading,
    isSyncing,
    diff,
    refresh,
    openDiff,
    closeDiff,
    syncFile,
    syncAll,
  };
});
