<template>
  <BaseModal size="lg" title="Edit Project Details" @close="emit('close')">
    <template #icon>
      <Pencil class="text-accent-fg size-4" />
    </template>

    <form id="edit-project-form" class="space-y-4 p-5 text-xs" @submit.prevent="handleSave">
      <!-- Project Display Name -->
      <div>
        <label for="edit-project-name" class="text-text-main mb-1 block font-medium">
          Project Display Name
        </label>
        <input
          id="edit-project-name"
          v-model="name"
          type="text"
          placeholder="e.g. My Service"
          class="input"
          :disabled="isSaving"
        />
      </div>

      <div>
        <label for="edit-project-tags" class="text-text-main mb-1 block font-medium">Tags</label>
        <TagInput
          v-model="tags"
          input-id="edit-project-tags"
          :suggestions="configStore.allTags"
          :disabled="isSaving"
        />
      </div>

      <!-- Git Remote Origin URL -->
      <div>
        <label for="edit-project-remote" class="text-text-main mb-1 block font-medium">
          Git Remote Origin URL
        </label>
        <div class="relative flex items-center">
          <GitBranch class="text-accent-fg absolute start-3 size-3.5" />
          <input
            id="edit-project-remote"
            v-model="gitRemote"
            type="text"
            placeholder="https://dev.azure.com/... or git@github.com:..."
            class="input ps-9 pe-9 font-mono"
            :disabled="isSaving"
            @change="handleRemoteChange"
          />
          <button
            v-if="gitRemote"
            type="button"
            class="hover:bg-surface text-text-subtle hover:text-text-strong absolute end-2 cursor-pointer rounded p-1.5 transition"
            :title="isCopied ? 'Copied Git URL!' : 'Copy Git URL'"
            @click="handleCopyGit"
          >
            <Check v-if="isCopied" class="text-success size-3.5" />
            <Copy v-else class="size-3.5" />
          </button>
        </div>
        <p class="text-text-subtle mt-1 text-[11px]">
          Updating the remote origin normalizes the project's canonical fingerprint across the team.
        </p>
      </div>

      <!-- Local Repository Path -->
      <div>
        <label for="edit-project-path" class="text-text-main mb-1 block font-medium">
          Local Working Directory
        </label>
        <div class="flex gap-2">
          <input
            id="edit-project-path"
            v-model="localPath"
            type="text"
            placeholder="e.g. C:\Projects\my-service"
            class="input flex-1 font-mono"
            :class="{ 'border-danger focus:border-danger': pathError }"
            :disabled="isSaving"
            @change="validateLocalPath(localPath)"
          />
          <button type="button" class="btn-secondary" :disabled="isSaving" @click="handleBrowse">
            <Folder class="text-primary-fg size-3.5" />
            <span>Browse</span>
          </button>
        </div>

        <!-- Validation Feedback -->
        <div
          v-if="isCheckingPath"
          class="text-text-subtle mt-1.5 flex items-center gap-1.5 text-[11px]"
        >
          <RefreshCw class="text-primary-fg size-3 animate-spin" />
          <span>Verifying Git repository remote origin...</span>
        </div>
        <div
          v-else-if="pathError"
          class="border-danger/40 bg-danger/15 text-danger mt-1.5 flex items-start gap-2 rounded-lg border p-2.5 text-[11px]"
        >
          <AlertCircle class="mt-0.5 size-3.5 shrink-0" />
          <span class="leading-relaxed">{{ pathError }}</span>
        </div>
        <p v-else class="text-text-subtle mt-1 text-[11px]">
          Path on this PC where the codebase is cloned. Must match the project's Git remote origin
          when one is set. A repo without a .hangar.json gets one, naming this project.
        </p>
      </div>

      <!-- Error Display -->
      <div
        v-if="errorMessage && !pathError"
        class="border-danger/40 bg-danger/15 text-text-main flex items-start gap-2.5 rounded-lg border p-3 text-xs"
      >
        <AlertCircle class="text-danger mt-0.5 size-4 shrink-0" />
        <div class="min-w-0 flex-1 leading-relaxed break-all">
          {{ errorMessage }}
        </div>
      </div>
    </form>

    <template #footer>
      <div class="flex w-full items-center justify-between">
        <div>
          <button
            v-if="project.localPath"
            type="button"
            class="btn-secondary hover:border-danger hover:text-danger"
            :disabled="isSaving"
            title="Disconnect local clone from this computer"
            @click="handleUnlink"
          >
            <Unlink class="size-3.5" />
            <span>Unlink Local Folder</span>
          </button>
        </div>

        <div class="flex items-center gap-2">
          <button type="button" class="btn-secondary" :disabled="isSaving" @click="emit('close')">
            Cancel
          </button>

          <button
            type="submit"
            form="edit-project-form"
            class="btn-primary"
            :disabled="!name.trim() || isSaving || isCheckingPath || !!pathError"
          >
            <RefreshCw v-if="isSaving" class="size-3.5 animate-spin" />
            <Save v-else class="size-3.5" />
            <span>{{ isSaving ? 'Saving...' : 'Save Changes' }}</span>
          </button>
        </div>
      </div>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { ref } from 'vue';
  import {
    AlertCircle,
    Check,
    Copy,
    Folder,
    GitBranch,
    Pencil,
    RefreshCw,
    Save,
    Unlink,
  } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import TagInput from '@/components/TagInput.vue';
  import { portalService } from '@/services/portal.service';
  import { useConfigStore } from '@/stores/config.store';
  import { useNoticeStore } from '@/stores/notice.store';
  import type { ProjectEntry, ProjectManifest } from '@/types';
  import { areGitRemotesMatching } from '@/utils/git';
  import { defaultManifest } from '@/utils/manifest';

  const props = defineProps<{
    project: ProjectEntry;
  }>();

  const emit = defineEmits<{
    (e: 'close'): void;
    (e: 'updated', project: ProjectEntry): void;
  }>();

  const configStore = useConfigStore();
  const noticeStore = useNoticeStore();

  const name = ref(props.project.name);
  const tags = ref<string[]>([...(props.project.tags ?? [])]);
  const gitRemote = ref(props.project.gitRemote || '');
  const localPath = ref(props.project.localPath || '');
  const isSaving = ref(false);
  const isCopied = ref(false);
  const isCheckingPath = ref(false);
  const pathError = ref('');
  const errorMessage = ref('');
  const detectedManifest = ref<ProjectManifest | null>(null);

  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  const samePath = (a: string, b: string) =>
    a
      .trim()
      .replace(/[\\/]+$/, '')
      .toLowerCase() ===
    b
      .trim()
      .replace(/[\\/]+$/, '')
      .toLowerCase();

  /** The folder is being linked now, not the one this project already had. */
  const isNewLink = (dir: string) =>
    !!dir && !(props.project.localPath && samePath(props.project.localPath, dir));

  /** Copy Git URL to clipboard. */
  async function handleCopyGit() {
    if (!gitRemote.value) return;
    try {
      await navigator.clipboard.writeText(gitRemote.value);
      isCopied.value = true;
      setTimeout(() => {
        isCopied.value = false;
      }, 1800);
    } catch {
      // Ignore clipboard write issues
    }
  }

  /** Validate that a selected local directory is a Git repository matching the remote origin. */
  async function validateLocalPath(targetPath: string): Promise<boolean> {
    const clean = targetPath.trim();
    if (!clean) {
      pathError.value = '';
      return true;
    }

    isCheckingPath.value = true;
    pathError.value = '';
    detectedManifest.value = null;

    try {
      const otherLink = configStore.projects.find(
        (p) => p.id !== props.project.id && !!p.localPath && samePath(p.localPath, clean),
      );
      if (otherLink) {
        pathError.value = `This folder is already linked to the project "${otherLink.name}".`;
        return false;
      }

      // Throws for a folder that doesn't exist
      const manifest = await portalService.detectProjectConfig(clean);
      // A legacy (non-UUID) id is mapped by the main process, which re-checks ownership on save
      if (
        manifest?.projectId &&
        UUID_PATTERN.test(manifest.projectId) &&
        manifest.projectId.toLowerCase() !== props.project.id.toLowerCase()
      ) {
        pathError.value =
          "This repository's .hangar.json belongs to a different Hangar project. Use New Project on it instead.";
        return false;
      }
      detectedManifest.value = manifest;

      const status = await portalService.getGitStatus(clean);
      const expectedRemote = gitRemote.value.trim() || props.project.gitRemote;
      if (!expectedRemote) {
        // Nothing to check against yet: a brand-new repo may not have an origin
        if (status.remoteUrl) gitRemote.value = status.remoteUrl;
        return true;
      }
      if (!status.remoteUrl) {
        pathError.value = `Selected folder is not a Git repository with an origin, so it can't be checked against ${expectedRemote}.`;
        return false;
      }
      if (!areGitRemotesMatching(status.remoteUrl, expectedRemote)) {
        pathError.value = `Git remote mismatch! Selected folder origin (${status.remoteUrl}) does not match this project (${expectedRemote}).`;
        return false;
      }
      return true;
    } catch (err: unknown) {
      pathError.value = err instanceof Error ? err.message : 'Failed to inspect local folder.';
      return false;
    } finally {
      isCheckingPath.value = false;
    }
  }

  /** Browse for local working directory and validate origin immediately. */
  async function handleBrowse() {
    const dir = await portalService.selectDirectory();
    if (dir) {
      localPath.value = dir;
      await validateLocalPath(dir);
    }
  }

  /** Re-validate local path when the user edits git remote. */
  async function handleRemoteChange() {
    if (localPath.value.trim()) {
      await validateLocalPath(localPath.value);
    }
  }

  /** Unlink local clone path without deleting project from server. */
  async function handleUnlink() {
    localPath.value = '';
    pathError.value = '';
    await handleSave();
  }

  /** Save the updated project details. */
  async function handleSave() {
    if (!name.value.trim() || isSaving.value || isCheckingPath.value) return;

    if (localPath.value.trim()) {
      const isValid = await validateLocalPath(localPath.value.trim());
      if (!isValid) {
        errorMessage.value = pathError.value || 'Cannot save with invalid local repository.';
        return;
      }
    }

    isSaving.value = true;
    errorMessage.value = '';

    try {
      const updated: ProjectEntry = {
        ...props.project,
        name: name.value.trim(),
        tags: tags.value,
        gitRemote: gitRemote.value.trim() || undefined,
        localPath: localPath.value.trim(),
        isRemoteOnly: !localPath.value.trim(),
      };

      const success = await configStore.updateProject(updated);
      if (success && isNewLink(updated.localPath) && !detectedManifest.value) {
        // Give the repo its project id so teammates' copies are recognised as this project
        await portalService
          .saveProjectManifest(
            updated.localPath,
            defaultManifest(updated.id, updated.remoteFolder || updated.id),
          )
          .catch((err: unknown) =>
            noticeStore.showError(err, 'Linked, but .hangar.json could not be written'),
          );
      }
      if (success) {
        noticeStore.showInfo(`Project "${updated.name}" updated`);
        emit('updated', updated);
        emit('close');
      } else {
        errorMessage.value = 'Failed to persist project changes.';
      }
    } catch (err: unknown) {
      errorMessage.value = err instanceof Error ? err.message : 'Could not save project.';
    } finally {
      isSaving.value = false;
    }
  }
</script>
