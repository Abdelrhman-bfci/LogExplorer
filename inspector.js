'use strict';

function eventType(e) {
  const kind = kindOf(e);
  return box('kind ' + kind, icon(kind === 'request' ? 'ArrowUpRight' : 'ArrowDownLeft', 14), titleCase(kind));
}
function routeLabel(e) {
  const parts = [e.caller, e.service];
  if (kindOf(e) === 'response') parts.reverse();
  const el = box('route', make('span', shortService(parts[0])), icon('ArrowRight', 14), make('span', shortService(parts[1])));
  el.title = parts.map(display).join(' → ');
  return el;
}
function callForEvent(flow, event) {
  if (event.kind === 'payload') return event;
  return flow.integrations.find(c => c.messages.some(m => m === event ||
    (m.kind === event.kind && refs(m) === refs(event)))) || event;
}

function clientDetails(call) {
  const url = call.clientUrl
    ? box('client-url', make('code', call.clientUrl), copyButton(call.clientUrl, 'Copy client URL'))
    : make('span', 'Not logged', 'muted');
  const result = box('call-result', statusCode(call.status),
    make('span', call.statusMessage || (call.status ? 'No message logged' : 'No status logged'), call.statusMessage ? '' : 'muted'));
  const grid = detailsGrid([['Receiver code', call.receiver || 'Not logged'], ['Response status', result], ['Client URL', url]]);
  grid.classList.add('client-details');
  return grid;
}

function subtext(main, text, label = '') {
  if (!text) return main;
  const sub = make('span', text, 'cell-sub');
  sub.title = label ? label + ' · ' + text : text;
  if (label) sub.setAttribute('aria-label', sub.title);
  return box('cell-pair', main, sub);
}
function resultCell(call) {
  return subtext(statusCode(call.status), call.statusMessage, 'Status message');
}

function traceFields(e) {
  const fields = [];
  if (e.traceId) fields.push(['Trace ID', traceLink('trace', e)]);
  if (e.spanId) fields.push(['Span ID', traceLink('span', e, e.spanId)]);
  if (e.parentSpanId) fields.push(['Parent span ID', traceLink('span', e, e.parentSpanId)]);
  return fields;
}
function linkDescription(e) {
  if (!e.request && !e.async && e.traceId) return 'Logged trace context';
  if (!e.request && !e.async && e.thread) return 'Inferred from same thread';
  return e.inferred ? 'Inferred from same thread' : 'Explicit UID';
}
function eventDetails(e) {
  const link = field => display(e[field]) + (e[field + 'Linked'] ? ' (linked)' : '');
  const details = make('details', null, 'event-details');
  details.append(make('summary', 'Event details'), detailsGrid([
    ['Time', dateTime(e.time)], ['Route', routeLabel(e)],
    ...(e.kind === 'response' ? [['Event status', statusCode(e.status)], ['Status message', e.statusMessage]] : []),
    ['Request UID', e.request], ['Async UID', e.async], ['Sender code', link('sender')], ['Receiver code', link('receiver')],
    ['Thread', e.thread], ...traceFields(e), ['Flow link', linkDescription(e)],
    ['Event source', refs(e)], ['Payload source', e.payload ? e.payload.source + ':' + e.payload.line + (e.payload.linked ? ' (linked)' : '') : null]
  ]));
  return details;
}

