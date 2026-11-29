// Desktop shell: runs the panel's server inside this process and shows it in
// its own window. Closing the window quits the app and stops the server.
import { app, BrowserWindow, shell, nativeTheme } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ORIGIN = 'http://localhost:4310';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (!app.requestSingleInstanceLock()) app.quit();

if (app.isPackaged) {
  // Backups and caches live with the app's data, not inside the app bundle.
  process.env.DATA_DIR ||= path.join(app.getPath('userData'), 'data');
  // Apps opened from Finder / a desktop menu don't get the shell's PATH, so the
  // installer records it; the server needs it to find `claude` and hook commands.
  try {
    const env = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'env.json'), 'utf8'));
    if (env.PATH) process.env.PATH = env.PATH;
  } catch { /* not installed by install.sh / install.ps1: keep the inherited PATH */ }
}

const isUp = () => fetch(`${ORIGIN}/api/session`).then((r) => r.ok, () => false);

// Reuse a server that's already running (e.g. `npm run dev`); otherwise start ours.
async function ensureServer() {
  if (await isUp()) return;
  await import('../server/index.js');
  for (let i = 0; i < 80 && !(await isUp()); i++) await new Promise((r) => setTimeout(r, 100));
}

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 380,
    minHeight: 500,
    title: 'Claude Control Panel',
    icon: path.join(ROOT, 'client', 'dist', 'icon-512.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1A1714' : '#F5F4EE',
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.once('ready-to-show', () => win.show());
  // Only the panel itself opens in the window; every other link goes to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGIN)) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
  win.loadURL(ORIGIN);
}

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.on('window-all-closed', () => app.quit());

app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(path.join(ROOT, 'client', 'dist', 'icon-512.png'));
  try {
    await ensureServer();
  } catch (err) {
    const { dialog } = await import('electron');
    dialog.showErrorBox('Claude Control Panel', `The server could not start:\n${err.message}`);
    app.quit();
    return;
  }
  createWindow();
});
