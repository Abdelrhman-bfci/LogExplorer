'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { logHeader } = require('./parser');
const telemetry = require('./telemetry');
const { analyzeSources } = require('./source-log');
const { buildClassTrace } = require('./class-trace');
const { requestMetrics } = require('./metrics');
const first = '0123456789abcdef0123456789abcdef';
const second = 'efffffff0123456789abcdef01234567';
const main = '1234567890abcdef', child = 'a123456789abcdef';
function header(ms, trace, span, worker = 'task-1', level = 'FINE') {
  return '[12/17/26 14:00:00:' + String(ms).padStart(3, '0') + ' GMT+02:00] ' + worker +
    '  [trace_id=' + trace + ' span_id=' + span + '] Service ' + level + ' ';
}
function msg(request, ms, trace, span, worker, ids = true) {
  return header(ms, trace, span, worker, 'INFO') + '\nMessage ' + (request ? 'received by' : 'sent by') + ' Gateway:\n' +
    (request ? 'Request' : 'Response') + ' Message Business Info: Msg Code: Test' + (request ? 'Rq' : 'Rs') +
    (ids ? ', Request UID: r, Async UID: a' : '') + (request ? '' : ', Status code: (200) OK') + '\n';
}
const analyze = (...texts) => analyzeSources(texts.map(t => new Blob([t])), texts.map((_, i) => 'service-' + i + '.log'));

test('extracts common MDC spellings, a parent and an upstream W3C parent without inventing a local span', () => {
  for (const text of ['traceId=' + first + ' spanId=' + main, 'Trace ID: ' + first.toUpperCase() + ', Span ID: ' + main,
    '[trace.id=' + first + ',span.id=' + main + ']', 'trace_id=' + first + ' span_id=' + main]) {
    assert.deepEqual(telemetry.prefix(text).ids, { traceId: first, spanId: main });
  }
  assert.deepEqual(telemetry.prefix('traceparent: 00-' + first + '-' + main + '-01').ids, { traceId: first, parentSpanId: main });
  assert.deepEqual(telemetry.prefix('traceId=' + first + ' spanId=' + child + ' parentSpanId=' + main).ids,
    { traceId: first, spanId: child, parentSpanId: main });
  assert.equal(telemetry.prefix('trace_id=' + '0'.repeat(32) + ' span_id=0000000000000000'), null);
  assert.equal(telemetry.prefix('traceId=' + first + '1 spanId=not-an-id'), null);
  assert.equal(telemetry.prefix('traceparent=00-' + first + '-0000000000000000-01'), null);
  assert.equal(telemetry.prefix('Body: {"trace_id":"' + first + '"}'), null);
  assert.equal(telemetry.prefix('Payload: <Request trace_id="' + first + '"/>'), null);
});

test('groups matching records across files and workers with physical source numbers, without conflating shared span IDs', async () => {
  const a = msg(true, 1, first, main);
  const other = msg(true, 2, second, main);
  const linked = header(3, first, child, 'task-2') + 'parent_span_id=' + main + ' background work\r\n  details\r\n';
  const b = msg(false, 4, first, main);
  const otherEnd = msg(false, 5, second, main);
  const remote = header(6, first, child, 'task-3', 'SEVERE') + 'failure\nexample.RemoteException: failed\n at example.Api.run(Api.java:8)';
  const { data, readLog } = await analyze(a + other + linked + b + otherEnd, remote);
  assert.equal(data.traces.length, 2);
  assert.equal(data.spans.length, 3);
  const trace = data.traces.find(t => t.id === first);
  assert.deepEqual(trace.threads, ['task-1', 'task-2', 'task-3']);
  assert.deepEqual(trace.spanIds, [main, child]);
  assert.equal(trace.issues.length, 1);
  assert.equal(trace.issues[0].thread, 'task-3');
  assert.equal(trace.issues[0].spanId, child);
  assert.equal(trace.state, 'error');
  assert.equal(await readLog(0, trace.logIndex), a + linked + b);
  assert.equal(await readLog(1, trace.logIndex), remote);
  const span = data.spans.find(s => s.id === child);
  assert.equal(await readLog(0, span.logIndex), linked);
  assert.equal(await readLog(1, span.logIndex), remote);
  assert.equal(span.records[0].parentSpanId, main);
  const root = data.spans.find(s => s.id === main && s.traceId === first);
  assert.equal(await readLog(0, root.logIndex), a + b);
  assert.equal(await readLog(1, root.logIndex), null);
  const threadFlow = data.flows.findIndex(f => f.traceId === first && f.thread === 'task-1');
  assert.equal(await readLog(0, threadFlow), a + b);
  assert.equal(requestMetrics(data.flows).totals.measured, 2);
  const steps = buildClassTrace(trace, trace.logRanges[0], await readLog(0, trace.logIndex));
  assert.deepEqual(steps.map(s => s.thread), ['task-1', 'task-2', 'task-1']);
});

