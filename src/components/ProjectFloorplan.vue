<template>
  <section class="space-y-2.5" aria-labelledby="floorplan-heading">
    <h3 id="floorplan-heading" class="section-label">Floorplan</h3>
    <div class="border-border/80 bg-surface/80 flex items-center gap-3 rounded-lg border px-3 py-2">
      <MapIcon class="text-primary-fg size-4 shrink-0" />
      <p class="text-text-muted min-w-0 flex-1 text-xs" aria-live="polite">
        <template v-if="isLoading">Checking the share...</template>
        <span v-else-if="loadError" class="text-warning">{{ loadError }}</span>
        <template v-else-if="info?.available">
          Generated {{ generatedAgo }}
          <template v-if="info.generatedBy"> by {{ info.generatedBy }}</template>
          <template v-if="info.commit">
            from commit <code class="font-mono">{{ info.commit }}</code>
            <span v-if="info.dirty" class="text-warning">(with uncommitted changes)</span>
          </template>
        </template>
        <template v-else>
          Not published yet. Run <code class="font-mono">npm run floorplan</code> in the project.
        </template>
      </p>
      <button v-if="info?.available" class="btn-secondary shrink-0" @click="open">
        <span>Open floorplan</span>
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref, watch } from 'vue';
  import { Map as MapIcon } from '@lucide/vue';
  import { portalService } from '@/services/portal.service';
  import { useNoticeStore } from '@/stores/notice.store';
  import type { FloorplanInfo, ProjectEntry } from '@/types';
  import { formatTimeAgo } from '@/utils/time';

  const { project } = defineProps<{ project: ProjectEntry }>();

  const noticeStore = useNoticeStore();
  const info = ref<FloorplanInfo | null>(null);
  const isLoading = ref(false);
  // Shown in the card, not the app banner: an offline share shouldn't alarm every Overview visit
  const loadError = ref('');

  const generatedAgo = computed(() =>
    info.value?.generatedAt ? formatTimeAgo(info.value.generatedAt) : 'at an unknown time',
  );

  /** Ask the share whether a floorplan has been published. */
  async function load() {
    const projectId = project.id;
    isLoading.value = true;
    loadError.value = '';
    info.value = null;
    try {
      const result = await portalService.getFloorplan(projectId);
      if (projectId === project.id) info.value = result;
    } catch (err) {
      if (projectId === project.id) {
        loadError.value = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (projectId === project.id) isLoading.value = false;
    }
  }

  function open() {
    portalService.openFloorplan(project.id).catch((err: unknown) => noticeStore.showError(err));
  }

  watch(() => project.id, load);
  onMounted(load);
</script>
