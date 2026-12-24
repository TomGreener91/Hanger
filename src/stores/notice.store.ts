import { ref } from 'vue';
import { defineStore } from 'pinia';
import { friendlyError } from '@/utils/friendlyError';
import { logger } from '@/utils/logger';

export interface Notice {
  kind: 'error' | 'warning' | 'info';
  text: string;
}

/**
 * An IPC failure without Electron's "Error invoking remote method 'x': SomeError:" prefix, and with
 * file system errors put into plain words.
 */
export function readableMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return friendlyError(raw.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, ''));
}

/** The single app-wide banner, so failures never disappear silently into the console. */
export const useNoticeStore = defineStore('notice', () => {
  const notice = ref<Notice | null>(null);

  /** Log an error and show it in the banner, optionally prefixed with what was being attempted. */
  function showError(err: unknown, context?: string) {
    logger.error(context ?? 'Error', err);
    const text = readableMessage(err);
    notice.value = { kind: 'error', text: context ? `${context}: ${text}` : text };
  }

  /** Show a non-error message in the banner. */
  function showInfo(text: string) {
    notice.value = { kind: 'info', text };
  }

  /** Dismiss the banner. */
  function clear() {
    notice.value = null;
  }

  return { notice, showError, showInfo, clear };
});
