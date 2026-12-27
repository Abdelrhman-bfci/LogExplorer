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

// The same panel stays mounted during expansion so selections, folds, scroll
// position and the loaded request survive a round trip through full screen.
function logScreen(panel, onResize) {
  const toggle = iconButton('Full screen (F11)', 'Maximize2', change);
  function update(expanded) {
    panel.classList.toggle('log-fullscreen', expanded);
    pressed(toggle, expanded);
    toggle.title = expanded ? 'Exit full screen (Esc)' : 'Full screen (F11)';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.replaceChildren(icon(expanded ? 'Minimize2' : 'Maximize2'));
  }
  function change() {
    onResize();
    if (panel.classList.contains('log-fullscreen')) {
      update(false);
      if (document.fullscreenElement === panel) document.exitFullscreen().catch(() => {});
    } else {
      update(true);
      // Hidden Electron windows cannot finish a native transition. Keep
      // the window-filling layout when the document does not have focus.
      if (document.hasFocus()) panel.requestFullscreen?.().catch(() => {});
    }
  }
  panel.onfullscreenchange = () => {
    if (document.fullscreenElement !== panel) update(false);
    // A slow native transition can finish after the user has already
    // pressed Exit. Honor the latest selection instead of reopening.
    else if (!panel.classList.contains('log-fullscreen')) document.exitFullscreen().catch(() => {});
  };
  toggle.classList.add('log-expand');
  return { toggle, change, get expanded() { return panel.classList.contains('log-fullscreen'); } };
}

function logZoom(slot, refresh) {
  const steps = [80, 90, 100, 110, 125, 150, 175, 200];
  let zoom = Number(localStorage.getItem('logZoom'));
  const out = iconButton('Decrease log text size', 'Minus', () => apply(steps[steps.indexOf(zoom) - 1]));
  const reset = button('', () => apply(100), 'zoom-reset');
  reset.title = 'Reset log text size';
  const into = iconButton('Increase log text size', 'Plus', () => apply(steps[steps.indexOf(zoom) + 1]));
  function apply(value) {
    zoom = value;
    reset.textContent = zoom + '%';
    out.disabled = zoom === steps[0];
    into.disabled = zoom === steps.at(-1);
    slot.style.setProperty('--log-scale', zoom / 100);
    localStorage.setItem('logZoom', String(zoom));
    refresh();
  }
  apply(steps.includes(zoom) ? zoom : 100);
  return box('log-zoom row', out, reset, into);
}

