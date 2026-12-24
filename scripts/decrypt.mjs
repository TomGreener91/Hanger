// Debug tool: decrypt one file, or a whole project folder, from an encrypted share. It only reads
// the share.
//
//   npm run decrypt -- [--master-key <file>] <share root> <file or project folder> <output folder>
//
// The second path may be relative to the share root. Without a master key file the passphrase is
// prompted for. Unlike the app it also uses the earlier keys kept in the key file, so files left on an
// old key open with the master key, or the last passphrase used with that key.
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import {
  decryptBytes,
  isEncrypted,
  keyIdOf,
  openWithMaster,
  unwrapWithKey,
  unwrapWithPassphrase,
} from '../electron/lib/vaultCrypto.ts';

const KEY_FILE = '.hangar-key.json';
/** Any of these in a folder marks it as a share, whichever folder was given as the share root. */
const SHARE_MARKERS = [KEY_FILE, `${KEY_FILE}.bak`, 'projects.json'];
const USAGE =
  'Usage: npm run decrypt -- [--master-key <file>] <share root> <file or project folder> <output folder>';
/** npm runs scripts from the Hangar folder, so relative paths start where the user typed them. */
const CWD = process.env.INIT_CWD || process.cwd();

const statOf = (file) => fs.statSync(file, { throwIfNoEntry: false });

/** The real location of a path that may not exist yet, so links can't hide where it is. */
function realLocation(target) {
  if (statOf(target)) return fs.realpathSync.native(target);
  if (fs.lstatSync(target, { throwIfNoEntry: false })) {
    throw new Error(`${target} is a link to somewhere that does not exist`);
  }
  const parent = path.dirname(target);
  return parent === target ? target : path.join(realLocation(parent), path.basename(target));
}

function isInside(root, target) {
  const rel = path.relative(root.toLowerCase(), target.toLowerCase());
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Plain text must never be written to a share, however the path to it is spelled or linked. `written`
 * holds lower-case paths, as Windows ignores case.
 */
function requireOutsideShare(shareRoot, location, written = new Set()) {
  const real = realLocation(location);
  const refuse = (why) => {
    throw new Error(
      `The output folder must be outside the share, as it will hold plain text: ${location} ${why}`,
    );
  };
  if (isInside(realLocation(shareRoot), real)) refuse('is inside the share root');
  for (let dir = real; ; dir = path.dirname(dir)) {
    // A copy this run wrote, such as a secret named projects.json, does not make a folder a share
    const marker = SHARE_MARKERS.find((name) => {
      const file = path.join(dir, name);
      return !written.has(file.toLowerCase()) && fs.existsSync(file);
    });
    if (marker) refuse(`is in ${dir}, which holds ${marker}`);
    if (path.dirname(dir) === dir) return;
  }
}

/** The key file and the backup a failed save can leave; either may hold a key the other lacks. */
function readKeyFiles(shareRoot) {
  const found = [];
  for (const name of [KEY_FILE, `${KEY_FILE}.bak`]) {
    const file = path.join(shareRoot, name);
    if (!statOf(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8').replace(/^\uFEFF/, ''));
      if (parsed?.version !== 1 || !parsed.keys) throw new Error('unsupported format');
      found.push(parsed);
    } catch (err) {
      console.error(`Ignoring ${file}: ${err.message}`);
    }
  }
  if (!found.length) throw new Error(`No usable ${KEY_FILE} in ${shareRoot}`);
  return found;
}

/** Ask on the terminal without echoing what is typed. Piped input is read as one line. */
function askSecret(question) {
  // mintty (Git Bash) gives no TTY, so it would echo the input itself
  if (!process.stdin.isTTY && process.env.MSYSTEM) {
    return Promise.reject(
      new Error(
        'This terminal would show what you type. Use PowerShell, or run: winpty npm.cmd run decrypt -- <arguments>',
      ),
    );
  }
  process.stderr.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const input = createInterface({
    input: process.stdin,
    output: silent,
    terminal: Boolean(process.stdin.isTTY),
    historySize: 0,
  });
  return new Promise((resolve, reject) => {
    input.question('', (answer) => {
      resolve(answer);
      input.close();
    });
    input.on('close', () => {
      process.stderr.write('\n');
      reject(new Error('Nothing was entered'));
    });
  });
}

/** Every key the secret opens, by key ID. All are sealed to the master key; each has its own passphrase. */
async function unlock(keyFiles, secret) {
  const keys = new Map();
  for (const keyFile of keyFiles) {
    for (const [keyId, wrapped] of Object.entries(keyFile.keys)) {
      if (keys.has(keyId)) continue;
      try {
        keys.set(
          keyId,
          'masterKey' in secret
            ? openWithMaster(wrapped.master, secret.masterKey)
            : await unwrapWithPassphrase(wrapped.passphrase, secret.passphrase),
        );
      } catch {
        // This secret belongs to another key
      }
    }
  }
  // Part-way through replacing the key, the old one is also sealed by the new one
  for (const { previous, activeKeyId } of keyFiles) {
    const active = keys.get(activeKeyId);
    if (!previous || !active) continue;
    try {
      keys.set(previous.keyId, unwrapWithKey(previous, active));
    } catch {
      console.error('Ignoring the damaged entry for the key being replaced');
    }
  }
  return keys;
}

/**
 * Files under a folder, leaving out unfinished writes. Links are not followed; they are added to
 * `links` so they can be reported.
 */
function filesIn(dir, links) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesIn(full, links);
    if (!entry.isFile()) {
      links.push(full);
      return [];
    }
    return entry.name.startsWith('.~') ? [] : [full];
  });
}

