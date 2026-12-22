'use strict';

// The business log is authoritative. Only fill missing fields from an
// already matched message, never from a neighboring request.
function fillMessageDetails(event) {
  const body = event.payload;
  if (!body?.raw || !['request', 'response'].includes(event.kind)) return;
  let receiver, status, description;
  if (body.format === 'XML') {
    receiver = /<(?:[\w.-]+:)?Receiver>\s*([\w.-]{1,96})\s*</i.exec(body.raw)?.[1];
    status = /<(?:[\w.-]+:)?StatusCode>\s*(-?\d{1,12})\s*</i.exec(body.raw)?.[1];
    description = /<(?:[\w.-]+:)?(?:StatusDesc|StatusMessage)>([^<]{1,512})</i.exec(body.raw)?.[1];
  } else {
    let data;
    try { data = JSON.parse(body.raw); } catch { return; }
    const root = data?.Response ?? data?.Request ?? data;
    const header = root?.Header ?? root?.header ?? root;
    receiver = header?.Receiver ?? header?.receiver ?? header?.receiverCode;
    const result = root?.[event.code] ?? root?.Status ?? root;
    status = result?.StatusCode ?? result?.statusCode;
    description = result?.StatusDesc ?? result?.statusMessage ?? result?.message ?? result?.description;
  }
  if (!event.receiver && typeof receiver === 'string' && /^[\w.-]{1,96}$/.test(receiver)) {
    event.receiver = receiver;
    event.receiverLinked = !!body.linked;
  }
  if (event.kind !== 'response' || !/^-?\d{1,12}$/.test(status)) return;
  event.status ||= String(status);
  if (event.status === String(status) && typeof description === 'string' && !/^(?:null|undefined)?$/i.test(description.trim())) {
    event.statusMessage ||= description.trim();
  }
}

function groupEvents(events) {
  // Associate only unambiguous nearby SOAP party observations from the same source, thread, request and message code.
  const observations = new Map(), bodies = new Map(), ordinary = [];
  const bodyKey = e => JSON.stringify([e.source, e.thread, e.request]);
  const key = e => JSON.stringify([e.source, e.thread, e.request, e.code]);
  for (const e of events) {
    if (e.kind === 'payload-observation') {
      if (!bodies.has(bodyKey(e))) bodies.set(bodyKey(e), []);
      bodies.get(bodyKey(e)).push(e);
      continue;
    }
    if (!['sender-observation', 'receiver-observation'].includes(e.kind)) { ordinary.push(e); continue; }
    if (!e.source || !e.thread || !e.request || !e.code || (!e.sender && !e.receiver) || e.time == null) continue;
    const k = key(e); if (!observations.has(k)) observations.set(k, []); observations.get(k).push(e);
  }
  // Require a unique match in both directions. A repeated Request UID can
  // otherwise put the same body on two different calls or async flows.
  const targets = new Map();
  const eligible = e => e.source && e.thread && e.request && e.code && e.time != null &&
    ['request', 'response'].includes(e.kind);
  const sameContext = (a, b) => (!a.traceId || !b.traceId || a.traceId === b.traceId) &&
    (!a.spanId || !b.spanId || a.spanId === b.spanId);
  const compatible = (o, e) => sameContext(o, e) && o.time != null && Math.abs(o.time - e.time) <= 10000 &&
    (!o.async || !e.async || o.async === e.async) && (!o.code || o.code === e.code) &&
    (!o.direction || o.direction === e.kind);
  for (const event of ordinary) {
    if (!eligible(event)) continue;
    for (const body of bodies.get(bodyKey(event)) || []) {
      if (!compatible(body, event)) continue;
      targets.set(body, targets.has(body) ? null : event);
    }
  }
  events = ordinary.map(e => {
    if (!eligible(e)) return e;
    const matches = (observations.get(key(e)) || []).filter(o => sameContext(o, e) && Math.abs(o.time - e.time) <= 10000);
    const result = { ...e };
    if (!result.payload) {
      const candidates = (bodies.get(bodyKey(e)) || []).filter(o => targets.get(o) === e);
      // Some connectors log both a SOAP envelope and its unwrapped body.
      const envelopes = candidates.filter(o => /^\s*(?:<\?xml[^>]*>\s*)?<(?:[\w.-]+:)?Envelope\b/i.test(o.payload.raw));
      const choices = envelopes.length ? envelopes : candidates;
      if (choices.length && choices.every(o => o.payload.raw === choices[0].payload.raw)) {
        result.payload = { ...choices[0].payload, linked: true };
      }
    }
    for (const field of ['sender', 'receiver']) {
      if (result[field]) continue;
      const values = new Set(matches.map(o => o[field]).filter(Boolean));
      if (values.size === 1) { result[field] = [...values][0]; result[field + 'Linked'] = true; }
    }
    return result;
  });
  // JBoss reuses both identifiers and workers. Resolve aliases independently
  // on each thread so a request-only event cannot borrow another thread's UID.
  const threads = new Map();
  for (const event of events) {
    const thread = event.thread || null;
    if (!threads.has(thread)) threads.set(thread, []);
    threads.get(thread).push(event);
  }
  const flows = [];
  for (const items of threads.values()) {
    // Workers can interleave several traces with the same UIDs. Only borrow
    // a partition for an untagged event if its UID has a single known trace.
    const owners = new Map(), partitions = new Map();
    for (const e of items) {
      if (!e.traceId) continue;
      for (const id of [e.request, e.async]) {
        if (id) owners.set(id, owners.has(id) && owners.get(id) !== e.traceId ? null : e.traceId);
      }
    }
    for (const e of items) {
      const trace = e.traceId || owners.get(e.request) || owners.get(e.async) || null;
      if (!partitions.has(trace)) partitions.set(trace, []);
      partitions.get(trace).push(e);
    }
    for (const partition of partitions.values()) flows.push(...groupThread(partition));
  }
  return flows.sort((a, b) => b.start - a.start);
}