function createLogView(session) {
  const panel = box('panel log-panel');
  const source = make('select');
  source.setAttribute('aria-label', 'Source file');
  const label = make('strong');
  const count = make('span', null, 'count');
  const slot = box('log-lines');
  let editor, original, current, focusRow, generation = 0;
  let evidence, query, numbers, markedRow = -1;
  let formatted, originalDoc;
  const screen = logScreen(panel, rememberPosition);
  const payloadCodes = new Map();
  const jump = button('Request', () => goToLine(displayRow(focusRow)), 'text-btn jump-log', 'LocateFixed');
  jump.title = 'Jump to the selected request';
  const wrap = pressed(iconButton('Wrap lines', 'WrapText', () => {
    const value = !editor.getOption('lineWrapping');
    editor.setOption('lineWrapping', value);
    localStorage.setItem('wrapLogs', String(value));
    pressed(wrap, value);
  }), localStorage.getItem('wrapLogs') !== 'false');
  const copy = copyButton(() => original, 'Copy original lines in this view', true, 'Copy log');
  const search = createLogSearch(() => editor);
  const raw = button('Raw', () => showXml(false), '', 'AlignLeft');
  const xml = button('Format XML', () => showXml(true), '', 'CodeXml');
  xml.title = 'Format XML in the selection or throughout this log';
  const mode = box('segments log-mode', raw, xml);
  const toolbar = box('log-toolbar', icon('FileText'), label, source, count, box('spacer'), mode,
    search.trigger, wrap, copy, screen.toggle);
  const xmlList = make('select');
  xmlList.setAttribute('aria-label', 'XML document');
  xmlList.onchange = () => selectBlock(xmlList.selectedIndex);
  const prevXml = iconButton('Previous XML document', 'ChevronUp', () => selectBlock(xmlList.selectedIndex - 1));
  const nextXml = iconButton('Next XML document', 'ChevronDown', () => selectBlock(xmlList.selectedIndex + 1));
  const copyXml = copyButton(() => {
    const block = formatted.blocks[xmlList.selectedIndex];
    return editor.getRange({ line: block.first, ch: 0 }, { line: block.last, ch: editor.getLine(block.last).length });
  }, 'Copy formatted XML document', true, 'Copy XML');
  const xmlCount = make('span', '', 'muted');
  const xmlBar = box('log-xml-bar', icon('CodeXml'), xmlList, prevXml, nextXml, xmlCount, box('spacer'), copyXml);
  const feedback = make('span', '', 'warning');
  feedback.setAttribute('role', 'status');
  const positionLabel = make('span');
  const thread = make('span', '', 'log-thread');
  const footer = box('log-footer', jump, thread, feedback, box('spacer'), positionLabel,
    logZoom(slot, () => editor?.refresh()));
  const back = button('Back to Issues', returnFromLog, 'text-btn back-issues', 'ArrowLeft');
  const location = button('', focusEvidence, 'issue-location', 'CircleAlert');
  const issueLabel = make('span');
  location.append(issueLabel);
  const position = make('span', null, 'muted');
  const previous = iconButton('Previous issue', 'ChevronUp', () => moveIssue(-1));
  const next = iconButton('Next issue', 'ChevronDown', () => moveIssue(1));
  const issueBar = box('issue-bar', back, location, box('spacer'), position, previous, next);
  issueBar.setAttribute('aria-live', 'polite');
  panel.append(toolbar, issueBar, search.bar, xmlBar, slot, footer);

  // Native full screen may resize a window several times. Keep a visible
  // cursor or the first visible character in view as long lines rewrap.
  let anchor;
  function rememberPosition() {
    if (!editor) return;
    const { top, left, clientHeight } = editor.getScrollInfo();
    const cursor = editor.getCursor();
    const y = editor.charCoords(cursor, 'local').top - top;
    anchor = y >= 0 && y < clientHeight ? { point: cursor, fraction: y / clientHeight }
      : { point: editor.coordsChar({ top, left }, 'local'), fraction: 0 };
  }
  const resize = new ResizeObserver(() => {
    if (!editor) return;
    editor.refresh();
    if (anchor) {
      const y = editor.charCoords(anchor.point, 'local').top;
      editor.scrollTo(null, Math.max(0, y - editor.getScrollInfo().clientHeight * anchor.fraction));
    }
  });
  resize.observe(slot);

  const sourceRow = row => formatted?.rows[row] ?? row;
  const physicalLine = row => numbers[sourceRow(row)] ?? sourceRow(row) + 1;
  const displayRow = row => formatted ? formatted.rows.indexOf(row) : row;
  function lineNumber(n) {
    if (formatted && n > 1 && sourceRow(n - 1) === sourceRow(n - 2)) return '·';
    return physicalLine(n - 1);
  }

  function setMode(result) {
    anchor = null;
    formatted = result && { rows: result.rows, blocks: result.blocks };
    pressed(raw, !result);
    pressed(xml, !!result);
    xmlBar.hidden = !result;
    feedback.textContent = '';
    xmlList.replaceChildren();
    if (!result) return;
    xmlCount.textContent = result.blocks.length + (result.blocks.length === 1 ? ' document' : ' documents') +
      (result.skipped ? ' · ' + result.skipped + ' left raw' : '');
    for (const [i, block] of result.blocks.entries()) {
      const line = physicalLine(block.first);
      const code = payloadCodes.get(line) || block.name;
      xmlList.add(new Option((i + 1) + '. ' + code + ' · Line ' + line, i));
    }
  }

  function updatePosition() {
    const { line, ch } = editor.getCursor();
    const selection = editor.somethingSelected();
    const start = editor.getCursor('from'), end = editor.getCursor('to');
    const size = start.line === end.line ? end.ch - start.ch : editor.indexFromPos(end) - editor.indexFromPos(start);
    positionLabel.textContent = 'Ln ' + physicalLine(line) + '   Col ' + (ch + 1) +
      (selection ? '   ' + size.toLocaleString() + ' selected' : '');
    if (!formatted) {
      xml.title = selection ? 'Format XML in the selected text' : 'Format all XML in this log';
      feedback.textContent = '';
    } else {
      const active = formatted.blocks.findIndex(block => line >= block.first && line <= block.last);
      if (active !== -1) updateBlock(active);
    }
  }

  function foldXml(cm, pos) {
    // The default XML finder scans ahead for the next tag. Keep it away
    // from ordinary diagnostic lines, especially in long stack traces.
    if (!formatted || !/^\s*<[\w:]/.test(cm.getLine(pos.line))) return;
    const range = CodeMirror.fold.xml(cm, pos);
    if (range && formatted.blocks.some(b => b.first <= pos.line && b.last >= range.to.line)) return range;
  }

  function updateBlock(index) {
    xmlList.selectedIndex = index;
    prevXml.disabled = index <= 0;
    nextXml.disabled = index === formatted.blocks.length - 1;
  }

  function selectBlock(index) {
    updateBlock(index);
    goToLine(formatted.blocks[index].first);
  }

  function showXml(enable) {
    if (!editor || enable === !!formatted) return;
    const sourceIndex = sourceRow(editor.getCursor('from').line);
    let result;
    if (enable) {
      const selection = editor.somethingSelected() ? {
        from: editor.indexFromPos(editor.getCursor('from')),
        to: editor.indexFromPos(editor.getCursor('to'))
      } : null;
      result = formatLogXml(editor.getValue(), selection);
      if (!result.blocks.length) {
        feedback.textContent = selection ? 'Select a complete, valid XML document.' : 'No complete, valid XML found.';
        return;
      }
    }
    editor.operation(() => {
      if (markedRow >= 0) editor.removeLineClass(markedRow, 'text', ['config', 'record'].includes(evidence.kind) ? 'setting-target' : 'issue-target');
      markedRow = -1;
      editor.setOption('foldGutter', false);
      setMode(result);
      if (enable) {
        originalDoc = editor.swapDoc(new CodeMirror.Doc(result.text, 'application/xml'));
        editor.setOption('gutters', ['CodeMirror-linenumbers', 'CodeMirror-foldgutter']);
        editor.setOption('foldGutter', { rangeFinder: foldXml, minFoldSize: 1 });
      } else {
        editor.swapDoc(originalDoc);
        originalDoc = null;
        editor.setOption('gutters', ['CodeMirror-linenumbers']);
      }
    });
    editor.refresh();
    focusEvidence();
    if (enable) {
      const nearest = result.blocks.findIndex(block => result.rows[block.last] >= sourceIndex);
      selectBlock(nearest === -1 ? result.blocks.length - 1 : nearest);
    } else if (!editor.somethingSelected()) {
      goToLine(sourceIndex);
    }
    updatePosition();
    search.refresh();
  }

  function handleKey(e) {
    if (e.key === 'F11') {
      e.preventDefault();
      screen.change();
      return true;
    }
    if (e.key === 'Escape' && !e.defaultPrevented) {
      if (!search.bar.hidden) search.reset();
      else if (screen.expanded) screen.change();
      else return false;
      e.preventDefault();
      return true;
    }
    if (screen.expanded && e.key === '/' && !e.target.closest('input')) {
      e.preventDefault();
      search.trigger.click();
      return true;
    }
    return screen.expanded && (e.key === 'ArrowUp' || e.key === 'ArrowDown');
  }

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
    const other = current.issues[current.issues.indexOf(evidence) + delta];
    if (!other) return;
    evidence = other;
    if (!evidence.refs.some(r => r.source === source.value)) {
      source.value = evidence.refs[0].source;
      load();
    } else {
      focusEvidence();
    }
  }

  function focusEvidence() {
    if (!editor || !evidence) return;
    const ref = evidence.refs.find(r => r.source === source.value);
    const row = displayRow(numbers.indexOf(ref.line));
    const index = current.issues.indexOf(evidence);
    const total = current.issues.length;
    previous.disabled = index === 0;
    next.disabled = index === total - 1;
    position.textContent = (index + 1) + ' / ' + total;
    const name = evidence.kind === 'config' ? evidence.name : evidence.status ? evidence.code + ' · ' + evidence.status : evidence.code;
    issueLabel.textContent = name + ' · Line ' + ref.line;
    location.disabled = row < 0;
    const highlight = ['config', 'record'].includes(evidence.kind) ? 'setting-target' : 'issue-target';
    if (markedRow >= 0) editor.removeLineClass(markedRow, 'text', highlight);
    markedRow = row;
    if (row < 0) return notice('This source line is outside the request log.');
    editor.addLineClass(row, 'text', highlight);
    const text = editor.getLine(row);
    const ch = evidence.kind === 'response' ? text.search(/status\s*code/i) : text.indexOf(evidence.name || evidence.code);
    goToLine(row, Math.max(0, ch));
  }

  async function load() {
    const run = ++generation;
    const file = source.value;
    const index = session.files.indexOf(file);
    const flowIndex = current ? current.logIndex ?? session.flows.indexOf(current) : null;
    if (evidence && !evidence.refs.some(r => r.source === file)) evidence = null;
    issueBar.hidden = !evidence;
    markedRow = -1;
    location.disabled = previous.disabled = next.disabled = true;
    issueLabel.textContent = evidence?.code || '';
    position.textContent = '';
    label.textContent = file;
    label.title = source.title = file;
    search.reset();
    editor?.setOption('foldGutter', false);
    original = originalDoc = editor = null;
    setMode(null);
    payloadCodes.clear();
    thread.textContent = current?.scope ? groupLabels[current.scope] + ' · ' + (threadLabel(current) || current.id) : current?.thread || '';
    positionLabel.textContent = '';
    jump.disabled = wrap.disabled = copy.disabled = search.trigger.disabled = xml.disabled = raw.disabled = true;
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
      numbers = sourceLineNumbers(ranges);
      const eventLines = new Set();
      const issueLines = new Set((current?.issues || []).flatMap(e => e.refs.filter(r => r.source === file).map(r => r.line)));
      let first;
      for (const event of current?.events || []) {
        const ref = event.refs.find(r => r.source === file);
        if (!ref) continue;
        eventLines.add(ref.line);
        const line = ref.payloadLine ?? (event.payload?.source === file ? event.payload.line : null);
        if (line && event.code) payloadCodes.set(line, event.code);
        if (event.kind === 'request') first ??= ref.line;
      }
      focusRow = numbers.indexOf(first ?? numbers[0]);
      editor = CodeMirror(slot, {
        // Ignore the phantom row after a final newline, keeping actual blanks.
        value: text.replace(/(?:\r\n?|\n)$/, ''),
        mode: 'application/xml', readOnly: true, lineNumbers: true, lineWrapping: wrap.getAttribute('aria-pressed') === 'true',
        lineNumberFormatter: lineNumber, tabSize: 4, cursorBlinkRate: -1,
        screenReaderLabel: current ? 'Original log for this request' : 'Original log file',
        extraKeys: { 'Cmd-F': () => search.trigger.click(), 'Ctrl-F': () => search.trigger.click() }
      });
      editor.on('renderLine', (cm, handle, row) => {
        const index = cm.getLineNumber(handle);
        const line = physicalLine(index);
        row.dataset.line = line;
        if (eventLines.has(line)) row.classList.add('request-line');
        if (sourceRow(index) === focusRow) row.classList.add('request-start');
        if (issueLines.has(line)) row.classList.add('log-error');
        else if (/^\s*(Request|Response) Message Business Info:/i.test(handle.text)) row.classList.add('log-message');
      });
      const total = text ? editor.lineCount() : 0;
      count.textContent = total.toLocaleString() + (total === 1 ? ' line' : ' lines');
      editor.on('cursorActivity', updatePosition);
      editor.on('scroll', () => { anchor = null; });
      updatePosition();
      wrap.disabled = copy.disabled = search.trigger.disabled = xml.disabled = raw.disabled = false;
      jump.disabled = focusRow < 0;
      editor.refresh();
      focusEvidence();
    } catch (error) {
      if (generation !== run) return;
      count.textContent = 'Unavailable';
      slot.replaceChildren(empty('Could not read the original log', 'If the source changed, reopen the file to refresh it.', 'FileWarning'));
    }
  }
  source.onchange = load;
  function select(flow, target) {
    current = flow;
    evidence = target?.event;
    query = target?.query;
    const record = evidence?.kind === 'record';
    const setting = evidence?.kind === 'config';
    back.lastChild.textContent = setting ? 'Back to Configuration' : record ? 'Back to Records' : 'Back to Issues';
    location.title = 'Jump to the highlighted line';
    location.replaceChildren(icon(setting ? 'Settings2' : record ? 'FileText' : 'CircleAlert'), issueLabel);
    issueBar.classList.toggle('config-location', setting || record);
    previous.hidden = next.hidden = position.hidden = setting || record;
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
    if (screen.expanded) screen.change();
    resize.disconnect();
    search.reset();
    editor?.setOption('foldGutter', false);
    original = originalDoc = editor = null;
    slot.replaceChildren();
  }
  return { panel, select, destroy, handleKey, get evidence() { return evidence; }, get query() { return query; } };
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
    for (const hidden of cm.findMarksAt(from)) if (hidden.__isFold) hidden.clear();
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
  return { trigger, bar, reset, refresh() { if (!bar.hidden) find(); } };
}
