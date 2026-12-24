<template>
  <section class="card space-y-3 p-5" aria-labelledby="encryption-heading">
    <div class="flex items-center gap-2">
      <Lock class="text-primary-fg size-4" />
      <h3
        id="encryption-heading"
        ref="heading"
        tabindex="-1"
        class="focus-visible:ring-primary-fg rounded focus:outline-none focus-visible:ring-2"
      >
        Encryption
      </h3>
      <span v-if="badge" class="badge" :class="badge.class">{{ badge.label }}</span>
    </div>

    <div class="space-y-2 text-xs leading-relaxed" role="status">
      <template v-if="store.error">
        <p class="text-danger wrap-anywhere">
          Could not check this share's encryption: {{ store.error }}
        </p>
        <p class="text-text-muted">Encryption can't be changed until this is fixed.</p>
      </template>
      <p v-else-if="!status" class="text-text-muted">Checking the share...</p>

      <template v-else-if="status.blocked === 'key-file-missing'">
        <p class="text-warning">
          This share was encrypted, but its key file
          <code class="font-mono">.hangar-key.json</code> is missing.
        </p>
        <p class="text-text-main">
          Restore it to
          <code class="font-mono wrap-anywhere">{{ configStore.networkRoot }}</code>
          from a file server backup. Without it, Hangar can't unlock the secrets on new PCs or save
          to the share.
        </p>
      </template>
      <template v-else-if="store.changeInProgress">
        <p class="text-warning">{{ CHANGE_TEXT[status.state] }}</p>
        <p class="text-text-main">
          <template v-if="status.change">
            Started by <strong class="text-text-strong">{{ status.change.by }}</strong>
            {{ formatTimeAgo(status.change.startedAt)
            }}<template v-if="startedAt"> ({{ startedAt }})</template>.
          </template>
          Nobody can sync secrets until it finishes. If it has stopped, anyone with the passphrase
          or the master key file can resume it.
        </p>
      </template>
      <template v-else-if="status.blocked === 'confirm-plain'">
        <p class="text-warning">Encryption was turned off for this share.</p>
        <p class="text-text-main">
          This PC last saw it encrypted, so it won't save secrets to the share as plain text until
          you confirm that is right.
        </p>
      </template>
      <template v-else-if="status.blocked === 'needs-passphrase'">
        <p class="text-warning">This PC needs the team passphrase to use the share's secrets.</p>
        <p class="text-text-main">
          It is new to this share, or the passphrase or key has changed since it was last unlocked.
        </p>
      </template>
      <p v-else-if="status.state === 'on'" class="text-text-main">
        Secrets on the share are encrypted, and this PC is unlocked. Changes here affect everyone
        who uses the share.
      </p>
      <p v-else class="text-text-main">
        Anyone who can open the share can read its secrets. Turn encryption on to protect them with
        a team passphrase. This affects everyone who uses the share.
      </p>
    </div>

    <p v-if="status?.masterKeyFingerprint" class="text-text-muted text-xs leading-relaxed">
      Master key fingerprint:
      <code class="text-text-main font-mono">{{ status.masterKeyFingerprint }}</code
      >. The first line of the team's master key file should say the same.
    </p>

    <div class="flex flex-wrap items-center gap-2">
      <button
        v-for="button in buttons"
        :key="button.action"
        type="button"
        :class="button.primary ? 'btn-primary' : 'btn-secondary'"
        @click="openDialog(button.action)"
      >
        {{ button.label }}
      </button>
      <button v-if="canCheckAgain" type="button" class="btn-secondary" @click="checkAgain">
        <RefreshCw
          class="text-primary-fg size-3.5"
          :class="{ 'animate-spin': store.isLoading }"
          aria-hidden="true"
        />
        <span>Check Again</span>
      </button>
    </div>

    <div
      v-if="status?.plainFolders.length"
      class="border-warning/40 bg-warning/10 space-y-2 rounded-lg border p-3 text-xs"
    >
      <p class="text-text-main leading-relaxed">
        These folders still hold unencrypted secrets, probably saved by an older version of Hangar.
        They are not synced.
      </p>
      <ul class="text-text-strong max-h-40 space-y-0.5 overflow-y-auto font-mono">
        <li v-for="folder in status.plainFolders" :key="folder" class="wrap-anywhere">
          {{ folder }}
        </li>
      </ul>
      <button type="button" class="btn-secondary" @click="openAction = 'encrypt-plain'">
        Encrypt Them
      </button>
    </div>
    <p v-if="status?.plainFoldersError" class="text-warning text-xs wrap-anywhere">
      Could not check the share for unencrypted folders: {{ status.plainFoldersError }}
    </p>

    <EncryptionDialog v-if="openAction" :action="openAction" @close="closeDialog" />
  </section>
