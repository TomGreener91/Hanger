<template>
  <header
    class="border-border bg-bg-base z-20 flex h-13 shrink-0 items-center justify-between border-b px-4"
  >
    <nav class="flex items-center gap-2" aria-label="Breadcrumb">
      <RouterLink
        :to="{ name: 'projects' }"
        class="group hover:bg-surface flex items-center gap-2.5 rounded-md px-2 py-1.5 transition"
      >
        <span
          class="from-primary to-accent shadow-primary/30 flex size-6 items-center justify-center rounded bg-linear-to-br text-white shadow-sm"
        >
          <KeyRound class="size-3.5" />
        </span>
        <span class="text-text-strong text-sm font-bold tracking-tight">CD Projects</span>
      </RouterLink>

      <template v-if="project">
        <span class="text-text-subtle text-xs">/</span>
        <span
          class="border-border bg-surface flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs"
        >
          <span class="text-text-strong font-semibold">{{ project.name }}</span>
          <span class="badge border-primary/40 bg-primary/20 text-text-main">Project</span>
        </span>
      </template>
    </nav>

    <button class="btn-primary" @click="uiStore.isAddProjectOpen = true">
      <FolderPlus class="size-3.5" />
      <span>New Project</span>
    </button>
  </header>
</template>

<script setup lang="ts">
  import { FolderPlus, KeyRound } from '@lucide/vue';
  import { useCurrentProject } from '@/composables/useCurrentProject';
  import { useUiStore } from '@/stores/ui.store';

  const uiStore = useUiStore();
  const { project } = useCurrentProject();
</script>
