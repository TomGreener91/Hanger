import type {
  AppConfig,
  ChangeProgress,
  ChangeResult,
  EncryptionStatus,
  FileSyncItem,
  FileSyncResult,
  GitChange,
  GitStatus,
  MasterSecret,
  ProjectEntry,
  ProjectLink,
  SecretResolution,
  ShareSecret,
  SyncDirection,
  SyncStatus,
} from '@/types';
import { PREFS_KEY } from '@/stores/ui.store';
import { LOCK_MESSAGES } from '@/utils/shareLock';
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

/** Extra clones so the preview shows how the sidebar copes with a developer's 30+ projects. */
const EXTRA_CLONE_NAMES = [
  'Admin Console',
  'Analytics Pipeline',
  'Booking Engine',
  'Catalog Service',
  'Checkout Web',
  'CMS Backend',
  'Customer Portal',
  'Data Warehouse ETL',
  'Delivery Tracker',
  'Design System',
  'Email Service',
  'Feature Flags',
  'Fleet Manager',
  'Gateway API',
  'Helpdesk Widget',
  'Identity Admin',
  'Inventory Sync',
  'Invoice Generator',
  'Loyalty Rewards',
  'Marketing Site',
  'Mobile API',
  'Notification Hub',
  'Order Service',
  'Partner Portal',
  'Payments Gateway',
  'Pricing Engine',
  'Search Indexer',
  'Shipping Labels',
  'Support Bot',
  'Warehouse App',
];
const EXTRA_CLONE_TAGS = ['web', 'internal', 'payments', 'mobile'];

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

const EXTRA_CLONES: ProjectEntry[] = EXTRA_CLONE_NAMES.map((name, index) => ({
  id: slug(name),
  name,
  localPath: `C:\\projects\\${slug(name)}`,
  remoteFolder: slug(name),
  tags: [EXTRA_CLONE_TAGS[index % EXTRA_CLONE_TAGS.length]],
}));

/** One tracked file in a given state, without sample contents, so sidebar dots vary. */
const statusOnlyFile = (status: SyncStatus, error?: string): FileSyncItem[] => [
  {
    relativePath: '.env',
    localExists: true,
    remoteExists: true,
    status,
    error,
    localMtime: minutesAgo(45),
    remoteMtime: minutesAgo(20),
    localSize: 256,
    remoteSize: 260,
  },
];

/** What the preview's "Recent on this computer" starts with, most recent first. */
const MOCK_RECENT_PROJECT_IDS = [
  'billing-platform',
  'customer-portal',
  'mobile-api',
  'order-service',
  'auth-service',
  'design-system',
  'pricing-engine',
  'support-bot',
  'gateway-api',
  'loyalty-rewards',
];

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
      ...EXTRA_CLONES,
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
    'customer-portal': statusOnlyFile('REMOTE_AHEAD'),
    'mobile-api': statusOnlyFile('CONFLICT'),
    'order-service': statusOnlyFile('LOCAL_AHEAD'),
    'inventory-sync': statusOnlyFile('REMOTE_AHEAD'),
    'gateway-api': statusOnlyFile(
      'UNREADABLE',
      'Could not read .env on the share: Not an encrypted Hangar file. If it is damaged or was not saved by Hangar, move it off the share, then push your copy again.',
    ),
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

/** Give a fresh preview a recent-projects history, so the sidebar's trimmed list is visible at once. */
export function seedMockPreferences(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Record<string, unknown>;
    if (Array.isArray(saved.recentProjectIds) && saved.recentProjectIds.length) return;
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ ...saved, recentProjectIds: MOCK_RECENT_PROJECT_IDS }),
    );
  } catch {
    // Unreadable saved prefs: the store falls back to defaults, which is fine for a preview
  }
}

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
  if (item.status === 'UNREADABLE') return { success: false, error: item.error };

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

