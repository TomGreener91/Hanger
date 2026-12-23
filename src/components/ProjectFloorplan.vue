<template>
  <section class="space-y-2.5" aria-labelledby="floorplan-heading">
    <h3 id="floorplan-heading" class="section-label">Floorplan</h3>
    <div class="border-border/80 bg-surface/80 flex items-center gap-3 rounded-lg border px-3 py-2">
      <MapIcon class="text-primary-fg size-4 shrink-0" />
      <p class="text-text-muted min-w-0 flex-1 text-xs" aria-live="polite">
        <template v-if="!project.localPath">Clone this project to see its floorplan.</template>
        <template v-else-if="isLoading">Looking for a floorplan...</template>
        <span v-else-if="loadError" class="text-warning">{{ loadError }}</span>
        <template v-else-if="info?.available">
          Updated {{ updatedAgo }}
          <template v-if="info.author"> by {{ info.author }}</template>
          <template v-if="info.commit">
            in commit <code class="font-mono">{{ info.commit }}</code>
          </template>
          <span v-if="info.uncommitted" class="text-warning">(not committed yet)</span>
          <span v-if="info.gitUnavailable" class="text-warning">(Git status unavailable)</span>
        </template>
        <template v-else>
          No <code class="font-mono">floorplan/map.html</code> in this clone yet.
        </template>
      </p>
      <button class="btn-secondary shrink-0" @click="isHowToOpen = true">
        <span>How to run</span>
      </button>
      <button v-if="info?.available" class="btn-secondary shrink-0" @click="open">
        <span>Open floorplan</span>
      </button>
    </div>
    <FloorplanHowToModal v-if="isHowToOpen" :project="project" @close="isHowToOpen = false" />
  </section>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref, watch } from 'vue';
  import { Map as MapIcon } from '@lucide/vue';
  import FloorplanHowToModal from '@/components/FloorplanHowToModal.vue';
  import { portalService } from '@/services/portal.service';
  import { useNoticeStore } from '@/stores/notice.store';
  import type { FloorplanInfo, ProjectEntry } from '@/types';
  import { formatTimeAgo } from '@/utils/time';

  const { project } = defineProps<{ project: ProjectEntry }>();

  const noticeStore = useNoticeStore();
  const info = ref<FloorplanInfo | null>(null);
  const isLoading = ref(false);
  // Shown in the card, not the app banner: this shouldn't alarm every Overview visit
  const loadError = ref('');
  const isHowToOpen = ref(false);

  const updatedAgo = computed(() =>
    info.value?.updatedAt ? formatTimeAgo(info.value.updatedAt) : 'at an unknown time',
  );

  // Only the newest lookup may write: the project ID repeats after switching away and back
  let latestLoad = 0;

  /** Look for a floorplan in the clone. */
  async function load() {
    const request = ++latestLoad;
    isLoading.value = true;
    loadError.value = '';
    info.value = null;
    try {
      const result = await portalService.getFloorplan(project.id);
      if (request === latestLoad) info.value = result;
    } catch (err) {
      if (request === latestLoad) {
        loadError.value = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (request === latestLoad) isLoading.value = false;
    }
  }

  function open() {
    portalService.openFloorplan(project.id).catch((err: unknown) => noticeStore.showError(err));
  }

  watch(() => [project.id, project.localPath], load);
  onMounted(load);
</script>