test('a request can continue on another worker in one span without a business UID', async () => {
  const { data } = await analyze(msg(true, 10, first, main, 'one', false) + msg(false, 50, first, main, 'two', false));
  assert.equal(data.flows.length, 2);
  const [trace] = data.traces;
  assert.deepEqual(trace.threads, ['one', 'two']);
  assert.equal(trace.integrations.length, 1);
  assert.equal(trace.integrations[0].duration, 40);
  assert.equal(trace.integrations[0].request, undefined);
  assert.equal(trace.state, 'success');
});

test('indexes structured logs without business events and excludes unrelated JSON records', async () => {
  const json = JSON.stringify({ timestamp: '2026-12-17T12:00:00Z', logger: 'a.b.Controller', level: 'INFO',
    thread: 'worker-1', message: 'start', mdc: { traceId: first, spanId: main } });
  const noise = JSON.stringify({ timestamp: '2026-12-17T12:00:01Z', level: 'INFO', message: 'unrelated' });
  const next = JSON.stringify({ timeUnixNano: '1797508802000000000', severityText: 'INFO', body: { stringValue: 'end' },
    attributes: { 'thread.name': 'worker-2' }, trace_id: first, span_id: child, parent_span_id: main });
  const { data, readLog } = await analyze([json, noise, next].join('\n'));
  assert.equal(data.traces.length, 1);
  assert.equal(data.traces[0].integrations.length, 0);
  assert.equal(data.traces[0].state, 'partial');
  assert.equal(data.spans.length, 2);
  assert.equal(await readLog(0, data.traces[0].logIndex), json + '\n' + next);
  assert.equal(data.traces[0].records[0].component, 'Controller');
  assert.equal(logHeader(next).trace.parentSpanId, main);
});

test('links trace-tagged settings without guessing a UID, and keeps payload fields private', async () => {
  const log = msg(true, 10, first, main) + header(20, second, main) + 'configuration Mode=ASYNC\n' +
    header(25, first, main) + 'Payload: {"trace_id":"' + second + '","span_id":"' + child + '","private":"not-indexed"}\n' +
    msg(false, 45, first, main);
  const { data, readLog } = await analyze(log);
  const trace = data.traces.find(t => t.traceId === second);
  assert.equal(trace.events[0].kind, 'config');
  assert.equal(trace.events[0].request, undefined);
  assert.equal(trace.events[0].async, undefined);
  assert.equal(data.spans.length, 2);
  assert.doesNotMatch(JSON.stringify(data), /not-indexed/);
  assert.doesNotMatch(await readLog(0, data.traces.find(t => t.traceId === first).logIndex), /Mode=ASYNC/);
});

test('tagged ISO and plain logfmt records do not inherit trace IDs from adjacent records', async () => {
  const a = '2026-12-17T12:00:00Z INFO [worker] traceId=' + first + ' spanId=' + main + ' start\n';
  const b = '2026-12-17T12:00:01Z INFO [worker] unrelated\n';
  const c = 'level=INFO trace_id=' + second + ' span_id=' + child + ' msg=work';
  const { data, readLog } = await analyze(a + b + c);
  assert.equal(data.traces.length, 2);
  assert.equal(await readLog(0, data.traces.find(t => t.traceId === first).logIndex), a);
  assert.equal(await readLog(0, data.traces.find(t => t.traceId === second).logIndex), c);
});