/** Sample working trees for the preview; every other clone is clean on main. */
const MOCK_GIT: Record<string, Partial<GitStatus>> = {
  'billing-platform': {
    branch: 'feature/invoice-export',
    upstream: 'origin/feature/invoice-export',
    ahead: 1,
    changes: [
      { path: 'apps/api/src/invoices/export.ts', area: 'staged', code: 'M' },
      { path: 'apps/api/src/invoices/export.ts', area: 'unstaged', code: 'M' },
      { path: 'apps/api/src/invoices/csv.ts', area: 'staged', code: 'A' },
      {
        path: 'apps/frontend/src/pages/Invoices.vue',
        fromPath: 'apps/frontend/src/pages/Billing.vue',
        area: 'staged',
        code: 'R',
      },
      { path: 'apps/frontend/src/legacy/pdf.ts', area: 'unstaged', code: 'D' },
      { path: 'docs/invoice-export.md', area: 'untracked', code: '?' },
    ],
  },
  'customer-portal': { upstream: 'origin/main', behind: 3 },
  'design-system': {
    branch: 'chore/tokens',
    upstream: 'origin/chore/tokens',
    changes: [
      { path: 'src/tokens/colors.css', area: 'unstaged', code: 'M' },
      { path: 'src/components/Button.vue', area: 'conflicted', code: 'U' },
    ],
  },
  'order-service': {
    upstream: 'origin/main',
    changes: [{ path: 'scripts/seed-orders.ts', area: 'untracked', code: '?' }],
  },
};

/** When each preview clone last fetched; a fetch in the preview resets it to now. */
const mockFetchedAt: Record<string, string> = {};

const projectIdForPath = (localPath: string) =>
  mockState.config.projects.find((p) => p.localPath === localPath)?.id ?? '';

/** Git status for a preview clone, shaped like the desktop app's porcelain scan. */
export function mockGitStatus(localPath: string): GitStatus {
  const projectId = projectIdForPath(localPath);
  const sample = MOCK_GIT[projectId] ?? {};
  const changes: GitChange[] = sample.changes ?? [];
  const modifiedCount = new Set(changes.map((c) => c.path)).size;
  return {
    branch: 'main',
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    remoteUrl: `https://dev.azure.com/team/projects/_git/${projectId || 'repo'}`,
    lastFetchedAt: mockFetchedAt[projectId] ?? minutesAgo(60 * 3),
    ...sample,
    changes,
    modifiedCount,
    isClean: modifiedCount === 0,
  };
}

/** Preview fetch: brings remote-tracking refs up to date, so nothing new arrives. */
export function mockGitFetch(localPath: string): GitStatus {
  mockFetchedAt[projectIdForPath(localPath)] = new Date().toISOString();
  return mockGitStatus(localPath);
}

const MOCK_FINGERPRINT = '3F9A-07C2-B81E-5D64';

/** Every encryption screen, by the name used in `?encryption=<name>`. */
const ENCRYPTION_SCREENS: Record<string, Partial<EncryptionStatus>> = {
  on: { state: 'on', masterKeyFingerprint: MOCK_FINGERPRINT },
  'off-again': { masterKeyFingerprint: MOCK_FINGERPRINT },
  'needs-passphrase': { state: 'on', blocked: 'needs-passphrase' },
  enabling: { state: 'enabling', blocked: 'change-in-progress' },
  disabling: { state: 'disabling', blocked: 'change-in-progress' },
  rotating: { state: 'rotating', blocked: 'change-in-progress' },
  'confirm-plain': { blocked: 'confirm-plain', masterKeyFingerprint: MOCK_FINGERPRINT },
  'key-file-missing': { blocked: 'key-file-missing' },
  'plain-folders': { state: 'on', plainFolders: ['billing-platform', '.trash\\old-api'] },
  'plain-folders-error': { state: 'on', plainFoldersError: 'EBUSY: resource busy' },
};

