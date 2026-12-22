'use strict';

// Only explicit logging context is evidence. Never search a payload or a
// stack frame for something that resembles a trace or span identifier.
const telemetry = (() => {
  const key = /\b(?:trace[._ -]?id|span[._ -]?id|traceparent)\b/i;
  const field = /\b(?:otel[.])?(parent[. _-]?span[. _-]?id|span[. _-]?id|trace[. _-]?id|traceparent)["']?\s*[:=]\s*["']?([\w-]+)["']?/gi;
  function valid(value, length) {
    if (typeof value === 'string' && value.length === length && /^[a-f\d]+$/i.test(value) && !/^0+$/.test(value)) return value.toLowerCase();
  }
  function context(entries) {
    const ids = {};
    let parent;
    for (const [name, value] of entries) {
      const normalized = name.toLowerCase().replace(/^otel\./, '').replace(/[. _-]/g, '');
      if (normalized === 'traceparent' && typeof value === 'string') {
        const match = /^00-([\da-f]{32})-([\da-f]{16})-[\da-f]{2}$/.exec(value);
        if (match && valid(match[1], 32) && valid(match[2], 16)) parent = match;
        continue;
      }
      const type = { traceid: 'traceId', spanid: 'spanId', parentspanid: 'parentSpanId' }[normalized];
      const id = typeof type === 'string' && valid(value, type === 'traceId' ? 32 : 16);
      if (id) ids[type] = id;
    }
    // traceparent contains the upstream span, not a local span ID.
    if (parent && (!ids.traceId || ids.traceId === parent[1])) {
      ids.traceId = parent[1];
      ids.parentSpanId ||= parent[2];
    }
    return ids.traceId || ids.spanId ? ids : null;
  }

  function prefix(text) {
    if (!key.test(text)) return null;
    const body = text.search(/<\??[a-z_]|[{[]\s*(?:["{]|$)/i);
    const head = body < 0 ? text : text.slice(0, body);
    const ids = context(Array.from(head.matchAll(field), match => match.slice(1)));
    if (!ids) return null;
    const clean = head.replace(field, '').replace(/\btrace[_ .-]?flags\s*[:=]\s*[\da-f]{2}\b/gi, '').replace(/\[\s*[,;\s]*\]|\{\s*[,;\s]*\}/g, '');
    return { ids, text: clean + text.slice(head.length) };
  }

  function jsonHeader(text, afterJson) {
    if (text[0] !== '{' || !text.endsWith('}') || !/"(?:timestamp|@timestamp|time|level|severityText|timeUnixNano|logger|message|msg|body)"\s*:/i.test(text)) return null;
    let data;
    try { data = JSON.parse(text); } catch { return null; }
    const stamp = data.timestamp ?? data['@timestamp'] ?? data.time ?? data.Timestamp;
    const severity = data.level ?? data.severityText ?? data.SeverityText ?? data.severity;
    const attrs = data.attributes ?? data.Attributes ?? {};
    const ids = context([...Object.entries(attrs), ...Object.entries(data.mdc || {}), ...Object.entries(data)]);
    const value = data.message ?? data.msg ?? data.body ?? data.Body;
    const message = typeof value === 'string' ? value : value?.stringValue;
    const hasTime = stamp != null || data.timeUnixNano != null;
    if (!hasTime && !severity && !data.logger && typeof message !== 'string') return null;
    if (!ids && !afterJson && !(hasTime && (severity || data.logger))) return null;
    const nano = data.timeUnixNano;
    const ms = typeof nano === 'number' || typeof nano === 'string' ? Number(nano) / 1e6
      : typeof stamp === 'number' ? stamp : typeof stamp === 'string' ? Date.parse(stamp) : null;
    const thread = data.thread ?? data.threadName ?? data['thread.name'] ?? attrs['thread.name'];
    const logger = data.loggerName ?? data.logger ?? data['log.logger'];
    return { json: true, time: Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? Math.trunc(ms) : null, thread: typeof thread === 'string' ? thread : null,
      component: typeof logger === 'string' ? logger.split('.').at(-1) : null,
      level: typeof severity === 'string' && /^(?:SEVERE|ERROR|FATAL)$/i.test(severity) ? severity.toUpperCase() : null,
      message: typeof message === 'string' ? message : '', trace: ids };
  }

  return { prefix, jsonHeader };
})();

if (typeof module !== 'undefined') module.exports = telemetry;
