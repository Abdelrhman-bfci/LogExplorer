'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createLogHistory } = require('./log-history');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowline-history-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { dir, history: createLogHistory(dir), file: name => path.join(dir, name + '.log') };
}

test('recent logs survive restart, preserve grouped paths and keep file content out of history', async t => {
  const { dir, history, file } = await fixture(t);
  const paths = [file('gateway'), file('wallet')];
  await fs.writeFile(paths[0], 'synthetic-request-uid');
  const id = await history.record(paths);
  await history.record([file('audit')]);
  assert.equal(await history.record(paths), id);
  const reopened = createLogHistory(dir);
  const { entries, restore } = await reopened.list();
  assert.equal(restore, false);
  assert.equal(await reopened.resolve('startup'), null);
  assert.deepEqual(entries.map(e => e.files), [paths, [file('audit')]]);
  assert.deepEqual(Object.keys(entries[0]).sort(), ['files', 'id', 'openedAt']);
  assert.deepEqual(await reopened.resolve(id), paths);
  assert.doesNotMatch(await fs.readFile(path.join(dir, 'recent-logs.json'), 'utf8'), /synthetic-request-uid/);
  await assert.rejects(reopened.resolve(paths[0]), /no longer/);
});

test('startup preference and removal persist without changing source files', async t => {
  const { dir, history, file } = await fixture(t);
  const name = file('history');
  await fs.writeFile(name, 'unchanged');
  const id = await history.record([name]);
  await Promise.all([history.setRestore(true), history.record([file('second')])]);
  const reopened = createLogHistory(dir);
  assert.deepEqual(await reopened.resolve('startup'), [file('second')]);
  await reopened.remove(id);
  await assert.rejects(history.resolve(id), /no longer/);
  await reopened.clear();
  assert.deepEqual(await history.list(), { entries: [], restore: true });
  assert.ok(!await history.resolve('startup'));
  assert.equal(await fs.readFile(name, 'utf8'), 'unchanged');
});

test('history is bounded, recovers from invalid JSON and distinguishes identical filenames', async t => {
  const { dir, history, file } = await fixture(t);
  await fs.writeFile(path.join(dir, 'recent-logs.json'), '{');
  assert.equal((await history.list()).entries.length, 0);
  const paths = Array.from({ length: 22 }, (_, i) => [file('folder-' + i + '/server')]);
  await Promise.all(paths.map(files => history.record(files)));
  assert.deepEqual((await history.list()).entries.map(e => e.files), paths.slice(2).reverse());
});
