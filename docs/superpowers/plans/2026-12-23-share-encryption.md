# Share Encryption Implementation Plan

> Superseded in part: on 2026-12-24 a master key file replaced the recovery key described here. See the design spec and README.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A team can turn encryption of its share's secrets on and off, change the passphrase and replace the key, without losing a file.

**Architecture:** Pure crypto and a share-level key file sit under one `ShareStore` module, which is the only code that reads or writes secrets on the share. Sync logic keeps working on plain text. A separate module converts existing folders, resumably.

**Tech Stack:** Electron main (TypeScript, Node `crypto`, `safeStorage`), Vue 3, Pinia, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-23-share-encryption-design.md`

## Global Constraints

- Work on `feature/share-encryption`. Never merge to `main`, `master` or `dev` without the user's say: that releases.
- No new dependencies. All cryptography comes from Node's `crypto`.
- Encryption is off by default. With it off, behaviour is unchanged.
- Passphrase: at least 12 characters, after NFC normalisation and trimming.
- AES-256-GCM, random 12-byte IV per write. `scrypt` N=2^17, r=8, p=1, stored in the key file.
- Key file: `<share root>\.hangar-key.json`. Encrypted folder: `vault`. Placeholder file: `secrets`, containing `Encrypted by Hangar. Update Hangar to the latest version to read these secrets.`
- Follow `gemini.md`: JSDoc on every function, no `console.log`, logical Tailwind properties, setup-style stores.
- Tests use `electron/test/sandbox.ts`. Run only the file named in the step while iterating.

## Review Focus

- A key file that is empty, corrupt or half-written must block secret access, never count as "off" (Task 3).
- A passphrase typed with stray spaces or composed accents on another PC must still unlock (Task 2).
- A recovery key typed in lower case or without dashes must work (Task 2).
- A file locked by antivirus or an editor during conversion stays readable, is reported, and the change stays resumable (Task 5).
- A plain file written by an old app after conversion must not overwrite a different encrypted copy (Task 5).

## File Structure

| File                                                                     | Responsibility                                       |
| ------------------------------------------------------------------------ | ---------------------------------------------------- |
| `electron/lib/vaultCrypto.ts` (new)                                      | Pure crypto and formats. No imports except `crypto`. |
| `electron/lib/keyFile.ts` (new)                                          | Read, write and unlock the share's key file.         |
| `electron/lib/keyStore.ts` (new)                                         | This PC's stored keys and last-seen state.           |
| `electron/lib/shareStore.ts` (new)                                       | The only reader and writer of share secrets.         |
| `electron/lib/encryptionAdmin.ts` (new)                                  | Enable, disable, resume, passphrase, rotate, strays. |
| `electron/lib/secretsSync.ts`, `projects.ts`                             | Use `ShareStore`.                                    |
| `electron/ipc.ts`, `preload.ts`, `src/types`, `src/services`             | Expose it to the renderer.                           |
| `src/stores/encryption.store.ts`, `src/components/Encryption*.vue` (new) | Settings UI.                                         |
| `scripts/decrypt.mjs` (new)                                              | Debug decryption.                                    |

---

### Task 1: Prove old versions fail safely (gate)

Run this against the unmodified code, which is what 1.5.0 ships. **If any assertion fails, stop and go back to the design.**

**Files:** Create `electron/lib/placeholder.test.ts`

- [ ] **Step 1: Write the tests.** Register a project, write local `.env` = `A=1\n`, then make `<share>\billing\secrets` an ordinary file (`remote('')` with no trailing separator).

```ts
it('scan reports the local file as not on the server', ...)
  // files equals [{ relativePath: '.env', status: 'LOCAL_ONLY' }] (toMatchObject)
it.each(['push', 'pull', 'sync'])('%s writes nothing', ...)
  // syncProjectFile rejects or returns success: false
  // local .env === 'A=1\n'; `secrets` is still a file with its original content; no merge base
