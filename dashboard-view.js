'use strict';

// The dashboard reads only the parsed session. Nothing here contacts a service
// or keeps its own copy of the log.

const kindNames = { request: 'Request', endpoint: 'Endpoint' };

function statCard(label, value, sub, tone = '') {
  const parts = [make('span', label, 'stat-label'), make('strong', display(value), 'stat-value')];
  if (sub) parts.push(make('span', sub, 'stat-sub'));
  return box('stat ' + tone, ...parts);
}

function statRow(totals) {
  const slowest = totals.slowest;
  return box('stat-row',
    statCard('Measured calls', totals.measured.toLocaleString(), 'of ' + totals.calls.toLocaleString() + ' logged calls'),
    statCard('Overall average', formatLatency(totals.average), 'Across every measured call'),
    statCard('Slowest request', formatLatency(slowest?.average), slowest ? slowest.label + ' · n=' + slowest.samples : 'No measured call', 'violet'),
    statCard('Non-200 responses', totals.errors.toLocaleString(), 'In measured calls', totals.errors ? 'rose' : ''));
}

function chartRow(row, scale, open) {
  const el = button('', () => open(row.label), 'dash-row is-' + row.kind);
  const name = box('dash-name', make('strong', row.label));
  const meta = box('dash-meta', make('span', kindNames[row.kind], 'dash-kind is-' + row.kind));
  if (row.services.length === 1) meta.append(make('span', shortService(row.services[0])));
  else if (row.services.length > 1) meta.append(make('span', row.services.length + ' services'));
  if (row.hosts.length > 1) meta.append(make('span', row.hosts.length + ' hosts'));
  name.append(meta);
  const bar = make('span', null, 'dash-bar');
  bar.style.width = Math.max(0.8, 100 * row.average / scale.maximum) + '%';
  const track = box('dash-track', bar);
  const sample = make('span', 'n=' + row.samples, 'count' + (row.samples < 3 ? ' few' : ''));
  sample.title = row.samples === 1 ? 'One measured call: an average of one is not a trend'
    : row.samples + ' measured calls';
  const value = make('span', formatLatency(row.average), 'dash-value');
  el.append(name, track, value, sample);
  el.title = [row.label, kindNames[row.kind], row.services.join(', '), 'Average ' + formatLatency(row.average),
    row.samples + ' measured ' + (row.samples === 1 ? 'call' : 'calls'), 'Slowest ' + formatLatency(row.slowest),
    row.errors ? row.errors + ' non-200' : null, 'Show these requests in the flow list'].filter(Boolean).join(' · ');
  el.setAttribute('aria-label', el.title);
  return el;
}

function chartPanel(rows, totals, open) {
  const panel = box('panel dash-panel');
  const head = box('panel-head', box('dash-glyph', icon('ChartNoAxesColumn', 17)), make('h2', 'Average response time'),
    make('span', String(rows.length), 'count'), box('spacer'), make('span', 'Slowest first', 'muted dash-hint'));
  panel.append(head);
  if (!rows.length) {
    panel.append(empty('Nothing to chart', 'No call in these logs logged both a request and a response.', 'ChartNoAxesColumn'));
    return panel;
  }
  const scale = axisScale(Math.max(...rows.map(row => row.average)));
  panel.style.setProperty('--tick-step', (100 / Math.max(1, scale.ticks.length - 1)) + '%');
  const ticks = box('dash-ticks');
  for (const tick of scale.ticks) ticks.append(make('span', formatTick(tick), 'dash-tick'));
  panel.append(box('dash-axis', make('span'), ticks, make('span'), make('span')));
  const list = box('dash-rows');
  for (const row of rows) list.append(chartRow(row, scale, open));
  panel.append(list);
  const excluded = [];
  if (totals.unmeasured) excluded.push(totals.unmeasured + ' ' + (totals.unmeasured === 1 ? 'call has' : 'calls have') + ' no measured interval');
  if (totals.unmeasuredGroups) excluded.push(totals.unmeasuredGroups + ' ' + (totals.unmeasuredGroups === 1 ? 'request is' : 'requests are') + ' not charted');
  panel.append(box('dash-foot', icon('Info', 15),
    make('span', 'Each average covers the calls that logged both a request and a response. Select a row to see its requests in the flow list.' +
      (excluded.length ? ' ' + excluded.join(', and ') + '.' : ''))));
  return panel;
}

function breakdownPanel(rows, open, title) {
  const panel = box('panel dash-table');
  panel.append(box('panel-head', box('dash-glyph', icon('ListFilter', 17)), make('h2', title),
    make('span', String(rows.length), 'count'), box('spacer'),
    make('span', 'Calls counted only when both the request and the response were logged', 'muted dash-hint')));
  const table = dataTable(['Request', 'Kind', 'Calls', 'Average', 'Median', 'Slowest', 'Non-200'], rows.map(row => ({
    action: () => open(row.label),
    values: [
      make('strong', row.label),
      make('span', kindNames[row.kind], 'dash-kind is-' + row.kind),
      row.samples.toLocaleString(),
      make('span', formatLatency(row.average), 'mono'),
      make('span', formatLatency(row.median), 'mono'),
      make('span', formatLatency(row.slowest), 'mono'),
      row.errors ? make('span', String(row.errors), 'status-code error') : make('span', '—', 'muted')
    ]
  })));
  panel.append(table);
  return panel;
}

function renderDashboard(mount, metrics, options) {
  const filter = options.filter || 'all';
  const rows = metrics.rows.filter(row => filter === 'all' || row.kind === filter);
  mount.replaceChildren();
  const head = box('dash-head');
  const title = box('dash-title', make('h1', 'Response times'), box('badge violet', icon('Timer', 14), 'Average per request'));
  const segments = selectBox([['all', 'All'], ['request', 'Requests'], ['endpoint', 'Endpoints']], filter, options.onFilter);
  const actions = box('dash-actions', segments, button('Back to flows', options.onClose, 'text-btn', 'ArrowLeft'));
  const note = make('p', 'A call is timed from its first request line to its last response line. Inbound requests are grouped by the message code the gateway logs, and downstream calls by the path of their client URL.', 'dash-note');
  head.append(title, actions, note);
  mount.append(head);
  mount.append(statRow(metrics.totals));
  if (!metrics.rows.length) {
    const el = empty('No requests measured yet', 'Open a JBoss or MCC log with request and response pairs to chart response times.', 'Gauge');
    el.append(button('Open logs', options.onOpenLogs, 'primary', 'FolderOpen'));
    mount.append(el);
    return;
  }
  mount.append(chartPanel(rows, metrics.totals, options.onOpen));
  const tableTitle = filter === 'endpoint' ? 'Every endpoint' : filter === 'request' ? 'Every request' : 'Every request and endpoint';
  if (rows.length) mount.append(breakdownPanel(rows, options.onOpen, tableTitle));
}

if (typeof module !== 'undefined') module.exports = { renderDashboard };
