# Testing Hangar by hand

`npm test` covers the sync engine, share registry and IPC checks automatically. This walkthrough covers what tests can't: the real window, two teammates sharing one share, and the launchers.

## Sandbox

Everything runs against throwaway folders, never your real settings (`%APPDATA%\Hangar`), repos or share.

```powershell
npm run sandbox            # create %TEMP%\hangar-sandbox (add -- --reset to start over)
npm run build              # once, and again after code changes
npm run sandbox:alice      # window titled "Hangar (Alice)"
npm run sandbox:bob        # second terminal: "Hangar (Bob)"
```

| Folder (under `%TEMP%\hangar-sandbox`) | What it is                                                                                      |
| -------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `share\`                               | The network share both teammates point at                                                       |
| `origin\*.git`                         | Bare git repos standing in for the git server                                                   |
| `alice\repos\`                         | Alice's clones: `billing-api` (registered, with secrets) and `payments-worker` (not registered) |
| `bob\repos\`                           | Empty: Bob clones from inside Hangar                                                            |
| `alice\appdata\`, `bob\appdata\`       | Each instance's settings and sync state (instead of `%APPDATA%\Hangar`)                         |

Each window re-reads the team project list (and the open Secrets tab) when it regains focus, so click into Bob's window to see what Alice just did. If a launch fails with `spawn UNKNOWN` right after Electron was first downloaded, run it again; antivirus was still scanning the new binary.

## 1. First push (Alice)

1. Alice opens **Billing API → Secrets**. Expect 3 files marked **Not on Server**: `.env`, `apps/web/.env.local`, `api/local.settings.json`.
2. Expand `.env`. Expect `PRIVATE_KEY` as one variable (multi-line value), `FEATURE_FLAGS` (from an `export` line), and `DB_PASSWORD` = `s3cret pass#1`.
3. **Sync All**. Every file turns **In Sync** and appears under `share\billing-api\secrets\`.

## 2. Clone and pull (Bob)

1. Bob opens straight into **Billing API** (his only project, from the share's list), marked **Remote**. The Overview offers **Pull / Clone**.
2. Every tab is shown; Secrets, Scripts and Docs carry a warning icon. **Secrets** lists the share's files read-only (values masked, reveal and copy work, no editing or syncing) under a "Read-only" banner with **Clone or Link**. **Scripts** and **Docs** show "Local Clone Required".
3. **Pull / Clone** into `bob\repos`. The warning icons go away.
4. **Secrets** shows 3 files **Missing Locally**. **Sync All** writes them into Bob's clone, byte-identical to Alice's (`.env` keeps its comment and quoting).
5. Rename: Alice **Edit Details** → new name → Save. Click into Bob's window: the new name shows there too.

## 3. Merge without conflicts

1. Alice: in `.env`, **Add Variable** `DB_HOST` = `db2.dev.internal` (same name replaces the value).
2. Bob: in `.env`, **Add Variable** `CACHE_TTL` = `300`.
3. Alice **Sync**, then Bob **Sync**. Bob's file has both changes, with no prompt. Alice **Sync** again to receive `CACHE_TTL`.
4. `share\billing-api\secrets\.history\` holds the replaced versions, named `.env_<time>_<alice|bob>`. Local backups are under `<name>\appdata\project-state\<id>\history\`.

## 4. Conflict

1. Both change `DB_PASSWORD` to different values. Bob also adds `BOB_ONLY` = `1`; Alice also changes `DB_USER`.
2. Alice **Sync**: succeeds. Bob **Sync**: a notice naming `DB_PASSWORD`, and the dialog opens with a **Mine / Server** choice for `DB_PASSWORD`.
3. Pick a side, then **Merge with My Choices** (disabled until every variable has a choice). Bob's file ends up with the chosen `DB_PASSWORD`, his `BOB_ONLY` and Alice's `DB_USER`. Alice syncs and gets the same file.
4. Repeat with conflicts in two files and use **Sync All**: the dialog shows "1 more file after this" and opens the second file once the first is merged.
5. **Pull to Local** / **Push to Server** still replace the whole file (the footer warns that the other side's other changes are dropped; a backup is kept).

## 5. Deletes, JSON and new files

1. Alice deletes `API_BASE_URL` (bin icon), then syncs. Bob syncs: it's gone from his file too.
2. Expand `api/local.settings.json`: shows the `Values` keys plus `IsEncrypted`. Add a variable and check the file stays valid JSON.
3. **Add Secret File** `config/appsettings.Development.json` with `{}`. It's created locally and on the share, and `.hangar.json` in the repo gains the pattern (`git status` shows it modified).
4. Try adding `..\outside.env`: refused.
5. **Add Variable** named `A=B`, `#A`, `A B` or `1A`: an inline error appears and **Save** stays disabled. `app.name-1` is accepted.
6. With `DB_PASSWORD` hidden, filter for part of its value: no match. Reveal it and the filter finds it.