test('standalone context records and JSON lines without timestamps remain separate', async () => {
  const a = 'trace_id=' + first + ' span_id=' + main + ' msg=start\n';
  const b = 'INFO [other] traceId=' + second + ' spanId=' + child + ' event\n';
  const c = JSON.stringify({ message: 'next', traceId: first, spanId: child }) + '\n';
  const d = JSON.stringify({ message: 'unrelated' }) + '\n';
  const { data, readLog } = await analyze(a + b + c + d);
  assert.equal(data.traces.length, 2);
  assert.equal(data.flows.length, 0);
  assert.equal(data.spans.length, 3);
  assert.equal(await readLog(0, data.traces.find(t => t.id === first).logIndex), a + c);
  const other = data.traces.find(t => t.id === second);
  assert.equal(other.thread, 'other');
  assert.equal(await readLog(0, other.logIndex), b);
  assert.equal(requestMetrics(data.flows).totals.measured, 0);
});

test('MCC keeps XML and business UID when the span changes before the response', async () => {
  const mcc = (ms, code, span) => '17-Dec-2026 13:12:40.' + ms + ' INFO [worker] r1 [trace_id=' + first +
    ',span_id=' + span + '] <Body>\n  <MsgCode>' + code + '</MsgCode><RqUID>r1</RqUID><StatusCode>200</StatusCode>\n</Body>\n';
  const a = mcc('001', 'PayRq', main);
  const b = mcc('012', 'PayRs', child);
  const { data, readLog, bodies } = await analyze(a + b);
  assert.equal(data.flows.length, 1);
  assert.equal(data.flows[0].integrations[0].duration, 11);
  assert.equal(data.traces[0].integrations[0].duration, 11);
  assert.equal(data.traces[0].integrations[0].caller, 'MCC');
  assert.equal(bodies.size, 2);
  assert.equal(await readLog(0, data.spans.find(s => s.spanId === main).logIndex), a);
  assert.equal(await readLog(0, data.spans.find(s => s.spanId === child).logIndex), b);
});

test('JSON payload on the line after a business record cannot override the logger context', async () => {
  const payload = JSON.stringify({ traceId: second, spanId: child, message: 'private payload' });
  const { data, bodies } = await analyze(msg(true, 10, first, main) + payload);
  assert.deepEqual(data.traces.map(t => t.traceId), [first]);
  assert.deepEqual(data.spans.map(s => s.spanId), [main]);
  assert.equal(bodies.get(data.traces[0].events[0].payload.id), payload);
  assert.doesNotMatch(JSON.stringify(data), /private payload/);
});

test('two invocations with a reused UID in separate spans retain distinct timings', async () => {
  const log = msg(true, 10, first, main) + msg(false, 20, first, main) +
    msg(true, 35, first, child) + msg(false, 50, first, child);
  const { data } = await analyze(log);
  assert.equal(data.flows.length, 2);
  assert.deepEqual(data.traces[0].integrations.map(c => c.duration), [10, 15]);
  assert.equal(requestMetrics(data.flows).totals.measured, 2);
});

test('separate MDC after a JBoss header retains the worker and W3C parent', async () => {
  const line = '[12/17/26 14:00:00:001 GMT+02:00] default task-2  Service INFO\n' +
    'traceparent=00-' + first + '-' + main + '-01 span_id=' + child + '\n  work';
  const { data, readLog } = await analyze(line);
  const [span] = data.spans;
  assert.equal(span.spanId, child);
  assert.equal(span.thread, 'default task-2');
  assert.equal(span.records[0].parentSpanId, main);
  assert.equal(await readLog(0, span.logIndex), line);
});

test('interleaved diagnostics on one worker follow the active request for their trace', async () => {
  const a = msg(true, 10, first, main);
  const b = msg(true, 11, second, child);
  const noteA = header(12, first, main) + 'diagnostic for A\n';
  const noteB = header(13, second, child) + 'diagnostic for B\n';
  const endA = msg(false, 14, first, main);
  const endB = msg(false, 15, second, child);
  const { data, readLog } = await analyze(a + b + noteA + noteB + endA + endB);
  assert.equal(await readLog(0, data.flows.findIndex(f => f.traceId === first)), a + noteA + endA);
  assert.equal(await readLog(0, data.flows.findIndex(f => f.traceId === second)), b + noteB + endB);
});
