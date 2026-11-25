<template>
  <BaseModal
    size="lg"
    title="Add Project"
    subtitle="Register a project on the team share, with or without its repository"
    @close="close"
  >
    <form id="add-project-form" class="space-y-4 p-5" @submit.prevent="handleSave">
      <div>
        <label for="project-path" class="text-text-main mb-1 block text-xs font-medium">
          Local Repository Path <span class="text-text-subtle font-normal">(optional)</span>
        </label>
        <div class="flex gap-2">
          <input
            id="project-path"
            v-model="localPath"
            type="text"
            placeholder="e.g. C:\Projects\my-service"
            class="input flex-1 font-mono"
            @change="handlePathChange"
          />
          <button type="button" class="btn-secondary" @click="handleBrowse">
            <Folder class="text-primary-fg size-3.5" />
            <span>Browse</span>
          </button>
        </div>
        <p v-if="!localPath.trim()" class="text-text-subtle mt-1 text-[11px]">
          Leave empty to create the project on the share now and link its repository later from the
          project's Overview.
        </p>
      </div>

      <div
        v-if="existingProject?.localPath"
        class="border-danger/40 bg-danger/15 flex items-start gap-2.5 rounded-lg border p-3"
      >
        <AlertCircle class="text-danger mt-0.5 size-4 shrink-0" />
        <p class="text-text-main text-xs">
          This repository is already registered as
          <span class="text-text-strong font-semibold">{{ existingProject.name }}</span>
          and linked to
          <span class="font-mono break-all">{{ existingProject.localPath }}</span
          >.
        </p>
      </div>

      <div
        v-else-if="existingProject"
        class="border-primary/30 bg-primary/15 flex items-start gap-2.5 rounded-lg border p-3"
      >
        <Link2 class="text-primary-fg mt-0.5 size-4 shrink-0" />
        <p class="text-text-main text-xs">
          The team already has this repository as
          <span class="text-text-strong font-semibold">{{ existingProject.name }}</span
          >. This folder will be linked to it, sharing its secrets and bookmarks.
        </p>
      </div>

      <div
        v-else-if="detectedManifest"
        class="border-primary/30 bg-primary/15 flex items-start gap-2.5 rounded-lg border p-3"
      >
        <CheckCircle2 class="text-success mt-0.5 size-4 shrink-0" />
        <p class="text-text-main text-xs">
          <span class="text-text-strong font-semibold">.hangar.json found.</span>
          Tracked files and the share folder come from the repository's manifest, which is left as
          is.
        </p>
      </div>

      <div v-if="!existingProject">
        <label for="project-name" class="text-text-main mb-1 block text-xs font-medium">
          Project Display Name
        </label>
        <input
          id="project-name"
          v-model="projectName"
          type="text"
          placeholder="e.g. My Service"
          class="input"
        />
      </div>

      <div v-if="!existingProject">
        <label for="project-tags" class="text-text-main mb-1 block text-xs font-medium">
          Tags <span class="text-text-subtle font-normal">(optional)</span>
        </label>
        <TagInput v-model="tags" input-id="project-tags" :suggestions="configStore.allTags" />
      </div>
    </form>

    <template #footer>
      <button class="btn-secondary" @click="close">Cancel</button>
      <button type="submit" form="add-project-form" class="btn-primary" :disabled="!canSave">
        <span>{{ submitLabel }}</span>
        <ArrowRight class="size-3.5" />
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { computed, ref } from 'vue';
  import { useRouter } from 'vue-router';
  import { AlertCircle, ArrowRight, CheckCircle2, Folder, Link2 } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import TagInput from '@/components/TagInput.vue';
  import { portalService } from '@/services/portal.service';
  import { useConfigStore } from '@/stores/config.store';
  import { useNoticeStore } from '@/stores/notice.store';
  import { useUiStore } from '@/stores/ui.store';
  import type { ProjectEntry, ProjectManifest } from '@/types';
  import { areGitRemotesMatching } from '@/utils/git';
  import { defaultManifest } from '@/utils/manifest';

  const configStore = useConfigStore();
  const noticeStore = useNoticeStore();
  const uiStore = useUiStore();
  const router = useRouter();

  const projectGuid = ref<string>(crypto.randomUUID());
  const localPath = ref('');
  const projectName = ref('');
  const tags = ref<string[]>([]);
  const detectedGitRemote = ref<string | null>(null);
  const detectedManifest = ref<ProjectManifest | null>(null);
  const isChecking = ref(false);
  const isSaving = ref(false);

  /** A project the team already registered for this repo (same manifest id or same git origin). */
  const existingProject = computed<ProjectEntry | null>(
    () =>
      configStore.findProject(projectGuid.value) ??
      configStore.projects.find(
        (p) =>
          !!p.gitRemote &&
          !!detectedGitRemote.value &&
          areGitRemotesMatching(p.gitRemote, detectedGitRemote.value),
      ) ??
      null,
  );

  const hasFolder = computed(() => !!localPath.value.trim());

  const canSave = computed(
    () =>
      (existingProject.value ? !existingProject.value.localPath : !!projectName.value.trim()) &&
      !isChecking.value &&
      !isSaving.value,
  );

  const submitLabel = computed(() =>
    existingProject.value
      ? 'Link to Existing Project'
      : hasFolder.value
        ? 'Register Project'
        : 'Create Without Repository',
  );

  const folderNameOf = (dir: string) => dir.split(/[\\/]/).filter(Boolean).pop() || 'new-project';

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

  /** Pre-fill from the repo's .hangar.json (id) and folder name, and spot a project the team already has. */
  async function handlePathChange() {
    if (!hasFolder.value) {
      // Cleared: forget what the previous folder pointed at
      detectedManifest.value = null;
      detectedGitRemote.value = null;
      projectGuid.value = crypto.randomUUID();
      return;
    }
    isChecking.value = true;
    try {
      const [manifest, gitStatus] = await Promise.all([
        portalService.detectProjectConfig(localPath.value),
        portalService.getGitStatus(localPath.value).catch(() => null),
      ]);
      detectedManifest.value = manifest;
      detectedGitRemote.value = gitStatus?.remoteUrl || null;
      projectGuid.value = manifest?.projectId || crypto.randomUUID();
      projectName.value = folderNameOf(localPath.value);
    } catch (err) {
      noticeStore.showError(err, 'Could not read project directory');
    } finally {
      isChecking.value = false;
    }
  }

  /** Link the folder to the team's existing project, or register a new one. */
  async function saveProject(): Promise<string | null> {
    if (!hasFolder.value) {
      // Share-only for now: it shows as Remote everywhere until someone links or clones the repo
      const added = await configStore.addProject({
        id: projectGuid.value,
        name: projectName.value.trim(),
        localPath: '',
        remoteFolder: projectGuid.value,
        isRemoteOnly: true,
        tags: tags.value,
      });
      return added ? projectGuid.value : null;
    }

    const existing = existingProject.value;
    if (existing) {
      const linked = await configStore.updateProject({
        ...existing,
        localPath: localPath.value,
        gitRemote: existing.gitRemote || detectedGitRemote.value || undefined,
        isRemoteOnly: false,
      });
      return linked ? existing.id : null;
    }

    // A committed .hangar.json belongs to the team: never rewrite it, only create one when missing
    const manifest = detectedManifest.value;
    if (!manifest) {
      await portalService.saveProjectManifest(
        localPath.value,
        defaultManifest(projectGuid.value, projectGuid.value),
      );
    }
    const added = await configStore.addProject({
      id: projectGuid.value,
      name: projectName.value.trim(),
      localPath: localPath.value,
      remoteFolder: manifest?.remoteFolder || projectGuid.value,
      gitRemote: detectedGitRemote.value || undefined,
      tags: tags.value,
    });
    if (!added) return null;
    // Main may have normalised a legacy manifest id into a UUID, so find the saved entry by folder
    return (
      configStore.projects.find((p) => p.localPath === localPath.value)?.id ?? projectGuid.value
    );
  }

  /** Save and open the project. */
  async function handleSave() {
    if (!canSave.value) return;
    isSaving.value = true;
    try {
      const projectId = await saveProject();
      if (!projectId) return;
      close();
      await router.push({ name: 'project-overview', params: { projectId } });
    } catch (err) {
      noticeStore.showError(err, 'Could not register project');
    } finally {
      isSaving.value = false;
    }
  }
</script>
