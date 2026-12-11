<template>
  <main class="flex flex-1 flex-col overflow-hidden">
    <header class="page-header">
      <div>
        <h2>Floorplan</h2>
        <p class="text-text-muted mt-1 text-xs">
          Architecture map of this project, published to the team share.
        </p>
      </div>
      <button class="btn-secondary" title="Check the share again" @click="load">
        <RefreshCw class="text-primary-fg size-3.5" :class="{ 'animate-spin': isLoading }" />
        <span>Refresh</span>
      </button>
    </header>

    <div class="mx-auto w-full max-w-3xl flex-1 overflow-y-auto p-8">
      <p v-if="isLoading && !info" class="text-text-subtle flex justify-center py-20 text-xs">
        <RefreshCw class="text-primary-fg me-2 size-4 animate-spin" />
        Checking the share...
      </p>

      <section v-else-if="info?.available" class="border-border space-y-4 rounded-xl border p-6">
        <div class="flex items-start justify-between gap-4">
          <div class="space-y-1">
            <h3>Floorplan published</h3>
            <p class="text-text-muted text-xs">
              Generated {{ generatedAgo }}
              <template v-if="info.generatedBy"> by {{ info.generatedBy }}</template>
              <template v-if="info.commit">
                from commit <code class="font-mono">{{ info.commit }}</code>
                <span v-if="info.dirty" class="text-warning">(with uncommitted changes)</span>
              </template>
            </p>
          </div>
          <button class="btn-primary" @click="open">
            <MapIcon class="size-3.5" />
            <span>Open floorplan</span>
          </button>
        </div>
        <p class="text-text-subtle text-xs">
          Out of date? Run <code class="font-mono">npm run floorplan</code> in the project to
          regenerate and republish it.
        </p>
      </section>

      <div
        v-else-if="info"
        class="border-border space-y-3 rounded-xl border border-dashed p-12 text-center"
      >
        <FileQuestion class="text-text-subtle mx-auto size-10" />
        <h3>No floorplan yet</h3>
        <p class="text-text-subtle mx-auto max-w-md text-xs">
          Nobody has published a floorplan for this project. Run
          <code class="font-mono">npm run floorplan</code> in the project to generate one and put it
          on the share.
        </p>
      </div>
    </div>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref, watch } from 'vue';
  import { FileQuestion, Map as MapIcon, RefreshCw } from '@lucide/vue';
  import { portalService } from '@/services/portal.service';
  import { useNoticeStore } from '@/stores/notice.store';
  import type { FloorplanInfo, ProjectEntry } from '@/types';
  import { formatTimeAgo } from '@/utils/time';

  const { project } = defineProps<{ project: ProjectEntry }>();

  const noticeStore = useNoticeStore();
  const info = ref<FloorplanInfo | null>(null);
  const isLoading = ref(false);

  const generatedAgo = computed(() =>
    info.value?.generatedAt ? formatTimeAgo(info.value.generatedAt) : 'at an unknown time',
  );

  /** Ask the share whether a floorplan has been published. */
  async function load() {
    isLoading.value = true;
    try {
      info.value = await portalService.getFloorplan(project.id);
    } catch (err) {
      noticeStore.showError(err, 'Could not check for a floorplan');
      info.value = null;
    } finally {
      isLoading.value = false;
    }
  }

  function open() {
    portalService.openFloorplan(project.id).catch((err: unknown) => noticeStore.showError(err));
  }

  // The layout reuses this view when switching projects
  watch(() => project.id, load);
  onMounted(load);
</script>
