'use strict';

const jboss = /^\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}) (\d{1,2}):(\d\d):(\d\d)[:.](\d{3}) ([^\]]+)\]\s+(.+?)(?:\s{2,}|\s(?=\S+\s+[1-9IEWAF]\s)|$)/;
const mcc = /^(\d\d?)-([A-Za-z]{3})-(\d{4}) (\d\d):(\d\d):(\d\d)\.(\d{3}) (\w+)\s+\[([^\]]+)\]\s+([\w-]+)/;
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const business = /\b(Request|Response) Message Business Info:.*?\bMsg Code:\s*([\w.-]{1,96})/i;
const direction = /^(?:Message|Response|Request) (received by|sent by|sent to|received from) ([a-z][a-z0-9 _-]{0,45})[.:\s]*$/i;
const exception = /^(?:Caused by:\s*|Suppressed:\s*)?(?:[\w$]+\.)*([\w$]{1,100}(?:Exception|Error|Fault))\b/;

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

function route(match) {
  const peer = match[2].trim();
  const label = /^(wallet|sof)$/i.test(peer) ? 'SOF / Wallet'
    : /^switch$/i.test(peer) ? 'Switch' : /^gateway$/i.test(peer) ? 'Gateway' : peer;
  return /by$/i.test(match[1]) ? { caller: 'Client', service: label }
    : { caller: 'Gateway', service: label };
}

// Only extract structural fields. Never retain SOAP bodies, arbitrary error text or stack dumps.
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
  const status = xmlField(text, 'StatusCode');
  if (status && /^\d+$/.test(status)) event.status ||= status;
}

function newRecord(line, time, thread, level, mccId) {
  return { line, time, thread, level, mccId, causes: [], ids: {} };
}

function createParser(emit, stats) {
  let record;
  let lastRoute;
  const active = new Map();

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

  function flush() {
    if (!record) return;
    const { message, time, thread, ids, causes, level, mccId } = record;
    if (message && (message.request || message.async)) {
      message.time = time;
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
      kind: 'exception', time, line: record.faultLine || record.line,
      request, async, inferred: Boolean(inferred), thread,
      code: causes[0] || record.fault || level, causes: causes.slice(1),
      site: record.site, http: record.http, exceptionId: record.exceptionId,
      service: recent && current.request === request ? current.service : null
    });
  }

  function consume(raw, line) {
    let text = raw.trim();
    if (!text || text[0] === '#') return;
    const header = text[0] === '[' && jboss.exec(text);
    const component = /^\d\d?-/.test(text) && mcc.exec(text);
    if (header || component) {
      flush();
      lastRoute = null;
      if (header) {
        const level = /\s(SEVERE|ERROR|FATAL|E)\s/.exec(text.slice(header[0].length, header[0].length + 150))?.[1];
        record = newRecord(line, timestamp(...header.slice(1, 9)), header[9], level);
        text = text.slice(header[0].length).trim();
      } else {
        const [, day, month, year, h, m, s, ms, level, thread, id] = component;
        record = newRecord(line, timestamp(months.indexOf(month) + 1, day, year, h, m, s, ms),
          thread, /^(ERROR|FATAL)$/.test(level) ? level : null, uid(id));
        text = text.slice(component[0].length).trim();
      }
    }
    const marker = direction.exec(text);
    if (marker) {
      if (record?.message) {
        flush();
        record = null;
      }
      lastRoute = route(marker);
      return;
    }
    const info = business.exec(text);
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
      readIds(text, message);
      message.status = /Status code:\s*\(?(-?\d{1,12})/i.exec(text)?.[1];
      record.message = message;
      lastRoute = null;
      return;
    }
    if (record?.mccId && text.includes('<')) {
      extractXml(record, text, line);
      return;
    }
    if (text.includes('<') || text.startsWith('at ') && !record?.causes.length) return;
    const cause = exception.exec(text);
    const fault = /Exception UID:\s*([\w-]+)/i.exec(text);
    if (!record && (cause || fault)) record = newRecord(line, null, null);
    if (!record) return;
    if (fault) {
      record.fault = 'Exception';
      record.exceptionId = uid(fault[1]);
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

module.exports = { createParser };
