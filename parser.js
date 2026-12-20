'use strict';

const bodyReader = typeof module !== 'undefined' ? require('./payloads') : { captureBody, bodyIdentity };
const jboss = /^\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}) (\d{1,2}):(\d\d):(\d\d)[:.](\d{3}) ([^\]]+)\]\s+(.+?)(?:\s{2,}|\s(?=\S+\s+[1-9IEWAF]\s)|$)/;
const mcc = /^(\d\d?)-([A-Za-z]{3})-(\d{4}) (\d\d):(\d\d):(\d\d)\.(\d{3}) (\w+)\s+\[([^\]]+)\]\s+([\w-]+)/;
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const business = /\b(Request|Response) Message Business Info:.*?\bMsg Code:\s*([\w.-]{1,96})/i;
// A JBoss marker may share its line with the logging class and method.
const direction = /(?:^|\s(?:INFO|FINE|DEBUG|TRACE|WARN)\s+(?:[\w.$]+\s+[\w$]+(?:\(\))?\s+)?)(?:Message|Response|Request) (received by|sent by|sent to|received from) ([a-z][a-z0-9 ._-]{0,95})[.:\s]*$/i;
const exception = /^(?:Caused by:\s*|Suppressed:\s*)?(?:[\w$]+\.)*([\w$]{1,100}(?:Exception|Error|Fault))\b/;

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
function logHeader(text) {
  const header = text[0] === '[' && jboss.exec(text);
  if (header) {
    const message = text.slice(header[0].length).trim();
    const level = /\s(SEVERE|ERROR|FATAL|E)\s/.exec(message.slice(0, 150))?.[1];
    return { time: timestamp(...header.slice(1, 9)), thread: header[9], level, message };
  }
  const component = /^\d\d?-/.test(text) && mcc.exec(text);
  if (!component) return null;
  const [, day, month, year, h, m, s, ms, level, thread, id] = component;
  return {
    time: timestamp(months.indexOf(month) + 1, day, year, h, m, s, ms), thread,
    level: /^(ERROR|FATAL)$/.test(level) ? level : null, mccId: uid(id),
    message: text.slice(component[0].length).trim()
  };
}

