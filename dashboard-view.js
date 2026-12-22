'use strict';

function statCard(label, value, caption, glyph, tone) {
  return box('stat panel ' + tone,
    box('row', make('span', label, 'stat-label'), box('spacer'), box('tile', icon(glyph, 17))),
    make('strong', value, 'stat-value'), make('span', caption, 'stat-sub'));
}

function statRow(totals) {
  const count = totals.measured.toLocaleString();
  const errors = totals.known ? (100 * totals.errors / totals.known).toLocaleString(undefined, { maximumFractionDigits: 1 }) + '% of known statuses' : 'No status recorded';
  return box('stat-row',
    statCard('Measured requests', count, totals.unmeasured ? totals.unmeasured.toLocaleString() + (totals.unmeasured === 1 ? ' missing timing' : ' missing timings') :
      totals.groups.toLocaleString() + (totals.groups === 1 ? ' request code' : ' request codes'), 'Activity', 'blue'),
    statCard('Average latency', formatLatency(totals.average), 'Median ' + formatLatency(totals.median), 'Timer', 'violet'),
    statCard('P95 latency', formatLatency(totals.p95), 'Peak ' + formatLatency(totals.peak), 'Gauge', 'teal'),
    statCard('Non-200 responses', totals.known ? totals.errors.toLocaleString() : '—', errors, 'CircleAlert', totals.errors ? 'rose' : 'success'));
}

function dashHeading(title, glyph, ...controls) {
  return box('panel-head', icon(glyph, 17), make('h2', title), box('spacer'), ...controls);
}

function trendClock(ms, interval) {
  const date = new Date(ms);
  if (interval >= 86400000) return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  if (interval >= 7200000) return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + time(ms).slice(0, 5);
  return time(ms).slice(0, interval < 1000 ? 12 : interval < 60000 ? 8 : 5);
}

function showInterval(bucket, openFlow) {
  const content = openDrawer('Requests by latency', dateTime(bucket.start) + ' · ' + bucket.samples + ' measured', 'Activity');
  const sorted = [...bucket.records].sort((a, b) => b.duration - a.duration);
  const table = dataTable(['Time', 'Request', 'Latency', 'Status'], sorted.map(record => {
    const action = () => {
      byId('drawer').close();
      openFlow(record.index);
    };
    return { action, values: [make('code', time(record.time)), button(record.label, action, 'link'),
      formatLatency(record.duration), statusCode(record.status)] };
  }));
  content.append(table);
}

