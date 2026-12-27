'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeSources } = require('./source-log');
const { groupEvents } = require('./flows');
const { groupRequestAsync } = require('./associations');

const header = (ms, thread = 'task-37') => '[12/17/26 13:46:52:' + ms + ' GMT+02:00] default ' + thread + '  Service INFO ';
const request = name => 'Request Message Business Info: Msg Code: ' + name + 'Rq, Request UID: root, Async UID: root';
const response = name => 'Response Message Business Info: Msg Code: ' + name + 'Rs, Request UID: root, Async UID: root, Status code: (200)';
async function collect(...files) {
  const sources = files.map((_, i) => 'gateway-' + i + '.log');
  const { data, readLog } = await analyzeSources(files.map(text => new Blob([text])), sources);
  return { flows: data.flows, readLog };
}

test('a worker groups calls with different request IDs and no Async UID under its first request', async () => {
  const log = [
    header('001') + 'Message received by Gateway:', request('Pay').replace('Async UID: root', 'Async UID: null'),
    header('002') + 'Message sent to Wallet:', 'Request Message Business Info: Msg Code: DebitRq, Request UID: child',
    header('003') + 'configuration Retry Limit: 2',
    header('004') + 'Message received from Wallet:', 'Response Message Business Info: Msg Code: DebitRs, Request UID: child, Status code: 33305',
    header('005') + 'Response sent by Gateway', response('Pay').replace('Async UID: root', 'Async UID: N/A')
  ].join('\n');
  const { flows, readLog } = await collect(log);
  assert.equal(flows.length, 1);
  const [flow] = flows;
  assert.equal(flow.entryCode, 'PayRq');
  assert.equal(flow.status, '200');
  assert.equal(flow.hasAsync, false);
  assert.deepEqual(flow.integrations.map(c => [c.request, c.duration, c.status]), [['root', 4, '200'], ['child', 2, '33305']]);
  assert.deepEqual(flow.issues.map(i => i.code), ['DebitRs']);
  assert.equal(flow.events[2].request, 'child');
  assert.ok(flow.events.every(e => !e.async));
  assert.equal(await readLog(0, 0), log);
});

test('thread-only requests pair by route, keep settings and exceptions, and stop at reuse or response', async () => {
  const start = [header('001'), 'Request Message Business Info: Msg Code: GetCustRq',
    header('002') + 'Message sent to Wallet:', 'Request Message Business Info: Msg Code: DebitRq',
    header('003') + 'configuration Max Retry: 2', ''].join('\n');
  const other = [header('004', 'task-8'), 'Request Message Business Info: Msg Code: OtherRq', ''].join('\n');
  const end = [header('005') + 'Message received from Wallet:', 'Response Message Business Info: Msg Code: DebitRs, Status code: 200',
    header('006') + 'diagnostic', 'example.AccountException: unavailable', ''].join('\n');
  const next = [header('007'), 'Request Message Business Info: Msg Code: PayRq',
    header('008'), 'Response Message Business Info: Msg Code: PayRs, Status code: 200', ''].join('\n');
  const { flows, readLog } = await collect(start + other + end + next + header('009') + 'configuration Later: true', next);
  assert.deepEqual(flows.map(f => f.entryCode), ['PayRq', 'PayRq', 'OtherRq', 'GetCustRq']);
  assert.ok(flows.every(f => f.threadOnly && f.id === f.thread && !f.hasAsync));
  assert.ok(flows.every(f => f.events.every(e => !e.request && !e.async)));
  assert.equal(flows[0].state, 'success');
  assert.equal(flows[0].duration, 1);
  assert.equal(flows[2].state, 'partial');
  const customer = flows[3];
  assert.equal(customer.integrations[1].duration, 3);
  assert.equal(customer.events[2].name, 'Max Retry');
  assert.equal(customer.issues[0].code, 'AccountException');
  assert.equal(customer.issues[0].refs[0].line, 11);
  assert.equal(await readLog(0, 3), start + end);
  assert.equal(await readLog(0, 0), next);
  assert.equal(await readLog(1, 0), null);
});

test('fills missing correlation from the current invocation only and never joins conflicting Async UIDs', async () => {
  const log = [
    header('001'), 'Request Message Business Info: Msg Code: PayRq',
    header('002') + 'Message sent to Wallet:', 'Request Message Business Info: Msg Code: DebitRq, Request UID: child',
    header('003') + 'Message received from Wallet:', 'Response Message Business Info: Msg Code: DebitRs, Status code: 200',
    header('004'), response('Pay'),
    header('005'), request('GetCust'),
    header('006') + 'Message sent to Switch:', 'Request Message Business Info: Msg Code: OtherRq, Request UID: unrelated, Async UID: other',
    header('007'), 'Response Message Business Info: Msg Code: GetCustRs, Status code: 200'
  ].join('\n');
  const { flows } = await collect(log);
  assert.deepEqual(flows.map(f => [f.id, f.entryCode, f.state, f.integrations.length]),
    [['other', 'OtherRq', 'partial', 1], ['root', 'GetCustRq', 'success', 1], ['root', 'PayRq', 'success', 2]]);
  assert.equal(flows[2].integrations[1].duration, 1);
});

