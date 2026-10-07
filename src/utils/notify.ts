import { ref } from 'vue'

// One app-wide banner (rendered in App.vue) so failures stop disappearing into the console
export const notice = ref<{ kind: 'error' | 'info'; text: string } | null>(null)

export function showError(err: unknown, context?: string) {
  console.error(context ?? 'Error', err)
  const raw = err instanceof Error ? err.message : String(err)
  // IPC errors arrive as "Error invoking remote method 'x': Error: <message>"
  const text = raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
  notice.value = { kind: 'error', text: context ? `${context}: ${text}` : text }
}

export function showInfo(text: string) {
  notice.value = { kind: 'info', text }
}

export function clearNotice() {
  notice.value = null
}