function groupThread(events) {
  const supplemental = e => ['config', 'decision', 'payload'].includes(e.kind);
  const known = new Set();
  const links = new Map();
  for (const event of events) {
    if (supplemental(event)) continue;
    if (!event.async) continue;
    known.add(event.async);
    if (!event.request) continue;
    // A reused Request UID is not evidence for joining two different Async UIDs.
    if (!links.has(event.request)) links.set(event.request, event.async);
    else if (links.get(event.request) !== event.async) links.set(event.request, null);
  }
  const plain = new Set(events.filter(e => !supplemental(e) && e.request && !e.async).map(e => e.request));
  const groups = new Map();
  for (const event of events) {
    const { request, async } = event;
    if (!event.traceId && supplemental(event) && (async ? !known.has(async) : (!request || (links.has(request) ? !links.get(request) : !plain.has(request))))) continue;
    const id = async || (known.has(request) ? request : links.get(request)) || request || event.traceId;
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(event);
  }
  const flows = [];
  for (const [id, items] of groups) {
    // Collapse copies before splitting. Each new inbound invocation starts its
    // own flow, even when the previous request never logged a response.
    const ordered = mergeCopies(items).sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
    let start = 0;
    let seenInbound = false;
    for (const [i, e] of ordered.entries()) {
      if (e.caller !== 'Client' && e.caller !== 'MCC') continue;
      if (e.kind === 'request' && seenInbound) {
        flows.push(summarize(id, ordered.slice(start, i)));
        start = i;
      }
      if (e.kind === 'request' || e.kind === 'response') seenInbound = true;
    }
    flows.push(summarize(id, ordered.slice(start)));
  }
  return flows;
}

function mergeCopies(items) {
  const seen = new Map();
  const unique = [];
  for (const item of items) {
    const { source, line, routeLine, urlLine, payload, ...event } = item;
    const ref = { source, line };
    if (routeLine) ref.routeLine = routeLine;
    if (urlLine) ref.urlLine = urlLine;
    if (payload) ref.payloadLine = payload.line;
    const key = JSON.stringify(event);
    if (routeLine) event.routeLine = routeLine;
    const copies = seen.get(key) || [];
    const existing = copies.find(other => !other.refs.some(ref => ref.source === source));
    if (payload && !existing?.payload) {
      const target = existing && item.time != null ? existing : event;
      target.payload = { ...payload, source };
    }
    if (existing && item.time != null) {
      existing.refs.push(ref);
    } else {
      event.refs = [ref];
      copies.push(event);
      seen.set(key, copies);
      unique.push(event);
    }
  }
  return unique;
}

