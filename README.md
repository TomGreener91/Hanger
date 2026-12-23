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

The share root is per machine and never in git: set it in **Settings** (sidebar) on each PC, typing a path or using Browse, so a work machine on `O:\...` and a dev machine on `\\server\share\...` can each point at their own folder. A machine with no config opens Settings on first launch. Only `remoteFolder` (the subfolder name under the root) comes from the committed `.hangar.json`, so it's the same for everyone. It must be a single folder name (no `\`, `/` or leading `.`), and when the manifest sets it, it replaces the project's registered folder on every machine.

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
- Deleting a project from the share moves its folder to `<share root>\.trash\`; nothing on the share is hard-deleted.
- Local files reach the share only through an explicit push or Track file, never as a side effect of saving settings.
- The Scripts tab runs `npm run <script>` without injecting `.env` values; tools load their own files. Script names containing shell characters are refused.
- Only one instance runs at a time; launching again focuses the open window.

## License

MIT. See [LICENSE](LICENSE).
