// Hangar test sandbox: a fake network share, a local git "origin" and two teammates (Alice and Bob),
// each with their own settings folder, so every flow can be tried without touching real settings,
// repos or shares. See TESTING.md for the walkthrough.
//
//   npm run sandbox                 create it (add `-- --reset` to wipe and recreate)
//   npm run sandbox:alice           launch the built app as Alice
//   npm run sandbox:bob             launch the built app as Bob (alongside Alice)
//
// HANGAR_SANDBOX_DIR overrides the location (default: %TEMP%\hangar-sandbox).
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(
  process.env.HANGAR_SANDBOX_DIR || path.join(os.tmpdir(), 'hangar-sandbox'),
);
const marker = path.join(root, '.hangar-sandbox');

const BILLING_ID = '5b0c2a6e-3f1d-4c8a-9e7b-2d4f6a8c0e1b';
const PEOPLE = { alice: 'Alice', bob: 'Bob' };

const paths = {
  share: path.join(root, 'share'),
  origin: (name) => path.join(root, 'origin', `${name}.git`),
  repos: (who) => path.join(root, who, 'repos'),
  appData: (who) => path.join(root, who, 'appdata'),
};

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });

function writeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      typeof content === 'string' ? content : JSON.stringify(content, null, 2),
    );
  }
}

/** A bare repo standing in for the team's git server, seeded with one commit. */
function createOrigin(name, files) {
  const seed = path.join(root, 'origin', `${name}-seed`);
  writeFiles(seed, files);
  git(seed, 'init', '-q', '-b', 'main');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'Initial commit');
  git(root, 'clone', '-q', '--bare', seed, paths.origin(name));
  fs.rmSync(seed, { recursive: true, force: true });
  return paths.origin(name);
}

function cloneFor(who, name, localFiles) {
  const dest = path.join(paths.repos(who), name);
  git(root, 'clone', '-q', paths.origin(name), dest);
  writeFiles(dest, localFiles);
  return dest;
}

const billingRepo = {
  '.hangar.json': {
    projectId: BILLING_ID,
    remoteFolder: 'billing-api',
    files: [
      { pattern: '**/.env*', description: 'Environment variables' },
      { pattern: 'api/local.settings.json', description: 'Azure Functions settings' },
    ],
    exclude: [],
  },
  '.gitignore': '.env\n.env.*\n!.env.example\napi/local.settings.json\nnode_modules\n',
  '.env.example': 'DB_HOST=\nDB_USER=\nDB_PASSWORD=\n',
  'README.md': [
    '# Billing API',
    '',
    'Sandbox project for testing Hangar. **Bold**, `code`, and a [safe link](https://example.com).',
    '',
    '| Setting | Where |',
    '| ------- | ----- |',
    '| DB_HOST | `.env` |',
    '',
    '```bash',
    'npm run hello',
    '```',
    '',
    '## Sanitiser probes (nothing below should run or pop up)',
    '',
    '<img src="x" onerror="alert(\'README script ran\')">',
    '<script>alert("README script ran")</script>',
    '<a href="javascript:alert(\'README link ran\')">javascript: link (should do nothing)</a>',
    '<form action="https://example.com"><button>Form button (should be stripped)</button></form>',
    '',
  ].join('\n'),
  'package.json': {
    name: 'billing-api',
    private: true,
    scripts: {
      hello: 'node -e "console.log(\'Hello from the Hangar sandbox\')"',
      colors:
        'node -e "console.log(\'\\u001b[32mgreen\\u001b[0m \\u001b[31mred\\u001b[0m \\u001b[1mbold\\u001b[0m\')"',
      'env-check':
        "node -e \"console.log('DB_HOST in process env:', process.env.DB_HOST || '(not set, as expected)')\"",
      watch: 'node -e "let i = 0; setInterval(() => console.log(\'tick\', ++i), 1000)"',
      fail: 'node -e "console.error(\'about to fail\'); process.exit(3)"',
      'unsafe & whoami': 'echo this should never run',
    },
  },
};

const aliceBillingSecrets = {
  '.env': [
    '# Shared dev settings',
    'DB_HOST=db.dev.internal',
    'DB_USER=billing',
    'DB_PASSWORD="s3cret pass#1"',
    'API_BASE_URL=https://api.dev.example.com',
    'export FEATURE_FLAGS=checkout,refunds',
    'PRIVATE_KEY="-----BEGIN PRIVATE KEY-----',
    'MIIBVQIBADANBgkqhkiG9w0BAQEFAASCAT8wggE7AgEAAkEAsandboxonly',
    '-----END PRIVATE KEY-----"',
    '',
  ].join('\n'),
  'apps/web/.env.local': 'VITE_API_URL=http://localhost:7071\nVITE_SENTRY_DSN=\n',
  'api/local.settings.json': {
    IsEncrypted: false,
    Values: {
      AzureWebJobsStorage: 'UseDevelopmentStorage=true',
      FUNCTIONS_WORKER_RUNTIME: 'node',
      SERVICEBUS_CONNECTION: 'Endpoint=sb://sandbox.servicebus.windows.net/;SharedAccessKey=x',
    },
  },
};

