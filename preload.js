'use strict';
const { contextBridge, ipcRenderer } = require('electron');
async function logAction(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (result?.error) throw new Error(result.error);
  return result;
}
contextBridge.exposeInMainWorld('logExplorer', {
  openLogs: () => logAction('open-logs'),
  addLogs: () => logAction('open-logs', undefined, true),
  reopenLogs: id => logAction('open-logs', id),
  logHistory: () => logAction('log-history', 'list'),
  removeHistory: id => logAction('log-history', 'remove', id),
  clearHistory: () => logAction('log-history', 'clear'),
  restoreOnStartup: enabled => logAction('log-history', 'restore', enabled),
  clearLogs: () => ipcRenderer.send('clear-logs'),
  readLog: (index, flowIndex) => ipcRenderer.invoke('read-log', index, flowIndex),
  readPayload: id => ipcRenderer.invoke('read-payload', id),
  issueFix: async (action, data) => {
    const { value, error } = await ipcRenderer.invoke('issue-fix', action, data);
    if (error) throw new Error(error);
    return value;
  }
});
