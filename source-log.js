'use strict';

// Keep the source byte boundaries alongside the parsed records. The original
// file can then be read one request at a time, including mixed line endings.
async function indexLog(blob, source, emit, stats) {
  const parse = typeof module !== 'undefined' ? require('./parser').createParser : createParser;
  const records = [], offsets = [0];
  const parser = parse(e => emit({ ...e, source }), stats, (line, thread, entry) => {
    const info = entry.trace ? { ...entry.trace, time: entry.time, component: entry.component, level: entry.level } : null;
    records.push({ line, thread: thread || null, ...info });
  });
  const decoder = new TextDecoder();
  let tail = '', count = 0, bytes = 0, wasCR = false;
  for await (const chunk of blob.stream()) {
    // CR and LF are single bytes in UTF-8. A CRLF can span two chunks.
    for (let i = 0; i < chunk.length; i++) {
      if (wasCR && chunk[i] === 10) offsets[offsets.length - 1]++;
      else if (chunk[i] === 13 || chunk[i] === 10) offsets.push(bytes + i + 1);
      wasCR = chunk[i] === 13;
    }
    bytes += chunk.length;
    const text = tail + decoder.decode(chunk, { stream: true });
    const lines = text.split(/\r\n|\r(?!$)|\n/);
    tail = lines.pop();
    for (const line of lines) parser.consume(line, ++count);
  }
  tail += decoder.decode();
  if (tail) parser.consume(tail.replace(/\r$/, ''), ++count);
  if (offsets.at(-1) < bytes) offsets.push(bytes);
  parser.finish();
  return { records, count, offsets };
}