test('routine diagnostics and empty exception IDs stay in raw logs without flagging a successful request', async () => {
  const log = [
    header('001'), request('Pay'),
    header('002').replace('INFO', 'SEVERE') + 'FileUtility readFromFile Error when read image from file: optional.png',
    header('003').replace('INFO', 'SEVERE') + 'LoanAcctTask execute Loan status : Success',
    header('004') + 'ERROR is a configured message level', 'Exception UID: null', 'Exception UID: N/A', 'isError=false',
    header('005') + 'Payload: {"level":"ERROR","Exception UID":"value"}',
    header('006'), response('Pay')
  ].join('\n');
  const { flows: [flow], readLog } = await collect(log);
  assert.equal(flow.state, 'success');
  assert.deepEqual(flow.issues, []);
  assert.equal(await readLog(0, 0), log);
});

test('genuine logger failures and stack traces still link to their own source lines on a successful response', async () => {
  const severe = ms => header(ms).replace('INFO', 'SEVERE');
  const log = [
    header('001'), request('Pay'),
    severe('002') + 'Request failed',
    severe('003') + 'HTTP status: 503',
    severe('004') + 'java.net.SocketTimeoutException: read timeout',
    header('005').replace('INFO', 'ERROR') + 'Unavailable',
    header('006') + 'details', 'java.lang.IllegalStateException: rejected', '  at example.run(App.java:18)',
    header('007'), response('Pay')
  ].join('\n');
  const { flows: [flow] } = await collect(log);
  assert.equal(flow.state, 'error');
  assert.deepEqual(flow.issues.map(i => [i.code, i.refs[0].line]), [
    ['SEVERE', 3], ['SEVERE', 4], ['SocketTimeoutException', 5], ['ERROR', 6], ['IllegalStateException', 8]
  ]);
  assert.equal(flow.issues.at(-1).site, 'App.java:18');
});

test('a second inbound invocation on the same thread and same UID has separate calls, issues, settings and logs', async () => {
  const customer = [
    header('001') + 'Message received by Gateway:', request('GetCust'),
    header('010') + 'Message sent to Wallet:',
    'Request Message Business Info: Msg Code: BalanceInqRq, Request UID: child, Async UID: root',
    header('015') + 'Message received from Wallet:',
    'Response Message Business Info: Msg Code: BalanceInqRs, Request UID: child, Async UID: root, Status code: (33305)',
    header('020') + 'Response sent by Gateway', response('GetCust')
  ].join('\n') + '\n';
  const payment = [
    header('021') + 'Message received by Gateway:', request('PmtAdd'),
    header('022') + 'configuration Enable Promo: true',
    header('045') + 'Response sent by Gateway', response('PmtAdd')
  ].join('\n');
  const { flows, readLog } = await collect(customer + payment);
  assert.equal(flows.length, 2);
  const [pay, cust] = flows;
  assert.equal(cust.id, pay.id);
  assert.equal(cust.thread, pay.thread);
  assert.deepEqual(flows.map(f => [f.code, f.state, f.duration, f.integrations.length, f.issues.length]),
    [['PmtAddRs', 'success', 24, 1, 0], ['GetCustRs', 'error', 19, 2, 1]]);
  assert.equal(pay.events[1].name, 'Enable Promo');
  assert.equal(await readLog(0, 1), customer);
  assert.equal(await readLog(0, 0), payment);
  assert.equal(await readLog(0), null);
  assert.equal(await readLog(0, 2), null);
  assert.deepEqual(cust.logRanges[0].ranges, [{ line: 1, last: 8 }]);
  assert.deepEqual(pay.logRanges[0].ranges, [{ line: 9, last: 13 }]);
  const [aliases] = groupRequestAsync(flows, ['root']);
  assert.deepEqual(aliases.pairs.map(p => [p.index, p.id]), [[0, 'root'], [1, 'root']]);
});

