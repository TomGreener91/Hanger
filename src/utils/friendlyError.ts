// Windows reports a locked file and a missing permission alike, so both are offered
const REFUSED =
  'Windows refused the change: you may not have permission or the file is in use by another program.';
const UNREACHABLE = "The network share can't be reached. Check your connection and try again.";

const CAUSES: Record<string, string> = {
  EPERM: REFUSED,
  EACCES: REFUSED,
  EBUSY: 'The file is open in another program. Close it and try again.',
  ENOENT: 'The file or folder could not be found. If it is on the share, check your connection.',
  ENOSPC: 'The disk is full.',
  EROFS: 'This location is read-only.',
  EEXIST: 'A file or folder with that name already exists.',
  ENOTDIR: 'A file is where a folder should be.',
  EHOSTDOWN: UNREACHABLE,
  EHOSTUNREACH: UNREACHABLE,
  ENETDOWN: UNREACHABLE,
  ENETUNREACH: UNREACHABLE,
  ECONNRESET: UNREACHABLE,
  ENOTCONN: UNREACHABLE,
  ETIMEDOUT: UNREACHABLE,
  UNKNOWN: UNREACHABLE, // what Windows file calls return when a share drops
};

// Node's "CODE: description, syscall 'path' -> 'path'". A quote only ends a path when punctuation or
// the end follows it, so that names such as O'Brien survive.
const PATH = String.raw`'(.+?)'(?=$|\s->\s|[;,.)\n])`;
const SYSTEM_ERROR = new RegExp(
  String.raw`\b(${Object.keys(CAUSES).join('|')}): [^,\n]+, \w+(?: ${PATH}(?: -> ${PATH})?)?`,
  'g',
);

/** Replace a raw file system error with what went wrong and which file, leaving other text alone. */
export function friendlyError(message: string): string {
  return message.replace(SYSTEM_ERROR, (_match, code: string, from?: string, to?: string) => {
    const name = (to ?? from)?.split(/[\\/]/).filter(Boolean).pop();
    return name ? `${CAUSES[code]} (${name})` : (CAUSES[code] ?? '');
  });
}

/** One line for several failures, naming each cause once with everything it happened to. */
export function summariseFailures(failures: { name: string; error: string }[]): string {
  const byCause = new Map<string, string[]>();
  for (const { name, error } of failures) {
    // The names are listed up front, so the file inside the message is left out
    const cause = friendlyError(error.replace(/ '.+'$/, ''));
    byCause.set(cause, [...(byCause.get(cause) ?? []), name]);
  }
  return [...byCause].map(([cause, names]) => `${names.join(', ')}: ${cause}`).join(' ');
}