function summarize(id, events, traceView = false) {
  const hasAsync = events.some(e => e.async === id && !['config', 'decision', 'payload'].includes(e.kind));
  const calls = new Map();
  const openSpans = new Map();
  const requestSpans = new Map();
  if (traceView) {
    for (const e of events) {
      if (e.kind !== 'request' || !e.request || !e.spanId) continue;
      if (!requestSpans.has(e.request)) requestSpans.set(e.request, new Set());
      requestSpans.get(e.request).add(e.spanId);
    }
  }
  const issues = [];
  for (const event of events) {
    if (['config', 'decision', 'payload'].includes(event.kind)) continue;
    if (event.kind === 'exception') {
      issues.push(event);
      continue;
    }
    fillMessageDetails(event);
    // Preserve UID pairing when a response is logged in a different span.
    // A shared trace may also contain separate invocations reusing that UID.
    let key = event.request || event;
    if (requestSpans.get(event.request)?.size > 1) {
      key = JSON.stringify([event.spanId, event.request]);
    } else if (!event.request && event.spanId) {
      const identity = JSON.stringify([event.spanId, event.caller, event.code?.replace(/R[qs]$/i, '')]);
      if (event.kind === 'request') openSpans.set(identity, event);
      else {
        key = openSpans.get(identity) || event;
        openSpans.delete(identity);
      }
    }
    if (!calls.has(key)) calls.set(key, { request: event.request, messages: [] });
    const call = calls.get(key);
    call.messages.push(event);
    if (event.kind === 'response' && event.status && event.status !== '200') issues.push(event);
  }

  const integrations = Array.from(calls.values());
  for (const call of integrations) {
    const first = call.messages[0];
    const outbound = call.messages.find(event => event.caller === 'Gateway');
    const inbound = call.messages.find(event => event.caller === 'MCC');
    call.caller = outbound?.caller || inbound?.caller || first.caller;
    call.service = outbound?.service || first.service;
    const request = call.messages.find(event => event.kind === 'request');
    const response = call.messages.findLast(event => event.kind === 'response');
    call.receiver = request?.receiver;
    call.clientUrl = request?.clientUrl;
    call.status = response?.status;
    call.statusMessage = response?.statusMessage;
    call.complete = Boolean(request && response && call.status);
    call.duration = request?.time != null && response?.time >= request.time && response.time != null
      ? response.time - request.time : null;
    for (const event of call.messages) {
      event.caller = call.caller;
      event.service = call.service;
    }
  }
  for (const issue of issues) {
    issue.service ||= calls.get(issue.request)?.service || 'Unknown';
  }
  const root = integrations.find(call => call.request === id)
    || integrations.find(call => call.service === 'Gateway') || integrations[0];
  const main = root?.messages.findLast(event => event.kind === 'response') || root?.messages[0];
  const start = events[0].time;
  const end = events.findLast(event => event.time != null)?.time;
  const state = issues.length ? 'error'
    : integrations.length && integrations.every(call => call.complete) ? 'success' : 'partial';
  const traceId = events.find(e => e.traceId)?.traceId;
  const spanIds = [...new Set(events.map(e => e.spanId).filter(Boolean))];
  return {
    ...(traceId ? { traceId } : {}), ...(spanIds.length ? { spanIds } : {}),
    id, hasAsync, thread: events[0].thread || null, start, duration: start != null && end > start ? end - start : root?.duration ?? null,
    code: main?.code || (issues.length ? 'Exception' : 'Configuration'), status: root?.status, state,
    events, issues, integrations
  };
}

// A second view over the same indexed events. Keep the physical threads on
// individual events, including when a span moves between workers.
function summarizeTrace(group) {
  const { records, events, traceId, spanId } = group;
  const byTime = (a, b) => (a.time ?? Infinity) - (b.time ?? Infinity);
  records.sort(byTime);
  events.sort(byTime);
  const threads = [...new Set(records.map(r => r.thread).filter(Boolean))];
  const spanIds = [...new Set(records.map(r => r.spanId).filter(Boolean))];
  const start = records[0].time;
  const last = records.findLast(r => r.time != null)?.time;
  const summary = events.length ? summarize(group.id, events, true) : { integrations: [], issues: [] };
  const code = summary.integrations.length ? summary.code : records.find(r => r.component)?.component || (spanId ? 'Span' : 'Trace');
  return { ...summary, ...group, code, start, duration: start != null && last != null ? last - start : null,
    traceId, spanIds, threads, thread: threads.length === 1 ? threads[0] : null,
    state: summary.issues.length ? 'error' : summary.integrations.length ? summary.state : 'partial' };
}

if (typeof module !== 'undefined') module.exports = { groupEvents, summarizeTrace };