test('interleaved workers with identical IDs keep distinct source records, including original whitespace and continuations', async () => {
  const first = header('001') + 'Message received by Gateway:\r\n' + request('GetCust') + '\r\n';
  const other = header('002', 'task-4') + 'Message received by Gateway:\r\n' + request('PmtAdd') + '\r\n';
  const debug = header('003') + '  details  \r\n    at service.call(مثال.java:8)\r\n\r\n';
  const endOther = header('004', 'task-4') + 'Response sent by Gateway\r\n' + response('PmtAdd') + '\r\n';
  const end = header('005') + 'Response sent by Gateway\r\n' + response('GetCust');
  const { flows, readLog } = await collect(first + other + debug + endOther + end);
  assert.deepEqual(flows.map(f => [f.thread, f.duration]), [['default task-4', 2], ['default task-37', 4]]);
  assert.equal(await readLog(0, 1), first + debug + end);
  assert.equal(await readLog(0, 0), other + endOther);
  assert.deepEqual(flows[1].logRanges[0].ranges, [{ line: 1, last: 2 }, { line: 5, last: 7 }, { line: 10, last: 11 }]);
  assert.deepEqual(flows[0].logRanges[0].ranges, [{ line: 3, last: 4 }, { line: 8, last: 9 }]);
});

test('unrelated thread IDs cannot supply request aliases or configuration', () => {
  const base = { source: 'one', time: 1, thread: 'one', line: 1, caller: 'Client', request: 'r', async: 'a', kind: 'request', code: 'PayRq' };
  const flows = groupEvents([base, { ...base, thread: 'two', kind: 'response', async: null, line: 2 },
    { ...base, kind: 'config', thread: 'three', line: 3, name: 'Mode' }]);
  assert.deepEqual(flows.map(f => [f.thread, f.id, f.events.length]), [['one', 'a', 1], ['two', 'r', 1]]);
});

test('duplicate input files retain their own line numbers and envelopes around the business markers', async () => {
  const log = [
    header('001') + '<Body><RqUID>root</RqUID><MsgCode>PayRq</MsgCode></Body>',
    header('002'), 'Message received by Gateway:', request('Pay'),
    header('003'), 'Response sent by Gateway', response('Pay'),
    header('004') + '<Body><RqUID>root</RqUID><MsgCode>PayRs</MsgCode></Body>'
  ].join('\n');
  const { flows, readLog } = await collect(log, 'prefix\n' + log, 'unrelated file');
  assert.equal(flows.length, 1);
  assert.deepEqual(flows[0].logRanges.map(f => f.ranges[0].line), [1, 2]);
  assert.equal(await readLog(0, 0), log);
  assert.equal(await readLog(1, 0), log);
  assert.equal(await readLog(2, 0), null);
});

test('a reused thread starts a fresh request even if the prior response is missing', async () => {
  const partial = [header('001'), request('GetCust'), header('002') + 'Timeout', '  at customer.java:14', ''].join('\n');
  const payment = [header('003'), request('Pay'), header('004'), response('Pay')].join('\n');
  const { flows, readLog } = await collect(partial + header('002', 'task-4') + 'diagnostics\n' + payment);
  assert.deepEqual(flows.map(f => [f.code, f.state]), [['PayRs', 'success'], ['GetCustRq', 'partial']]);
  assert.deepEqual(flows[1].logRanges[0].ranges, [{ line: 1, last: 4 }]);
  assert.equal(await readLog(0, 1), partial);
  assert.equal(await readLog(0, 0), payment);
});

test('a partial request keeps its final diagnostic lines through EOF, even across chunk boundaries', async () => {
  const prefix = header('000') + 'unrelated 中文\r';
  const start = header('001') + '\r\n' + request('Pay') + '\n';
  const other = header('002', 'task-4') + 'interleaved\n';
  const end = header('003') + 'timeout\r\n   at مثال.java:4\r';
  const blob = new Blob([prefix, start, other, end]);
  // Split both multibyte characters and CRLF pairs across chunks.
  const bytes = new Uint8Array(await blob.arrayBuffer());
  blob.stream = async function* () {
    for (let i = 0; i < bytes.length; i++) yield bytes.subarray(i, i + 1);
  };
  const { readLog, data } = await analyzeSources([blob], ['gateway.log']);
  assert.equal(await readLog(0, 0), start + end);
  assert.deepEqual(data.flows[0].logRanges[0].ranges, [{ line: 2, last: 3 }, { line: 5, last: 6 }]);
});

test('same-worker records outside a complete invocation stay out of the request log', async () => {
  const flow = [header('001'), request('Pay'), header('002') + 'debug', header('003'), response('Pay'), ''].join('\n');
  const { readLog } = await collect(header('000') + 'unrelated\n' + flow + header('004') + 'next job');
  assert.equal(await readLog(0, 0), flow);
});

