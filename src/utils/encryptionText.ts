import type { EncryptionStatus, ShareState } from '@/types';

/** Everything a user can do about a share's encryption, each with its own dialog. */
export type EncryptionAction =
  | 'enable'
  | 'disable'
  | 'change-passphrase'
  | 'reset-passphrase'
  | 'rotate'
  | 'replace-master'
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
  'The master key stays the same, and no files are changed.',
  'If someone has left the team or the passphrase has leaked, use Replace Key instead.',
];

/** For a share that has no master key yet, so turning encryption on makes one. */
export const NEW_MASTER_KEY_POINT =
  'Asks where to save a master key file, off the share. It opens the secrets if the passphrase is forgotten, and Hangar cannot make another copy.';

/** For a share where encryption was on before. */
export const SAME_MASTER_KEY_POINT =
  'Uses the same master key as before, so no new file is saved. Check that the fingerprint below is the one at the top of your master key file. If it is not, or the file is lost, do not go on: follow "If the master key file is lost" in the README.';

export const MASTER_KEY_SAVED =
  'Give the master key file to someone you trust, to keep apart from the passphrase. It is only needed in an emergency. Its first line has the fingerprint shown in Settings.';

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
      'Keep the master key file. Turning encryption on again uses it.',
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
      'Needs the master key file, so ask whoever keeps it if that is not you.',
      ...CHANGE_PASSPHRASE_POINTS,
    ],
    confirm: 'Set New Passphrase',
    done: 'Passphrase changed. Share the new one with your team.',
  },
  rotate: {
    title: 'Replace Key',
    points: [
      'Needs the master key file, so only whoever holds it can do this. It stays the same.',
      'Encrypts every secret again with a new key and passphrase, for the whole team.',
      'The old passphrase stops opening the files on the share, but still opens older backups.',
      'Anyone who had access may have kept copies, so change the secrets themselves too.',
      NO_CANCEL,
    ],
    confirm: 'Replace Key',
    done: 'Key replaced. Share the new passphrase with your team; each PC asks for it once.',
  },
  'replace-master': {
    title: 'Replace Master Key',
    points: [
      'Needs the current master key file, so only whoever holds it can do this.',
      'Asks where to save a new master key file, off the share. The current file then stops working.',
      'The passphrase stays the same, and no files are changed.',
      'If someone may have copied the current file, use Replace Key afterwards too, as it still opens older copies of the key file.',
    ],
    confirm: 'Replace Master Key',
    done: 'Master key replaced. Keep the old file until you have tried the new one, for example with Forgot Passphrase or Replace Key, then give the new one to whoever holds it. Older backups of the share still need the old one.',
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