function trendPanel(buckets, openFlow) {
  const legend = box('row trend-legend', make('span', 'Average', 'avg'), make('span', 'P95', 'p95'));
  const panel = box('panel trend-panel', dashHeading('Latency over time', 'ChartSpline', legend));
  if (!buckets.length) {
    panel.append(empty('No timestamps', 'A request start time is needed to plot latency.', 'Clock'));
    return panel;
  }
  const scale = axisScale(Math.max(...buckets.map(b => Math.max(b.p95, b.average))));
  const interval = buckets[0].end - buckets[0].start;
  const plot = box('trend-plot');
  const axis = box('trend-axis');
  for (const tick of scale.ticks) {
    const line = box('trend-grid', make('span', formatTick(tick)));
    line.style.bottom = 100 * tick / scale.maximum + '%';
    plot.append(line);
  }
  // Use the same percentage coordinates for both the paths and the focusable
  // columns so labels, markers and tooltips stay aligned as the window resizes.
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  function draw(tag, props, parent = svg) {
    const el = document.createElementNS(svg.namespaceURI, tag);
    for (const [key, value] of Object.entries(props)) el.setAttribute(key, value);
    parent.append(el);
    return el;
  }
  const gradient = draw('linearGradient', { id: 'latency-fill', x1: 0, x2: 0, y1: 0, y2: 1 }, draw('defs', {}));
  for (const [offset, opacity] of [[0, 0.22], [1, 0.01]]) {
    draw('stop', { offset, 'stop-color': 'var(--accent)', 'stop-opacity': opacity }, gradient);
  }
  const x = i => 100 * (i + 0.5) / buckets.length;
  const y = value => 100 - 100 * value / scale.maximum;
  for (const metric of ['average', 'p95']) {
    let path = '', first;
    buckets.forEach((b, i) => {
      if (!b.samples) return;
      if (!path) first = x(i);
      path += (path ? ' L' : 'M') + x(i) + ' ' + y(b[metric]);
      if (!buckets[i + 1]?.samples) {
        if (metric === 'average') draw('path', { d: path + ' V100 H' + first + ' Z', fill: 'url(#latency-fill)' });
        draw('path', { d: path, class: metric, 'vector-effect': 'non-scaling-stroke', fill: 'none' });
        path = '';
      }
    });
  }
  const tip = box('trend-tip');
  tip.hidden = true;
  plot.append(svg, tip);
  const every = Math.max(1, Math.ceil(buckets.length / (interval >= 7200000 || interval < 1000 ? 4 : 6)));
  buckets.forEach((b, i) => {
    const start = trendClock(b.start, interval);
    if (i % every === 0) {
      const label = make('span', start);
      label.style.left = x(i) + '%';
      axis.append(label);
    }
    if (!b.samples) return;
    const hit = button('', () => showInterval(b, openFlow), 'trend-point');
    hit.style.left = 100 * i / buckets.length + '%';
    hit.style.width = 100 / buckets.length + '%';
    for (const metric of ['p95', 'average']) {
      const dot = make('span', null, metric);
      dot.style.top = y(b[metric]) + '%';
      hit.append(dot);
    }
    const lines = [start + ' – ' + trendClock(b.end, interval),
      b.samples.toLocaleString() + (b.samples === 1 ? ' request' : ' requests'),
      'Avg ' + formatLatency(b.average) + ' · P95 ' + formatLatency(b.p95)];
    hit.setAttribute('aria-label', lines.join(', ') + '. Inspect requests');
    hit.onfocus = hit.onmouseenter = () => {
      tip.replaceChildren(make('strong', lines[0]), make('span', lines[1]), make('span', lines[2]));
      tip.style.left = x(i) + '%';
      tip.style.transform = 'translateX(' + (x(i) > 65 ? '-100%' : x(i) < 35 ? '0' : '-50%') + ')';
      tip.style.top = b.average > scale.maximum / 2 ? '55%' : '7%';
      tip.hidden = false;
    };
    hit.onblur = hit.onmouseleave = () => { tip.hidden = true; };
    plot.append(hit);
  });
  panel.append(box('trend-body', plot, axis),
    box('dash-foot', icon('MousePointerClick', 15), 'Select an interval to inspect individual requests.'));
  return panel;
}

function rankingPanel(rows, open) {
  const list = box('dash-rows');
  function rank(metric) {
    const ordered = [...rows].sort((a, b) => b[metric] - a[metric] || b.samples - a.samples);
    const max = ordered[0][metric] || 1;
    list.replaceChildren();
    for (const row of ordered) {
      const el = button('', () => open(row), 'dash-row');
      const bar = make('span', null, 'dash-bar');
      bar.style.width = 100 * row[metric] / max + '%';
      const count = make('span', 'n=' + row.samples.toLocaleString(), 'count' + (row.samples < 3 ? ' few' : ''));
      el.append(box('dash-name', make('strong', row.label), count, box('spacer'),
        make('span', formatLatency(row[metric]), 'dash-value')), box('dash-track', bar));
      el.title = row.label + ' · ' + row.samples + ' measured · ' + row.errors + ' non-200' +
        (row.samples < 3 ? ' · Small sample' : '') + ' · Show matching flows';
      list.append(el);
    }
    list.scrollTop = 0;
  }
  const choice = selectBox([['average', 'Avg'], ['p95', 'P95'], ['slowest', 'Peak']], 'average', rank);
  rank('average');
  return box('panel dash-panel', dashHeading('Slowest requests', 'ChartBar', choice), list);
}

