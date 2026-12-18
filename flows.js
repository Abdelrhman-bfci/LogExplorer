'use strict';

function groupEvents(events) {
  const known = new Set();
  const links = new Map();
  for (const event of events) {
    if (!event.async) continue;
    known.add(event.async);
    if (!event.request) continue;
    // A reused Request UID is not evidence for joining two different Async UIDs.
    if (!links.has(event.request)) links.set(event.request, event.async);
    else if (links.get(event.request) !== event.async) links.set(event.request, null);
  }
  const groups = new Map();
  for (const event of events) {
    const { request, async } = event;
    const id = async || (known.has(request) ? request : links.get(request)) || request;
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(event);
  }
  return Array.from(groups, ([id, items]) => summarize(id, known.has(id), items))
    .sort((a, b) => b.start - a.start);
}

function mergeCopies(items) {
  const seen = new Map();
  const unique = [];
  for (const item of items) {
    const { source, line, ...event } = item;
    const key = JSON.stringify(event);
    const copies = seen.get(key) || [];
    const existing = copies.find(other => !other.refs.some(ref => ref.source === source));
    if (existing && item.time != null) {
      existing.refs.push({ source, line });
    } else {
      event.refs = [{ source, line }];
      copies.push(event);
      seen.set(key, copies);
      unique.push(event);
    }
  }
  return unique;
}

function summarize(id, hasAsync, items) {
  const events = mergeCopies(items).sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
  const calls = new Map();
  const issues = [];
  for (const event of events) {
    if (event.kind === 'exception') {
      issues.push(event);
      continue;
    }
    const key = event.request || event;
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
    call.status = response?.status;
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
    : integrations.every(call => call.complete) ? 'success' : 'partial';
  return {
    id, hasAsync, start, duration: start != null && end > start ? end - start : root?.duration ?? null,
    code: main?.code || 'Exception', status: root?.status, state,
    events, issues, integrations
  };
}

module.exports = { groupEvents };