const MOCK_FAILURES = [
  { path: 'billing-platform\\secrets\\.env', error: 'EBUSY: resource busy or locked' },
  { path: 'gateway-api\\secrets\\config.json', error: 'It is encrypted with another key' },
];
const MOCK_SKIPPED = ['Marketing Assets', 'Finance'];

/** A preview option from the page's address, e.g. `/?encryption=rotating#/settings`. */
const previewOption = (name: string): string =>
  (import.meta.env.DEV && new URLSearchParams(globalThis.location?.search).get(name)) || '';

/**
 * Share encryption in the preview; no secret is kept, and any passphrase, or text file as the master
 * key, works unless it contains "wrong". `?encryption=` picks the starting screen from
 * `ENCRYPTION_SCREENS`, or `error` for a status that can't be read. `&encryption-result=` sets how the first change ends: `refused` (nothing
 * started), `partial` (stops partway), `dropped` (stops partway with an error), `unknown` (the same, and
 * the share can't be read after), `taken` (another PC started its own change first),
 * `replaced` (another PC started at the same moment and won),
 * `finished-elsewhere` (as `partial`, but another PC finishes it before Resume), `skipped` or
 * `cancelled` (the master key file was not saved).
 */
const mockEncryption: EncryptionStatus = {
  state: 'off',
  blocked: null,
  plainFolders: [],
  ...ENCRYPTION_SCREENS[previewOption('encryption')],
};
if (mockEncryption.blocked === 'change-in-progress') {
  mockEncryption.change = { by: 'alice', startedAt: minutesAgo(25) };
}
let isMockShareLost = previewOption('encryption') === 'error';
let nextChangeResult = previewOption('encryption-result');

const progressListeners = new Set<(progress: ChangeProgress) => void>();

/** A copy of the preview's encryption status, as IPC would deliver it. */
export function mockGetEncryptionStatus(): Promise<EncryptionStatus> {
  if (isMockShareLost) {
    const keyFile = `${mockState.config.globalNetworkRoot}\\.hangar-key.json`;
    return Promise.reject(new Error(`${keyFile} is damaged or unsupported`));
  }
  return Promise.resolve({ ...mockEncryption, plainFolders: [...mockEncryption.plainFolders] });
}

/** What a scan of one project meets on the share: an error when locked, or a warning to show. */
export function mockShareWarning(remoteFolder: string): string | undefined {
  if (mockEncryption.blocked && mockEncryption.blocked !== 'confirm-plain') {
    throw new Error(LOCK_MESSAGES[mockEncryption.blocked]);
  }
  return mockEncryption.plainFolders.includes(remoteFolder)
    ? "This share is encrypted, but the project also has a plain 'secrets' folder, probably from an older version of Hangar. Any files in it are not encrypted and are not synced."
    : undefined;
}

/** Listen for the preview's progress events; returns an unsubscribe function. */
export function mockOnEncryptionProgress(callback: (progress: ChangeProgress) => void): () => void {
  progressListeners.add(callback);
  return () => progressListeners.delete(callback);
}

/** Refuse a secret containing "wrong", so the preview can show that error. */
function checkMockSecret(secret?: ShareSecret): void {
  if (!secret) return;
  const isPassphrase = 'passphrase' in secret;
  const given = isPassphrase ? secret.passphrase : secret.masterKey;
  if (given.toLowerCase().includes('wrong')) {
    throw new Error(isPassphrase ? 'Wrong passphrase' : 'Wrong master key');
  }
}

/** Whether the preview should act as if saving the master key file was cancelled, once. */
function isMockSaveCancelled(): boolean {
  if (nextChangeResult !== 'cancelled') return false;
  nextChangeResult = '';
  return true;
}

/** Turn the preview's encryption on; no master key file is really saved. */
export async function mockEnableEncryption(): Promise<ChangeResult | null> {
  if (isMockSaveCancelled()) return null;
  const savesFile = !mockEncryption.masterKeyFingerprint;
  const result = await mockEncryptionChange('enabling');
  return savesFile ? { ...result, savedMasterKey: true } : result;
}

