'use strict';

// Runs in the isolated renderer against the built-in sample session.
module.exports = async function smoke() {
  const find = selector => document.querySelector(selector);
  const click = selector => find(selector).click();
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const waitFor = async selector => {
    for (let i = 0; i < 50 && !find(selector); i++) await wait(20);
    assert(find(selector), 'Missing element ' + selector);
  };
  assert(find('#open') && typeof window.logExplorer?.openLogs === 'function' &&
    typeof window.logExplorer?.readPayload === 'function' && typeof window.logExplorer?.readLog === 'function', 'Preload API unavailable');
  assert(find('.flow[aria-pressed=true]') && find('.service-node'), 'Sample data missing');
  click('#raw-toggle');
  await wait(30);
  const log = find('.CodeMirror').CodeMirror;
  const payment = log.getValue();
  assert(payment.includes('PaymentAddRq') && payment.includes('PaymentAddRs') &&
    payment.includes('ConnectionMode=ASYNC') && !payment.includes('BalanceInqRq') && !payment.includes('DebitRevRq'), 'Only the selected request');
  assert(find('.request-start')?.textContent.includes('PaymentAddRq'), 'Current request is highlighted');
  assert(Number(find('.request-start').dataset.line) === selected.events[0].refs[0].line, 'Original line numbers');
  click('#find-log');
  const logQuery = find('.find-bar input');
  logQuery.value = 'DebitRevRq';
  logQuery.dispatchEvent(new Event('input'));
  await wait(160);
  assert(find('.find-bar .muted').textContent === 'No matches', 'Search excludes other requests');
  logQuery.value = 'RiskCheckRq';
  logQuery.dispatchEvent(new Event('input'));
  await wait(160);
  assert(find('.log-match')?.textContent === 'RiskCheckRq', 'Find an internal call');
  click('.jump-log');
  assert(find('.request-start')?.textContent.includes('PaymentAddRq'), 'Jump back to request');
  click('.flow:nth-child(2)');
  await wait(30);
  const balance = find('.CodeMirror').CodeMirror.getValue();
  assert(balance.includes('BalanceInqRq') && balance.includes('BalanceInqRs') && !balance.includes('PaymentAddRq') &&
    find('.find-bar').hidden && !logQuery.value, 'Switch requests and reset the search');
  click('#raw-toggle');
  click('.flow:first-child');
  assert(find('.service-node'), 'Return from original log');
  click('#bookmark');
  click('#star-filter');
  assert(document.querySelectorAll('.flow').length === 1, 'Bookmark filter');
  click('#star-filter');
  click('.panel-head > button:last-child');
  assert(find('#expanded[open] .graph'), 'Expanded graph');
  click('.service-node');
  click('.call-message');
  await wait(30);
  assert(find('.code').textContent.includes('<soap:Envelope') && find('.code code:nth-child(3)'), 'Formatted XML');
  click('.message-tabs button:nth-child(2)');
  await wait(30);
  assert(find('.code').textContent.includes('StatusCode'), 'Paired response');
  click('#find-payload');
  const field = find('.find-bar input');
  field.value = 'StatusCode';
  field.dispatchEvent(new Event('input'));
  await wait(160);
  assert(find('mark.current') && document.querySelectorAll('mark').length === 2, 'Payload search');
  click('.find-bar button:nth-last-child(2)');
  assert(find('.find-bar .muted').textContent === '2 / 2', 'Next match');
  click('.payload-tools .segments button:last-child');
  assert(document.querySelectorAll('.code code').length === 1, 'Raw payload');
  find('#drawer').close();
  click('#expanded .panel-head > button:last-child');
  // The dialog's asynchronous close handler moves the diagram back into the detail pane.
  await waitFor('#detail .diagram-panel');
  click('.event-slot tbody tr:nth-child(2) .payload-link');
  await wait(30);
  assert(find('.client-details').textContent.includes('200Success') && find('.client-url').textContent.includes('fraudengine.example.test'), 'Internal status and client URL');
  assert(find('.code').textContent.includes('RiskCheckRq') && find('.code code:nth-child(3)'), 'Formatted JSON');
  find('#drawer').close();
  click('#detail .panel-head .segments button:nth-child(3)');
  await waitFor('.class-node');
  const savedLayout = localStorage.getItem('traceLayout');
  const horizontal = '.trace-layout button:first-child';
  const vertical = '.trace-layout button:last-child';
  const visibleStep = selector => {
    const viewport = find('.trace-list').getBoundingClientRect();
    const step = find(selector).getBoundingClientRect();
    return step.left >= viewport.left - 1 && step.right <= viewport.right + 1 &&
      step.top >= viewport.top - 1 && step.bottom <= viewport.bottom + 1;
  };
  click(horizontal);
  const firstStep = find('.trace-row');
  const secondStep = firstStep.nextElementSibling;
  assert(firstStep.offsetLeft < secondStep.offsetLeft && firstStep.offsetTop === secondStep.offsetTop, 'Horizontal class sequence');
  assert(document.querySelectorAll('.class-node').length === 6 &&
    find('.trace-row:first-child .trace-main').textContent.includes('GatewayFacade') &&
    find('.trace-row:last-child .trace-main').textContent.includes('GatewayFacade'), 'Class sequence includes return visits');
  const classSearch = find('.trace-search input');
  classSearch.value = 'FraudEngineValidationTask';
  classSearch.dispatchEvent(new Event('input'));
  const match = find('.trace-match');
  click(vertical);
  assert(secondStep.offsetTop > firstStep.offsetTop && secondStep.offsetLeft === firstStep.offsetLeft &&
    match === find('.trace-match') && visibleStep('.trace-match'), 'Vertical layout keeps the search match');
  click(horizontal);
  assert(visibleStep('.trace-match') && classSearch.value === 'FraudEngineValidationTask', 'Return to horizontal at the same match');
  click('.trace-match .trace-tag.output');
  assert(find('.class-inspector .code').textContent.includes('RiskCheckRq'), 'Class output');
  click('.class-inspector .message-tabs button:first-child');
  assert(find('.class-inspector .code').textContent.includes('RiskCheckRs'), 'Class input');
  click('.class-inspector .message-tabs button:nth-child(3)');
  assert(find('.step-settings').textContent.includes('ConnectionMode'), 'Class configuration');
  const settingLine = find('.step-setting .link').textContent.split(' ').at(-1);
  click('.step-setting .link');
  assert(find('.step-target').dataset.line === settingLine && find('.step-target').textContent.includes('ConnectionMode'), 'Original setting line');
  click('[aria-label="Next step"]');
  assert(find('#drawer-title').textContent.includes('Wallet') && find('.class-inspector .code').textContent.includes('DebitAddRs'), 'Next class and XML input');
  find('#drawer').close();
  click('[aria-label="Go to last step"]');
  assert(visibleStep('.trace-row:last-child') && find('.trace-list').scrollLeft > 0, 'Jump to final class');
  click(vertical);
  assert(visibleStep('.trace-row:last-child') && find('.trace-active').textContent.includes('Wallet'), 'Retain selection and last step');
  click('[aria-label="Go to entry"]');
  assert(visibleStep('.trace-row:first-child'), 'Return to entry');
  if (savedLayout == null) localStorage.removeItem('traceLayout');
  else localStorage.setItem('traceLayout', savedLayout);
  click('#detail .panel-head .segments button:nth-child(2)');
  assert(find('#detail .timing-row') && find('#detail .slowest'), 'Timeline');
  click('.tabs button:nth-child(2)');
  click('.setting summary');
  assert(find('.setting[open] .details'), 'Configuration evidence');
  click('.tabs button:nth-child(3)');
  assert(find('tbody .link'), 'Integrations');
  click('.tabs button:nth-child(5)');
  assert(find('.pair .link'), 'UID links');
  click('#filters .error');
  click('.tabs button:nth-child(4)');
  assert(find('.issue-card'), 'Linked issues');
  const cards = () => [...document.querySelectorAll('#detail .issue-card')];
  const exception = selected.issues.findIndex(i => i.kind === 'exception');
  const assertIssue = index => {
    const line = selected.issues[index].refs[0].line;
    const cm = find('.CodeMirror').CodeMirror;
    assert(find('#raw-toggle').getAttribute('aria-checked') === 'true' &&
      cm.getOption('lineNumberFormatter')(cm.getCursor().line + 1) === line &&
      Number(find('.issue-target')?.dataset.line) === line &&
      document.querySelectorAll('.issue-target').length === 1, 'Jump to exact issue line ' + line);
  };
  cards()[exception].querySelector('.issue-source').click();
  await waitFor('.issue-target');
  assertIssue(exception);
  click('.jump-log');
  click('.issue-location');
  assertIssue(exception);
  click('[aria-label="Next issue"]');
  await waitFor('.issue-target[data-line="' + selected.issues[exception + 1].refs[0].line + '"]');
  assertIssue(exception + 1);
  click('.back-issues');
  assert(cards()[exception + 1].contains(document.activeElement), 'Return to current issue');
  click('.issue-card > .link');
  await waitFor('#drawer[open] .code');
  assert(find('#drawer[open] .code'), 'Response inspection stays available');
  find('#drawer').close();
  click('.issue-card');
  await waitFor('.issue-target');
  assertIssue(0);
  click('#raw-toggle');
  assert(cards()[0].contains(document.activeElement), 'Raw toggle returns to the issue');
  click('.panel-head > button:last-child');
  await waitFor('#expanded[open] .timing-row');
  click('#expanded[open] .timing-row');
  await waitFor('#drawer[open] .view-issue');
  click('#drawer[open] .view-issue');
  await waitFor('.issue-target');
  assert(!find('dialog[open]') && find('.issue-target'), 'Open a linked issue from the expanded diagram');
  click('.flow:nth-child(2)');
  await waitFor('.CodeMirror');
  assert(find('.issue-bar').hidden && !find('.issue-target'), 'New request clears the issue target');
  // Response time dashboard
  const metrics = requestMetrics(flows);
  click('#dashboard');
  await wait(30);
  assert(document.body.classList.contains('dashboard') && find('#dashboard[aria-pressed=true]') && find('#dashboard-view .dash-row'), 'Dashboard opens');
  const chartRows = () => [...document.querySelectorAll('#dashboard-view .dash-row')];
  assert(chartRows().length === metrics.rows.length && metrics.rows.length > 1, 'Every measured group is charted');
  assert(chartRows()[0].querySelector('.dash-name strong').textContent === metrics.rows[0].label &&
    chartRows()[0].querySelector('.dash-value').textContent === formatLatency(metrics.rows[0].average), 'Slowest average first');
  assert(chartRows().every(row => /^n=\d+$/.test(row.querySelector('.count').textContent)), 'Each row carries its sample count');
  click('.dash-actions .segments button:nth-child(3)');
  assert(chartRows().length === metrics.rows.filter(row => row.kind === 'endpoint').length &&
    chartRows().every(row => row.querySelector('.dash-kind').classList.contains('is-endpoint')), 'Endpoint filter');
  click('.dash-actions .segments button:nth-child(2)');
  const requestLabel = chartRows()[0].querySelector('.dash-name strong').textContent;
  chartRows()[0].click();
  assert(!document.body.classList.contains('dashboard') && search.value === requestLabel && matches.length, 'Open a request in the flow list');
  search.value = '';
  search.dispatchEvent(new Event('input'));
  renderDashboard(find('#dashboard-view'), requestMetrics([]), {
    filter: 'all', onFilter() {}, onOpen() {}, onClose() {}, onOpenLogs() {}
  });
  assert(find('#dashboard-view .empty strong') && !find('#dashboard-view .dash-row'), 'Empty dashboard');
  const single = requestMetrics([{ integrations: [{ caller: 'Client', service: 'Gateway', code: 'OnlyRq', duration: 120, status: '200', messages: [{ kind: 'request', code: 'OnlyRq' }] }] }]);
  renderDashboard(find('#dashboard-view'), single, { filter: 'all', onFilter() {}, onOpen() {}, onClose() {}, onOpenLogs() {} });
  assert(document.querySelectorAll('#dashboard-view .dash-row').length === 1 &&
    find('#dashboard-view .dash-value').textContent === '120 ms', 'Single request chart');
  return true;
};
