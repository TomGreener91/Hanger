// Saves the private half of a share's master key where the user chose, which must never be the share.
import fs from 'fs';
import path from 'path';

export const MASTER_KEY_FILE = 'hangar-master-key.pem';

/** Whether a folder is `root` or below it. Both must be real paths; Windows ignores case. */
function isWithin(root: string, folder: string): boolean {
  const rel = path.relative(root.toLowerCase(), folder.toLowerCase());
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** Create the file, failing if there is one: it may be the master key that is being replaced. */
async function createFile(target: string): Promise<fs.promises.FileHandle> {
  try {
    return await fs.promises.open(target, 'wx');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause;
    throw new Error(
      `${target} already exists and may be a master key that is still needed. Choose another name`,
      { cause },
    );
  }
}

/** Save a master key's private half and prove it can be read, or leave nothing behind. */
export async function writeMasterKeyFile(
  shareRoot: string,
  target: string,
  privateKey: string,
): Promise<void> {
  // Real paths, so a mapped drive or a link can't hide that the folder is on the share
  const [root, folder] = await Promise.all(
    [shareRoot, path.dirname(target)].map((dir) => fs.promises.realpath(dir)),
  );
  if (isWithin(root, folder)) {
    throw new Error(
      'The master key file must not be saved on the share, as it opens every secret there. Choose another folder',
    );
  }
  const handle = await createFile(target);
  try {
    try {
      await handle.writeFile(privateKey);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if ((await fs.promises.readFile(target, 'utf-8')) !== privateKey) {
      throw new Error(`${target} did not save correctly`);
    }
  } catch (err) {
    await fs.promises.rm(target, { force: true }).catch(() => undefined);
    throw err;
  }
}
