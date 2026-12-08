import type {
  AppConfig,
  FileSyncItem,
  FileSyncResult,
  ProjectLink,
  SecretResolution,
  SyncDirection,
  SyncStatus,
} from '@/types';
import { describeSecretConflicts, mergeSecretContent } from '@/utils/secretParser';

/**
 * Both copies of a mock file, plus `base`: the copy both sides last agreed on (the real app keeps
 * this per machine as the merge base). Without a base the stored status is used as-is.
 */
interface MockContents {
  local: string;
  remote: string;
  base?: string | null;
}

const BACKEND_ENV_LOCAL = `# Billing Backend Environment
PORT=8080
DATABASE_URL=postgresql://postgres:secret@localhost:5432/billing_dev
STRIPE_API_KEY=sk_test_51MockOldLocalKey
JWT_SECRET=supersecret123
ENABLE_DEBUG_LOGS=true
`;

const minutesAgo = (minutes: number) => new Date(Date.now() - 1000 * 60 * minutes).toISOString();

/** In-memory state for browser preview (`npm run dev`), where there is no Electron preload. */
export const mockState = {
  config: {
    globalNetworkRoot: '\\\\fileserver\\shared\\Development_Envs',
    projects: [
      {
        id: 'billing-platform',
        name: 'Billing Platform',
        localPath: 'C:\\projects\\billing-platform',
        remoteFolder: 'billing-platform',
        tags: ['web', 'payments'],
      },
      {
        id: 'auth-service',
        name: 'Auth Service',
        localPath: 'C:\\projects\\auth-service',
        remoteFolder: 'auth-service',
        tags: ['web'],
      },
      {
        id: 'reporting-tool',
        name: 'Reporting Tool',
        localPath: '',
        remoteFolder: 'reporting-tool',
        isRemoteOnly: true,
        tags: ['internal'],
      },
    ],
  } as AppConfig,
  links: [] as ProjectLink[],
  files: {
    'billing-platform': [
      {
        relativePath: '.env',
        localExists: true,
        remoteExists: true,
        status: 'IN_SYNC',
        localMtime: minutesAgo(60 * 24),
        remoteMtime: minutesAgo(60 * 24),
        localSize: 512,
        remoteSize: 512,
      },
      {
        relativePath: 'apps/backend/.env.development',
        localExists: true,
        remoteExists: true,
        status: 'REMOTE_AHEAD',
        localMtime: minutesAgo(60 * 5),
        remoteMtime: minutesAgo(30),
        localSize: 1024,
        remoteSize: 1120,
      },
      {
        relativePath: 'apps/frontend/.env.local',
        localExists: true,
        remoteExists: true,
        status: 'CONFLICT',
        localMtime: minutesAgo(10),
        remoteMtime: minutesAgo(60 * 48),
        localSize: 420,
        remoteSize: 390,
      },
      {
        relativePath: 'apps/api/.env.staging',
        localExists: true,
        remoteExists: true,
        status: 'CONFLICT',
        localMtime: minutesAgo(20),
        remoteMtime: minutesAgo(90),
        localSize: 310,
        remoteSize: 298,
      },
      {
        relativePath: 'config/serversettings.json',
        localExists: false,
        remoteExists: true,
        status: 'REMOTE_ONLY',
        remoteMtime: minutesAgo(15),
        remoteSize: 850,
      },
      {
        relativePath: 'scripts/temp.env',
        localExists: true,
        remoteExists: false,
        status: 'LOCAL_ONLY',
        localMtime: minutesAgo(0),
        localSize: 120,
      },
    ],
    'auth-service': [
      {
        relativePath: '.env',
        localExists: true,
        remoteExists: true,
        status: 'IN_SYNC',
        localMtime: minutesAgo(0),
        remoteMtime: minutesAgo(0),
        localSize: 320,
        remoteSize: 320,
      },
    ],
  } as Record<string, FileSyncItem[]>,
  fileContents: {
    // Only the server changed since the last sync, so Sync pulls
    'apps/backend/.env.development': {
      local: BACKEND_ENV_LOCAL,
      base: BACKEND_ENV_LOCAL,
      remote: `# Billing Backend Environment
PORT=8080
DATABASE_URL=postgresql://postgres:secret@localhost:5432/billing_dev
STRIPE_API_KEY=sk_test_51MockUpdatedRemoteKeyByAlice
JWT_SECRET=supersecret123
ENABLE_DEBUG_LOGS=true
NEW_FEATURE_FLAG_MIGRATION=true
RATE_LIMIT_RPM=600
`,
    },
    // Both sides changed VITE_THEME (a real conflict); VITE_NEW_LOCAL_SETTING is a local addition
    'apps/frontend/.env.local': {
      local: `VITE_API_URL=http://localhost:8080
VITE_ENABLE_MOCK=false
VITE_THEME=dark
VITE_NEW_LOCAL_SETTING=experiment_a
`,
      base: `VITE_API_URL=http://localhost:8080
VITE_ENABLE_MOCK=false
VITE_THEME=blue
`,
      remote: `VITE_API_URL=http://localhost:8080
VITE_ENABLE_MOCK=false
VITE_THEME=light
`,
    },
    // Three variables changed on both sides, one deleted here but edited on the server, and a
    // one-sided change on each side that merges by itself
    'apps/api/.env.staging': {
      local: `API_BASE_URL=https://staging-api.internal
DB_POOL_SIZE=20
CACHE_TTL_SECONDS=120
LOG_LEVEL=debug
SENTRY_ENVIRONMENT=staging
FEATURE_INVOICE_EXPORT=true
`,
      base: `API_BASE_URL=https://staging-api.internal
DB_POOL_SIZE=10
CACHE_TTL_SECONDS=300
LOG_LEVEL=info
LEGACY_PDF_RENDERER=true
SENTRY_ENVIRONMENT=staging
`,
      remote: `API_BASE_URL=https://staging-api.internal
DB_POOL_SIZE=15
CACHE_TTL_SECONDS=600
LOG_LEVEL=warn
LEGACY_PDF_RENDERER=false
SENTRY_ENVIRONMENT=staging-eu
`,
    },
    'config/serversettings.json': {
      local: '',
      remote: '{\n  "Values": {\n    "ServiceBusConnection": "Endpoint=sb://mock"\n  }\n}\n',
    },
  } as Record<string, MockContents>,
};

