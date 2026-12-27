'use strict';

// Runs in the isolated renderer against the built-in sample session.
module.exports = async function smoke() {
  const find = selector => document.querySelector(selector);
  const click = selector => find(selector).click();
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const waitUntil = async (check, message) => {
    for (let i = 0; i < 150 && !check(); i++) await wait(20);
    assert(check(), message);
  };
  const waitFor = selector => waitUntil(() => find(selector), 'Missing element ' + selector);
  assert(find('#open') && typeof window.logExplorer?.openLogs === 'function' &&
    typeof window.logExplorer?.readPayload === 'function' && typeof window.logExplorer?.readLog === 'function', 'Preload API unavailable');
  assert(find('.flow[aria-pressed=true]') && find('.service-node'), 'Sample data missing');
  const selectedRow = find('.flow[aria-pressed=true]');
  assert(selectedRow.querySelector('.flow-name').textContent === 'PaymentAddRq' &&
    selectedRow.getAttribute('aria-label').startsWith('PaymentAddRq') && selected.code === 'PaymentAddRs', 'First request in sidebar');
  // Cross-thread trace and span navigation share the same underlying log.
  const base = selected;
  const trace = session.traces.find(t => t.traceId === base.traceId);
  const group = n => click('#grouping button:nth-child(' + n + ')');
  group(2);
  assert(selected === trace && selected.threads.length === 2 && find('.span-timeline') &&
    document.querySelectorAll('.span-item').length === 5, 'Trace across workers');
  click('#raw-toggle');
  await waitFor('.CodeMirror');
  assert(find('.CodeMirror').CodeMirror.getValue().includes('Saved audit record'), 'Trace includes second worker');
  click('#raw-toggle');
  click('.span-item:nth-child(5)');
  assert(selected.spanId === '64d1cc27d0134a1d' && selected.thread === 'audit-worker-2' && find('.trace-records'),
    'Navigate to a specific span with no business messages');
  click('.trace-records [data-record="0"]');
  await waitFor('.setting-target');
  const spanText = find('.CodeMirror').CodeMirror.getValue();
  assert(spanText.includes('Saved audit record') && !spanText.includes('PaymentAddRq'), 'Span isolates exact log lines');
  click('.back-issues');
  assert(find('.trace-records [data-record="0"]') === document.activeElement, 'Return to the selected trace record');
  click('.correlation .trace-id-link button.link');
  assert(selected === trace && find('.span-timeline'), 'Jump back to owning trace');
  click('.tabs button:last-child');
  click('.trace-records [data-record="0"]');
  await waitFor('.setting-target');
  click('#raw-toggle');
  assert(find('.trace-records'), 'Raw switch returns to trace records');
  group(3);
  search.value = base.spanIds[1].toUpperCase();
  search.dispatchEvent(new Event('input'));
  assert(matches.length === 1 && selected.spanId === base.spanIds[1], 'Search spans by ID');
  click('#dashboard');
  assert(find('.stat-value').textContent === String(requestMetrics(session.flows).totals.measured), 'Grouping never duplicates dashboard measurements');
  click('#dashboard');
  group(1);
  assert(selected === base && !rawMode, 'Return to the same thread flow');
  search.value = base.traceId;
  search.dispatchEvent(new Event('input'));
  assert(matches.length === 1 && matches[0] === base, 'Search thread flows by trace ID');
  resetFilters();
  click('#raw-toggle');
  await wait(30);
  const log = find('.CodeMirror').CodeMirror;
  const payment = log.getValue();
  assert(payment.includes('PaymentAddRq') && payment.includes('PaymentAddRs') &&
    payment.includes('ConnectionMode=ASYNC') && !payment.includes('Saved audit record') && !payment.includes('BalanceInqRq') && !payment.includes('DebitRevRq'), 'Only the selected request');
  assert(find('.request-start')?.textContent.includes('PaymentAddRq'), 'Current request is highlighted');
  assert(Number(find('.request-start').dataset.line) === selected.events[0].refs[0].line, 'Original line numbers');
  const savedZoom = localStorage.getItem('logZoom');
  click('.log-expand');
  await waitFor('.log-fullscreen');
  assert(find('.log-fullscreen .CodeMirror').CodeMirror === log && log.getValue() === payment, 'Full screen keeps the same request');
  click('[aria-label="Increase log text size"]');
  assert(find('.zoom-reset').textContent === '110%', 'Log zoom');
  click('.zoom-reset');
  if (savedZoom == null) localStorage.removeItem('logZoom');
  else localStorage.setItem('logZoom', savedZoom);
  const rawRows = payment.split('\n');
  const docRow = rawRows.findIndex(line => line.includes('<soap:Envelope'));
  log.setSelection({ line: docRow, ch: rawRows[docRow].indexOf('<soap:Envelope') }, { line: docRow, ch: rawRows[docRow].length });
  const selectedXml = log.getSelection();
  click('.log-mode button:last-child');
  assert(find('.log-xml-bar select').length === 1 && log.getValue().includes('\n  <soap:Body>\n'), 'Pretty print selection');
  click('.log-mode button:first-child');
  assert(log.getValue() === payment && log.getSelection() === selectedXml, 'Restore original document and selection');
  log.setCursor(0, 0);
  click('.log-mode button:last-child');
  assert(find('.log-xml-bar select').length === 4 && find('.log-xml-bar select').value === '0' &&
    log.getValue().includes('ConnectionMode=ASYNC') && log.getValue().includes('RiskCheckRs'), 'Format all XML within the complete log');
  const firstXml = log.getCursor().line;
  assert(log.getLine(firstXml).startsWith('<soap:Envelope') && find('.CodeMirror .cm-tag'), 'Jump to highlighted XML');
  log.foldCode(firstXml);
  assert(find('.CodeMirror-foldmarker'), 'Fold XML');
  click('#find-log');
  const xmlQuery = find('.find-bar input');
  xmlQuery.value = 'MOBILE';
  xmlQuery.dispatchEvent(new Event('input'));
  await waitFor('.log-match');
  assert(!find('.CodeMirror-foldmarker'), 'Reveal a search result inside folded XML');
  click('.find-bar [aria-label="Close search"]');
  click('[aria-label="Next XML document"]');
  const secondLine = log.getCursor().line;
  assert(secondLine > firstXml && log.getLine(secondLine).startsWith('<soap:Envelope'), 'Navigate XML documents');
  click('.log-mode button:first-child');
  assert(log.getValue() === payment && log.getLine(log.getCursor().line).includes('<soap:Envelope'), 'Return to the original payload line');
  click('.log-expand');
  await waitUntil(() => !document.fullscreenElement && !find('.log-fullscreen'), 'Exit native full screen');
  assert(!find('.log-fullscreen') && find('.CodeMirror').CodeMirror === log, 'Exit full screen');
  const xmlTest = formatLogXml('Body: <x>\n<a>123</a><b><![CDATA[line 1\nline 2]]></b>\n</x>\nend');
  assert(xmlTest.rows.join(',') === '0,0,1,1,2,3,4' && xmlTest.text.endsWith('</x>\nend'), 'Multiline XML maps to original rows');
  assert(!formatLogXml('<x>&missing;</x>').blocks.length && !formatLogXml('<!DOCTYPE x><x/>').blocks.length, 'Do not format invalid XML or DTDs');
  click('#find-log');
  const logQuery = find('.find-bar input');
  logQuery.value = 'DebitRevRq';
  logQuery.dispatchEvent(new Event('input'));
  await waitUntil(() => find('.find-bar .muted').textContent === 'No matches', 'Search excludes other requests');
  logQuery.value = 'RiskCheckRq';
  logQuery.dispatchEvent(new Event('input'));
  await waitUntil(() => find('.log-match')?.textContent === 'RiskCheckRq', 'Find an internal call');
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
  await waitUntil(() => find('mark.current') && document.querySelectorAll('mark').length === 2, 'Payload search');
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
  click('.config-tools button');
  assert(!find('.config-group[open]'), 'Collapse groups');
  click('.config-tools button');
  const configSearch = find('.config-tools input');
  configSearch.value = 'ConnectionMode ' + settingLine;
  configSearch.dispatchEvent(new Event('input'));
  assert(document.querySelectorAll('.setting').length === 1, 'Search configuration by field and source line');
  click('.setting summary');
  await waitFor('.setting[open] .details');
  click('.setting .issue-source');
  await waitFor('.setting-target');
  assert(find('.setting-target').dataset.line === settingLine && find('.setting-target').textContent.includes('ConnectionMode'), 'Open configuration source');
  click('.log-mode button:last-child');
  click('.config-location .issue-location');
  assert(find('.setting-target').dataset.line === settingLine, 'Configuration source after XML formatting');
  click('.config-location .back-issues');
  assert(find('.setting[open] summary') === document.activeElement && find('.config-tools input').value === configSearch.value, 'Return to filtered configuration');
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
  click('.log-mode button:last-child');
  click('.issue-location');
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
  assert(!find('#dashboard-view .dash-kind') && !/Endpoints|\bAll\b/.test(find('#dashboard-view').textContent) &&
    find('.stat-value').textContent === String(flows.filter(f => f.integrations.some(c => c.caller === 'Client' && c.duration != null)).length), 'Only inbound requests');
  const interval = metrics.trend.find(bucket => bucket.samples);
  click('.trend-point');
  assert(document.querySelectorAll('#drawer tbody tr').length === interval.samples, 'Interval requests');
  click('#drawer tbody .link');
  const slowest = interval.records.reduce((a, b) => a.duration >= b.duration ? a : b);
  assert(selected === flows[slowest.index] && !rawMode && activeTab === 'Events', 'Open exact request from interval');
  click('#dashboard');
  click('.dash-panel .segments button:nth-child(2)');
  assert(chartRows()[0].querySelector('.dash-value').textContent === formatLatency(Math.max(...metrics.rows.map(r => r.p95))), 'Rank by P95');
  const requestSearch = find('.dash-table input');
  requestSearch.value = 'no-such-code';
  requestSearch.dispatchEvent(new Event('input'));
  assert(find('.breakdown .empty'), 'Search for request code');
  requestSearch.value = '';
  requestSearch.dispatchEvent(new Event('input'));
  click('.dash-failed');
  assert(document.querySelectorAll('.breakdown tbody tr').length === metrics.rows.filter(r => r.errors).length, 'Only codes with non-200 statuses');
  click('.dash-failed');
  click('.breakdown th:first-child button');
  assert(find('.breakdown th[aria-sort=ascending]') && find('.breakdown tbody .link').textContent === 'AccountInqRq', 'Sort request codes');
  const requestLabel = chartRows()[0].querySelector('.dash-name strong').textContent;
  chartRows()[0].click();
  assert(!document.body.classList.contains('dashboard') && search.value === requestLabel && matches.length === metrics.rows.find(r => r.label === requestLabel).samples, 'Open a request in the flow list');
  search.value = '';
  search.dispatchEvent(new Event('input'));
  renderDashboard(find('#dashboard-view'), requestMetrics([]), {
    onOpen() {}, onClose() {}, onOpenLogs() {}
  });
  assert(find('#dashboard-view .empty strong') && !find('#dashboard-view .dash-row'), 'Empty dashboard');
  const single = requestMetrics([{ integrations: [{ caller: 'Client', service: 'Gateway', code: 'OnlyRq', duration: 120, status: '200', messages: [{ kind: 'request', code: 'OnlyRq' }] }] }]);
  renderDashboard(find('#dashboard-view'), single, { onOpen() {}, onClose() {}, onOpenLogs() {} });
  assert(document.querySelectorAll('#dashboard-view .dash-row').length === 1 &&
    find('#dashboard-view .dash-value').textContent === '120 ms', 'Single request chart');

  const traceOnly = await analyzeSources([
    new Blob(['2026-12-17T12:00:00Z INFO [a] trace_id=' + base.traceId + ' span_id=' + base.spanIds[0] + ' start']),
    new Blob([JSON.stringify({ message: 'audit entry', traceId: base.traceId, spanId: base.spanIds[1], thread: 'b',
      timestamp: '2026-12-17T12:00:01Z', parentSpanId: base.spanIds[0] })])
  ], ['gateway.log', 'audit.log']);
  setSession({ ...traceOnly.data, readLog: traceOnly.readLog });
  assert(selected.scope === 'trace' && find('#grouping button').disabled && activeTab === 'Records',
    'Open trace-only logs without EJB markers');
  click('.trace-records [data-record="1"]');
  await waitFor('.setting-target');
  assert(find('.CodeMirror').CodeMirror.getValue().includes('audit entry'), 'Trace record selects the right file');
  click('.back-issues');
  click('.span-item:nth-child(2)');
  click('.correlation .row:nth-child(2) .trace-id-link button.link');
  assert(selected.spanId === base.spanIds[0] && selected.thread === 'a', 'Parent span navigation');
  const untagged = await analyzeSources([new Blob(['ordinary log without trace context'])], ['plain.log']);
  setSession({ ...untagged.data, readLog: untagged.readLog });
  await waitFor('.CodeMirror');
  assert(find('#grouping').hidden && find('.CodeMirror').CodeMirror.getValue().startsWith('ordinary log'),
    'Plain logs retain full source fallback');
  return true;
};