## 6. Share offline

1. Alice: **Settings** → share path `%TEMP%\hangar-sandbox\share-offline` → **Save**. Expect "Saved on this machine, but the share was not updated".
2. **Secrets → Refresh**: "Network share is not reachable". Nothing is written anywhere.
3. Set the path back to `...\hangar-sandbox\share`.

## 7. Hub, launchpad and git

1. Overview → Bookmarks shows the seeded **API docs** and **Build pipeline**. Alice adds one and clicks **Sync Bookmarks**; Bob clicks **Sync Bookmarks** and sees it.
2. Both edit the same bookmark differently, then sync: the second gets the conflict dialog (keep mine / theirs / both).
3. Launchpad: **Open Terminal** (Windows Terminal in the repo), **Local Explorer**, **Remote Share** (opens `share\billing-api`), **Open WebStorm** (if installed).
4. Edit a committed file (such as `README.md`) in Bob's clone, then **Refresh**: Git Status shows **1 uncommitted file**.

## 8. Scripts

| Script            | Expect                                                                       |
| ----------------- | ---------------------------------------------------------------------------- |
| `hello`           | Prints a line, exits with code 0                                             |
| `colors`          | Green, red and bold text in the console                                      |
| `env-check`       | `(not set, as expected)`: Hangar doesn't inject `.env` values                |
| `watch`           | Ticks every second; switch tabs and come back, output kept; **Stop** ends it |
| `fail`            | Exit code 3, shown in red                                                    |
| `unsafe & whoami` | Refused: "has characters Hangar won't pass to a shell"; nothing runs         |

## 9. Docs

README renders with the table and code block. No alert appears, the `javascript:` link does nothing, and the form button is gone. The safe link opens in your browser.

## 10. Add and delete a project

1. Alice: **New Project** → `alice\repos\payments-worker` → name defaults to `payments-worker` → **Register**. The repo gains a `.hangar.json`, and the share gains a folder plus an entry in `projects.json`.
2. Click into Bob's window: **payments-worker** is listed as **Remote**.
3. Committed manifests are left alone: clone `billing-api` outside Hangar (`git clone %TEMP%\hangar-sandbox\origin\billing-api.git`) and use **New Project** on that folder. If that teammate hasn't linked Billing API yet, it offers **Link to Existing Project** (no name field); if they have, it says the project is already linked and where. Either way `.hangar.json` is unchanged (`git status` is clean).
4. Unlink: on a linked project, Delete → **Unlink (Safe)**. It stays in the list as **Remote**; files on disk and the share are untouched.
5. Without a repository: Alice **New Project**, leave the path empty, name it `Reporting` → **Create Without Repository**. It opens as **Remote** with **Link Local Folder** featured on the Overview, gets a share folder and a `projects.json` entry, and shows up in Bob's window.
6. Link it later: create an empty repo (`git init %TEMP%\hangar-sandbox\alice\repos\reporting`), then Overview → **Link Local Folder** → Browse to it → **Save Changes**. The warning icons go away and the repo gains a `.hangar.json` naming the project. Linking `billing-api` there instead is refused (already linked, or its `.hangar.json` names another project).
7. Tags: Alice **Edit Details** on Billing API → Tags `web`, `C#` (Enter or comma adds, Backspace removes the last). Typing `unity` on another project offers existing tags. Click into Bob's window: the cards show the tags and the tag row above the grid lists them.
8. Filters on Projects: **All / Linked / Not linked** (counts per option), tag chips (a project shows if it has any selected tag; clicking a tag on a card toggles it too; **Clear** resets), and the search box also matches tags. They combine.
9. Alice: delete **payments-worker** from the share. Its folder moves to `share\.trash\<folder>_<time>_alice`, and it's gone from `projects.json`. Click into Bob's window: it's no longer listed.

