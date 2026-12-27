'use strict';

const bodyReader = typeof module !== 'undefined' ? require('./payloads') : { captureBody, bodyIdentity };
const traceReader = typeof module !== 'undefined' ? require('./telemetry') : telemetry;
const jboss = /^\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}) (\d{1,2}):(\d\d):(\d\d)[:.](\d{3}) ([^\]]+)\]\s+(.+?)(?:\s{2,}|\s(?=\S+\s+(?:[1-9IEWAF]|FINE(?:R|ST)?|INFO|DEBUG|TRACE|WARN(?:ING)?|SEVERE|ERROR|FATAL)\b)|$)/;
const mcc = /^(\d\d?)-([A-Za-z]{3})-(\d{4}) (\d\d):(\d\d):(\d\d)\.(\d{3}) (\w+)\s+\[([^\]]+)\]\s+([\w-]+)/;
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const business = /\b(Request|Response) Message Business Info:.*?\bMsg Code:\s*([\w.-]{1,96})/i;
// A JBoss marker may share its line with the logging class and method.
const direction = /(?:^|\s(?:INFO|FINE|DEBUG|TRACE|WARN)\s+(?:[\w.$]+\s+[\w$]+(?:\(\))?\s+)?)(?:Message|Response|Request) (received by|sent by|sent to|received from) ([a-z][a-z0-9 ._-]{0,95})[.:\s]*$/i;
const exception = /^(?:Caused by:\s*|Suppressed:\s*)?(?:[\w$]+\.)*([A-Z][\w$]{0,99}(?:Exception|Error|Fault))(?=:|\s*$)/;
const failureLevel = /^(?:(?!INFO\b|DEBUG\b|TRACE\b|WARN(?:ING)?\b|FINE(?:R|ST)?\b)\[?[\w.$-]+\]?\s+)?(SEVERE|ERROR|FATAL|E)\b/;
// Several EJB components log routine status and optional image lookups at
// SEVERE. Keep those records in the raw log without creating an exception.
const failureText = /\b(?:failed|failure|timed out|timeout occurred|connection refused|unhandled exception|unable to|could not connect|rolled back)\b(?!\s*[:=]\s*(?:false|0|none|null)\b)/i;

const contextFields = [
  [/Source Retrieve for BTC:\s*([A-Za-z0-9_.-]+)/i, 'BTC (source retrieval)'],
  [/Source Retrieve for BTC:.*?AccountType:\s*([A-Za-z0-9_.-]+)/i, 'AccountType (source retrieval)'],
  [/Source Retrieve for BTC:.*?Bank SOF Code:\s*([A-Za-z0-9_.-]+)/i, 'Bank SOF Code'],
  [/\bbankAccountTypeCode\s*=\s*([A-Za-z0-9_.-]+)/i, 'Bank account type code'],
  [/VelocityControlInputData.*?ChannelCode:\s*([A-Za-z0-9_.-]+)/i, 'Channel code'],
  [/VelocityControlInputData.*?AccountTypeCode:\s*([A-Za-z0-9_.-]+)/i, 'AccountTypeCode (velocity)'],
  [/VelocityControlInputData.*?BillTypeCode:\s*([A-Za-z0-9_.-]+)/i, 'BillTypeCode (velocity)']
];

function timestamp(month, day, year, h, m, s, ms, zone = 'EET') {
  const offset = /^(?:GMT|UTC)?([+-])(\d\d):?(\d\d)$/.exec(zone);
  let minutes = zone === 'EET' ? 120 : zone === 'EEST' ? 180 : 0;
  if (offset) minutes = (offset[1] === '-' ? -1 : 1) * (+offset[2] * 60 + +offset[3]);
  return Date.UTC(year.length === 2 ? 2000 + +year : +year, month - 1, +day, +h, +m - minutes, +s, +ms);
}

