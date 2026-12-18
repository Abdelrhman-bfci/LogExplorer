'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createParser } = require('./parser');
const { groupEvents } = require('./flows');
const { indexBodies, uniqueSources } = require('./payloads');
const { prettyJson } = require('./format');

const header = (ms, thread = 'task-1') => '[12/17/26 13:12:40:' + ms + ' GMT+02:00] default ' + thread + '  Service FINE ';
const request = 'Request Message Business Info: Msg Code: PayRq, Request UID: r1, Async UID: a1';
const response = 'Response Message Business Info: Msg Code: PayRs, Request UID: r1, Async UID: a1, Status code: (200)';
function parse(lines, source = 'gateway.log') {
  const events = [];
  const parser = createParser(e => events.push({ ...e, source }), { unlinked: 0 });
  lines.forEach((line, i) => parser.consume(line, i + 1));
  parser.finish();
  return events;
}
const soap = '<s:Envelope xmlns:s="urn:test">\n<s:Body><MsgCode>PayRq</MsgCode>\n<RqUID>r1</RqUID><Receiver>A</Receiver></s:Body>\n</s:Envelope>';

test('links a complete multiline envelope, preferring it to the unwrapped body', () => {
  const events = parse([header('001') + 'Message sent to Wallet:', request, header('002') + 'Message sent to Wallet: ' + soap.split('\n')[0],
    ...soap.split('\n').slice(1), 'unrelated log data', header('003') + '<Body><MsgCode>PayRq</MsgCode><RqUID>r1</RqUID></Body>']);
  const [flow] = groupEvents(events);
  assert.equal(flow.events.length, 1);
  assert.equal(flow.events[0].receiver, 'A');
  const payload = flow.events[0].payload;
  assert.equal(payload.format, 'XML');
  assert.equal(payload.raw, soap);
  assert.equal(payload.line, 3);
  assert.equal(payload.linked, true);
});

test('parses JSON in the business record or on the next line, including arrays and quoted braces', () => {
  const json = JSON.stringify({ text: '}"{', id: 735 });
  const events = parse([header('001'), request + ' Payload: ' + json + ' tail',
    header('002'), response, '   [1,', '    2, 3]', 'unrelated data']);
  const [flow] = groupEvents(events);
  assert.equal(flow.events[0].payload.raw, json);
  assert.equal(flow.events[1].payload.raw, '[1,\n    2, 3]');
  assert.equal(flow.state, 'success');
  const store = indexBodies([flow]);
  assert.equal(store.get(flow.integrations[0].messages[0].payload.id), json);
  assert.ok(!JSON.stringify(flow).includes('735'));
});

test('separates request and response, enforces source, async ID, thread and time constraints', () => {
  const base = parse([header('001'), request, header('003'), response]);
  const ok = parse([header('002') + 'Response: {"msgCode":"PayRs","rqUID":"R1","value":1}']);
  const [flow] = groupEvents([...base, ...ok]);
  assert.equal(flow.events[0].payload, undefined);
  assert.equal(flow.events[1].payload.format, 'JSON');
  assert.equal(flow.events[1].payload.source, 'gateway.log');
  for (const change of [{ thread: 'other' }, { async: 'another' }, { source: 'other.log' }, { time: 0 }]) {
    assert.equal(groupEvents([...base, { ...ok[0], ...change }])[0].events[1].payload, undefined);
  }
  assert.deepEqual(uniqueSources(['a.log', 'a.log']), ['a.log', 'a.log (2)']);
});

test('ambiguous observations and reused IDs do not leak bodies between flows', () => {
  const base = parse([header('001'), request]);
  const obs = parse([header('002') + 'Request: {"MsgCode":"PayRq","RqUID":"r1","v":1}',
    header('003') + 'Request: {"MsgCode":"PayRq","RqUID":"r1","v":2}']);
  assert.equal(groupEvents([...base, ...obs])[0].events[0].payload, undefined);
  const second = { ...base[0], async: 'a2' };
  const flows = groupEvents([...base, second, obs[0]]);
  assert.ok(flows.every(f => !f.events[0].payload));
  const scoped = groupEvents([...base, second, { ...obs[0], async: 'a2' }]);
  assert.equal(scoped.find(f => f.id === 'a2').events[0].payload.format, 'JSON');
});

test('MCC XML supports a split header, and malformed JSON is retained for raw viewing', () => {
  const msg = parse(['17-Dec-2026 13:12:40.123 INFO [worker] r1 ' + soap.split('\n')[0], ...soap.split('\n').slice(1)])[0];
  assert.equal(msg.caller, 'MCC');
  assert.equal(msg.payload.raw, soap);
  const [bad] = parse([header('001'), request, 'Request: {"broken":']);
  assert.equal(bad.payload.raw, '{"broken":');
  assert.throws(() => prettyJson(bad.payload.raw));
});

test('inferred FraudEngine payloads are distinct from messages and never create calls', () => {
  const body = 'execute FraudEngine Request : {"amount":42}';
  const events = parse([header('001'), request, header('002') + body, header('003', 'task-2') + body,
    header('004'), response, header('005') + body]);
  const [flow] = groupEvents(events);
  assert.equal(flow.integrations.length, 1);
  assert.equal(flow.integrations[0].messages.length, 2);
  assert.equal(flow.events.length, 3);
  assert.equal(flow.events[1].kind, 'payload');
  assert.equal(flow.events[1].inferred, true);
  assert.equal(flow.events[1].payload.raw, '{"amount":42}');
});

test('formatting preserves long numeric IDs, duplicate keys, escapes and nested empty containers', () => {
  const raw = '{"id":123456789012345678901,"id":-2.4e+10,"items":[{},[]],"x":"a\\"b"}';
  const pretty = prettyJson(raw);
  assert.ok(pretty.includes('123456789012345678901'));
  assert.equal(pretty.match(/"id"/g).length, 2);
  assert.deepEqual(JSON.parse(pretty), JSON.parse(raw));
});