</template>

<script setup lang="ts">
  import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue';
  import { onBeforeRouteLeave } from 'vue-router';
  import { Lock, RefreshCw } from '@lucide/vue';
  import EncryptionDialog from '@/components/EncryptionDialog.vue';
  import { useConfigStore } from '@/stores/config.store';
  import { useEncryptionStore } from '@/stores/encryption.store';
  import { CHANGE_TEXT, type EncryptionAction } from '@/utils/encryptionText';
  import { formatTimeAgo } from '@/utils/time';

  interface ActionButton {
    action: EncryptionAction;
    label: string;
    primary?: boolean;
  }

  const ON_BUTTONS: ActionButton[] = [
    { action: 'change-passphrase', label: 'Change Passphrase' },
    { action: 'rotate', label: 'Replace Key' },
    { action: 'replace-master', label: 'Replace Master Key' },
    { action: 'disable', label: 'Turn Off' },
  ];

  const configStore = useConfigStore();
  const store = useEncryptionStore();
  const heading = useTemplateRef<HTMLHeadingElement>('heading');
  const openAction = ref<EncryptionAction | null>(null);

  const status = computed(() => store.status);

  /** Local date and time a change began; anyone can edit the key file, so it may not be a date. */
  const startedAt = computed(() => {
    const date = new Date(status.value?.change?.startedAt ?? '');
    return Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  });

  const badge = computed(() => {
    if (!status.value) return null;
    if (status.value.blocked) {
      const label = store.changeInProgress ? 'Change in progress' : 'Needs attention';
      return { label, class: 'border-warning/40 bg-warning/15 text-warning' };
    }
    return status.value.state === 'on'
      ? { label: 'On', class: 'border-success/40 bg-success/15 text-success' }
      : { label: 'Off', class: 'border-border-strong bg-bg-base text-text-main' };
  });

  /** What can be done now. A blocked share is checked first, as its state alone can read as off. */
  const buttons = computed<ActionButton[]>(() => {
    if (!status.value) return [];
    switch (status.value.blocked) {
      case 'key-file-missing':
        return [];
      case 'change-in-progress':
        return [{ action: 'resume', label: 'Resume', primary: true }];
      case 'confirm-plain':
        return [{ action: 'acknowledge', label: 'Continue Without Encryption' }];
      case 'needs-passphrase':
        return [
          { action: 'unlock', label: 'Unlock', primary: true },
          { action: 'reset-passphrase', label: 'Forgot Passphrase' },
        ];
      default:
        return status.value.state === 'on'
          ? ON_BUTTONS
          : [{ action: 'enable', label: 'Turn On', primary: true }];
    }
  });

  /** Only where someone else's action, or a repair outside Hangar, can change the answer. */
  const canCheckAgain = computed(
    () =>
      !!store.error ||
      !!status.value?.plainFoldersError ||
      status.value?.blocked === 'key-file-missing' ||
      store.changeInProgress,
  );

  /** Keep keyboard users in this section when the button they used has gone. */
  async function keepFocus() {
    await nextTick();
    if (!document.activeElement || document.activeElement === document.body) {
      heading.value?.focus();
    }
  }

  /** Read the status again on request. */
  async function checkAgain() {
    if (store.isLoading) return;
    await store.refresh(true);
    await keepFocus();
  }

  /** Open a dialog. Turning on says which master key it will use, so that is checked again first. */
  async function openDialog(action: EncryptionAction) {
    if (action === 'enable') {
      await store.refresh(true);
      await keepFocus();
      if (!buttons.value.some((button) => button.action === action)) return;
    }
    openAction.value = action;
  }

  /** Close the dialog, which hands focus back to the button that opened it if it is still there. */
  async function closeDialog() {
    openAction.value = null;
    await keepFocus();
  }

  // The dialog is the only place that lists what failed, so Back must not close it during a change
  onBeforeRouteLeave(() => !store.isChanging);

  onMounted(() => void store.refresh());
  // Another share has its own key file
  watch(
    () => configStore.networkRoot,
    () => void store.reset(),
  );
</script>
