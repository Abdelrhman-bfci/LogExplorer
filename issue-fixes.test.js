'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createFixes } = require('./issue-fixes');
const { solveWithCursor } = require('./cursor-agent');
const { sourcePath } = require('./fix-git');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowline test '));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const repo = path.join(dir, 'project');
  const bare = path.join(dir, 'remote.git');
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  await fs.mkdir(repo);
  git('init', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.hooksPath', path.join(dir, 'no-hooks'));
  git('config', 'core.autocrlf', 'false');
  git('init', '--bare', bare);
  git('remote', 'add', 'origin', bare);
  const source = path.join(repo, 'Example.java');
  await fs.writeFile(source, 'class Example {}\n');
  for (const name of ['.env', 'server.log', 'Service.java', 'secrets.js', 'config.xml']) await fs.writeFile(path.join(repo, name), 'private');
  git('add', '-f', '.');
  git('commit', '-m', 'base');
  const provider = {
    async solveWithCursor({ original, context, apiKey }) {
      assert.equal(apiKey, 'test-api-key');
      assert.deepEqual([...original.keys()], ['Example.java']);
      assert.equal(context, 'Exception in Example.java');
      return { summary: 'Proposed change', changes: new Map([
        ['Example.java', 'class Example { int count; }\n'],
        ['tests/Example Test.java', 'class ExampleTest {}  \n']
      ]) };
    }
  };
  const service = createFixes({ directory: dir, chooseFolder: async () => repo, provider, envKey: '',
    storage: { isAsyncEncryptionAvailable: async () => false } });
  const exec = service.execute;
  const choice = await exec('choose');
  const config = await exec('save', { root: choice.root, apiKey: 'test-api-key', remote: 'origin', model: 'model-id' });
  assert.equal(config.keySource, 'Session');
  assert.ok(!JSON.stringify(config).includes('test-api-key'));
  assert.ok(!(await fs.readFile(path.join(dir, 'cursor-settings.json'), 'utf8')).includes('test-api-key'));
  const preview = await exec('prepare');
  assert.deepEqual(preview.paths, ['Example.java', 'Service.java']);
  const id = preview.id;
  const solve = (target = 'codex/test') => exec('solve', { id, target, remote: 'origin', excluded: ['Service.java'], context: 'Exception in Example.java' });
  const commit = () => exec('commit', { id, message: 'Fix example', reviewed: true });
  const push = () => exec('push', { id });
  return { git, dir, source, provider, service, solve, commit, push, id, exec, bare };
}

test('propose, review, commit locally, and explicitly push only the chosen branch', async t => {
  const { git, solve, exec, id, commit, push, source, bare } = await fixture(t);
  await assert.rejects(push(), /pending/);
  await assert.rejects(solve('--help'), /branch/);
  const proposal = await solve();
  assert.match(proposal.diff, /\+class Example \{ int count; \}/);
  assert.match(proposal.diff, /\+class ExampleTest \{\}  \n$/);
  assert.equal(await fs.readFile(source, 'utf8'), 'class Example {}\n');
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('branch', '--show-current'), 'main');
  await assert.rejects(exec('commit', { id, message: 'no' }), /Review/);
  await assert.rejects(exec('commit', { id: 'stale', reviewed: true }), /expired/);
  const sha = await commit();
  assert.equal(git('branch', '--show-current'), 'codex/test');
  assert.equal(git('rev-parse', 'HEAD^'), git('rev-parse', 'main'));
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('ls-remote', '--heads', 'origin'), '');
  git('remote', 'set-url', 'origin', bare + '-other');
  await assert.rejects(push(), /remote changed/);
  git('remote', 'set-url', 'origin', bare);
  await push();
  assert.equal(git('ls-remote', '--heads', 'origin'), sha + '\trefs/heads/codex/test');
  await assert.rejects(push(), /pending/);
});

test('stale or dirty work is never overwritten and a changed local commit cannot be pushed', async t => {
  const { git, solve, commit, push, source } = await fixture(t);
  await fs.writeFile(source, 'local edits');
  await assert.rejects(solve(), /stash/);
  git('restore', 'Example.java');
  await solve('main');
  await fs.writeFile(source, 'local edits');
  await assert.rejects(commit(), /stash/);
  assert.equal(await fs.readFile(source, 'utf8'), 'local edits');
  git('restore', 'Example.java');
  await commit();
  assert.equal(git('branch', '--show-current'), 'main');
  git('commit', '--allow-empty', '-m', 'new change');
  await assert.rejects(push(), /changed/);
  assert.equal(git('ls-remote', '--heads', 'origin'), '');
});

