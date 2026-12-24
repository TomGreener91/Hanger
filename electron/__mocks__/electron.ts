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

/** XOR is enough to prove callers never persist the value as they passed it in. */
const scramble = (bytes: Buffer): Buffer => Buffer.from(bytes.map((byte) => byte ^ 0x5a));

export const safeStorage = {
  isEncryptionAvailable: vi.fn<() => boolean>(() => true),
  encryptString: vi.fn<(text: string) => Buffer>((text) => scramble(Buffer.from(text))),
  decryptString: vi.fn<(data: Buffer) => string>((data) => scramble(data).toString()),
};

export const dialog = {
  showOpenDialog: vi.fn(),
  showSaveDialog: vi.fn(),
};
