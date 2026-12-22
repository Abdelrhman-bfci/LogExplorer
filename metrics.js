'use strict';

// The dashboard counts inbound requests. An internal integration can have
// the same code as its parent and still represents a separate interval.
const INBOUND_CALLERS = new Set(['Client', 'MCC']);

function latencyStats(records) {
  const times = records.map(r => r.duration).sort((a, b) => a - b);
  const n = times.length;
  const middle = Math.floor(n / 2);
  const known = records.filter(r => r.status != null && r.status !== '');
  return {
    samples: n,
    average: n ? Math.round(times.reduce((sum, ms) => sum + ms, 0) / n) : null,
    median: !n ? null : n % 2 ? times[middle] : Math.round((times[middle - 1] + times[middle]) / 2),
    p95: times[Math.ceil(n * 0.95) - 1] ?? null,
    slowest: times[n - 1] ?? null,
    fastest: times[0] ?? null,
    known: known.length,
    errors: known.filter(r => String(r.status) !== '200').length
  };
}

// Use aligned wall-clock intervals, preserving gaps in the log. A missing
// timestamp is not an observation at the Unix epoch.
function latencyTrend(records) {
  const dated = records.filter(r => Number.isFinite(r.time));
  if (!dated.length) return [];
  const first = dated.reduce((t, r) => Math.min(t, r.time), Infinity);
  const last = dated.reduce((t, r) => Math.max(t, r.time), -Infinity);
  const steps = [1, 2, 5, 10, 20, 50, 100, 250, 500, 1000, 2000, 5000, 10000,
    15000, 30000, 60000, 120000, 300000, 600000, 900000, 1800000, 3600000, 7200000, 21600000, 43200000];
  const day = 86400000;
  const step = steps.find(n => n >= (last - first) / 14) || Math.ceil((last - first) / 14 / day) * day;
  const start = Math.floor(first / step) * step;
  const buckets = Array.from({ length: Math.floor((last - start) / step) + 1 }, (_, i) => ({
    start: start + i * step, end: start + (i + 1) * step, records: []
  }));
  for (const item of dated) buckets[Math.floor((item.time - start) / step)].records.push(item);
  return buckets.map(bucket => ({ ...bucket, ...latencyStats(bucket.records) }));
}

function requestMetrics(flows) {
  const groups = new Map(), records = [];
  let calls = 0;
  for (const [index, flow] of (flows || []).entries()) {
    for (const call of flow.integrations || []) {
      const request = call.messages?.find(m => m.kind === 'request');
      if (!request || !INBOUND_CALLERS.has(call.caller || request.caller)) continue;
      const label = request.code || call.code;
      if (!label) continue;
      const key = label.toLowerCase();
      if (!groups.has(key)) groups.set(key, { key, label, calls: 0, records: [] });
      const group = groups.get(key);
      group.calls++;
      calls++;
      if (!Number.isFinite(call.duration) || call.duration < 0) continue;
      const record = { index, label, time: request.time, duration: call.duration, status: call.status };
      group.records.push(record);
      records.push(record);
    }
  }
  const rows = [...groups.values()].filter(group => group.records.length)
    .map(group => ({ ...group, ...latencyStats(group.records) }))
    .sort((a, b) => b.average - a.average || b.samples - a.samples || a.label.localeCompare(b.label));
  const stats = latencyStats(records);
  return {
    rows, trend: latencyTrend(records),
    totals: {
      ...stats, peak: stats.slowest, slowest: rows[0] || null, calls, measured: records.length,
      unmeasured: calls - records.length, groups: rows.length, unmeasuredGroups: groups.size - rows.length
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
  const rounded = Math.round(value / 1000);
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;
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
  const step = Math.max(1, (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude);
  const top = Math.ceil(maximum / step) * step;
  const ticks = [];
  for (let value = 0; value <= top + step / 2; value += step) ticks.push(Math.round(value));
  return { maximum: top, ticks };
}

if (typeof module !== 'undefined') module.exports = { requestMetrics, formatLatency, formatTick, axisScale, latencyTrend };
