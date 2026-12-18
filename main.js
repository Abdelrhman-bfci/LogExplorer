'use strict';
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('node:path');
const { analyzeFiles } = require('./analyze');
const sessions = new WeakMap();
const smoke = process.argv.includes('--smoke-test');

ipcMain.handle('open-logs', async ({ sender }) => {
  const result = await dialog.showOpenDialog({ title: 'Open log files', properties: ['openFile', 'multiSelections'] });
  if (result.canceled || !result.filePaths.length) return null;
  const { data, bodies, readLog } = await analyzeFiles(result.filePaths);
  sessions.set(sender, { bodies, readLog });
  return data;
});
ipcMain.on('clear-logs', ({ sender }) => sessions.delete(sender));
ipcMain.handle('read-payload', ({ sender }, id) => sessions.get(sender)?.bodies.get(id) ?? null);

ipcMain.handle('read-log', ({ sender }, index, flowIndex) =>
  sessions.get(sender)?.readLog(index, flowIndex) ?? null);

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 940, minWidth: 760, minHeight: 540, show: !smoke,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true,
      nodeIntegration: false, sandbox: true, backgroundThrottling: !smoke
    }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

if (smoke) {
  app.on('browser-window-created', (_event, win) => {
    const timer = setTimeout(() => { console.error('Smoke test timed out'); app.exit(1); }, 10000);
    win.webContents.once('did-finish-load', async () => {
      try {
        await win.webContents.executeJavaScript('(' + require('./smoke').toString() + ')()');
        clearTimeout(timer);
        console.log('Smoke test passed');
        app.exit(0);
      } catch (error) {
        clearTimeout(timer);
        console.error(error);
        app.exit(1);
      }
    });
  });
}
