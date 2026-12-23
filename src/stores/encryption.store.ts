import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { ChangeProgress, EncryptionStatus } from '@/types';
import { portalService } from '@/services/portal.service';
import { isChangeInProgress } from '@/utils/encryptionText';
import { useConfigStore } from './config.store';
import { readableMessage } from './notice.store';
import { useProjectStatusStore } from './projectStatus.store';
import { useSecretsStore } from './secrets.store';

/**
 * Whether the share is encrypted and what this PC can do about it. Passphrases and recovery keys are
 * never kept here; they live in the dialog that asks for them.
 */
export const useEncryptionStore = defineStore('encryption', () => {
  /** Null until known, and whenever the last check failed, so a failure is never read as "off". */
  const status = ref<EncryptionStatus | null>(null);
  const error = ref('');
  const isLoading = ref(false);
  /** A change is running from this PC; kept here so it survives leaving Settings. */
  const isChanging = ref(false);
  const progress = ref<ChangeProgress | null>(null);
  let pending: Promise<void> | null = null;
  let latestCheck = 0;

  /** The team's copies can't be read; `confirm-plain` only stops writes. */
  const isLocked = computed(
    () => !!status.value?.blocked && status.value.blocked !== 'confirm-plain',
  );
  const changeInProgress = computed(() => isChangeInProgress(status.value));

  /** Ask the share for its status, ignoring the answer if a later check has started since. */
  async function check() {
    const id = ++latestCheck;
    isLoading.value = true;
    try {
      const latest = await portalService.getEncryptionStatus();
      if (id !== latestCheck) return;
      status.value = latest;
      error.value = '';
    } catch (err) {
      if (id !== latestCheck) return;
      status.value = null;
      error.value = readableMessage(err);
    } finally {
      if (id === latestCheck) {
        isLoading.value = false;
        pending = null;
      }
    }
  }

  /**
   * Refresh the status. It reads through the share, so callers at the same moment share one check
   * unless `force` says the answer may just have changed.
   */
  function refresh(force = false): Promise<void> {
    if (!useConfigStore().networkRoot) {
      latestCheck++;
      status.value = null;
      error.value = '';
      isLoading.value = false;
      pending = null;
      return Promise.resolve();
    }
    if (!force && isChanging.value) return Promise.resolve();
    if (force || !pending) pending = check();
    return pending;
  }

  /** Forget the previous share's status and read the current one's. */
  function reset(): Promise<void> {
    status.value = null;
    error.value = '';
    return refresh(true);
  }

  /** Run a change while following its progress. The status is up to date once this settles. */
  async function run<T>(change: () => Promise<T>): Promise<T> {
    isChanging.value = true;
    progress.value = null;
    const stopProgress = portalService.onEncryptionProgress((next) => (progress.value = next));
    try {
      return await change();
    } finally {
      stopProgress();
      await refresh(true);
      isChanging.value = false;
      // What can be read on the share may have changed for every project
      void useSecretsStore().refresh();
      void useProjectStatusStore().checkAll();
    }
  }

  return {
    status,
    error,
    isLoading,
    isChanging,
    progress,
    isLocked,
    changeInProgress,
    refresh,
    reset,
    run,
  };
});
