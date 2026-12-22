'use strict';

// Logger names are evidence of execution order. They do not tell us the Java
// call stack, so keep repeat visits instead of making a tree of unique classes.
function traceOrigin(message) {
  const logger = /^\[?([\w.$]+)\]?\s+(?:FINE(?:R|ST)?|CONFIG|INFO|WARNING|WARN|DEBUG|TRACE|ERROR|FATAL|SEVERE|[1-9IEWAF])\b\s*:?\s*/.exec(message);
  let name = logger?.[1], method;
  let text = logger ? message.slice(logger[0].length) : message;
  // JBoss often writes "Class LEVEL Class method ...". Other loggers use
  // "package.Class#method" or "package.Class.method()".
  const origin = /^(?:\[)?((?:[\w$]+\.)*[A-Z_$][\w$]*)(?:[.#]([a-z_$][\w$]*)(?:\(\))?)?\]?(?=\s|:|$)/.exec(text);
  if (origin && (origin[1] === name || origin[1] === name?.split('.').at(-1) ||
      origin[1].includes('.') || origin[2])) {
    if (!name || origin[1].includes('.')) name = origin[1];
    text = text.slice(origin[0].length).trimStart();
    const member = !origin[2] && /^(?!input\b|output\b|config(?:uration)?\b|request\b|response\b|result\b|return\b)([a-z_$][\w$]*)(?:\(\))?(?=\s|:|$)/.exec(text);
    method = origin[2] || member?.[1];
    if (member) text = text.slice(member[0].length);
  }
  text = text.replace(/^\s*[-:]?\s*/, '');
  const dispatch = /\bExecuting (Task|Decision)\s+([\w.$]+)/i.exec(text) ||
    /\b(Process)\s+([\w.$]+)\s+has been created/i.exec(text);
  return { name, method, text, activity: dispatch?.[2] };
}

// Directions are relative to the logging class. A request sent to another
// service leaves this class, and the response received from it comes back in.
function messageSide(event) {
  const request = (event.direction || event.kind) === 'request';
  return request === (event.caller === 'Gateway') ? 'output' : 'input';
}

function traceMarker(text) {
  const route = /^(?:[-\s]*)(?:(?:gateway|message|request|response)\s+)(received|recieved|sent)\b/i.exec(text);
  if (route) {
    if (/\bURL\s*[:=]/i.test(text)) return null;
    const separator = text.indexOf(':');
    return { side: /^sent$/i.test(route[1]) ? 'output' : 'input',
      label: text.split(/[:<]/)[0].trim(), value: separator < 0 ? '' : text.slice(separator + 1).trim() };
  }
  const field = /^(?:-+\s*)?(?:<--\s*)?((?:[\w$]*?)(input|output)(?:Data|Params|Parameters)?\b(?:\s+[\w ]{1,45})?|(?:[\w.]+\s+)?(request|response|result|return)(?:\s+(?:body|data|payload))?)\s*(?:-->|[:=])\s*/i.exec(text);
  if (field) return {
    side: /^(input|request)$/i.test(field[2] || field[3]) ? 'input' : 'output',
    label: field[1].trim(), value: text.slice(field[0].length)
  };
  if (/^(?:the\s+)?[\w ]{0,50}\boutput\s+(?:status|value|data)\b/i.test(text) || /^return\s+.+[:=]/i.test(text)) {
    return { side: 'output', label: 'Output', value: text };
  }
  if (/\bconfig(?:uration)?\b\s*(?:[:=]|\[|[\w .-]{1,65}[:=])|\bpre-resolved timeouts\b/i.test(text) &&
      !/password|secret|token|credential|api.?key/i.test(text)) {
    return { side: 'config', label: 'Configuration', value: text };
  }
  return null;
}

function addTraceEvidence(step, record, events) {
  const lines = record.lines;
  const capture = typeof module !== 'undefined' ? require('./payloads').captureBody : captureBody;
  for (let i = 0; i < lines.length; i++) {
    const { line, text } = lines[i];
    const trimmed = text.trim();
    const evidence = events.get(line) || [];
    const message = evidence.find(e => ['request', 'response', 'payload'].includes(e.kind));
    const settings = evidence.filter(e => e.kind === 'config');
    const endpoint = settings.find(item => item.endpoint)?.endpoint;
    if (endpoint) step.config.push({ line, name: 'Endpoint', raw: endpoint });
    for (const item of settings) {
      step.config.push({ line, label: item.category || 'Configuration', name: item.name, raw: item.value });
    }
    if (settings.some(e => !e.category)) continue;
    if (!trimmed || /^#{3,}/.test(trimmed)) continue;
    const marker = traceMarker(trimmed);
    let side = message ? messageSide(message) : marker?.side;
    const bodyStart = trimmed.search(/<\?xml\b|<[A-Za-z_][\w:.-]*(?=[\s/>])|\{(?=\s*(?:"|\}|$))|\[(?=\s*(?:[\[{"\]0-9-]|true|false|null|$))/);
    const body = bodyStart >= 0 ? trimmed.slice(bodyStart) : null;
    if (!side && body) {
      // Unpaired envelopes can still declare their own message direction.
      const kind = /<(?:[\w.-]+:)?(Request|Response)\b/i.exec(body)?.[1];
      if (kind) side = kind.toLowerCase() === 'request' ? 'input' : 'output';
    }
    if (!side) continue;
    const label = message?.code || marker?.label || (side === 'input' ? 'Input' : 'Output');
    let value = body || marker?.value || (message ? trimmed : '');
    if (!value) {
      const next = lines[i + 1];
      if (!next || events.has(next.line) || traceMarker(next.text.trim()) || /^\s*###/.test(next.text)) continue;
      value = next.text.trim();
      i++;
    }
    // Use the same document boundaries as Events. Several values can follow
    // one class header and the following field must stay separate.
    const document = {};
    if (/^[<[{]/.test(value)) capture(document, value, line);
    while (document.body && !document.body.done && i + 1 < lines.length) {
      const next = lines[i + 1];
      if (traceMarker(next.text.trim()) || /^\s*###/.test(next.text)) break;
      capture(document, next.text, next.line);
      i++;
    }
    const raw = document.body?.raw.trim() || value;
    if (raw) step[side].push({ line, label, raw, format: document.body?.format || 'Text' });
  }
}

// Parse only the selected, already thread-scoped source on demand. Raw class
// data is never copied into the session index or global search.
function buildClassTrace(flow, file, text) {
  const headerOf = typeof module !== 'undefined' ? require('./parser').logHeader : logHeader;
  const numberLines = typeof module !== 'undefined' ? require('./source-log').sourceLineNumbers : sourceLineNumbers;
  const numbers = numberLines(file.ranges);
  const events = new Map(), issues = new Map();
  for (const event of flow.events) {
    const ref = event.refs.find(r => r.source === file.source);
    if (!ref) continue;
    for (const line of new Set([ref.line, ref.payloadLine])) {
      if (!line) continue;
      if (!events.has(line)) events.set(line, []);
      events.get(line).push(event);
    }
  }
  for (const issue of flow.issues) {
    const ref = issue.refs.find(r => r.source === file.source);
    if (ref) issues.set(ref.line, issue);
  }

  const steps = [];
  let step, record;
  const lines = text.split(/\r\n?|\n/);
  for (const [i, line] of numbers.entries()) {
    const raw = lines[i];
    const header = headerOf(raw.trim());
    let message = raw;
    if (header || i === 0 || line !== numbers[i - 1] + 1) {
      if (record) addTraceEvidence(step, record, events);
      record = null;
      if (header && !flow.scope && header.thread !== flow.thread) continue;
      const { name: origin, method, activity, text } = traceOrigin(header?.message ?? raw);
      const name = header?.component || origin;
      message = text;
      if (!step || !name || step.name !== name || activity || step.thread !== header?.thread || (flow.scope && step.spanId !== header?.trace?.spanId)) {
        step = { name, activity, thread: header?.thread, spanId: header?.trace?.spanId, time: header?.time, line, methods: [], records: [],
          input: [], output: [], config: [], issues: [] };
        steps.push(step);
      }
      if (method && !step.methods.includes(method)) step.methods.push(method);
      record = { line, lines: [] };
      step.records.push(record);
    }
    if (!record) continue;
    record.lines.push({ line, raw, text: message });
    if (issues.has(line)) step.issues.push(issues.get(line));
  }
  if (record) addTraceEvidence(step, record, events);
  return steps;
}

if (typeof module !== 'undefined') module.exports = { buildClassTrace };
