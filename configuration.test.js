'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeSources } = require('./source-log');
const { createParser } = require('./parser');

function header(message, logger = 'GatewayFacade', worker = '16') {
  return '[12/17/26 13:12:40:438 GMT+02:00] default task-' + worker + '  ' +
    logger + ' FINE ' + logger + ' ' + message;
}
const start = [
  header('process Message received by Gateway:'),
  'Request Message Business Info: Msg Code: PmtAddRq, Request UID: r1, Async UID: a1'
];
const end = [
  header('process Message sent by Gateway:'),
  'Response Message Business Info: Msg Code: PmtAddRs, Request UID: r1, Async UID: a1, Status code: 200'
];

function settings(lines) {
  const events = [];
  const parser = createParser(event => events.push(event), { unlinked: 0 });
  lines.forEach((line, i) => parser.consume(line, i + 1));
  parser.finish();
  return events.filter(e => e.kind === 'config');
}

test('links connector settings to the active request on the correct worker and preserves physical lines', async () => {
  const timeout = 'configureTimeoutsWithConfig Using pre-resolved timeouts: CONN_TIMEOUT = 250ms, READ_TIMEOUT = 3 s';
  const lines = [...start,
    header(timeout, 'WalletConnector', '17'),
    header(timeout, 'SwitchConnector'),
    header('sendMessageWithConfig maxRetrials : 3 , Current try: 1', 'SwitchConnector'),
    ...end,
    header(timeout, 'SwitchConnector')];
  const { data, readLog } = await analyzeSources([new Blob([lines.join('\r\n')])], ['example.log']);
  assert.equal(data.flows.length, 1);
  const [flow] = data.flows;
  const config = flow.events.filter(e => e.kind === 'config');
  assert.deepEqual(config.map(e => [e.name, e.value, e.refs[0].line]), [
    ['CONN_TIMEOUT', '250ms', 4], ['READ_TIMEOUT', '3 s', 4], ['maxRetrials', '3', 5]
  ]);
  assert.ok(config.every(e => e.component === 'SwitchConnector' && e.inferred && e.request === 'r1' && e.async === 'a1'));
  assert.equal(flow.integrations.length, 1);
  assert.doesNotMatch(await readLog(0, 0), /WalletConnector/);
});

test('retains logged URL choices without credentials or query strings and without claiming a call', () => {
  const config = settings([...start,
    header('resolveEndpointUrl Url from properties client.service.url fileUrl = null or dbUrl = https://user:pass@bank.test:8888/pay?token=private , resolved = https://bank.test/pay#hidden', 'ConfigResolver'),
    header('Url from properties client.apiKey fileUrl = https://secret.test'),
    ...end]);
  assert.deepEqual(config.map(e => [e.name, e.value]), [
    ['fileUrl', 'null'], ['dbUrl', 'https://bank.test:8888/pay'], ['resolved', 'https://bank.test/pay']
  ]);
  assert.ok(config.every(e => e.description === 'client.service.url' && !e.endpoint));
  assert.doesNotMatch(JSON.stringify(config), /user|pass|token|private|hidden|secret/);
});

test('extracts only the configured limits, tier values, flags and policy fields', () => {
  const config = settings([...start,
    header('Amount Configured fixedMinAmount: null, fixedMaxAmount: 50.08, variableMinimumPercentAmount: 2.5, billAmount: 15'),
    header('Found Tier [ID = 41,lower = 0, upper = 20, fixed = 3, percentage = 2.5, startDate = today]'),
    header('checkFraud limit = 9.50, transactionValue = 25, counter value = 4'),
    header('Enable Channel Configuration: false'),
    header('Bank Fund Source Info Code: private isWebService: Y EnableGWPK: N'),
    header('-----------Synchronization enabled--------'),
    header('getSecondAdviseConfiguration billTypeId : 10 CSP_ID : 4 channel_Id : 1'),
    header('billTypeAcctTypeConfiguration ID ### 3 BTC_ID ### null CHANNEL_ID ### 7'),
    ...end]);
  assert.deepEqual(Object.fromEntries(config.map(e => [e.name, e.value])), {
    fixedMinAmount: 'null', fixedMaxAmount: '50.08', variableMinimumPercentAmount: '2.5',
    lower: '0', upper: '20', fixed: '3', percentage: '2.5', limit: '9.50',
    'Enable Channel Configuration': 'false', isWebService: 'Y', EnableGWPK: 'N',
    Synchronization: 'enabled', billTypeId: '10', CSP_ID: '4', channel_Id: '1', ID: '3', CHANNEL_ID: '7'
  });
});

test('reads a flat multi-line configuration within its record and excludes sensitive fields', () => {
  const config = settings([
    header('Async UID: a1 configuration: {'),
    '"Enable Promo": true, "Label": "canary group",',
    '"password": "hidden", "API_KEY": "hidden", "privateKey": "hidden",',
    '"customerId": "hidden", "Endpoint": "https://user:hidden@private.test",',
    '"Threshold": 0.125',
    '}',
    'After: hidden',
    header('Async UID: a1 RetryConfig [Delay=150ms, Retries=4]'),
    header('Async UID: a1 execute FraudEngine Configuration : [RiskLevels=HIGH,CRITICAL, GlobalEnabled=true]'),
    header('Async UID: a1 Configuration:'),
    'Mode = SYNC',
    header('Async UID: a1 Unrelated = hidden')
  ]);
  assert.deepEqual(config.map(e => [e.name, e.value, e.line]), [
    ['Enable Promo', 'true', 2], ['Label', '"canary group"', 2], ['Threshold', '0.125', 5],
    ['Delay', '150ms', 8], ['Retries', '4', 8], ['RiskLevels', 'HIGH,CRITICAL', 9],
    ['GlobalEnabled', 'true', 9], ['Mode', 'SYNC', 11]
  ]);
  assert.ok(config.every(e => e.async === 'a1' && !e.inferred));
});

test('does not collect settings from XML or JSON bodies or after a response on the same record', () => {
  const config = settings([...start, 'configuration SameRecord = true',
    header('Request Body: {'), '"config": {"CONN_TIMEOUT": 42},', '"message": "configuration Incorrect=123"', '}',
    header('Payload: <Request>'), 'Using pre-resolved timeouts: READ_TIMEOUT = 10ms', '</Request>',
    header('Async UID: a2 configuration Other=9'),
    ...end, 'configuration TooLate=123']);
  assert.deepEqual(config.map(e => [e.name, e.async, e.inferred]), [
    ['SameRecord', 'a1', true], ['Other', 'a2', false]
  ]);
});

test('keeps configuration IDs scoped and ignores nested credentials and URL query fields', () => {
  const config = settings([
    header('Async UID: a1 config: {"Mode":"FAST","credentials":{"user":"private"}}'),
    header('Async UID: a2 Url from properties service.url fileUrl = https://bank.test/path?READ_TIMEOUT=99ms'),
    header('Async UID: a3 Configuration:'),
    'READ_TIMEOUT=50ms',
    'Request UID: r4 configuration RetryLimit=2'
  ]);
  assert.deepEqual(config.map(e => [e.name, e.value, e.request, e.async]), [
    ['Mode', '"FAST"', undefined, 'a1'],
    ['fileUrl', 'https://bank.test/path', undefined, 'a2'],
    ['READ_TIMEOUT', '50ms', undefined, 'a3'],
    ['RetryLimit', '2', 'r4', undefined]
  ]);
});
