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
            <li v-for="point in points" :key="point">{{ point }}</li>
          </ul>

          <p v-if="reusedFingerprint">
            Master key fingerprint:
            <code class="text-text-strong font-mono">{{ reusedFingerprint }}</code>
          </p>

          <ul
            v-if="action === 'encrypt-plain'"
            class="border-border bg-bg-base text-text-strong max-h-40 space-y-0.5 overflow-y-auto rounded-lg border p-3 font-mono"
            aria-label="Folders to encrypt"
          >
            <li v-for="folder in plainFolders" :key="folder" class="wrap-anywhere">{{ folder }}</li>
          </ul>

          <template v-if="needsCurrent">
            <fieldset v-if="!needsMasterKey" class="flex flex-wrap items-center gap-x-4 gap-y-2">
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
            <MasterKeyInput
              v-if="secretKind === 'masterKey'"
              v-model="masterKeyFile"
              :label="currentLabel"
              :error="errors.current"
            />
            <SecretInput
              v-else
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
            v-if="needsNew || (needsCurrent && secretKind === 'passphrase')"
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
        <p v-if="formError" :class="ERROR_CLASS" role="alert" tabindex="-1">{{ formError }}</p>
      </form>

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
              <span class="text-danger block wrap-anywhere">{{
                friendlyError(failure.error)
              }}</span>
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
          <span>{{ text.confirm }}</span>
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
  import { AlertTriangle, KeyRound, RefreshCw } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import MasterKeyInput from '@/components/MasterKeyInput.vue';
  import SecretInput from '@/components/SecretInput.vue';
  import type { ChangeResult, MasterSecret, ShareSecret } from '@/types';
  import { friendlyError } from '@/utils/friendlyError';
  import { portalService } from '@/services/portal.service';
  import { useEncryptionStore } from '@/stores/encryption.store';
  import { readableMessage, useNoticeStore } from '@/stores/notice.store';
  import {
    ACTION_TEXT,
    type EncryptionAction,
    MASTER_KEY_SAVED,
    MIN_PASSPHRASE_LENGTH,
    NEW_MASTER_KEY_POINT,
    normalisePassphrase,
    SAME_MASTER_KEY_POINT,
  } from '@/utils/encryptionText';

  type Step = 'form' | 'running' | 'result';

  interface Outcome extends Pick<ChangeResult, 'failures' | 'skipped'> {
    heading: string;
    detail: string;
    /** What to do with the master key file, when one was just saved. */
    keyNote?: string;
    error?: string;
  }

  const { action } = defineProps<{ action: EncryptionAction }>();
  const emit = defineEmits<{ (e: 'close'): void }>();

  const SECRET_KINDS = [
    { value: 'passphrase', label: 'Passphrase' },
    { value: 'masterKey', label: 'Master key file' },
  ] as const;
  /** Far more than a master key needs, so a wrong choice such as a disk image is never read. */
  const MAX_MASTER_KEY_BYTES = 100_000;
  const NOT_SAVED = 'Nothing was changed, because the master key file was not saved.';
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
  // Replacing either key is for whoever holds the master key, not everyone with the passphrase
  const needsMasterKey = ['rotate', 'replace-master', 'reset-passphrase'].includes(action);

  // As they were on opening, since the status behind the dialog moves on
  const stateBefore = store.status?.state;
  const plainFolders = store.status?.plainFolders ?? [];
  const reusedFingerprint = action === 'enable' ? store.status?.masterKeyFingerprint : undefined;

  const step = ref<Step>('form');
  const isBusy = ref(false);
  const secretKind = ref<'passphrase' | 'masterKey'>(needsMasterKey ? 'masterKey' : 'passphrase');
  const current = ref('');
  const masterKeyFile = ref<File | null>(null);
  const next = ref('');
  const repeat = ref('');
  const showSecrets = ref(false);
  const isAcknowledged = ref(false);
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
   * then on its new passphrase and master key may be the live ones, whatever a later attempt reports.
   */
  const hasReachedShare = ref(false);
  /** Whether main saved a master key file for this dialog's change, kept through a later Resume. */
  const savedMasterKey = ref(false);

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

  const currentLabel = computed(() => {
    if (secretKind.value === 'masterKey') {
      return action === 'replace-master' ? 'Current master key file' : 'Master key file';
    }
    return action === 'unlock' || action === 'resume' ? 'Team passphrase' : 'Current passphrase';
  });
  const currentHint = computed(() =>
    action === 'resume' && stateBefore !== 'disabling'
      ? 'Use the new passphrase that was chosen when this change was started.'
      : '',
  );
  const points = computed(() => {
    if (action !== 'enable') return text.value.points;
    return [reusedFingerprint ? SAME_MASTER_KEY_POINT : NEW_MASTER_KEY_POINT, ...text.value.points];
  });

  /** The text of the chosen master key file, read only when it is about to be used. */
  async function readMasterKey(): Promise<MasterSecret> {
    const file = masterKeyFile.value;
    if (!file || file.size > MAX_MASTER_KEY_BYTES) throw new Error('That is not a master key file');
    try {
      return { masterKey: await file.text() };
    } catch {
      throw new Error('Could not read the master key file. Choose it again.');
    }
  }

  /** The secret that opens the share as it is now. */
  const currentSecret = async (): Promise<ShareSecret> =>
    secretKind.value === 'passphrase' ? { passphrase: current.value } : readMasterKey();

  /** Move to a step and put focus on its message or heading, as the old step's controls are gone. */
  async function goTo(target: Step) {
    step.value = target;
    await nextTick();
    const start =
      content.value?.querySelector<HTMLElement>('form [role="alert"]') ??
      content.value?.querySelector<HTMLElement>('[data-step]');
    start?.focus();
  }

  /** Start over when the other kind of secret is picked. */
  function clearCurrent() {
    current.value = '';
    masterKeyFile.value = null;
    errors.value = { ...errors.value, current: undefined };
  }

  /** Check what was typed, showing each problem under its field. */
  function validate(): boolean {
    const found: typeof errors.value = {};
    if (needsCurrent && secretKind.value === 'masterKey' && !masterKeyFile.value) {
      found.current = `Choose the ${currentLabel.value.toLowerCase()}.`;
    }
    if (needsCurrent && secretKind.value === 'passphrase' && !current.value.trim()) {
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

  /** Check the form, then do the work. */
  async function submitForm() {
    if (isBusy.value) return;
    formError.value = '';
    if (!validate()) {
      await nextTick();
      content.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    const rewritesFiles = ['enable', 'rotate', 'disable', 'resume', 'encrypt-plain'];
    if (rewritesFiles.includes(action)) await runChange(requestChange);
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

  /** Actions that finish at once and touch no files: stay on the form if they fail. */
  async function applyToThisShare() {
    holdForm();
    try {
      const done = await store.run(async () => {
        if (action === 'acknowledge') return portalService.acknowledgePlainShare();
        if (action === 'replace-master') {
          return portalService.replaceMasterKey(await readMasterKey());
        }
        const secret = await currentSecret();
        if (action === 'unlock') return portalService.unlockShare(secret);
        return portalService.changePassphrase(secret, next.value);
      });
      isBusy.value = false;
      if (done === false) return await failForm(NOT_SAVED);
      if (action === 'replace-master') {
        // Says what to do with two files, which is too much for a notice that goes away
        hasSucceeded.value = true;
        clearSecrets();
        result.value = { heading: 'Finished', detail: text.value.done, failures: [], skipped: [] };
        return await goTo('result');
      }
      noticeStore.showInfo(text.value.done);
      emit('close');
    } catch (err) {
      isBusy.value = false;
      await failForm(err);
    }
  }

  /** Call the service for the change this dialog is for; null when saving the master key was cancelled. */
  async function requestChange(): Promise<ChangeResult | null> {
    if (action === 'enable') return portalService.enableEncryption(next.value);
    if (action === 'rotate') {
      return portalService.rotateEncryptionKey(await readMasterKey(), next.value);
    }
    if (action === 'disable') return portalService.disableEncryption(await currentSecret());
    if (action === 'resume') return portalService.resumeEncryption(await currentSecret());
    return portalService.encryptPlainFolders();
  }

  /** Finish a change this dialog started. Its own new passphrase, if any, is the one in use. */
  async function resumeChange() {
    await runChange(async () =>
      portalService.resumeEncryption(needsNew ? { passphrase: next.value } : await currentSecret()),
    );
  }

  /** Run a change that rewrites files, with progress, and show how it ended. */
  async function runChange(request: () => Promise<ChangeResult | null>) {
    if (isBusy.value) return;
    isBusy.value = true;
    formError.value = '';
    void goTo('running');
    try {
      const res = await store.run(request);
      isBusy.value = false;
      if (!res) return await failForm(NOT_SAVED);
      hasSucceeded.value = res.success;
      started.value = res.started;
      if (res.started) hasReachedShare.value = true;
      if (res.savedMasterKey) savedMasterKey.value = true;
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
      keyNote: wasStarted ? keepFileNote() : undefined,
      error: readableMessage(err),
      failures: [],
      skipped: [],
    };
    await goTo('result');
  }

  /** Names whoever started the change in progress, if the key file says. */
  const startedBy = (): string =>
    store.status?.change ? `, started by ${store.status.change.by}` : '';

  /** For when it isn't settled whether the master key file that was just saved is the one in use. */
  const keepFileNote = (): string =>
    savedMasterKey.value
      ? 'Keep the master key file you saved until the share has been checked, as it may be in use.'
      : '';

  /** Say how a change ended, and what to do with a master key file it saved. */
  function describe(res: ChangeResult): Pick<Outcome, 'heading' | 'detail' | 'keyNote'> {
    if (res.success) {
      const keyNote = savedMasterKey.value ? MASTER_KEY_SAVED : undefined;
      return { heading: 'Finished', detail: text.value.done, keyNote };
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
      };
    }
    if (res.started === 'replaced') {
      return {
        heading: 'Another PC changed encryption at the same time',
        detail: `This PC stopped so that only one change goes on${startedBy()}. Check with your team, then look at the Encryption section in Settings.`,
        keyNote: keepFileNote(),
      };
    }
    if (res.started === 'unknown' || !store.status) {
      return {
        heading: 'The change may not be finished',
        detail:
          'Hangar could not check how far it got. No files are lost. Reconnect to the share, then use Check Again in Settings.',
        keyNote: keepFileNote(),
      };
    }
    if (!store.changeInProgress) {
      return {
        heading: 'The change is no longer in progress',
        detail:
          'It stopped on this PC, and another PC seems to have finished it. Check the Encryption section in Settings.',
        keyNote: keepFileNote(),
      };
    }
    return {
      heading: res.failures.length ? 'Some files need attention' : 'The change is not finished',
      detail: `Nobody can sync secrets until it is finished. No files are lost. ${
        res.failures.length ? 'Fix these, then resume.' : 'Resume to carry on.'
      }`,
      keyNote: savedMasterKey.value
        ? 'The master key file you saved is in use, so keep it safe.'
        : '',
    };
  }

  /** Forget every passphrase and master key this dialog holds. */
  function clearSecrets() {
    current.value = '';
    next.value = '';
    repeat.value = '';
    masterKeyFile.value = null;
  }

  onBeforeUnmount(clearSecrets);
</script>
