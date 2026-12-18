'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { groupEvents } = require('./flows');
const msg = (kind, time, extra = {}) => ({ kind, time, request: 'r1', async: 'a1', caller: 'Client', service: 'Gateway', code: 'P001', source: 'first.log', line: time, ...extra });
test('groups a completed flow without internal components', () => { const [f] = groupEvents([msg('request', 100), msg('response', 110, { status: '200' })]); assert.equal(f.id, 'a1'); assert.equal(f.hasAsync, true); assert.equal(f.code, 'P001'); assert.equal(f.state, 'success'); assert.equal(f.duration, 10); assert.equal(f.integrations.length, 1); });
test('includes internal components under the same Async UID', () => { const [f] = groupEvents([msg('request', 100), msg('request', 102, { request: 'r2', caller: 'Gateway', service: 'Switch' }), msg('response', 108, { request: 'r2', caller: 'Gateway', service: 'Switch', status: '200' }), msg('response', 110, { status: '200' })]); assert.equal(f.integrations.length, 2); assert.equal(f.state, 'success'); });
test('does not join distinct Async UIDs through a reused Request UID', () => { const flows = groupEvents([msg('request', 100), msg('request', 101, { async: 'a2' }), msg('response', 102, { async: null, status: '200' })]); assert.deepEqual(new Set(flows.map(f => f.id)), new Set(['a1', 'a2', 'r1'])); });
test('merges cross-file copies and reports unsuccessful response', () => { const request = msg('request', 100); const flows = groupEvents([request, { ...request, source: 'second.log', line: 7 }, msg('response', 110, { status: '500' })]); assert.equal(flows[0].events.length, 2); assert.equal(flows[0].events[0].refs.length, 2); assert.equal(flows[0].state, 'error'); });
test('keeps only unambiguous configuration links and does not make calls from them', () => { const [f] = groupEvents([msg('request', 100), msg('response', 110, { status: '200' }), { kind: 'config', time: 105, async: 'a1', name: 'Enable Promo', value: 'false', source: 'synthetic', line: 3 }]); assert.equal(f.integrations.length, 1); assert.equal(f.events.filter(e => e.kind === 'config').length, 1); const ambiguous = groupEvents([msg('request', 100), msg('request', 101, { async: 'a2' }), { kind: 'config', request: 'r1', time: 102, name: 'Flag', value: 'true' }]); assert.equal(ambiguous.flatMap(x => x.events).filter(e => e.kind === 'config').length, 0); });
test('extracts scalar configuration only with explicit identifiers', () => { const events = []; const stats = {}; const p = require('./parser').createParser(e => events.push(e), stats); const header = '[12/17/26 13:12:40:438 GMT+02:00] default task-16 Service FINE  '; p.consume(header + 'Async UID: a1 configuration Enable Promo: false, Retry Limit: 3', 1); p.consume(header + 'configuration Feature X: true', 2); p.consume(header + 'Async UID: a1 configuration Password: 1234', 3); p.finish(); assert.deepEqual(events.filter(e => e.kind === 'config').map(e => [e.name, e.value, e.async]), [['Enable Promo', 'false', 'a1'], ['Retry Limit', '3', 'a1']]); assert.equal(stats.unlinkedConfig, 1); });
test('extracts linked text and decimal configuration without truncating unsupported values', () => { const events = []; const stats = {}; const p = require('./parser').createParser(e => events.push(e), stats); const h = '[12/17/26 13:12:40:438 GMT+02:00] default task-16 Service FINE  '; p.consume(h + 'Async UID: a1 configuration Mode: strict, Threshold: 2.75, Label: "canary group", Endpoint: https://example.test', 1); p.consume(h + 'configuration Orphan: staging', 2); p.consume(h + 'Async UID: a1 configuration Password: abc', 3); p.finish(); assert.deepEqual(events.filter(e => e.kind === 'config').map(e => [e.name, e.value]), [['Mode', 'strict'], ['Threshold', '2.75'], ['Label', '"canary group"']]); assert.equal(stats.unlinkedConfig, 1); });test('infers recent same-thread configuration only while request is active', () => {
const events = [], stats = {}, p = require('./parser').createParser(e => events.push({...e, source:'test.log'}), stats);
const h = (time, thread='task-16') => `[12/17/26 ${time} GMT+02:00] default ${thread} Service FINE : `;
p.consume(h('13:12:40:000'), 1); p.consume('Message received by Gateway:', 2);
p.consume('Request Message Business Info: Msg Code: PmtAddRq, Request UID: r1', 2);
p.consume(h('13:12:41:000'), 3); p.consume('configuration Enable Promo: false', 3);
p.consume(h('13:12:42:000','task-17'), 4); p.consume('configuration Other: true', 4);
p.consume(h('13:13:42:000'), 5); p.consume('configuration Expired: true', 5);
p.consume(h('13:13:43:000'), 6); p.consume('Message sent by Gateway:', 7);
p.consume('Response Message Business Info: Msg Code: PmtAddRs, Request UID: r1, Status code: 200', 7);
p.consume(h('13:13:44:000'), 8); p.consume('configuration After: true', 8);
p.finish();
const configs = events.filter(e => e.kind === 'config');
assert.deepEqual(configs.map(e => [e.name,e.value,e.inferred,e.request]), [['Enable Promo','false',true,'r1']]);
assert.equal(stats.unlinkedConfig, 3);
assert.equal(groupEvents(events)[0].events.filter(e => e.kind === 'config').length, 1);
});
test('preserves any logged peer and labels only Wallet as Source of Fund', () => {
const events = [], p = require('./parser').createParser(e => events.push(e), {});
const h = '[12/17/26 13:12:40:000 GMT+02:00] default task-16 Service FINE : ';
['Wallet','SOF','Fraud Engine','WalletWebServiceClientConnector','Fraud.Engine_Client','WalletFraud'].forEach((peer, i) => {
p.consume(h, i*3+1); p.consume('Message sent to ' + peer + ':', i*3+2);
p.consume('Request Message Business Info: Msg Code: CheckRq, Request UID: r' + i + ', Async UID: root', i*3+3);
});
p.finish();
assert.deepEqual(events.map(e => [e.service,e.routeLine]), [['Wallet (Source of Fund)',2],['SOF',5],['Fraud Engine',8],['WalletWebServiceClientConnector (Source of Fund)',11],['Fraud.Engine_Client',14],['WalletFraud',17]]);
});
test('keeps repeated calls to one component distinct by Request UID', () => {
  const flow = groupEvents([
    msg('request', 100),
    msg('request', 102, { request: 'r2', caller: 'Gateway', service: 'Wallet (Source of Fund)', code: 'DebitAddRq' }),
    msg('request', 104, { request: 'r3', caller: 'Gateway', service: 'Wallet (Source of Fund)', code: 'DebitAddRq' }),
    msg('request', 106, { request: 'r4', caller: 'Gateway', service: 'Switch', code: 'PmtAdvRq' })
  ])[0];
  assert.deepEqual(flow.integrations.map(c => c.request), ['r1', 'r2', 'r3', 'r4']);
  assert.deepEqual(flow.integrations.map(c => c.service), ['Gateway', 'Wallet (Source of Fund)', 'Wallet (Source of Fund)', 'Switch']);
});
test('links a logged debit skip as an inferred decision, not a call', () => {
  const events = [], p = require('./parser').createParser(e => events.push(e), {});
  const h = t => `[12/17/26 13:12:${t} GMT+02:00] default task-16  Service FINE `;
  p.consume(h('40:000'), 1); p.consume('Message received by Gateway:', 2);
  p.consume('Request Message Business Info: Msg Code: PmtAddRq, Request UID: r1, Async UID: a1', 3);
  p.consume(h('40:100') + 'CoreBankingService createDummyDebitResponse Will Skip DebitAddRq as enforced by Dummy Debit Rule', 4);
  p.consume(h('40:200'), 5); p.consume('Message sent to Switch:', 6);
  p.consume('Request Message Business Info: Msg Code: PmtAdvRq, Request UID: r2, Async UID: a1', 7);
  p.consume(h('41:000'), 8); p.consume('Message sent by Gateway:', 9);
  p.consume('Response Message Business Info: Msg Code: PmtAddRs, Request UID: r1, Async UID: a1, Status code: 200', 10);
  p.consume(h('41:100') + 'Will Skip DebitAddRq as enforced by Dummy Debit Rule', 11); p.finish();
  const decisions = events.filter(e => e.kind === 'decision');
  assert.equal(decisions.length, 1); assert.equal(decisions[0].request, 'r1'); assert.equal(decisions[0].inferred, true); assert.equal(decisions[0].line, 4);
  const flow = groupEvents(events)[0];
  assert.equal(flow.integrations.length, 2); assert.equal(flow.events.filter(e => e.kind === 'decision').length, 1);
});
test("extracts linked observed context without private fields", () => { const events = [], stats = {}; const p = require("./parser").createParser(e => events.push(e), stats); const h = (t, thread = "task-16") => `[12/17/26 13:12:${t} GMT+02:00] default ${thread}  Service FINE : `; p.consume(h("40:000") + "Message received by Gateway:", 1); p.consume("Request Message Business Info: Msg Code: PmtAddRq, Request UID: r1, Async UID: a1", 2); p.consume(h("40:100") + "CardValidationTask bankAccountTypeCode=SDA", 3); p.consume(h("40:200") + "Source Retrieve for BTC: 5859 and AccountType: SDA Bank SOF Code: CashAcceptanceSOF", 4); p.consume(h("40:300") + "VelocityControlInputData -->ChannelCode: MF_MOB AccountTypeCode: SPCS BillTypeCode: null CIF: private", 5); p.consume(h("40:400", "task-17") + "VelocityControlInputData -->ChannelCode: OTHER", 6); p.finish(); const c = events.filter(e => e.category === "Observed context"); assert.deepEqual(c.map(e => [e.name, e.value]), [["Bank account type code","SDA"],["BTC (source retrieval)","5859"],["AccountType (source retrieval)","SDA"],["Bank SOF Code","CashAcceptanceSOF"],["Channel code","MF_MOB"],["AccountTypeCode (velocity)","SPCS"]]); assert.ok(c.every(e => e.inferred && e.async === "a1")); assert.ok(!JSON.stringify(c).includes("private")); assert.equal(stats.unlinkedConfig, 1); });

