# Optional encryption of secrets on the share

Date: 2026-12-23. Updated 2026-12-24: a master key file replaces the recovery key.

## Intent

Teams are expected to adopt Hangar, and their secrets sit on a network drive that people also need for other files. Encryption separates "can open the share" from "can read the secrets".

## Goals

- A team can turn encryption on or off for its share at any time. It is off by default.
- One team passphrase, entered once per PC, plus one master key file held by a trusted person for emergencies.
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
- The data key is stored twice in `<share root>\.hangar-key.json`: wrapped by a key derived from the passphrase (`scrypt`), and sealed to the public half of the master key.
- The master key is an RSA-3072 key pair (OAEP, SHA-256). The public half is in the key file, so any PC can seal a new data key to it. The private half is saved once, as a PEM file, before encryption starts, and is never written to the share. Saving inside the share root, or over an existing file, is refused. Settings shows a fingerprint of the public half, which is also the first line of the file, so a swapped public key can be noticed.
- A PC replaces the key file only if it is still the version it read, so it cannot undo another PC's change.
- Each PC keeps the unwrapped data key in AppData, protected with Electron `safeStorage`. The passphrase is not stored.
- Anyone who can read the share can copy the key file and guess passphrases offline, so the passphrase needs a minimum length (12 characters).
- All cryptography comes from Node's `crypto` module.

The key file holds a format version, a state (`off`, `enabling`, `on`, `rotating`, `disabling`), a passphrase version, the wrapped keys by key ID, the master public key, and who started a change in progress and when.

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
2. Choose the passphrase. If the share has no master key, make one and save the private half; cancelling writes nothing.
3. Write the key file with state `enabling`. PCs on the new version stop writing secrets.
4. For every folder under the root that has `secrets`, including those in `.trash`: write each file and its history to `vault`, read it back and decrypt it, then delete the plain copy.
5. Replace each emptied `secrets` folder with the placeholder file.
6. Set the state to `on`.

If it stops partway, any PC with the passphrase or master key can resume it. Files already done are skipped.

## Turning it off

Needs the passphrase or the master key. The same steps run in reverse, ending with state `off`. The key file stays, so "turned off on purpose" differs from "key file deleted". Turning it on again creates a new data key and passphrase, and keeps the same master key.

## Changing the passphrase or key

| Case                                                         | Action                                                     | Effect                                                                         |
| ------------------------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Routine change                                               | Re-wrap the same data key and raise the passphrase version | Instant. The master key still works.                                           |
| Someone left, or a secret or passphrase leaked               | New data key and passphrase, then re-encrypt everything    | Old passphrase stops working on the current files. The master key still works. |
| The master key file may have been copied, or its holder left | New key pair, and every data key sealed to it              | Instant. The old file stops working on the current key file.                   |

Earlier data keys stay in the key file, so older files and backups can still be opened. Other PCs see the new passphrase version and ask for it before reading or writing. For a routine change this prompt is a prompt only: those PCs already hold the data key.

A forgotten passphrase is reset with the master key.

Replacing the key and replacing the master key need the master key. Unlocking, resuming a change, changing the passphrase and turning off accept either secret. Enforced by the app, so share permissions are still what stops someone editing the files.

## What each PC does

| It finds                                                        | It does                                          |
| --------------------------------------------------------------- | ------------------------------------------------ |
| Encryption on, no key stored                                    | Asks for the passphrase or master key file       |
| A change in progress                                            | Blocks secret reads and writes, offers to resume |
| State `off` when it last saw `on`                               | Warns, and needs a confirmation before pushing   |
| Key file missing but it last saw `on`, or `vault` folders exist | Refuses to push and says why                     |
| A `secrets` folder while encryption is on                       | Flags plain files and offers to encrypt them     |

The last row covers a project registered by an older app version.

## Settings screen

An **Encryption** section under the share path: current state, turn on or off, change passphrase, replace key, replace master key, and progress during a change. Each change states what it will do and asks for confirmation.

## Debugging

A small script decrypts one file, or a whole project, to a folder you choose, given the passphrase or master key file.

## Limits to tell teams

- File server backups and shadow copies may still hold plain versions.
- Anyone who had access may have kept a copy. Replacing the key does not undo that; change the real secrets.
- Losing both the passphrase and the master key file makes the encrypted files and history unreadable.
- Losing only the master key file leaves everything working except replacing either key and resetting a forgotten passphrase. Turning off, moving the key file away and turning on again gives a new one.

## Testing

- The old-version behaviour, on a real network share, first.
- Round trip, wrong passphrase, tampered file.
- Interrupting each change at every step, then resuming.
- Sync and conflict results identical with encryption on and off.

## Left to the builder

`scrypt` cost settings, exact JSON field names, screen wording.

## Open risks

- Two PCs starting a change at once, or a write already in flight when one starts. The share has no real lock.
- The placeholder file relies on Windows share behaviour that is not yet tested.
