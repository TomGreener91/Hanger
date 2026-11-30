import { app, autoUpdater, net } from 'electron';
import type { UpdateState } from '../../src/types';
import { errorMessage } from './files';
import { compareVersions } from './version';
import { drainWrites, resumeWrites } from './writeGuard';

const UPDATE_REPO = 'TomGreener91/Hanger';
const LATEST_RELEASE_API = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
// Serves the Squirrel RELEASES/.nupkg feed straight from the public GitHub release assets
const FEED_HOST = 'https://update.electronjs.org';

type StateListener = (state: UpdateState) => void;

let state: UpdateState | null = null;
let notify: StateListener = () => undefined;

/** Squirrel only exists in an installed build; dev and sandbox runs can check but not install. */
const canInstall = (): boolean => app.isPackaged === true && process.platform === 'win32';

function current(): UpdateState {
  state ??= { status: 'idle', currentVersion: app.getVersion(), canInstall: canInstall() };
  return state;
}

function setState(patch: Partial<UpdateState>): UpdateState {
  state = { ...current(), error: undefined, ...patch };
  notify(state);
  return state;
}

/** Wire Squirrel's events to the shared state. Nothing is checked or downloaded until asked. */
export function initUpdater(onChange: StateListener): void {
  notify = onChange;
  if (!canInstall()) return;

  autoUpdater.on('update-downloaded', () => setState({ status: 'ready' }));
  autoUpdater.on('update-not-available', () => {
    // GitHub listed a newer release but the feed doesn't have it yet, e.g. assets still uploading
    if (current().status === 'downloading') {
      setState({
        status: 'error',
        error: 'The update is not ready to download yet. Try again in a few minutes.',
      });
    }
  });
  autoUpdater.on('error', (err) => {
    resumeWrites();
    setState({ status: 'error', error: errorMessage(err) });
  });
}

export const getUpdateState = (): UpdateState => current();

/** Ask GitHub for the newest published (non-draft, non-prerelease) release. */
export async function checkForUpdate(): Promise<UpdateState> {
  const { status } = current();
  if (status === 'checking' || status === 'downloading' || status === 'ready') return current();

  setState({ status: 'checking' });
  try {
    const res = await net.fetch(LATEST_RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Hangar-Updater' },
    });
    if (res.status === 404) throw new Error('No published release found on GitHub');
    if (res.status === 403 || res.status === 429) {
      throw new Error('GitHub rate limit reached. Try again later.');
    }
    if (!res.ok) throw new Error(`GitHub returned ${res.status}`);

    const release = (await res.json()) as { tag_name?: unknown; html_url?: unknown };
    if (typeof release.tag_name !== 'string') throw new Error('GitHub release has no version tag');

    const latestVersion = release.tag_name.replace(/^v/i, '');
    const releaseUrl = typeof release.html_url === 'string' ? release.html_url : undefined;
    const isNewer = compareVersions(latestVersion, current().currentVersion) > 0;
    return setState({ status: isNewer ? 'available' : 'up-to-date', latestVersion, releaseUrl });
  } catch (err) {
    return setState({ status: 'error', error: errorMessage(err) });
  }
}

/** Download the update in the background; state moves to 'ready' when Squirrel has staged it. */
export function downloadUpdate(): UpdateState {
  if (!canInstall()) throw new Error('Updates can only be installed in an installed build');
  if (current().status !== 'available') return current();

  autoUpdater.setFeedURL({
    url: `${FEED_HOST}/${UPDATE_REPO}/${process.platform}-${process.arch}/${app.getVersion()}`,
  });
  const next = setState({ status: 'downloading' });
  autoUpdater.checkForUpdates();
  return next;
}

/** Let in-flight syncs finish, then restart into the staged update. */
export async function installUpdate(): Promise<void> {
  if (current().status !== 'ready') throw new Error('No update has been downloaded');
  await drainWrites();
  autoUpdater.quitAndInstall();
}
