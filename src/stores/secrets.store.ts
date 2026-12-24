import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { FileSyncItem, SecretConflict, SecretResolution, SyncDirection } from '@/types';
import { portalService } from '@/services/portal.service';
import { summariseFailures } from '@/utils/friendlyError';
import { logger } from '@/utils/logger';
import { isLockMessage } from '@/utils/shareLock';
import { useEncryptionStore } from './encryption.store';
import { readableMessage, useNoticeStore } from './notice.store';
import { useProjectStatusStore } from './projectStatus.store';

export interface OpenDiff {
  filePath: string;
  localContent: string;
  remoteContent: string;
  /** Variables both sides changed, when the diff was opened by a sync conflict. */
  conflicts?: SecretConflict[];
}

/** Tracked secret files for the open project, plus sync actions and the diff dialog. */
export const useSecretsStore = defineStore('secrets', () => {
  const projectId = ref<string | null>(null);
  const files = ref<FileSyncItem[]>([]);
  /** Something on the share needs attention for this project, though its files could be read. */
  const shareWarning = ref('');
  const isLoading = ref(false);
  const isSyncing = ref(false);
  const diff = ref<OpenDiff | null>(null);
  // Further conflicting files from Sync All, opened one after another as each is resolved
  const conflictQueue = ref<string[]>([]);

  /** Rescan a project's tracked files (switching project clears the previous list first). */
  async function refresh(targetProjectId = projectId.value) {
    if (!targetProjectId) return;
    if (targetProjectId !== projectId.value) {
      projectId.value = targetProjectId;
      files.value = [];
      shareWarning.value = '';
    }
    isLoading.value = true;
    try {
      const res = await portalService.scanProject(targetProjectId);
      // Ignore a slow scan that finishes after the user switched projects
      if (targetProjectId === projectId.value) {
        files.value = res.files;
        // The cards show these in plain words, so the detail is kept here
        for (const file of res.files) if (file.error) logger.warn(file.relativePath, file.error);
        shareWarning.value = res.shareWarning ?? '';
      }
      useProjectStatusStore().recordScan(targetProjectId, res.files);
      // It could be read after all, so a warning that says otherwise is out of date
      if (useEncryptionStore().isLocked) void useEncryptionStore().refresh();
    } catch (err) {
      if (targetProjectId === projectId.value) shareWarning.value = '';
      const encryptionStore = useEncryptionStore();
      await encryptionStore.refresh();
      // The Secrets tab and Settings explain a locked share themselves, with what to do about it
      if (!encryptionStore.isLocked || !isLockMessage(readableMessage(err))) {
        useNoticeStore().showError(err, 'Could not scan project files');
      }
    } finally {
      isLoading.value = false;
    }
  }

  /** Load local vs server content for the diff dialog, with the conflicting variables if any. */
  async function openDiff(filePath: string, conflicts?: SecretConflict[]) {
    if (!projectId.value) return;
    isLoading.value = true;
    try {
      const res = await portalService.getFileDiff(projectId.value, filePath);
      diff.value = { filePath, ...res, conflicts };
    } catch (err) {
      useNoticeStore().showError(err, `Could not load diff for ${filePath}`);
    } finally {
      isLoading.value = false;
    }
  }

  /** Close the diff dialog, abandoning any remaining Sync All conflicts. */
  function closeDiff() {
    diff.value = null;
    conflictQueue.value = [];
  }

  /**
   * Sync one file. A conflict opens its diff to pick a value per variable (`resolutions`) or a whole
   * side; once settled, the next conflicting file from Sync All opens.
   */
  async function syncFile(
    filePath: string,
    direction: SyncDirection,
    resolutions?: Record<string, SecretResolution>,
  ) {
    if (!projectId.value) return;
    const notice = useNoticeStore();
    isSyncing.value = true;
    try {
      const res = await portalService.syncFile(projectId.value, filePath, direction, resolutions);
      if (res.conflict) {
        notice.showInfo(
          `${filePath}: both sides changed ${res.conflictingKeys?.join(', ') || 'this file'}. Choose which values to keep.`,
        );
        await openDiff(filePath, res.conflictDetails);
        return;
      }
      if (!res.success) {
        notice.showError(res.error ?? 'Unknown error', `Could not sync ${filePath}`);
        await refresh();
        return;
      }
      // The "choose which values to keep" prompt is answered once a sync goes through
      if (notice.notice?.kind === 'info') notice.clear();
      const next = conflictQueue.value.shift();
      diff.value = null;
      await refresh();
      if (next) await syncFile(next, 'sync');
    } catch (err) {
      notice.showError(err, `Could not sync ${filePath}`);
    } finally {
      isSyncing.value = false;
    }
  }

  /** Sync every tracked file, reporting failures and walking through conflicts one file at a time. */
  async function syncAll(direction: SyncDirection) {
    if (!projectId.value) return;
    const notice = useNoticeStore();
    isSyncing.value = true;
    try {
      const res = await portalService.syncAll(projectId.value, direction);
      await refresh();
      if (res.errors.length) {
        logger.error('Sync All', res.errors);
        notice.showError(
          summariseFailures(res.errors.map((e) => ({ name: e.path, error: e.error }))),
          'Sync All',
        );
      }
      const [first, ...rest] = res.conflicts;
      if (first) {
        conflictQueue.value = rest;
        // Re-running the sync on a conflicting file writes nothing and returns each side's values
        await syncFile(first, 'sync');
      }
    } catch (err) {
      notice.showError(err, 'Sync All failed');
    } finally {
      isSyncing.value = false;
    }
  }

  return {
    projectId,
    files,
    shareWarning,
    isLoading,
    isSyncing,
    diff,
    conflictQueue,
    refresh,
    openDiff,
    closeDiff,
    syncFile,
    syncAll,
  };
});
