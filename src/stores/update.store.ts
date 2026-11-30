import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { UpdateState } from '@/types';
import { portalService } from '@/services/portal.service';
import { useNoticeStore } from './notice.store';

/** App self-update: only ever runs when the user asks, from Settings. */
export const useUpdateStore = defineStore('update', () => {
  const state = ref<UpdateState>({
    status: 'idle',
    currentVersion: import.meta.env.APP_VERSION,
    canInstall: false,
  });
  let unsubscribe: (() => void) | null = null;

  /** Pick up the main process's state (it survives page changes) and follow its updates. */
  async function load() {
    unsubscribe ??= portalService.onUpdateState((next) => (state.value = next));
    state.value = await portalService.getUpdateState();
  }

  async function run(action: () => Promise<UpdateState | void>, context: string) {
    try {
      const next = await action();
      if (next) state.value = next;
    } catch (err) {
      useNoticeStore().showError(err, context);
    }
  }

  const check = () => run(() => portalService.checkForUpdate(), 'Update check failed');
  const download = () => run(() => portalService.downloadUpdate(), 'Update download failed');
  const install = () => run(() => portalService.installUpdate(), 'Update install failed');

  return { state, load, check, download, install };
});
