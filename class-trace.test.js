'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeSources } = require('./source-log');
const { buildClassTrace } = require('./class-trace');

const header = (name, thread = 'task-2') => '[12/17/26 13:46:52:001 GMT+02:00] default ' + thread + '  ' + name + ' INFO ' + name + ' ';
const start = header('GatewayFacade') + 'process Message received by Gateway:\nRequest Message Business Info: Msg Code: PayRq, Request UID: root, Async UID: root';
const end = header('GatewayFacade') + 'finish Response sent by Gateway\nResponse Message Business Info: Msg Code: PayRs, Request UID: root, Async UID: root, Status code: (200)';

async function collect(...texts) {
  const sources = texts.map((_, i) => 'source-' + i);
  const { data, readLog } = await analyzeSources(texts.map(text => new Blob([text])), sources);
  return async (code, i = 0) => {
    const index = data.flows.findIndex(flow => flow.code === code);
    const flow = data.flows[index];
    const file = flow.logRanges.find(f => f.source === sources[i]);
    return buildClassTrace(flow, file, await readLog(i, index));
  };
}

test('preserves adjacent records, return visits, class-local evidence and original source numbers', async () => {
  const lines = [
    start,
    header('ValidateTask') + 'execute Input: {', '  "key": 1234567890123456789', '}',
    header('Other', 'task-3') + 'execute config Timeout=999',
    header('ValidateTask') + 'resolve configuration Timeout=90',
    header('ValidateTask') + 'resolve Output: <Status>OK</Status>',
    header('LookupService') + 'find working',
    header('ValidateTask') + 'finish done',
    end, start.replace('PayRq', 'OtherRq'), end.replace('PayRs', 'OtherRs')
  ];
  const trace = await collect(lines.join('\n'));
  const steps = await trace('PayRs');
  assert.deepEqual(steps.map(s => s.name), ['GatewayFacade', 'ValidateTask', 'LookupService', 'ValidateTask', 'GatewayFacade']);
  const task = steps[1];
  assert.deepEqual(task.methods, ['execute', 'resolve']);
  assert.deepEqual(task.records.map(r => r.line), [3, 7, 8]);
  assert.equal(task.input[0].raw, '{\n  "key": 1234567890123456789\n}');
  assert.equal(task.input[0].format, 'JSON');
  assert.equal(task.output[0].raw, '<Status>OK</Status>');
  assert.deepEqual(task.config.map(c => [c.name, c.raw, c.line]), [['Timeout', '90', 7]]);
  assert.deepEqual(steps[3].config, []);
  assert.deepEqual(steps[3].input, []);
  assert.deepEqual(steps[3].output, []);
  assert.equal(steps[0].input[0].label, 'PayRq');
  assert.equal(steps.at(-1).output[0].label, 'PayRs');
  assert.equal(steps.at(-1).records.at(-1).lines.at(-1).line, 12);
});

test('keeps explicit task dispatches and separate values within one class header', async () => {
  const trace = await collect([
    start, header('CompositeNode') + 'execute Executing Task PrepareInputTask',
    header('CompositeNode') + 'execute Executing decision NextAction',
    header('com.example.CardTask') + 'execute Input:', '<Body>', '  <Item>OK</Item>', '</Body>',
    'Output: {"success":true}', 'Result: done', end
  ].join('\n'));
  const steps = await trace('PayRs');
  assert.deepEqual(steps.slice(1, 3).map(s => s.activity), ['PrepareInputTask', 'NextAction']);
  assert.equal(steps[3].name, 'com.example.CardTask');
  assert.equal(steps[3].input[0].raw, '<Body>\n  <Item>OK</Item>\n</Body>');
  assert.deepEqual(steps[3].output.map(x => x.raw), ['{"success":true}', 'done']);
});

test('assigns outbound and inbound documents to the logger that actually recorded them', async () => {
  const trace = await collect([
    start,
    header('WalletClient') + 'invoke Message sent to Wallet:',
    'Request Message Business Info: Msg Code: DebitRq, Request UID: child, Async UID: root',
    header('SOAPHandler') + '- Message sent to Wallet: <Body><MsgCode>DebitRq</MsgCode><RqUID>child</RqUID></Body>',
    header('SOAPHandler') + '- Message received from Wallet: <Body><MsgCode>DebitRs</MsgCode><RqUID>child</RqUID></Body>',
    header('WalletClient') + 'invoke Message received from Wallet:',
    'Response Message Business Info: Msg Code: DebitRs, Request UID: child, Async UID: root, Status code: (501)',
    end
  ].join('\n'));
  const steps = await trace('PayRs');
  assert.equal(steps[1].output[0].format, 'Text');
  assert.match(steps[2].output[0].raw, /DebitRq/);
  assert.match(steps[2].input[0].raw, /DebitRs/);
  assert.equal(steps[3].issues[0].status, '501');
  assert.equal(steps[2].issues.length, 0);
});

test('duplicate logs and partial requests keep their own diagnostics and line positions', async () => {
  const text = [start, header('FailedTask') + 'execute failed', 'com.example.CustomException: failure', '    at example.run(Task.java:9)'].join('\n');
  const trace = await collect(text, 'prefix\n' + text);
  const first = await trace('PayRq');
  const second = await trace('PayRq', 1);
  assert.equal(first.at(-1).line, 3);
  assert.equal(second.at(-1).line, 4);
  assert.equal(second.at(-1).issues[0].code, 'CustomException');
  assert.equal(second.at(-1).records[0].lines.at(-1).line, 6);
});

test('does not invent a class when the component log only has XML', async () => {
  const trace = await collect('17-Dec-2026 13:12:40.123 INFO [worker] r1 <Body><MsgCode>PayRq</MsgCode><RqUID>r1</RqUID></Body>');
  const [step] = await trace('PayRq');
  assert.equal(step.name, undefined);
  assert.equal(step.input[0].format, 'XML');
});