it('track file does not write to the share', ...)   // rejects; `secrets` unchanged
it('saving settings reports a share error', ...)     // saveConfig(...).shareError is set; `secrets` unchanged
```

- [ ] **Step 2:** `npx vitest run electron/lib/placeholder.test.ts`. Expected: PASS with no production code changed.
- [ ] **Step 3: Real share check (needs the user).** On a test folder on a real network share, replace a project's `secrets` folder with a text file. With the installed 1.5.0, open Secrets, press Sync All, and Track a file. Expected: errors or "Not on Server"; the local file and the placeholder are unchanged.
- [ ] **Step 4: Commit** `test: prove older versions cannot write through a secrets placeholder`

### Task 2: Crypto and formats

**Files:** Create `electron/lib/vaultCrypto.ts`, `electron/lib/vaultCrypto.test.ts`

**Produces:**

```ts
export interface Sealed {
  iv: string;
  tag: string;
  data: string;
} // base64
export interface PassphraseWrap extends Sealed {
  salt: string;
  N: number;
  r: number;
  p: number;
}
export const newDataKey: () => Buffer; // 32 bytes
export const newKeyId: () => string; // 8 hex chars
export function newRecoveryKey(): string; // 32 random bytes, base32, dash-grouped in fours
export function normalisePassphrase(value: string): string; // NFC + trim; throws under 12 chars
export function wrapWithPassphrase(key: Buffer, passphrase: string): Promise<PassphraseWrap>;
export function unwrapWithPassphrase(wrap: PassphraseWrap, passphrase: string): Promise<Buffer>;
export function wrapWithKey(key: Buffer, wrappingKey: Buffer): Sealed;
export function unwrapWithKey(sealed: Sealed, wrappingKey: Buffer): Buffer;
export function recoveryKeyBytes(recoveryKey: string): Buffer; // ignores case, dashes, spaces
export function encryptBytes(plain: Buffer, key: Buffer, keyId: string): Buffer;
export function decryptBytes(data: Buffer, keyFor: (keyId: string) => Buffer | undefined): Buffer;
export const isEncrypted: (data: Buffer) => boolean;
export function keyIdOf(data: Buffer): string;
```

Format: `HGRENC1 {"v":1,"keyId":"…","iv":"…"}\n` + ciphertext + 16-byte tag. The whole header line is the additional authenticated data.

- [ ] **Step 1: Write failing tests**
  - round trip for `''`, `'A=1\r\n'` and 1 MB of random bytes
  - encrypting the same text twice gives different bytes
  - one flipped byte in the header, body or tag throws
  - an unknown key ID throws with the ID in the message
  - wrong passphrase throws `/passphrase/i`
  - `'  café-passphrase-1  '` (NFD) unlocks a wrap made with the NFC form without the spaces
  - `'short'` throws `/12 characters/`
  - a recovery key lower-cased with dashes removed gives the same bytes
- [ ] **Step 2:** `npx vitest run electron/lib/vaultCrypto.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** `scrypt` needs `maxmem: 256 * 1024 * 1024`. Use erasable TypeScript only; Task 9 imports this file from Node directly.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat: add encryption primitives for share secrets`

### Task 3: Key file and this PC's stored keys

**Files:** Create `electron/lib/keyFile.ts`, `keyStore.ts`, `keyFile.test.ts`. Modify `electron/__mocks__/electron.ts` (add `safeStorage` with `isEncryptionAvailable`, `encryptString`, `decryptString`).

**Consumes:** Task 2.

**Produces:**

```ts
// keyFile.ts
export type ShareState = 'off' | 'enabling' | 'on' | 'rotating' | 'disabling';
export type ShareSecret = { passphrase: string } | { recoveryKey: string };
export interface WrappedKey {
  passphrase: PassphraseWrap;
  recovery: Sealed;
}
export interface KeyFile {
  version: 1;
  state: ShareState;
  passphraseVersion: number;
  activeKeyId: string; // '' when off
  keys: Record<string, WrappedKey>; // only the active key
  previous?: Sealed & { keyId: string }; // old key sealed by the new one, while rotating
  change?: { by: string; startedAt: string };
}
export const KEY_FILE = '.hangar-key.json';
export function readKeyFile(root: string): Promise<KeyFile | null>; // null only when absent
export function writeKeyFile(root: string, file: KeyFile): Promise<void>;
export function unlockKeys(file: KeyFile, secret: ShareSecret): Promise<Map<string, Buffer>>;

