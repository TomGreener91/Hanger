<template>
  <BaseModal
    size="lg"
    title="Add Project to Secrets Management"
    subtitle="Link a local codebase with your on-prem network share"
    @close="close"
  >
    <form id="add-project-form" class="space-y-4 p-5" @submit.prevent="handleSave">
      <div>
        <label for="project-path" class="text-text-main mb-1 block text-xs font-medium">
          Local Repository Path
        </label>
        <div class="flex gap-2">
          <input
            id="project-path"
            v-model="localPath"
            type="text"
            placeholder="e.g. D:\Web\10636014417_DARTEngagement"
            class="input flex-1 font-mono"
            @change="handlePathChange"
          />
          <button type="button" class="btn-secondary" @click="handleBrowse">
            <Folder class="text-primary size-3.5" />
            <span>Browse</span>
          </button>
        </div>
      </div>

      <div
        v-if="detectedManifest"
        class="border-primary/30 bg-primary/15 flex items-start gap-2.5 rounded-lg border p-3"
      >
        <CheckCircle2 class="text-success mt-0.5 size-4 shrink-0" />
        <p class="text-text-main text-xs">
          <span class="text-text-strong font-semibold">.envsync.json detected!</span>
          Settings pre-filled from the repository manifest.
        </p>
      </div>

      <div>
        <label for="project-name" class="text-text-main mb-1 block text-xs font-medium">
          Project Display Name
        </label>
        <input
          id="project-name"
          v-model="projectName"
          type="text"
          placeholder="DARTEngagement"
          class="input"
        />
        <p v-if="isDuplicateId" class="text-danger mt-1 text-[11px]">
          A project with id "{{ projectId }}" is already registered. Choose a different name.
        </p>
      </div>

      <div>
        <label for="project-remote" class="text-text-main mb-1 block text-xs font-medium">
          Network Subfolder Name
        </label>
        <div
          class="border-border bg-bg-base flex items-center gap-2 rounded-lg border px-3 py-2 font-mono text-xs"
        >
          <span class="text-text-subtle truncate">{{ configStore.networkRoot }}\</span>
          <input
            id="project-remote"
            v-model="remoteFolder"
            type="text"
            placeholder="10636014417_DARTEngagement"
            class="text-success flex-1 border-0 bg-transparent p-0 text-xs focus:ring-0 focus:outline-none"
          />
        </div>
      </div>

      <div>
        <label for="project-patterns" class="text-text-main mb-1 block text-xs font-medium">
          Tracked File Patterns (.env, .json)
        </label>
        <textarea
          id="project-patterns"
          v-model="patterns"
          rows="3"
          class="input font-mono"
          placeholder="**/.env*"
        />
      </div>
    </form>

    <template #footer>
      <button class="btn-secondary" @click="close">Cancel</button>
      <button type="submit" form="add-project-form" class="btn-primary" :disabled="!canSave">
        <span>Register Project</span>
        <ArrowRight class="size-3.5" />
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { computed, ref } from 'vue';
  import { useRouter } from 'vue-router';
  import { ArrowRight, CheckCircle2, Folder } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import { portalService } from '@/services/portal.service';
  import { useConfigStore } from '@/stores/config.store';
  import { useNoticeStore } from '@/stores/notice.store';
  import { useUiStore } from '@/stores/ui.store';
  import type { ProjectManifest } from '@/types';

  const DEFAULT_EXCLUDE = [
    '**/.env.example',
    '**/.envsync.json',
    '**/node_modules/**',
    '**/.git/**',
  ];

  const configStore = useConfigStore();
  const noticeStore = useNoticeStore();
  const uiStore = useUiStore();
  const router = useRouter();

  const localPath = ref('');
  const projectName = ref('');
  const remoteFolder = ref('');
  const patterns = ref('**/.env*\napi/local.settings.json\nconfig/serversettings*');
  const detectedManifest = ref<ProjectManifest | null>(null);
  const isChecking = ref(false);
  const isSaving = ref(false);

  const projectId = computed(() => projectName.value.trim().toLowerCase().replace(/\s+/g, '-'));
  const isDuplicateId = computed(() => !!configStore.findProject(projectId.value));
  const canSave = computed(
    () =>
      !!localPath.value &&
      !!projectName.value.trim() &&
      !isDuplicateId.value &&
      !isChecking.value &&
      !isSaving.value,
  );

  /** Close the dialog. */
  function close() {
    uiStore.isAddProjectOpen = false;
  }

  /** Pick the repo folder with the native dialog. */
  async function handleBrowse() {
    const dir = await portalService.selectDirectory();
    if (!dir) return;
    localPath.value = dir;
    await handlePathChange();
  }

  /** Pre-fill the form from the repo's .envsync.json, or from the folder name when it has none. */
  async function handlePathChange() {
    if (!localPath.value) return;
    isChecking.value = true;
    try {
      const manifest = await portalService.detectProjectConfig(localPath.value);
      detectedManifest.value = manifest;
      if (manifest) {
        projectName.value = manifest.projectId;
        remoteFolder.value = manifest.remoteFolder;
        patterns.value = (manifest.files ?? []).map((f) => f.pattern).join('\n');
      } else {
        const folderName = localPath.value.split(/[\\/]/).filter(Boolean).pop() || 'new-project';
        projectName.value = folderName;
        remoteFolder.value = folderName;
      }
    } catch (err) {
      noticeStore.showError(err, 'Could not read .envsync.json');
    } finally {
      isChecking.value = false;
    }
  }

  /** The manifest to write: form values layered over the detected one, keeping its other fields. */
  function buildManifest(): ProjectManifest {
    const existing = detectedManifest.value;
    const descriptions = new Map((existing?.files ?? []).map((f) => [f.pattern, f.description]));
    return {
      ...existing,
      projectId: projectId.value,
      remoteFolder: remoteFolder.value.trim() || projectId.value,
      files: patterns.value
        .split('\n')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((pattern) => {
          const description = descriptions.get(pattern);
          return description ? { pattern, description } : { pattern };
        }),
      exclude: existing?.exclude ?? DEFAULT_EXCLUDE,
    };
  }

  /** Write the manifest (only if it changed) and register the project. */
  async function handleSave() {
    if (!canSave.value) return;
    const manifest = buildManifest();
    isSaving.value = true;
    try {
      if (JSON.stringify(manifest) !== JSON.stringify(detectedManifest.value)) {
        await portalService.saveProjectManifest(localPath.value, manifest);
      }
      const added = await configStore.addProject({
        id: manifest.projectId,
        name: projectName.value.trim(),
        localPath: localPath.value,
        remoteFolder: manifest.remoteFolder,
      });
      if (!added) return;
      close();
      await router.push({ name: 'project-overview', params: { projectId: manifest.projectId } });
    } catch (err) {
      noticeStore.showError(err, 'Could not register project');
    } finally {
      isSaving.value = false;
    }
  }
</script>
