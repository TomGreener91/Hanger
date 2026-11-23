<template>
  <BaseModal size="lg" title="Track Secret File" :subtitle="project.name" @close="emit('close')">
    <template #icon>
      <FilePlus class="text-primary-fg size-4" />
    </template>

    <form id="add-secret-form" class="space-y-4 p-5 text-xs text-text-main" @submit.prevent="handleSubmit">
      <!-- File Path Field -->
      <div>
        <label for="secret-path" class="text-text-muted mb-1 block font-medium">
          Relative File Path / Name
        </label>
        <div class="flex gap-2">
          <input
            id="secret-path"
            v-model="filePath"
            type="text"
            autocomplete="off"
            placeholder="e.g. .env.local, config/secrets.json, .npmrc"
            class="input font-mono flex-1"
            required
          />
          <button
            type="button"
            class="btn-secondary shrink-0"
            title="Browse for an existing file in project"
            @click="handleBrowse"
          >
            <FolderOpen class="size-3.5" />
            <span>Browse...</span>
          </button>
        </div>
      </div>

      <!-- Quick suggestions -->
      <div>
        <span class="text-text-subtle text-[11px] block mb-1.5">Common secret files:</span>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="suggestion in SUGGESTIONS"
            :key="suggestion"
            type="button"
            class="border-border bg-bg-base text-text-muted hover:border-primary hover:text-text-strong cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[10px] transition"
            @click="filePath = suggestion"
          >
            {{ suggestion }}
          </button>
        </div>
      </div>

      <!-- Optional Initial Content -->
      <div>
        <div class="mb-1 flex items-center justify-between">
          <label for="initial-content" class="text-text-muted font-medium">
            Initial File Content <span class="text-text-subtle font-normal">(optional)</span>
          </label>
          <span class="text-text-subtle text-[10px]">
            Leave blank if the file already exists locally
          </span>
        </div>
        <textarea
          id="initial-content"
          v-model="initialContent"
          rows="4"
          placeholder="# Secret environment variables&#10;API_KEY=your_key_here&#10;DATABASE_URL=postgres://..."
          class="input font-mono text-[11px] leading-relaxed resize-y"
        />
      </div>

      <!-- Info Banner -->
      <div class="border-border/60 bg-bg-base rounded-lg border p-3 text-[11px] text-text-muted space-y-1">
        <div class="text-text-strong font-medium flex items-center gap-1.5">
          <Layers class="text-accent-fg size-3.5" />
          <span>Tracking &amp; Sync:</span>
        </div>
        <p class="leading-relaxed">
          Tracking this file adds its pattern to the local project manifest (<code class="bg-surface px-1 py-0.2 rounded font-mono text-text-strong">.hangar.json</code>)
          and synchronizes it with the team server under
          <code class="bg-surface px-1 py-0.2 rounded font-mono text-text-strong">\{{ project.remoteFolder || project.id }}\secrets</code>.
        </p>
      </div>

      <!-- Error message -->
      <div
        v-if="errorMessage"
        class="border-danger/40 bg-danger/15 text-text-main flex items-start gap-2.5 rounded-lg border p-3 text-xs"
      >
        <AlertCircle class="text-danger mt-0.5 size-4 shrink-0" />
        <div class="min-w-0 flex-1 leading-relaxed break-all">
          {{ errorMessage }}
        </div>
      </div>
    </form>

    <template #footer>
      <button type="button" class="btn-secondary" :disabled="isSubmitting" @click="emit('close')">
        Cancel
      </button>

      <button
        type="submit"
        form="add-secret-form"
        class="btn-solid flex items-center gap-1.5"
        :disabled="isSubmitting || !filePath.trim()"
      >
        <RefreshCw v-if="isSubmitting" class="size-3.5 animate-spin" />
        <FilePlus v-else class="size-3.5" />
        <span>{{ isSubmitting ? 'Tracking File...' : 'Track & Sync File' }}</span>
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { ref } from 'vue';
  import { AlertCircle, FilePlus, FolderOpen, Layers, RefreshCw } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import { portalService } from '@/services/portal.service';
  import { useNoticeStore } from '@/stores/notice.store';
  import type { ProjectEntry } from '@/types';

  const props = defineProps<{
    project: ProjectEntry;
  }>();

  const emit = defineEmits<{
    (e: 'close'): void;
    (e: 'added', relativePath: string): void;
  }>();

  const noticeStore = useNoticeStore();

  const SUGGESTIONS = [
    '.env',
    '.env.local',
    '.env.development',
    '.env.production',
    '.env.test',
    'appsettings.Development.json',
    'secrets.json',
    '.npmrc',
  ];

  const filePath = ref('');
  const initialContent = ref('');
  const isSubmitting = ref(false);
  const errorMessage = ref('');

  /** Open native file picker to select an existing file. */
  async function handleBrowse() {
    try {
      const selected = await portalService.selectFile({
        defaultPath: props.project.localPath || undefined,
      });
      if (!selected) return;

      const normSelected = selected.replace(/\\/g, '/');
      const normLocal = (props.project.localPath || '').replace(/\\/g, '/').replace(/\/+$/, '');

      if (normLocal && normSelected.toLowerCase().startsWith(normLocal.toLowerCase())) {
        let rel = normSelected.slice(normLocal.length).replace(/^\/+/, '');
        filePath.value = rel;
      } else {
        const parts = normSelected.split('/');
        filePath.value = parts[parts.length - 1];
      }
    } catch (err: unknown) {
      errorMessage.value = err instanceof Error ? err.message : 'Failed to select file.';
    }
  }

  /** Submit and track secret file across manifest and server. */
  async function handleSubmit() {
    const clean = filePath.value.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean) return;

    isSubmitting.value = true;
    errorMessage.value = '';

    try {
      await portalService.trackSecretFile(
        props.project.id,
        clean,
        initialContent.value ? initialContent.value : undefined,
      );
      noticeStore.showInfo(`Now tracking secret file "${clean}"`);
      emit('added', clean);
      emit('close');
    } catch (err: unknown) {
      errorMessage.value = err instanceof Error ? err.message : 'Failed to track secret file.';
    } finally {
      isSubmitting.value = false;
    }
  }
</script>
