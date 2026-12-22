'use strict';

const traceSections = [
  ['input', 'Input', 'ArrowDownLeft'],
  ['output', 'Output', 'ArrowUpRight'],
  ['config', 'Config', 'SlidersHorizontal']
];

function classFlowView(flow, session) {
  const element = box('class-flow');
  const tools = box('trace-tools');
  const list = box('trace-list dots');
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', 'Classes in log order');
  element.append(tools, list);
  const source = make('select');
  source.setAttribute('aria-label', 'Class trace source file');
  for (const file of flow.logRanges) source.add(new Option(file.source, file.source));
  let generation = 0;

  async function load() {
    const run = ++generation;
    const file = flow.logRanges[source.selectedIndex];
    list.classList.remove('trace-horizontal');
    list.onwheel = list.onkeydown = null;
    tools.replaceChildren();
    if (flow.logRanges.length > 1) tools.append(source);
    list.replaceChildren(empty('Reading class records…', '', 'FileSearch'));
    try {
      if (!file) throw new Error('Missing source');
      const read = session.readLog || window.logExplorer.readLog;
      const text = await read(session.files.indexOf(file.source), flow.logIndex ?? session.flows.indexOf(flow));
      if (run !== generation) return;
      if (typeof text !== 'string') throw new Error('Source unavailable');
      const steps = buildClassTrace(flow, file, text);
      if (!steps.length) {
        list.replaceChildren(empty('No class records', 'There are no matching records for this request.', 'FileQuestionMark'));
        return;
      }
      renderTrace(steps, file.source, flow, tools, list);
    } catch {
      if (run === generation) list.replaceChildren(empty('Could not read class records', 'Reopen the original log to rebuild the index.', 'FileWarning'));
    }
  }
  source.onchange = load;
  load();
  return { element, disconnect() { generation++; } };
}

