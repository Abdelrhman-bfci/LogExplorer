'use strict';

// Locate complete documents in mixed log text. The browser XML parser still
// validates each candidate. A broken record must not swallow the next one.
function* xmlCandidates(text) {
  const tokens = /^(?:\[\d{1,2}\/\d{1,2}\/\d{2,4} |\d{1,2}-[a-z]{3}-\d{4} )|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE\b|<(\/?)([\w:.-]+)(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?\/?>/gim;
  const stack = [];
  let start, name, blocked = false;
  for (const match of text.matchAll(tokens)) {
    const [tag, close, key] = match;
    const declaration = /^<\?xml\s/i.test(tag);
    if (tag[0] !== '<' || declaration || /^<!DOCTYPE/i.test(tag)) {
      blocked = /^<!DOCTYPE/i.test(tag);
      if (start != null || blocked) yield { start, invalid: true };
      start = declaration ? match.index : null;
      stack.length = 0;
      continue;
    }
    if (blocked || !key) continue;
    if (close) {
      if (stack.pop() !== key) {
        if (start != null) yield { start, invalid: true };
        start = null;
        stack.length = 0;
        continue;
      }
    } else {
      if (!stack.length) {
        start ??= match.index;
        name = key;
      }
      if (!tag.endsWith('/>')) stack.push(key);
    }
    if (!stack.length) {
      yield { start, end: match.index + tag.length, name };
      start = null;
    }
  }
  if (start != null) yield { invalid: true };
}

// Work on CodeMirror's LF view, never on the string used by Copy log.
// rows maps every displayed row back to the request's unformatted row.
function formatLogXml(text, selection, format = prettyXml) {
  const from = selection?.from ?? 0;
  const to = selection?.to ?? text.length;
  const chunks = [], rows = [0], blocks = [];
  let offset = 0, row = 0, skipped = 0;
  function appendOriginal(end) {
    const part = text.slice(offset, end);
    chunks.push(part);
    for (let i = part.indexOf('\n'); i >= 0; i = part.indexOf('\n', i + 1)) rows.push(++row);
    offset = end;
  }
  function breakLine() {
    chunks.push('\n');
    rows.push(row);
  }
  for (const candidate of xmlCandidates(text.slice(from, to))) {
    if (candidate.invalid) { skipped++; continue; }
    const start = from + candidate.start, end = from + candidate.end;
    const raw = text.slice(start, end);
    const origins = [];
    let pretty;
    try {
      pretty = format(raw, origins);
    } catch {
      skipped++;
      continue;
    }
    // A previous adjacent document already inserted its trailing break.
    const adjacent = start === offset && blocks.length > 0;
    appendOriginal(start);
    if (!adjacent && start && text[start - 1] !== '\n') breakLine();
    const first = rows.length - 1;
    chunks.push(pretty);
    for (let i = 1; i < origins.length; i++) rows.push(row + origins[i]);
    blocks.push({ name: candidate.name, first, last: rows.length - 1, row });
    row += origins.at(-1) ?? 0;
    offset = end;
    if (end < text.length && text[end] !== '\n') breakLine();
  }
  if (!blocks.length) return { blocks, skipped };
  appendOriginal(text.length);
  return { text: chunks.join(''), rows, blocks, skipped };
}

if (typeof module !== 'undefined') module.exports = { formatLogXml, xmlCandidates };