test('issue sources point to the actual exception, UID marker or failed response in each file', async () => {
  const log = [
    header('001'), request('Pay'),
    header('002') + 'First failure', 'Exception UID: err1',
    header('003', 'task-2') + 'another worker',
    header('004') + 'Second failure', 'Exception UID: err2', 'service.PaymentException: rejected', '    at service.run(Pay.java:12)',
    header('005'), response('Pay').replace('(200)', '(401) Rejected')
  ].join('\n');
  const { flows, readLog } = await collect(log, 'prefix\n' + log);
  const [flow] = flows;
  assert.deepEqual(flow.issues.map(e => [e.code, ...e.refs.map(ref => ref.line)]), [
    ['Exception', 4, 5], ['PaymentException', 8, 9], ['PayRs', 11, 12]
  ]);
  const text = await readLog(1, 0);
  assert.ok(text.includes('service.PaymentException: rejected\n    at service.run(Pay.java:12)'));
  assert.ok(!text.includes('another worker'));
});

test('MCC requests preserve multiline XML and diagnostics across interleaved worker records', async () => {
  const entry = (ms, worker) => '17-Dec-2026 13:12:40.' + ms + ' INFO [' + worker + '] r1 ';
  const first = entry('001', 'worker') + '<Body>\n  <MsgCode>PayRq</MsgCode><RqUID>r1</RqUID>\n</Body>\n';
  const debug = entry('002', 'worker') + 'details\n';
  const other = entry('003', 'different') + 'unrelated\n';
  const end = entry('004', 'worker') + '<Body>\n  <MsgCode>PayRs</MsgCode><RqUID>r1</RqUID>\n</Body>\n';
  const { readLog } = await collect(first + debug + other + end + entry('005', 'worker') + 'next job');
  assert.equal(await readLog(0, 0), first + debug + end);
});

test('logs without business records retain every line and every selected file', async () => {
  const full = 'before\r\nline two\r中文\n\ntrailing\n';
  const { flows, readLog } = await collect(full, 'another file');
  assert.equal(flows.length, 0);
  assert.equal(await readLog(0), full);
  assert.equal(await readLog(1), 'another file');
  assert.equal(await readLog(2), null);
});

test('internal calls pair receiver, URL, business status and message by worker and request', async () => {
  const entry = (peer, target) => 'Message sent to ' + peer + ' URL: ' + target;
  const { flows } = await collect([
    header('001'), 'Message received by Gateway:', request('Pay'),
    header('002') + entry('Wallet', 'https://user:secret@wallet.example:8443/client?token=private#fragment'),
    header('003', 'task-8') + entry('Wallet', 'https://other.example/'),
    header('004'), 'Message sent to Wallet:',
    'Request Message Business Info: Msg Code: BalanceInqRq, Request UID: ch, Async UID: root',
    header('005') + '<Body><Receiver>GW_POS</Receiver><MsgCode>BalanceInqRq</MsgCode><RqUID>ch</RqUID></Body>',
    header('006'), 'Message received from Wallet',
    'Response Message Business Info: Msg Code: BalanceInqRs, Request UID: ch, Async UID: root, Status code: (33305) Inactive account  ',
    header('007'), 'Message sent to Wallet:',
    'Request Message Business Info: Msg Code: DebitRq, Request UID: ch2, Async UID: root',
    header('008'), 'Response sent by Gateway', response('Pay')
  ].join('\n'));
  const [, first, second] = flows[0].integrations;
  assert.equal(first.receiver, 'GW_POS');
  assert.equal(first.clientUrl, 'https://wallet.example:8443/client');
  assert.equal(first.messages[0].refs[0].urlLine, 4);
  assert.equal(first.status, '33305');
  assert.equal(first.statusMessage, 'Inactive account');
  assert.equal(second.statusMessage, undefined);
  assert.equal(second.clientUrl, undefined);
  assert.ok(!JSON.stringify(flows).includes('secret'));
});

test('a mismatched service or stale URL cannot attach to the next outbound message', async () => {
  for (const [peer, h] of [['Switch', header('003')], ['Wallet', header('004').replace('13:46:52', '13:47:22')]]) {
    const { flows } = await collect([header('002') + 'Message sent to ' + peer + ' URL: https://unused.example/',
      h, 'Message sent to Wallet:', request('Pay')].join('\n'));
    assert.equal(flows[0].integrations[0].clientUrl, undefined);
  }
});

test('metadata can fall back to matched payloads without replacing logged business values', async () => {
  const { flows } = await collect([
    header('001'), 'Message sent to Wallet:', request('Pay') + ' Payload: {"header":{"Receiver":"SVC1"}}',
    header('002'), 'Message received from Wallet', response('Pay') + ' null',
    '<Response><StatusCode>200</StatusCode><StatusDesc>Paid</StatusDesc></Response>'
  ].join('\n'));
  const [call] = flows[0].integrations;
  assert.equal(call.receiver, 'SVC1');
  assert.equal(call.status, '200');
  assert.equal(call.statusMessage, 'Paid');
});