/** Replace the preview's master key, which changes nothing that can be seen. */
export function mockReplaceMasterKey(secret: MasterSecret): Promise<boolean> {
  return Promise.resolve().then(() => {
    checkMockSecret(secret);
    return !isMockSaveCancelled();
  });
}

/**
 * Run a change with visible progress. Turning encryption on leaves one plain folder behind, so the
 * preview shows that screen too.
 */
export async function mockEncryptionChange(
  during: 'enabling' | 'disabling' | 'rotating' | 'on',
  secret?: ShareSecret,
): Promise<ChangeResult> {
  checkMockSecret(secret);
  const outcome = nextChangeResult;
  nextChangeResult = '';
  if (outcome === 'refused') {
    return { success: false, failures: MOCK_FAILURES, skipped: MOCK_SKIPPED };
  }

  if (outcome === 'resume-too-late') {
    Object.assign(mockEncryption, { state: 'on', blocked: null, change: undefined });
    throw new Error('No change to encryption is waiting to be finished');
  }
  if (outcome === 'taken' || outcome === 'replaced') {
    const change = { by: 'alice', startedAt: minutesAgo(1) };
    const state = during === 'on' ? 'rotating' : during;
    Object.assign(mockEncryption, { state, blocked: 'change-in-progress', change });
    const error = 'Encryption was changed from another PC';
    if (outcome === 'taken') throw new Error(error);
    return { success: false, started: 'replaced', error, failures: [], skipped: [] };
  }

  const wasOff = mockEncryption.state === 'off';
  const change = { by: 'you', startedAt: new Date().toISOString() };
  if (during !== 'on') {
    Object.assign(mockEncryption, { state: during, blocked: 'change-in-progress', change });
  }
  const total = 24;
  for (let done = 0; done <= total; done++) {
    await new Promise((resolve) => setTimeout(resolve, 120));
    progressListeners.forEach((listener) => listener({ done, total }));
    if ((outcome === 'dropped' || outcome === 'unknown') && done === total / 2) {
      isMockShareLost = outcome === 'unknown';
      const error = 'ENETUNREACH: the network share is not reachable';
      const started = isMockShareLost ? 'unknown' : true;
      return { success: false, started, error, failures: [], skipped: [] };
    }
  }
  if (outcome === 'finished-elsewhere') nextChangeResult = 'resume-too-late';
  if (outcome === 'partial' || outcome === 'finished-elsewhere') {
    const started = during === 'on' ? undefined : true;
    return { success: false, started, failures: MOCK_FAILURES, skipped: [] };
  }

  Object.assign(mockEncryption, {
    state: during === 'disabling' ? 'off' : 'on',
    blocked: null,
    plainFolders: wasOff ? ['reporting-tool'] : [],
    change: undefined,
    masterKeyFingerprint: MOCK_FINGERPRINT,
  });
  return { success: true, failures: [], skipped: outcome === 'skipped' ? MOCK_SKIPPED : [] };
}

/** Finish whichever change the preview is partway through. */
export function mockResumeEncryption(secret: ShareSecret): Promise<ChangeResult> {
  const { state } = mockEncryption;
  return mockEncryptionChange(state === 'off' ? 'on' : state, secret);
}

/** Unlock the preview, or change its passphrase, which leaves this PC unlocked too. */
export function mockUnlockShare(secret: ShareSecret): Promise<void> {
  return Promise.resolve().then(() => {
    checkMockSecret(secret);
    if (mockEncryption.blocked === 'needs-passphrase') mockEncryption.blocked = null;
  });
}

/** Clear the preview's "turned off elsewhere" warning. */
export function mockAcknowledgePlainShare(): void {
  if (mockEncryption.blocked === 'confirm-plain') mockEncryption.blocked = null;
}
