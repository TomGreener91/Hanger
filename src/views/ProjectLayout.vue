<template>
  <template v-if="project">
    <!-- Page outline: project (h1) > tab title (h2) > sections (h3) -->
    <h1 class="sr-only">{{ project.name }}</h1>
    <RouterView v-slot="{ Component }">
      <component :is="Component" :project="project" />
    </RouterView>
  </template>

  <main
    v-else-if="configStore.isLoaded"
    class="text-text-muted flex flex-1 flex-col items-center justify-center gap-3 text-sm"
  >
    <p>Project "{{ projectId }}" is not registered.</p>
    <RouterLink :to="{ name: 'projects' }" class="btn-secondary">Back to all projects</RouterLink>
  </main>
</template>

<script setup lang="ts">
  import { useCurrentProject } from '@/composables/useCurrentProject';
  import { useConfigStore } from '@/stores/config.store';

  const configStore = useConfigStore();
  const { projectId, project } = useCurrentProject();
</script>
