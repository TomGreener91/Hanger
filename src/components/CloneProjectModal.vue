<template>
  <BaseModal
    size="lg"
    title="Pull & Clone Repository"
    :subtitle="`Clone ${project.name} directly into a local folder`"
    @close="emit('close')"
  >
    <template #icon>
      <FolderDown class="text-primary-fg size-4" />
    </template>

    <div class="space-y-4 p-5 text-xs">
      <!-- Remote Git Origin Info Card -->
      <div class="border-border bg-bg-base space-y-2 rounded-lg border p-3.5">
        <div class="flex items-center justify-between">
          <span class="text-text-strong flex items-center gap-1.5 font-semibold">
            <GitBranch class="text-primary-fg size-3.5" />
            <span>{{ project.name }}</span>
          </span>
          <span class="text-text-subtle font-mono text-[10px]">
            \{{ project.remoteFolder || project.id }}
          </span>
        </div>

        <div
          class="border-border/60 bg-bg-subtle flex items-center justify-between gap-2 rounded border p-2 font-mono text-[11px]"
        >
          <span class="text-text-subtle shrink-0">Git Origin:</span>
          <span class="text-text-strong min-w-0 flex-1 truncate select-all" :title="effectiveGitRemote">
            {{ effectiveGitRemote || 'No remote URL configured' }}
          </span>
          <button
            v-if="effectiveGitRemote"
            type="button"
            class="hover:bg-surface text-text-subtle hover:text-text-strong flex shrink-0 cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[10px] transition"
            :title="isCopied ? 'Copied Git URL!' : 'Copy Git URL'"
            @click="handleCopyGit"
          >
            <Check v-if="isCopied" class="text-success size-3" />
            <Copy v-else class="size-3" />
            <span>{{ isCopied ? 'Copied' : 'Copy' }}</span>
          </button>
        </div>
      </div>

      <!-- Destination Folder Picker -->
      <div>
        <label for="clone-parent-dir" class="text-text-main mb-1 block font-medium">
          Destination Directory <span class="text-accent-fg">*</span>
        </label>
        <div class="flex gap-2">
          <input
            id="clone-parent-dir"
            v-model="parentDir"
            type="text"
            placeholder="Select parent folder (e.g. C:\Projects)"
            class="input flex-1 font-mono"
            :disabled="isCloning"
          />
          <button
            type="button"
            class="btn-secondary"
            :disabled="isCloning"
            @click="handleBrowseParent"
          >
            <Folder class="text-primary-fg size-3.5" />
            <span>Browse</span>
          </button>
        </div>
      </div>

      <!-- Project Folder Name -->
      <div>
        <label for="clone-folder-name" class="text-text-main mb-1 block font-medium">
          Folder Name inside Directory
        </label>
        <input
          id="clone-folder-name"
          v-model="folderName"
          type="text"
          class="input font-mono"
          :disabled="isCloning"
          placeholder="e.g. my-service"
        />
        <p class="text-text-subtle mt-1 text-[11px]">
          Derived from the repository name in the Git remote URL.
        </p>
      </div>

      <!-- Preview Path -->
      <div
        v-if="fullDestinationPath"
        class="border-primary/30 bg-primary/10 rounded-lg border p-3 text-xs"
      >
        <div class="text-text-muted mb-0.5 text-[11px]">Repository will be cloned to:</div>
        <div class="text-text-strong font-mono font-medium break-all">{{ fullDestinationPath }}</div>
      </div>

      <!-- Error Banner -->
      <div
        v-if="errorMessage"
        class="border-danger/40 bg-danger/15 text-text-main flex items-start gap-2.5 rounded-lg border p-3 text-xs"
      >
        <AlertCircle class="text-danger mt-0.5 size-4 shrink-0" />
        <div class="min-w-0 flex-1 leading-relaxed break-all">
          {{ errorMessage }}
        </div>
      </div>
    </div>

    <template #footer>
      <button type="button" class="btn-secondary" :disabled="isCloning" @click="emit('close')">
        Cancel
      </button>

      <button
        type="button"
        class="btn-primary"
        :disabled="!canClone || isCloning"
        @click="handleExecuteClone"
      >
        <RefreshCw v-if="isCloning" class="size-3.5 animate-spin" />
        <Download v-else class="size-3.5" />
        <span>{{ isCloning ? 'Cloning repository...' : 'Pull / Clone Now' }}</span>
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { computed, ref } from 'vue';
  import {
    AlertCircle,
    Check,
    Copy,
    Download,
    Folder,
    FolderDown,
    GitBranch,
    RefreshCw,
  } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import { portalService } from '@/services/portal.service';
  import { useConfigStore } from '@/stores/config.store';
  import { useNoticeStore } from '@/stores/notice.store';
  import type { ProjectEntry } from '@/types';
  import { extractGitRepoName } from '@/utils/git';

  const props = defineProps<{
    project: ProjectEntry;
    gitRemoteUrl?: string | null;
  }>();

  const emit = defineEmits<{
    (e: 'close'): void;
    (e: 'cloned', payload: { localPath: string; folderName: string }): void;
  }>();

  const configStore = useConfigStore();
  const noticeStore = useNoticeStore();

  const effectiveGitRemote = computed(() => props.gitRemoteUrl || props.project.gitRemote || '');

  const defaultFolder = computed(() => {
    const extracted = extractGitRepoName(effectiveGitRemote.value);
    return extracted || props.project.name || props.project.remoteFolder || props.project.id;
  });

  const parentDir = ref('');
  const folderName = ref(defaultFolder.value);
  const isCloning = ref(false);
  const errorMessage = ref('');
  const isCopied = ref(false);

  const fullDestinationPath = computed(() => {
    if (!parentDir.value.trim()) return '';
    const cleanFolder = folderName.value.trim() || 'project';
    const trimmedParent = parentDir.value.trim().replace(/[/\\]+$/, '');
    return `${trimmedParent}\\${cleanFolder}`;
  });

  const canClone = computed(
    () =>
      !!effectiveGitRemote.value.trim() &&
      !!parentDir.value.trim() &&
      !!folderName.value.trim(),
  );

  /** Copy Git Origin URL to clipboard. */
  async function handleCopyGit() {
    if (!effectiveGitRemote.value) return;
    try {
      await navigator.clipboard.writeText(effectiveGitRemote.value);
      isCopied.value = true;
      setTimeout(() => {
        isCopied.value = false;
      }, 1800);
    } catch {
      // Ignore clipboard write issues
    }
  }

  /** Browse for parent destination folder. */
  async function handleBrowseParent() {
    errorMessage.value = '';
    const dir = await portalService.selectDirectory();
    if (dir) {
      parentDir.value = dir;
    }
  }

  /** Run git clone and link the repository locally. */
  async function handleExecuteClone() {
    if (!canClone.value || isCloning.value) return;

    isCloning.value = true;
    errorMessage.value = '';

    try {
      const result = await portalService.cloneRemoteProject({
        gitRemote: effectiveGitRemote.value.trim(),
        destinationParentDir: parentDir.value.trim(),
        customFolderName: folderName.value.trim(),
      });

      // Update project's local path and git remote in config
      await configStore.updateProject({
        ...props.project,
        localPath: result.localPath,
        gitRemote: effectiveGitRemote.value.trim(),
      });

      noticeStore.showInfo(`Repository cloned to ${result.localPath}`);
      emit('cloned', result);
      emit('close');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to clone repository.';
      errorMessage.value = message;
    } finally {
      isCloning.value = false;
    }
  }
</script>
