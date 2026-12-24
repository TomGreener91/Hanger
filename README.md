# Hangar

Electron desktop app (Vue 3, Vite, Tailwind 4, Pinia, TypeScript) for syncing project `.env`/config files with an on-prem network share, plus a per-project hub: bookmarks, git status, repository cloning/pulling, npm script runner and README viewer. Built on the Vue_Template_Project standards (see `gemini.md` and `.supporting_docs/RELEASE_PROCESS.md`).

## Commands

| Command                    | What it does                                                          |
| -------------------------- | --------------------------------------------------------------------- |
| `npm run electron:dev`     | Electron with HMR (the real app)                                      |
| `npm run dev`              | Browser preview against an in-memory mock (no Electron)               |
| `npm run build`            | Type-check, then build renderer + main + preload                      |
| `npm run electron:package` | Build and package for this platform (`out/`)                          |
| `npm run electron:make`    | Build the NSIS installer (used by `publish_electron.yml`)             |
| `npm test`                 | Vitest: merge logic, sync engine, IPC boundary                        |
| `npm run test:watch`       | Vitest in watch mode                                                  |
| `npm run test:coverage`    | Tests with a coverage report (`coverage/`)                            |
| `npm run sandbox`          | Throwaway share + two teammates for manual testing (see `TESTING.md`) |
| `npm run lint`             | ESLint, Stylelint, Prettier                                           |
| `npm run type-check`       | `vue-tsc`                                                             |
| `npm run doctor`           | Project health report                                                 |
| `npm run decrypt`          | Decrypt files from an encrypted share (see [Encryption](#encryption)) |

## Layout

- `electron/main.ts` window and lifecycle; `electron/ipc.ts` IPC handlers; `electron/lib/` sync, bookmarks, git operations, script runner, file helpers
- `electron/preload.ts` typed `window.api` (the renderer imports its `Api` type)
- `src/views/` routed pages (hash router, so the packaged `file://` build works); `src/stores/*.store.ts` Pinia stores; `src/services/portal.service.ts` IPC access with the browser-preview mock
- `src/utils/secretParser.ts`, `src/utils/linkMerge.ts` 3-way merge logic shared by main and renderer
- `*.test.ts` next to the code they cover. Main-process tests run against temp folders standing in for the repo, the share and AppData (`electron/test/sandbox.ts`); `electron/__mocks__/electron.ts` replaces the `electron` module

## Tracked files: `.hangar.json`

Commit this in each project's repo root. The app only writes it when you register a project and the settings changed. A repo without one tracks `**/.env*` in a share folder named after the project.

```json
{
  "projectId": "billing-service",
  "remoteFolder": "billing-service",
  "files": [
    { "pattern": ".env*" },
    { "pattern": "apps/**/.env*", "description": "Service configs" }
  ],
  "exclude": ["apps/legacy/**"]
}
```

`exclude` is only for the repo's own extras: `.env.example`, `.hangar.json`, `node_modules`, `.git`, `.history` and the app's temp files are always skipped.

## Where things are stored

| What                                                   | Where                                                          |
| ------------------------------------------------------ | -------------------------------------------------------------- |
| Settings (share root, project list)                    | `%APPDATA%\Hangar\config.json`                                 |
| Per-machine sync state, local bookmarks, local backups | `%APPDATA%\Hangar\project-state\<projectId>\`                  |
| Shared secrets / server backups                        | `<share root>\<remoteFolder>\secrets\` and `secrets\.history\` |
| Shared bookmarks                                       | `<share root>\<remoteFolder>\portal.json`                      |
| Encrypted secrets and history, when turned on          | `<share root>\<remoteFolder>\vault\`                           |
| Encryption key file                                    | `<share root>\.hangar-key.json`                                |
| This PC's unlocked share keys (protected by Windows)   | `%APPDATA%\Hangar\share-keys.json`                             |

The share root is per machine and never in git: set it in **Settings** (sidebar) on each PC, typing a path or using Browse, so a work machine on `O:\...` and a dev machine on `\\server\share\...` can each point at their own folder. A machine with no config opens Settings on first launch. Only `remoteFolder` (the subfolder name under the root) comes from the committed `.hangar.json`, so it's the same for everyone. It must be a single folder name (no `\`, `/` or leading `.`), and when the manifest sets it, it replaces the project's registered folder on every machine.

## Encryption

Optional and off by default. A team turns it on in **Settings → Encryption** for its whole share: one team passphrase, entered once per PC, and one master key file (`hangar-master-key.pem`) for emergencies, saved once when encryption is first turned on. Give that file to someone you trust, to keep apart from the passphrase and off the share. Hangar can't make another copy. Its first line has a fingerprint, which should match the one in **Settings → Encryption**; check it before turning encryption on again, as anyone who can write to the share can change the key file.

| To do this                                                        | You need                      |
| ----------------------------------------------------------------- | ----------------------------- |
| Unlock, resume a change, change the passphrase, turn off          | Passphrase or master key file |
| Set a new passphrase when it is forgotten (**Forgot Passphrase**) | Master key file               |
| **Replace Key**, **Replace Master Key**                           | Master key file               |

The master key keeps working when the passphrase is changed, the key is replaced, or encryption is turned off and on again, so it gets the team back in if someone changes the passphrase and leaves. These rules stop mistakes in the app, not someone editing files on the share: share permissions do that.

**Replace Key** (new data key and passphrase, every file encrypted again) is for when someone leaves or a passphrase leaks. **Replace Master Key** saves a new master key file and stops the current one working, without touching any secret. Keep the old file until you have tried the new one. If the current file may have been copied, use **Replace Key** afterwards too: with an older copy of `.hangar-key.json`, the old file still opens the key in use at the time.

| Encryption | Secrets              | History                       |
| ---------- | -------------------- | ----------------------------- |
| Off        | `<project>\secrets\` | `<project>\secrets\.history\` |
| On         | `<project>\vault\`   | `<project>\vault\.history\`   |

While it is on, `secrets` is a file telling older versions to update, and `<share root>\.hangar-key.json` holds the data key, locked by the passphrase and by the master key. Only the public half of the master key is on the share. That older versions are stopped by the file has not yet been checked on a real network share (see `TESTING.md`).

### What's protected

- **Encrypted (AES-256-GCM):** tracked files and their history on the share, in Hangar project folders. Turning it on lists any other folder with `secrets` as skipped.
- **Not encrypted:** local files, merge bases and local backups; `projects.json`, `project.json` and `portal.json`; file and project names.
- **Not prevented:** someone who can write to the share can still delete or damage files, or swap two encrypted ones.

Limits to tell the team:

- File server backups and shadow copies may still hold plain versions.
- Anyone who had access may have kept a copy. Replacing the key does not undo that; change the real secrets.
- Losing both the passphrase and the master key file makes the encrypted files and history unreadable.
- The key file keeps earlier keys, after turning encryption off or replacing the key, each still locked by the last passphrase used with it and by the master key. An old passphrase does not open files on the current key, but it does open older copies and backups.

### When something is stuck

- **A file cannot be read** (damaged, locked, or not saved by Hangar): Hangar names it. Close whatever has it open, then **Resume** (or try again). If it still cannot be read, move it somewhere safe off the share first. A change that has started cannot be cancelled, only finished, and nobody can sync until it is. If the check beforehand refused (**Nothing was changed**), nobody is blocked.
- **The error says an earlier copy was kept at `.hangar-key.json.bak`:** saving the key file failed. Make sure nobody is changing encryption, move any damaged `.hangar-key.json` somewhere safe off the share, rename the `.bak` to `.hangar-key.json`, then **Check Again**. It is the earlier version, so the passphrase and the master key file may be the previous ones, and a change may need **Resume**. After replacing the master key, keep both files until you have tried them.
- **The error says the `.bak` holds a key that the key file does not:** move the `.bak` somewhere safe off the share and keep it, as it may be the only way to open some files.

### If the master key file is lost

This is also what to do if the fingerprint in Settings is not the one in your file. If encryption is already off, start at step 2.

Everyone with the passphrase can still sync, change the passphrase and turn encryption off. Only **Replace Key**, **Replace Master Key** and **Forgot Passphrase** are unavailable. To get a new master key file:

1. **Turn Off** encryption with the passphrase. Secrets on the share are plain text until step 3 is done.
2. Move `.hangar-key.json` (and any `.bak`) off the share and keep it, as it may be needed to open older backups. While it is there, turning on again uses the lost master key.
3. **Turn On** encryption, on the PC that turned it off, and save the new master key file. Other PCs ask for the passphrase again.

### Starting again when the key is lost

If the key file is gone with no `.bak` or backup to restore, or both the passphrase and the master key file are lost, the team can only start again with a new key. Nothing left encrypted can be read afterwards without a PC that still has the old key, so do step 1 first.

1. On a PC that still has the key (**Secrets** still shows the files), **Pull** every project, or copy its secrets somewhere safe off the share. This does not include history. On other PCs, the local files are the only copies.
2. Move these off the share and keep them: the `vault` folder of every project, including those under `.trash\`, and `.hangar-key.json` with any `.bak`. Leave the `secrets` files where they are.
3. On **each** PC, close Hangar, keep a copy of `%APPDATA%\Hangar\share-keys.json`, then delete this share's entry from the original. The entry is named after the share root as that PC has it in Settings, in lower case:

   ```json
   {
     "o:\\shared": { "lastState": "on", "passphraseVersion": 1, "keys": { "0a1b2c3d": "..." } }
   }
   ```

   Remove only that entry, and keep the file valid JSON (`{}` when it was the only one). The copy holds the old key, which only the same Windows account on the same PC can open.

4. In **Settings → Encryption**, turn encryption on with a new passphrase, save the new master key file, then **Push** each project from the PC with the files. To go on without encryption instead, delete the file named `secrets` in each project folder, then push.

### Decrypting by hand

This needs a checkout of Hangar's source code and Node 22.18 or later; the installed app does not include it. In that folder:

```
npm run decrypt -- [--master-key <file>] <share root> <file or project folder> <output folder>
```

It uses the master key file if given and otherwise prompts for the passphrase. It only reads the share, never overwrites a file, and refuses to write inside the share root or under any folder holding `.hangar-key.json` or `projects.json`. In Git Bash, run it from PowerShell or with `winpty`. The second path may be relative to the share root. Unlike the app it tries every key in the key file (and its `.bak`), so files left on an old key open with the master key, or the last passphrase used with that key. For a project folder, files from `vault\` keep their paths and any still in `secrets\` go under `from-secrets-folder\`. Files that were never encrypted are copied as they are and marked `(was not encrypted)`. Links are not followed; they are listed and the exit code is 1. For a `.bak` that was moved away, copy it to an empty folder as `.hangar-key.json`, use that folder as the share root and give the file's full path.

## Floorplan

A project can commit an architecture map (made with the `floorplan` Claude skill) at `floorplan/map.html`. The project's **Overview** page shows which commit last changed it and opens it in the browser. It needs a local clone, not the share. **How to run** gives a prompt to paste into Claude Code or Antigravity that rebuilds, commits and pushes the map; Hangar does not run it.

Install the skill once from [TomGreener91/floorplan](https://github.com/TomGreener91/floorplan) (Node.js 18+); **How to run** lists the commands for Antigravity, Claude Code and Codex. A project's first map needs `/floorplan` run once in Claude Code. To update it after that, run inside the project repo:

```
npm run floorplan              # in Hangar: refresh, build, export
node "<Hangar clone>/scripts/floorplan.mjs"   # the same, from any other project
```

If new files lack descriptions the command stops and says so (`--force` overrides); run `/floorplan` in Claude Code, then run it again. The skill ignores the whole `floorplan/` folder, so always add the committed parts with `git add -f floorplan/map.html floorplan/architecture.json floorplan/descriptions`. A merge conflict in `map.html` is fixed by regenerating it, never by hand.

## Security notes

- Every page in the window gets `window.api`, so inside Electron the CSP allows no inline script and the window can't navigate away; links open in the browser. README HTML is also sanitised with DOMPurify.
- Sync paths from the renderer or a repo's manifest are confined to the project folder / share root. README and script reads are limited to registered project folders; git status and manifest detection read any existing folder (Add Project needs that).
- git and Windows Terminal run without a shell. Clone accepts only http(s)/ssh/git/file URLs, `user@host:path` or a local path, because the remote can come from the shared `projects.json`.
- Deleting a project from the share moves its folder to `<share root>\.trash\`; deleting never hard-deletes. Changing encryption does remove the old form of each file, after reading the new one back.
- Local files reach the share only through an explicit push or Track file, never as a side effect of saving settings.
- The Scripts tab runs `npm run <script>` without injecting `.env` values; tools load their own files. Script names containing shell characters are refused.
- Only one instance runs at a time; launching again focuses the open window.

## License

MIT. See [LICENSE](LICENSE).
