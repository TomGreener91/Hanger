import type { BlockReason, EncryptionStatus, ShareState } from '@/types';

/** Everything a user can do about a share's encryption, each with its own dialog. */
export type EncryptionAction =
  | 'enable'
  | 'disable'
  | 'change-passphrase'
  | 'reset-passphrase'
  | 'rotate'
  | 'unlock'
  | 'resume'
  | 'encrypt-plain'
  | 'acknowledge';

export interface ActionText {
  title: string;
  /** What will happen, shown before anything starts. */
  points: string[];
  /** The button that starts it. */
  confirm: string;
  /** Shown once it has worked. */
  done: string;
}

const NO_CANCEL =
  'Nobody can sync secrets until it finishes. Once started it cannot be cancelled, only finished.';

const CHANGE_PASSPHRASE_POINTS = [
  'The old passphrase stops working. Hangar asks for the new one on every other PC.',
  'The recovery key stays the same, and no files are changed.',
  'If someone has left the team or the passphrase has leaked, use Replace Key instead.',
];

export const ACTION_TEXT: Record<EncryptionAction, ActionText> = {
  enable: {
    title: 'Turn On Encryption',
    points: [
      "Encrypts every project's secrets and their history on the share, for the whole team.",
      'Everyone needs the latest version of Hangar, and enters the passphrase once on each PC.',
      NO_CANCEL,
      'File server backups may still hold the old, unencrypted files.',
    ],
    confirm: 'Turn On Encryption',
    done: 'Encryption is on. Share the passphrase with your team; each PC asks for it once.',
  },
  disable: {
    title: 'Turn Off Encryption',
    points: [
      "Saves every project's secrets and their history on the share as plain text, for the whole team.",
      'Other PCs ask for confirmation before they save to the share again.',
      NO_CANCEL,
    ],
    confirm: 'Turn Off Encryption',
    done: 'Encryption is off. Secrets on the share are plain text.',
  },
  'change-passphrase': {
    title: 'Change Passphrase',
    points: CHANGE_PASSPHRASE_POINTS,
    confirm: 'Change Passphrase',
    done: 'Passphrase changed. Share the new one with your team.',
  },
  'reset-passphrase': {
    title: 'Set a New Passphrase',
    points: [
      "Use the recovery key from your team's password manager to choose a new passphrase.",
      ...CHANGE_PASSPHRASE_POINTS,
    ],
    confirm: 'Set New Passphrase',
    done: 'Passphrase changed. Share the new one with your team.',
  },
  rotate: {
    title: 'Replace Key',
    points: [
      'Encrypts every secret again with a new key, passphrase and recovery key, for the whole team.',
      'The old passphrase and recovery key stop opening the files on the share.',
      'Anyone who had access may have kept copies, so change the secrets themselves too.',
      NO_CANCEL,
    ],
    confirm: 'Replace Key',
    done: 'Key replaced. Share the new passphrase with your team; each PC asks for it once.',
  },
  unlock: {
    title: 'Unlock Secrets',
    points: ['This PC remembers the key, so you only do this again if the passphrase changes.'],
    confirm: 'Unlock',
    done: "Unlocked. This PC can use the team's secrets.",
  },
  resume: {
    title: 'Finish the Change',
    points: [
      'Carries on from where it stopped. Files that are already done are skipped.',
      'Check first that it is not still running on the PC that started it.',
      NO_CANCEL,
    ],
    confirm: 'Resume',
    done: 'The change is finished.',
  },
  'encrypt-plain': {
    title: 'Encrypt Plain Folders',
    points: [
      "Encrypts the secrets in these folders with the team's current key.",
      'Where a file also has an encrypted copy, the newer one is used and the other is kept in history.',
      'Once started it cannot be cancelled.',
    ],
    confirm: 'Encrypt Folders',
    done: 'The folders are encrypted.',
  },
  acknowledge: {
    title: 'Continue Without Encryption',
    points: [
      'Secrets you push from this PC will be saved on the share as plain text.',
      'Anyone who can open the share will be able to read them.',
      'If you did not expect encryption to be off, check with your team first.',
    ],
    confirm: 'Continue Without Encryption',
    done: 'This PC will save secrets to the share as plain text.',
  },
};

/** Why secrets can't be used, for the Secrets tab; Settings has the controls. */
export const BLOCK_TEXT: Record<BlockReason, string> = {
  'needs-passphrase':
    'The secrets on this share are encrypted. Enter the team passphrase in Settings to use them.',
  'change-in-progress':
    'Encryption is being changed on this share, so secrets cannot be synced until that finishes.',
  'key-file-missing':
    'This share was encrypted, but its key file (.hangar-key.json) is missing. Secrets cannot be synced until it is restored.',
  'confirm-plain':
    'Encryption was turned off for this share. Confirm that in Settings before saving secrets to it as plain text.',
};

/** What a half-finished change was doing. */
export const CHANGE_TEXT: Partial<Record<ShareState, string>> = {
  enabling: 'Encryption is being turned on for this share.',
  disabling: 'Encryption is being turned off for this share.',
  rotating: "This share's key is being replaced.",
};

/** Whether the share is partway through a change, which is the only time it can be resumed. */
export const isChangeInProgress = (status: EncryptionStatus | null): boolean =>
  !!status && status.state in CHANGE_TEXT;

export const MIN_PASSPHRASE_LENGTH = 12;

/** The form the main process compares passphrases in, so the same one typed differently matches. */
export const normalisePassphrase = (value: string): string => value.normalize('NFC').trim();