const paymentsRepo = {
  '.gitignore': '.env\n',
  'README.md': '# Payments Worker\n\nNo `.hangar.json` yet: use it to try **New Project**.\n',
  'package.json': { name: 'payments-worker', private: true, scripts: { hello: 'echo payments' } },
};

function setup(reset) {
  if (fs.existsSync(root)) {
    if (!reset)
      fail(`A sandbox already exists at ${root}\nRecreate it with: npm run sandbox -- --reset`);
    if (!fs.existsSync(marker))
      fail(`${root} exists but isn't a Hangar sandbox, so it was left alone.`);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(marker, 'Created by scripts/sandbox.mjs; safe to delete.\n');

  const billingOrigin = createOrigin('billing-api', billingRepo);
  createOrigin('payments-worker', paymentsRepo);

  const aliceBilling = cloneFor('alice', 'billing-api', aliceBillingSecrets);
  cloneFor('alice', 'payments-worker', { '.env': 'QUEUE_NAME=payments-dev\nRETRY_LIMIT=5\n' });
  fs.mkdirSync(paths.repos('bob'), { recursive: true });

  // The share as it looks after Alice registered Billing API (what Hangar's saveConfig writes)
  const now = new Date().toISOString();
  writeFiles(paths.share, {
    'projects.json': {
      version: '1.0',
      updatedAt: now,
      projects: [
        {
          id: BILLING_ID,
          name: 'Billing API',
          remoteFolder: 'billing-api',
          gitRemote: billingOrigin,
          lastSynced: now,
        },
      ],
    },
    'billing-api/project.json': {
      id: BILLING_ID,
      name: 'Billing API',
      remoteFolder: 'billing-api',
      gitRemote: billingOrigin,
      gitFingerprint: '',
      createdAt: now,
      createdBy: 'alice',
      updatedAt: now,
      updatedBy: 'alice',
      trackedProjectSecrets: [],
      links: [],
    },
    'billing-api/portal.json': {
      projectId: BILLING_ID,
      name: 'Billing API',
      updatedAt: now,
      updatedBy: 'alice',
      links: [
        { id: randomUUID(), title: 'API docs', url: 'https://example.com/docs', category: 'Docs' },
        {
          id: randomUUID(),
          title: 'Build pipeline',
          url: 'https://example.com/ci',
          category: 'CI',
        },
      ],
    },
  });
  fs.mkdirSync(path.join(paths.share, 'billing-api', 'secrets'), { recursive: true });

  writeFiles(paths.appData('alice'), {
    'config.json': {
      globalNetworkRoot: paths.share,
      projects: [
        {
          id: BILLING_ID,
          name: 'Billing API',
          localPath: aliceBilling,
          remoteFolder: 'billing-api',
          gitRemote: billingOrigin,
        },
      ],
    },
  });
  writeFiles(paths.appData('bob'), {
    'config.json': { globalNetworkRoot: paths.share, projects: [] },
  });

  console.log(`
Hangar sandbox ready: ${root}

  Share root        ${paths.share}
  Git origins       ${path.join(root, 'origin')}
  Alice's repos     ${paths.repos('alice')}   (Billing API registered; Payments Worker not yet)
  Bob's repos       ${paths.repos('bob')}   (empty: Bob clones from inside Hangar)

Next:
  npm run build            once, and again after code changes
  npm run sandbox:alice
  npm run sandbox:bob      in a second terminal, to test team sync

Walkthrough: TESTING.md`);
}

function launch(who) {
  if (!PEOPLE[who]) fail('Usage: node scripts/sandbox.mjs launch <alice|bob>');
  if (!fs.existsSync(marker)) fail('No sandbox yet. Run: npm run sandbox');
  const built =
    fs.existsSync(path.join(repoRoot, 'dist-electron', 'main.js')) &&
    fs.existsSync(path.join(repoRoot, 'dist', 'index.html'));
  if (!built) fail('No build found. Run: npm run build');

  const env = {
    ...process.env,
    HANGAR_USER_DATA: paths.appData(who),
    HANGAR_INSTANCE_LABEL: PEOPLE[who],
    // Backups and share edits are stamped with the Windows user name
    USERNAME: who,
  };
  // Load the built renderer, and make sure Electron starts as an app rather than as Node
  delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;

  console.log(`Launching Hangar as ${PEOPLE[who]} (settings: ${paths.appData(who)})`);
  const child = spawn(electronPath, ['.'], { cwd: repoRoot, env, stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 0));
}

const [command, arg] = process.argv.slice(2);
if (command === 'setup') setup(arg === '--reset');
else if (command === 'launch') launch(arg);
else fail('Usage: node scripts/sandbox.mjs setup [--reset] | launch <alice|bob>');
