<template>
  <BaseModal
    size="lg"
    :title="mode === 'unlink' ? 'Unlink Project' : 'Delete Project from Server'"
    :subtitle="project.name"
    @close="emit('close')"
  >
    <template #icon>
      <Link2Off v-if="mode === 'unlink'" class="text-primary-fg size-4" />
      <AlertTriangle v-else class="text-danger size-4" />
    </template>

    <div class="text-text-main space-y-4 p-5 text-xs">
      <!-- Option Selector Tabs -->
      <div class="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Removal type">
        <button
          type="button"
          role="radio"
          :aria-checked="mode === 'unlink'"
          class="flex cursor-pointer flex-col items-start gap-1 rounded-lg border p-3 text-start transition"
          :class="
            mode === 'unlink'
              ? 'border-primary bg-primary/10 text-text-strong ring-primary/40 ring-1'
              : 'border-border bg-bg-base text-text-muted hover:border-border/80'
          "
          @click="mode = 'unlink'"
        >
          <div class="flex items-center gap-2 text-xs font-semibold">
            <Link2Off
              class="size-4"
              :class="mode === 'unlink' ? 'text-primary-fg' : 'text-text-subtle'"
            />
            <span>Unlink (Safe)</span>
          </div>
          <span class="text-text-muted text-[11px] leading-tight">
            Disconnect your local folder. The project stays in the team list as Remote.
          </span>
        </button>

        <button
          type="button"
          role="radio"
          :aria-checked="mode === 'server'"
          class="flex cursor-pointer flex-col items-start gap-1 rounded-lg border p-3 text-start transition"
          :class="
            mode === 'server'
              ? 'border-danger bg-danger/10 text-danger ring-danger/40 ring-1'
              : 'border-border bg-bg-base text-text-muted hover:border-border/80'
          "
          @click="mode = 'server'"
        >
          <div class="flex items-center gap-2 text-xs font-semibold">
            <Trash2
              class="size-4"
              :class="mode === 'server' ? 'text-danger' : 'text-text-subtle'"
            />
            <span>Delete from Server</span>
          </div>
          <span class="text-text-muted text-[11px] leading-tight">
            Remove the project from the network share for the whole team (moved to .trash).
          </span>
        </button>
      </div>

      <!-- Mode 1: Unlink Details -->
      <div v-if="mode === 'unlink'" class="space-y-3">
        <p class="leading-relaxed">
          Unlinking disconnects your local folder from
          <strong class="text-text-strong font-semibold">{{ project.name }}</strong
          >. It stays in your project list as Remote, ready to clone or re-link.
        </p>

        <div
          class="border-border/60 bg-bg-base text-text-muted space-y-1.5 rounded-lg border p-3.5 text-[11px]"
        >
          <div class="text-text-strong font-medium">What happens when you unlink:</div>
          <ul class="list-inside list-disc space-y-1 leading-relaxed">
            <li>
              Your local Git repository on disk is
              <span class="text-success font-medium">not touched</span>.
            </li>
            <li>
              All team files, secrets, and bookmarks on the network share remain
              <span class="text-success font-medium">intact</span>.
            </li>
            <li>You or any teammate can re-link or clone this project again at any time.</li>
          </ul>
        </div>
      </div>

      <!-- Mode 2: Delete from Server Details & Confirmation -->
      <div v-else class="space-y-3.5">
        <div class="border-danger/30 bg-danger/10 text-danger space-y-2 rounded-lg border p-3.5">
          <div class="text-danger flex items-center gap-1.5 font-semibold">
            <AlertTriangle class="size-4 shrink-0" />
            <span>Warning: Removes the project for everyone</span>
          </div>
          <ul class="list-inside list-disc space-y-1 text-[11px] leading-relaxed">
            <li>
              Moves the server folder
              <code class="bg-bg-console text-text-strong rounded px-1.5 py-0.5 font-mono">
                \{{ project.remoteFolder || project.id }}
              </code>
              into
              <code class="bg-bg-console text-text-strong rounded px-1.5 py-0.5 font-mono"
                >.trash</code
              >
              on the team network share. Move it back to restore it.
            </li>
            <li>
              Its secrets, history and hub bookmarks disappear from Hangar for the whole team.
            </li>
            <li>Removes the project from this computer's registered list.</li>
          </ul>
        </div>

        <div class="border-border bg-bg-base text-text-muted rounded-lg border p-3 text-[11px]">
          <strong class="text-text-strong">Note:</strong> Your local Git repository on disk will
          <span class="text-success font-semibold">not</span> be deleted or modified.
        </div>

        <div class="space-y-1.5 pt-1">
          <label for="confirm-project-name" class="text-text-muted block text-xs">
            To confirm server deletion, please type the project name
            <strong class="text-text-strong font-mono select-all">{{ project.name }}</strong>
            below:
          </label>
          <input
            id="confirm-project-name"
            v-model="confirmProjectName"
            type="text"
            autocomplete="off"
            :placeholder="`Type '${project.name}' to confirm`"
            class="input font-mono"
            @keyup.enter="isNameMatch && handleExecute()"
          />
        </div>
      </div>

      <!-- Error banner -->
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
      <button type="button" class="btn-secondary" :disabled="isProcessing" @click="emit('close')">
        Cancel
      </button>

      <button
        v-if="mode === 'unlink'"
        type="button"
        class="btn-solid flex items-center gap-1.5"
        :disabled="isProcessing"
        @click="handleExecute"
      >
        <RefreshCw v-if="isProcessing" class="size-3.5 animate-spin" />
        <Link2Off v-else class="size-3.5" />
        <span>{{ isProcessing ? 'Unlinking...' : 'Unlink Project' }}</span>
      </button>

      <button
        v-else
        type="button"
        class="btn-danger flex items-center gap-1.5"
        :disabled="isProcessing || !isNameMatch"
        @click="handleExecute"
      >
        <RefreshCw v-if="isProcessing" class="size-3.5 animate-spin" />
        <Trash2 v-else class="size-3.5" />
        <span>{{ isProcessing ? 'Deleting...' : 'Delete from Server' }}</span>
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { computed, ref } from 'vue';
  import { useRoute, useRouter } from 'vue-router';
  import { AlertCircle, AlertTriangle, Link2Off, RefreshCw, Trash2 } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import { portalService } from '@/services/portal.service';
  import { useConfigStore } from '@/stores/config.store';
  import { useNoticeStore } from '@/stores/notice.store';
  import type { ProjectEntry } from '@/types';

  const props = defineProps<{
    project: ProjectEntry;
  }>();

  const emit = defineEmits<{
    (e: 'close'): void;
    (e: 'deleted', projectId: string): void;
  }>();

  const route = useRoute();
  const router = useRouter();
  const configStore = useConfigStore();
  const noticeStore = useNoticeStore();

  const mode = ref<'unlink' | 'server'>('unlink');
  const confirmProjectName = ref('');
  const isProcessing = ref(false);
  const errorMessage = ref('');

  /** Check if the typed confirmation name matches the project name. */
  const isNameMatch = computed(
    () => confirmProjectName.value.trim().toLowerCase() === props.project.name.trim().toLowerCase(),
  );

  /** Execute either local unlink or permanent remote server deletion based on mode. */
  async function handleExecute() {
    if (mode.value === 'server' && !isNameMatch.value) return;

    isProcessing.value = true;
    errorMessage.value = '';

    try {
      if (mode.value === 'server') {
        await portalService.deleteRemoteProject(props.project.id);
        await configStore.removeProject(props.project.id);
        noticeStore.showInfo(
          `Project "${props.project.name}" removed from the server (moved to .trash)`,
        );
      } else {
        // The team list on the share would bring a removed entry straight back, so keep it as Remote
        await configStore.updateProject({ ...props.project, localPath: '', isRemoteOnly: true });
        noticeStore.showInfo(`Project "${props.project.name}" unlinked`);
      }

      emit('deleted', props.project.id);
      emit('close');

      if (route.name !== 'projects') {
        await router.push({ name: 'projects' });
      }
    } catch (err: unknown) {
      errorMessage.value =
        err instanceof Error
          ? err.message
          : mode.value === 'server'
            ? 'Failed to delete project from server.'
            : 'Failed to unlink project.';
    } finally {
      isProcessing.value = false;
    }
  }
</script>
