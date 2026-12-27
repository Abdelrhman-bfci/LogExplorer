'use strict';

let flows = [], matches = [], session, selected, stateFilter = 'all', page = 0, activeTab = 'Events';
let rawMode = false;
const pageSize = 50;
const bookmarks = new Set();
const list = byId('flow-list');
const detail = byId('detail');
const search = byId('search');
const sort = byId('sort');
const starFilter = byId('star-filter');
const readBody = id => session.bodies ? session.bodies.get(id) : window.logExplorer.readPayload(id);
const onlyStars = () => starFilter.getAttribute('aria-pressed') === 'true';
const mobile = matchMedia('(max-width: 960px)');
const closeRail = () => document.body.classList.remove('show-list');
const dashboardView = byId('dashboard-view');
let dashboardOpen = false, dashboardSelection;

// The dashboard summarizes the loaded session. It never re-reads a log file.
function renderDash() {
  renderDashboard(dashboardView, requestMetrics(session.flows), {
    onOpen: row => {
      setDashboard(false);
      if (flows !== session.flows) switchGroup('thread');
      rawMode = false;
      activeTab = 'Events';
      stateFilter = 'all';
      pressed(starFilter, false);
      // Match the measured inbound calls exactly. Searching all message text
      // would also include partial flows and downstream calls with this code.
      dashboardSelection = new Set(row.records.map(r => flows[r.index]));
      search.value = row.label;
      filterFlows();
      if (mobile.matches) document.body.classList.add('show-list');
    },
    onSelect: index => {
      setDashboard(false);
      if (flows !== session.flows) switchGroup('thread');
      rawMode = false;
      activeTab = 'Events';
      selectFlow(flows[index]);
    },
    onClose: () => setDashboard(false),
    onOpenLogs: () => byId('open').click()
  });
}
function setDashboard(open) {
  dashboardOpen = open;
  document.body.classList.toggle('dashboard', open);
  dashboardView.hidden = !open;
  pressed(byId('dashboard'), open);
  if (!open) {
    dashboardView.replaceChildren();
    return byId('dashboard').focus({ preventScroll: true });
  }
  renderDash();
  dashboardView.scrollTop = 0;
  dashboardView.focus({ preventScroll: true });
}