function uid(value) {
  if (!value || /^(?:null|undefined|n\/?a|none|-)$/i.test(value)) return null;
  return /^[\w-]{1,96}$/.test(value) ? value.toLowerCase() : null;
}

function readIds(text, target) {
  const request = /Request UID:\s*([^\s,]+)/i.exec(text);
  const async = /Async UID:\s*([^\s,]+)/i.exec(text);
  if (request) target.request = uid(request[1]);
  if (async) target.async = uid(async[1]);
}

function clientEndpoint(value) {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    // Never propagate URL credentials, query parameters or fragments into
    // summaries or the searchable index.
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}

// Connectors and rules also log settings without a "configuration" heading.
// Only collect named settings here. Adjacent amounts, counters, attempts and
// identifiers describe the transaction, not its configuration.
const settingPatterns = [
  [/\b(?:timeouts?|CONN_TIMEOUT|READ_TIMEOUT)\b/i, 'Connection timeouts', /\b(CONN_TIMEOUT|READ_TIMEOUT)\s*[:=]\s*(\d+(?:\s*(?:ms|s))?)\b/gi],
  [/\bmaxRetrials\b/i, 'Retry policy', /\b(maxRetrials)\s*[:=]\s*(\d+)\b/gi],
  [/\bAmount Configured\b/i, 'Amount validation', /\b(fixedMinAmount|fixedMaxAmount|variable(?:Minimum|Maximum)(?:Percent|Fixed)Amount)\s*[:=]\s*(-?\d+(?:\.\d+)?|null)\b/gi],
  [/\bFound Tier\s*\[/i, 'Fee tier', /\b(lower|upper|fixed|percentage|minimumAmount|maximumAmount)\s*[:=]\s*(-?\d+(?:\.\d+)?)\b/gi],
  [/\bcheckFraud\b/i, 'Velocity control', /\b(limit)\s*[:=]\s*(-?\d+(?:\.\d+)?)\b/gi],
  [/\bbillTypeAcctTypeConfiguration\b/i, 'Bill type and account type', /\b(ID|BTC_ID|CHANNEL_ID)\s*###\s*(\d+)\b/gi],
  [/\bgetSecondAdviseConfiguration\b/i, 'Second advise', /\b(billTypeId|CSP_ID|channel_Id)\s*[:=]\s*([\w.-]+)/gi],
  [/\b(?:true|false|Y|N|null)\b/i, 'Feature flags', /\b(Enable Channel Configuration|enableCorpValidation|corporateTypeRequiresValidation|isAsync|isWebService|EnableGWPK)\s*[:=]\s*(true|false|Y|N|null)\b/gi]
];
const credentialField = /password|passwd|secret|token|credential|api.?key|private.?key|access.?key|auth|cookie|\bpin\b/i;
const privateField = /account|card|phone|email|uid|cif|customer|billAmount|transactionValue/i;
const configHeading = /\b(?:config(?:uration)?|[\w.$]{1,80}Config(?:uration)?(?=\s*[:=]?\s*[\[{]))\b/i;
const configPair = /(?:^|[\s,;[{])["']?([a-z][\w .-]{0,60}?)["']?\s*[:=]\s*("[^"\r\n]{0,120}"|'[^'\r\n]{0,120}'|-?\d{1,12}(?:\.\d{1,9})?(?:\s*(?:ms|s|min|%))?|[a-z][\w.-]{0,63})(?=$|[\s,;\]}])/gi;

function readSettings(record, text, setting, onEndpoint) {
  const component = record.component;
  const seen = new Set();
  function add(name, value, description, extra) {
    const key = name.toLowerCase();
    if (seen.has(key) || credentialField.test(name) || privateField.test(name) || /^(?:undefined|none)$/i.test(value)) return;
    seen.add(key);
    setting({ name, value, component, description, ...extra });
  }

  const property = /\bUrl from properties\s+([\w.$-]{1,150})/i.exec(text)?.[1];
  if (property) {
    if (credentialField.test(property)) return;
    const description = privateField.test(property) ? 'Service URL' : property;
    for (const [, name, raw] of text.matchAll(/\b(fileUrl|dbUrl|resolved)\s*[:=]\s*(https?:\/\/[^\s,\]]+|null\b)/gi)) {
      const url = /^null$/i.test(raw) ? raw : clientEndpoint(raw);
      if (url) add(name, url, description);
    }
    return;
  }
  for (const [marker, description, pattern] of settingPatterns) {
    if (!marker.test(text)) continue;
    for (const [, name, value] of text.matchAll(pattern)) add(name, value, description);
  }
  if (/\bError Code is not configured for notification\b/i.test(text)) {
    add('Error code notification', 'Not configured', 'Notification rules');
  }
  const sync = /\bSynchronization (enabled|disabled)\b/i.exec(text);
  if (sync) add('Synchronization', sync[1], 'Feature flags');

  const marker = /config/i.test(text) && configHeading.exec(text);
  if (!marker && !record.configBlock) return;
  let context = record.configBlock;
  if (marker) {
    const description = /(?:execute FraudEngine Configuration|Case BillType with AcctType [A-Za-z]{2,8} configuration|check the second advise configuration)/i.exec(text)?.[0] || null;
    context = { description, component: /FraudEngine Configuration/i.test(description || '') ? 'FraudEngine' : component };
    text = text.slice(marker.index + marker[0].length).replace(/^\s*[:=]*\s*/, '');
  }
  // Flat maps and lists can continue on subsequent physical lines of the
  // same logger record. Retain the physical line of each individual setting.
  // Stop at nested values rather than attributing their children to the
  // parent. A credential object could otherwise expose unrelated keys.
  const nested = text.search(/[:=]\s*[\[{]/);
  if (nested >= 0) text = text.slice(0, nested) + '}';
  const pairs = [...text.matchAll(configPair)];
  const continued = !text || /^[\[{]/.test(text) || (!marker && pairs.length);
  record.configBlock = continued && !/[\]}]/.test(text) ? context : null;
  if (context.component === 'FraudEngine') {
    const endpoint = /\bURL=(https?:\/\/[A-Za-z0-9.:-]+\/fraud\/predict)(?=$|[, \]])/i.exec(text)?.[1];
    if (endpoint) {
      context.endpoint = endpoint;
      onEndpoint(endpoint);
    }
  }
  for (const pair of pairs) {
    const name = pair[1].trim();
    let value = pair[2];
    if (/^(?:url|endpoint|fileUrl|dbUrl|resolved)$/i.test(name) || /:\/\//.test(value)) continue;
    if (/^riskLevels$/i.test(name)) {
      const tail = text.slice(pair.index + pair[0].length);
      value += /^(?:,\s*(?:LOW|MEDIUM|HIGH|CRITICAL|VERY_HIGH)\b(?!\s*[:=]))*/i.exec(tail)[0];
    }
    add(name, value, context.description, { component: context.component, endpoint: context.endpoint || null });
  }
}

function route(match) {
  const peer = match[2].trim();
  const label = /^wallet(?:$|[ ._-]*connector$|(?:webservice|service)?(?:client)?connector$)/i.test(peer) ? peer + ' (Source of Fund)' : /^gateway$/i.test(peer) ? 'Gateway' : peer;
  return /by$/i.test(match[1]) ? { caller: 'Client', service: label }
    : { caller: 'Gateway', service: label };
}

// Extract only the structural fields needed for routing and linking.
function xmlField(text, tag) {
  return new RegExp(`<(?:\\w+:)?${tag}>\\s*([\\w.-]{1,96})\\s*<`, 'i').exec(text)?.[1];
}

function extractXml(record, text, line) {
  const code = xmlField(text, 'MsgCode');
  if (code && /R[qs]$/i.test(code)) {
    record.message = {
      line, code, kind: /Rq$/i.test(code) ? 'request' : 'response',
      caller: 'MCC', service: 'Gateway'
    };
  }
  const event = record.message;
  if (!event) return;
  event.request ||= uid(xmlField(text, 'RqUID'));
  event.async ||= uid(xmlField(text, 'AsyncRqUID'));
  event.sender ||= xmlField(text, 'Sender');
  event.receiver ||= xmlField(text, 'Receiver');
  const status = xmlField(text, 'StatusCode');
  if (status && /^\d+$/.test(status)) event.status ||= status;
}

function newRecord(line, time, thread, level, mccId) {
  return { line, time, thread, level, mccId, causes: [], ids: {} };
}

// Both the event index and the on-demand class trace use these same record boundaries.
function logHeader(text, previous) {
  if (text[0] === '{') return traceReader.jsonHeader(text, previous?.json);
  const startsTrace = /^\[?(?:otel\.)?(?:trace[. _-]?id|traceparent)\s*[:=]/i.test(text);
  const metadata = traceReader.prefix(text);
  if (metadata) text = metadata.text.trim();
  const header = text[0] === '[' && jboss.exec(text);
  if (header) {
    const message = text.slice(header[0].length).trim();
    const level = failureLevel.exec(message)?.[1];
    return { time: timestamp(...header.slice(1, 9)), thread: header[9].trim(), level, message, trace: metadata?.ids };
  }
  const component = /^\d\d?-/.test(text) && mcc.exec(text);
  if (!component) {
    const iso = /^(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?)\s+(.*)/.exec(text);
    if (!iso) {
      const logfmt = /^(?:level|time|ts|timestamp|severity|thread)\s*=/i.test(text);
      const plain = /^(TRACE|DEBUG|INFO|WARN|ERROR|FATAL|SEVERE)\s+(?:\[([^\]]+)\])?/i.exec(text);
      // A separate MDC line can describe the preceding JBoss record.
      if (startsTrace && !text && previous?.thread && !previous.trace && !previous.message) return null;
      if (!startsTrace && !logfmt && !(plain && (metadata || previous?.plain))) return null;
      if (logfmt && !metadata && previous?.thread && !previous.trace && !previous.plain) return null;
      const thread = /\bthread=(?:"([^"]+)"|([^\s]+))/.exec(text);
      const ms = Date.parse(/\b(?:time|ts|timestamp)="?([^\s"]+)/.exec(text)?.[1]);
      const level = /(?:^|\b(?:level|severity)="?)(ERROR|FATAL|SEVERE)\b/i.exec(text)?.[1];
      return { plain: true, time: Number.isFinite(ms) ? ms : null, thread: thread?.[1] || thread?.[2] || plain?.[2] || null,
        level, message: text, trace: metadata?.ids };
    }
    const ms = Date.parse(iso[1].replace(',', '.'));
    const thread = /\[([^\]]+)\]/.exec(iso[2])?.[1]?.trim();
    const level = failureLevel.exec(iso[2])?.[1];
    return { time: Number.isFinite(ms) ? ms : null, thread, level, message: iso[2].trim(), trace: metadata?.ids };
  }
  const [, day, month, year, h, m, s, ms, level, thread, id] = component;
  return {
    time: timestamp(months.indexOf(month) + 1, day, year, h, m, s, ms), thread,
    level: /^(ERROR|FATAL)$/.test(level) ? level : null, mccId: uid(id),
    message: text.slice(component[0].length).trim(), trace: metadata?.ids
  };
}

function createParser(output, stats, onRecord) {
  let record;
  let lastRoute;
  const active = new Map();
  const endpoints = new Map();

  function emit(event) {
    if (record.trace) Object.assign(event, record.trace);
    output(event);
  }
  function sameTrace(event) {
    return !record.trace?.traceId || !event?.traceId || record.trace.traceId === event.traceId;
  }

  function takeEndpoint(service) {
    const { thread, time } = record;
    const logged = endpoints.get(thread);
    endpoints.delete(thread);
    if (!logged || !sameTrace(logged) || time == null || time < logged.time || time - logged.time > 10000) return {};
    if (logged.peer !== service?.replace(' (Source of Fund)', '').toLowerCase()) return {};
    return { clientUrl: logged.url, urlLine: logged.line };
  }

  function track(event) {
    const { thread } = record;
    if (!thread) return;
    let stack = active.get(thread) || [];
    if (event.kind === 'request') {
      if (event.caller === 'Client' || event.caller === 'MCC') stack = [];
      stack.push(event);
      active.set(thread, stack.slice(-16));
    } else {
      const index = stack.findLastIndex(item => sameTrace(item) && (item.request && event.request
        ? item.request === event.request
        : item.caller === event.caller && item.service === event.service &&
          item.code.replace(/Rq$/i, '') === event.code.replace(/Rs$/i, '')));
      if (index >= 0) stack.splice(index);
      if (!stack.length || event.caller === 'Client' || event.caller === 'MCC') active.delete(thread);
    }
  }

  function activeRequest() {
    const current = active.get(record.thread)?.at(-1);
    if (current && sameTrace(current) && record.time != null && current.time != null &&
        record.time >= current.time && record.time - current.time <= 60000) return current;
  }

  function readContext(text, line) {
    if (!record) return;
    const { thread, time } = record;
    const sent = /\b(?:Message|Request) sent to ([\w .-]{1,96}?)\s+URL\s*[:=]\s*(\S+)/i.exec(text);
    if (sent && thread && time != null) {
      const url = clientEndpoint(sent[2]);
      if (url) endpoints.set(thread, { traceId: record.trace?.traceId, peer: sent[1].trim().toLowerCase(), time, line, url });
      else endpoints.delete(thread);
    }
    const ids = {};
    readIds(text, ids);
    if (ids.request || ids.async) record.contextIds = ids;
    const pending = record.message;
    const inferred = !record.contextIds;
    // A business message on this record is tracked only at flush time.
    // Its response closes inference even before the next logger header.
    const current = record.contextIds || (pending ? pending.kind === 'request' && pending : activeRequest());
    const { request, async } = current || {};
    const link = { time, line, thread, request, async, inferred };
    function setting(fields) {
      if (!request && !async && !record.trace?.traceId && !(thread && current)) {
        stats.unlinkedConfig = (stats.unlinkedConfig || 0) + 1;
        return;
      }
      const event = { kind: 'config', ...link, ...fields };
      if (pending) (record.settings ||= []).push(event);
      else emit(event);
    }

    readSettings(record, text, setting, url => {
      if (thread && time != null) endpoints.set(thread, { traceId: record.trace?.traceId, peer: 'fraudengine', time, line, url });
    });

    for (const [pattern, name] of contextFields) {
      const match = pattern.exec(text);
      if (!match || /^(?:null|undefined|none|n\/a)$/i.test(match[1])) continue;
      setting({ category: 'Observed context', name, value: match[1] });
    }
    const skip = /\bWill Skip (DebitAddRq) as enforced by Dummy Debit Rule\b/i.exec(text);
    if (skip && (request || async || (thread && current))) emit({ kind: 'decision', ...link, name: skip[1], value: 'Skipped by Dummy Debit Rule' });
  }

  function finishBody() {
    const { body, thread, time, mccId } = record;
    if (!body) return;
    const payload = { format: body.format, raw: body.raw.trim(), line: body.line };
    if (mccId && body.format === 'XML') extractXml(record, payload.raw, body.line);
    if (!mccId && body.format === 'XML' && thread && time != null) {
      const code = xmlField(body.raw, 'MsgCode');
      const request = uid(xmlField(body.raw, 'RqUID'));
      for (const field of ['Sender', 'Receiver']) {
        const value = xmlField(body.raw, field);
        const key = field.toLowerCase();
        if (code && request && value) emit({ kind: key + '-observation', line: body.line,
          time, thread, request, code, [key]: value });
      }
    }
    const identity = bodyReader.bodyIdentity(body);
    const request = uid(identity.request);
    const async = uid(identity.async);
    if (record.message) {
      if ((!request || request === record.message.request) &&
          (!async || !record.message.async || async === record.message.async) &&
          (!identity.code || identity.code === record.message.code) &&
          (!identity.kind || identity.kind === record.message.kind)) record.message.payload = payload;
    } else if (request && (identity.code || identity.kind)) {
      emit({ kind: 'payload-observation', request, async, thread, time, line: body.line,
        code: identity.code, direction: identity.kind, payload });
    } else if (/FraudEngine Request\s*:/i.test(body.prefix) && body.format === 'JSON') {
      // These JSON records have no correlation ID. Never guess a response on
      // another worker thread or count a body as a confirmed integration.
      const current = activeRequest();
      if (current) {
        emit({ kind: 'payload', direction: 'request', code: 'FraudEngine', service: 'FraudEngine',
          caller: 'Gateway', inferred: true, request: current.request, async: current.async,
          thread, time, line: body.line, payload, ...takeEndpoint('FraudEngine') });
      }
    }
  }

  function flush() {
    if (!record) return;
    onRecord?.(record.line, record.thread, record);
    finishBody();
    const { message, time, thread, ids, causes, level, mccId } = record;
    if (message && (thread || message.request || message.async || record.trace?.traceId)) {
      message.time = time;
      message.thread = thread;
      emit(message);
      track(message);
    }
    for (const setting of record.settings || []) emit(setting);
    if (!causes.length && !record.fault && !record.site && !/^[45]\d\d$/.test(record.http) &&
        (!level || (level === 'SEVERE' && !record.failure))) return;
    const current = activeRequest();
    const explicit = ids.request || message?.request || mccId;
    const inferred = !explicit && !ids.async && current;
    const request = explicit || (inferred ? current.request : null);
    const async = ids.async || message?.async || (inferred ? current.async : null);
    if (!request && !async && !record.trace?.traceId && !inferred && !(thread && message)) {
      stats.unlinked++;
      return;
    }
    emit({
      kind: 'exception', time, line: record.faultLine || record.exceptionIdLine || record.line,
      request, async, inferred: Boolean(inferred), thread,
      code: causes[0] || record.fault || level || 'HTTP ' + record.http, causes: causes.slice(1),
      site: record.site, http: record.http, exceptionId: record.exceptionId,
      requestLine: inferred && !request ? current.line : undefined,
      service: current && current.request === request ? current.service : null
    });
  }

  function consume(raw, line) {
    let text = raw.trim();
    if (!text || text[0] === '#') {
      if (record?.body && !record.body.done && !/^#{3,}/.test(text)) bodyReader.captureBody(record, raw, line);
      return;
    }
    // A standalone JSON body after an EJB business marker can itself have
    // fields named "message" or "traceId". Keep it inside the request.
    const jsonBody = text.startsWith('{') && (record?.body && !record.body.done ||
      record?.message && !record.json && !record.body);
    const header = jsonBody ? null : logHeader(text, record);
    if (header) {
      flush();
      lastRoute = null;
      record = newRecord(line, header.time, header.thread, header.level, header.mccId);
      text = header.message;
      record.trace = header.trace;
      record.json = header.json;
      record.plain = header.plain;
      record.component = header.component || /^\[?([\w.$]+)\]?\s+(?:FINE(?:R|ST)?|INFO|WARN(?:ING)?|DEBUG|TRACE|ERROR|SEVERE|FATAL)\b/.exec(text)?.[1]?.split('.').at(-1) || null;
    }
    // Keep the body separate from configuration, error and routing patterns.
    const inBody = record?.body && !record.body.done;
    if (!header && !inBody && !text.startsWith('{')) {
      const meta = traceReader.prefix(text);
      if (meta && (!record?.trace?.traceId || !meta.ids.traceId || record.trace.traceId === meta.ids.traceId)) {
        record ||= newRecord(line, null, null);
        record.trace = { ...record.trace, ...meta.ids };
        text = meta.text.trim();
      }
    }
    const info = inBody ? null : business.exec(text);
    // A configuration map can follow an explicit UID, which is also a
    // common payload prefix. Only bypass capture for an actual map heading.
    const configMap = !inBody && (record?.configBlock && /^[\[{]/.test(text) || /config/i.test(text) &&
      /^[^<{\[]*\b[\w.$]*config(?:uration)?\s*[:=]*\s*[\[{]/i.test(text));
    if (record && !info && !configMap && (inBody || !text.startsWith('at '))) {
      bodyReader.captureBody(record, header ? text : raw, line);
      if (inBody || record.body?.line === line) {
        if (record.mccId) return;
        text = inBody ? '' : record.body.prefix;
      }
    }
    if (!info && text) readContext(text, line);
    const marker = direction.exec(text);
    if (marker) {
      if (record?.message) {
        flush();
        record = null;
      }
      record ||= newRecord(line, null, null);
      lastRoute = { ...route(marker), routeLine: line };
      return;
    }
    if (info) {
      if (record?.message) {
        flush();
        record = null;
      }
      record ||= newRecord(line, null, null);
      const message = {
        line, kind: info[1].toLowerCase(), code: info[2],
        ...(lastRoute || { caller: 'Client', service: 'Unknown' })
      };
      bodyReader.captureBody(record, text, line);
      const summary = record.body?.line === line ? record.body.prefix : text;
      readIds(summary, message);
      const status = /\bStatus code:\s*\(?(-?\d{1,12})\)?\s*(.*)$/i.exec(summary);
      message.status = status?.[1];
      const description = status?.[2].split(/\s*,?\s*(?:Request UID|Async UID|Payload|Body|Receiver(?: Code)?)\s*:/i)[0]
        .replace(/^[,:\s-]*(?:status\s+)?message\s*[:=]\s*/i, '').trim();
      if (description && !/^(?:null|undefined)$/i.test(description)) message.statusMessage = description;
      const receiver = /\bReceiver(?: Code)?\s*[:=]\s*([\w.-]{1,96})/i.exec(summary)?.[1];
      if (receiver) message.receiver = receiver;
      const outbound = message.caller === 'Gateway' && message.kind === 'request';
      Object.assign(message, takeEndpoint(outbound ? message.service : null));
      record.message = message;
      record.configBlock = record.contextIds = null;
      lastRoute = null;
      return;
    }
    if (text.includes('<')) return;
    const cause = exception.exec(text) || (record?.level && /\b([A-Z][\w$]{0,99}(?:Exception|Error|Fault))(?=:|\s*$)/.exec(text));
    const fault = uid(/\bException UID:\s*([^\s,]+)/i.exec(text)?.[1]);
    if (!record && (cause || fault)) record = newRecord(line, null, null);
    if (!record) return;
    if (fault) {
      record.fault = 'Exception';
      record.exceptionId = fault;
      record.exceptionIdLine = line;
    }
    if (cause) {
      record.faultLine ||= line;
      if (record.causes.length < 10) record.causes.push(cause[1]);
    }
    if (record.level === 'SEVERE' && failureText.test(text)) record.failure = true;
    if (record.fault || record.level || record.causes.length || /^Business Info:/.test(text)) {
      readIds(text, record.ids);
      record.http ||= /HTTP (?:error code|status)\s*:\s*(\d{3})/i.exec(text)?.[1];
      if (text.startsWith('at ')) record.site ||= /\(([\w$]+\.java:\d+)\)/.exec(text)?.[1];
    }
  }

  return { consume, finish: flush };
}

if (typeof module !== 'undefined') module.exports = { createParser, logHeader };