function codeLines(text, format) {
  const pre = make('pre', null, 'code');
  if (format === 'Text' || text.length > 400000) {
    pre.textContent = text;
    return pre;
  }
  const expr = format === 'XML' ? /<\/?[\w:.-]+|\/?\>|"[^"]*"|'[^']*'/g : /"(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d[\d.Ee+-]*/g;
  for (const line of text.split('\n')) {
    const row = make('code');
    let pos = 0;
    for (const m of line.matchAll(expr)) {
      const end = m.index + m[0].length;
      if (pos < m.index) row.append(line.slice(pos, m.index));
      const quoted = /^["']/.test(m[0]);
      const key = format === 'XML' ? !quoted : quoted && /^\s*:/.test(line.slice(end));
      row.append(make('span', m[0], key ? 'syntax-key' : quoted ? 'syntax-value' : 'syntax-literal'));
      pos = end;
    }
    row.append(line.slice(pos));
    pre.append(row);
  }
  return pre;
}

// Highlight matches in-place without interpreting any log text as HTML.
// The limit bounds DOM work on very repetitive payloads.
function textSearch(pane, name) {
  const field = make('input');
  field.type = 'search';
  field.placeholder = 'Find in ' + name;
  field.setAttribute('aria-label', field.placeholder);
  const count = make('span', null, 'muted');
  count.setAttribute('aria-live', 'polite');
  let hits = [], index = 0, timer;
  function move(delta) {
    if (!hits.length) return;
    hits[index].classList.remove('current');
    index = (index + hits.length + delta) % hits.length;
    const mark = hits[index];
    mark.classList.add('current');
    count.textContent = (index + 1) + ' / ' + hits.length + (hits.length === 500 ? '+' : '');
    mark.scrollIntoView({ block: 'center', inline: 'center' });
  }
  function refresh() {
    clearTimeout(timer);
    for (const mark of hits) {
      const parent = mark.parentNode;
      mark.replaceWith(mark.textContent);
      parent.normalize();
    }
    hits = [];
    index = 0;
    count.textContent = '';
    const query = field.value;
    if (query) {
      const walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
      const pattern = new RegExp(RegExp.escape(query), 'gi');
      let text;
      while ((text = walker.nextNode()) && hits.length < 500) {
        if (text.parentNode.tagName === 'MARK') continue;
        pattern.lastIndex = 0;
        const found = pattern.exec(text.data);
        if (!found) continue;
        const match = text.splitText(found.index);
        match.splitText(found[0].length);
        const mark = make('mark', match.data);
        match.replaceWith(mark);
        hits.push(mark);
      }
      if (!hits.length) count.textContent = 'No matches';
    }
    prev.disabled = next.disabled = !hits.length;
    move(0);
  }
  const prev = iconButton('Previous match', 'ChevronUp', () => move(-1));
  const next = iconButton('Next match', 'ChevronDown', () => move(1));
  const close = iconButton('Close search', 'X', () => {
    field.value = '';
    refresh();
    bar.hidden = true;
    trigger.focus();
  });
  const bar = box('find-bar', icon('Search', 15), field, count, prev, next, close);
  bar.hidden = true;
  const trigger = iconButton('Find in ' + name + ' (⌘/Ctrl F)', 'Search', () => {
    bar.hidden = false;
    field.focus();
    field.select();
  });
  trigger.id = 'find-' + name;
  field.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 120);
  };
  field.onkeydown = event => {
    if (event.key === 'Enter') move(event.shiftKey ? -1 : 1);
    if (event.key === 'Escape') {
      event.preventDefault();
      close.click();
    }
  };
  return { trigger, bar, refresh };
}

async function showPayload(e, host) {
  const details = eventDetails(e);
  if (!e.payload) {
    details.open = true;
    host.append(details, empty('Payload unavailable', 'No matching JSON or XML body was found for this event.', 'FileQuestionMark'));
    return;
  }
  host.append(details);
  const { format, id } = e.payload;
  let raw;
  try {
    raw = await readBody(id);
    if (typeof raw !== 'string') throw new Error();
  } catch {
    host.append(empty('Payload unavailable', 'Reopen the source log and try again.', 'FileQuestionMark'));
    return;
  }
  if (!host.isConnected) return;
  showDocument(raw, format, host);
}

function showDocument(raw, format, host) {
  let pretty;
  try {
    if (format === 'JSON') pretty = prettyJson(raw);
    if (format === 'XML') pretty = prettyXml(raw);
  } catch {
    host.append(make('p', 'This body could not be formatted. Showing the original text.', 'warning'));
  }
  let value = pretty ?? raw;
  const pane = box('code-pane');
  const toolbar = box('payload-tools', make('strong', format, 'format'));
  if (pretty != null) toolbar.append(selectBox([['pretty', 'Formatted'], ['raw', 'Raw']], 'pretty', mode => {
    value = mode === 'raw' ? raw : pretty;
    paint();
  }));
  const wrap = iconButton('Wrap lines', 'WrapText', () => {
    const enabled = pane.classList.toggle('wrap');
    pressed(wrap, enabled);
    localStorage.setItem('wrapPayloads', String(enabled));
  });
  pressed(wrap, pane.classList.toggle('wrap', localStorage.getItem('wrapPayloads') === 'true'));
  const find = textSearch(pane, 'payload');
  toolbar.append(box('spacer'), find.trigger, wrap, copyButton(() => value, 'Copy displayed payload', true));
  function paint() {
    pane.replaceChildren(codeLines(value, format));
    pane.scrollTo(0, 0);
    find.refresh();
  }
  host.append(toolbar, find.bar, pane);
  paint();
}

