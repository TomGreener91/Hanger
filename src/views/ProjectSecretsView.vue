<template>
  <main class="flex flex-1 flex-col overflow-hidden">
    <header class="page-header">
      <div>
        <div class="flex items-center gap-2">
          <h2>Secrets Management</h2>
        </div>
        <p class="page-subtitle">
          {{ project.localPath || 'Not cloned here' }} &bull; {{ shareFolder }}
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
          v-if="isLinked"
          class="btn-secondary"
          title="Track an existing local file or add a new secret file"
          @click="isAddModalOpen = true"
        >
          <FilePlus class="text-primary-fg size-3.5" />
          <span>Add Secret File</span>
        </button>
        <button
          v-if="isLinked"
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

    <NoticeBanner v-for="notice in shareNotices" :key="notice.text" :notice="notice">
      <RouterLink
        :to="{ name: 'settings' }"
        class="text-primary-fg focus-visible:ring-primary-fg shrink-0 rounded font-semibold underline underline-offset-2 focus-visible:ring-2 focus-visible:outline-none"
      >
        Open Settings
      </RouterLink>
    </NoticeBanner>

    <LocalRepoRequired
      v-if="!isLinked"
      banner
      :project-id="project.id"
      :project-name="project.name"
    >
      These are the team's copies on the share. Clone or link {{ project.name }} on this computer to
      get them into your repo, edit and sync.
    </LocalRepoRequired>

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
        {{ secretsStore.files.length }} {{ isLinked ? 'tracked' : 'on the share' }}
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
          {{
            secretsStore.isLoading
              ? 'Scanning for secret files...'
              : encryptionStore.isLocked
                ? "This project's secrets can't be read from the share right now."
                : isLinked
                  ? 'No configuration files tracked yet.'
                  : 'No files on the share for this project yet.'
          }}
        </p>
        <template v-if="!secretsStore.isLoading && isLinked && !encryptionStore.isLocked">
          <p class="text-text-subtle mx-auto max-w-md text-[11px]">
            Files matching
            <code class="bg-bg-base text-text-strong rounded px-1.5 py-0.5 font-mono">.env*</code>
            are discovered automatically, or you can manually track any configuration file.
          </p>
          <div class="pt-1">
            <button class="btn-solid" @click="isAddModalOpen = true">
              <FilePlus class="size-3.5" />
              <span>Track Secret File</span>
            </button>
          </div>
        </template>
      </div>
      <SecretFileCard
        v-for="file in secretsStore.files"
        :key="file.relativePath"
        :project-id="project.id"
        :file="file"
        :search="search"
        :read-only="!isLinked"
      />
    </div>

    <AddSecretFileModal
      v-if="isAddModalOpen"
      :project="project"
      @close="isAddModalOpen = false"
      @added="secretsStore.refresh(project.id)"
    />
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref, watch } from 'vue';
  import { Boxes, FilePlus, RefreshCw, Search } from '@lucide/vue';
  import AddSecretFileModal from '@/components/AddSecretFileModal.vue';
  import LocalRepoRequired from '@/components/LocalRepoRequired.vue';
  import NoticeBanner from '@/components/NoticeBanner.vue';
  import SecretFileCard from '@/components/SecretFileCard.vue';
  import { useEncryptionStore } from '@/stores/encryption.store';
  import type { Notice } from '@/stores/notice.store';
  import { useSecretsStore } from '@/stores/secrets.store';
  import type { ProjectEntry } from '@/types';
  import { LOCK_MESSAGES } from '@/utils/shareLock';

  const { project } = defineProps<{ project: ProjectEntry }>();

  const encryptionStore = useEncryptionStore();
  const secretsStore = useSecretsStore();
  const search = ref('');
  const isAddModalOpen = ref(false);

  const isLinked = computed(() => !!project.localPath && !project.isRemoteOnly);

  /** What stops or limits syncing with the share, each fixed from Settings. */
  const shareNotices = computed<Notice[]>(() => {
    const { status, error } = encryptionStore;
    const texts = [
      error && `Could not check this share's encryption: ${error}`,
      status?.blocked && LOCK_MESSAGES[status.blocked],
      secretsStore.shareWarning,
    ];
    return texts.flatMap((text) => (text ? [{ kind: 'warning', text }] : []));
  });

  /** Where the project's secrets are on the share, naming only what is known about its encryption. */
  const shareFolder = computed(() => {
    const folder = `\\${project.remoteFolder || project.id}`;
    const { status } = encryptionStore;
    if (status?.state === 'on') return `${folder}\\vault`;
    const isPlain = status?.state === 'off' && status.blocked !== 'key-file-missing';
    return isPlain ? `${folder}\\secrets` : folder;
  });

  // A share that only refuses writes still scans, so the scan alone would not show it
  onMounted(() => void encryptionStore.refresh());

  // Not cloned here still lists the share's copies; linking or cloning rescans against the repo
  watch(
    () => [project.id, project.localPath] as const,
    ([projectId]) => void secretsStore.refresh(projectId),
    { immediate: true },
  );
</script>
