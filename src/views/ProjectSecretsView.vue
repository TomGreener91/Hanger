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

      <div v-if="project.localPath" class="flex items-center gap-2">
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
          class="btn-secondary"
          title="Track an existing local file or add a new secret file"
          @click="isAddModalOpen = true"
        >
          <FilePlus class="text-primary-fg size-3.5" />
          <span>Add Secret File</span>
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

    <LocalRepoRequired
      v-if="!project.localPath"
      :project-id="project.id"
      :project-name="project.name"
    />

    <template v-else>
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
        <div
          v-if="secretsStore.files.length === 0"
          class="card border-border/80 space-y-3 py-16 text-center text-xs"
        >
          <Boxes class="text-text-subtle mx-auto size-8 opacity-40" />
          <p class="text-text-muted font-medium">
            {{ secretsStore.isLoading ? 'Scanning for secret files...' : 'No configuration files tracked yet.' }}
          </p>
          <p v-if="!secretsStore.isLoading" class="text-text-subtle text-[11px] max-w-md mx-auto">
            Files matching <code class="font-mono bg-bg-base px-1.5 py-0.5 rounded text-text-strong">.env*</code> are discovered automatically, or you can manually track any configuration file.
          </p>
          <div v-if="!secretsStore.isLoading" class="pt-1">
            <button class="btn-solid" @click="isAddModalOpen = true">
              <FilePlus class="size-3.5" />
              <span>Track Secret File</span>
            </button>
          </div>
        </div>
        <SecretFileCard
          v-for="file in secretsStore.files"
          :key="file.relativePath"
          :project-id="project.id"
          :file="file"
          :search="search"
        />
      </div>
    </template>

    <AddSecretFileModal
      v-if="isAddModalOpen"
      :project="project"
      @close="isAddModalOpen = false"
      @added="secretsStore.refresh(project.id)"
    />
  </main>
</template>

<script setup lang="ts">
  import { ref, watch } from 'vue';
  import { Boxes, FilePlus, RefreshCw, Search } from '@lucide/vue';
  import AddSecretFileModal from '@/components/AddSecretFileModal.vue';
  import LocalRepoRequired from '@/components/LocalRepoRequired.vue';
  import SecretFileCard from '@/components/SecretFileCard.vue';
  import { useSecretsStore } from '@/stores/secrets.store';
  import type { ProjectEntry } from '@/types';

  const { project } = defineProps<{ project: ProjectEntry }>();

  const secretsStore = useSecretsStore();
  const search = ref('');
  const isAddModalOpen = ref(false);

  watch(
    () => project.id,
    (projectId) => {
      if (project.localPath) {
        void secretsStore.refresh(projectId);
      }
    },
    { immediate: true },
  );
</script>