// keyStore.ts  (userData\share-keys.json, keyed by resolved, lower-cased root)
export interface StoredShare {
  lastState: ShareState;
  passphraseVersion: number;
  keys: Map<string, Buffer>;
}
export function loadStored(root: string): Promise<StoredShare | null>;
export function saveStored(root: string, share: StoredShare): Promise<void>;
export function forgetStored(root: string): Promise<void>;
```

`previous` lets any PC that unlocks the new key finish an interrupted rotation.

- [ ] **Step 1: Write failing tests**
  - unlock by passphrase and by recovery key returns the same data key
  - unlock of a `rotating` file returns both keys
  - `readKeyFile` returns null when absent; throws for `''`, `'{'`, and a JSON object with no `version`
  - `readKeyFile` throws `/newer version of Hangar/` for `version: 2`
  - `saveStored` then `loadStored` round-trips; `share-keys.json` does not contain the key's base64
- [ ] **Step 2:** `npx vitest run electron/lib/keyFile.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** using `writeJson`/`readOptional` from `files.ts`. `saveStored` throws if `safeStorage` is unavailable.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat: add share key file and per-machine key storage`

### Task 4: ShareStore, and route sync through it

**Files:** Create `electron/lib/shareStore.ts`, `shareStore.test.ts`. Modify `electron/lib/secretsSync.ts`, `electron/lib/projects.ts`, `src/types/index.ts`.

**Consumes:** Tasks 2 and 3.

**Produces:**

```ts
export type BlockReason =
  'needs-passphrase' | 'change-in-progress' | 'key-file-missing' | 'confirm-plain';
export class ShareLockedError extends Error {
  reason: BlockReason;
}
export interface ShareStore {
  root: string; // <project>\secrets or <project>\vault
  path(rel: string): string;
  read(rel: string): Promise<{ data: Buffer; mtimeMs: number } | null>; // always plain text
  write(rel: string, data: Buffer): Promise<void>; // re-checks the key file first
  backup(rel: string, data: Buffer): Promise<void>; // into root\.history
  hasPlainFolder: boolean; // encrypted share with a `secrets` directory
}
export function openShareStore(shareRoot: string, projectRoot: string): Promise<ShareStore>;
```

Behaviour of `openShareStore` and `write`:

| Key file                                    | This PC                             | Reads                       | Writes                    |
| ------------------------------------------- | ----------------------------------- | --------------------------- | ------------------------- |
| absent, no `vault`                          | nothing stored                      | `secrets`                   | allowed                   |
| `on`                                        | key and same passphrase version     | `vault`                     | allowed                   |
| `on`                                        | no key, or older passphrase version | throws `needs-passphrase`   | same                      |
| `enabling`, `rotating`, `disabling`         | any                                 | throws `change-in-progress` | same                      |
| `off`                                       | last saw `on`                       | `secrets`                   | throws `confirm-plain`    |
| absent, and `vault` exists or last saw `on` | with key: `vault`; without: throws  |                             | throws `key-file-missing` |

`ProjectContext.remoteSecretsRoot` is removed, so the compiler finds every direct use. `ensureServerProjectStructure` on a share whose state is `on` creates `vault` and the placeholder instead of `secrets`, and leaves an existing `secrets` directory alone. `ProjectScanResult` gains `shareWarning?: string`, set when `hasPlainFolder`.

- [ ] **Step 1: Write failing tests:** one per table row, plus
  - with state `on`, push writes bytes for which `isEncrypted` is true, and the merge base stays plain
  - with state `on`, push over an existing file leaves an encrypted `.history` entry
  - the three-way merge and conflict cases give the same results as with encryption off (`describe.each` over both)
  - a tampered share file fails that file only in `syncAllFiles`; the local file is unchanged
  - registering a project on an encrypted share creates `vault` and a `secrets` file
- [ ] **Step 2:** `npx vitest run electron/lib/shareStore.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement,** then replace share reads and writes in `listTrackedFiles`, `fileStatus`, `backupRemote`, `syncFile`, `getFileDiff` and `trackSecretFile`. `assertUnchanged` keeps using `store.path(rel)`.
- [ ] **Step 4:** `npx vitest run electron` then `npm run type-check`. Expected: all pass, including `placeholder.test.ts`.
- [ ] **Step 5: Commit** `feat: read and write share secrets through an encrypting store`

### Task 5: Turn on, turn off, resume