function recordIndex(records, line) {
  let low = 0, high = records.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (records[mid].line <= line) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

// Anchor each invocation to its actual records, including envelopes and URLs
// logged outside the business markers. A worker and UID can both be reused.
function anchorFlow(flow, logs) {
  const files = new Map();
  for (const event of flow.events) {
    for (const ref of event.refs) {
      const records = logs.get(ref.source).records;
      const scope = files.get(ref.source) || { ranges: [], last: -1, open: false, traceId: flow.traceId };
      for (const line of [ref.line, ref.routeLine, ref.payloadLine, ref.urlLine]) {
        if (!Number.isInteger(line)) continue;
        const index = recordIndex(records, line);
        if (index < 0 || records[index].thread !== flow.thread) continue;
        scope.last = Math.max(scope.last, index);
        records[index].scope = scope;
      }
      if (scope.last < 0) continue;
      if (event.caller === 'Client' || event.caller === 'MCC') {
        if (event.kind === 'request') scope.open = true;
        if (event.kind === 'response') scope.open = false;
      }
      files.set(ref.source, scope);
    }
  }
  return Array.from(files, ([source, { ranges }]) => ({ source, ranges }));
}

function assignLogRanges(flows, logs) {
  for (const flow of flows) flow.logRanges = anchorFlow(flow, logs);

  // Include ordinary diagnostics and every continuation of each record. If
  // the inbound response is missing, the next invocation on that worker (or
  // EOF) closes the trace, so even a long timeout keeps its final stack trace.
  for (const { records, count } of logs.values()) {
    const active = new Map();
    const byTrace = new Map();
    for (const [i, record] of records.entries()) {
      const { thread, traceId } = record;
      const activeScope = active.get(thread);
      // A worker can resume a suspended trace before its next business
      // marker. Use explicit context when deciding where diagnostics belong.
      const tagged = traceId && byTrace.get(thread)?.get(traceId);
      const scope = record.scope || tagged || (traceId && activeScope?.traceId && traceId !== activeScope.traceId
        ? null : activeScope);
      if (!scope) continue;
      const last = records[i + 1] ? records[i + 1].line - 1 : count;
      const previous = scope.ranges.at(-1);
      if (previous?.last === record.line - 1) previous.last = last;
      else scope.ranges.push({ line: record.line, last });
      if (!thread) continue;
      const pending = i < scope.last || scope.open;
      if (pending) active.set(thread, scope);
      else active.delete(thread);
      if (scope.traceId) {
        if (!byTrace.has(thread)) byTrace.set(thread, new Map());
        if (pending) byTrace.get(thread).set(scope.traceId, scope);
        else byTrace.get(thread).delete(scope.traceId);
      }
    }
  }
}

// A trace is global across the selected files. A span is unique only
// inside its trace. Each record includes its continuation lines, never
// neighboring records from other traces sharing the worker.
function traceViews(flows, logs) {
  const summarize = typeof module !== 'undefined' ? require('./flows').summarizeTrace : summarizeTrace;
  const traces = new Map(), spans = new Map();
  function groups({ traceId, spanId }) {
    if (!traceId) return [];
    if (!traces.has(traceId)) traces.set(traceId, { scope: 'trace', id: traceId, traceId, records: [], events: [], logRanges: [] });
    const result = [traces.get(traceId)];
    if (spanId) {
      const key = traceId + ':' + spanId;
      if (!spans.has(key)) spans.set(key, { scope: 'span', id: spanId, traceId, spanId, records: [], events: [], logRanges: [] });
      result.push(spans.get(key));
    }
    return result;
  }
  for (const [source, { records, count }] of logs) {
    for (const [i, record] of records.entries()) {
      if (!record.traceId) continue;
      const { line, thread, traceId, spanId, parentSpanId, time, level, component } = record;
      const last = (records[i + 1]?.line ?? count + 1) - 1;
      const row = { line, thread, traceId, spanId, parentSpanId, time, level, component, source };
      for (const group of groups(row)) {
        group.records.push(row);
        if (group.logRanges.at(-1)?.source !== source) group.logRanges.push({ source, ranges: [] });
        const ranges = group.logRanges.at(-1).ranges;
        if (ranges.at(-1)?.last === line - 1) ranges.at(-1).last = last;
        else ranges.push({ line, last });
      }
    }
  }
  for (const flow of flows) {
    for (const e of flow.events) {
      if (!e.traceId) continue;
      for (const group of groups(e)) group.events.push({ ...e });
    }
  }
  function finish(map) {
    return [...map.values()].filter(g => g.records.length).map(summarize).sort((a, b) => b.start - a.start);
  }
  const views = { traces: finish(traces), spans: finish(spans) };
  let index = flows.length;
  for (const group of [...views.traces, ...views.spans]) group.logIndex = index++;
  return views;
}

function createLogReader(blobs, sources, offsets, requests) {
  return async (index, flowIndex) => {
    if (!Number.isSafeInteger(index) || !blobs[index]) return null;
    if (!requests.length && flowIndex == null) return blobs[index].text();
    if (!Number.isSafeInteger(flowIndex)) return null;
    const file = requests[flowIndex]?.find(item => item.source === sources[index]);
    if (!file?.ranges.length) return null;
    const starts = offsets[index];
    const parts = await Promise.all(file.ranges.map(({ line, last }) =>
      blobs[index].slice(starts[line - 1], starts[last]).text()));
    return parts.join('');
  };
}

function sourceLineNumbers(ranges) {
  const numbers = [];
  for (const { line, last } of ranges) {
    for (let n = line; n <= last; n++) numbers.push(n);
  }
  return numbers;
}

async function analyzeSources(blobs, sources) {
  const group = typeof module !== 'undefined' ? require('./flows').groupEvents : groupEvents;
  const store = typeof module !== 'undefined' ? require('./payloads').indexBodies : indexBodies;
  const events = [], logs = new Map(), stats = { unlinked: 0 };
  for (const [index, file] of blobs.entries()) {
    const source = sources[index];
    logs.set(source, await indexLog(file, source, event => events.push(event), stats));
  }
  const flows = group(events);
  assignLogRanges(flows, logs);
  const bodies = store(flows);
  const views = traceViews(flows, logs);
  const ranges = [...flows, ...views.traces, ...views.spans].map(f => f.logRanges);
  const readLog = createLogReader(blobs, sources, sources.map(s => logs.get(s).offsets), ranges);
  return { bodies, readLog, data: { flows, ...views, stats, files: sources } };
}

if (typeof module !== 'undefined') module.exports = { analyzeSources, indexLog, sourceLineNumbers, traceViews };
