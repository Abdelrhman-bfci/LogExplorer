'use strict';

// Validate first, then indent the original tokens. Parsing and re-serializing
// JSON would round long transaction IDs and drop duplicate keys.
function prettyJson(raw) {
  JSON.parse(raw);
  const tokens = raw.match(/"(?:\\.|[^"\\])*"|[^\s{}\[\],:"]+|[{}\[\],:]/g);
  const out = [];
  let depth = 0;
  const newline = () => '\n' + '  '.repeat(Math.min(depth, 80));
  tokens.forEach((token, i) => {
    if (token === '{' || token === '[') {
      out.push(token);
      depth++;
      if (!['}', ']'].includes(tokens[i + 1])) out.push(newline());
    } else if (token === '}' || token === ']') {
      depth--;
      if (!['{', '['].includes(tokens[i - 1])) out.push(newline());
      out.push(token);
    } else if (token === ',') out.push(',', newline());
    else out.push(token === ':' ? ': ' : token);
  });
  return out.join('');
}

function prettyXml(raw, sourceRows) {
  if (/<!DOCTYPE/i.test(raw)) throw new Error('DOCTYPE');
  const doc = new DOMParser().parseFromString(raw, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Invalid XML');
  const tokens = raw.match(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(?:[^'">]|"[^"]*"|'[^']*')*>|[^<]+/g);
  const out = [];
  const nodes = [...doc.getElementsByTagName('*')];
  let depth = 0, next = 0, preserve = null, row = 0;
  for (const token of tokens) {
    const start = row;
    if (sourceRows) row += token.match(/\n/g)?.length ?? 0;
    const close = token.startsWith('</');
    const open = /^<[^/!?]/.test(token);
    if (close) depth--;
    if (preserve === null) {
      if (!token.trim()) continue;
      if (out.length) out.push('\n', '  '.repeat(Math.min(depth, 80)));
    }
    // In the log editor, generated rows retain the physical source of
    // their first token. Mixed text and CDATA may span several lines.
    if (sourceRows) {
      if (!out.length || preserve === null) sourceRows.push(start);
      for (let line = start + 1; line <= row; line++) sourceRows.push(line);
    }
    out.push(token);
    if (close && preserve === depth) preserve = null;
    if (open) {
      const node = nodes[next++];
      if (token.endsWith('/>')) continue;
      const mixed = [...node.childNodes].some(n => n.nodeType === 4 || (n.nodeType === 3 && n.nodeValue.trim()));
      if (preserve === null && (mixed || !node.hasChildNodes() || node.getAttribute('xml:space') === 'preserve')) preserve = depth;
      depth++;
    }
  }
  return out.join('');
}

if (typeof module !== 'undefined') module.exports = { prettyJson, prettyXml };