**Files:** Create `electron/lib/encryptionAdmin.ts`, `encryptionAdmin.test.ts`

**Consumes:** Tasks 2 to 4.

**Produces:**

```ts
export interface ChangeProgress {
  done: number;
  total: number;
}
export interface ChangeResult {
  success: boolean;
  failures: { path: string; error: string }[];
}
type OnProgress = (p: ChangeProgress) => void;
export function enableEncryption(
  root: string,
  passphrase: string,
  recoveryKey: string,
  onProgress?: OnProgress,
): Promise<ChangeResult>;
export function disableEncryption(
  root: string,
  secret: ShareSecret,
  onProgress?: OnProgress,
): Promise<ChangeResult>;
export function resumeChange(
  root: string,
  secret: ShareSecret,
  onProgress?: OnProgress,
): Promise<ChangeResult>;
export function encryptPlainFolders(root: string, onProgress?: OnProgress): Promise<ChangeResult>;
export function unlockShare(root: string, secret: ShareSecret): Promise<void>;
export function acknowledgePlain(root: string): Promise<void>;
```

Folders covered: every `<root>\<name>` and `<root>\.trash\<name>` holding `secrets` or `vault`, history included, temp files skipped.

Per file: read, transform, write to the destination, read back and compare plain text, restore the source's modified time, only then delete the source. If the destination already exists with the same plain text, delete the source. If it differs, the newer modified time stays in place and the other goes to the destination's `.history`.

Any failure leaves the state as it is (`enabling` or `disabling`) and is returned in `failures`. The state advances only when no source files remain. Enabling writes the placeholder last; disabling removes it first.

- [ ] **Step 1: Write failing tests**
  - enable encrypts current, `.history` and `.trash` files; no file under the root contains `A=1`
  - enable then disable gives byte-identical files with the same modified times
  - a file with no merge base keeps its sync status across enable
  - fail the write on the Nth file (`vi.spyOn`), for each N: every file is still readable from exactly one or both folders, and `resumeChange` completes
  - a locked source (spy `fs.promises.rm` to reject with `EPERM`) is listed in `failures`, state stays `enabling`
  - a differing plain file left by an old app is not lost: both versions exist afterwards
  - disable with a wrong passphrase throws and changes nothing
  - enabling when state is not `off` throws
- [ ] **Step 2:** `npx vitest run electron/lib/encryptionAdmin.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Check the root is writable before touching the key file.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat: turn share encryption on and off, resumably`

### Task 6: Change passphrase and replace the key

**Files:** Modify `electron/lib/encryptionAdmin.ts`, `encryptionAdmin.test.ts`

**Produces:**

```ts
export function changePassphrase(root: string, secret: ShareSecret, next: string): Promise<void>;
export function rotateKey(
  root: string,
  secret: ShareSecret,
  next: string,
  recoveryKey: string,
  onProgress?: OnProgress,
): Promise<ChangeResult>;
```

`changePassphrase` re-wraps the same key and increments `passphraseVersion`; `secret` may be the recovery key. `rotateKey` sets `rotating`, stores `previous`, and re-encrypts each file whose `keyIdOf` is not the active one. It rewrites in place, so first copy the old bytes to `.~rekey-<name>.tmp` beside it and delete that after the read-back succeeds; `resumeChange` restores from it if the target will not decrypt. `writeFileAtomic` can fall back to a direct write on SMB, which is why the copy is needed.

- [ ] **Step 1: Write failing tests**
  - after a passphrase change the old one fails, the new one and the recovery key work, file bytes are unchanged
  - a PC with the old passphrase version gets `needs-passphrase`
  - after rotation the old passphrase and old recovery key fail and every file has the new key ID
  - rotation interrupted at each file resumes using only the new passphrase
  - a truncated target with a `.~rekey-` copy is recovered on resume
  - `rotateKey` with `next` equal to the current passphrase throws
- [ ] **Step 2:** `npx vitest run electron/lib/encryptionAdmin.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `resumeChange` handles `rotating`.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat: change the share passphrase and replace the key`

### Task 7: IPC and renderer service

**Files:** Modify `electron/ipc.ts`, `electron/ipc.test.ts`, `electron/preload.ts`, `src/types/index.ts`, `src/services/portal.service.ts`, `src/services/mockPortal.service.ts`

