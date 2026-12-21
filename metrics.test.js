'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requestMetrics, formatLatency, formatTick, axisScale, endpointPath } = require('./metrics');

const request = code => ({ kind: 'request', code });
const response = (code, status = '200') => ({ kind: 'response', code, status });
const call = (caller, service, code, duration, options = {}) => ({
  caller, service, code, duration,
  status: options.status || '200',
  clientUrl: options.clientUrl,
  messages: [request(code), response(options.responseCode || code.replace(/Rq$/, 'Rs'), options.status)]
});
const flow = (...integrations) => ({ integrations });

test('averages inbound requests by message code and endpoints by client URL path', () => {
  const flows = [
    flow(call('Client', 'Gateway', 'PmtHistoryRq', 800), call('Gateway', 'Wallet', 'GetTrxRq', 300, { clientUrl: 'http://sof-jboss:8080/CoreServices/SOFBusinessFacadeService' })),
    flow(call('Client', 'Gateway', 'PmtHistoryRq', 1000), call('Gateway', 'Wallet', 'GetTrxRq', 500, { clientUrl: 'http://sof-jboss:8080/CoreServices/SOFBusinessFacadeService?x=1' })),
    flow(call('MCC', 'Gateway', 'PmtHistoryRq', 1200))
  ];
  const { rows, totals } = requestMetrics(flows);
  assert.deepEqual(rows.map(row => [row.kind, row.label, row.samples, row.average]), [
    ['request', 'PmtHistoryRq', 3, 1000],
    ['endpoint', '/CoreServices/SOFBusinessFacadeService', 2, 400]
  ]);
  assert.equal(totals.calls, 5);
  assert.equal(totals.measured, 5);
  assert.equal(totals.average, 760);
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
  assert.equal(totals.unmeasured, 2);
  assert.equal(totals.unmeasuredGroups, 1);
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

test('reads the path from a logged client URL and ignores credentials', () => {
  assert.equal(endpointPath('http://user:pass@host:8080/a/b?c=1#d'), '/a/b');
  assert.equal(endpointPath('http://10.100.4.100:8313/EBPPRequest'), '/EBPPRequest');
  assert.equal(endpointPath('http://host:8080/'), 'host:8080');
  assert.equal(endpointPath(null), null);
  assert.equal(endpointPath('not a url'), null);
});