function breakdownPanel(rows, open) {
  const field = make('input');
  field.type = 'search';
  field.placeholder = 'Find a request code';
  field.setAttribute('aria-label', field.placeholder);
  const count = make('span', '', 'count');
  const head = dashHeading('Request breakdown', 'ListFilter');
  head.querySelector('h2').after(count);
  const body = box('breakdown');
  let column = 'average', ascending = false, failuresOnly = false;
  const failed = pressed(button('Non-200 only', () => {
    failuresOnly = !failuresOnly;
    pressed(failed, failuresOnly);
    render();
  }, 'text-btn dash-failed', 'CircleAlert'), false);
  head.append(failed, box('search-box', icon('Search', 15), field));
  const columns = [['label', 'Request code'], ['samples', 'Measured'], ['average', 'Average'], ['median', 'Median'],
    ['p95', 'P95'], ['slowest', 'Peak'], ['errors', 'Non-200']];
  function render() {
    const term = field.value.toLowerCase().trim();
    const matches = rows.filter(row => row.key.includes(term) && (!failuresOnly || row.errors > 0));
    count.textContent = matches.length;
    if (!matches.length) return body.replaceChildren(empty('No matching requests', 'Change the search or turn off the non-200 filter.'));
    matches.sort((a, b) => {
      const diff = column === 'label' ? a.label.localeCompare(b.label) : a[column] - b[column];
      return (ascending ? diff : -diff) || b.samples - a.samples;
    });
    const headings = columns.map(([key, label]) => {
      const sort = button(label, () => {
        ascending = key === column ? !ascending : key === 'label';
        column = key;
        render();
        body.querySelector('[aria-sort] button').focus({ preventScroll: true });
      }, '', key !== column ? 'ArrowUpDown' : ascending ? 'ArrowUp' : 'ArrowDown');
      sort.append(sort.firstChild);
      return sort;
    });
    const table = dataTable([...headings, 'Response status'], matches.map(row => {
      const action = () => open(row);
      const bars = box('dash-outcomes');
      for (const [tone, n] of [['success', row.known - row.errors], ['error', row.errors], ['unknown', row.samples - row.known]]) {
        if (!n) continue;
        const part = make('span', null, tone);
        part.style.width = 100 * n / row.samples + '%';
        bars.append(part);
      }
      bars.title = (row.known - row.errors) + ' successful · ' + row.errors + ' non-200 · ' + (row.samples - row.known) + ' unknown';
      bars.setAttribute('role', 'img');
      bars.setAttribute('aria-label', bars.title);
      return { action, values: [button(row.label, action, 'link'), row.samples.toLocaleString(),
        ...[row.average, row.median, row.p95, row.slowest].map(value => formatLatency(value)),
        row.errors ? make('span', String(row.errors), 'status-code error') : row.known ? '0' : '—',
        box('row', bars, icon('ChevronRight', 14))] };
    }));
    table.querySelectorAll('th')[columns.findIndex(([key]) => key === column)].setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
    body.replaceChildren(table);
  }
  field.oninput = render;
  render();
  return box('panel dash-table', head, body,
    box('dash-foot', icon('Info', 15), 'P95 is the 95th percentile. Status bars show 200, non-200 and unknown responses. Select a code to see its measured flows.'));
}

function renderDashboard(mount, { rows, totals, trend }, options) {
  const head = box('dash-head', box('grow', make('h1', 'Request performance'),
    make('p', 'Inbound requests · First request to last response on the same request UID', 'dash-note')),
    button('Back to flows', options.onClose, 'text-btn', 'ArrowLeft'));
  mount.replaceChildren(head, statRow(totals));
  if (!rows.length) {
    const el = empty('No requests measured yet', 'Open a log with inbound request and response pairs to chart their latency.', 'Gauge');
    el.append(button('Open logs', options.onOpenLogs, 'primary', 'FolderOpen'));
    mount.append(el);
    return;
  }
  mount.append(box('dash-charts', trendPanel(trend, options.onSelect), rankingPanel(rows, options.onOpen)),
    breakdownPanel(rows, options.onOpen));
}

if (typeof module !== 'undefined') module.exports = { renderDashboard };
