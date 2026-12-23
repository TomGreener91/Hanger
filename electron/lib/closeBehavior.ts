import path from 'path';
import { app, BrowserWindow, dialog, Menu, nativeImage, Tray } from 'electron';
import type { CloseBehavior } from '../../src/types';
import { readJson, writeJson } from './files';

const CLOSE_BEHAVIORS: readonly CloseBehavior[] = ['ask', 'tray', 'quit'];

/** Machine-local on purpose: the synced config would push one person's choice to every PC. */
const prefsFile = () => path.join(app.getPath('userData'), 'window-prefs.json');

let behavior: CloseBehavior = 'ask';
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let trayIconPath = '';
let appTitle = 'Hangar';
let isQuitting = false;
let isPrompting = false;

export function isCloseBehavior(value: unknown): value is CloseBehavior {
  return CLOSE_BEHAVIORS.includes(value as CloseBehavior);
}

/** Read the saved choice. A missing or corrupt file just means "ask". */
export async function loadCloseBehavior(): Promise<void> {
  const saved = await readJson<{ closeBehavior?: unknown }>(prefsFile()).catch(() => null);
  behavior = isCloseBehavior(saved?.closeBehavior) ? saved.closeBehavior : 'ask';
}

export const getCloseBehavior = (): CloseBehavior => behavior;

export async function setCloseBehavior(next: CloseBehavior): Promise<void> {
  behavior = next;
  syncTray();
  // The first-close prompt changes this behind the renderer's back, so an open Settings page is told
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('window:close-behavior', next);
  }
  await writeJson(prefsFile(), { closeBehavior: next });
}

/** Bring the window back from the tray or taskbar. */
export function revealWindow(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function quitApp(): void {
  isQuitting = true;
  app.quit();
}

function destroyTray(): void {
  tray?.destroy();
  tray = null;
}

/** Whether the window can go to the tray at all: needs an icon to show there. */
function ensureTray(): boolean {
  if (tray) return true;
  const icon = nativeImage.createFromPath(trayIconPath);
  if (icon.isEmpty()) return false;
  tray = new Tray(icon);
  tray.setToolTip(appTitle);
  tray.on('click', revealWindow);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Open ${appTitle}`, click: revealWindow },
      { type: 'separator' },
      { label: 'Quit', click: quitApp },
    ]),
  );
  return true;
}

/** The tray exists while "tray" is chosen, or while the window is hidden and needs a way back. */
function syncTray(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  if (behavior === 'tray' || !win.isVisible()) ensureTray();
  else destroyTray();
}

function hideToTray(win: BrowserWindow): void {
  if (!ensureTray()) {
    win.minimize();
    return;
  }
  win.hide();
}

/** Ask what close should do. null = cancelled, so the window stays open. */
async function promptCloseChoice(
  win: BrowserWindow,
): Promise<Exclude<CloseBehavior, 'ask'> | null> {
  const { response, checkboxChecked } = await dialog.showMessageBox(win, {
    type: 'question',
    title: appTitle,
    message: `Keep ${appTitle} running in the tray?`,
    detail:
      'Minimizing to the tray keeps your scripts running and the app one click away. ' +
      'Windows may place the icon in the hidden-icons arrow; drag it onto the taskbar to pin it. ' +
      'You can change this later in Settings.',
    buttons: ['Minimize to tray', 'Quit', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    checkboxLabel: 'Remember my choice',
    checkboxChecked: true,
  });
  if (response === 2) return null;
  const choice = response === 0 ? 'tray' : 'quit';
  if (checkboxChecked) await setCloseBehavior(choice);
  return choice;
}

async function handleClose(win: BrowserWindow): Promise<void> {
  if (isPrompting) return;
  isPrompting = true;
  try {
    const choice = behavior === 'ask' ? await promptCloseChoice(win) : behavior;
    if (choice === 'tray') hideToTray(win);
    else if (choice === 'quit') quitApp();
  } finally {
    isPrompting = false;
  }
}

/** Route the window's close button through the user's close behavior. */
export function attachCloseHandling(win: BrowserWindow, iconPath: string, title: string): void {
  mainWindow = win;
  trayIconPath = iconPath;
  appTitle = title;

  app.on('before-quit', () => {
    isQuitting = true;
  });
  // A forced Windows shutdown or log off must not wait on a prompt
  win.on('session-end', () => {
    isQuitting = true;
  });
  win.on('close', (event) => {
    // macOS already keeps the app alive in the dock after the window closes
    if (isQuitting || process.platform === 'darwin') return;
    event.preventDefault();
    void handleClose(win);
  });
  win.on('show', syncTray);
  win.on('closed', () => {
    destroyTray();
    mainWindow = null;
  });
  syncTray();
}
