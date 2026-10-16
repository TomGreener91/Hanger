<template>
  <div class="flex flex-1 flex-col items-center justify-center p-8 text-center">
    <div class="card border-border/80 max-w-md space-y-4 p-8 shadow-sm">
      <div
        class="border-primary/30 from-primary/20 to-accent/20 text-primary-fg mx-auto flex size-12 items-center justify-center rounded-xl border bg-linear-to-tr shadow-xs"
      >
        <FolderDown class="size-6" />
      </div>

      <div class="space-y-1.5">
        <h3 class="text-text-strong text-sm font-semibold">Local Clone Required</h3>
        <p class="text-text-subtle text-xs leading-relaxed">
          This project has not been cloned to this computer yet. Clone or link a local copy of
          <strong class="text-text-strong font-medium">{{ projectName }}</strong>
          to access this feature.
        </p>
      </div>

      <div class="pt-2">
        <RouterLink
          :to="{ name: 'project-overview', params: { projectId } }"
          class="btn-solid inline-flex items-center gap-2"
        >
          <FolderDown class="size-3.5" />
          <span>Go to Overview to Clone</span>
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { FolderDown } from '@lucide/vue';

  defineProps<{
    projectId: string;
    projectName: string;
  }>();
</script>
