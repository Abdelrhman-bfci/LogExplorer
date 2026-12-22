'use strict';

// The three lists share one session. Switching the grouping never reads
// another file or adds a second copy of a call to the dashboard.
const groupLabels = { thread: 'Thread', trace: 'Trace ID', span: 'Span ID' };
const groupList = mode => mode === 'thread' ? session.flows : mode === 'trace' ? session.traces : session.spans;
const threadLabel = flow => flow.threads?.length > 1 ? flow.threads.length + ' threads' : flow.thread;

function setGrouping(mode) {
  flows = groupList(mode);
  const controls = byId('grouping');
  controls.hidden = !session.traces?.length;
  controls.replaceChildren();
  for (const [key, label] of Object.entries(groupLabels)) {
    const option = pressed(button(label, () => switchGroup(key)), key === mode);
    option.disabled = !groupList(key)?.length;
    option.title = option.disabled ? 'No matching ' + label.toLowerCase() + 's in these logs' : 'Group by ' + label;
    controls.append(option);
  }
  byId('list-heading').textContent = mode === 'trace' ? 'Traces' : mode === 'span' ? 'Spans' : 'Flows';
  search.placeholder = controls.hidden ? 'Search flows, UID, service…' : 'Search trace, span, UID, thread…';
  search.setAttribute('aria-label', search.placeholder);
}

function switchGroup(mode, target) {
  const previous = selected;
  if (!groupList(mode)?.length || (!target && groupList(mode) === flows)) return;
  byId('expanded').close();
  byId('drawer').close();
  setGrouping(mode);
  search.value = '';
  dashboardSelection = null;
  stateFilter = 'all';
  pressed(starFilter, false);
  activeTab = 'Events';
  // Retain the selected trace when moving between its worker and span views.
  if (!target && previous?.traceId) {
    const same = flows.filter(f => f.traceId === previous.traceId);
    target = same.find(f => f.spanIds?.includes(previous.spanIds?.[0])) ||
      same.find(f => f.spanIds?.some(id => previous.spanIds?.includes(id))) || same[0];
  }
  filterFlows(target);
  if (target) list.children[matches.indexOf(target) % pageSize]?.scrollIntoView({ block: 'nearest' });
  if (target && mobile.matches) closeRail();
}

function traceLink(mode, flow, spanId) {
  const id = mode === 'trace' ? flow.traceId : spanId;
  const target = groupList(mode)?.find(f => f.traceId === flow.traceId && f.id === id);
  const label = groupLabels[mode];
  const link = target && target !== selected ? button(id, () => switchGroup(mode, target), 'link mono') : make('code', id);
  link.title = id;
  return box('row trace-id-link', link, copyButton(id, 'Copy ' + label));
}

function traceMetadata(flow) {
  const row = box('correlation');
  if (flow.traceId && flow.scope !== 'trace' && flow.id !== flow.traceId) {
    row.append(box('row', icon('Route', 14), 'Trace ID', traceLink('trace', flow)));
  }
  if (flow.scope !== 'span' && flow.spanIds?.length) {
    if (flow.spanIds.length === 1) {
      row.append(box('row', icon('GitBranch', 14), 'Span ID', traceLink('span', flow, flow.spanIds[0])));
    } else {
      const select = make('select');
      select.setAttribute('aria-label', 'Open span by ID');
      select.add(new Option(flow.spanIds.length + ' spans', ''));
      for (const id of flow.spanIds) select.add(new Option(id, id));
      select.onchange = () => {
        const target = session.spans.find(s => s.traceId === flow.traceId && s.spanId === select.value);
        if (target) switchGroup('span', target);
      };
      row.append(box('row span-select', icon('GitBranch', 14), select));
    }
  }
  if (flow.records) {
    const parent = flow.scope === 'span' && flow.records.find(r => r.parentSpanId)?.parentSpanId;
    if (parent) row.append(box('row', icon('CornerLeftUp', 14), 'Parent', traceLink('span', flow, parent)));
    row.append(make('span', flow.records.length.toLocaleString() + (flow.records.length === 1 ? ' record' : ' records')));
  }
  return row;
}

function spanTimeline(flow) {
  const spans = session.spans.filter(s => s.traceId === flow.traceId).sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
  const list = box('span-timeline');
  const ids = new Set(spans.map(s => s.spanId));
  for (const span of spans) {
    const parent = span.records.find(r => r.parentSpanId)?.parentSpanId;
    const child = ids.has(parent);
    const row = button('', () => switchGroup('span', span), 'span-item');
    const bar = make('span');
    if (flow.duration > 0 && span.start != null) {
      bar.style.left = (span.start - flow.start) / flow.duration * 100 + '%';
      bar.style.width = (span.duration || 0) / flow.duration * 100 + '%';
    }
    const name = box('span-name', make('strong', span.code), make('code', span.spanId));
    row.append(icon(child ? 'CornerDownRight' : 'GitBranch', 16), name,
      make('span', threadLabel(span) || '—', 'span-worker'), box('span-track', bar),
      make('span', span.records.length > 1 ? duration(span.duration) : '1 record'), icon('ChevronRight', 15));
    row.title = [span.spanId, parent && 'Parent ' + parent, ...span.threads, 'Open span'].filter(Boolean).join(' · ');
    list.append(row);
  }
  list.append(make('p', 'Each bar runs from the first to the last logged record. Select a span to inspect it.', 'span-hint'));
  return list;
}

function addTraceRecords(flow, area) {
  const body = box('trace-records');
  let page = 0;
  const size = 100;
  function render() {
    const records = flow.records.slice(page * size, (page + 1) * size);
    const rows = records.map((r, i) => {
      const ref = { source: r.source, line: r.line };
      const action = () => openLogEvidence({ kind: 'record', code: r.component || 'Log record', refs: [ref], index: page * size + i }, ref);
      const link = button('Line ' + r.line, action, 'link', 'FileText');
      link.dataset.record = page * size + i;
      const stamp = subtext(make('span', time(r.time), 'mono'), r.thread, 'Thread');
      const logger = make('span', display(r.component), 'record-logger');
      if (r.component) logger.title = r.component;
      return { action, values: [stamp, logger, r.spanId ? traceLink('span', flow, r.spanId) : null, subtext(link, r.source)] };
    });
    body.replaceChildren(dataTable(['Time / Thread', 'Logger', 'Span ID', 'Source'], rows));
    if (flow.records.length > size) {
      const prev = iconButton('Previous records', 'ChevronLeft', () => { page--; render(); });
      const next = iconButton('Next records', 'ChevronRight', () => { page++; render(); });
      prev.disabled = !page;
      next.disabled = (page + 1) * size >= flow.records.length;
      body.prepend(box('row record-page', 'Page ' + (page + 1) + ' of ' + Math.ceil(flow.records.length / size), prev, next));
    }
  }
  body.showRecord = index => {
    page = Math.floor(index / size);
    render();
    body.querySelector('[data-record="' + index + '"]')?.focus();
  };
  area.append(body);
  render();
}