function setSession(result) {
  releaseLogView();
  clearFlowChats();
  lastComparison = null;
  session = result;
  setGrouping(result.traces?.length && !result.flows.some(f => f.integrations.length) ? 'trace' : 'thread');
  for (const flow of [...result.flows, ...(result.traces || []), ...(result.spans || [])]) {
    const fields = [flow.id, flow.code, flow.status, flow.state, flow.thread, flow.traceId, ...(flow.spanIds || []), ...(flow.threads || []), ...comparison.sourceNames(flow)];
    for (const r of flow.records || []) fields.push(r.component, r.parentSpanId);
    for (const e of flow.events) fields.push(e.code, e.service, e.request, e.async, e.status, e.statusMessage, e.sender, e.receiver, e.clientUrl, e.exceptionId);
    flow.searchable = [...new Set(fields)].join(' ').toLowerCase();
  }
  byId('sample').hidden = !result.sample;
  byId('filename').textContent = result.files.length > 1 ? result.files.length + ' log files' : result.files[0];
  bookmarks.clear();
  selected = null;
  const preferred = localStorage.getItem('flowSort');
  sort.value = ['latest', 'oldest', 'slowest', 'fastest'].includes(preferred) ? preferred : 'latest';
  activeTab = 'Events';
  rawMode = false;
  resetFilters();
  if (dashboardOpen) renderDash();
}
function resetFilters() {
  dashboardSelection = null;
  search.value = '';
  stateFilter = 'all';
  pressed(starFilter, false);
  filterFlows();
}
function filterFlows(target) {
  const terms = search.value.toLowerCase().trim().split(/\s+/);
  matches = flows.filter(f => (!onlyStars() || bookmarks.has(f)) &&
    (stateFilter === 'all' || f.state === stateFilter) &&
    (dashboardSelection ? dashboardSelection.has(f) : terms.every(t => f.searchable.includes(t))));
  if (sort.value === 'oldest') matches.reverse();
  if (sort.value === 'slowest') matches.sort((a, b) => (b.duration ?? -1) - (a.duration ?? -1));
  if (sort.value === 'fastest') matches.sort((a, b) => (a.duration ?? Infinity) - (b.duration ?? Infinity));
  sort.parentElement.classList.toggle('active', sort.value !== 'latest');
  sort.parentElement.title = sort.selectedOptions[0].text;
  byId('flow-count').textContent = matches.length.toLocaleString();
  for (const child of byId('filters').children) pressed(child, child.dataset.state === stateFilter);
  selected = target || matches[0];
  page = Math.max(0, Math.floor(matches.indexOf(selected) / pageSize));
  renderList();
  renderDetail();
}
function selectFlow(target) {
  if (!target) return;
  if (!matches.includes(target)) resetFilters();
  choose(matches.indexOf(target));
}
function choose(index) {
  if (index < 0 || index >= matches.length) return;
  selected = matches[index];
  const nextPage = Math.floor(index / pageSize);
  if (page !== nextPage) {
    page = nextPage;
    renderList();
  } else {
    [...list.children].forEach((row, i) => pressed(row, i === index % pageSize));
  }
  list.children[index % pageSize]?.scrollIntoView({ block: 'nearest' });
  closeRail();
  renderDetail();
}
function toggleStar(flow) {
  if (bookmarks.has(flow)) bookmarks.delete(flow);
  else bookmarks.add(flow);
  if (onlyStars() && !bookmarks.has(flow)) return filterFlows();
  const pos = list.scrollTop;
  renderList();
  list.scrollTop = pos;
  pressed(byId('bookmark'), bookmarks.has(flow));
}
function renderList() {
  list.replaceChildren();
  const pager = byId('pagination');
  pager.replaceChildren();
  if (!matches.length) {
    if (flows.length) {
      list.append(empty('No matching flows', 'Try clearing your search and filters.'), button('Reset filters', resetFilters, 'reset'));
    } else list.append(empty('No flows found', 'Open a supported log file.', 'FileSearch'));
    return;
  }
  const start = page * pageSize;
  matches.slice(start, start + pageSize).forEach((f, i) => {
    const el = pressed(button('', () => choose(start + i), 'flow'), selected === f);
    const status = box('state-icon ' + f.state, icon(stateIcons[f.state], 18));
    status.title = stateNames[f.state];
    const code = f.entryCode || f.code;
    const name = box('flow-name', make('strong', code));
    if (bookmarks.has(f)) name.append(icon('Bookmark', 13));
    const identifier = !f.scope && !f.hasAsync && f.thread ? f.thread : f.id.slice(0, 8) + (f.id.length > 8 ? '…' : '');
    const sub = box('flow-sub mono', make('span', time(f.start)), make('span', '·'), make('span', identifier));
    el.append(status, box('flow-text', name, sub), make('span', duration(f.duration), 'flow-time'));
    el.title = [code, !f.threadOnly && f.id, stateNames[f.state], f.status, threadLabel(f), f.traceId, dateTime(f.start)].filter(Boolean).join(' · ');
    el.setAttribute('aria-label', el.title);
    list.append(el);
  });
  list.scrollTop = 0;
  const prev = iconButton('Previous page', 'ChevronLeft', () => choose(start - pageSize));
  const next = iconButton('Next page', 'ChevronRight', () => choose(start + pageSize));
  prev.disabled = page === 0;
  next.disabled = matches.length <= start + pageSize;
  if (matches.length > pageSize) {
    pager.append(make('span', (start + 1) + '–' + Math.min(start + pageSize, matches.length) + ' of ' + matches.length), box('spacer'), prev, next);
  } else {
    const noun = byId('list-heading').textContent.toLowerCase();
    pager.append(icon('ArrowUpDown', 14), make('span', sort.selectedOptions[0].text), box('spacer'), make('span', matches.length + ' of ' + flows.length + ' ' + noun));
  }
}
function overview(flow) {
  const badge = box('badge ' + flow.state, icon(stateIcons[flow.state], 14), stateNames[flow.state]);
  const name = box('flow-title', make('h1', flow.code), badge);
  if (flow.status) name.append(make('span', flow.status, 'root-code mono'));
  if (threadLabel(flow)) {
    const thread = box('thread', icon('Cpu', 14), make('span', threadLabel(flow)));
    thread.title = flow.threads?.join(' · ') || 'Thread · ' + flow.thread;
    name.append(thread);
  }
  const mark = pressed(iconButton('Bookmark this flow', 'Bookmark', () => toggleStar(flow)), bookmarks.has(flow));
  mark.id = 'bookmark';
  const index = matches.indexOf(flow);
  const prev = iconButton('Previous flow (↑)', 'ChevronUp', () => choose(index - 1));
  const next = iconButton('Next flow (↓)', 'ChevronDown', () => choose(index + 1));
  prev.disabled = index <= 0;
  next.disabled = index === matches.length - 1;
  const compare = button('Compare', () => openComparison(flow), 'compare-trigger', 'GitCompareArrows');
  compare.title = 'Compare two flows';
  const actions = box('flow-actions', compare, chatButton(flow), mark, box('nav-buttons', prev, next));
  const idLabel = flowIdLabel(flow);
  const uid = box('meta-id', make('span', idLabel), make('code', flow.id), copyButton(flow.id, 'Copy ' + idLabel));
  uid.querySelector('code').title = flow.id;
  const toggle = button('Raw log', () => {
    if (rawMode && logView?.evidence) return returnFromLog();
    rawMode = !rawMode;
    renderDetail();
    byId('raw-toggle').focus({ preventScroll: true });
  }, 'raw-toggle');
  toggle.id = 'raw-toggle';
  toggle.prepend(make('span', null, 'switch-track'));
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(rawMode));
  toggle.title = flow.scope ? 'Show records for this ' + flow.scope : 'Show original log lines for this request on its thread';
  uid.append(toggle);
  const metadata = box('meta', box('row', icon('CalendarDays', 15), dateTime(flow.start)), box('row', icon('Timer', 16), duration(flow.duration)), uid);
  const overview = box('overview', name, actions, metadata);
  if (flow.traceId || flow.spanIds?.length) overview.append(traceMetadata(flow));
  return overview;
}
function addIntegrations(flow, area) {
  if (!flow.integrations.length) return area.append(empty('No integrations', 'No component calls were recorded.', 'Network'));
  const rows = flow.integrations.map(call => {
    const action = () => inspectCall(flow, call);
    const service = subtext(button(call.service, action, 'link'), call.clientUrl, 'Client URL');
    const code = call.messages.find(m => m.kind === 'request')?.code || call.messages[0].code;
    return { action, values: [call.caller, service, subtext(make('strong', code), call.request, 'Request UID'),
      display(call.receiver), resultCell(call), duration(call.duration), call.complete ? 'Complete' : 'Partial'] };
  });
  area.append(dataTable(['Caller', 'Service / Client URL', 'Message / UID', 'Receiver code', 'Status', 'Duration', 'Completeness'], rows));
}
function addIssues(flow, area) {
  if (!flow.issues.length) return area.append(empty('No linked issues', 'No exceptions or unsuccessful responses were linked to this flow.', 'CircleCheck'));
  for (const issue of flow.issues) {
    const item = issueInfo(issue, flow);
    if (issue.kind === 'response') item.append(button('Inspect response', () => inspectEvent(flow, issue), 'link', 'CodeXml'));
    area.append(item);
  }
}
function openLogEvidence(event, ref) {
  // An issue can also be opened from a service inside the expanded diagram.
  byId('drawer').close();
  byId('expanded').close();
  rawMode = true;
  const query = detail.querySelector('.config-tools input')?.value;
  renderDetail({ event, ref, query });
  byId('raw-toggle').focus({ preventScroll: true });
}
function returnFromLog() {
  const { evidence, query } = logView;
  const setting = evidence.kind === 'config';
  rawMode = false;
  activeTab = setting ? 'Configuration' : evidence.kind === 'record' ? 'Records' : 'Issues';
  renderDetail();
  if (evidence.kind === 'record') return detail.querySelector('.trace-records').showRecord(evidence.index);
  if (setting) {
    const field = detail.querySelector('.config-tools input');
    if (query) {
      field.value = query;
      field.dispatchEvent(new Event('input'));
    }
    const index = configItems(selected).indexOf(evidence);
    const item = detail.querySelector('[data-config-index="' + index + '"]');
    item.open = true;
    item.querySelector('summary').focus({ preventScroll: true });
    item.scrollIntoView({ block: 'center' });
    return;
  }
  const card = detail.querySelectorAll('.issue-card')[selected.issues.indexOf(evidence)];
  card?.querySelector('.view-issue')?.focus({ preventScroll: true });
  card?.scrollIntoView({ block: 'center' });
}
function addTabs(flow) {
  const panel = box('panel records');
  const tabs = box('tabs');
  const body = box('tab-content');
  const spec = [
    ['Events', 'List', eventItems(flow).length, addEvents],
    ['Configuration', 'SlidersHorizontal', configItems(flow).length, addConfigurations],
    ['Integrations', 'Blocks', flow.integrations.length, addIntegrations],
    ['Issues', 'CircleAlert', flow.issues.length, addIssues],
    ['UID links', 'Link2', null, addRequestAsync]
  ];
  if (flow.records) spec.push(['Records', 'Logs', flow.records.length, addTraceRecords]);
  if (!flow.records && activeTab === 'Records') activeTab = 'Events';
  if (flow.records && !eventItems(flow).length && activeTab === 'Events') activeTab = 'Records';
  function show(name) {
    activeTab = name;
    [...tabs.children].forEach((el, i) => pressed(el, spec[i][0] === name));
    body.replaceChildren();
    spec.find(s => s[0] === name)[3](flow, body);
  }
  for (const [label, glyph, count] of spec) {
    const tab = button(label, () => show(label), '', glyph);
    if (count != null) tab.append(make('span', String(count), label === 'Issues' && count ? 'count error' : 'count'));
    tabs.append(tab);
  }
  show(activeTab);
  panel.append(tabs, body);
  detail.append(panel);
}
function renderDetail(target) {
  releaseDiagram?.();
  if (!rawMode || !selected) releaseLogView();
  detail.replaceChildren();
  detail.classList.toggle('viewing-log', rawMode && !!selected);
  detail.scrollTop = 0;
  if (!selected) {
    if (!flows.length && session.files.length) {
      detail.classList.add('viewing-log');
      detail.append(make('p', 'No recognized flows. Showing the full source file.', 'note'));
      addOriginalLog(detail, session, null);
      return;
    }
    const el = empty(flows.length ? 'No matching flows' : 'No recognized events', flows.length ? 'Clear the filters to return to all loaded flows.' : 'Look for JBoss or MCC messages with a request or async UID.', 'FileSearch');
    el.append(flows.length ? button('Clear filters', resetFilters, 'primary') : button('Open logs', () => byId('open').click(), 'primary', 'FolderOpen'));
    detail.append(el);
    return;
  }
  detail.append(overview(selected));
  if (rawMode) {
    addOriginalLog(detail, session, selected, target);
    return;
  }
  const graph = box('diagram-slot');
  detail.append(graph);
  addFlowDiagram(selected, graph);
  addTabs(selected);
}
for (const [state, name] of Object.entries({ all: 'All', ...stateNames })) {
  const el = button(name, () => { stateFilter = state; filterFlows(); }, state);
  el.dataset.state = state;
  byId('filters').append(el);
}
search.oninput = () => { dashboardSelection = null; filterFlows(); };
sort.onchange = () => {
  localStorage.setItem('flowSort', sort.value);
  filterFlows();
};
starFilter.onclick = () => {
  pressed(starFilter, !onlyStars());
  filterFlows();
};
byId('dashboard').onclick = () => setDashboard(!dashboardOpen);
byId('menu').onclick = () => document.body.classList.toggle('show-list');
byId('scrim').onclick = closeRail;
byId('source').onclick = () => {
  const content = openDrawer('Log files', session.sample ? 'Synthetic sample data' : 'Loaded locally', 'Files');
  for (const file of session.files) content.append(box('filename', icon('FileText'), file));
  content.append(detailsGrid([['Thread flows', session.flows.length], ['Traces', session.traces?.length || 0],
    ['Spans', session.spans?.length || 0], ['Unlinked exceptions', session.stats.unlinked || 0], ['Unlinked settings', session.stats.unlinkedConfig || 0]]));
  content.append(make('p', 'Logs are parsed locally. Cursor chat sends your message, conversation and reviewed context. Solving an issue also shares the source files you approve.'));
  if (!session.sample) {
    const error = make('p', '', 'add-log-error');
    content.append(button('Add logs to session', () => addLogFiles(error), 'text-btn', 'FilePlus2'), error);
  }
  if (window.logExplorer?.logHistory) content.append(button('Recent logs', showLogHistory, 'text-btn', 'History'));
  if (!session.sample) content.append(button('Show sample data', () => {
    byId('drawer').close();
    window.logExplorer?.clearLogs();
    setSession(sampleSession());
  }, 'text-btn', 'FileCode'));
};
function theme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const toggle = byId('theme');
  toggle.replaceChildren(icon(dark ? 'Sun' : 'Moon', 19));
  toggle.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  toggle.setAttribute('aria-label', toggle.title);
}
theme(localStorage.getItem('theme') === 'dark');
byId('theme').onclick = () => {
  theme(document.documentElement.dataset.theme !== 'dark');
  localStorage.setItem('theme', document.documentElement.dataset.theme);
};
async function openLogs(load, panel, after) {
  const open = byId('open');
  if (open.disabled) return;
  open.disabled = byId('history').disabled = byId('source').disabled = true;
  notice('Reading logs locally…', true);
  try {
    const result = await load();
    if (result) {
      for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
      closeRail();
      setSession(result);
      after?.(result);
    }
    if (result?.historyWarning) notice(result.historyWarning);
    else byId('notice').hidden = true;
  } catch (error) {
    if (panel?.isConnected && panel.closest('dialog[open]')) {
      byId('notice').hidden = true;
      panel.textContent = error.message;
    } else notice('Could not open logs. ' + error.message);
  } finally {
    open.disabled = byId('history').disabled = byId('source').disabled = false;
  }
}
byId('open').onclick = () => {
  if (window.logExplorer) openLogs(() => window.logExplorer.openLogs());
  else byId('file-input').click();
};
async function browserLogs(files) {
  const sources = uniqueSources(files.map(file => file.name));
  const { data, bodies, readLog } = await analyzeSources(files, sources);
  return { ...data, bodies, readLog, inputs: files };
}
function addLogFiles(error, resume) {
  const original = selected;
  const after = () => {
    const mode = original?.scope || 'thread';
    const retained = comparison.restore(original, groupList(mode));
    if (retained) switchGroup(mode, retained);
    resume?.();
  };
  if (window.logExplorer) return openLogs(() => window.logExplorer.addLogs(), error, after);
  const picker = make('input');
  picker.type = 'file';
  picker.multiple = true;
  picker.onchange = () => openLogs(() => browserLogs([...(session.inputs || []), ...picker.files]), error, after);
  picker.click();
}
byId('file-input').onchange = e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) openLogs(() => browserLogs(files));
};
document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'f' && document.querySelector('#find-payload')) {
      e.preventDefault();
      byId('find-payload').click();
    }
    return;
  }
  if (!dashboardOpen && logView?.handleKey(e)) return;
  if (dashboardOpen && ((e.metaKey || e.ctrlKey) && e.key === 'f' || e.key === '/' && !e.target.closest('input'))) {
    e.preventDefault();
    return dashboardView.querySelector('input')?.focus();
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'f' && byId('find-log')) {
    e.preventDefault();
    return byId('find-log').click();
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'o') {
    e.preventDefault();
    return byId('open').click();
  }
  if (dashboardOpen && e.target.closest('input[type=search]') && e.key === 'Escape' && e.target.value) return;
  if (e.key === 'Escape' && dashboardOpen) return setDashboard(false);
  if (e.key === 'Escape') closeRail();
  if (e.target.closest('input,select') || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === '/') {
    e.preventDefault();
    if (mobile.matches) document.body.classList.add('show-list');
    search.focus();
  }
  if (!dashboardOpen && !e.target.closest('.log-lines') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    choose(matches.indexOf(selected) + (e.key === 'ArrowDown' ? 1 : -1));
  }
});
setSession(sampleSession());
if (window.logExplorer?.logHistory) {
  byId('history').hidden = false;
  byId('history').onclick = showLogHistory;
  openLogs(() => window.logExplorer.reopenLogs('startup'));
}
