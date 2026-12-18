'use strict';

// Reuse the toolbar, but load a new document for each invocation or file.
let logView;
function releaseLogView() {
  logView?.destroy();
  logView = null;
}

function addOriginalLog(area, session, flow, target) {
  if (!logView) logView = createLogView(session);
  area.append(logView.panel);
  logView.select(flow, target);
}

function createLogView(session) {
  const panel = box('panel log-panel');
  const source = make('select');
  source.setAttribute('aria-label', 'Source file');
  const label = make('strong');
  const count = make('span', null, 'count');
  const slot = box('log-lines');
  const jump = button('Request', () => goToLine(focusRow), 'text-btn jump-log', 'LocateFixed');
  jump.title = 'Jump to the selected request';
  const wrap = pressed(iconButton('Wrap lines', 'WrapText', () => {
    const value = !editor.getOption('lineWrapping');
    editor.setOption('lineWrapping', value);
    pressed(wrap, value);
  }), false);
  const copy = copyButton(() => original, 'Copy original lines in this view', true, 'Copy log');
  const search = createLogSearch(() => editor);
  const toolbar = box('log-toolbar', icon('FileText'), label, source, count, box('spacer'), jump, search.trigger, wrap, copy);
  const back = button('Back to Issues', () => returnToIssue(issue), 'text-btn back-issues', 'ArrowLeft');
  const location = button('', focusIssue, 'issue-location', 'CircleAlert');
  location.title = 'Jump to the highlighted issue';
  const issueLabel = make('span');
  location.append(issueLabel);
  const position = make('span', null, 'muted');
  const previous = iconButton('Previous issue', 'ChevronUp', () => moveIssue(-1));
  const next = iconButton('Next issue', 'ChevronDown', () => moveIssue(1));
  const issueBar = box('issue-bar', back, location, box('spacer'), position, previous, next);
  issueBar.setAttribute('aria-live', 'polite');
  panel.append(toolbar, issueBar, search.bar, slot);

  let editor, original, current, focusRow, generation = 0;
  let issue, numbers, markedRow = -1;
  const resize = new ResizeObserver(() => editor?.refresh());
  resize.observe(slot);

  function goToLine(row, ch = 0) {
    if (!editor || row < 0) return;
    const point = { line: row, ch };
    editor.setCursor(point, null, { scroll: false });
    const { top, left } = editor.charCoords(point, 'local');
    const { clientHeight, clientWidth } = editor.getScrollInfo();
    const x = left > clientWidth - 180 ? left - clientWidth / 3 : 0;
    editor.scrollTo(Math.max(0, x), Math.max(0, top - clientHeight / 3));
  }

  function moveIssue(delta) {
    const other = current.issues[current.issues.indexOf(issue) + delta];
    if (!other) return;
    issue = other;
    if (!issue.refs.some(r => r.source === source.value)) {
      source.value = issue.refs[0].source;
      load();
    } else {
      focusIssue();
    }
  }

  function focusIssue() {
    if (!editor || !issue) return;
    const ref = issue.refs.find(r => r.source === source.value);
    const row = numbers.indexOf(ref.line);
    const index = current.issues.indexOf(issue);
    const total = current.issues.length;
    previous.disabled = index === 0;
    next.disabled = index === total - 1;
    position.textContent = (index + 1) + ' / ' + total;
    const name = issue.status ? issue.code + ' · ' + issue.status : issue.code;
    issueLabel.textContent = name + ' · Line ' + ref.line;
    location.disabled = row < 0;
    if (markedRow >= 0) editor.removeLineClass(markedRow, 'text', 'issue-target');
    markedRow = row;
    if (row < 0) return notice('This source line is outside the request log.');
    editor.addLineClass(row, 'text', 'issue-target');
    const text = editor.getLine(row);
    const ch = issue.kind === 'response' ? text.search(/status\s*code/i) : text.indexOf(issue.code);
    goToLine(row, Math.max(0, ch));
  }

  async function load() {
    const run = ++generation;
    const file = source.value;
    const index = session.files.indexOf(file);
    const flowIndex = current ? session.flows.indexOf(current) : null;
    if (issue && !issue.refs.some(r => r.source === file)) issue = null;
    issueBar.hidden = !issue;
    markedRow = -1;
    location.disabled = previous.disabled = next.disabled = true;
    issueLabel.textContent = issue?.code || '';
    position.textContent = '';
    label.textContent = file;
    label.title = source.title = file;
    search.reset();
    original = editor = null;
    jump.disabled = wrap.disabled = copy.disabled = search.trigger.disabled = true;
    count.textContent = 'Loading…';
    slot.replaceChildren();
    try {
      const readLog = session.readLog || window.logExplorer.readLog;
      const text = await readLog(index, flowIndex);
      if (generation !== run) return;
      if (typeof text !== 'string') throw new Error('No file');
      original = text;
      // CodeMirror indexes the filtered rows. The gutter and evidence links
      // refer to physical lines, which may skip many intervening workers.
      const ranges = current?.logRanges.find(item => item.source === file)?.ranges || [];
      numbers = [];
      for (const range of ranges) {
        for (let n = range.line; n <= range.last; n++) numbers.push(n);
      }
      const lineNumber = n => numbers[n - 1] ?? n;
      const eventLines = new Set();
      let first;
      for (const event of current?.events || []) {
        const ref = event.refs.find(r => r.source === file);
        if (!ref) continue;
        eventLines.add(ref.line);
        if (event.kind === 'request') first ??= ref.line;
      }
      focusRow = numbers.indexOf(first ?? numbers[0]);
      editor = CodeMirror(slot, {
        // Ignore the phantom row after a final newline, keeping actual blanks.
        value: text.replace(/(?:\r\n?|\n)$/, ''),
        readOnly: true, lineNumbers: true, lineWrapping: wrap.getAttribute('aria-pressed') === 'true',
        lineNumberFormatter: lineNumber, tabSize: 4, cursorBlinkRate: -1,
        screenReaderLabel: current ? 'Original log for this request' : 'Original log file',
        extraKeys: { 'Cmd-F': () => search.trigger.click(), 'Ctrl-F': () => search.trigger.click() }
      });
      editor.on('renderLine', (cm, handle, row) => {
        const index = cm.getLineNumber(handle);
        const line = lineNumber(index + 1);
        row.dataset.line = line;
        if (eventLines.has(line)) row.classList.add('request-line');
        if (index === focusRow) row.classList.add('request-start');
        if (/^\s*(Request|Response) Message Business Info:/i.test(handle.text)) row.classList.add('log-message');
        else if (/\b(?:SEVERE|ERROR|FATAL)\b/.test(handle.text.slice(0, 160))) row.classList.add('log-error');
      });
      const total = text ? editor.lineCount() : 0;
      count.textContent = total.toLocaleString() + (total === 1 ? ' line' : ' lines');
      wrap.disabled = copy.disabled = search.trigger.disabled = false;
      jump.disabled = focusRow < 0;
      editor.refresh();
      focusIssue();
    } catch (error) {
      if (generation !== run) return;
      count.textContent = 'Unavailable';
      slot.replaceChildren(empty('Could not read the original log', 'If the source changed, reopen the file to refresh it.', 'FileWarning'));
    }
  }
  source.onchange = load;
  function select(flow, target) {
    current = flow;
    issue = target?.issue;
    const files = flow ? flow.logRanges.map(item => item.source) : session.files;
    const preferred = target?.ref.source ?? source.value;
    source.replaceChildren(...files.map(file => new Option(file, file)));
    if (files.includes(preferred)) source.value = preferred;
    source.hidden = files.length <= 1;
    label.hidden = !source.hidden;
    jump.hidden = !flow;
    load();
  }
  function destroy() {
    generation++;
    resize.disconnect();
    search.reset();
    original = editor = null;
    slot.replaceChildren();
  }
  return { panel, select, destroy, get issue() { return issue; } };
}

