'use strict';

let lastComparison;
const compareDialog = byId('comparison');
compareDialog.addEventListener('close', () => {
  if (!compareDialog.open) compareDialog.replaceChildren();
});

function flowIdLabel(flow) {
  if (flow.threadOnly) return 'Thread ID';
  return flow.scope ? groupLabels[flow.scope] : flow.id === flow.traceId ? 'Trace ID' : flow.hasAsync ? 'Async UID' : 'Request UID';
}
function compareBadge(flow) {
  return box('badge ' + flow.state, icon(stateIcons[flow.state], 13), [stateNames[flow.state], flow.status].filter(Boolean).join(' · '));
}
function openComparison(initial, other, addedSources) {
  const mode = initial.scope || 'thread';
  const pool = groupList(mode);
  let a = initial, b = other || (lastComparison?.includes(a) ? lastComparison.find(f => f !== a) : null);
  let picking = b ? null : 'B';
  let tab = 'calls', changedOnly = false;
  const sources = new Map();
  let valuesOnly = true, formatXml = false;
  const wrap = box('compare-wrap');
  const close = iconButton('Close comparison', 'X', () => compareDialog.close());
  const title = make('h2', 'Compare flows');
  title.id = 'compare-title';
  const header = box('row compare-head', box('tile violet', icon('GitCompareArrows', 20)), title, box('spacer'));
  const error = make('p', '', 'add-log-error');
  const add = button(session.sample ? 'Open your logs' : 'Add logs', () => {
    if (session.sample) return byId('open').click();
    const before = session.files.length;
    addLogFiles(error, () => {
      const candidates = groupList(mode);
      const first = comparison.restore(a, candidates);
      if (!first) return notice('The first flow changed. Select it again to compare.');
      openComparison(first, null, session.files.slice(before));
    });
  }, 'compare-trigger', session.sample ? 'FolderOpen' : 'FilePlus2');
  const content = box('compare-content');
  compareDialog.replaceChildren(wrap);
  wrap.append(header, error, content);
  if (!compareDialog.open) compareDialog.showModal();

  function view(f, raw) {
    compareDialog.close();
    rawMode = raw;
    activeTab = 'Events';
    selectFlow(f);
    closeRail();
  }
  function card(f, side) {
    const tag = make('span', side, 'side-tag');
    const edit = button('Change', () => { picking = side; addedSources = null; paint(); }, 'link', 'ChevronDown');
    edit.hidden = !b;
    const selectedSide = picking === side;
    if (!f || selectedSide) {
      const placeholder = box('compare-card side-' + side + ' picking', tag, make('strong', 'Choose flow ' + side));
      if (f) placeholder.append(box('spacer'), button('Cancel', () => { picking = null; paint(); }, 'link'));
      return placeholder;
    }
    const name = button(f.code, () => view(f, false), 'compare-name');
    name.title = 'Open this flow';
    const source = make('span', comparison.sourceNames(f).join(', '), 'ellipsis');
    source.title = source.textContent;
    const code = make('code', f.id, 'ellipsis');
    code.title = f.id;
    const thread = make('span', threadLabel(f) || 'Unknown thread', 'ellipsis');
    thread.title = f.threads?.join(', ') || thread.textContent;
    return box('compare-card side-' + side,
      box('row', tag, name, compareBadge(f), box('spacer'), make('strong', duration(f.duration), 'compare-time'), edit),
      box('row', icon('Cpu', 14), thread, make('span', '·'), make('span', dateTime(f.start))),
      box('row', make('span', flowIdLabel(f)), code, copyButton(f.id, 'Copy ' + flowIdLabel(f))),
      box('row', icon('FileText', 14), source, box('spacer'), button('Raw log', () => view(f, true), 'link')));
  }

  function picker() {
    const anchor = picking === 'B' ? a : b;
    const input = make('input');
    input.type = 'search';
    input.placeholder = 'Search by Async UID, thread, message, trace or file…';
    input.setAttribute('aria-label', 'Search comparison flows');
    const file = make('select');
    file.setAttribute('aria-label', 'Filter by log file');
    file.add(new Option('All files', ''));
    if (addedSources?.length) file.add(new Option('Newly added files', 'new'));
    session.files.forEach((source, i) => file.add(new Option(source, String(i))));
    if (addedSources?.length) file.value = 'new';
    const same = comparison.operation(anchor.code);
    const candidates = pool.filter(f => f !== anchor);
    // Preserve the explorer's order within both sets of candidates.
    candidates.sort((x, y) => Number(comparison.operation(y.code) === same) - Number(comparison.operation(x.code) === same));
    const list = box('compare-options');
    const count = make('span', '', 'muted');
    const note = make('span', 'Same operation first', 'muted');
    const filter = box('row compare-filters', box('search-box', icon('Search'), input), file);
    const more = button('Show more', () => show(limit + 60), 'text-btn');
    let limit;
    function show(size = 60) {
      limit = size;
      const search = input.value.trim().toLowerCase().split(/\s+/);
      const names = file.value === 'new' ? addedSources : file.value ? [session.files[Number(file.value)]] : null;
      const filtered = candidates.filter(f => (!names || f.logRanges.some(r => names.includes(r.source))) &&
        search.every(t => f.searchable.includes(t)));
      count.textContent = filtered.length.toLocaleString() + ' available';
      list.replaceChildren();
      for (const f of filtered.slice(0, limit)) {
        const row = button('', () => {
          if (picking === 'A') a = f;
          else b = f;
          picking = null;
          changedOnly = false;
          paint();
        }, 'compare-option');
        const id = make('code', f.id, 'ellipsis');
        const name = make('strong', f.code, 'ellipsis');
        const files = make('span', comparison.sourceNames(f).join(', '), 'ellipsis muted');
        const worker = make('span', threadLabel(f) || 'Unknown thread', 'ellipsis');
        row.append(box('option-title', name, make('span', dateTime(f.start), 'muted')),
          box('option-id', box('row', icon('Cpu', 13), worker, make('span', '· ' + flowIdLabel(f), 'muted')), id),
          files, compareBadge(f), make('strong', duration(f.duration)), icon('ChevronRight', 16));
        row.title = [f.code, worker.textContent, f.id, files.textContent].join(' · ');
        list.append(row);
      }
      if (!filtered.length) list.append(empty('No other matching flows', 'Try all files, clear your search or add another log.', 'FileSearch'));
      if (filtered.length > limit) list.append(more);
    }
    input.oninput = file.onchange = () => { show(); list.scrollTop = 0; };
    input.onkeydown = e => { if (e.key === 'Enter') list.querySelector('.compare-option')?.click(); };
    show();
    content.append(filter, box('row compare-count', count, box('spacer'), note), list);
    input.focus();
  }

  function paint() {
    header.replaceChildren(header.firstChild, title, box('spacer'), add);
    if (!picking) header.append(chatButton(a, b));
    header.append(close);
    const swap = iconButton('Swap flows A and B', 'ArrowLeftRight', () => { [a, b] = [b, a]; paint(); });
    swap.disabled = !!picking;
    content.replaceChildren(box('compare-pair', card(a, 'A'), swap, card(b, 'B')));
    if (picking) return picker();
    lastComparison = [a, b];
    let report = comparison.data(a, b, valuesOnly);
    const tabs = box('tabs compare-tabs');
    const area = box('compare-results');
    const difference = comparison.elapsed(b.duration, a.duration);
    const delta = difference == null ? 'Duration unavailable' : !difference ? 'Same duration' :
      'B is ' + duration(Math.abs(difference)) + (difference > 0 ? ' slower' : ' faster');
    const summary = box('row compare-summary', icon('Timer', 16), make('strong', delta),
      make('span', '·'), make('span', a.issues.length + ' → ' + b.issues.length + ' issues'));
    const filter = make('input');
    filter.type = 'checkbox';
    filter.checked = changedOnly;
    let original;
    const focus = selectBox([['values','Values & logic'], ['all','All differences']], valuesOnly ? 'values' : 'all', choice => {
      valuesOnly = choice === 'values';
      report = comparison.data(a, b, valuesOnly);
      filter.onchange();
    });
    focus.title = 'Values & logic ignores recognized execution times, worker names and correlation IDs';
    filter.onchange = () => {
      changedOnly = filter.checked;
      if (tab === 'original') original.filter();
      else render();
    };
    const format = selectBox([['raw', 'Raw', 'FileText'], ['xml', 'Format XML', 'CodeXml']], formatXml ? 'xml' : 'raw', mode => {
      formatXml = mode === 'xml';
      original?.format(formatXml);
    });
    format.classList.add('original-mode');
    format.title = 'Switch both logs between original text and indented XML';
    summary.append(box('spacer'), focus, format, checkLine(filter, 'Differences only'));
    const kinds = [['calls', 'Calls', 'Workflow'], ['events', 'Events', 'List'],
      ['settings', 'Configuration', 'SlidersHorizontal'], ['issues', 'Issues', 'CircleAlert'],
      ['original', 'Original log', 'FileDiff']];
    for (const [key, label, symbol] of kinds) {
      const el = button(label, () => { tab = key; render(); }, '', symbol);
      if (report[key]) el.append(make('span', report[key].length, 'count'));
      tabs.append(el);
    }
    content.append(summary, tabs, area);
    function render() {
      [...tabs.children].forEach((button, i) => pressed(button, kinds[i][0] === tab));
      focus.hidden = tab === 'original';
      format.hidden = !focus.hidden;
      area.scrollTop = 0;
      area.replaceChildren();
      if (tab === 'original') {
        const host = box('original-diff');
        area.append(host);
        original = renderOriginalDiff(a, b, host, sources, filter, formatXml);
        return;
      }
      original = null;
      const rows = report[tab].filter(row => !changedOnly || row.change !== 'Same');
      if (!rows.length) return area.append(empty(changedOnly ? 'No differences in this view' : 'No records in this view',
        changedOnly ? 'Clear Differences only to see all rows.' : 'Check another tab or open the raw logs.', 'ListChecks'));
      if (tab === 'events') area.append(make('p', (valuesOnly ? 'Execution times and correlation IDs are ignored.' : 'Differences include relative times and original payload text.') + ' Expand an event to compare formatted bodies.', 'compare-note'));
      const first = { calls: 'Operation', events: 'Event', settings: 'Setting', issues: 'Issue' }[tab];
      area.append(box('compare-row compare-labels', make('span', first), make('span', 'A · ' + a.code),
        make('span', 'B · ' + b.code), make('span', tab === 'calls' && !valuesOnly ? 'B − A' : 'Difference')));
      const batch = start => {
        for (const row of rows.slice(start, start + 100)) area.append(comparisonRow(tab, row, valuesOnly));
        if (start + 100 < rows.length) {
          const more = button('Show more', () => { more.remove(); batch(start + 100); }, 'text-btn');
          area.append(more);
        }
      };
      batch(0);
    }
    render();
  }
  paint();
}