**Produces:**

```ts
export interface EncryptionStatus {
  state: ShareState;
  blocked: BlockReason | null;
  plainFolders: string[];                        // folder names, encrypted shares only
  change?: { by: string; startedAt: string };
}
// window.api and portalService
getEncryptionStatus(): Promise<EncryptionStatus>;
newRecoveryKey(): Promise<string>;
enableEncryption(passphrase, recoveryKey), disableEncryption(secret), resumeEncryption(secret),
rotateEncryptionKey(secret, next, recoveryKey), encryptPlainFolders(): Promise<ChangeResult>;
changePassphrase(secret, next), unlockShare(secret), acknowledgePlainShare(): Promise<void>;
onEncryptionProgress(callback): () => void;      // channel 'encryption:progress'
```

Channels are `encryption:<kebab-name>`. The share root comes from saved config, never from the renderer. Anything that writes uses `handleWrite`, so an update restart waits for it. The mock keeps the state in memory so `npm run dev` shows each screen.

- [ ] **Step 1: Write failing tests** in `ipc.test.ts`: a non-string passphrase, a secret with neither or both fields, and a call with no share root set are each rejected; enable then status returns `{ state: 'on', blocked: null }`.
- [ ] **Step 2:** `npx vitest run electron/ipc.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Same command, then `npm run type-check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: expose share encryption to the renderer`

### Task 8: Settings UI and locked-state banner

**Files:** Create `src/stores/encryption.store.ts`, `src/components/EncryptionSettings.vue`, `src/components/EncryptionDialog.vue`. Modify `src/views/SettingsView.vue`, `src/views/ProjectSecretsView.vue`, `src/App.vue` (refresh status on focus).

**Consumes:** Task 7.

The section sits under Network Share Storage. Actions by status:

| Status              | Shows                                                  |
| ------------------- | ------------------------------------------------------ |
| off                 | Turn on                                                |
| on                  | Change passphrase, Replace key, Turn off               |
| needs-passphrase    | Unlock (passphrase or recovery key), Forgot passphrase |
| change-in-progress  | Who started it and when, Resume                        |
| confirm-plain       | Warning, Continue without encryption                   |
| key-file-missing    | Warning naming `.hangar-key.json`, no write actions    |
| plain folders found | Encrypt them                                           |

`EncryptionDialog` uses `BaseModal`. Turn on and Replace key ask for the passphrase twice, then show the recovery key with a Copy button and require "I have saved this" before starting. Every change states what it will do and shows progress; the dialog cannot be closed while one runs. Failures are listed by file with a Resume button. Secret inputs are cleared on close and never logged.

The Secrets view shows a `NoticeBanner` with the reason, `shareWarning` if set, and a link to Settings.

- [ ] **Step 1: Implement store and components.**
- [ ] **Step 2:** `npm run type-check` and `npm run lint`. Expected: no errors.
- [ ] **Step 3:** In the browser preview, walk every row of the table, keyboard only. Expected: each shows its actions; focus returns to the opening button.
- [ ] **Step 4: Commit** `feat: add encryption controls to Settings`

### Task 9: Debug script and docs

**Files:** Create `scripts/decrypt.mjs`. Modify `package.json`, `README.md`, `TESTING.md`, `PRODUCT.md`.

Usage: `npm run decrypt -- <share root> <file or project folder> <output folder>`. It prompts for the passphrase or recovery key with echo off, never takes it as an argument, and refuses an output folder inside the share root. It imports `../electron/lib/vaultCrypto.ts`.

- [ ] **Step 1: Implement the script.**
- [ ] **Step 2:** Against the sandbox share (`npm run sandbox`, turn encryption on as Alice), decrypt `billing-api`. Expected: output matches Alice's `.env`.
- [ ] **Step 3: Docs.** README: share layout and a "What's protected" section with the spec's "Limits to tell teams". TESTING.md: two-teammate walkthrough for turn on, unlock, change passphrase, rotate, turn off. PRODUCT.md: mention optional encryption under Capabilities.
- [ ] **Step 4:** `npm test`, `npm run lint`, `npm run type-check`. Expected: all pass.
- [ ] **Step 5: Commit** `docs: explain share encryption and add a decrypt script`