test('retains recognized configuration context without arbitrary URL secrets', () => {
const events = [], stats = {}; const p = require('./parser').createParser(e => events.push(e), stats);
const h = '[12/17/26 13:12:40:438 GMT+02:00] default task-16 Service FINE  ';
p.consume(h + 'Async UID: a1 execute FraudEngine Configuration : [URL=http://example.test:8712/fraud/predict, ConnectionMode=ASYNC]', 1);
p.consume(h + 'Async UID: a1 Case BillType with AcctType BNPL configuration Enable Promo: false', 2);
p.consume(h + 'Async UID: a1 execute FraudEngine Configuration : [URL=http://user:secret@example.test/fraud/predict?token=secret, Mode=SYNC]', 3);
p.finish();
const mode = events.find(e => e.name === 'ConnectionMode');
assert.equal(mode.description, 'execute FraudEngine Configuration'); assert.equal(mode.component, 'FraudEngine'); assert.equal(mode.endpoint, 'http://example.test:8712/fraud/predict');
assert.equal(events.find(e => e.name === 'Enable Promo').description, 'Case BillType with AcctType BNPL configuration');
assert.equal(events.find(e => e.name === 'Mode').endpoint, null);
});
test('next configuration call requires same source, thread and Async UID and is sequence only', () => {
const sandbox = {}; require('node:vm').runInNewContext(require('node:fs').readFileSync('diagram.js', 'utf8'), sandbox);
const e = { thread: 't', async: 'a', time: 100, refs: [{ source: 's' }] };
const call = { kind: 'request', caller: 'Gateway', service: 'Wallet (Source of Fund)', thread: 't', async: 'a', time: 200, refs: [{ source: 's' }] };
assert.match(sandbox.nextConfigCall(e, { events: [call] }), /Wallet.*sequence only/);
assert.equal(sandbox.nextConfigCall(e, { events: [{ ...call, thread: 'other' }] }), 'Unknown');
assert.equal(sandbox.nextConfigCall(e, { events: [call, { ...call, service: 'Other' }] }), 'Unknown');
assert.equal(sandbox.nextConfigCall(e, { events: [{ ...call, refs: [{ source: 'other' }] }] }), 'Unknown');
});