function createParser(emit, stats, onRecord) {
  let record;
  let lastRoute;
  const active = new Map();
  const endpoints = new Map();

  function takeEndpoint(service) {
    const { thread, time } = record;
    const logged = endpoints.get(thread);
    endpoints.delete(thread);
    if (!logged || time == null || time < logged.time || time - logged.time > 10000) return {};
    if (logged.peer !== service?.replace(' (Source of Fund)', '').toLowerCase()) return {};
    return { clientUrl: logged.url, urlLine: logged.line };
  }

  function begin(...args) {
    const entry = newRecord(...args);
    onRecord?.(entry.line, entry.thread);
    return entry;
  }

  function track(event) {
    const { thread } = record;
    if (!thread || !event.request) return;
    let stack = active.get(thread) || [];
    if (event.kind === 'request') {
      if (event.caller === 'Client' || event.caller === 'MCC') stack = [];
      stack.push(event);
      active.set(thread, stack.slice(-16));
    } else {
      const index = stack.findLastIndex(item => item.request === event.request);
      if (index >= 0) stack.splice(index);
      if (!stack.length || event.caller === 'Client') active.delete(thread);
    }
  }

  function activeRequest() {
    const current = active.get(record.thread)?.at(-1);
    if (current && record.time != null && current.time != null &&
        record.time >= current.time && record.time - current.time <= 60000) return current;
  }

  function readContext(text, line) {
    if (!record) return;
    const { thread, time } = record;
    const sent = /\b(?:Message|Request) sent to ([\w .-]{1,96}?)\s+URL\s*[:=]\s*(\S+)/i.exec(text);
    if (sent && thread && time != null) {
      const url = clientEndpoint(sent[2]);
      if (url) endpoints.set(thread, { peer: sent[1].trim().toLowerCase(), time, line, url });
      else endpoints.delete(thread);
    }
    const explicit = {};
    readIds(text, explicit);
    const inferred = !explicit.request && !explicit.async;
    const current = inferred ? activeRequest() : null;
    const request = explicit.request || current?.request;
    const async = explicit.async || current?.async;
    const link = { time, line, thread, request, async, inferred };
    function setting(fields) {
      if (request || async) emit({ kind: 'config', ...link, ...fields });
      else stats.unlinkedConfig = (stats.unlinkedConfig || 0) + 1;
    }

    const marker = /\bconfig(?:uration)?\b/i.exec(text);
    if (marker) {
      const description = /(?:execute FraudEngine Configuration|Case BillType with AcctType [A-Za-z]{2,8} configuration|check the second advise configuration)/i.exec(text)?.[0] || null;
      const component = /FraudEngine Configuration/i.test(description || '') ? 'FraudEngine' : null;
      const endpoint = component && /\bURL=(https?:\/\/[A-Za-z0-9.:-]+\/fraud\/predict)(?=[, \]])/i.exec(text)?.[1] || null;
      if (endpoint && thread && time != null) endpoints.set(thread, { peer: 'fraudengine', time, line, url: endpoint });
      const tail = text.slice(marker.index + marker[0].length);
      const scalar = /\b([A-Za-z][A-Za-z0-9 _.-]{0,60}?)\s*[:=]\s*("[^"\r\n]{0,120}"|'[^'\r\n]{0,120}'|-?\d{1,9}(?:\.\d{1,9})?|[A-Za-z][A-Za-z0-9_.-]{0,63})(?=$|[\s,;\]}])/gi;
      for (const match of tail.matchAll(scalar)) {
        const name = match[1].trim();
        if (/password|secret|token|credential|api.?key|account|card|phone|email|uid/i.test(name)) continue;
        setting({ description, component, endpoint, name, value: match[2] });
      }
    }

    for (const [pattern, name] of contextFields) {
      const match = pattern.exec(text);
      if (!match || /^(?:null|undefined|none|n\/a)$/i.test(match[1])) continue;
      setting({ category: 'Observed context', name, value: match[1] });
    }
    const skip = /\bWill Skip (DebitAddRq) as enforced by Dummy Debit Rule\b/i.exec(text);
    if (skip && (request || async)) emit({ kind: 'decision', ...link, name: skip[1], value: 'Skipped by Dummy Debit Rule' });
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
    finishBody();
    const { message, time, thread, ids, causes, level, mccId } = record;
    if (message && (message.request || message.async)) {
      message.time = time;
      message.thread = thread;
      track(message);
      emit(message);
    }
    if (!causes.length && !record.fault && !level) return;
    const current = active.get(thread)?.at(-1);
    const recent = current && time >= current.time && time - current.time <= 60000;
    const explicit = ids.request || message?.request || mccId;
    const inferred = !explicit && !ids.async && recent;
    const request = explicit || (inferred ? current.request : null);
    const async = ids.async || message?.async || (inferred ? current.async : null);
    if (!request && !async) {
      stats.unlinked++;
      return;
    }
    emit({
      kind: 'exception', time, line: record.faultLine || record.exceptionIdLine || record.line,
      request, async, inferred: Boolean(inferred), thread,
      code: causes[0] || record.fault || level, causes: causes.slice(1),
      site: record.site, http: record.http, exceptionId: record.exceptionId,
      service: recent && current.request === request ? current.service : null
    });
  }

  function consume(raw, line) {
    let text = raw.trim();
    if (!text || text[0] === '#') {
      if (record?.body && !record.body.done && !/^#{3,}/.test(text)) bodyReader.captureBody(record, raw, line);
      return;
    }
    const header = logHeader(text);
    if (header) {
      flush();
      lastRoute = null;
      record = begin(line, header.time, header.thread, header.level, header.mccId);
      text = header.message;
    }
    // Keep the body separate from configuration, error and routing patterns.
    const inBody = record?.body && !record.body.done;
    const info = inBody ? null : business.exec(text);
    if (record && !info && (inBody || !text.startsWith('at '))) {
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
      record ||= begin(line, null, null);
      lastRoute = { ...route(marker), routeLine: line };
      return;
    }
    if (info) {
      if (record?.message) {
        flush();
        record = null;
      }
      record ||= begin(line, null, null);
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
      lastRoute = null;
      return;
    }
    if (text.includes('<') || text.startsWith('at ') && !record?.causes.length) return;
    const cause = exception.exec(text);
    const fault = /Exception UID:\s*([\w-]+)/i.exec(text);
    if (!record && (cause || fault)) record = begin(line, null, null);
    if (!record) return;
    if (fault) {
      record.fault = 'Exception';
      record.exceptionId = uid(fault[1]);
      record.exceptionIdLine = line;
    }
    if (cause) {
      record.faultLine ||= line;
      if (record.causes.length < 10) record.causes.push(cause[1]);
    }
    if (record.fault || record.level || record.causes.length || /^Business Info:/.test(text)) {
      readIds(text, record.ids);
      record.http ||= /HTTP (?:error code|status)\s*:\s*(\d{3})/i.exec(text)?.[1];
      if (text.startsWith('at ')) record.site ||= /\(([\w$]+\.java:\d+)\)/.exec(text)?.[1];
    }
  }

  return { consume, finish: flush };
}

if (typeof module !== 'undefined') module.exports = { createParser, logHeader };