/** Mark a mock file as synced after a mock push/pull. */
export function markMockSynced(item: FileSyncItem): void {
  const now = new Date().toISOString();
  Object.assign(item, {
    status: 'IN_SYNC',
    localExists: true,
    remoteExists: true,
    localMtime: now,
    remoteMtime: now,
  });
}

/** Track a mock file in memory for preview. */
export function mockTrackSecretFile(
  projectId: string,
  relativePath: string,
  initialContent?: string,
): boolean {
  if (!mockState.files[projectId]) mockState.files[projectId] = [];
  const existing = mockState.files[projectId].find((f) => f.relativePath === relativePath);
  if (!existing) {
    const now = new Date().toISOString();
    mockState.files[projectId].push({
      relativePath,
      localExists: true,
      remoteExists: true,
      status: 'IN_SYNC',
      localMtime: now,
      remoteMtime: now,
      localSize: (initialContent ?? '').length,
      remoteSize: (initialContent ?? '').length,
    });
    mockState.fileContents[relativePath] = {
      local: initialContent ?? `# ${relativePath}\n`,
      remote: initialContent ?? `# ${relativePath}\n`,
    };
  }
  return true;
}

/**
 * A mock file's status from its contents, as the real scan derives it from hashes and the merge base:
 * only the server moved on (pull), only this machine did (push), or both did.
 */
function contentStatus(contents: MockContents): SyncStatus {
  if (contents.local === contents.remote) return 'IN_SYNC';
  if (contents.local === contents.base) return 'REMOTE_AHEAD';
  if (contents.remote === contents.base) return 'LOCAL_AHEAD';
  return 'CONFLICT';
}

/** Re-derive a tracked file's status after its mock contents changed (an edit or a sync). */
export function refreshMockStatus(item: FileSyncItem): void {
  const contents = mockState.fileContents[item.relativePath];
  if (!contents || contents.base === undefined || !item.localExists || !item.remoteExists) return;
  item.status = contentStatus(contents);
}

/**
 * Sync one mock file with the app's own three-way merge, so the browser preview behaves like the
 * desktop app: one-sided changes merge, and a key changed on both sides comes back as a conflict
 * until the user picks a side for it.
 */
export function mockSyncFile(
  projectId: string,
  relativePath: string,
  direction: SyncDirection,
  resolutions: Record<string, SecretResolution> = {},
): FileSyncResult {
  const item = mockState.files[projectId]?.find((f) => f.relativePath === relativePath);
  if (!item) return { success: false, error: `${relativePath} is not tracked` };

  const contents = mockState.fileContents[relativePath];
  if (!contents) {
    // No sample contents for this file: nothing to merge, so just mark it synced
    markMockSynced(item);
    return { success: true, action: 'merged' };
  }

  let merged: string;
  let action: FileSyncResult['action'] = 'merged';
  if (direction === 'push' || !item.remoteExists) {
    merged = contents.local;
    action = 'pushed';
  } else if (direction === 'pull' || !item.localExists) {
    merged = contents.remote;
    action = 'pulled';
  } else {
    const result = mergeSecretContent(
      contents.base ?? null,
      contents.local,
      contents.remote,
      relativePath,
      resolutions,
    );
    if ('conflicts' in result) {
      return {
        success: false,
        conflict: true,
        conflictingKeys: result.conflicts,
        conflictDetails: describeSecretConflicts(
          contents.local,
          contents.remote,
          relativePath,
          result.conflicts,
        ),
      };
    }
    merged = result.content;
  }

  Object.assign(contents, { local: merged, remote: merged, base: merged });
  markMockSynced(item);
  return { success: true, action };
}
