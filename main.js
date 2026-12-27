'use strict';
const { app, BrowserWindow, dialog, ipcMain, safeStorage } = require('electron');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { analyzeFiles, mergeFiles } = require('./analyze');
const { createFixes } = require('./issue-fixes');
const { createLogHistory } = require('./log-history');
const sessions = new WeakMap();
const loading = new WeakSet();
let history;
const smoke = process.argv.includes('--smoke-test');
const index = path.join(__dirname, 'index.html');
const fixes = new WeakMap();
const appURL = pathToFileURL(index).href;
const appFrame = (sender, frame) => frame === sender.mainFrame && frame?.url === appURL;

ipcMain.handle('issue-fix', async ({ sender, senderFrame }, action, data) => {
  if (!appFrame(sender, senderFrame)) return { error: 'Invalid window.' };
  const service = fixes.get(sender);
  try {
    if (action === 'cancel') service.cancel('solve');
    else if (action === 'stopChat') service.cancel('chat');
    else return { value: await service.execute(action, data) };
    return {};
  } catch (error) {
    return { error: error.message };
  }
});

ipcMain.handle('log-history', async ({ sender, senderFrame }, action, value) => {
  if (!appFrame(sender, senderFrame)) return { error: 'Invalid window.' };
  try {
    if (action === 'list') return await history.list();
    if (action === 'remove') return await history.remove(value);
    if (action === 'clear') return await history.clear();
    if (action === 'restore') return await history.setRestore(value);
    return { error: 'Unknown history action.' };
  } catch (error) { return { error: error.message }; }
});

ipcMain.handle('open-logs', async ({ sender, senderFrame }, id, append) => {
  if (!appFrame(sender, senderFrame)) return { error: 'Invalid window.' };
  if (smoke && id === 'startup') return null;
  if (loading.has(sender)) return { error: 'Another log is opening.' };
  loading.add(sender);
  try {
    let files;
    if (id === undefined) {
      const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(sender),
        { title: append ? 'Add logs to this session' : 'Open log files', properties: ['openFile', 'multiSelections'] });
      if (result.canceled || !result.filePaths.length) return null;
      files = result.filePaths;
      if (append) {
        const current = sessions.get(sender)?.files || [];
        files = mergeFiles(current, files);
        if (files.length === current.length) return { error: 'These files are already open.' };
      }
    } else {
      files = await history.resolve(id);
      if (!files) return null;
    }
    let parsed;
    try { parsed = await analyzeFiles(files); }
    catch { return { error: 'A log file is missing, unreadable or has changed. Use Open logs to select the files again.' }; }
    const { data, bodies, readLog } = parsed;
    try { data.historyId = await history.record(files); }
    catch (error) { data.historyWarning = error.message; }
    sessions.set(sender, { bodies, readLog, files });
    return data;
  } catch (error) { return { error: error.message }; }
  finally { loading.delete(sender); }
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
      nodeIntegration: false, sandbox: true, backgroundThrottling: !smoke,
      ...(smoke ? { partition: 'smoke' } : {})
    }
  });
  const service = createFixes({
    directory: app.getPath('userData'), storage: safeStorage,
    async chooseFolder() {
      const result = await dialog.showOpenDialog(win, { title: 'Select a local Git repository', properties: ['openDirectory'] });
      return result.filePaths[0];
    }
  });
  fixes.set(win.webContents, service);
  win.webContents.once('destroyed', () => service.cancel());
  win.loadFile(index);
}

app.whenReady().then(() => {
  history = createLogHistory(app.getPath('userData'));
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

if (smoke) {
  // A packaged Windows GUI process may have no console attached in CI.
  function failSmoke(error) {
    console.error(error);
    if (process.env.GITHUB_ACTIONS && process.env.RUNNER_TEMP) {
      require('node:fs').writeFileSync(path.join(process.env.RUNNER_TEMP, 'flowline-smoke.txt'), error.stack || String(error));
    }
    app.exit(1);
  }
  app.on('browser-window-created', (_event, win) => {
    const timer = setTimeout(() => failSmoke(new Error('Smoke test timed out')), 45000);
    win.webContents.once('did-finish-load', async () => {
      try {
        // Packaging can prune SDK peers that are present in development.
        // Check the actual app modules without creating an agent or using a key.
        const { createRequire } = require('node:module');
        const sdk = require('@cursor/sdk');
        const zod = createRequire(require.resolve('@cursor/sdk')).resolve('zod/v4');
        if (!zod.startsWith(path.join(__dirname, 'node_modules') + path.sep)) {
          throw new Error('Cursor resolved Zod outside Flowline. Check the production dependencies.');
        }
        const tree = sdk.tempFs({ '/repo/check.txt': 'ready' });
        if (typeof sdk.Agent.create !== 'function' || typeof sdk.Cursor.models.list !== 'function' ||
            String(await tree.read('/repo/check.txt')) !== 'ready') throw new Error('Cursor SDK check failed.');
        await win.webContents.executeJavaScript('(' + require('./smoke').toString() + ')()');
        clearTimeout(timer);
        console.log('Smoke test passed');
        app.exit(0);
      } catch (error) {
        clearTimeout(timer);
        failSmoke(error);
      }
    });
  });
}
