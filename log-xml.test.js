'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { xmlCandidates, formatLogXml } = require('./log-xml');

// DOMParser validation and pretty printing are exercised in Electron. Here a
// stand-in makes the extraction boundaries and source mapping deterministic.
function indent(raw, rows) {
  rows.push(0, 0, 0);
  return raw.replace('><', '>\n  <').replace('/></', '/>\n</');
}

test('finds adjacent XML bodies, nested names, declarations and markup inside CDATA or comments', () => {
  const first = '<?xml version="1.0"?><a:Msg xmlns:a="urn:a" note=">"><a:Msg/><!-- </a:Msg> --><![CDATA[</a:Msg>]]></a:Msg>';
  const second = '<Response><Code>200</Code></Response>';
  const log = 'DEBUG body = ' + first + second + ' end';
  const items = [...xmlCandidates(log)];
  assert.deepEqual(items.map(d => log.slice(d.start, d.end)), [first, second]);
  assert.deepEqual(items.map(d => d.name), ['a:Msg', 'Response']);
});

test('invalid markup, a truncated response and DTDs stay raw without swallowing later records', () => {
  const malformed = '<bad></wrong>\n[12/17/26 12:00:00:000 EET] worker  Body: <incomplete>\n' +
    '17-Dec-2026 12:00:01.000 INFO [worker] r <!DOCTYPE block><block/>\n';
  const input = malformed + '[12/17/26 12:00:02:000 EET] worker  Body: <ok><ok/></ok>';
  const result = formatLogXml(input, null, (raw, rows) => {
    assert.equal(raw, '<ok><ok/></ok>');
    return indent(raw, rows);
  });
  assert.equal(result.skipped, 3);
  assert.ok(result.text.startsWith(malformed));
  assert.equal(result.blocks.length, 1);
  assert.equal(result.rows.at(-1), 3);
});

test('isolates every formatted document from a prefix, suffix and other documents on that line', () => {
  const input = 'trace\nbody: <a><k/></a><b><k/></b> then <c><k/></c> done\n\nnext';
  const result = formatLogXml(input, null, indent);
  const lines = result.text.split('\n');
  assert.deepEqual(result.blocks.map(b => lines.slice(b.first, b.last + 1).join('\n')),
    ['a', 'b', 'c'].map(name => '<' + name + '>\n  <k/>\n</' + name + '>'));
  assert.deepEqual(lines.slice(-3), [' done', '', 'next']);
  assert.equal(lines.length, result.rows.length);
  assert.equal(result.rows[0], 0);
  assert.ok(result.rows.slice(1, -2).every(number => number === 1));
  assert.deepEqual(result.rows.slice(-2), [2, 3]);
});

test('limits formatting to the selected region and retains other XML and JSON unchanged', () => {
  const prefix = '<skip><a/></skip>\n{"value":"untouched"}\nRequest: ';
  const block = '<r><s/></r>';
  const input = prefix + block + '\n<stay/>';
  const result = formatLogXml(input, { from: prefix.length, to: prefix.length + block.length }, indent);
  assert.equal(result.text, prefix + '\n<r>\n  <s/>\n</r>\n<stay/>');
  assert.deepEqual(result.rows, [0, 1, 2, 2, 2, 2, 3]);
  assert.equal(formatLogXml(input, { from: 0, to: 7 }, indent).blocks.length, 0);
});

test('line mapping resumes after multiline XML and a rejected document stays unchanged', () => {
  const input = '<invalid/>\nBody: <a>\n<b/>\n</a>\ntrailer';
  const result = formatLogXml(input, null, (raw, rows) => {
    if (raw === '<invalid/>') throw new Error('Invalid XML');
    rows.push(0, 1, 2);
    return '<a>\n  <b/>\n</a>';
  });
  assert.deepEqual(result.rows, [0, 1, 1, 2, 3, 4]);
  assert.equal(result.skipped, 1);
  assert.equal(result.text, '<invalid/>\nBody: \n<a>\n  <b/>\n</a>\ntrailer');
});
