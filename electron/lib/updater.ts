import { app, net } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateState } from '../../src/types';
import { errorMessage } from './files';
import { compareVersions } from './version';
import { drainWrites, resumeWrites } from './writeGuard';

const UPDATE_REPO = 'TomGreener91/Hanger';
const LATEST_RELEASE_API = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
const NOT_READY = 'The update is not ready to download yet. Try again in a few minutes.';
const SECURITY_SCAN =
  'The download was interrupted—your network may be running a security check on this new release. Please try again in a few minutes.';

type StateListener = (state: UpdateState) => void;

let state: UpdateState | null = null;
let notify: StateListener = () => undefined;

/** Only an installed build has an updater; dev and sandbox runs can check but not install. */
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

/** electron-updater builds its platform updater on first access, so only installed builds touch it. */
const autoUpdater = () => electronUpdater.autoUpdater;

/** Translate common updater and corporate-proxy errors into actionable messages. */
function formatDownloadError(err: unknown): string {
  const details = err as { code?: unknown; statusCode?: unknown } | null;
  if (details?.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') return NOT_READY;

  const message = errorMessage(err);
  const isSecurityScan =
    details?.statusCode === 403 ||
    /ERR_CONNECTION_RESET|ERR_HTTP2_PROTOCOL_ERROR|\b403\b/i.test(message);
  if (isSecurityScan) return SECURITY_SCAN;

  return message;
}

function fail(err: unknown): void {
  resumeWrites();
  setState({ status: 'error', error: formatDownloadError(err) });
}

/** Wire the updater's events to the shared state. Nothing is checked or downloaded until asked. */
export function initUpdater(onChange: StateListener): void {
  notify = onChange;
  if (!canInstall()) return;

  autoUpdater().autoDownload = false;
  autoUpdater().on('update-downloaded', () => setState({ status: 'ready' }));
  autoUpdater().on('error', fail);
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

async function fetchUpdate(): Promise<void> {
  const result = await autoUpdater().checkForUpdates();
  // GitHub listed a newer release but its update file doesn't, e.g. assets still uploading
  if (!result?.isUpdateAvailable) throw new Error(NOT_READY);
  await autoUpdater().downloadUpdate();
}

/** Download the update in the background; state moves to 'ready' once it is on disk. */
export function downloadUpdate(): UpdateState {
  if (!canInstall()) throw new Error('Updates can only be installed in an installed build');
  if (current().status !== 'available') return current();

  const next = setState({ status: 'downloading' });
  void fetchUpdate().catch(fail);
  return next;
}

/** Let in-flight syncs finish, then install without the wizard and relaunch. */
export async function installUpdate(): Promise<void> {
  if (current().status !== 'ready') throw new Error('No update has been downloaded');
  await drainWrites();
  autoUpdater().quitAndInstall(true, true);
}
