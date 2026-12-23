'use strict';

// Only fetch the account's catalog when the user opens or refreshes the
// picker. Keep the chosen model available even when the catalog is offline.
function cursorModelPicker(current, { keyField, plan, onSelect } = {}) {
  const label = make('span', current, 'ellipsis');
  const trigger = button('', null, 'model-trigger');
  trigger.append(icon('Box', 15), label, icon('ChevronDown', 14));
  const search = fixInput('Search Cursor models', '', 'search');
  search.placeholder = 'Search models or enter an ID';
  search.maxLength = 160;
  search.autofocus = true;
  const reload = iconButton('Refresh models from Cursor', 'RefreshCw', () => load());
  const list = box('model-choices');
  list.id = 'cursor-models';
  const status = make('span', '', 'muted');
  status.setAttribute('role', 'status');
  const menu = box('model-menu', box('row model-search', icon('Search', 16), search, reload), list, status);
  menu.popover = 'auto';
  trigger.popoverTargetElement = menu;
  const host = box('model-picker', trigger, menu);
  let choices = [], loaded = false, error = '', saving = false, revision = 0;

  function selected(id) {
    current = id;
    const name = choices.find(m => m.id === id)?.displayName || id;
    label.textContent = name;
    trigger.title = 'Select Cursor model · ' + id;
    trigger.setAttribute('aria-label', 'Select Cursor model, currently ' + name);
  }
  async function choose(id) {
    if (saving || reload.disabled) return;
    saving = true;
    try {
      if (id !== current && !keyField) await fixAction('setModel', { model: id, id: plan?.id });
      selected(id);
      if (plan) plan.model = id;
      onSelect?.(id);
      if (menu.matches(':popover-open')) menu.hidePopover();
      trigger.focus();
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
      render();
    }
  }
  function render() {
    list.replaceChildren();
    const typed = search.value.trim();
    const matches = choices.filter(m => (m.displayName + ' ' + m.id).toLowerCase().includes(typed.toLowerCase()));
    function option(id, name, subtitle) {
      const item = button('', () => choose(id), 'model-option');
      item.append(box('model-label', make('strong', name, 'ellipsis'), make('span', subtitle, 'muted ellipsis')));
      if (id === current) item.append(icon('Check', 16));
      item.title = id;
      item.disabled = reload.disabled;
      list.append(pressed(item, current === id));
    }
    for (const m of matches) option(m.id, m.displayName, m.id);
    if (!typed && !choices.some(m => m.id === current)) option(current, current, 'Current selection');
    if (typed && !matches.length && /^[\w./:-]+$/.test(typed)) option(typed, 'Use custom model ID', typed);
    status.textContent = error || (reload.disabled ? 'Loading models from Cursor…' :
      !list.children.length ? 'No matching models' : keyField ? 'Save settings to use this model.' : 'Selection is saved on this device.');
    status.classList.toggle('model-error', !!error);
  }
  async function load() {
    if (reload.disabled || saving) return;
    const run = ++revision;
    reload.disabled = true;
    error = '';
    render();
    try {
      const result = await fixAction('models', { apiKey: keyField?.value });
      if (run !== revision || !host.isConnected) return;
      choices = result;
      loaded = choices.length > 0;
      if (!loaded) error = 'No models returned. Enter a model ID or refresh.';
      selected(current);
    } catch (err) {
      if (run === revision) error = err.message;
    } finally {
      if (run === revision) {
        reload.disabled = false;
        render();
      }
    }
  }
  keyField?.addEventListener('input', () => {
    revision++;
    loaded = reload.disabled = false;
    choices = [];
    error = '';
    selected(current);
  });
  menu.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    const r = trigger.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left, innerWidth - 348)) + 'px';
    const above = innerHeight - r.bottom < 330 && r.top > innerHeight - r.bottom;
    menu.style.top = above ? 'auto' : (r.bottom + 6) + 'px';
    menu.style.bottom = above ? (innerHeight - r.top + 6) + 'px' : 'auto';
    menu.style.maxHeight = Math.min(355, (above ? r.top : innerHeight - r.bottom) - 16) + 'px';
    search.value = '';
    if (loaded) render();
    else load();
  });
  menu.onkeydown = e => {
    const items = [...list.querySelectorAll('button:enabled')];
    if (!items.length) return;
    if (e.key === 'Enter' && e.target === search) {
      e.preventDefault();
      items[0].click();
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = items.indexOf(e.target);
    if (e.key === 'ArrowUp' && i === 0) return search.focus();
    items[e.key === 'ArrowDown' ? (i + 1) % items.length : i < 0 ? items.length - 1 : i - 1].focus();
  };
  search.oninput = render;
  selected(current);
  return { host, trigger, get value() { return current; } };
}
