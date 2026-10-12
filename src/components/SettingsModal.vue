<template>
  <BaseModal title="Network Share Storage" @close="close">
    <template #icon>
      <HardDrive class="text-primary-fg size-4" />
    </template>

    <form id="settings-form" class="space-y-4 p-5" @submit.prevent="handleSave">
      <div>
        <label for="network-root" class="text-text-main mb-1 block text-xs font-medium">
          Network Share Base Path
        </label>
        <div class="flex gap-2">
          <input
            id="network-root"
            v-model="rootInput"
            type="text"
            placeholder="e.g. O:\Shared\Development_Envs or \\server\share\Development_Envs"
            class="input flex-1 font-mono"
          />
          <button type="button" class="btn-secondary" @click="handleBrowse">
            <Folder class="text-primary-fg size-3.5" />
            <span>Browse</span>
          </button>
        </div>
        <p class="text-text-subtle mt-1.5 text-[11px] leading-normal">
          Root folder where team secret files and automatic snapshots are mirrored. Saved on this
          machine only, so each PC can point at its own drive letter or path.
        </p>
      </div>

      <div class="border-border bg-bg-base text-text-muted space-y-1 rounded-lg border p-3 text-xs">
        <p class="text-text-strong flex items-center gap-1.5 font-medium">
          <CheckCircle2 class="text-success size-3.5" />
          <span>Automatic Snapshot Protection</span>
        </p>
        <p class="text-text-subtle text-[11px]">
          Before overwriting any secret file on the share, a timestamped snapshot is archived in
          <code class="text-primary-fg">.history/</code>.
        </p>
      </div>
    </form>

    <template #footer>
      <button class="btn-secondary" @click="close">Cancel</button>
      <button
        type="submit"
        form="settings-form"
        class="btn-primary"
        :disabled="!rootInput.trim() || isSaving"
      >
        Save Changes
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { ref } from 'vue';
  import { CheckCircle2, Folder, HardDrive } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import { portalService } from '@/services/portal.service';
  import { useConfigStore } from '@/stores/config.store';
  import { useSecretsStore } from '@/stores/secrets.store';
  import { useUiStore } from '@/stores/ui.store';

  const configStore = useConfigStore();
  const secretsStore = useSecretsStore();
  const uiStore = useUiStore();

  // Mounted fresh on every open, so this always starts from the saved value
  const rootInput = ref(configStore.networkRoot);
  const isSaving = ref(false);

  /** Close the dialog. */
  function close() {
    uiStore.isSettingsOpen = false;
  }

  /** Pick the share folder with the native folder dialog. */
  async function handleBrowse() {
    const dir = await portalService.selectDirectory();
    if (dir) rootInput.value = dir;
  }

  /** Save the new share root and rescan the open project against it. */
  async function handleSave() {
    if (!rootInput.value.trim()) return;
    isSaving.value = true;
    try {
      if (!(await configStore.setNetworkRoot(rootInput.value.trim()))) return;
      close();
      await secretsStore.refresh();
    } finally {
      isSaving.value = false;
    }
  }
</script>
