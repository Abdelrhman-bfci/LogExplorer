'use strict';

const comparison = (() => {
  // A worker, UID or timestamp can recur. Keep the physical anchor when a
  // merged session is re-sorted, even if a new file contributes earlier events.
  function restore(flow, candidates) {
    if (!flow) return;
    const ref = flow.events[0]?.refs?.[0];
    return candidates.find(f => f.id === flow.id && f.scope === flow.scope &&
      (flow.scope ? f.traceId === flow.traceId : f.thread === flow.thread &&
        (ref ? f.events.some(e => e.refs?.some(r => r.source === ref.source && r.line === ref.line)) : f.start === flow.start)));
  }
  const operation = code => code?.replace(/R[qs]$/i, '');
  function sourceNames(flow) {
    return flow.logRanges.map(r => r.source);
  }
  // Match repeated operations in occurrence order, not by invocation-specific
  // IDs. Leave gaps for missing calls and retain both original step numbers.
  function align(left, right, key, values, ordered = false) {
    const groups = new Map();
    const rows = left.map((a, i) => {
      const id = JSON.stringify(key(a));
      if (!groups.has(id)) groups.set(id, { items: [], next: 0 });
      const row = { a, i };
      groups.get(id).items.push(row);
      return row;
    });
    right.forEach((b, j) => {
      const group = groups.get(JSON.stringify(key(b)));
      const row = group?.items[group.next++];
      if (row) Object.assign(row, { b, j });
      else rows.push({ b, j });
    });
    for (const row of rows) {
      const { a, b } = row;
      row.change = !a ? 'Only B' : !b ? 'Only A' :
        JSON.stringify(values(a)) !== JSON.stringify(values(b)) ? 'Changed' :
          ordered && row.i !== row.j ? 'Moved' : 'Same';
    }
    return rows;
  }
  function elapsed(t, start) {
    return Number.isFinite(t) && Number.isFinite(start) ? t - start : null;
  }
  function data(a, b, valuesOnly = false) {
    const body = e => valuesOnly ? e.payload?.valueId ?? e.payload?.id : e.payload?.id;
    function items(f) {
      return {
        calls: f.integrations.map(c => ({ ...c, code: c.messages[0].code })),
        events: f.events.filter(e => ['request', 'response', 'payload'].includes(e.kind))
          .map(e => ({ ...e, offset: elapsed(e.time, f.start) })),
        settings: f.events.filter(e => ['config', 'decision'].includes(e.kind)),
        issues: f.issues
      };
    }
    const x = items(a), y = items(b);
    return {
      calls: align(x.calls, y.calls, c => [c.caller, c.service, operation(c.code)],
        c => [c.status, c.statusMessage, valuesOnly ? null : c.duration, c.receiver, c.clientUrl, c.complete,
          c.messages.map(e => [e.kind, e.code, e.sender, e.receiver, body(e)])], true),
      events: align(x.events, y.events, e => [e.direction || e.kind, e.caller, e.service, e.code],
        e => [e.status, e.statusMessage, valuesOnly ? null : e.offset, e.sender, e.receiver, e.clientUrl, e.payload?.format, body(e)], true),
      settings: align(x.settings, y.settings, e => [e.kind, e.component, e.category, e.name],
        e => [e.value, e.inferred]),
      issues: align(x.issues, y.issues, e => [e.kind, e.service, e.code],
        e => [e.status, e.statusMessage, e.site, e.http, e.causes])
    };
  }

  // Generate a small, reviewable allowlist instead of serializing session
  // objects. Omit file names, identifiers, URL paths, values and free text.
  function context(a, b) {
    const label = v => typeof v === 'string' && /^[\w.$() -]{1,100}$/.test(v) &&
      !/(?:[a-f\d]{16}|[a-f\d]{8}-[a-f\d]{4}-|\d{7,})/i.test(v) ? v : 'unknown';
    const status = v => /^-?\d{1,6}$/.test(v) ? v : 'unknown';
    const ms = v => Number.isFinite(v) ? v + ' ms' : 'unknown';
    function describe(f, side) {
      const lines = ['Flow ' + side + ' · ' + label(f.code) + ' · ' + f.state +
        ' · status ' + status(f.status) + ' · observed ' + ms(f.duration),
        f.integrations.length + ' calls, ' + f.issues.length + ' issues'];
      for (const i of f.issues.slice(0, 6)) lines.push('Issue · ' + label(i.code) + ' · ' + label(i.service) +
        ' · status ' + status(i.status || i.http) + (/^[\w$]+\.java:\d{1,6}$/.test(i.site) ? ' · ' + i.site : ''));
      for (const [index, c] of f.integrations.slice(0, 24).entries()) {
        lines.push((index + 1) + '. ' + label(c.messages[0].code) + ' · ' + label(c.caller) + ' → ' +
          label(c.service) + ' · ' + ms(c.duration) + ' · status ' + status(c.status) + (c.complete ? '' : ' · partial'));
      }
      if (f.records) {
        const loggers = [...new Set(f.records.map(r => r.component).filter(Boolean))].slice(0, 12);
        lines.push(f.records.length + ' records · ' + loggers.map(label).join(', '));
      }
      const settings = f.events.filter(e => e.kind === 'config').slice(0, 14).map(e => label(e.name));
      if (settings.length) lines.push('Logged settings · ' + settings.join(', '));
      const text = lines.join('\n');
      return text.length > 5100 ? text.slice(0, 5070) + '\n[partial summary]' : text;
    }
    const parts = [describe(a, 'A')];
    if (b) {
      parts.push(describe(b, 'B'));
      const changed = data(a, b).settings.filter(row => row.change !== 'Same');
      if (changed.length) parts.push('Configuration differences · ' + changed.slice(0, 12)
        .map(row => label((row.a || row.b).name) + ' (' + row.change + ')').join(', '));
    }
    return parts.join('\n\n').slice(0, 12000);
  }

  // Align equal items, then pair replacements between anchors. Bound the
  // longest common subsequence matrix for large logs and payloads.
  function diffPairs(x, y, budget = 1000000, shape) {
    const rows = [];
    let i = 0, j = 0, n = x.length, m = y.length;
    while (i < n && j < m && x[i] === y[j]) rows.push([x[i++], y[j++]]);
    while (n > i && m > j && x[n - 1] === y[m - 1]) { n--; m--; }
    const width = m - j + 1, start = i, base = j;
    const count = (n - i + 1) * width;
    // A value change can be adjacent to an extra step. Align the setting
    // names or XML tags inside that gap before pairing by position.
    function gap(r,c) {
      if (shape && r > i && c > j && r - i !== c - j) {
        const pairs = diffPairs(x.slice(i,r).map(shape), y.slice(j,c).map(shape), budget);
        for (const [left,right] of pairs) rows.push([left === null ? null : x[i++], right === null ? null : y[j++]]);
      }
      while (i < r || j < c) rows.push([i < r ? x[i++] : null, j < c ? y[j++] : null]);
    }
    if (count <= budget && i < n && j < m) {
      const lengths = new Uint32Array(count);
      const idx = (r, c) => (r - start) * width + c - base;
      for (let r = n - 1; r >= i; r--) {
        for (let c = m - 1; c >= j; c--) {
          lengths[idx(r,c)] = x[r] === y[c] ? 1 + lengths[idx(r+1,c+1)] :
            Math.max(lengths[idx(r+1,c)], lengths[idx(r,c+1)]);
        }
      }
      let r = i, c = j;
      while (r < n && c < m) {
        if (x[r] === y[c]) {
          gap(r,c);
          rows.push([x[i++], y[j++]]);
          r++; c++;
        } else if (lengths[idx(r+1,c)] >= lengths[idx(r,c+1)]) r++;
        else c++;
      }
    } else {
      // Resynchronize after nearby insertions even in very long traces.
      while (i < n && j < m) {
        if (x[i] !== y[j]) {
          for (let d = 1; d <= 32; d++) {
            if (j + d < m && x[i] === y[j+d]) {
              while (d-- > 0) rows.push([null, y[j++]]);
              break;
            }
            if (i + d < n && x[i+d] === y[j]) {
              while (d-- > 0) rows.push([x[i++], null]);
              break;
            }
          }
        }
        rows.push([x[i++], y[j++]]);
      }
    }
    gap(n,m);
    while (i < x.length) rows.push([x[i++], y[j++]]);
    return rows;
  }
  const diffLines = (a, b) => diffPairs(a.split('\n'), b.split('\n'));

  // Strip only known execution metadata for alignment. Keep the original
  // substrings so inline marks never alter or hide the text on either side.
  const stamp = /^\s*(?:\[\d{1,2}\/\d{1,2}\/\d{2,4} \d\d?:\d\d:\d\d[.:]\d+ [^\]]+\]|\d\d?-[A-Za-z]{3}-\d{4} \d\d:\d\d:\d\d\.\d+|\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?)/;
  const field = String.raw`(?:request[._ -]?u?id|(?:async|exception)[._ -]?(?:rq)?u?id|rqUID|traceparent|trace[._ -]?id|(?:parent[._ -]?)?span[._ -]?id|thread(?:[._ -]?(?:name|id))?|task[._ -]?id|@?timestamp|timeUnixNano)`;
  const pairs = new RegExp(String.raw`(\b` + field + String.raw`["']?\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[\w.+:-]+)`, 'gi');
  const tags = new RegExp(String.raw`(<(?:[\w.-]+:)?` + field + String.raw`>\s*)([^<\r\n]+)`, 'gi');
  const timing = /(\b(?:elapsed(?:Time)?|duration|execution time|response time|time taken|took)\s*[:=]?\s*)(\d+(?:\.\d+)?\s*(?:ms|milliseconds?|seconds?|s)\b)/gi;
  function metadata(text, thread) {
    if (text.includes('\0')) return { key: text };
    const ranges = [];
    const header = stamp.exec(text)?.[0];
    if (header) {
      ranges.push([0,header.length]);
      const rest = text.slice(header.length);
      const mcc = /^\s+\w+\s+\[([^\]]+)\]\s+([\w-]+)/.exec(rest);
      // A trace can move to a different worker, and the separator after a
      // JBoss task varies. Read the task from this record, not the flow.
      const task = /^\s+\(?(?:default\s+)?task[- ]\d+\)?(?:\s+|$)/i.exec(rest);
      if (task) {
        ranges[0][1] += task[0].length;
      } else if (mcc && /^\s*\d\d?-/.test(header)) {
        const from = header.length + mcc[0].indexOf('[') + 1;
        const to = header.length + mcc[0].length;
        ranges.push([from,from + mcc[1].length], [to - mcc[2].length,to]);
      } else {
        const worker = thread || /^\s+(?:[A-Z]+\s+)?\[([^\]]+)\]/.exec(rest)?.[1] || /^\s+(\S.{0,120}?)\s{2,}/.exec(rest)?.[1];
        const at = worker ? rest.indexOf(worker) : -1;
        if (at >= 0 && at < 25 && /^\s*(?:[A-Z]+\s+)?\[?$/.test(rest.slice(0,at)) &&
            /[\s\]]/.test(rest[at + worker.length] || ' ')) {
          ranges.push([header.length + at, header.length + at + worker.length]);
        }
      }
    }
    const patterns = [pairs, tags, timing];
    if (/^\s*\{.*"(?:level|severityText|logger|trace[_-]?id)"\s*:/i.test(text) || /^(?:time|ts|level)=/i.test(text)) {
      patterns.push(/(\b(?:time|ts)["']?\s*[:=]\s*)("[^"\n]*"|[\w.+:-]+)/gi);
    }
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        ranges.push([match.index + match[1].length, match.index + match[0].length]);
      }
    }
    if (!ranges.length) return { key: text };
    let key = '', start = 0;
    const ignored = [];
    for (const [i, j] of ranges.sort((a,b) => a[0] - b[0])) {
      if (i < start) continue;
      key += text.slice(start, i) + '\0';
      ignored.push(text.slice(i,j));
      start = j;
    }
    return { key: key + text.slice(start), ignored };
  }
  function originalLines(text, numbers, thread) {
    const lines = text.replace(/(?:\r\n?|\n)$/, '').split(/\r\n?|\n/);
    if (numbers && lines.length !== numbers.length) throw new Error('Source line count changed');
    return lines.map((text, i) => ({ text, line: numbers?.[i] ?? i + 1, ...metadata(text, thread) }));
  }
  // The XML formatter maps each display row to an input row. Translate it
  // through the request's sparse source lines, including a final blank line.
  function originalView({ text, numbers, thread }, format) {
    const result = format?.(text.replace(/\r\n?/g, '\n'));
    const count = result?.blocks.length || 0;
    if (count) {
      text = result.text;
      const rows = text.endsWith('\n') ? result.rows.slice(0,-1) : result.rows;
      numbers = rows.map(i => numbers[i]);
    }
    return { lines: originalLines(text, numbers, thread), count, skipped: result?.skipped || 0 };
  }
  function originalDiff(left, right) {
    let i = 0, j = 0;
    const shape = key => key.replace(/(>\s*)[^><]+(?=<\/)/g, '$1#')
      .replace(/([=:]\s*)("[^"]*"|[\w.-]+)/g, '$1#').replace(/\d+/g, '#');
    return diffPairs(left.map(l => l.key), right.map(l => l.key), 1000000, shape).map(([x, y]) => {
      const a = x === null ? null : left[i++];
      const b = y === null ? null : right[j++];
      return { a, b, different: a?.text !== b?.text, metadataOnly: x === y };
    });
  }
  // Highlight individual values within a changed line. Avoid a token matrix
  // for single-line payloads with tens of thousands of characters.
  function inlineDiff(a, b, left, right) {
    if (left || right) {
      a = left?.key ?? a;
      b = right?.key ?? b;
    }
    const result = inlineParts(a, b);
    // Restore the original timestamps and IDs without including them in marks.
    return result.map((parts, side) => {
      const ignored = (side ? right : left)?.ignored;
      if (!ignored) return parts;
      let i = 0;
      return parts.map(part => part.replace(/\x00/g, () => ignored[i++] ?? '\x00'));
    });
  }
  function inlineParts(a, b) {
    // On very long lines, first remove the common edges. An XML envelope
    // can have several small changes separated by thousands of equal tokens.
    let prefix = '', suffix = '';
    if (a.length + b.length > 16000) {
      let start = 0, end = 0;
      while (start < a.length && a[start] === b[start]) start++;
      while (end < Math.min(a.length, b.length) - start && a.at(-1-end) === b.at(-1-end)) end++;
      // Keep the complete numeric value together (e.g. 200 and 500).
      if (/\d/.test(a[start]) || /\d/.test(b[start])) {
        while (start > 0 && /\d/.test(a[start-1])) start--;
      }
      if (/\d/.test(a.at(-1-end)) || /\d/.test(b.at(-1-end))) {
        while (end > 0 && /\d/.test(a.at(-end))) end--;
      }
      prefix = a.slice(0,start);
      suffix = a.slice(a.length-end);
      a = a.slice(start,a.length-end);
      b = b.slice(start,b.length-end);
    }
    const result = [[prefix], [prefix]];
    const tokens = t => a && b ? t.match(/[\p{L}\p{N}_]+|\s+|./gu) || [] : t.match(/[^\0]+|\0/g) || [];
    for (const pair of diffPairs(tokens(a), tokens(b), 40000)) {
      const changed = pair[0] !== pair[1];
      pair.forEach((token, side) => {
        if (token == null) return;
        const parts = result[side];
        if (parts.length % 2 === Number(changed && token !== '\0')) parts.push('');
        parts[parts.length - 1] += token;
      });
    }
    if (suffix) {
      for (const parts of result) {
        if (parts.length % 2 === 0) parts.push('');
        parts[parts.length-1] += suffix;
      }
    }
    return result;
  }
  return { data, context, restore, elapsed, diffLines, metadata, originalLines, originalView, originalDiff, inlineDiff, sourceNames, operation };
})();
if (typeof module !== 'undefined') module.exports = comparison;
