'use strict';

const byId = id => document.getElementById(id);
const display = v => v == null || v === '' ? '—' : String(v);
const make = (tag, text, css = '') => {
  const el = document.createElement(tag);
  if (css) el.className = css;
  if (text != null) el.textContent = text;
  return el;
};
const box = (css, ...children) => {
  const el = make('div', null, css);
  el.append(...children);
  return el;
};
function icon(name, size = 17) {
  const svg = lucide.createElement(lucide[name]);
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}
function button(label, handler, css = '', glyph) {
  const el = make('button', null, css);
  el.type = 'button';
  if (glyph) el.append(icon(glyph));
  if (label) el.append(label);
  if (handler) el.addEventListener('click', handler);
  return el;
}
function iconButton(label, glyph, handler) {
  const el = button('', handler, 'icon-btn', glyph);
  el.title = label;
  el.setAttribute('aria-label', label);
  return el;
}
function pressed(el, active) {
  el.setAttribute('aria-pressed', String(active));
  return el;
}
function selectBox(items, current, change) {
  const el = box('segments');
  for (const [key, label, glyph] of items) {
    const option = button(label, () => {
      for (const child of el.children) pressed(child, child === option);
      change(key);
    }, '', glyph);
    el.append(pressed(option, key === current));
  }
  return el;
}
const stateNames = { success: 'Success', error: 'Error', partial: 'Partial' };
const stateIcons = { success: 'CircleCheck', error: 'CircleX', partial: 'CircleDashed' };
const time = value => {
  if (!Number.isFinite(value)) return '—';
  const d = new Date(value);
  return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
};
const dateTime = value => Number.isFinite(value)
  ? new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + '  ' + time(value)
  : '—';
const duration = value => Number.isFinite(value) ? value.toLocaleString('en-US') + ' ms' : '—';
const refs = e => e.refs?.map(ref => ref.source + ':' + ref.line).join(', ') || '—';
const kindOf = event => event.direction || event.kind;
const shortService = service => display(service).replace(' (Source of Fund)', '');
const titleCase = s => s.charAt(0).toUpperCase() + s.slice(1);
const eventItems = flow => flow.events.filter(e => ['request', 'response', 'payload'].includes(e.kind));
const configItems = flow => flow.events.filter(e => e.kind === 'config');
function detailsGrid(pairs) {
  const dl = make('dl', null, 'details');
  for (const [label, value] of pairs) {
    const dd = make('dd');
    dd.append(value instanceof Node ? value : display(value));
    dl.append(make('dt', label), dd);
  }
  return dl;
}
function empty(title, hint, glyph = 'SearchX') {
  return box('empty', icon(glyph, 26), make('strong', title), make('p', hint));
}
function dataTable(headers, rows) {
  const table = make('table');
  const header = table.createTHead().insertRow();
  for (const h of headers) { const th = make('th'); th.append(h); header.append(th); }
  const tbody = table.createTBody();
  for (const { values, action } of rows) {
    const tr = tbody.insertRow();
    for (const value of values) {
      const td = tr.insertCell();
      td.append(value instanceof Node ? value : display(value));
    }
    if (action) {
      tr.className = 'clickable';
      tr.addEventListener('click', event => {
        if (!event.target.closest('button') && !window.getSelection()?.toString()) action();
      });
    }
  }
  return box('table-wrap', table);
}
function statusCode(code) {
  return make('span', display(code), !code ? 'muted' : 'status-code ' + (code === '200' ? 'success' : 'error'));
}
let noticeTimer;
function notice(text, persist = false) {
  const el = byId('notice');
  clearTimeout(noticeTimer);
  el.textContent = text;
  el.hidden = false;
  if (!persist) noticeTimer = setTimeout(() => { el.hidden = true; }, 3200);
}
function copyButton(getValue, label = 'Copy', withLabel = false, caption = 'Copy') {
  const el = iconButton(label, 'Copy', async () => {
    try {
      await navigator.clipboard.writeText(typeof getValue === 'function' ? getValue() : getValue);
      el.replaceChildren(icon('Check'));
      if (withLabel) el.append('Copied');
      setTimeout(reset, 1400);
    } catch {
      el.replaceChildren('Copy failed');
      setTimeout(reset, 2000);
    }
  });
  function reset() {
    el.replaceChildren(icon('Copy', 15));
    if (withLabel) el.append(caption);
  }
  if (withLabel) el.className = 'text-btn';
  reset();
  return el;
}

function openDrawer(title, subtitle, glyph) {
  const el = byId('drawer');
  const h = make('h2', title);
  h.id = 'drawer-title';
  const head = box('drawer-head', box('tile violet', icon(glyph, 21)), box('grow', h, make('div', subtitle, 'muted')),
    iconButton('Close', 'X', () => el.close()));
  const content = box('drawer-content');
  el.replaceChildren(head, content);
  if (!el.open) el.showModal();
  return content;
}
for (const el of document.querySelectorAll('[data-icon]')) el.append(icon(el.dataset.icon));
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', e => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    }
  });
}
byId('drawer').addEventListener('close', () => {
  if (!byId('drawer').open) byId('drawer').replaceChildren();
});