test('reject unsafe file names, unselected file edits and branch collisions', async t => {
  const { provider, git, solve, exec, id } = await fixture(t);
  for (const file of ['../out.java', '.git/hooks/test.js', 'x/../../b.java', 'C:\\evil.js', 'token.log', '.env', 'file.js:bad', 'x/NUL.java']) {
    assert.equal(sourcePath(file), false);
  }
  git('branch', 'taken');
  await assert.rejects(solve('taken'), /already exists/);
  for (const file of ['../out.java', 'Service.java', '.git/test.js']) {
    provider.solveWithCursor = async () => ({ changes: new Map([[file, 'unexpected']]) });
    await assert.rejects(solve(), /unsupported|outside/);
  }
  await exec('discard', { id });
  await assert.rejects(solve(), /expired/);
  assert.equal(git('status', '--porcelain'), '');
});

test('cancelling a pending solve or receiving advice alone leaves no committable change', async t => {
  const { provider, service, solve, commit } = await fixture(t);
  provider.solveWithCursor = async () => ({ changes: new Map(), summary: 'More evidence needed' });
  assert.equal((await solve()).diff, undefined);
  await assert.rejects(commit(), /Review/);
  provider.solveWithCursor = async ({ signal }) => { service.cancel(); signal.throwIfAborted(); };
  await assert.rejects(solve(), /Cancelled/);
  await assert.rejects(commit(), /Review/);
});

test('Cursor SDK loads with a direct production dependency on Zod', () => {
  const { dependencies } = require('./package.json');
  assert.ok(dependencies.zod, 'Electron packaging can prune peer-only dependencies');
  const sdkRequire = require('node:module').createRequire(require.resolve('@cursor/sdk'));
  assert.equal(typeof sdkRequire('zod/v4').object, 'function');
});

test('missing Cursor dependencies give installation guidance without exposing the require stack', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowline-incomplete-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const sdk = path.join(dir, 'node_modules', '@cursor', 'sdk');
  await fs.mkdir(sdk, { recursive: true });
  await fs.writeFile(path.join(sdk, 'index.js'), "require('missing-flowline-dependency/v4');");
  const agent = path.join(dir, 'cursor-agent.js');
  await fs.copyFile(require.resolve('./cursor-agent'), agent);
  const broken = require(agent);
  const installationError = e => /Reinstall/.test(e.message) && !/Require stack|missing-flowline|flowline-incomplete/.test(e.message);
  await assert.rejects(broken.listModels('unused'), installationError);
  await assert.rejects(broken.solveWithCursor({}), installationError);
});

test('Cursor gets only virtual files and file tools, never a host shell or raw error details', async t => {
  const { tempFs, JsonlLocalAgentStore } = require('@cursor/sdk');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'flowline-sdk-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const original = new Map([['src/Example.java', 'before']]);
  const options = { original, temp, model: 'example', apiKey: 'private-key', context: 'Example.java:9', signal: new AbortController().signal };
  let config, prompt, closed = false;
  const Agent = { async create(opts) {
    config = opts;
    return {
      async send(text) {
        prompt = text;
        await opts.local.fs.write('/repo/src/Example.java', 'after');
        return { wait: async () => ({ status: 'finished', result: 'Test change' }) };
      },
      close() { closed = true; }
    };
  } };
  const result = await solveWithCursor(options, { Agent, tempFs, JsonlLocalAgentStore });
  assert.deepEqual(config.tools, ['read', 'grep', 'glob', 'ls', 'edit']);
  assert.deepEqual(config.local.settingSources, []);
  assert.match(prompt, /Example.java:9/);
  assert.equal(closed, true);
  assert.equal(result.changes.get('src/Example.java'), 'after');
  assert.equal(original.get('src/Example.java'), 'before');
  Agent.create = async () => { throw new Error('401 private-key'); };
  await assert.rejects(solveWithCursor(options, { Agent, tempFs, JsonlLocalAgentStore }), e => !e.message.includes('private-key') && /denied/.test(e.message));
});

