<template>
  <article class="card overflow-hidden shadow-xs transition">
    <header
      class="hover:bg-surface-hover flex items-center justify-between gap-3 px-5 py-3.5 transition"
      :class="{ 'border-border border-b': isExpanded }"
    >
      <button
        class="focus-visible:ring-primary-fg flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md py-0.5 text-start focus-visible:ring-2 focus-visible:outline-none disabled:cursor-default"
        :disabled="isUnreadable"
        :aria-expanded="isExpanded && !isUnreadable"
        @click="isExpanded = !isExpanded"
      >
        <component
          :is="isExpanded ? ChevronDown : ChevronRight"
          class="text-text-subtle size-4 shrink-0"
        />
        <FileCode2 class="text-primary-fg size-4 shrink-0" />
        <span class="text-text-strong truncate font-mono text-sm font-bold tracking-tight">
          {{ file.relativePath }}
        </span>
        <span class="badge shrink-0" :class="statusBadge.class">{{ statusBadge.label }}</span>
        <span
          v-if="!isUnreadable"
          class="border-border bg-bg-base text-text-muted shrink-0 rounded-full border px-2 py-0.5 font-mono text-[11px]"
        >
          {{ secrets.length }} vars
        </span>
      </button>

      <div v-if="!readOnly && !isUnreadable" class="flex shrink-0 items-center gap-2">
        <button
          v-if="file.status !== 'IN_SYNC'"
          class="icon-btn hover:text-accent-fg"
          aria-label="Inspect raw diff"
          title="Inspect raw diff"
          @click="secretsStore.openDiff(file.relativePath)"
        >
          <GitCompare class="size-3.5" />
        </button>
        <button
          :class="isInSync ? 'btn-secondary py-1' : 'btn-solid py-1'"
          :disabled="secretsStore.isSyncing || (!file.localExists && !file.remoteExists)"
          :title="isInSync ? 'Already in sync (click to re-sync)' : 'Sync changes both ways'"
          @click="secretsStore.syncFile(file.relativePath, 'sync')"
        >
          <RefreshCw class="size-3" :class="{ 'animate-spin': secretsStore.isSyncing }" />
          <span>{{ isInSync ? 'Synced' : 'Sync' }}</span>
        </button>
      </div>
    </header>

    <p
      v-if="isUnreadable"
      class="border-danger/40 bg-danger/15 text-text-main border-t px-5 py-3 text-xs"
      role="alert"
    >
      {{ friendlyError(file.error ?? '') }}
    </p>
    <div v-else-if="isExpanded" class="bg-bg-subtle p-4">
      <div class="mb-3 flex items-center justify-between text-xs">
        <span class="text-text-subtle font-mono text-[11px]">/ {{ file.relativePath }}</span>
        <div class="flex items-center gap-2">
          <button class="btn-secondary py-1" @click="isRevealingAll = !isRevealingAll">
            <component :is="isRevealingAll ? EyeOff : Eye" class="text-primary-fg size-3.5" />
            <span>{{ isRevealingAll ? 'Hide All' : 'Reveal All' }}</span>
          </button>
          <button v-if="!readOnly" class="btn-secondary py-1" @click="addForm.isOpen = true">
            <Plus class="size-3.5" />
            <span>Add Variable</span>
          </button>
        </div>
      </div>

      <p v-if="addForm.isOpen && keyError" class="text-danger mb-1.5 text-[11px]" role="alert">
        {{ keyError }}
      </p>
      <form
        v-if="addForm.isOpen && !readOnly"
        class="border-primary/50 bg-surface animate-in fade-in mb-3 flex items-center gap-3 rounded-lg border p-3 duration-100"
        @submit.prevent="addVariable"
      >
        <input
          v-model="addForm.key"
          type="text"
          aria-label="Variable name"
          placeholder="VARIABLE_NAME"
          class="input flex-1 py-1.5 font-mono"
        />
        <input
          v-model="addForm.value"
          type="text"
          aria-label="Variable value"
          placeholder="Secret value"
          class="input flex-1 py-1.5 font-mono"
        />
        <button type="submit" class="btn-primary" :disabled="!addForm.key.trim() || !!keyError">
          Save
        </button>
        <button type="button" class="icon-btn" aria-label="Cancel" @click="resetAddForm">
          <X class="size-3.5" />
        </button>
      </form>

      <div class="border-border bg-surface overflow-hidden rounded-lg border">
        <table class="w-full border-collapse text-start text-xs">
          <thead>
            <tr class="border-border bg-bg-subtle text-text-muted border-b font-medium">
              <th scope="col" class="w-2/5 px-3 py-2 text-start">Name</th>
              <th scope="col" class="px-3 py-2 text-start">Value</th>
              <template v-if="!readOnly">
                <th scope="col" class="w-28 px-3 py-2 text-center">Status</th>
                <th scope="col" class="w-16 px-3 py-2 text-end">Delete</th>
              </template>
            </tr>
          </thead>
          <tbody class="divide-border/50 divide-y">
            <tr
              v-for="secret in filteredSecrets"
              :key="secret.key"
              class="group hover:bg-surface-hover/70 font-mono transition"
            >
              <td class="px-3 py-2">
                <span class="flex items-center gap-2">
                  <KeyRound class="text-primary-fg size-3.5 shrink-0" />
                  <span class="text-text-strong font-bold tracking-tight select-text">
                    {{ secret.key }}
                  </span>
                </span>
              </td>
              <td class="px-3 py-2">
                <span class="flex max-w-xl items-center justify-between gap-2">
                  <span
                    v-if="isRevealed(secret.key)"
                    class="text-text-strong break-all select-text"
                  >
                    {{ valueOf(secret) }}
                  </span>
                  <span
                    v-else
                    class="text-text-subtle tracking-widest select-none"
                    aria-label="Hidden value"
                    role="img"
                  >
                    ••••••••••••••••••••
                  </span>
                  <span
                    class="flex shrink-0 items-center gap-1 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100"
                  >
                    <button
                      class="icon-btn"
                      :aria-label="`${isRevealed(secret.key) ? 'Hide' : 'Reveal'} ${secret.key}`"
                      @click="toggleReveal(secret.key)"
                    >
                      <component :is="isRevealed(secret.key) ? EyeOff : Eye" class="size-3.5" />
                    </button>
                    <button
                      class="icon-btn"
                      :aria-label="`Copy ${secret.key}`"
                      @click="copyValue(secret)"
                    >
                      <component
                        :is="copiedKey === secret.key ? Check : Copy"
                        class="size-3.5"
                        :class="{ 'text-success': copiedKey === secret.key }"
                      />
                    </button>
                  </span>
                </span>
              </td>
              <td v-if="!readOnly" class="px-3 py-2 text-center">
                <span
                  class="inline-flex items-center gap-1 font-sans text-[10px] font-medium"
                  :class="SECRET_STATUS[secret.status].text"
                  :title="SECRET_STATUS[secret.status].title"
                >
                  <span class="size-1.5 rounded-full" :class="SECRET_STATUS[secret.status].dot" />
                  {{ SECRET_STATUS[secret.status].label }}
                </span>
              </td>
              <td v-if="!readOnly" class="px-3 py-2 text-end">
                <button
                  class="icon-btn hover:bg-danger/10 hover:text-danger"
                  :aria-label="`Remove ${secret.key}`"
                  title="Remove from local file (applied to the server on next Sync)"
                  @click="removeVariable(secret.key)"
                >
                  <Trash2 class="size-3.5" />
                </button>
              </td>
            </tr>

            <tr v-if="filteredSecrets.length === 0">
              <td
                :colspan="readOnly ? 2 : 4"
                class="text-text-subtle py-4 text-center font-mono text-xs italic"
              >
                {{
                  search.trim()
                    ? 'No variables match the filter.'
                    : readOnly
                      ? 'No variables defined in this file.'
                      : 'No variables defined in this file. Use "Add Variable" to add one.'
                }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue';
  import {
    Check,
    ChevronDown,
    ChevronRight,
    Copy,
    Eye,
    EyeOff,
    FileCode2,
    GitCompare,
    KeyRound,
    Plus,
    RefreshCw,
    Trash2,
    X,
  } from '@lucide/vue';
  import { friendlyError } from '@/utils/friendlyError';
  import { portalService } from '@/services/portal.service';
  import { useNoticeStore } from '@/stores/notice.store';
  import { useSecretsStore } from '@/stores/secrets.store';
  import type { FileSyncItem, SyncStatus } from '@/types';
  import {
    buildSecretList,
    fileKind,
    isValidEnvKey,
    removeVariableFromContent,
    setVariableInContent,
    type ParsedSecret,
  } from '@/utils/secretParser';

  const {
    projectId,
    file,
    search,
    readOnly = false,
  } = defineProps<{
    projectId: string;
    file: FileSyncItem;
    search: string;
    /** Server copy only (project not cloned here): view and copy, no editing or syncing. */
    readOnly?: boolean;
  }>();

  const STATUS_BADGES: Record<SyncStatus, { label: string; class: string }> = {
    IN_SYNC: { label: 'In Sync', class: 'border-success/30 bg-success/15 text-success' },
    LOCAL_AHEAD: { label: 'Local Ahead', class: 'border-accent/30 bg-accent/15 text-accent-fg' },
    REMOTE_AHEAD: {
      label: 'Server Ahead',
      class: 'border-primary/40 bg-primary/20 text-text-main',
    },
    LOCAL_ONLY: { label: 'Not on Server', class: 'border-accent/30 bg-accent/15 text-accent-fg' },
    REMOTE_ONLY: {
      label: 'Missing Locally',
      class: 'border-text-main/30 bg-text-main/15 text-text-main',
    },
    CONFLICT: { label: 'Both Changed', class: 'border-warning/30 bg-warning/15 text-warning' },
    UNREADABLE: { label: 'Unreadable', class: 'border-danger/30 bg-danger/15 text-danger' },
  };
  const SECRET_STATUS: Record<
    ParsedSecret['status'],
    { label: string; title: string; text: string; dot: string }
  > = {
    IN_SYNC: {
      label: 'In Sync',
      title: 'Same on both sides',
      text: 'text-success',
      dot: 'bg-success',
    },
    DIFFERS: {
      label: 'Differs',
      title: 'Value differs from the network share',
      text: 'text-accent-fg',
      dot: 'bg-accent',
    },
    LOCAL_ONLY: {
      label: 'Local',
      title: 'Exists locally only',
      text: 'text-primary-fg',
      dot: 'bg-primary',
    },
    REMOTE_ONLY: {
      label: 'Server',
      title: 'Exists on the network share only',
      text: 'text-text-main',
      dot: 'bg-text-main',
    },
  };

  const secretsStore = useSecretsStore();
  const noticeStore = useNoticeStore();

  const isExpanded = ref(false);
  const isRevealingAll = ref(false);
  const revealedKeys = ref(new Set<string>());
  const copiedKey = ref<string | null>(null);
  const localContent = ref('');
  const secrets = ref<ParsedSecret[]>([]);
  const addForm = ref({ isOpen: false, key: '', value: '' });
  let loadSequence = 0;

  const isInSync = computed(() => file.status === 'IN_SYNC');
  /** The share copy can't be compared, so nothing here can be shown, edited or synced. */
  const isUnreadable = computed(() => file.status === 'UNREADABLE');
  const statusBadge = computed(() =>
    readOnly && !isUnreadable.value
      ? { label: 'Server Copy', class: 'border-primary/40 bg-primary/20 text-text-main' }
      : STATUS_BADGES[file.status],
  );

  /** Why the typed variable name can't be saved, or '' when it can. */
  const keyError = computed(() => {
    const key = addForm.value.key.trim();
    if (!key || fileKind(file.relativePath) === 'json' || isValidEnvKey(key)) return '';
    return 'Use letters, digits, _ . or -, not starting with a digit (no spaces, = or #).';
  });

  /** Secrets matching the page-wide filter by name, or by value only where the value is revealed. */
  const filteredSecrets = computed(() => {
    const query = search.trim().toLowerCase();
    if (!query) return secrets.value;
    return secrets.value.filter(
      (s) =>
        s.key.toLowerCase().includes(query) ||
        (isRevealed(s.key) && valueOf(s).toLowerCase().includes(query)),
    );
  });

  /** Load both copies of the file and compare them key by key. */
  async function loadSecrets() {
    const sequence = ++loadSequence;
    if (isUnreadable.value) return;
    try {
      const diff = await portalService.getFileDiff(projectId, file.relativePath);
      if (sequence !== loadSequence) return; // a newer load superseded this one
      localContent.value = diff.localContent;
      secrets.value = buildSecretList(diff.localContent, diff.remoteContent, file.relativePath);
    } catch (err) {
      noticeStore.showError(err, `Could not load ${file.relativePath}`);
    }
  }

  /** The value shown for a secret: local when present, otherwise the server's. */
  const valueOf = (secret: ParsedSecret) => secret.localValue ?? secret.remoteValue ?? '';

  /** Whether a secret's value is currently visible. */
  const isRevealed = (key: string) => isRevealingAll.value || revealedKeys.value.has(key);

  /** Show or hide one secret's value. */
  function toggleReveal(key: string) {
    if (revealedKeys.value.has(key)) revealedKeys.value.delete(key);
    else revealedKeys.value.add(key);
  }

  /** Copy a secret's value, briefly showing a tick. */
  async function copyValue(secret: ParsedSecret) {
    try {
      await navigator.clipboard.writeText(valueOf(secret));
      copiedKey.value = secret.key;
      setTimeout(() => {
        if (copiedKey.value === secret.key) copiedKey.value = null;
      }, 1500);
    } catch (err) {
      noticeStore.showError(err, 'Could not copy to clipboard');
    }
  }

  /** Clear and close the inline add-variable form. */
  function resetAddForm() {
    addForm.value = { isOpen: false, key: '', value: '' };
  }

  /** Write new local content, then rescan so statuses and this card reload. */
  async function saveLocal(content: string, failureContext: string) {
    try {
      await portalService.saveFileContent(projectId, file.relativePath, content);
      await secretsStore.refresh();
      return true;
    } catch (err) {
      noticeStore.showError(err, failureContext);
      return false;
    }
  }

  /** Add or update a variable in the local file. */
  async function addVariable() {
    const key = addForm.value.key.trim();
    if (!key) return;
    try {
      const content = setVariableInContent(
        localContent.value,
        file.relativePath,
        key,
        addForm.value.value.trim(),
      );
      if (await saveLocal(content, `Could not add ${key}`)) resetAddForm();
    } catch (err) {
      noticeStore.showError(err, `Could not add ${key}`);
    }
  }

  /** Remove a variable from the local file (the next Sync removes it from the server too). */
  async function removeVariable(key: string) {
    const confirmed = confirm(
      `Remove "${key}" from your local ${file.relativePath}?\n\nIt is removed from the server copy on your next Sync.`,
    );
    if (!confirmed) return;
    try {
      await saveLocal(
        removeVariableFromContent(localContent.value, file.relativePath, key),
        `Could not remove ${key}`,
      );
    } catch (err) {
      noticeStore.showError(err, `Could not remove ${key}`);
    }
  }

  // Every rescan hands us a new file object, so this reloads after edits and syncs too
  watch(
    () => file,
    () => void loadSecrets(),
    { immediate: true },
  );
</script>
