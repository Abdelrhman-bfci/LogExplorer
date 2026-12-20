'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { inspectRepo, publicRepo, checkBase, checkTarget, sources, propose, commitFix, pushFix } = require('./fix-git');
const cursor = require('./cursor-agent');

// Keep credentials, the native folder selection and the exact reviewed patch
// in the main process. The renderer supplies neither shell commands nor patches.
function createFixes({ directory, storage, chooseFolder, provider = cursor, envKey = process.env.CURSOR_API_KEY }) {
  const file = path.join(directory, 'cursor-settings.json');
  let settings, sessionKey, candidate, plan, busy = false, cancel;

  async function load() {
    if (!settings) {
      try { settings = JSON.parse(await fs.readFile(file, 'utf8')); }
      catch (error) {
        if (error.code !== 'ENOENT') throw new Error('Could not read local Cursor settings.');
        settings = { model: 'composer-2.5' };
      }
    }
    return settings;
  }
  async function canRemember() {
    return await storage.isAsyncEncryptionAvailable().catch(() => false) && (process.platform !== 'linux' || storage.getSelectedStorageBackend() !== 'basic_text');
  }
  async function key(entered) {
    if (entered?.trim()) return entered.trim();
    if (sessionKey) return sessionKey;
    if (settings.cipher) {
      try {
        const { result, shouldReEncrypt } = await storage.decryptStringAsync(Buffer.from(settings.cipher, 'base64'));
        if (shouldReEncrypt && await canRemember()) {
          await persist({ ...settings, cipher: (await storage.encryptStringAsync(result)).toString('base64') });
        }
        return result;
      }
      catch { throw new Error('Cannot unlock the saved key. Remove it or enter a new one.'); }
    }
    if (envKey) return envKey;
    throw new Error('Enter a Cursor API key in settings first.');
  }
  async function persist(next) {
    await fs.writeFile(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
    await fs.rename(file + '.tmp', file);
    settings = next;
  }
  async function config() {
    const { root, model, cipher, remote } = await load();
    let repo, warning;
    if (root) {
      try { repo = publicRepo(await inspectRepo(root)); }
      catch (error) { warning = error.message; }
    }
    const keySource = sessionKey ? 'Session' : cipher ? 'Saved' : envKey ? 'CURSOR_API_KEY' : '';
    return { repo, warning, keySource, model, remote, remember: settings.remember !== false,
      canRemember: await canRemember() };
  }
  async function save({ root, apiKey, remember, model, remote }) {
    await load();
    if (!root || root !== settings.root && root !== candidate) throw new Error('Choose a local Git repository.');
    const repo = await inspectRepo(root);
    if (remote && !repo.remotes.some(r => r.name === remote)) throw new Error('Choose an available Git remote.');
    if (!/^[\w./:-]{1,160}$/.test(model)) throw new Error('Enter a valid Cursor model ID.');
    const keep = remember ?? settings.remember ?? true;
    const next = { root: repo.root, model, remote, cipher: settings.cipher, remember: keep };
    // A user can move their existing key between session and encrypted
    // storage without exposing it to the renderer or retyping it.
    let value = apiKey?.trim() || sessionKey;
    if (!value && !keep && settings.cipher) value = await key();
    if (value) {
      const encrypt = keep && await canRemember();
      if (remember && !encrypt) throw new Error('Encrypted storage is unavailable. Use a session key.');
      next.cipher = encrypt ? (await storage.encryptStringAsync(value)).toString('base64') : undefined;
    }
    await persist(next);
    sessionKey = next.cipher ? null : value;
    candidate = null;
    plan = null;
    return config();
  }
  async function prepare() {
    const { root, model } = await load();
    if (!root) throw new Error('Choose the EJB repository in Cursor settings.');
    const repo = await inspectRepo(root);
    const files = await sources(repo);
    plan = { ...repo, files, id: randomUUID(), model };
    return { ...publicRepo(repo), id: plan.id, model, paths: [...files.keys()] };
  }
  async function solve({ context, target, remote, excluded = [] }) {
    if (plan.diff || plan.commit) throw new Error('Finish the current review first.');
    if (typeof context !== 'string' || !context.trim() || context.length > 8000) throw new Error('Provide up to 8,000 characters of issue context.');
    const repo = await inspectRepo(plan.root);
    checkBase(repo, plan);
    await checkTarget(repo, target);
    const dest = plan.remotes.find(r => r.name === remote);
    if (remote && (!dest || repo.remotes.find(r => r.name === remote)?.url !== dest.url)) throw new Error('The push remote changed. Reopen the issue.');
    const files = new Map(plan.files);
    for (const file of excluded) files.delete(file);
    if (!files.size) throw new Error('Select at least one source file.');
    const apiKey = await key();
    const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(10 * 60 * 1000)]);
    try {
      const result = await propose({ ...plan, files }, opts =>
        provider.solveWithCursor({ ...opts, model: plan.model, context, apiKey }), signal);
      signal.throwIfAborted();
      if (result.diff) Object.assign(plan, result, { target, remote: dest });
      return { summary: result.summary, diff: result.diff };
    } catch (error) {
      if (signal.aborted) throw new Error(cancel.signal.aborted ? 'Cancelled. Your repository is unchanged.' : 'Cursor timed out after 10 minutes. No changes applied.');
      throw error;
    }
  }
  const actions = {
    config, save, prepare, solve,
    async choose() {
      const folder = await chooseFolder();
      if (!folder) return null;
      const repo = await inspectRepo(folder);
      candidate = repo.root;
      return publicRepo(repo);
    },
    async models({ apiKey }) {
      await load();
      return provider.listModels(await key(apiKey));
    },
    async forget() {
      await load();
      await persist({ ...settings, cipher: undefined });
      sessionKey = null;
      return config();
    },
    async commit({ message, reviewed }) {
      if (!plan.diff || plan.commit || reviewed !== true) throw new Error('Review the proposed changes first.');
      plan.commit = await commitFix(plan, message);
      return plan.commit;
    },
    async push() {
      if (!plan.commit || plan.pushed) throw new Error('No pending reviewed commit.');
      await pushFix(plan);
      plan.pushed = true;
    },
    discard() { plan = null; }
  };
  return {
    async execute(action, data = {}) {
      if (!Object.hasOwn(actions, action)) throw new Error('Unknown issue action.');
      if (busy) throw new Error('An issue action is already in progress.');
      if (['commit', 'push', 'solve', 'discard'].includes(action) && (!plan || data.id !== plan.id)) throw new Error('This preview expired. Reopen the issue.');
      busy = true;
      if (action === 'solve') cancel = new AbortController();
      try { return await actions[action](data); }
      finally { busy = false; cancel = null; }
    },
    cancel() { cancel?.abort(); }
  };
}
module.exports = { createFixes };
