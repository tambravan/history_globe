// Desktop app: runs the History Globe server in-process on a private localhost port and shows it in a window.
import { join } from 'node:path';
import { app, BrowserWindow, dialog, safeStorage, shell } from 'electron';
import electronUpdater from 'electron-updater';
import { serve } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app.ts';
import type { Secrets } from '../server/settings.ts';
import { errorMessage } from '../shared/format.ts';

const REPO = 'tambravan/history_globe';

// Run from the repo (`npm run app`), keep separate data, so it can run beside an installed copy.
if (!app.isPackaged) app.setPath('userData', `${app.getPath('userData')} (dev)`);

let origin = '';
let win: BrowserWindow | null = null;

/** The built web app: in `resources/web` when packaged, `dist/` when run from the repo. */
const webDir = () => (app.isPackaged ? join(process.resourcesPath, 'web') : join(app.getAppPath(), 'dist'));

// Linux without a keyring has no encryption; the key is then stored in the user's data folder as is.
const secrets = async (): Promise<Secrets | undefined> =>
  (await safeStorage.isAsyncEncryptionAvailable())
    ? {
        encrypt: async (text) => (await safeStorage.encryptStringAsync(text)).toString('base64'),
        decrypt: async (data) => (await safeStorage.decryptStringAsync(Buffer.from(data, 'base64'))).result,
      }
    : undefined;

async function startServer(): Promise<string> {
  const server = createApp({ dataDir: app.getPath('userData'), staticDirs: [webDir()], secrets: await secrets() });
  return new Promise((resolve, reject) => {
    const s = serve({ fetch: server.fetch, port: 0, hostname: '127.0.0.1' }, (info: AddressInfo) => resolve(`http://127.0.0.1:${info.port}`));
    s.on('error', reject);
  });
}

function openWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 800, minHeight: 560, title: 'History Globe', backgroundColor: '#060d18',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Article and source links open in the user's browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(origin)) return;
    e.preventDefault();
    if (/^https?:/.test(url)) shell.openExternal(url);
  });
  win.on('closed', () => { win = null; });
  win.loadURL(origin);
}

/** Windows and Linux update themselves; unsigned Mac builds can't, so they get a link to the new release. */
async function checkForUpdates() {
  if (!app.isPackaged) return;
  if (process.platform !== 'darwin') {
    electronUpdater.autoUpdater.checkForUpdatesAndNotify().catch((e) => console.warn('Update check failed:', e.message));
    return;
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: 'application/vnd.github+json' } });
    if (!res.ok) return;
    const release = (await res.json()) as { tag_name: string; html_url: string };
    if (!newer(release.tag_name.replace(/^v/, ''), app.getVersion())) return;
    const { response } = await dialog.showMessageBox({
      message: `History Globe ${release.tag_name} is available`,
      detail: `You have version ${app.getVersion()}.`,
      buttons: ['Download', 'Later'], defaultId: 0, cancelId: 1,
    });
    if (response === 0) shell.openExternal(release.html_url);
  } catch (e) {
    console.warn('Update check failed:', errorMessage(e));
  }
}

/** Whether version `a` (e.g. "1.4.0") is later than `b`. Pre-release suffixes are ignored. */
function newer(a: string, b: string) {
  const parts = (v: string) => v.split('-')[0].split('.').map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });

  app.whenReady().then(async () => {
    try {
      origin = await startServer();
      console.log(`History Globe server on ${origin}`);
    } catch (e) {
      dialog.showErrorBox('History Globe couldn’t start', errorMessage(e));
      app.quit();
      return;
    }
    openWindow();
    checkForUpdates();
    app.on('activate', () => { if (!win) openWindow(); });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
