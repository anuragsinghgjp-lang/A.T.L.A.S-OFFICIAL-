const { app, BrowserWindow, dialog } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

let serverProc = null;
let mainWindow = null;

const PORT = 3000;
const APP_URL = `http://127.0.0.1:${PORT}`;
const APP_ROOT = path.join(__dirname, '..');

function getUserDataDir() {
  const dir = path.join(app.getPath('appData'), 'ATLAS');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function startBackend() {
  const userDataDir = getUserDataDir();
  const dbPath = path.join(userDataDir, 'atlas.sqlite');
  const logPath = path.join(userDataDir, 'backend.log');
  const serverEntry = path.join(__dirname, 'server.mjs');
  const logStream = fs.openSync(logPath, 'a');

  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
      ATLAS_DB_PATH: dbPath,
      ELECTRON_RUN_AS_NODE: '1',
    },
    stdio: ['ignore', logStream, logStream],
  });

  serverProc.on('exit', (code) => {
    try {
      fs.closeSync(logStream);
    } catch {
      // ignore
    }
    if (code && code !== 0 && !app.isQuitting) {
      dialog.showErrorBox(
        'A.T.L.A.S. Backend Error',
        `The local backend exited unexpectedly (code ${code}). Check ${logPath} for details.`
      );
    }
  });
}

async function waitForServer(retries = 60) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${APP_URL}/api/health`);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function createWindow() {
  const iconPath = path.join(APP_ROOT, 'public', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'A.T.L.A.S.',
    backgroundColor: '#060607',
    icon: fs.existsSync(iconPath) ? iconPath : path.join(APP_ROOT, 'public', 'pwa-512x512.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const ready = await waitForServer();
  if (!ready) {
    dialog.showErrorBox(
      'A.T.L.A.S. Startup Timeout',
      `Could not reach local backend on port ${PORT}. Please inspect %APPDATA%\\ATLAS\\backend.log.`
    );
    app.quit();
    return;
  }
  await mainWindow.loadURL(APP_URL);
}

app.whenReady().then(() => {
  startBackend();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  app.isQuitting = true;
  if (serverProc && !serverProc.killed) {
    serverProc.kill();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