function comparedText({a, b}, changed, valuesOnly) {
  const parts = changed ? comparison.inlineDiff(a?.text ?? '', b?.text ?? '', valuesOnly && a, valuesOnly && b) : null;
  return [a,b].map((line,i) => {
    const code = make('code');
    if (parts) parts[i].forEach((text, j) => code.append(j % 2 && text.trim() ? make('mark', text) : text));
    else code.textContent = line?.text || '';
    return code;
  });
}

function renderOriginalDiff(a, b, host, sources, changedOnly, formatXml) {
  const files = box('original-files');
  const pane = box('original-lines');
  const controls = box('row original-tools');
  const hint = make('span', 'Ignoring timestamps, task IDs and correlation IDs', 'muted');
  const xmlStatus = make('span', '', 'xml-status');
  xmlStatus.setAttribute('role', 'status');
  const counter = make('strong', '');
  counter.setAttribute('aria-live', 'polite');
  const prev = iconButton('Previous difference', 'ChevronUp', () => jump(-1));
  const next = iconButton('Next difference', 'ChevronDown', () => jump(1));
  const pageText = make('span', '', 'muted');
  const back = iconButton('Previous page', 'ChevronLeft', () => page(start - size));
  const more = iconButton('Next page', 'ChevronRight', () => page(start + size));
  const paging = box('row', back, pageText, more);
  const full = iconButton('Expand log comparison', 'Maximize2', () => {
    const on = host.classList.toggle('expanded');
    full.replaceChildren(icon(on ? 'Minimize2' : 'Maximize2'));
    full.title = on ? 'Restore log comparison' : 'Expand log comparison';
    full.setAttribute('aria-label', full.title);
  });
  controls.append(hint, xmlStatus, box('spacer'), paging, counter, prev, next, full);
  host.append(controls, files, pane);
  let request = 0, inputs, all, rows, changes, start, cursor;
  const size = 200;

  for (const [flow, side] of [[a, 'A'], [b, 'B']]) {
    const file = make('select');
    file.setAttribute('aria-label', 'Source for flow ' + side);
    for (const { source } of flow.logRanges) file.add(new Option(source, source));
    file.disabled = file.options.length <= 1;
    if (sources.has(flow)) file.value = sources.get(flow);
    sources.set(flow, file.value);
    file.onchange = () => { sources.set(flow, file.value); load(); };
    files.append(box('row side-' + side, make('span', side, 'side-tag'), file));
  }
  async function read(flow) {
    const file = flow.logRanges.find(f => f.source === sources.get(flow));
    if (!file?.ranges.length) throw new Error('Missing source');
    const reader = session.readLog || window.logExplorer.readLog;
    const text = await reader(session.files.indexOf(file.source), flow.logIndex ?? session.flows.indexOf(flow));
    if (typeof text !== 'string') throw new Error('Source unavailable');
    return { text, numbers: sourceLineNumbers(file.ranges), thread: flow.thread };
  }
  async function load() {
    const run = ++request;
    inputs = all = null;
    xmlStatus.textContent = '';
    prev.disabled = next.disabled = paging.hidden = true;
    counter.textContent = 'Reading source lines…';
    pane.replaceChildren();
    try {
      const pair = await Promise.all([read(a), read(b)]);
      if (!host.isConnected || run !== request) return;
      inputs = pair;
      format(formatXml);
    } catch {
      if (!host.isConnected || run !== request) return;
      counter.textContent = 'Source unavailable';
      pane.replaceChildren(empty('Could not read both logs', 'Check the selected files or reopen them if they changed.', 'FileWarning'));
    }
  }
  function format(xml) {
    formatXml = xml;
    if (!inputs) return;
    // Formatting a compact payload can create hundreds of extra rows. Use
    // the original file position to restore the selected change or viewport.
    const active = all && cursor >= 0;
    const top = pane.getBoundingClientRect().top;
    const visible = all && [...pane.children].findIndex(el => el.getBoundingClientRect().bottom > top);
    const anchor = all && rows[active ? changes[cursor] : start + Math.max(0, visible)];
    const pair = inputs.map(input => comparison.originalView(input, xml ? formatLogXml : null));
    xmlStatus.textContent = '';
    if (xml) {
      const skipped = pair[0].skipped + pair[1].skipped;
      xmlStatus.textContent = pair.some(view => view.count)
        ? 'XML formatted · A ' + pair[0].count + ' · B ' + pair[1].count : 'No complete XML found';
      if (skipped) xmlStatus.textContent += ' · ' + skipped + ' left raw';
    }
    all = comparison.originalDiff(pair[0].lines, pair[1].lines);
    filterRows(anchor, active);
  }
  function different(row) {
    return row.different && !row.metadataOnly;
  }
  function filterRows(anchor, active) {
    if (!all) return;
    rows = changedOnly.checked ? all.filter(different) : all;
    changes = [];
    rows.forEach((row, i) => { if (different(row)) changes.push(i); });
    prev.disabled = next.disabled = changes.length === 0;
    paging.hidden = rows.length <= size;
    const side = anchor?.a ? 'a' : 'b';
    const line = anchor?.[side]?.line;
    if (!line) return page(0);
    if (active) {
      const change = changes.findIndex(i => rows[i][side]?.line === line);
      if (change >= 0) {
        page(Math.floor(changes[change] / size) * size);
        return showChange(change);
      }
    }
    const index = rows.findIndex(row => row[side]?.line >= line);
    if (index < 0) return page(0);
    page(Math.floor(index / size) * size);
    pane.children[index-start].scrollIntoView({ block: 'start' });
  }
  function jump(step) {
    if (cursor < 0) {
      const index = changes.findIndex(n => n >= start);
      cursor = (index < 0 ? changes.length : index) - (step > 0 ? 1 : 0);
    }
    showChange((cursor + step + changes.length) % changes.length);
  }
  function showChange(index) {
    cursor = index;
    const n = changes[cursor];
    if (n < start || n >= start + size) page(Math.floor(n / size) * size, cursor);
    pane.querySelector('.current')?.classList.remove('current');
    const row = pane.children[n - start];
    row.classList.add('current');
    row.scrollIntoView({ block: row.offsetHeight >= pane.clientHeight ? 'start' : 'center' });
    counter.textContent = (cursor + 1) + ' of ' + changes.length;
  }
  function page(offset, active = -1) {
    start = offset;
    cursor = active;
    counter.textContent = changes.length + (changes.length === 1 ? ' difference' : ' differences');
    back.disabled = start === 0;
    more.disabled = start + size >= rows.length;
    pageText.textContent = (start + 1) + '–' + Math.min(rows.length, start + size) + ' of ' + rows.length;
    pane.replaceChildren();
    pane.scrollTop = 0;
    if (!rows.length) return pane.append(empty('No differing lines', 'Clear the filters to see the original lines.', 'FileCheck2'));
    for (const row of rows.slice(start, start + size)) {
      const changed = different(row);
      const item = box('original-row' + (changed ? ' different' : ''));
      const pair = comparedText(row, changed, true);
      for (const [i, line] of [row.a, row.b].entries()) {
        if (!line) { item.append(box('original-gap')); continue; }
        const sign = !row.a || !row.b ? (i ? '+ ' : '− ') : '';
        const number = make('span', sign + line.line, 'original-number');
        number.title = sources.get(i ? b : a) + ':' + line.line;
        item.append(box('original-cell', number, pair[i]));
      }
      pane.append(item);
    }
  }
  load();
  return { filter: filterRows, format };
}

