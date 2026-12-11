import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '../../src/types';

const { updater, listeners } = vi.hoisted(() => {
  const listeners = new Map<string, (arg?: unknown) => void>();
  const updater = {
    autoDownload: true,
    on: vi.fn((event: string, listener: (arg?: unknown) => void) => {
      listeners.set(event, listener);
    }),
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
  };
  return { updater, listeners };
});

vi.mock('electron-updater', () => ({ default: { autoUpdater: updater } }));
vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '1.0.0' },
  net: {
    fetch: vi.fn(() =>
      Promise.resolve({ ok: true, status: 200, json: () => ({ tag_name: 'v1.1.0' }) }),
    ),
  },
}));

async function availableUpdate() {
  vi.resetModules();
  const module = await import('./updater');
  const states: UpdateState[] = [];
  module.initUpdater((state) => states.push(state));
  await module.checkForUpdate();
  return { ...module, states };
}

describe.runIf(process.platform === 'win32')('updater', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listeners.clear();
    updater.autoDownload = true;
    updater.checkForUpdates.mockResolvedValue({ isUpdateAvailable: true });
    updater.downloadUpdate.mockResolvedValue([]);
  });

  it('never downloads until asked', async () => {
    await availableUpdate();
    expect(updater.autoDownload).toBe(false);
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('downloads the release and becomes ready', async () => {
    const { downloadUpdate, getUpdateState } = await availableUpdate();
    expect(downloadUpdate().status).toBe('downloading');
    await vi.waitFor(() => expect(updater.downloadUpdate).toHaveBeenCalledOnce());
    listeners.get('update-downloaded')?.();
    expect(getUpdateState().status).toBe('ready');
  });

  it('asks to retry while the release assets are still uploading', async () => {
    const missing = Object.assign(new Error('Cannot find latest.yml'), {
      code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
    });
    updater.checkForUpdates.mockRejectedValue(missing);
    const { downloadUpdate, getUpdateState } = await availableUpdate();
    downloadUpdate();
    await vi.waitFor(() => expect(getUpdateState().status).toBe('error'));
    expect(getUpdateState().error).toMatch(/not ready to download yet/);
  });

  it('asks to retry when the feed has no newer version yet', async () => {
    updater.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false });
    const { downloadUpdate, getUpdateState } = await availableUpdate();
    downloadUpdate();
    await vi.waitFor(() => expect(getUpdateState().status).toBe('error'));
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('reports a failed download', async () => {
    updater.downloadUpdate.mockRejectedValue(new Error('network down'));
    const { downloadUpdate, getUpdateState } = await availableUpdate();
    downloadUpdate();
    await vi.waitFor(() => expect(getUpdateState().error).toBe('network down'));
  });

  it('installs silently and relaunches', async () => {
    const { downloadUpdate, installUpdate } = await availableUpdate();
    downloadUpdate();
    listeners.get('update-downloaded')?.();
    await installUpdate();
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });
});