function inspectEvent(flow, initial) {
  const pair = callForEvent(flow, initial).messages || [initial];
  const content = openDrawer('Event payload', shortService(initial.service) + ' · ' + display(initial.request), 'CodeXml');
  content.classList.add('inspector');
  const tabs = box('message-tabs');
  const body = box('message-body');
  function pick(i) {
    const event = pair[i];
    [...tabs.children].forEach((b, j) => pressed(b, i === j));
    const host = box('payload-host');
    const subtitle = box('event-meta', make('strong', event.code), make('span', time(event.time), 'mono muted'));
    if (event.status && event.caller !== 'Gateway') subtitle.append(statusCode(event.status));
    if (event.inferred) subtitle.append(make('span', 'Inferred', 'confidence'));
    body.replaceChildren(subtitle);
    if (event.caller === 'Gateway') body.append(clientDetails(callForEvent(flow, event)));
    body.append(host);
    showPayload(event, host);
  }
  pair.forEach((e, i) => {
    const b = button(titleCase(kindOf(e)), () => pick(i), '', kindOf(e) === 'request' ? 'ArrowUpRight' : 'ArrowDownLeft');
    b.append(make('span', e.payload?.format || '—', 'count'));
    b.title = e.code + ' · ' + time(e.time);
    tabs.append(b);
  });
  content.append(tabs, body);
  // Electron may clone shared objects while crossing the isolated preload bridge.
  const index = pair.findIndex(e => e === initial || (e.kind === initial.kind && e.time === initial.time && refs(e) === refs(initial)));
  pick(Math.max(0, index));
}
function inspectCall(flow, call) {
  const content = openDrawer(call.service, display(call.caller) + ' → ' + display(call.service), serviceStyle(call.service)[0]);
  const issues = flow.issues.filter(i => issueBelongsToCall(i, call));
  const evidence = call.messages.flatMap(m => m.refs.map(r => r.source + ':' + (r.routeLine || r.line))).join(', ');
  if (call.caller === 'Gateway') content.append(clientDetails(call));
  const status = call.caller === 'Gateway' ? [] : [['Business status', statusCode(call.status)], ['Status message', call.statusMessage]];
  const urlRefs = call.messages.flatMap(m => m.refs.filter(r => r.urlLine).map(r => r.source + ':' + r.urlLine));
  content.append(detailsGrid([['Request UID', call.request], ...status, ...(urlRefs.length ? [['URL source', urlRefs.join(', ')]] : []), ['Duration', duration(call.duration)],
    ['Completeness', call.complete ? 'Complete' : 'Partial'], ['Evidence', evidence]]), make('h3', 'Messages'));
  for (const event of call.messages) {
    const btn = button('', () => inspectEvent(flow, event), 'call-message');
    btn.append(eventType(event), make('strong', event.code), box('spacer'), make('span', event.payload?.format || 'Details', 'muted'), icon('ChevronRight', 15));
    content.append(btn);
  }
  content.append(make('h3', 'Linked issues'));
  if (!issues.length) content.append(make('p', 'No issue linked to this request.', 'muted'));
  for (const issue of issues) content.append(issueInfo(issue, flow));
}
function sourceLinks(event) {
  if (!event.refs?.length) return null;
  const sources = box('issue-sources');
  for (const ref of event.refs) {
    const link = button('', () => openLogEvidence(event, ref), 'link issue-source', 'FileText');
    link.append(make('span', ref.source + ':' + ref.line));
    link.title = 'Open original log at line ' + ref.line;
    sources.append(link);
  }
  return sources;
}
function issueInfo(e, flow) {
  const heading = box('row', icon('CircleAlert'), make('strong', e.code), make('span', time(e.time), 'mono'));
  const open = () => openLogEvidence(e, e.refs[0]);
  if (e.refs?.length) {
    const view = button('View in log', open, 'text-btn view-issue', 'FileSearch');
    view.title = 'Open ' + e.code + ' at ' + e.refs[0].source + ':' + e.refs[0].line;
    view.setAttribute('aria-label', 'View in log · ' + e.code + ' · Line ' + e.refs[0].line);
    heading.append(view);
  }
  if (window.logExplorer?.issueFix) heading.append(issueFixButton(e, flow));
  const card = box('issue-card', heading,
    detailsGrid([['Service', e.service], ...traceFields(e), ['Link', linkDescription(e)], ['Request UID', e.request],
      ...(e.kind === 'response' ? [['Business status', statusCode(e.status)], ['Status message', e.statusMessage]] : [['Exception UID', e.exceptionId], ['Site', e.site], ['HTTP', e.http], ['Causes', e.causes?.join(' → ')]]),
      ['Source', sourceLinks(e)]]));
  if (e.refs?.length) card.onclick = event => {
    if (!event.target.closest('button') && !window.getSelection()?.toString()) open();
  };
  return card;
}
function addEvents(flow, area) {
  const items = eventItems(flow);
  if (!items.length) return area.append(empty('No messages', 'No request or response events were linked.', 'List'));
  const filter = make('select');
  filter.setAttribute('aria-label', 'Filter events');
  for (const [value, name] of [['all', 'Type'], ['request', 'Request'], ['response', 'Response']]) filter.add(new Option(name, value));
  const type = box('type-select', filter, icon('ChevronDown', 13));
  const slot = box('event-slot');
  function render() {
    const rows = items.filter(e => filter.value === 'all' || filter.value === kindOf(e)).map(e => {
      const action = () => inspectEvent(flow, e);
      const payload = button(e.payload?.format || 'Details', action, 'payload-link', e.payload?.format === 'JSON' ? 'Braces' : e.payload ? 'CodeXml' : 'Info');
      payload.title = 'Inspect ' + kindOf(e) + ' · ' + e.code;
      const code = box('event-code', make('strong', e.code));
      if (e.inferred) code.append(make('span', 'Inferred', 'confidence'));
      const internal = e.caller === 'Gateway' && kindOf(e) === 'request';
      const call = internal ? callForEvent(flow, e) : e;
      const message = internal ? subtext(code, 'Receiver · ' + (call.receiver || 'Not logged')) : code;
      const route = internal ? subtext(routeLabel(e), call.clientUrl || 'URL not logged', 'Client URL') : routeLabel(e);
      const stamp = make('span', time(e.time), 'mono');
      return { action, values: [flow.scope ? subtext(stamp, e.thread, 'Thread') : stamp, eventType(e), message, route, resultCell(call), payload, icon('ChevronRight', 15)] };
    });
    slot.replaceChildren(dataTable(['Time', type, 'Message code', 'Route', 'Response status', 'Payload', ''], rows));
    if (!rows.length) slot.append(empty('No matching events', 'Select another type to see messages.'));
  }
  filter.onchange = render;
  area.append(slot);
  render();
}