function comparisonRow(kind, { a, b, i, j, change }, valuesOnly) {
  const event = a || b;
  const isEvent = kind === 'events';
  const expandable = isEvent && (a?.payload || b?.payload);
  const title = kind === 'settings' ? event.name : kind === 'calls' ? comparison.operation(event.code) : event.code;
  const subtitle = kind === 'settings' ? event.component || event.category || titleCase(event.kind) :
    kind === 'issues' ? event.service : [event.caller, event.service].join(' → ');
  const key = box('compare-cell', make('strong', title), make('span', subtitle, 'muted'));
  if (isEvent) {
    key.prepend(eventType(event));
    if (kindOf(event) === 'response') key.lastChild.textContent = [event.service, event.caller].join(' → ');
  }
  function value(e, index) {
    if (!e) return make('span', 'Not present', 'muted');
    const cell = box('compare-cell');
    if (kind === 'settings') {
      cell.append(make('code', display(e.value)), make('span', e.inferred ? 'Inferred' : 'Logged', 'muted'));
    } else if (kind === 'issues') {
      cell.append(make('strong', display(e.status || e.http || titleCase(e.kind))),
        make('span', [e.statusMessage, e.site, ...(e.causes || [])].filter(Boolean).join(' · '), 'muted'));
    } else {
      const main = box('row', make('span', '#' + (index + 1), 'muted'));
      if (isEvent) {
        main.append(make('strong', e.offset == null ? '—' : '+' + duration(e.offset)));
        if (e.payload) main.append(make('span', e.payload.format, 'format'));
      } else main.append(make('strong', duration(e.duration)));
      if (e.status) main.append(statusCode(e.status));
      else if (!isEvent) main.append(make('span', 'Partial', 'muted'));
      cell.append(main);
      if (!isEvent && Number.isFinite(e.duration)) {
        const bar = make('span');
        const longest = Math.max(a?.duration || 0, b?.duration || 0, 1);
        bar.style.width = 100 * e.duration / longest + '%';
        const meter = box('call-meter', bar);
        meter.title = 'Compared with the slower call in this row';
        cell.append(meter);
      }
      for (const text of [e.statusMessage, e.sender && 'Sender · ' + e.sender, e.receiver && 'Receiver · ' + e.receiver, e.clientUrl]) {
        if (text) cell.append(make('span', text, 'muted'));
      }
    }
    return cell;
  }
  const diff = !valuesOnly && kind === 'calls' && a && b ? comparison.elapsed(b.duration, a.duration) : null;
  const label = diff ? (diff > 0 ? '+' : '−') + duration(Math.abs(diff)) : change;
  const note = make('span', label, 'compare-delta ' + (diff > 0 ? 'up' : diff < 0 ? 'down' : change === 'Same' ? 'muted' : 'changed'));
  const row = make(expandable ? 'summary' : 'div', null, 'compare-row');
  row.append(key, value(a, i), value(b, j), box('row', note));
  if (!expandable) return row;
  const details = make('details', null, 'compare-event');
  row.lastChild.append(icon('ChevronDown', 15));
  const body = box('compare-bodies');
  details.append(row, body);
  details.ontoggle = () => {
    if (details.open && !body.childNodes.length) renderBodyDiff(a, b, body, valuesOnly);
  };
  return details;
}