function renderTrace(steps, source, flow, tools, list) {
  const classes = new Set(steps.map(s => s.name).filter(Boolean));
  const summary = box('trace-summary', icon('ListTree', 16), make('strong', steps.length + (steps.length === 1 ? ' step' : ' steps')),
    make('span', classes.size + (classes.size === 1 ? ' class' : ' classes'), 'muted'));
  const field = make('input');
  field.type = 'search';
  field.placeholder = 'Find class, method or task';
  field.setAttribute('aria-label', field.placeholder);
  const counter = make('span', '', 'muted');
  counter.setAttribute('aria-live', 'polite');
  const up = iconButton('Previous match', 'ChevronUp', () => match(-1));
  const down = iconButton('Next match', 'ChevronDown', () => match(1));
  const find = box('search-box trace-search', icon('Search', 15), field, counter, up, down);
  const start = iconButton('Go to entry', 'ArrowUpToLine', () => center(0));
  const end = iconButton('Go to last step', 'ArrowDownToLine', () => center(steps.length - 1));
  const rows = [];
  let horizontal = localStorage.getItem('traceLayout') !== 'vertical';
  let anchor = 0;
  function center(i) {
    anchor = i;
    const row = rows[i].getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (horizontal) list.scrollLeft += row.left - bounds.left - (list.clientWidth - row.width) / 2;
    else list.scrollTop += row.top - bounds.top - (list.clientHeight - row.height) / 2;
  }
  function applyLayout() {
    list.classList.toggle('trace-horizontal', horizontal);
    start.replaceChildren(icon(horizontal ? 'ArrowLeftToLine' : 'ArrowUpToLine'));
    end.replaceChildren(icon(horizontal ? 'ArrowRightToLine' : 'ArrowDownToLine'));
    up.replaceChildren(icon(horizontal ? 'ChevronLeft' : 'ChevronUp'));
    down.replaceChildren(icon(horizontal ? 'ChevronRight' : 'ChevronDown'));
    list.scrollTo(0, 0);
  }
  const layout = selectBox([
    ['horizontal', 'Horizontal', 'MoveHorizontal'], ['vertical', 'Vertical', 'MoveVertical']
  ], horizontal ? 'horizontal' : 'vertical', mode => {
    if (horizontal === (mode === 'horizontal')) return;
    // Preserve the last inspected step or search hit. If the user scrolled
    // away from it, keep the nearest visible step when changing direction.
    const bounds = list.getBoundingClientRect();
    const axis = horizontal ? 'left' : 'top';
    const size = horizontal ? 'width' : 'height';
    const offset = row => {
      const rect = row.getBoundingClientRect();
      return rect[axis] - bounds[axis] + rect[size] / 2;
    };
    const point = offset(rows[anchor]);
    if (point < 0 || point > bounds[size]) {
      const middle = bounds[size] / 2;
      const after = rows.findIndex(row => offset(row) >= middle);
      anchor = after < 0 ? rows.length - 1 : after;
    }
    horizontal = mode === 'horizontal';
    applyLayout();
    center(anchor);
    localStorage.setItem('traceLayout', mode);
  });
  layout.classList.add('trace-layout');
  layout.setAttribute('role', 'group');
  layout.setAttribute('aria-label', 'Flow direction');
  tools.append(summary, box('spacer'), layout, find, start, end);
  applyLayout();
  // Support ordinary mouse wheels as well as native horizontal trackpads.
  list.onwheel = event => {
    if (!horizontal || event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const before = list.scrollLeft;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? list.clientWidth : 1;
    list.scrollLeft += event.deltaY * unit;
    if (list.scrollLeft !== before) event.preventDefault();
  };
  list.onkeydown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const index = rows.indexOf(event.target.closest('.trace-row'));
    if (index < 0) return;
    const keys = horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const delta = keys.indexOf(event.key);
    if (delta < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const target = index + (delta ? 1 : -1);
    if (!rows[target]) return;
    rows[target].querySelector('.trace-main').focus({ preventScroll: true });
    center(target);
  };
  let active = -1;
  function inspect(index, tab) {
    if (active >= 0) rows[active].classList.remove('trace-active');
    active = index;
    rows[index].classList.add('trace-active');
    center(index);
    inspectClass(steps, index, source, flow, tab, inspect);
  }
  let hits = [], current = 0;
  function match(delta) {
    const previous = list.querySelector('.trace-match');
    previous?.classList.remove('trace-match');
    up.disabled = down.disabled = hits.length < 2;
    counter.textContent = field.value.trim() ? 'No matches' : '';
    if (!hits.length) return;
    current = (current + delta + hits.length) % hits.length;
    const index = hits[current];
    counter.textContent = (current + 1) + ' / ' + hits.length;
    rows[index].classList.add('trace-match');
    center(index);
  }
  field.oninput = () => {
    const q = field.value.toLowerCase().trim();
    hits = [];
    current = 0;
    if (q) steps.forEach((step, index) => {
      if ([step.name, step.activity, ...step.methods].some(value => value?.toLowerCase().includes(q))) hits.push(index);
    });
    // A dispatcher often names the next class just before that class logs.
    const exact = hits.findIndex(index => steps[index].name?.split('.').at(-1).toLowerCase() === q);
    if (exact >= 0) current = exact;
    match(0);
  };
  field.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); match(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape' && field.value) {
      e.preventDefault();
      field.value = '';
      field.oninput();
    }
  };
  match(0);

  for (const [index, step] of steps.entries()) {
    const first = index === 0, last = index === steps.length - 1;
    const elapsed = step.time != null && steps[0].time != null ? step.time - steps[0].time : null;
    const phase = first && last ? 'Only step' : first ? 'Entry' : last ? 'End' : '';
    const when = box('trace-time', make('strong', phase),
      make('span', elapsed != null && elapsed >= 0 ? '+' + elapsed.toLocaleString() + ' ms' : '—'));
    when.title = dateTime(step.time);
    const order = make('span', String(index + 1).padStart(2, '0'), 'trace-number');
    const name = step.name || 'Class not logged';
    const [glyph, tone] = step.issues.length ? ['CircleAlert', 'rose']
      : first ? ['LogIn', 'violet'] : last ? ['Flag', 'teal']
      : step.activity ? ['GitBranch', 'orange'] : /Connector|Handler|Client/.test(name) ? ['Cable', 'teal'] : ['Braces', 'blue'];
    const detail = [flow.scope && step.thread, step.activity, step.methods[0] && step.methods[0] + '()',
      step.methods.length > 1 && '+' + (step.methods.length - 1) + ' more'].filter(Boolean);
    const heading = make('strong');
    for (const part of name.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=\.)/)) {
      if (heading.childNodes.length) heading.append(make('wbr'));
      heading.append(part);
    }
    const info = box('node-text', heading, make('span', [...detail, 'Line ' + step.line].join(' · ')));
    const open = button('', () => inspect(index), 'trace-main');
    open.append(box('tile ' + tone, icon(glyph, 19)), info);
    open.title = [name, step.activity, ...step.methods, source + ':' + step.line].filter(Boolean).join(' · ');
    const actions = box('trace-data');
    for (const [key, label, symbol] of traceSections) {
      if (!step[key].length) continue;
      const action = button('', () => inspect(index, key), 'trace-tag ' + key, symbol);
      action.append(make('span', label), String(step[key].length));
      action.title = label + ' · ' + name;
      action.setAttribute('aria-label', label + ' for ' + name + ' at line ' + step.line);
      actions.append(action);
    }
    const node = box('class-node', open, actions, icon('ChevronRight', 16));
    node.onclick = e => { if (!e.target.closest('button')) inspect(index); };
    const row = box('trace-row', when, order, node);
    row.setAttribute('role', 'listitem');
    if (!last) row.append(icon('ChevronDown', 16));
    rows.push(row);
  }
  list.replaceChildren(box('trace-track', ...rows));
  list.scrollTo(0, 0);
}