function createLogSearch(getEditor) {
  const field = make('input');
  field.type = 'search';
  field.placeholder = 'Find in log';
  field.setAttribute('aria-label', field.placeholder);
  const count = make('span', '', 'muted');
  count.setAttribute('aria-live', 'polite');
  const prev = iconButton('Previous match', 'ChevronUp', () => move(-1));
  const next = iconButton('Next match', 'ChevronDown', () => move(1));
  const close = iconButton('Close search', 'X', () => { reset(); trigger.focus(); });
  const bar = box('find-bar', icon('Search', 15), field, count, prev, next, close);
  const trigger = iconButton('Find in log (⌘/Ctrl F)', 'Search', () => {
    bar.hidden = false;
    field.focus();
    field.select();
  });
  trigger.id = 'find-log';
  let timer, mark, pattern, total, index, hits;
  function reset() {
    clearTimeout(timer);
    mark?.clear();
    mark = null;
    hits = [];
    index = total = 0;
    count.textContent = field.value = '';
    prev.disabled = next.disabled = bar.hidden = true;
  }
  function move(delta) {
    const cm = getEditor();
    if (!cm || !total) return;
    index = (index + delta + total) % total;
    // Store cumulative counts per matching line, never a DOM node per result.
    let lo = 0, hi = hits.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (hits[mid].end <= index) lo = mid + 1;
      else hi = mid;
    }
    const line = hits[lo].line;
    const text = cm.getLine(line);
    pattern.lastIndex = 0;
    let match;
    for (let i = hits[lo - 1]?.end || 0; i <= index; i++) match = pattern.exec(text);
    const from = { line, ch: match.index };
    const to = { line, ch: pattern.lastIndex };
    mark?.clear();
    mark = cm.markText(from, to, { className: 'log-match' });
    cm.scrollIntoView({ from, to }, 70);
    count.textContent = (index + 1).toLocaleString() + ' / ' + total.toLocaleString();
  }
  function find() {
    const cm = getEditor();
    if (!cm) return;
    mark?.clear();
    hits = [];
    total = index = 0;
    if (field.value) {
      pattern = new RegExp(RegExp.escape(field.value), 'gi');
      let line = 0;
      const start = cm.getCursor().line;
      cm.eachLine(entry => {
        const before = total;
        pattern.lastIndex = 0;
        while (pattern.test(entry.text)) total++;
        if (before !== total) hits.push({ line, end: total });
        if (line < start) index = total;
        line++;
      });
    }
    prev.disabled = next.disabled = !total;
    count.textContent = field.value ? 'No matches' : '';
    move(0);
  }
  field.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(find, 120);
  };
  field.onkeydown = e => {
    if (e.key === 'Enter') move(e.shiftKey ? -1 : 1);
    if (e.key === 'Escape') { e.preventDefault(); close.click(); }
  };
  reset();
  return { trigger, bar, reset };
}
