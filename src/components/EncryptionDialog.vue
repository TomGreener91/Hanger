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
        <fieldset class="min-w-0 space-y-4" :disabled="isBusy">
          <legend class="sr-only">{{ text.title }}</legend>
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
            <fieldset v-if="!needsRecoveryKey" class="flex flex-wrap items-center gap-x-4 gap-y-2">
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
          <div v-if="action === 'disable'" class="space-y-1.5">
            <label class="flex min-h-6 cursor-pointer items-start gap-2">
              <input
                v-model="isAcknowledged"
                type="checkbox"
                :class="CHECKBOX_CLASS"
                :aria-invalid="!!errors.acknowledged"
                :aria-describedby="errors.acknowledged ? `${formId}-acknowledged` : undefined"
              />
              I understand that anyone who can open the share will be able to read these secrets
            </label>
            <p
              v-if="errors.acknowledged"
              :id="`${formId}-acknowledged`"
              class="text-danger text-[11px] leading-normal"
            >
              {{ errors.acknowledged }}
            </p>
          </div>
        </fieldset>
        <div v-if="formError" :class="ERROR_CLASS" class="space-y-1" role="alert" tabindex="-1">
          <p>{{ formError }}</p>
          <p v-if="unusedKeyNote">{{ unusedKeyNote }}</p>
        </div>
      </form>

      <div v-else-if="step === 'recovery'" class="space-y-4">
        <h3 tabindex="-1" data-step class="focus:outline-none">Save the recovery key</h3>
        <p class="leading-relaxed">
          Keep this in your team's password manager. It is the only way in if the passphrase is
          forgotten, is needed to change or turn off encryption, and Hangar can't show it again. If
          you lose both, nobody can read the encrypted secrets.
        </p>
        <p v-if="action === 'rotate'" class="text-warning leading-relaxed">
          Save it as a new entry. Keep the current key until this finishes.
        </p>
        <div class="border-border bg-bg-base space-y-3 rounded-lg border p-3">
          <div class="space-y-1.5">
            <label :for="`${formId}-recovery`" class="text-text-main block text-xs font-medium">
              Recovery key
            </label>
            <textarea
              :id="`${formId}-recovery`"
              :value="recoveryKey"
              readonly
              rows="2"
              class="input resize-none font-mono text-sm leading-relaxed"
              @focus="($event.target as HTMLTextAreaElement).select()"
            />
          </div>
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
        <p v-if="result.keyNote" class="text-warning leading-relaxed">{{ result.keyNote }}</p>
        <p v-if="result.error" :class="ERROR_CLASS" role="alert">{{ result.error }}</p>

        <div v-if="result.failures.length" class="space-y-2">
          <ul :class="LIST_CLASS" aria-label="Files that need attention">
            <li v-for="failure in result.failures" :key="failure.path + failure.error">
              <span class="text-text-strong font-mono wrap-anywhere">{{ failure.path }}</span>
              <span class="text-danger block wrap-anywhere">{{ failure.error }}</span>
            </li>
          </ul>
          <p v-if="canResume || canRetry" class="leading-relaxed">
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
          :disabled="isBusy"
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
    OLD_KEY_DONE,
  } from '@/utils/encryptionText';

  type Step = 'form' | 'recovery' | 'running' | 'result';

  interface Outcome extends Pick<ChangeResult, 'failures' | 'skipped'> {
    heading: string;
    detail: string;
    /** Which recovery key to keep, when a new one was shown. */
    keyNote?: string;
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
  // Changing or removing the key is for whoever holds the recovery key, not everyone with the passphrase
  const needsRecoveryKey = ['rotate', 'change-passphrase', 'reset-passphrase', 'disable'].includes(
    action,
  );

  // As they were on opening, since the status behind the dialog moves on
  const stateBefore = store.status?.state;
  const plainFolders = store.status?.plainFolders ?? [];

  const step = ref<Step>('form');
  const isBusy = ref(false);
  const secretKind = ref<'passphrase' | 'recoveryKey'>(
    needsRecoveryKey ? 'recoveryKey' : 'passphrase',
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
  const errors = ref<{ current?: string; next?: string; repeat?: string; acknowledged?: string }>(
    {},
  );
  const result = ref<Outcome>({ heading: '', detail: '', failures: [], skipped: [] });
  const hasSucceeded = ref(false);
  /** What main found in the key file; undefined when this dialog's change is not on the share. */
  const started = ref<ChangeResult['started']>();
  /**
   * Set once this dialog's change was, or may have been, recorded on the share, and never cleared: from
   * then on its new secrets may be the live ones, whatever a later attempt reports.
   */
  const hasReachedShare = ref(false);

  const progress = computed(() => store.progress);
  // Files added while it runs are counted late, so `done` can pass `total`
  const doneCount = computed(() => Math.min(progress.value?.done ?? 0, progress.value?.total ?? 0));
  const progressText = computed(() =>
    progress.value?.total
      ? `${doneCount.value} of ${progress.value.total} files`
      : 'This can take a while on a large share.',
  );

  // Another PC's change may need secrets this dialog doesn't have, so only its own is resumed here
  const canResume = computed(
    () => !hasSucceeded.value && started.value === true && store.changeInProgress,
  );
  const canRetry = computed(
    () => !hasSucceeded.value && !hasReachedShare.value && !store.changeInProgress,
  );
  /** For a change that did not start, after its new recovery key may have been saved. */
  const unusedKeyNote = computed(() => {
    if (!recoveryKey.value || hasReachedShare.value) return '';
    const note = 'The new recovery key is not in use.';
    // If another PC replaced the key meanwhile, this one is locked out until it is given the new one
    const isKeyUnchanged = store.status?.state === 'on' && !store.status.blocked;
    return action === 'rotate' && isKeyUnchanged ? `${note} Your current one still works.` : note;
  });

  const currentLabel = computed(() => {
    if (secretKind.value === 'recoveryKey') {
      return action === 'rotate' ? 'Current recovery key' : 'Recovery key';
    }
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
      }
      if (chosen !== normalisePassphrase(repeat.value)) {
        found.repeat = "The passphrases don't match.";
      }
    }
    if (action === 'disable' && !isAcknowledged.value) {
      found.acknowledged = 'Tick this to turn encryption off.';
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

  /** Lock the form while it is worked on, moving focus off a field that is about to be disabled. */
  function holdForm() {
    isBusy.value = true;
    content.value?.querySelector<HTMLElement>('[data-step]')?.focus();
  }

  /**
   * Get the recovery key to show. Made once per dialog, so going back never invalidates one already
   * saved. The current secret is checked first, so nobody saves a key for a change that can't start.
   */
  async function prepareRecoveryKey() {
    holdForm();
    try {
      if (needsCurrent) await portalService.unlockShare(currentSecret());
      recoveryKey.value ||= await portalService.newRecoveryKey();
      await goTo('recovery');
    } catch (err) {
      // The error says which key works, and another PC may have replaced it since the dialog opened
      await store.refresh(true);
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
    holdForm();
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
    await runChange(requestChange);
  }

  /** Finish a change this dialog started. Its own new passphrase, if any, is the one in use. */
  async function resumeChange() {
    const secret: ShareSecret = makesRecoveryKey ? { passphrase: next.value } : currentSecret();
    await runChange(() => portalService.resumeEncryption(secret));
  }

  /** Run a change that rewrites files, with progress, and show how it ended. */
  async function runChange(request: () => Promise<ChangeResult>) {
    if (isBusy.value) return;
    isBusy.value = true;
    formError.value = '';
    void goTo('running');
    try {
      const res = await store.run(request);
      isBusy.value = false;
      hasSucceeded.value = res.success;
      started.value = res.started;
      if (res.started) hasReachedShare.value = true;
      const { failures, skipped, error } = res;
      result.value = { ...describe(res), failures, skipped, error };
      if (res.success) clearSecrets();
      await goTo('result');
    } catch (err) {
      isBusy.value = false;
      await showRejection(err);
    }
  }

  /**
   * Main only rejects when this request left nothing on the share. The form is shown again so it can be
   * corrected, unless another PC's change is in the way or the dialog's own change had already begun.
   */
  async function showRejection(err: unknown) {
    const wasStarted = hasReachedShare.value;
    started.value = undefined;
    const isOthers = store.changeInProgress && action !== 'resume';
    if (!wasStarted && !isOthers) return failForm(err);
    result.value = {
      heading: wasStarted ? 'The change could not be resumed' : 'Your change was not started',
      detail: wasStarted
        ? 'Close this and check the Encryption section in Settings for where it stands.'
        : `Another change to this share's encryption is in progress${startedBy()}. Close this and check with them.`,
      keyNote: wasStarted ? keepBothNote() : unusedKeyNote.value,
      error: readableMessage(err),
      failures: [],
      skipped: [],
    };
    await goTo('result');
  }

  /** Names whoever started the change in progress, if the key file says. */
  const startedBy = (): string =>
    store.status?.change ? `, started by ${store.status.change.by}` : '';

  /** For when it isn't settled which recovery key will be the one to keep. */
  function keepBothNote(until = 'this is finished'): string {
    if (!recoveryKey.value) return '';
    return action === 'rotate'
      ? `Keep both the old and the new recovery key until ${until}.`
      : `Keep the new recovery key until ${until}.`;
  }

  /** Say how a change ended, and which recovery key to keep. */
  function describe(res: ChangeResult): Pick<Outcome, 'heading' | 'detail' | 'keyNote'> {
    if (res.success) {
      const replacedKey = action === 'resume' && stateBefore === 'rotating';
      const detail = replacedKey ? `${text.value.done} ${OLD_KEY_DONE}` : text.value.done;
      return { heading: 'Finished', detail };
    }
    if (action === 'encrypt-plain') {
      return {
        heading: 'Some files need attention',
        detail: 'These could not be encrypted yet. No files are lost.',
      };
    }
    if (!hasReachedShare.value) {
      return {
        heading: 'Nothing was changed',
        detail: 'Hangar checked the share first and found files that would stop this partway.',
        keyNote: unusedKeyNote.value,
      };
    }
    if (res.started === 'replaced') {
      return {
        heading: 'Another PC changed encryption at the same time',
        detail: `This PC stopped so that only one change goes on${startedBy()}. Check with your team, then look at the Encryption section in Settings.`,
        keyNote: keepBothNote('the share has been checked'),
      };
    }
    if (res.started === 'unknown' || !store.status) {
      return {
        heading: 'The change may not be finished',
        detail:
          'Hangar could not check how far it got. No files are lost. Reconnect to the share, then use Check Again in Settings.',
        keyNote: keepBothNote(),
      };
    }
    if (!store.changeInProgress) {
      return {
        heading: 'The change is no longer in progress',
        detail:
          'It stopped on this PC, and another PC seems to have finished it. Check the Encryption section in Settings.',
        keyNote: keepBothNote(),
      };
    }
    return {
      heading: res.failures.length ? 'Some files need attention' : 'The change is not finished',
      detail: `Nobody can sync secrets until it is finished. No files are lost. ${
        res.failures.length ? 'Fix these, then resume.' : 'Resume to carry on.'
      }`,
      keyNote: keepBothNote(),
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
