<template>
  <!-- Banner: shown above read-only content (the Secrets tab lists the server copies) -->
  <div
    v-if="banner"
    class="border-warning/40 bg-warning/10 flex shrink-0 items-center gap-3 border-b px-6 py-3"
    role="status"
  >
    <AlertTriangle class="text-warning size-4 shrink-0" />
    <p class="text-text-main flex-1 text-xs">
      <span class="text-text-strong font-semibold">Read-only: </span>
      <slot>
        {{ projectName }} isn't cloned on this computer. Clone or link it to edit and sync.
      </slot>
    </p>
    <RouterLink
      :to="{ name: 'project-overview', params: { projectId } }"
      class="btn-secondary shrink-0 py-1"
    >
      <FolderDown class="size-3.5" />
      <span>Clone or Link</span>
    </RouterLink>
  </div>

  <!-- Full panel: the tab has nothing to show without a local clone -->
  <div v-else class="flex flex-1 flex-col items-center justify-center p-8 text-center">
    <div class="card border-border/80 max-w-md space-y-4 p-8 shadow-sm">
      <div
        class="border-warning/40 bg-warning/10 text-warning mx-auto flex size-12 items-center justify-center rounded-xl border shadow-xs"
      >
        <AlertTriangle class="size-6" />
      </div>

      <div class="space-y-1.5">
        <h3 class="text-text-strong text-sm font-semibold">Local Clone Required</h3>
        <p class="text-text-subtle text-xs leading-relaxed">
          <slot>
            <strong class="text-text-strong font-medium">{{ projectName }}</strong>
            isn't cloned on this computer yet. Clone the repository or link an existing folder to
            use this tab.
          </slot>
        </p>
      </div>

      <div class="pt-2">
        <RouterLink
          :to="{ name: 'project-overview', params: { projectId } }"
          class="btn-solid inline-flex items-center gap-2"
        >
          <FolderDown class="size-3.5" />
          <span>Clone or Link on Overview</span>
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { AlertTriangle, FolderDown } from '@lucide/vue';

  defineProps<{
    projectId: string;
    projectName: string;
    /** Slim strip above content instead of a centred panel. */
    banner?: boolean;
  }>();
</script>
