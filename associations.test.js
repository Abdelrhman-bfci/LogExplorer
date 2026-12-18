'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { groupRequestAsync } = require('./associations');
test('collects explicit Request to Async pairs without merging flows or inferring IDs', () => {
  const ref = { source: 'one.log', line: 10 };
  const flows = [
    { events: [{ request: 'r1', async: 'a1', refs: [ref] }, { request: 'r1', async: 'a1', refs: [ref] }] },
    { events: [{ request: 'r1', async: 'a2', refs: [{ source: 'two.log', line: 20 }] }, { request: 'r1', async: 'a3', inferred: true }] },
    { events: [{ request: 'r2', async: 'a4', inferred: true }, { request: 'other', async: 'x' }] }
  ];
  const result = groupRequestAsync(flows, ['r1', 'r2']);
  assert.deepEqual(result.map(x => [x.request, x.pairs.map(p => p.id)]), [['r1', ['a1', 'a2']], ['r2', []]]);
  assert.deepEqual(result[0].pairs[0].refs, [ref]);
  assert.equal(flows.length, 3);
});
