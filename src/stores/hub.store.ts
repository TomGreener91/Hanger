import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { ConflictResolution, LinkConflict, LinkSyncResult, ProjectLink } from '@/types';
import { portalService } from '@/services/portal.service';
import { useNoticeStore } from './notice.store';

/** Project hub bookmarks: syncing with portal.json on the share and resolving conflicts. */
export const useHubStore = defineStore('hub', () => {
  const conflicts = ref<LinkConflict[]>([]);
  // Bumped after a sync so the Overview reloads its bookmarks
  const revision = ref(0);
  const isSyncing = ref(false);

  /** Route a sync result: conflicts open the dialog, offline saves warn. Returns the links when synced. */
  function handleResult(res: LinkSyncResult): ProjectLink[] | null {
    if (res.conflict && res.conflicts?.length) {
      conflicts.value = res.conflicts;
      return null;
    }
    conflicts.value = [];
    if (!res.serverSynced) {
      useNoticeStore().showError(
        res.error ?? 'Server not reachable',
        'Bookmarks saved locally only',
      );
    }
    return res.links;
  }

  /** Save an edited bookmark list and push it to the server. */
  async function saveLinks(projectId: string, links: ProjectLink[]): Promise<ProjectLink[] | null> {
    isSyncing.value = true;
    try {
      return handleResult(await portalService.saveLinks(projectId, links));
    } catch (err) {
      useNoticeStore().showError(err, 'Could not save bookmarks');
      return null;
    } finally {
      isSyncing.value = false;
    }
  }

  /** Bi-directionally sync bookmarks with the server (sidebar "Sync Bookmarks"). */
  async function syncHub(projectId: string) {
    isSyncing.value = true;
    try {
      if (handleResult(await portalService.syncPortal(projectId))) revision.value++;
    } catch (err) {
      useNoticeStore().showError(err, 'Bookmark sync failed');
    } finally {
      isSyncing.value = false;
    }
  }

  /** Apply the user's conflict decisions and sync. */
  async function resolveConflicts(
    projectId: string,
    resolutions: Record<string, ConflictResolution>,
  ) {
    try {
      if (handleResult(await portalService.resolvePortalConflict(projectId, resolutions))) {
        revision.value++;
      }
    } catch (err) {
      useNoticeStore().showError(err, 'Could not resolve bookmark conflicts');
    }
  }

  /** Close the conflict dialog without resolving. */
  function dismissConflicts() {
    conflicts.value = [];
  }

  return {
    conflicts,
    revision,
    isSyncing,
    saveLinks,
    syncHub,
    resolveConflicts,
    dismissConflicts,
  };
});
