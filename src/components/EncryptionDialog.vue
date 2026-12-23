<template>
  <BaseModal size="lg" :title="text.title" :locked="isBusy" @close="emit('close')">
    <template #icon>
      <AlertTriangle v-if="action === 'disable'" class="text-danger size-4" />
      <KeyRound v-else class="text-primary-fg size-4" />
    </template>

    <div ref="content" class="text-text-main space-y-4 p-5 text-xs">
      <form
        v-if="step === 'form'"
        :id="formId"
        class="space-y-4 focus:outline-none"
        tabindex="-1"
        data-step
        novalidate
        :aria-label="text.title"
        @submit.prevent="submitForm"
      >
        <ul class="list-outside list-disc space-y-1 ps-4 leading-relaxed">
          <li v-for="point in text.points" :key="point">{{ point }}</li>
        </ul>

        <ul
          v-if="action === 'encrypt-plain'"
          class="border-border bg-bg-base text-text-strong max-h-40 space-y-0.5 overflow-y-auto rounded-lg border p-3 font-mono"
          aria-label="Folders to encrypt"
        >
          <li v-for="folder in plainFolders" :key="folder" class="wrap-anywhere">{{ folder }}</li>
        </ul>

        <template v-if="needsCurrent">
          <fieldset
            v-if="action !== 'reset-passphrase'"
            class="flex flex-wrap items-center gap-x-4 gap-y-2"
          >
            <legend class="text-text-main mb-1.5 text-xs font-medium">Confirm with</legend>
            <label
              v-for="option in SECRET_KINDS"
              :key="option.value"
              class="flex min-h-6 cursor-pointer items-center gap-2"
            >
              <input
                v-model="secretKind"
                type="radio"
                :name="`${formId}-kind`"
                :value="option.value"
                class="border-border-strong bg-bg-base text-primary focus:ring-primary-fg focus:ring-offset-surface size-4"
                @change="clearCurrent"
              />
              {{ option.label }}
            </label>
          </fieldset>
          <SecretInput
            v-model="current"
            :label="currentLabel"
            :hint="currentHint"
            :error="errors.current"
            :visible="showSecrets"
          />
        </template>

        <template v-if="needsNew">
          <SecretInput
            v-model="next"
            label="New passphrase"
            :hint="`At least ${MIN_PASSPHRASE_LENGTH} characters. A few random words work well.`"
            :error="errors.next"
            :visible="showSecrets"
            autocomplete="new-password"
          />
          <SecretInput
            v-model="repeat"
            label="New passphrase again"
            :error="errors.repeat"
            :visible="showSecrets"
            autocomplete="new-password"
          />
        </template>

        <label
          v-if="needsCurrent || needsNew"
          class="flex min-h-6 w-fit cursor-pointer items-center gap-2"
        >
          <input v-model="showSecrets" type="checkbox" :class="CHECKBOX_CLASS" />
          Show what I type
        </label>
        <label v-if="action === 'disable'" class="flex min-h-6 cursor-pointer items-start gap-2">
          <input v-model="isAcknowledged" type="checkbox" :class="CHECKBOX_CLASS" />
          I understand that anyone who can open the share will be able to read these secrets
        </label>

        <p v-if="formError" :class="ERROR_CLASS" role="alert" tabindex="-1">{{ formError }}</p>
      </form>

      <div v-else-if="step === 'recovery'" class="space-y-4">
        <h3 tabindex="-1" data-step class="focus:outline-none">Save the recovery key</h3>
        <p class="leading-relaxed">
          Keep this in your team's password manager. It is the only way in if the passphrase is
          forgotten, and Hangar can't show it again. If you lose both, nobody can read the encrypted
          secrets.
        </p>
        <div class="border-border bg-bg-base space-y-3 rounded-lg border p-3">
          <code class="text-text-strong block font-mono text-sm leading-relaxed select-all">
            {{ recoveryKey }}
          </code>
          <div class="flex items-center gap-3">
            <button type="button" class="btn-secondary" @click="copyRecoveryKey">
              <Copy class="size-3.5" aria-hidden="true" />
              <span>Copy</span>
            </button>
            <span role="status" :class="copyFailed ? 'text-danger' : 'text-success'">
              {{ copyMessage }}
            </span>
          </div>
        </div>
        <p class="text-text-muted leading-relaxed">
          This key only works once you start. If you close this first, you will be given a different
          one next time.
        </p>
        <label class="flex min-h-6 w-fit cursor-pointer items-center gap-2">
          <input v-model="isRecoverySaved" type="checkbox" :class="CHECKBOX_CLASS" />
          I have saved this
        </label>
      </div>

      <div v-else-if="step === 'running'" class="space-y-3">
        <h3 tabindex="-1" data-step class="focus:outline-none">
          {{ progress?.total ? 'Working through the files' : 'Checking the share' }}
        </h3>
        <div
          class="bg-bg-base border-border-strong h-2.5 overflow-hidden rounded-full border"
          role="progressbar"
          :aria-label="text.title"
          aria-valuemin="0"
          :aria-valuemax="progress?.total || undefined"
          :aria-valuenow="progress?.total ? doneCount : undefined"
          :aria-valuetext="progress?.total ? progressText : 'Checking the share'"
        >
          <div
            class="bg-primary-fg h-full motion-safe:transition-[width]"
            :style="{ width: `${progress?.total ? (doneCount / progress.total) * 100 : 0}%` }"
          />
        </div>
        <p class="text-text-muted">{{ progressText }}</p>
        <p class="leading-relaxed">
          Keep Hangar open and stay connected to the share. If this is interrupted no files are
          lost, and it can be resumed.
        </p>
      </div>

      <div v-else class="space-y-4">
        <h3 tabindex="-1" data-step class="focus:outline-none">{{ result.heading }}</h3>
        <p class="leading-relaxed">{{ result.detail }}</p>
        <p v-if="result.error" :class="ERROR_CLASS" role="alert">{{ result.error }}</p>

        <div v-if="result.failures.length" class="space-y-2">
          <ul :class="LIST_CLASS" aria-label="Files that need attention">
            <li v-for="failure in result.failures" :key="failure.path + failure.error">
              <span class="text-text-strong font-mono wrap-anywhere">{{ failure.path }}</span>
              <span class="text-danger block wrap-anywhere">{{ failure.error }}</span>
            </li>
          </ul>
          <p class="leading-relaxed">
            If a file can't be read, move it somewhere safe off the share, then
            {{ canResume ? 'resume' : 'try again' }}.
          </p>
        </div>

        <div v-if="result.skipped.length" class="space-y-2">
          <p class="leading-relaxed">
            Nothing was changed in these folders. Either Hangar doesn't recognise them as its
            projects or it could not open them. If one belongs to your team, its secrets have not
            been converted.
          </p>
          <ul :class="LIST_CLASS" aria-label="Folders left as they were">
            <li v-for="folder in result.skipped" :key="folder" class="font-mono wrap-anywhere">
              {{ folder }}
            </li>
          </ul>
        </div>
      </div>
    </div>

    <template v-if="step !== 'running'" #footer>
      <template v-if="step === 'form'">
        <button type="button" class="btn-secondary" :disabled="isBusy" @click="emit('close')">
          Cancel
        </button>
        <button
          type="submit"
          :form="formId"
          :class="action === 'disable' ? 'btn-danger' : 'btn-solid'"
          :disabled="isBusy || (action === 'disable' && !isAcknowledged)"
        >
          <RefreshCw v-if="isBusy" class="size-3.5 animate-spin" aria-hidden="true" />
          <span>{{ makesRecoveryKey ? 'Continue' : text.confirm }}</span>
        </button>
      </template>
      <template v-else-if="step === 'recovery'">
        <button type="button" class="btn-secondary" @click="goTo('form')">Back</button>
        <button type="button" class="btn-solid" :disabled="!isRecoverySaved" @click="startChange">
          {{ text.confirm }}
        </button>
      </template>
      <template v-else>
        <button type="button" class="btn-secondary" @click="emit('close')">Close</button>
        <button v-if="canResume" type="button" class="btn-solid" @click="resumeChange">
          Resume
        </button>
        <button v-else-if="canRetry" type="button" class="btn-solid" @click="goTo('form')">
          Try Again
        </button>
      </template>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef } from 'vue';
  import { AlertTriangle, Copy, KeyRound, RefreshCw } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import SecretInput from '@/components/SecretInput.vue';
  import type { ChangeResult, ShareSecret } from '@/types';
  import { portalService } from '@/services/portal.service';
  import { useEncryptionStore } from '@/stores/encryption.store';
  import { readableMessage, useNoticeStore } from '@/stores/notice.store';
  import {
    ACTION_TEXT,
    type EncryptionAction,
    MIN_PASSPHRASE_LENGTH,
    normalisePassphrase,
  } from '@/utils/encryptionText';

  type Step = 'form' | 'recovery' | 'running' | 'result';

  interface Outcome extends Pick<ChangeResult, 'failures' | 'skipped'> {
    heading: string;
    detail: string;
    error?: string;
  }

  const { action } = defineProps<{ action: EncryptionAction }>();
  const emit = defineEmits<{ (e: 'close'): void }>();

  const SECRET_KINDS = [
    { value: 'passphrase', label: 'Passphrase' },
    { value: 'recoveryKey', label: 'Recovery key' },
  ] as const;
  const CHECKBOX_CLASS =
    'border-border-strong bg-bg-base text-primary focus:ring-primary-fg focus:ring-offset-surface size-4 shrink-0 rounded';
  const ERROR_CLASS =
    'border-danger/40 bg-danger/15 text-text-main rounded-lg border p-3 leading-relaxed wrap-anywhere focus:outline-none';
  const LIST_CLASS =
    'border-border bg-bg-base max-h-48 space-y-2 overflow-y-auto rounded-lg border p-3';

  const store = useEncryptionStore();
  const noticeStore = useNoticeStore();
  const formId = useId();
  const content = useTemplateRef<HTMLDivElement>('content');

  const text = computed(() => ACTION_TEXT[action]);
  const needsNew = ['enable', 'rotate', 'change-passphrase', 'reset-passphrase'].includes(action);
  const needsCurrent = !['enable', 'encrypt-plain', 'acknowledge'].includes(action);
  const makesRecoveryKey = action === 'enable' || action === 'rotate';

  // As they were on opening, since the status behind the dialog moves on
  const stateBefore = store.status?.state;
  const plainFolders = store.status?.plainFolders ?? [];

  const step = ref<Step>('form');
  const isBusy = ref(false);
  const secretKind = ref<'passphrase' | 'recoveryKey'>(
    action === 'reset-passphrase' ? 'recoveryKey' : 'passphrase',
  );
  const current = ref('');
  const next = ref('');
  const repeat = ref('');
  const recoveryKey = ref('');
  const showSecrets = ref(false);
  const isAcknowledged = ref(false);
  const isRecoverySaved = ref(false);
  const copyMessage = ref('');
  const copyFailed = ref(false);
  const formError = ref('');
  const errors = ref<{ current?: string; next?: string; repeat?: string }>({});
  const result = ref<Outcome>({ heading: '', detail: '', failures: [], skipped: [] });
  const hasSucceeded = ref(false);

  const progress = computed(() => store.progress);
  // Files added while it runs are counted late, so `done` can pass `total`
  const doneCount = computed(() => Math.min(progress.value?.done ?? 0, progress.value?.total ?? 0));
  const progressText = computed(() =>
    progress.value?.total
      ? `${doneCount.value} of ${progress.value.total} files`
      : 'This can take a while on a large share.',
  );

  const canResume = computed(() => !hasSucceeded.value && store.changeInProgress);
  // Without a status nobody knows whether it started, so starting again is not offered
  const canRetry = computed(() => !hasSucceeded.value && !!store.status);

  const currentLabel = computed(() => {
    if (secretKind.value === 'recoveryKey') return 'Recovery key';
    return action === 'unlock' || action === 'resume' ? 'Team passphrase' : 'Current passphrase';
  });
  const currentHint = computed(() =>
    action === 'resume' && stateBefore !== 'disabling'
      ? 'Use the new passphrase or recovery key that was chosen when this change was started.'
      : '',
  );

  /** The secret that opens the share as it is now. */
  const currentSecret = (): ShareSecret =>
    secretKind.value === 'passphrase'
      ? { passphrase: current.value }
      : { recoveryKey: current.value };

  /** Move to a step and put focus on its message or heading, as the old step's controls are gone. */
  async function goTo(target: Step) {
    step.value = target;
    await nextTick();
    const start =
      content.value?.querySelector<HTMLElement>('form [role="alert"]') ??
      content.value?.querySelector<HTMLElement>('[data-step]');
    start?.focus();
  }

  /** A half-typed passphrase makes no sense as a recovery key, or the other way round. */
  function clearCurrent() {
    current.value = '';
    errors.value = { ...errors.value, current: undefined };
  }

  /** Check what was typed, showing each problem under its field. */
  function validate(): boolean {
    const found: typeof errors.value = {};
    if (needsCurrent && !current.value.trim()) {
      found.current = `Enter the ${currentLabel.value.toLowerCase()}.`;
    }
    if (needsNew) {
      const chosen = normalisePassphrase(next.value);
      if ([...chosen].length < MIN_PASSPHRASE_LENGTH) {
        found.next = `Use at least ${MIN_PASSPHRASE_LENGTH} characters.`;
      } else if (
        needsCurrent &&
        secretKind.value === 'passphrase' &&
        chosen === normalisePassphrase(current.value)
      ) {
        found.next = 'Choose a passphrase that is different from the current one.';
      }
      if (chosen !== normalisePassphrase(repeat.value)) {
        found.repeat = "The passphrases don't match.";
      }
    }
    errors.value = found;
    return Object.keys(found).length === 0;
  }

  /** Go on from the form: to the recovery key when a new one is needed, otherwise straight to work. */
  async function submitForm() {
    if (isBusy.value) return;
    formError.value = '';
    if (!validate()) {
      await nextTick();
      content.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    if (makesRecoveryKey) await prepareRecoveryKey();
    else if (['disable', 'resume', 'encrypt-plain'].includes(action)) await startChange();
    else await applyToThisShare();
  }

  /** Show an error on the form and move focus to it. */
  async function failForm(err: unknown) {
    formError.value = readableMessage(err);
    await goTo('form');
  }

  /**
   * Get the recovery key to show. Made once per dialog, so going back never invalidates one already
   * saved. The current secret is checked first, so nobody saves a key for a change that can't start.
   */
  async function prepareRecoveryKey() {
    isBusy.value = true;
    try {
      if (needsCurrent) await portalService.unlockShare(currentSecret());
      recoveryKey.value ||= await portalService.newRecoveryKey();
      await goTo('recovery');
    } catch (err) {
      await failForm(err);
    } finally {
      isBusy.value = false;
    }
  }

  /** Copy the recovery key, saying so for screen readers as well. */
  async function copyRecoveryKey() {
    try {
      await navigator.clipboard.writeText(recoveryKey.value);
      copyFailed.value = false;
      copyMessage.value = 'Copied';
    } catch {
      copyFailed.value = true;
      copyMessage.value = 'Could not copy. Select the key and copy it yourself.';
    }
  }

  /** Actions that finish at once and touch no files: close on success, stay on the form otherwise. */
  async function applyToThisShare() {
    isBusy.value = true;
    try {
      await store.run(() => {
        if (action === 'acknowledge') return portalService.acknowledgePlainShare();
        if (action === 'unlock') return portalService.unlockShare(currentSecret());
        return portalService.changePassphrase(currentSecret(), next.value);
      });
      isBusy.value = false;
      noticeStore.showInfo(text.value.done);
      emit('close');
    } catch (err) {
      isBusy.value = false;
      await failForm(err);
    }
  }

  /** Call the service for the change this dialog is for. */
  function requestChange(): Promise<ChangeResult> {
    if (action === 'enable') return portalService.enableEncryption(next.value, recoveryKey.value);
    if (action === 'rotate') {
      return portalService.rotateEncryptionKey(currentSecret(), next.value, recoveryKey.value);
    }
    if (action === 'disable') return portalService.disableEncryption(currentSecret());
    if (action === 'resume') return portalService.resumeEncryption(currentSecret());
    return portalService.encryptPlainFolders();
  }

  /** Start the change and show how it ends. */
  async function startChange() {
    await runChange(requestChange, action !== 'resume');
  }

  /** Finish a change this dialog started. Replacing the key already made the new passphrase the valid one. */
  async function resumeChange() {
    const secret: ShareSecret = makesRecoveryKey ? { passphrase: next.value } : currentSecret();
    await runChange(() => portalService.resumeEncryption(secret), true);
  }

  /**
   * Run a change that rewrites files, with progress. An error returns to the form when it is certain
   * nothing is under way, so what was typed can be corrected.
   */
  async function runChange(request: () => Promise<ChangeResult>, mayHaveStarted: boolean) {
    if (isBusy.value) return;
    isBusy.value = true;
    formError.value = '';
    void goTo('running');
    try {
      const res = await store.run(request);
      isBusy.value = false;
      hasSucceeded.value = res.success;
      result.value = { ...describe(res), failures: res.failures, skipped: res.skipped };
      if (res.success) clearSecrets();
      await goTo('result');
    } catch (err) {
      isBusy.value = false;
      if (!mayHaveStarted || (store.status && !store.changeInProgress)) return failForm(err);
      result.value = {
        heading: store.status ? 'The change is not finished' : 'The change may not be finished',
        detail: store.status
          ? 'No files are lost. Nobody can sync secrets until it is finished.'
          : 'Hangar could not check how far it got. No files are lost. Reconnect to the share, then use Check Again in Settings.',
        error: readableMessage(err),
        failures: [],
        skipped: [],
      };
      await goTo('result');
    }
  }

  /** Say how a change ended. A refused one can leave everything as it was, which must not read as half done. */
  function describe(res: ChangeResult): Pick<Outcome, 'heading' | 'detail'> {
    if (res.success) return { heading: 'Finished', detail: text.value.done };
    if (!store.status) {
      return {
        heading: 'The change may not be finished',
        detail:
          'Some files need attention, and Hangar could not check how far it got. Reconnect to the share, then use Check Again in Settings.',
      };
    }
    if (store.changeInProgress) {
      return {
        heading: 'Some files need attention',
        detail:
          'The change is not finished, and nobody can sync secrets until it is. No files are lost. Fix these, then resume.',
      };
    }
    if (action === 'encrypt-plain') {
      return {
        heading: 'Some files need attention',
        detail: 'These could not be encrypted yet. No files are lost.',
      };
    }
    return {
      heading: 'Nothing was changed',
      detail: 'Hangar checked the share first and found files that would stop this partway.',
    };
  }

  /** Forget every passphrase and recovery key this dialog holds. */
  function clearSecrets() {
    current.value = '';
    next.value = '';
    repeat.value = '';
    recoveryKey.value = '';
  }

  onBeforeUnmount(clearSecrets);
</script>