async function renderBodyDiff(a, b, host, valuesOnly) {
  host.append(make('span', 'Reading bodies…', 'muted'));
  async function read(e) {
    if (!e?.payload) return { label: 'No payload', text: '' };
    const raw = await readBody(e.payload.id);
    if (typeof raw !== 'string') throw new Error();
    try {
      return { label: e.payload.format, text: e.payload.format === 'XML' ? prettyXml(raw) : prettyJson(raw) };
    } catch { return { label: 'Raw', text: raw }; }
  }
  try {
    const [x, y] = await Promise.all([read(a), read(b)]);
    if (!host.isConnected) return;
    const tools = box('row');
    for (const [item, side] of [[x, 'A'], [y, 'B']]) {
      const head = box('row grow', make('strong', side + ' · ' + item.label));
      if (item.text) head.append(copyButton(item.text, 'Copy payload ' + side));
      tools.append(head);
    }
    const pane = box('compare-code');
    const pairs = comparison.originalDiff(comparison.originalLines(x.text), comparison.originalLines(y.text));
    const different = row => row.different && !(valuesOnly && row.metadataOnly);
    const changes = pairs.filter(different);
    const differences = button('Changed lines only', () => { pressed(differences, differences.ariaPressed !== 'true'); paint(); }, 'text-btn');
    pressed(differences, false);
    function paint() {
      const lines = differences.ariaPressed === 'true' ? changes : pairs;
      pane.replaceChildren();
      pane.scrollTop = 0;
      function page(start) {
        for (const row of lines.slice(start, start + 400)) {
          const changed = different(row);
          pane.append(box('compare-code-line' + (changed ? ' different' : ''), ...comparedText(row, changed, valuesOnly)));
        }
        if (start + 400 < lines.length) {
          const more = button('Show more lines', () => { more.remove(); page(start + 400); }, 'text-btn');
          pane.append(more);
        }
      }
      page(0);
    }
    const status = changes.length ? changes.length + (changes.length === 1 ? ' differing line' : ' differing lines') : valuesOnly ? 'Matching values' : 'Matching formatted text';
    host.replaceChildren(box('row', make('strong', status), box('spacer'), differences), tools, pane);
    differences.disabled = !changes.length;
    paint();
  } catch {
    host.replaceChildren(make('p', 'Could not read payloads. Reopen the source files.', 'muted'));
  }
}
