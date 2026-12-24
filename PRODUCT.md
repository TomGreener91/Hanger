# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Developers across several teams in the organisation. Each works on several repositories and on more than one machine (for example a work PC and a dev PC), and each team shares project secrets and config through one on-prem network share.

Their job when they open the app: get a project's local `.env`/config files in step with the team's copy without clobbering anyone, and get into the project (IDE, terminal, scripts, bookmarks, README) from one place. Both jobs carry equal weight.

## Product Purpose

Hangar is a desktop developer-operations portal. It keeps each project's environment and config files in sync between a developer's machine and the team's network share, and gives every registered project a hub to start work from.

Success means secrets never travel over chat, a new machine or teammate is set up from the share in minutes, and an edit or deletion made on one machine reaches the others without overwriting a change someone else made.

## Positioning

- **No backend.** Hangar reads and writes a Windows drive or UNC share directly with the developer's own OS permissions. There is no server, SaaS secret store or account to run.
- **Three-way sync.** Each machine remembers the last version it synced, so concurrent edits to different keys merge automatically, deletions propagate, and only keys changed on both sides need a decision, made in a side-by-side diff.
- **In-repo manifest.** Each repository commits a `.hangar.json` that defines which files are tracked and which share subfolder they live in.

## Operating Context

- Electron desktop app, Windows only (NSIS installer; CI tests and builds on Windows), rendered as a web UI. Minimum window 900×600.
- Used alongside WebStorm, Windows Terminal/PowerShell, git and npm.
- The share root is set per machine in Settings (drive letter or UNC path) and can be offline or unmapped.
- Share layout per project: `<root>\<remoteFolder>\secrets\` holds tracked files, `secrets\.history\` holds timestamped backups, and `portal.json` holds the team's bookmarks.
- Per-machine state (settings, merge bases, local backups, local bookmarks) lives in the app's AppData folder, never in the repo.
- Vocabulary: project, share, local copy, server copy, sync, push, pull, conflict, both changed, history snapshot, hub, bookmarks, launchpad, scripts.

## Capabilities and Constraints

- **Secrets:** scan tracked files, per-file and sync-all, three-way merge for `.env` and JSON, whole-file conflicts for other formats, diff view with pull or push, add/remove variables, masked values with reveal and copy.
- **Hub:** launch WebStorm, terminal, Explorer and the share folder; git branch and working-tree status; team bookmarks synced through `portal.json` with three-way conflict resolution.
- **Scripts:** run the repo's npm scripts with a live ANSI console. Tools load their own `.env` files; Hangar injects nothing.
- **Docs:** render the repo's README.
- **Encryption (optional, off by default):** a team can encrypt its share's secrets and history with a shared passphrase, plus one master key file that a trusted person keeps for emergencies. Either one unlocks, changes the passphrase or turns it off; replacing the key or the master key needs the master key file.
- **Security constraints:** README HTML, manifests and package scripts come from repositories and are treated as untrusted. Strict CSP, no in-window navigation, isolated preload API, and every path confined to the project folder or share root.
- **Undecided:** retention policy for `.history` backups on the share; auto-update.

## Brand Commitments

- **Name:** Hangar (chosen 2026-10-10). It replaces "CD Dev Project Management" and "CD Projects"; nothing user-facing should carry the old names.
- **Mark:** three stacked decks with an H on the apricot (#FFB86B) roof deck, over indigo decks on a dark (#1B1D2A) rounded tile. `public/icon.svg` is the master, and `public/icon-small.svg` is the cut for 16–32px (a single deck). The navbar and favicon use the small cut; `icon.png` and the multi-size `icon.ico` are rendered from both.
- **Identity:** the dark navy theme stays, with indigo for actions and apricot for the brand only (decided 2026-12-23). A layered information layout was considered and deferred; new work follows DESIGN.md.

## Evidence on Hand

- No usage data, testimonials, adoption figures or benchmarks exist. Do not invent them.
- The only brand asset is the Hangar mark in `public/`. There are no guidelines beyond DESIGN.md.

## Product Principles

1. **Never lose a teammate's change.** Merges are three-way, every overwrite is backed up, and real conflicts are shown rather than guessed.
2. **Your machine, your share, your permissions.** No backend; nothing leaves the network share the team already controls.
3. **One place per project.** Everything needed to start work on a project is one click from its hub.
4. **Repositories are untrusted input.** README content, manifests and scripts never get more power than the user grants them.
5. **Fail loudly, with a way out.** An offline share or a failed sync is shown with what happened and what to do next, never swallowed.

## Accessibility & Inclusion

WCAG 2.2 AA is the bar: 4.5:1 text contrast, visible keyboard focus, 24px minimum targets, keyboard-operable dialogs, and reduced-motion support.
