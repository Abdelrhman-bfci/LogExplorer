'use strict';

function showLogHistory() {
  const api = window.logExplorer;
  const content = openDrawer('Recent logs', 'The last 20 selections on this device', 'History');
  content.classList.add('history-panel');
  const search = make('input');
  search.type = 'search';
  search.placeholder = 'Search by file or folder';
  search.setAttribute('aria-label', search.placeholder);
  const open = button('Open logs', () => load(() => api.openLogs()), 'primary', 'FolderOpen');
  const status = make('div', null, 'history-status');
  status.setAttribute('role', 'status');
  const list = box('history-list');
  const restore = button('Reopen last logs on startup', () => update(() => api.restoreOnStartup(!state.restore)), 'raw-toggle');
  restore.prepend(make('span', null, 'switch-track'));
  restore.setAttribute('role', 'switch');
  restore.id = 'restore-logs';
  const clear = button('Clear history', () => {
    footer.replaceChildren(make('strong', 'Clear history? Your files will stay on disk.'), box('spacer'),
      button('Cancel', resetFooter, 'text-btn'),
      button('Clear history', () => update(() => api.clearHistory()), 'text-btn clear-history'));
  }, 'text-btn clear-history', 'Trash2');
  const footer = box('row history-footer');
  function resetFooter() { footer.replaceChildren(restore, box('spacer'), clear); }
  resetFooter();
  content.append(box('row history-tools', box('search-box grow', icon('Search'), search), open),
    status, list, footer, make('p', 'Flowline saves file paths and opening times here. Reopening a selection reads the latest files from disk.', 'history-hint'));
  let state;
  async function update(action) {
    content.inert = true;
    status.textContent = '';
    try {
      state = await action();
      restore.setAttribute('aria-checked', String(state.restore));
      clear.disabled = !state.entries.length;
      if (!state.entries.length) search.value = '';
      resetFooter();
      render();
    } catch (error) {
      status.textContent = error.message;
      if (!state) restore.disabled = clear.disabled = true;
    } finally { content.inert = false; }
  }
  async function load(action) {
    content.inert = true;
    status.textContent = 'Reading logs locally…';
    status.classList.add('loading');
    await openLogs(action, status);
    if (status.textContent === 'Reading logs locally…') status.textContent = '';
    status.classList.remove('loading');
    content.inert = false;
  }

  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  function dayLabel(date) {
    if (date.toDateString() === today.toDateString()) return 'Today';
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function render() {
    list.replaceChildren();
    const query = search.value.trim().toLowerCase();
    let lastDay;
    for (const { id, files, openedAt } of state.entries) {
      if (!files.some(path => path.toLowerCase().includes(query))) continue;
      const date = new Date(openedAt);
      const day = dayLabel(date);
      if (lastDay !== day) list.append(make('h3', day));
      lastDay = day;
      const current = session.historyId === id;
      const group = files.length > 1;
      const names = files.map(path => path.split(/[\\/]/).pop());
      const headline = box('row', make('strong', names.join(', ')));
      if (group) headline.append(make('span', files.length + ' files', 'count'));
      if (current) headline.append(make('span', 'Current', 'badge success'));
      const folders = [...new Set(files.map((path, i) => path.slice(0, -names[i].length)))];
      const item = button('', () => load(() => api.reopenLogs(id)), 'reopen-log');
      item.title = (current ? 'Reload' : 'Open') + '\n' + files.join('\n');
      item.setAttribute('aria-label', (current ? 'Reload ' : 'Open ') + names.join(', '));
      item.append(box('tile ' + (group ? 'blue' : 'violet'), icon(group ? 'Files' : 'FileText', 18)),
        box('grow', headline, make('div', folders.join(' · '), 'history-path')),
        make('time', date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })),
        icon(current ? 'RefreshCw' : 'ChevronRight', 15));
      const remove = iconButton('Remove from history · ' + names.join(', '), 'X', () => update(() => api.removeHistory(id)));
      list.append(box('row history-entry', item, remove));
    }
    if (!list.childElementCount) list.append(query
      ? empty('No matching logs', 'Search for another file or folder.')
      : empty('No recent logs', 'Open one or more files to start your history.', 'History'));
  }
  search.oninput = () => { if (state) render(); };
  update(() => api.logHistory()).then(() => {
    if (content.isConnected) search.focus();
  });
}
