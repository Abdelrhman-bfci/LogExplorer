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
let dashboardOpen = false, dashFilter = 'all';

// The dashboard summarizes the loaded session. It never re-reads a log file.
function renderDash() {
  renderDashboard(dashboardView, requestMetrics(flows), {
    filter: dashFilter,
    onFilter: key => { dashFilter = key; renderDash(); },
    onOpen: term => { setDashboard(false); search.value = term; filterFlows(); },
    onClose: () => setDashboard(false),
    onOpenLogs: () => byId('open').click()
  });
}
function setDashboard(open) {
  dashboardOpen = open;
  document.body.classList.toggle('dashboard', open);
  dashboardView.hidden = !open;
  pressed(byId('dashboard'), open);
  if (!open) return byId('dashboard').focus({ preventScroll: true });
  renderDash();
  dashboardView.scrollTop = 0;
  dashboardView.focus({ preventScroll: true });
}

function setSession(result) {
  releaseLogView();
  session = result;
  flows = result.flows;
  for (const flow of flows) {
    const fields = [flow.id, flow.code, flow.status, flow.state, flow.thread];
    for (const e of flow.events) fields.push(e.code, e.service, e.request, e.status, e.statusMessage, e.sender, e.receiver, e.clientUrl, e.exceptionId);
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
  search.value = '';
  stateFilter = 'all';
  pressed(starFilter, false);
  filterFlows();
}
function filterFlows(target) {
  const terms = search.value.toLowerCase().trim().split(/\s+/);
  matches = flows.filter(f => (!onlyStars() || bookmarks.has(f)) &&
    (stateFilter === 'all' || f.state === stateFilter) && terms.every(t => f.searchable.includes(t)));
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
    const name = box('flow-name', make('strong', f.code));
    if (bookmarks.has(f)) name.append(icon('Bookmark', 13));
    const sub = box('flow-sub mono', make('span', time(f.start)), make('span', '·'), make('span', f.id.slice(0, 8) + (f.id.length > 8 ? '…' : '')));
    el.append(status, box('flow-text', name, sub), make('span', duration(f.duration), 'flow-time'));
    el.title = [f.code, f.id, stateNames[f.state], f.status, f.thread, dateTime(f.start)].filter(Boolean).join(' · ');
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
    pager.append(icon('ArrowUpDown', 14), make('span', sort.selectedOptions[0].text), box('spacer'), make('span', matches.length + ' of ' + flows.length + ' flows'));
  }
}
function overview(flow) {
  const badge = box('badge ' + flow.state, icon(stateIcons[flow.state], 14), stateNames[flow.state]);
  const name = box('flow-title', make('h1', flow.code), badge);
  if (flow.status) name.append(make('span', flow.status, 'root-code mono'));
  if (flow.thread) {
    const thread = box('thread', icon('Cpu', 14), make('span', flow.thread));
    thread.title = 'Thread · ' + flow.thread;
    name.append(thread);
  }
  const mark = pressed(iconButton('Bookmark this flow', 'Bookmark', () => toggleStar(flow)), bookmarks.has(flow));
  mark.id = 'bookmark';
  const index = matches.indexOf(flow);
  const prev = iconButton('Previous flow (↑)', 'ChevronUp', () => choose(index - 1));
  const next = iconButton('Next flow (↓)', 'ChevronDown', () => choose(index + 1));
  prev.disabled = index <= 0;
  next.disabled = index === matches.length - 1;
  const actions = box('flow-actions', mark, box('nav-buttons', prev, next));
  const uid = box('meta-id', make('span', flow.hasAsync ? 'Async UID' : 'Request UID'), make('code', flow.id), copyButton(flow.id, 'Copy UID'));
  uid.querySelector('code').title = flow.id;
  const toggle = button('Raw log', () => {
    if (rawMode && logView?.issue) return returnToIssue(logView.issue);
    rawMode = !rawMode;
    renderDetail();
    byId('raw-toggle').focus({ preventScroll: true });
  }, 'raw-toggle');
  toggle.id = 'raw-toggle';
  toggle.prepend(make('span', null, 'switch-track'));
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(rawMode));
  toggle.title = 'Show original log lines for this request on its thread';
  uid.append(toggle);
  const metadata = box('meta', box('row', icon('CalendarDays', 15), dateTime(flow.start)), box('row', icon('Timer', 16), duration(flow.duration)), uid);
  return box('overview', name, actions, metadata);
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
function openIssueLog(issue, ref) {
  // An issue can also be opened from a service inside the expanded diagram.
  byId('drawer').close();
  byId('expanded').close();
  rawMode = true;
  renderDetail({ issue, ref });
  byId('raw-toggle').focus({ preventScroll: true });
}
function returnToIssue(issue) {
  const index = selected.issues.indexOf(issue);
  rawMode = false;
  activeTab = 'Issues';
  renderDetail();
  const card = detail.querySelectorAll('.issue-card')[index];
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
search.oninput = () => filterFlows();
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
  content.append(detailsGrid([['Flows', flows.length], ['Unlinked exceptions', session.stats.unlinked || 0], ['Unlinked settings', session.stats.unlinkedConfig || 0]]));
  content.append(make('p', 'Logs are parsed locally. Solving an issue shares the context you approve and selected source code with Cursor. Check for sensitive values before sharing or copying.'));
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
async function openLogs(load, panel) {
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
    }
    if (result?.historyWarning) notice(result.historyWarning);
    else byId('notice').hidden = true;
  } catch (error) {
    if (panel?.isConnected && byId('drawer').open) {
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
byId('file-input').onchange = e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  openLogs(async () => {
    const sources = uniqueSources(files.map(file => file.name));
    const { data, bodies, readLog } = await analyzeSources(files, sources);
    return { ...data, bodies, readLog };
  });
};
document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'f' && document.querySelector('#find-payload')) {
      e.preventDefault();
      byId('find-payload').click();
    }
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'f' && byId('find-log')) {
    e.preventDefault();
    return byId('find-log').click();
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'o') {
    e.preventDefault();
    return byId('open').click();
  }
  if (e.key === 'Escape' && dashboardOpen) return setDashboard(false);
  if (e.key === 'Escape') closeRail();
  if (e.target.closest('input,select') || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === '/') {
    e.preventDefault();
    if (dashboardOpen) setDashboard(false);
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
