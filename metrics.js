'use strict';

// A response time is measured per call: from its first request message to its
// last response on the same request UID. Inbound calls are grouped by the
// message code the gateway logs, because the log carries no path for them.
// Downstream calls are grouped by the path of the client URL that was logged.

const INBOUND_CALLERS = new Set(['Client', 'MCC']);

function endpointPath(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : parsed.host;
  } catch {
    return null;
  }
}

function requestCode(call) {
  const request = (call.messages || []).find(message => message.kind === 'request');
  return request?.code || call.code || null;
}

function describe(call) {
  const inbound = !call.caller || INBOUND_CALLERS.has(call.caller);
  if (inbound) {
    const label = requestCode(call);
    return label && { kind: 'request', label, key: 'request:' + label.toLowerCase() };
  }
  const label = endpointPath(call.clientUrl) || requestCode(call);
  return label && { kind: 'endpoint', label, key: 'endpoint:' + label.toLowerCase() };
}

function median(sorted) {
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

// Calls without a recorded response have no interval and never enter an average.
function requestMetrics(flows) {
  const groups = new Map();
  let calls = 0, measured = 0, errors = 0, unmeasured = 0, total = 0;
  for (const flow of flows || []) {
    for (const call of flow.integrations || []) {
      calls++;
      const info = describe(call);
      if (!info) continue;
      let group = groups.get(info.key);
      if (!group) {
        group = { key: info.key, kind: info.kind, label: info.label, services: new Set(), hosts: new Set(), durations: [], errors: 0, calls: 0 };
        groups.set(info.key, group);
      }
      group.calls++;
      if (call.service) group.services.add(call.service);
      if (info.kind === 'endpoint' && call.clientUrl) {
        try { group.hosts.add(new URL(call.clientUrl).host); } catch { /* keep the label */ }
      }
      if (call.status && call.status !== '200') {
        group.errors++;
        errors++;
      }
      if (Number.isFinite(call.duration) && call.duration >= 0) {
        group.durations.push(call.duration);
        measured++;
        total += call.duration;
      } else {
        unmeasured++;
      }
    }
  }
  const rows = [];
  for (const group of groups.values()) {
    if (!group.durations.length) continue;
    const sorted = group.durations.slice().sort((a, b) => a - b);
    rows.push({
      key: group.key, kind: group.kind, label: group.label,
      services: [...group.services].sort(), hosts: [...group.hosts].sort(),
      calls: group.calls, samples: sorted.length, errors: group.errors,
      average: Math.round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length),
      median: median(sorted), slowest: sorted[sorted.length - 1], fastest: sorted[0]
    });
  }
  rows.sort((a, b) => b.average - a.average || b.samples - a.samples || a.label.localeCompare(b.label));
  return {
    rows,
    totals: {
      calls, measured, unmeasured, errors,
      groups: rows.length,
      unmeasuredGroups: [...groups.values()].filter(group => !group.durations.length).length,
      average: measured ? Math.round(total / measured) : null,
      slowest: rows[0] || null
    }
  };
}

// Milliseconds below a second, seconds with the precision the value deserves,
// and minutes only when a call really ran that long.
function formatLatency(value) {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1000) return Math.round(value) + ' ms';
  if (value < 10000) return (value / 1000).toFixed(2) + ' s';
  if (value < 60000) return (value / 1000).toFixed(1) + ' s';
  const minutes = Math.floor(value / 60000);
  const seconds = Math.round((value % 60000) / 1000);
  if (!seconds) return minutes + ' min';
  return minutes + ' min ' + seconds + ' s';
}

function formatTick(value) {
  if (!Number.isFinite(value)) return '';
  if (value === 0) return '0';
  if (value < 1000) return Math.round(value) + ' ms';
  const seconds = value / 1000;
  return (Number.isInteger(seconds) ? seconds : Number(seconds.toFixed(1))) + ' s';
}

// Round the axis up to a readable step so bars never touch the right edge.
function axisScale(maximum) {
  if (!Number.isFinite(maximum) || maximum <= 0) return { maximum: 1, ticks: [0, 1] };
  const rough = maximum / 5;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const normalized = rough / magnitude;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
  const top = Math.ceil(maximum / step) * step;
  const ticks = [];
  for (let value = 0; value <= top + step / 2; value += step) ticks.push(Math.round(value));
  return { maximum: top, ticks };
}

if (typeof module !== 'undefined') module.exports = { requestMetrics, formatLatency, formatTick, axisScale, endpointPath };
