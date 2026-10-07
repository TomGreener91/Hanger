# CD Dev Project Management (Vue 3 + Vite + Tailwind CSS v4 + Electron)

Desktop utility for development teams to synchronize and share environment and configuration files across local workspaces and a secure on-prem network share.

## Features
- **Zero Backend Required**: Directly reads/writes to Windows/UNC network shares (`\\nas01\shared\env-store`) using native OS permissions.
- **In-Repo Discovery**: Read-only `.envsync.json` files committed to Git allow automatic discovery when a project is imported. The app only writes this file when you register a project and the settings changed.
- **3-Way Sync**: Each machine remembers the last version it synced, so a key deleted on one side and untouched on the other is deleted, and only keys changed on *both* sides need a decision. Files that aren't `.env` or JSON are merged as a whole file.
- **Visual Diff Engine**: Side-by-side / line-by-line diff comparing local vs network share before confirming any sync.
- **Snapshot Backups**: The previous server copy is snapshotted to `secrets/.history/` on the share before any overwrite; the previous local copy is snapshotted under the app's data folder.
- **Project Hub**: Team bookmarks live in `portal.json` on the share. Local edits and sync state are kept per machine in the app's data folder, not in the repo.
- **Tailwind CSS v4 & Vue 3**: Clean, modern dark mode UI built with Tailwind v4 `@import "tailwindcss"` and Vue 3 `<script setup>`.
- **Dual Runtime**:
  - Run in browser dev mode (`npm run dev`) with interactive mock storage.
  - Run with native Node filesystem I/O in Electron (`npm run electron:dev`).

## Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Run in Web Preview Mode (Instant Browser Test)
```bash
npm run dev
```

### 3. Run in Native Electron Mode
```bash
npm run electron:dev
```

### 4. Check Your Changes
```bash
npm run typecheck
npm test
```

## Where Things Are Stored
| What | Where |
| --- | --- |
| App settings (share root, project list) | `%APPDATA%\CD Dev Project Management\env-sync-config.json` |
| Per-machine sync state, local bookmarks, local backups | `%APPDATA%\CD Dev Project Management\project-state\<projectId>\` |
| Shared secrets | `<share root>\<remoteFolder>\secrets\` |
| Server backups | `<share root>\<remoteFolder>\secrets\.history\` |
| Shared bookmarks | `<share root>\<remoteFolder>\portal.json` |

Older versions stored bookmarks as `links` / `syncedLinks` inside `.envsync.json`. They are picked up once on first load; after that you can delete those two fields from the committed file.

The Scripts tab runs `npm run <script>` without injecting any `.env` values. Vite, dotenv, Azure Functions Core Tools and similar tools load their own files with the correct per-mode precedence.

## Tracked File Patterns
Configure `.envsync.json` in your repository root:
```json
{
  "projectId": "billing-service",
  "remoteFolder": "billing-service",
  "files": [
    { "pattern": ".env*" },
    { "pattern": "apps/**/.env*" },
    { "pattern": "config/serversettings*.json" }
  ],
  "exclude": [
    "**/.env.example"
  ]
}
```
