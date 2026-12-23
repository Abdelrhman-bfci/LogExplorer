'use strict';

// One log record may span many lines. Stop at the end of the document so an
// unrelated trace, stack dump or separator cannot become part of the body.
function captureBody(record, text, line) {
  let body = record.body;
  if (body?.done) return;
  if (!body) {
    const match = /<\?xml\b|<[A-Za-z_][\w:.-]*(?=[\s/>])|\{(?=\s*(?:"|\}|$))|\[(?=\s*(?:[{"\[\]0-9-]|true|false|null|$))/.exec(text);
    if (!match) return;
    const prefix = text.slice(0, match.index);
    const format = match[0][0] === '<' ? 'XML' : 'JSON';
    if (format === 'JSON' && prefix.trim() && !/request|response|payload|body|message|json|\bUID\b/i.test(prefix)) return;
    body = record.body = { raw: '', line, format, prefix, depth: 0 };
    text = text.slice(match.index);
  } else {
    body.raw += '\n';
  }
  if (body.format === 'XML') {
    body.raw += text;
    body.root ||= /<([A-Za-z_][\w:.-]*)(?=[\s/>])/.exec(body.raw)?.[1];
    if (!body.root) return;
    const closing = '</' + body.root + '>';
    const end = text.lastIndexOf(closing);
    if (end >= 0) {
      if (!text.slice(end + closing.length).trim().startsWith('<')) {
        body.raw = body.raw.slice(0, body.raw.length - text.length + end + closing.length);
      }
      body.done = true;
    } else if (/^<[^<>]+\/>\s*$/.test(body.raw)) body.done = true;
    return;
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (body.escape) body.escape = false;
    else if (ch === '\\' && body.quoted) body.escape = true;
    else if (ch === '"') body.quoted = !body.quoted;
    else if (!body.quoted) {
      if (ch === '{' || ch === '[') body.depth++;
      if ((ch === '}' || ch === ']') && --body.depth === 0) {
        body.done = true;
        text = text.slice(0, i + 1);
        break;
      }
    }
  }
  body.raw += text;
}

function bodyIdentity(body) {
  function field(names) {
    const pattern = body.format === 'XML'
      ? '<(?:[\\w.-]+:)?(?:' + names + ')>\\s*([\\w.-]{1,96})\\s*<'
      : '"(?:' + names + ')"\\s*:\\s*"([\\w.-]{1,96})"';
    return new RegExp(pattern, 'i').exec(body.raw)?.[1];
  }
  const code = field('msgCode|messageCode') || /Msg Code:\s*([\w.-]+)/i.exec(body.prefix)?.[1];
  const request = field('rqUID|request_?UID') || /Request UID:\s*([\w-]+)/i.exec(body.prefix)?.[1];
  const kind = /Rq$/i.test(code) ? 'request' : /Rs$/i.test(code) ? 'response'
    : /\b(request|response)\b/i.exec(body.prefix.replace(/request uid/ig, ''))?.[1].toLowerCase();
  const async = field('asyncRqUID|async_?UID') || /Async UID:\s*([\w-]+)/i.exec(body.prefix)?.[1];
  return { code, request: request?.toLowerCase(), async: async?.toLowerCase(), kind };
}

// The renderer gets metadata first. Only a click fetches a body from the
// current in-memory session. Never persist payloads or include them in search.
function indexBodies(flows) {
  const bodies = new Map();
  // Identical bodies share a session-local ID. Comparison can distinguish
  // text changes without passing the full payload through the renderer.
  const ids = new Map(), valueIds = new Map();
  const normalize = typeof module !== 'undefined' ? require('./comparison').metadata : comparison.metadata;
  for (const flow of flows) {
    for (const event of flow.events) {
      if (!event.payload) continue;
      const { raw, ...meta } = event.payload;
      if (!ids.has(raw)) {
        const key = normalize(raw).key;
        if (!valueIds.has(key)) valueIds.set(key, valueIds.size);
        ids.set(raw, { id: bodies.size, valueId: valueIds.get(key) });
        bodies.set(bodies.size, raw);
      }
      event.payload = { ...meta, ...ids.get(raw) };
    }
  }
  return bodies;
}

// Logs from different directories can have the same basename.
function uniqueSources(names) {
  const used = new Set();
  return names.map(name => {
    let source = name;
    for (let i = 2; used.has(source); i++) source = name + ' (' + i + ')';
    used.add(source);
    return source;
  });
}

if (typeof module !== 'undefined') module.exports = { captureBody, bodyIdentity, indexBodies, uniqueSources };