## 11. One window per settings folder

Run `npm run sandbox:alice` again while Alice is open: the existing window is focused instead of a second one starting.

## 12. Encryption

Start from a sandbox where both teammates have synced Billing API (sections 1 and 2). Passphrases need 12 characters or more.

1. **Turn on.** Alice: **Settings → Encryption → Turn On**, choose a passphrase, **Turn On Encryption**. Cancel the save dialog: nothing changes and the form says so. Try again and save in the sandbox's `share` folder: it is refused. Then save `hangar-master-key.pem` outside `share`. Expect the badge **On**, `share\billing-api\vault\` holding the files and history, `share\billing-api\secrets` as a one-line file, and `share\.hangar-key.json`.
2. **Unlock.** Click into Bob's window: **Secrets** says the share is encrypted. **Settings** → **Unlock** with the passphrase. A wrong one is refused. Secrets then shows the files **In Sync**, and a change still syncs both ways.
3. **Decrypt script.** Expect the output to match Alice's file (`fc.exe` reports no differences):

   ```powershell
   $box = "$env:TEMP\hangar-sandbox"
   npm run decrypt -- "$box\share" billing-api "$box\decrypted"
   fc.exe "$box\decrypted\.env" "$box\alice\repos\billing-api\.env"
   ```

   Run it again with `--master-key <path to hangar-master-key.pem>` before `"$box\share"` and a new output folder. It does not prompt, and the output is the same.

4. **Change passphrase.** Alice: **Change Passphrase**, confirming with the current passphrase (the master key file works too). Bob is asked to **Unlock** again: the old passphrase is refused and the new one works. Before unlocking, Bob can instead use **Forgot Passphrase** with the master key file to set another; then Alice's **Settings** asks her to **Unlock** with Bob's new one.
5. **Replace key.** If Bob set a new passphrase in step 4, Alice unlocks with it first, as **Replace Key** is only offered once her PC is unlocked. Alice: **Replace Key**, with the master key file (the passphrase is not offered) and a new passphrase. Bob unlocks with the new passphrase. In the script, the new passphrase decrypts everything and the previous one reports each file as using a key it does not open (use a new output folder each time). `--master-key` still decrypts everything.
6. **Replace master key.** Alice: **Replace Master Key**, choose the current file, and save the new one under another name; choosing the current file's name is refused. **Replace Key** then refuses the old file and accepts the new one. Bob stays unlocked, and the fingerprint in **Settings** is the one on the first line of the new file.
7. **Turn off.** Alice: **Turn Off**, enter the passphrase, tick the acknowledgement, **Turn Off Encryption**. Expect `secrets\` to be a folder again and `vault\` gone. Bob's **Settings** offers **Continue Without Encryption**; until then he can't push.
8. **On again.** Alice: **Turn On** says the same master key is used and shows its fingerprint, and no save dialog opens. The file from step 6 still works in the script.

### Required before release

**Not yet done:** on a real network share, turn encryption on with the new build, then open the same share with the previously released Hangar and try to sync and push. It must fail on the `secrets` file: no plain text written to the share, and no encrypted bytes in a local file. The local sandbox does not prove this.
