import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, Menu, shell } from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconPath = path.join(__dirname, '..', 'desktop', 'app.ico');

let mainWindow = null;
let serverHandle = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);

    // Isolate each user's storage (projects, renders, API keys, tokens) in AppData
    process.env.SHORTS_STORAGE_DIR = path.join(app.getPath('userData'), 'storage');

    const { startServer } = await import('../server/index.js');
    serverHandle = await startServer(3001);

    mainWindow = new BrowserWindow({
      width: 1480,
      height: 920,
      minWidth: 1080,
      minHeight: 700,
      title: 'Shorts Studio',
      icon: iconPath,
      backgroundColor: '#0d111a',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      const isAuthOrLocal =
        url.startsWith(`http://localhost:${serverHandle.port}`) ||
        url.includes('accounts.google.com') ||
        url.includes('tiktok.com') ||
        url.includes('facebook.com') ||
        url.includes('instagram.com');
      if (isAuthOrLocal) {
        return { action: 'allow' };
      }
      shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    });

    await mainWindow.loadURL(`http://localhost:${serverHandle.port}/`);

    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', async () => {
    if (serverHandle) {
      await serverHandle.close().catch(() => {});
      serverHandle = null;
    }
  });
}
