'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('logExplorer', {
  openLogs: () => ipcRenderer.invoke('open-logs'),
  clearLogs: () => ipcRenderer.send('clear-logs'),
  readLog: (index, flowIndex) => ipcRenderer.invoke('read-log', index, flowIndex),
  readPayload: id => ipcRenderer.invoke('read-payload', id)
});