function inspectClass(steps, index, source, flow, initial, navigate) {
  const step = steps[index];
  const name = step.name || 'Class not logged';
  const content = openDrawer(name, [step.thread || flow.thread, step.spanId, time(step.time), 'Line ' + step.line].filter(Boolean).join(' · '), 'Braces');
  content.classList.add('class-inspector');
  const previous = iconButton('Previous step', 'ChevronLeft', () => navigate(index - 1));
  const next = iconButton('Next step', 'ChevronRight', () => navigate(index + 1));
  previous.disabled = index === 0;
  next.disabled = index === steps.length - 1;
  const sourceName = make('span', source, 'trace-file');
  sourceName.title = source;
  content.append(box('row step-nav', icon('FileText', 15), sourceName, box('spacer'),
    make('strong', 'Step ' + (index + 1) + ' of ' + steps.length), previous, next));
  const methods = step.methods.map(m => m + '()').join(' · ');
  if (step.activity || methods) content.append(detailsGrid([
    ...(step.activity ? [['Task or process', step.activity]] : []),
    ...(methods ? [['Methods', methods]] : [])
  ]));
  for (const issue of step.issues) {
    const ref = issue.refs.find(r => r.source === source);
    content.append(button(issue.code + ' · View issue at line ' + ref.line, () => openLogEvidence(issue, ref), 'step-issue', 'CircleAlert'));
  }

  const tabs = box('message-tabs');
  const body = box('payload-host');
  const sections = [...traceSections, ['records', 'Log', 'FileText']];
  const actions = new Map();
  function select(key, line) {
    for (const [id, btn] of actions) pressed(btn, id === key);
    body.replaceChildren();
    if (key === 'records') return showStepLog(step, body, line);
    const items = step[key];
    if (!items.length) {
      const title = { input: 'No input recorded', output: 'No output recorded', config: 'No configuration recorded' }[key];
      body.append(empty(title, 'Check Log to see the original records for this step.', 'FileQuestionMark'));
      return;
    }
    const locate = n => button('Line ' + n, () => select('records', n), 'link', 'LocateFixed');
    if (key === 'config') {
      const settings = box('step-settings');
      for (const item of items) {
        const key = box('step-key', make('strong', item.name || item.label));
        if (item.name && item.label && item.label !== 'Configuration') key.append(make('small', item.label, 'muted'));
        const row = box('step-setting', key, make('code', item.raw), locate(item.line));
        settings.append(row);
      }
      body.append(settings);
      return;
    }
    const picker = make('select');
    picker.setAttribute('aria-label', 'Choose recorded value');
    items.forEach((item, i) => picker.add(new Option(item.label + ' · ' + item.format + ' · Line ' + item.line, i)));
    // Prefer a document over the business summary when both were logged.
    picker.selectedIndex = Math.max(0, items.findIndex(item => item.format !== 'Text'));
    const evidence = box('row step-evidence');
    const value = box('payload-host');
    function show() {
      const item = items[picker.selectedIndex];
      evidence.replaceChildren(items.length > 1 ? picker : make('strong', item.label), box('spacer'), locate(item.line));
      value.replaceChildren();
      showDocument(item.raw, item.format, value);
    }
    picker.onchange = show;
    body.append(make('p', key === 'input' ? 'Data received by this class' : 'Data sent or returned by this class', 'muted'), evidence, value);
    show();
  }
  for (const [key, label, glyph] of sections) {
    const btn = button(label, () => select(key), '', glyph);
    btn.append(make('span', String(step[key].length), 'count'));
    actions.set(key, btn);
    tabs.append(btn);
  }
  content.append(tabs, body);
  select(initial || sections.find(([key]) => step[key].length)[0]);
}

function showStepLog(step, host, line) {
  const lines = step.records.flatMap(record => record.lines);
  const pane = box('code-pane');
  const log = make('pre', null, 'step-log');
  for (const item of lines) {
    const row = make('code', item.raw, item.line === line ? 'step-target' : '');
    row.dataset.line = item.line;
    log.append(row);
  }
  const wrap = iconButton('Wrap lines', 'WrapText', () => pressed(wrap, pane.classList.toggle('wrap')));
  pane.append(log);
  host.append(box('payload-tools', make('strong', lines.length + (lines.length === 1 ? ' line' : ' lines')),
    box('spacer'), wrap, copyButton(() => lines.map(l => l.raw).join('\n'), 'Copy step log', true)), pane);
  log.querySelector('.step-target')?.scrollIntoView({ block: 'center' });
}
