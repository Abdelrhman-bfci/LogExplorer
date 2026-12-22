'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requestMetrics, formatLatency, formatTick, axisScale, latencyTrend } = require('./metrics');

const request = code => ({ kind: 'request', code });
const response = (code, status = '200') => ({ kind: 'response', code, status });
const call = (caller, service, code, duration, options = {}) => ({
  caller, service, code, duration,
  status: options.status || '200',
  clientUrl: options.clientUrl,
  messages: [request(code), response(options.responseCode || code.replace(/Rq$/, 'Rs'), options.status)]
});
const flow = (...integrations) => ({ integrations });

test('averages only inbound Client and MCC requests, excluding every downstream endpoint', () => {
  const flows = [
    flow(call('Client', 'Gateway', 'PmtHistoryRq', 800), call('Gateway', 'Wallet', 'GetTrxRq', 300, { clientUrl: 'http://sof-jboss:8080/CoreServices/SOFBusinessFacadeService' })),
    flow(call('Client', 'Gateway', 'PmtHistoryRq', 1000), call('Gateway', 'Wallet', 'GetTrxRq', 500, { clientUrl: 'http://sof-jboss:8080/CoreServices/SOFBusinessFacadeService?x=1' })),
    flow(call('MCC', 'Gateway', 'PmtHistoryRq', 1200))
  ];
  const { rows, totals } = requestMetrics(flows);
  assert.deepEqual(rows.map(row => [row.label, row.samples, row.average]), [
    ['PmtHistoryRq', 3, 1000]
  ]);
  assert.equal(totals.calls, 3);
  assert.equal(totals.measured, 3);
  assert.equal(totals.average, 1000);
  assert.equal(totals.slowest.label, 'PmtHistoryRq');
});

test('sorts the slowest average first and keeps the sample count with it', () => {
  const flows = [
    flow(call('Client', 'Gateway', 'FastRq', 40)),
    flow(call('Client', 'Gateway', 'SlowRq', 9000)),
    flow(call('Client', 'Gateway', 'MidRq', 500), call('Client', 'Gateway', 'MidRq', 700))
  ];
  const { rows } = requestMetrics(flows);
  assert.deepEqual(rows.map(row => [row.label, row.average, row.samples]), [
    ['SlowRq', 9000, 1], ['MidRq', 600, 2], ['FastRq', 40, 1]
  ]);
});

test('leaves calls without a response out of the average and counts them', () => {
  const flows = [
    flow(call('Client', 'Gateway', 'BillInqRq', 200), { caller: 'Client', service: 'Gateway', code: 'BillInqRq', duration: null, messages: [request('BillInqRq')] }),
    flow({ caller: 'Gateway', service: 'Switch', code: 'PmtAdvRq', duration: null, messages: [request('PmtAdvRq')], clientUrl: 'http://10.100.4.100:8313/EBPPRequest' })
  ];
  const { rows, totals } = requestMetrics(flows);
  assert.deepEqual(rows.map(row => [row.label, row.samples, row.average]), [['BillInqRq', 1, 200]]);
  assert.equal(totals.unmeasured, 1);
  assert.equal(totals.unmeasuredGroups, 0);
});

test('counts non-200 responses per group', () => {
  const flows = [
    flow(call('Client', 'Gateway', 'GetCustRq', 100, { status: '500' }), call('Client', 'Gateway', 'GetCustRq', 300))
  ];
  const { rows, totals } = requestMetrics(flows);
  assert.equal(rows[0].errors, 1);
  assert.equal(rows[0].average, 200);
  assert.equal(totals.errors, 1);
});

test('handles no flows and a single measured request', () => {
  const none = requestMetrics([]);
  assert.deepEqual(none.rows, []);
  assert.equal(none.totals.average, null);
  assert.equal(none.totals.slowest, null);
  const one = requestMetrics([flow(call('Client', 'Gateway', 'BalanceInqRq', 80))]);
  assert.equal(one.rows.length, 1);
  assert.equal(one.rows[0].average, 80);
  assert.equal(axisScale(one.rows[0].average).maximum, 80);
});

test('formats milliseconds, seconds and minutes without false precision', () => {
  assert.equal(formatLatency(0), '0 ms');
  assert.equal(formatLatency(348), '348 ms');
  assert.equal(formatLatency(999), '999 ms');
  assert.equal(formatLatency(1000), '1.00 s');
  assert.equal(formatLatency(1507), '1.51 s');
  assert.equal(formatLatency(15920), '15.9 s');
  assert.equal(formatLatency(60000), '1 min');
  assert.equal(formatLatency(74351), '1 min 14 s');
  assert.equal(formatLatency(null), '—');
  assert.equal(formatTick(0), '0');
  assert.equal(formatTick(250), '250 ms');
  assert.equal(formatTick(25000), '25 s');
});

test('rounds the axis above the slowest average', () => {
  assert.deepEqual(axisScale(24164), { maximum: 25000, ticks: [0, 5000, 10000, 15000, 20000, 25000] });
  assert.deepEqual(axisScale(77), { maximum: 80, ticks: [0, 20, 40, 60, 80] });
  assert.deepEqual(axisScale(0), { maximum: 1, ticks: [0, 1] });
});

test('excludes internal calls even with the same code, and ignores response-only messages', () => {
  const result = requestMetrics([
    flow(call('Client', 'Gateway', 'FindRq', 200), call('Gateway', 'Wallet', 'FindRq', 5000, { status: '500' })),
    flow({ caller: 'Client', messages: [response('OtherRs')], duration: null }),
    flow({ caller: 'Client', messages: [request('PartialRq')], duration: null, status: '500' })
  ]);
  assert.equal(result.totals.calls, 2);
  assert.equal(result.totals.unmeasuredGroups, 1);
  assert.equal(result.totals.errors, 0);
  assert.equal(result.totals.peak, 200);
  assert.deepEqual(result.rows[0].records.map(record => record.index), [0]);
});

test('P95 uses the nearest rank on requests, weighting observations instead of group averages', () => {
  const flows = Array.from({ length: 20 }, (_, i) =>
    flow(call('Client', 'Gateway', i ? 'PayRq' : 'TestRq', i + 1)));
  const { totals } = requestMetrics(flows);
  assert.equal(totals.p95, 19);
  assert.equal(totals.median, 11);
  assert.deepEqual(axisScale(1).ticks, [0, 1]);
  assert.equal(formatLatency(119999), '2 min');
});

test('trend buckets preserve gaps and timestamps, including zero, and handle unknown statuses', () => {
  const trend = latencyTrend([{ time: 0, duration: 0, status: 200 }, { time: 5000, duration: 10, status: '500' },
    { time: 5000, duration: 100 }, { time: null, duration: 300 }]);
  assert.equal(trend[0].average, 0);
  assert.equal(trend[0].errors, 0);
  assert.equal(trend[1].average, null);
  assert.equal(trend.at(-1).samples, 2);
  assert.equal(trend.at(-1).known, 1);
  assert.equal(trend.at(-1).errors, 1);
  assert.equal(trend.at(-1).p95, 100);
});
