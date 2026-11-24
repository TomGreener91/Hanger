// Stand-in for the `electron` module in tests (aliased in vitest.config.ts). Vitest isolates modules
// per test file, so every file gets its own throwaway AppData folder.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { vi } from 'vitest';

export const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hangar-userdata-'));

export const app = {
  getPath: (name: string) => (name === 'userData' ? userDataDir : path.join(userDataDir, name)),
};

export type IpcHandler = (event: unknown, ...args: unknown[]) => unknown;

export const ipcMain = {
  handle: vi.fn<(channel: string, handler: IpcHandler) => void>(),
};

export const shell = {
  openExternal: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
  openPath: vi.fn<(target: string) => Promise<string>>(() => Promise.resolve('')),
};

export const dialog = {
  showOpenDialog: vi.fn(),
};
