import type { AppConfig, FileSyncItem, ProjectLink } from '@/types';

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
    'apps/backend/.env.development': {
      local: `# Billing Backend Environment
PORT=8080
DATABASE_URL=postgresql://postgres:secret@localhost:5432/billing_dev
STRIPE_API_KEY=sk_test_51MockOldLocalKey
JWT_SECRET=supersecret123
ENABLE_DEBUG_LOGS=true
`,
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
    'apps/frontend/.env.local': {
      local: `VITE_API_URL=http://localhost:8080
VITE_ENABLE_MOCK=false
VITE_THEME=dark
VITE_NEW_LOCAL_SETTING=experiment_a
`,
      remote: `VITE_API_URL=http://localhost:8080
VITE_ENABLE_MOCK=false
VITE_THEME=light
`,
    },
    'config/serversettings.json': {
      local: '',
      remote: '{\n  "Values": {\n    "ServiceBusConnection": "Endpoint=sb://mock"\n  }\n}\n',
    },
  } as Record<string, { local: string; remote: string }>,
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
