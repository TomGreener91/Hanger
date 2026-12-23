<template>
  <main class="flex flex-1 flex-col overflow-hidden">
    <header class="page-header">
      <div>
        <div class="flex items-center gap-2">
          <h2>Settings</h2>
        </div>
        <p class="page-subtitle">Saved on this machine only</p>
      </div>
    </header>

    <div class="flex-1 space-y-6 overflow-y-auto p-6">
      <section class="card space-y-3 p-5" aria-labelledby="share-heading">
        <div class="flex items-center gap-2">
          <HardDrive class="text-primary-fg size-4" />
          <h3 id="share-heading">Network Share Storage</h3>
        </div>
        <p v-if="!configStore.networkRoot" class="text-warning text-xs">
          Choose the team share folder to start syncing secrets and bookmarks.
        </p>

        <form class="space-y-1.5" @submit.prevent="handleSaveRoot">
          <label for="network-root" class="text-text-main block text-xs font-medium">
            Network Share Base Path
          </label>
          <div class="flex gap-2">
            <input
              id="network-root"
              v-model="rootInput"
              type="text"
              placeholder="e.g. S:\Shared\Development_Envs or \\server\share\Development_Envs"
              class="input flex-1 font-mono"
            />
            <button type="button" class="btn-secondary" @click="handleBrowse">
              <Folder class="text-primary-fg size-3.5" />
              <span>Browse</span>
            </button>
            <button type="submit" class="btn-primary" :disabled="!canSaveRoot">Save</button>
          </div>
          <p class="text-text-subtle text-[11px] leading-normal">
            Root folder where team secret files and automatic snapshots are mirrored. Each PC can
            point at its own drive letter or path.
          </p>
        </form>
      </section>

      <EncryptionSettings v-if="configStore.networkRoot" />

      <section
        v-if="!isMac"
        class="card flex flex-wrap items-center justify-between gap-4 p-5"
        aria-labelledby="close-heading"
      >
        <div class="min-w-0 space-y-1">
          <h3 id="close-heading">Close Behavior</h3>
          <p class="muted">Choose what happens when you click the window close button.</p>
        </div>
        <fieldset
          class="border-border bg-bg-base flex rounded-lg border p-0.5"
          aria-labelledby="close-heading"
        >
          <label
            v-for="option in CLOSE_OPTIONS"
            :key="option.value"
            class="text-text-muted hover:text-text-strong has-checked:bg-surface-hover has-checked:text-text-strong has-focus-visible:ring-primary-fg cursor-pointer rounded-md px-3 py-1.5 text-xs transition has-focus-visible:ring-2"
          >
            <input
              v-model="closeBehavior"
              type="radio"
              name="close-behavior"
              :value="option.value"
              class="sr-only"
              @change="handleCloseBehaviorChange"
            />
            {{ option.label }}
          </label>
        </fieldset>
      </section>

      <section
        class="card flex flex-wrap items-center justify-between gap-4 p-5"
        aria-labelledby="about-heading"
      >
        <div class="min-w-0 space-y-1">
          <h3 id="about-heading">Hangar {{ update.currentVersion }}</h3>
          <p class="muted">Project secrets sync and launch hub for your team share.</p>
          <p v-if="statusText" class="text-xs" :class="statusClass" role="status">
            {{ statusText }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            v-if="update.status === 'ready'"
            class="btn-primary"
            :disabled="isSyncing"
            :title="isSyncing ? 'Waiting for the current sync to finish' : undefined"
            @click="updateStore.install()"
          >
            <RotateCw class="size-3.5" />
            <span>Restart to Update</span>
          </button>
          <button
            v-else-if="update.status === 'available' || update.status === 'downloading'"
            class="btn-primary"
            :disabled="update.status === 'downloading' || !update.canInstall"
            :title="update.canInstall ? undefined : 'Only installed builds can update in place'"
            @click="updateStore.download()"
          >
            <Download
              class="size-3.5"
              :class="{ 'animate-pulse': update.status === 'downloading' }"
            />
            <span>
              {{ update.status === 'downloading' ? 'Downloading' : 'Update to' }}
              v{{ update.latestVersion }}
            </span>
          </button>
          <button
            v-else
            class="btn-secondary"
            :disabled="update.status === 'checking'"
            @click="updateStore.check()"
          >
            <RefreshCw
              class="text-primary-fg size-3.5"
              :class="{ 'animate-spin': update.status === 'checking' }"
            />
            <span>{{ update.status === 'checking' ? 'Checking...' : 'Check for Updates' }}</span>
          </button>

          <button
            v-if="update.releaseUrl && update.status !== 'up-to-date'"
            class="btn-secondary"
            @click="openLink(update.releaseUrl)"
          >
            <ScrollText class="size-3.5" />
            <span>Release Notes</span>
          </button>
          <button class="btn-secondary" @click="openLink(`${REPO_URL}/issues/new`)">
            <Bug class="size-3.5" />
            <span>Report Issue</span>
          </button>
          <button class="btn-secondary" @click="openLink(REPO_URL)">
            <ExternalLink class="size-3.5" />
            <span>GitHub</span>
          </button>
        </div>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
  import {
    Bug,
    Download,
    ExternalLink,
    Folder,
    HardDrive,
    RefreshCw,
    RotateCw,
    ScrollText,
  } from '@lucide/vue';
  import EncryptionSettings from '@/components/EncryptionSettings.vue';
  import type { CloseBehavior } from '@/types';
  import { portalService } from '@/services/portal.service';
  import { useConfigStore } from '@/stores/config.store';
  import { useHubStore } from '@/stores/hub.store';
  import { useNoticeStore } from '@/stores/notice.store';
  import { useSecretsStore } from '@/stores/secrets.store';
  import { useUpdateStore } from '@/stores/update.store';

  const REPO_URL = 'https://github.com/TomGreener91/Hanger';

  const configStore = useConfigStore();
  const hubStore = useHubStore();
  const noticeStore = useNoticeStore();
  const secretsStore = useSecretsStore();
  const updateStore = useUpdateStore();

  const update = computed(() => updateStore.state);
  const isSyncing = computed(() => secretsStore.isSyncing || hubStore.isSyncing);

  const statusText = computed(() => {
    const { status, latestVersion, error } = update.value;
    if (status === 'up-to-date') return "You're on the latest version.";
    if (status === 'available') {
      return update.value.canInstall
        ? `Version ${latestVersion} is available.`
        : `Version ${latestVersion} is available. Download it from the release page.`;
    }
    if (status === 'downloading') return `Downloading version ${latestVersion} in the background.`;
    if (status === 'ready') return `Version ${latestVersion} is ready. Restart Hangar to finish.`;
    if (status === 'error') return error ?? 'Update failed.';
    return '';
  });
  const statusClass = computed(() =>
    update.value.status === 'error' ? 'text-danger' : 'text-text-main',
  );

  const rootInput = ref(configStore.networkRoot);
  // Opened before settings finished loading (first run, reload on #/settings): fill in once known
  watch(
    () => configStore.networkRoot,
    (root) => {
      if (!rootInput.value) rootInput.value = root;
    },
  );
  const isSavingRoot = ref(false);
  const canSaveRoot = computed(
    () =>
      !isSavingRoot.value &&
      !!rootInput.value.trim() &&
      rootInput.value.trim() !== configStore.networkRoot,
  );

  /** Pick the share folder with the native folder dialog. */
  async function handleBrowse() {
    const dir = await portalService.selectDirectory();
    if (dir) rootInput.value = dir;
  }

  /** Save the new share root and rescan the open project against it. */
  async function handleSaveRoot() {
    if (!canSaveRoot.value) return;
    isSavingRoot.value = true;
    try {
      if (!(await configStore.setNetworkRoot(rootInput.value.trim()))) return;
      noticeStore.showInfo('Network share saved.');
      await secretsStore.refresh();
    } finally {
      isSavingRoot.value = false;
    }
  }

  // macOS keeps apps alive after the window closes, so the option only exists on Windows and Linux
  const isMac = navigator.userAgent.includes('Mac');
  const CLOSE_OPTIONS: { value: CloseBehavior; label: string }[] = [
    { value: 'ask', label: 'Ask each time' },
    { value: 'tray', label: 'Minimize to tray' },
    { value: 'quit', label: 'Quit app' },
  ];
  const closeBehavior = ref<CloseBehavior>('ask');

  async function handleCloseBehaviorChange() {
    try {
      await portalService.setCloseBehavior(closeBehavior.value);
    } catch (err) {
      noticeStore.showError(err, 'Could not save close behavior');
      closeBehavior.value = await portalService.getCloseBehavior();
    }
  }

  async function openLink(url: string) {
    try {
      await portalService.openUrl(url);
    } catch (err) {
      noticeStore.showError(err, 'Could not open link');
    }
  }

  const stopCloseBehaviorUpdates = portalService.onCloseBehavior(
    (value) => (closeBehavior.value = value),
  );
  onUnmounted(stopCloseBehaviorUpdates);

  onMounted(() => {
    void updateStore.load();
    void portalService.getCloseBehavior().then((value) => (closeBehavior.value = value));
  });
</script>
