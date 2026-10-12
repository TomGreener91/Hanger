<template>
  <main class="flex flex-1 flex-col overflow-hidden">
    <header class="page-header">
      <div>
        <div class="flex items-center gap-2">
          <Boxes class="text-primary-fg size-5" />
          <h2>Secrets Management</h2>
        </div>
        <p class="page-subtitle">
          {{ project.localPath }} &bull; \{{ project.remoteFolder || project.id }}\secrets
        </p>
      </div>

      <div class="flex items-center gap-2">
        <button
          class="btn-secondary"
          :disabled="secretsStore.isLoading"
          title="Rescan files"
          @click="secretsStore.refresh(project.id)"
        >
          <RefreshCw
            class="text-primary-fg size-3.5"
            :class="{ 'animate-spin': secretsStore.isLoading }"
          />
          <span>Refresh</span>
        </button>
        <button
          class="btn-primary"
          :disabled="secretsStore.isSyncing || secretsStore.files.length === 0"
          title="Sync every file both ways (merges non-conflicting keys, shows a diff on conflict)"
          @click="secretsStore.syncAll('sync')"
        >
          <RefreshCw class="size-3.5" :class="{ 'animate-spin': secretsStore.isSyncing }" />
          <span>{{ secretsStore.isSyncing ? 'Syncing...' : 'Sync All' }}</span>
        </button>
      </div>
    </header>

    <div
      class="border-border bg-bg-subtle flex shrink-0 items-center justify-between gap-4 border-b px-6 py-3.5"
    >
      <div class="relative max-w-md flex-1">
        <Search class="text-text-subtle absolute start-3 top-2.5 size-3.5" aria-hidden="true" />
        <input
          v-model="search"
          type="search"
          aria-label="Filter secrets"
          placeholder="Filter secrets across all documents..."
          class="input bg-surface py-1.5 ps-9"
        />
      </div>
      <span class="text-text-muted font-mono text-xs">
        {{ secretsStore.files.length }} tracked
        {{ secretsStore.files.length === 1 ? 'document' : 'documents' }}
      </span>
    </div>

    <div class="flex-1 space-y-4 overflow-y-auto p-6">
      <p
        v-if="secretsStore.files.length === 0"
        class="card text-text-subtle py-20 text-center text-xs"
      >
        {{ secretsStore.isLoading ? 'Scanning...' : 'No configuration files tracked yet.' }}
      </p>
      <SecretFileCard
        v-for="file in secretsStore.files"
        :key="file.relativePath"
        :project-id="project.id"
        :file="file"
        :search="search"
      />
    </div>
  </main>
</template>

<script setup lang="ts">
  import { ref, watch } from 'vue';
  import { Boxes, RefreshCw, Search } from '@lucide/vue';
  import SecretFileCard from '@/components/SecretFileCard.vue';
  import { useSecretsStore } from '@/stores/secrets.store';
  import type { ProjectEntry } from '@/types';

  const { project } = defineProps<{ project: ProjectEntry }>();

  const secretsStore = useSecretsStore();
  const search = ref('');

  watch(
    () => project.id,
    (projectId) => void secretsStore.refresh(projectId),
    { immediate: true },
  );
</script>
