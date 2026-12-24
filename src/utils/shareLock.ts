import type { BlockReason } from '../types';

/** Why secrets on the share can't be used. The main process fails with these and the app shows them. */
export const LOCK_MESSAGES: Record<BlockReason, string> = {
  'needs-passphrase':
    'The secrets on this share are encrypted. Enter the team passphrase in Settings to use them.',
  'change-in-progress':
    'Encryption is being changed on this share. Try again once that has finished.',
  'key-file-missing':
    'This share was encrypted, but its key file (.hangar-key.json) is missing. Secrets cannot be saved to the share until it is restored.',
  'confirm-plain':
    'Encryption was turned off for this share. Confirm that in Settings before writing secrets to it as plain text.',
};

/** Whether an error only says the share is locked; errors lose their class on the way from main. */
export const isLockMessage = (message: string): boolean =>
  Object.values(LOCK_MESSAGES).includes(message);
