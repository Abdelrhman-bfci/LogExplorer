'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const limit = 20;

function createLogHistory(directory) {
  const file = path.join(directory, 'recent-logs.json');
  let pending = Promise.resolve();

  async function read() {
    try {
      const data = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!Array.isArray(data?.entries)) throw new SyntaxError();
      const entries = data.entries.filter(entry =>
        typeof entry?.id === 'string' && Number.isFinite(entry.openedAt) &&
        Array.isArray(entry.files) && entry.files.length &&
        entry.files.every(name => typeof name === 'string' && path.isAbsolute(name)));
      return { restore: data.restore === true, entries: entries.slice(0, limit) };
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return { restore: false, entries: [] };
      throw new Error('Could not read recent logs on this device.');
    }
  }

  // Serialize updates so clearing a list or toggling restore cannot undo a
  // simultaneous open. Never persist the parsed session or its payloads.
  function update(change) {
    const result = pending.then(async () => {
      const state = await read();
      change(state);
      const temp = file + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(temp, JSON.stringify(state), { mode: 0o600 });
        await fs.rename(temp, file);
      } catch {
        await fs.rm(temp, { force: true }).catch(() => {});
        throw new Error('Could not save log history. Check the app data folder permissions.');
      }
      return state;
    });
    pending = result.catch(() => {});
    return result;
  }

  async function list() {
    await pending;
    return read();
  }

  // File paths originate in the native picker. Reopen requests carry only
  // an opaque ID. Preserve selection order for duplicate basenames.
  async function record(files) {
    const state = await update(state => {
      const previous = state.entries.findIndex(item => item.files.length === files.length &&
        item.files.every((name, i) => name === files[i]));
      const id = previous < 0 ? randomUUID() : state.entries.splice(previous, 1)[0].id;
      state.entries.unshift({ id, openedAt: Date.now(), files });
      state.entries.length = Math.min(state.entries.length, limit);
    });
    return state.entries[0].id;
  }

  async function resolve(id) {
    const state = await list();
    if (id === 'startup') return state.restore ? state.entries[0]?.files : null;
    const item = state.entries.find(row => row.id === id);
    if (!item) throw new Error('This entry is no longer in history. Choose Open logs to select the files again.');
    return item.files;
  }

  return {
    list, record, resolve,
    remove: id => update(state => { state.entries = state.entries.filter(entry => entry.id !== id); }),
    clear: () => update(state => { state.entries = []; }),
    setRestore: enabled => update(state => { state.restore = enabled === true; })
  };
}

module.exports = { createLogHistory };