function addConfigurations(flow, area) {
  const items = configItems(flow);
  if (!items.length) return area.append(empty('No linked configuration', 'No recognized settings or context were observed in this flow.', 'SlidersHorizontal'));
  const field = make('input');
  field.type = 'search';
  field.placeholder = 'Search settings, values or sources';
  field.setAttribute('aria-label', 'Search configuration');
  const search = make('label', null, 'search-box');
  search.append(icon('Search'), field);
  const list = box('config-list');
  const count = make('span', null, 'muted');
  count.setAttribute('aria-live', 'polite');
  const toggle = button('Collapse groups', () => {
    const open = !list.querySelector('.config-group[open]');
    for (const group of list.children) group.open = open;
    updateToggle();
  }, 'text-btn', 'ListTree');
  function updateToggle() {
    toggle.lastChild.textContent = list.querySelector('.config-group[open]') ? 'Collapse groups' : 'Expand groups';
  }
  const groups = new Map();
  for (const [index, e] of items.entries()) {
    const name = e.category || e.component || e.description || 'Configuration';
    if (!groups.has(name)) groups.set(name, []);
    const text = [name, e.value, e.name, e.description, e.endpoint, refs(e)].join(' ').toLowerCase();
    groups.get(name).push({ e, text, index });
  }
  const ordered = [...groups].sort(([a], [b]) => Number(a === 'Observed context') - Number(b === 'Observed context'));
  function render() {
    list.replaceChildren();
    const words = field.value.trim().toLowerCase().split(/\s+/);
    let found = 0;
    for (const [name, events] of ordered) {
      const matches = events.filter(item => words.every(word => item.text.includes(word)));
      found += matches.length;
      if (!matches.length) continue;
      const group = make('details', null, 'config-group');
      group.open = true;
      const title = make('summary');
      title.append(icon(name === 'Observed context' ? 'ScanEye' : 'Settings2'), make('strong', name), make('span', matches.length, 'count'), box('spacer'), icon('ChevronDown', 15));
      group.append(title);
      group.ontoggle = updateToggle;
      for (const { e, index } of matches) {
        const item = make('details', null, 'setting');
        item.dataset.configIndex = index;
        const summary = make('summary');
        const name = make('span', e.name);
        const property = /^(?:fileUrl|dbUrl|resolved)$/i.test(e.name) && e.description;
        summary.append(icon('ChevronRight', 14), subtext(name, property), make('code', display(e.value), 'setting-value'),
          make('span', e.inferred ? 'Inferred' : 'Explicit', 'confidence' + (e.inferred ? '' : ' explicit')));
        item.append(summary);
        item.ontoggle = () => {
          if (!item.open || item.childElementCount > 1) return;
          const pairs = [['Description', e.description], ['Component', e.component], ['Endpoint', e.endpoint],
            ['Next observed call', e.category ? null : nextConfigCall(e, flow)],
            ...traceFields(e), ['Link', linkDescription(e)],
            ['Logged at', time(e.time)], ['Source', sourceLinks(e)]];
          item.append(detailsGrid(pairs.filter(([, value]) => value != null)));
        };
        group.append(item);
      }
      list.append(group);
    }
    count.textContent = found + ' of ' + items.length + ' shown';
    toggle.hidden = !found;
    if (!found) list.append(empty('No matching settings', 'Try a different name, value or source line.'));
    updateToggle();
  }
  field.oninput = render;
  area.append(box('config-tools', search, count, box('spacer'), toggle), list);
  render();
}
