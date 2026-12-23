import fs from 'fs';
import path from 'path';
import { app, BrowserWindow, Menu } from 'electron';
import { openExternalSafe } from './lib/files';
import { attachCloseHandling, loadCloseBehavior, revealWindow } from './lib/closeBehavior';
import { stopAllScripts } from './lib/scriptRunner';
import { registerIpcHandlers } from './ipc';

const DIST_DIR = path.join(import.meta.dirname, '../dist');

// Test instances (npm run sandbox) get their own settings and sync state, and a label in the title bar.
// Set before the single-instance lock, which is per userData folder, so they can run side by side.
if (process.env.HANGAR_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.HANGAR_USER_DATA));
}
const instanceLabel = process.env.HANGAR_INSTANCE_LABEL;

// Corporate SSL inspection (e.g. Zscaler) frequently resets HTTP/2 streams in Chromium's net stack,
// causing net::ERR_HTTP2_PROTOCOL_ERROR in net.fetch and electron-updater.
app.commandLine.appendSwitch('disable-http2');

// Installed builds have no use for Electron's default File/Edit/View menu; dev keeps it for DevTools and reload
if (!process.env.VITE_DEV_SERVER_URL) Menu.setApplicationMenu(null);

let mainWindow: BrowserWindow | null = null;

/** Create the app window, locking navigation so no external page ever gets window.api. */
function createWindow(): void {
  // Vite copies public/ into dist/ for builds
  const iconPath = path.join(
    import.meta.dirname,
    process.env.VITE_DEV_SERVER_URL ? '../public/icon.png' : '../dist/icon.png',
  );

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: instanceLabel ? `Hangar (${instanceLabel})` : 'Hangar',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    // Hidden until the loading screen has painted, so there's no blank window first
    show: false,
    backgroundColor: '#0e1b22',
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  // The .ico carries the single-deck cut for tray sizes; the .png is the three-deck master
  const trayIconPath =
    process.platform === 'win32' ? path.join(path.dirname(iconPath), 'icon.ico') : iconPath;
  attachCloseHandling(mainWindow, trayIconPath, mainWindow.getTitle());

  // Keep the instance label instead of the page's <title>
  if (instanceLabel) mainWindow.on('page-title-updated', (event) => event.preventDefault());

  // Links (README, console output, bookmarks) open in the default browser instead
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event) => {
    const currentUrl = mainWindow?.webContents.getURL().split('#')[0];
    if (event.url.split('#')[0] === currentUrl) return;
    event.preventDefault();
    openExternalSafe(event.url);
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(path.join(DIST_DIR, 'index.html'));
  }
}

// A second instance would race this one on config.json and sync state, so it hands over and exits.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    revealWindow();
  });

  void app.whenReady().then(async () => {
    await loadCloseBehavior();
    app.setName('Hangar');
    // Matches appId in electron-builder.yml so the taskbar groups the window with its shortcuts
    app.setAppUserModelId('co.uk.greenergames.hangar');
    registerIpcHandlers(() => mainWindow);
    createWindow();
  });

  // Don't leave dev servers running (and holding ports) after the app closes
  app.on('before-quit', stopAllScripts);

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