/** What to decrypt, and each file's path under the output folder. */
function plan(target, links) {
  if (!statOf(target)) throw new Error(`Not found: ${target}`);
  if (!statOf(target).isDirectory()) return [[target, path.basename(target)]];
  const under = (dir, prefix) =>
    filesIn(dir, links).map((file) => [file, path.join(prefix, path.relative(dir, file))]);
  const vault = path.join(target, 'vault');
  const secrets = path.join(target, 'secrets');
  if (!statOf(vault)?.isDirectory() && !statOf(secrets)?.isDirectory()) return under(target, '');
  return [
    ...(statOf(vault)?.isDirectory() ? under(vault, '') : []),
    // Left by an older version or an unfinished change, and kept apart so names can't collide
    ...(statOf(secrets)?.isDirectory() ? under(secrets, 'from-secrets-folder') : []),
  ];
}

async function main(argv) {
  const { values, positionals: args } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { 'master-key': { type: 'string' } },
  });
  if (args.length !== 3) throw new Error(USAGE);
  const masterKeyFile = values['master-key'];
  const shareRoot = path.resolve(CWD, args[0]);
  const target = path.resolve(shareRoot, args[1]);
  const output = path.resolve(CWD, args[2]);
  requireOutsideShare(shareRoot, output);

  const keyFiles = readKeyFiles(shareRoot);
  const links = [];
  const files = plan(target, links);
  for (const link of links) {
    console.error(`${link}: skipped, as it is a link`);
    process.exitCode = 1;
  }
  if (!files.length) throw new Error(`No files to decrypt in ${target}`);
  const secret = masterKeyFile
    ? { masterKey: fs.readFileSync(path.resolve(CWD, masterKeyFile), 'utf-8') }
    : { passphrase: await askSecret('Passphrase: ') };
  const keys = await unlock(keyFiles, secret);
  if (!keys.size) {
    throw new Error(`That ${masterKeyFile ? 'master key' : 'passphrase'} does not open any key`);
  }

  const written = new Set();
  for (const [source, rel] of files) {
    try {
      const data = fs.readFileSync(source);
      if (isEncrypted(data) && !keys.has(keyIdOf(data))) {
        throw new Error(
          `it uses key ${keyIdOf(data)}, which this does not open. Try the master key, or the last passphrase used with that key`,
        );
      }
      const plain = isEncrypted(data) ? decryptBytes(data, (keyId) => keys.get(keyId)) : data;
      const destination = path.join(output, rel);
      // Each one, as a link already in the output folder can lead back into the share
      requireOutsideShare(shareRoot, destination, written);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      // Never overwrites, so pointing this at a repository can't replace a local file
      fs.writeFileSync(destination, plain, { flag: 'wx' });
      console.log(`${rel}${isEncrypted(data) ? '' : ' (was not encrypted)'}`);
      written.add(realLocation(destination).toLowerCase());
    } catch (err) {
      console.error(`${source}: ${err.message}`);
      process.exitCode = 1;
    }
  }
  console.log(`${written.size} of ${files.length} files written to ${output}`);
}

main(process.argv.slice(2)).catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
