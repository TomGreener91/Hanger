import type { ProjectManifest } from '@/types';

/** Files a new project's `.hangar.json` tracks until the team edits it. */
export const DEFAULT_TRACKED_FILES = [
  { pattern: '**/.env*', description: 'Environment variables' },
  { pattern: 'api/local.settings.json', description: 'Local settings' },
  { pattern: 'config/serversettings*', description: 'Server configuration' },
];

/** The manifest written into a repo that doesn't have one yet. */
export const defaultManifest = (projectId: string, remoteFolder: string): ProjectManifest => ({
  projectId,
  remoteFolder,
  files: DEFAULT_TRACKED_FILES,
});