test('check branch collisions on the configured push URL when fetch points elsewhere', async t => {
  const { git, bare, solve, commit, push } = await fixture(t);
  git('push', 'origin', 'HEAD:refs/heads/codex/test');
  git('remote', 'set-url', '--push', 'origin', bare);
  git('remote', 'set-url', 'origin', bare + '-fetch');
  await solve();
  await commit();
  await assert.rejects(push(), /already exists/);
  assert.equal(git('ls-remote', '--heads', bare), git('rev-parse', 'main') + '\trefs/heads/codex/test');
});

test('saved key uses OS storage, can be removed, and never appears in settings or remote labels', async t => {
  const { git, dir } = await fixture(t);
  const root = git('rev-parse', '--show-toplevel');
  git('remote', 'set-url', 'origin', 'https://user:test-token@host.invalid/team/ejb.git?token=hidden');
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async value => { assert.equal(value, 'temporary-secret'); return Buffer.from('mock-cipher'); },
    decryptStringAsync: async value => { assert.equal(value.toString(), 'mock-cipher'); return { result: 'temporary-secret' }; }
  };
  const setup = () => createFixes({ directory: dir, storage, envKey: '', chooseFolder: async () => root,
    provider: { listModels: async key => { assert.equal(key, 'temporary-secret'); return ['example']; } } }).execute;
  const first = setup();
  const repo = await first('choose');
  assert.deepEqual(repo.remotes, [{ name: 'origin', label: 'https://host.invalid/team/ejb.git' }]);
  const result = await first('save', { root, model: 'test', remote: 'origin', apiKey: 'temporary-secret', remember: true });
  assert.equal(result.keySource, 'Saved');
  const persisted = await fs.readFile(path.join(dir, 'cursor-settings.json'), 'utf8');
  assert.doesNotMatch(persisted + JSON.stringify(result), /temporary-secret|test-token|hidden/);
  const second = setup();
  assert.deepEqual(await second('models'), ['example']);
  assert.equal((await second('forget')).keySource, '');
  await assert.rejects(setup()('models'), /Enter a Cursor API key/);
});

test('local-only reviews cannot push, even when a remote exists', async t => {
  const { exec, id, git, commit, push } = await fixture(t);
  await exec('solve', { id, target: 'main', context: 'Exception in Example.java', remote: '', excluded: ['Service.java'] });
  await commit();
  await assert.rejects(push(), /push remote/);
  assert.equal(git('ls-remote', '--heads', 'origin'), '');
});

test('a Windows-style CRLF checkout applies the reviewed Git blobs', async t => {
  const { git, solve, source, commit } = await fixture(t);
  git('config', 'core.autocrlf', 'true');
  await fs.unlink(source);
  git('restore', 'Example.java');
  assert.equal(await fs.readFile(source, 'utf8'), 'class Example {}\r\n');
  assert.equal(git('status', '--porcelain'), '');
  await solve();
  await commit();
  assert.equal(await fs.readFile(source, 'utf8'), 'class Example { int count; }\r\n');
  assert.equal(git('status', '--porcelain'), '');
});

test('encrypted storage defaults on and a session key can be saved without retyping it', async t => {
  const { git, dir } = await fixture(t);
  const root = git('rev-parse', '--show-toplevel');
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async () => Buffer.from('encrypted'),
    decryptStringAsync: async () => ({ result: 'temporary-secret' })
  };
  const setup = () => createFixes({ directory: dir, storage, envKey: '',
    provider: { listModels: async value => [value === 'temporary-secret' ? 'ok' : 'failed'] } }).execute;
  const first = setup();
  assert.equal((await first('config')).remember, true);
  const settings = { root, model: 'chosen-model', remote: 'origin' };
  await first('save', { ...settings, apiKey: 'temporary-secret' });
  const next = setup();
  const saved = await next('config');
  assert.equal(saved.repo.root, root);
  assert.equal(saved.remote, settings.remote);
  assert.equal(saved.model, settings.model);
  assert.equal(saved.keySource, 'Saved');
  assert.deepEqual(await next('models'), ['ok']);
  assert.equal((await next('save', { ...settings, remember: false })).keySource, 'Session');
  const optedOut = await setup()('config');
  assert.equal(optedOut.remember, false);
  assert.equal(optedOut.keySource, '');
  assert.deepEqual(await next('models'), ['ok']);
  await next('save', { ...settings, remember: true });
  assert.equal((await setup()('config')).keySource, 'Saved');
  assert.doesNotMatch(await fs.readFile(path.join(dir, 'cursor-settings.json'), 'utf8'), /temporary-secret/);
});
