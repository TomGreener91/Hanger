# Optional encryption of secrets on the share

Date: 2026-12-23. Status: draft, awaiting review.

## Intent

Teams are expected to adopt Hangar, and their secrets sit on a network drive that people also need for other files. Encryption separates "can open the share" from "can read the secrets".

## Goals

- A team can turn encryption on or off for its share at any time. It is off by default.
- One team passphrase, entered once per PC, plus a recovery key kept in the team's password manager.
- Data written before encryption was turned on gets encrypted too.
- The passphrase can be changed, and the key can be replaced.
- An interrupted change never loses a file.
- No backend.

## Non-goals

- Protecting local files. `.env` files, merge bases and local backups stay plain.
- Stopping someone with write access to the share from deleting or damaging files.
- Encrypting `projects.json`, `project.json` or `portal.json`. File names and project names stay readable.
- Per-person keys, roles or admin accounts.

## Anti-goals

Any of these would make the feature a failure:

- Encrypted bytes end up in a developer's local file.
- A PC writes plain text to an encrypted share without saying so.
- A half-finished change leaves a file that neither the old nor the new key can read.

## Approaches

| Approach                        | Trade-off                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------- |
| **A. Team passphrase (chosen)** | Simple and keeps "no backend". Removing someone means replacing the key.              |
| B. A key per person             | Cleaner removal, but needs join and approval steps and protection against added keys. |
| C. Windows domain groups        | No passphrase, but needs domain-joined PCs and native code.                           |

A was chosen for its simplicity.

## Keys

- A random 256-bit data key encrypts files. The passphrase never encrypts a file directly.
- The data key is stored twice in `<share root>\.hangar-key.json`: wrapped by a key derived from the passphrase (`scrypt`), and wrapped by the recovery key.
- The recovery key is random, shown once, and confirmed as saved before encryption starts.
- Each PC keeps the unwrapped data key in AppData, protected with Electron `safeStorage`. The passphrase is not stored.
- Anyone who can read the share can copy the key file and guess passphrases offline, so the passphrase needs a minimum length (12 characters).
- All cryptography comes from Node's `crypto` module.

The key file holds a format version, a state (`off`, `enabling`, `on`, `rotating`, `disabling`), a passphrase version, the wrapped keys by key ID, and who started a change in progress and when.

## File format

A readable header line (format version, key ID, IV), then AES-256-GCM ciphertext and its tag. The header is authenticated. The key ID tells a reader which key to use.

Known limit: the tag does not tie a file to its path, so someone with write access could swap two encrypted files.

## Share layout

| State | Secrets live in      | History lives in              |
| ----- | -------------------- | ----------------------------- |
| Off   | `<project>\secrets\` | `<project>\secrets\.history\` |
| On    | `<project>\vault\`   | `<project>\vault\.history\`   |

While encryption is on, `secrets` is an ordinary file, not a folder, containing a note to update Hangar. Older app versions then fail to write there instead of writing plain text. Reading `.env` through that path finds nothing, so they cannot pull ciphertext into a local file. **This behaviour must be proven against the current release before anything is built on it.**

## Code boundary

All reads and writes of share secrets go through one module that encrypts and decrypts. Scan, sync, diff, backup and Track file only ever see plain text.

- File comparison hashes decrypted content, because the same text encrypts differently each time.
- Rewriting a file during a change keeps its modified time, because a file with no merge base is labelled by modified time.

## Turning it on

1. Check the share is reachable and writable.
2. Choose the passphrase, save the recovery key.
3. Write the key file with state `enabling`. PCs on the new version stop writing secrets.
4. For every folder under the root that has `secrets`, including those in `.trash`: write each file and its history to `vault`, read it back and decrypt it, then delete the plain copy.
5. Replace each emptied `secrets` folder with the placeholder file.
6. Set the state to `on`.

If it stops partway, any PC with the passphrase can resume it. Files already done are skipped.

## Turning it off

Needs the recovery key. The same steps run in reverse, ending with state `off`. The key file stays, so "turned off on purpose" differs from "key file deleted". Turning it on again creates a new data key, passphrase and recovery key.

## Changing the passphrase or key

| Case                                           | Action                                                        | Effect                                                             |
| ---------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------ |
| Routine change                                 | Re-wrap the same data key and raise the passphrase version    | Instant. The recovery key still works.                             |
| Someone left, or a secret or passphrase leaked | New data key and new recovery key, then re-encrypt everything | Old passphrase and recovery key stop working on the current files. |

Both keys stay in the key file until re-encryption finishes. Other PCs see the new passphrase version and ask for it before reading or writing. For a routine change this prompt is a prompt only: those PCs already hold the data key.

A forgotten passphrase is reset with the recovery key.

Changing the passphrase, replacing the key and turning off all need the recovery key; the passphrase only unlocks and resumes a change already started. Enforced by the app, so share permissions are still what stops someone editing the files.

## What each PC does

| It finds                                                        | It does                                          |
| --------------------------------------------------------------- | ------------------------------------------------ |
| Encryption on, no key stored                                    | Asks for the passphrase or recovery key          |
| A change in progress                                            | Blocks secret reads and writes, offers to resume |
| State `off` when it last saw `on`                               | Warns, and needs a confirmation before pushing   |
| Key file missing but it last saw `on`, or `vault` folders exist | Refuses to push and says why                     |
| A `secrets` folder while encryption is on                       | Flags plain files and offers to encrypt them     |

The last row covers a project registered by an older app version.

## Settings screen

An **Encryption** section under the share path: current state, turn on or off, change passphrase, replace key, and progress during a change. Each change states what it will do and asks for confirmation.

## Debugging

A small script decrypts one file, or a whole project, to a folder you choose, given the passphrase or recovery key.

## Limits to tell teams

- File server backups and shadow copies may still hold plain versions.
- Anyone who had access may have kept a copy. Replacing the key does not undo that; change the real secrets.
- Losing both the passphrase and the recovery key makes the encrypted files and history unreadable.

## Testing

- The old-version behaviour, on a real network share, first.
- Round trip, wrong passphrase, tampered file.
- Interrupting each change at every step, then resuming.
- Sync and conflict results identical with encryption on and off.

## Left to the builder

`scrypt` cost settings, exact JSON field names, recovery key text format, screen wording.

## Open risks

- Two PCs starting a change at once, or a write already in flight when one starts. The share has no real lock.
- The placeholder file relies on Windows share behaviour that is not yet tested.
