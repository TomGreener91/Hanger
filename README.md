# CD Dev Project Management (Vue 3 + Vite + Tailwind CSS v4 + Electron)

Desktop utility for development teams to synchronize and share environment and configuration files across local workspaces and a secure on-prem network share.

## Features
- **Zero Backend Required**: Directly reads/writes to Windows/UNC network shares (`\\nas01\shared\env-store`) using native OS permissions.
- **In-Repo Discovery**: Read-only `.envsync.json` files committed to Git allow automatic discovery when a project is imported.
- **Visual Diff Engine**: Side-by-side / line-by-line diff comparing local vs network share before confirming any sync.
- **Snapshot Backups**: Automatically snapshots the previous file state to `.history/` before any overwrite.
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
