'use strict';

function issueBelongsToCall(issue, call) {
  if (issue.kind === 'response') return call.messages.some(m => m.kind === 'response' && refs(m) === refs(issue));
  if (!issue.request) return issue.refs.some(ref => ref.requestLine && call.messages.some(m =>
    m.kind === 'request' && m.refs.some(r => r.source === ref.source && r.line === ref.requestLine)));
  return issue.request && issue.request === call.request && (!issue.spanId || issue.spanId === call.messages[0].spanId);
}
function stepState(flow, call) {
  if (flow.issues.some(i => issueBelongsToCall(i, call))) return 'error';
  return call.complete ? 'success' : 'partial';
}
function serviceStyle(name) {
  if (/client|mcc/i.test(name)) return ['Monitor', 'blue'];
  if (/gateway/i.test(name)) return ['Layers', 'violet'];
  if (/fraud|risk/i.test(name)) return ['ShieldCheck', 'orange'];
  if (/wallet|account/i.test(name)) return ['Wallet', 'teal'];
  if (/switch/i.test(name)) return ['ArrowLeftRight', 'blue'];
  return ['Server', 'rose'];
}
function serviceNode(flow, call, origin = false) {
  const name = origin ? call.caller : call.service;
  const [glyph, color] = serviceStyle(name);
  const node = button('', () => inspectCall(flow, call), 'service-node ' + color);
  const label = shortService(name);
  const code = call.messages.find(m => m.kind === 'request')?.code || call.messages[0].code;
  const sub = origin ? 'Origin' : display(code);
  node.append(box('tile ' + color, icon(glyph, 21)), box('node-text', make('strong', label), make('span', sub)));
  const state = stepState(flow, call);
  if (!origin) node.append(box('node-state ' + state, icon(stateIcons[state], 15)));
  node.title = [name, sub, stateNames[state], duration(call.duration), call.receiver, call.status, call.statusMessage, call.clientUrl, call.request].filter(Boolean).join(' · ');
  return node;
}
function graphView(flow) {
  const rows = box('graph');
  const calls = flow.integrations;
  const inbound = calls.filter(c => c.caller !== 'Gateway');
  const outgoing = calls.filter(c => c.caller === 'Gateway');
  const tree = inbound.length === 1 && inbound[0].service === 'Gateway' && outgoing.length;
  const NS = 'http://www.w3.org/2000/svg';
  function line(from, to, ms, container) {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'connector');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path');
    const port = document.createElementNS(NS, 'circle');
    const arrow = document.createElementNS(NS, 'path');
    arrow.setAttribute('class', 'arrow');
    port.setAttribute('r', '3');
    svg.append(path, port, arrow);
    const label = make('span', ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : duration(ms), 'edge-time');
    label.title = duration(ms);
    if (!Number.isFinite(ms)) label.hidden = true;
    container.append(svg, label);
    function draw() {
      const x = from.offsetLeft + from.offsetWidth;
      const y = from.offsetTop + from.offsetHeight / 2;
      const end = to.offsetLeft - 2;
      const bottom = to.offsetTop + to.offsetHeight / 2;
      const d = end - x;
      path.setAttribute('d', `M${x} ${y} C${x + d * .32} ${y} ${x + d * .18} ${bottom} ${x + d * .54} ${bottom} H${end - 3}`);
      port.setAttribute('cx', x);
      port.setAttribute('cy', y);
      arrow.setAttribute('d', `M${end - 6} ${bottom - 4} l6 4 -6 4`);
      const center = Math.min(d - label.offsetWidth / 2 - 10, d * .65);
      label.style.left = (x + (bottom === y ? d / 2 : Math.max(d / 2, center))) + 'px';
      label.style.top = bottom + 'px';
    }
    return draw;
  }

  const draw = [];
  if (tree) {
    const root = inbound[0];
    const origin = serviceNode(flow, root, true);
    const gateway = serviceNode(flow, root);
    const targets = box('destinations');
    rows.append(origin, gateway, targets);
    draw.push(line(origin, gateway, root.duration, rows));
    for (const call of outgoing) {
      const dest = serviceNode(flow, call);
      targets.append(dest);
      draw.push(line(gateway, dest, call.duration, rows));
    }
  } else {
    rows.classList.add('simple');
    for (const call of calls) {
      const source = serviceNode(flow, call, true);
      const target = serviceNode(flow, call);
      rows.append(source, target);
      draw.push(line(source, target, call.duration, rows));
    }
  }
  const observer = new ResizeObserver(() => draw.forEach(fn => fn()));
  observer.observe(rows);
  return { rows, disconnect: () => observer.disconnect() };
}

function timelineView(flow) {
  const el = box('timeline');
  const calls = flow.integrations;
  const span = Math.max(1, flow.duration || 0);
  const downstream = calls.filter(c => c.caller === 'Gateway' && Number.isFinite(c.duration));
  const slowest = downstream.sort((a, b) => b.duration - a.duration)[0];
  for (const call of calls) {
    const first = call.messages[0];
    const offset = first.time != null && flow.start != null ? first.time - flow.start : null;
    const bar = box('bar ' + stepState(flow, call));
    bar.style.left = 100 * (offset || 0) / span + '%';
    bar.style.width = 100 * (call.duration || 0) / span + '%';
    const row = button('', () => inspectCall(flow, call), 'timing-row');
    const info = box('timing-name', make('strong', shortService(call.service)), make('span', first.code, 'muted'));
    row.append(info, box('track', bar), make('span', duration(call.duration), 'mono'));
    row.title = (offset == null ? 'Time unknown' : '+' + duration(offset)) + ' · ' + display(call.request);
    el.append(row);
  }
  if (slowest) el.append(box('slowest', icon('Timer'), make('span', 'Longest downstream call'), make('strong', slowest.service + ' · ' + duration(slowest.duration))));
  return el;
}

const preferredDiagram = globalThis.window?.localStorage.getItem('diagramMode');
let diagramMode = ['timeline', 'classes'].includes(preferredDiagram) ? preferredDiagram : 'graph';
let releaseDiagram;
function addFlowDiagram(flow, area) {
  const panel = box('panel diagram-panel');
  const expanded = byId('expanded');
  const info = iconButton('How to read the flow', 'Info', () => {
    const content = openDrawer('Reading a flow', 'Evidence from your logs', 'Workflow');
    if (flow.scope) content.append(make('p', 'A trace follows one Trace ID across files and workers. Each span covers the first through last record with that Span ID in this trace. The bent arrow indicates a recorded parent in this trace. Open Records to jump to a specific line.'));
    content.append(make('p', 'Arrows connect logged callers to services. Branches show separate requests in first-seen order. They do not establish concurrency or causality. Select a service to inspect the call.'),
      make('p', 'Flow details follows the logged classes in source order. Each step groups consecutive records from the same class and worker. A named task or decision starts a new step. Select a step to inspect its input, output, settings and source lines.'),
      make('p', 'Input includes received messages. Output includes sent messages. The sequence shows what was logged. Unlogged method calls and values are unknown.'),
      make('p', 'Times show the interval from a request to its last response. The timeline includes time spent waiting on downstream services.'),
      make('p', 'Success indicates complete calls with a business status of 200 and no linked issue. A partial call lacks a request, a response or a status. A logged exception or another response code marks an error.'),
      make('p', 'An inferred link uses an active request on the same thread within 60 seconds. Check the source lines before relying on it.'));
  });
  const expand = iconButton('Expand flow', 'Maximize2', () => {
    if (expanded.open) return expanded.close();
    expanded.append(panel);
    expanded.showModal();
    expand.replaceChildren(icon('Minimize2'));
    expand.title = 'Collapse flow';
    expand.setAttribute('aria-label', expand.title);
    expanded.onclose = () => {
      area.prepend(panel);
      expand.replaceChildren(icon('Maximize2'));
      expand.title = 'Expand flow';
      expand.setAttribute('aria-label', expand.title);
      expand.focus();
    };
  });
  const choices = [['graph', 'Graph', 'Workflow'], ['timeline', 'Timeline', 'ChartNoAxesGantt'],
    ['classes', 'Flow details', 'ListTree']];
  const hasSpans = flow.scope === 'trace' && flow.spanIds.length;
  if (hasSpans) choices.unshift(['spans', 'Spans', 'GitBranch']);
  let view = hasSpans ? 'spans' : flow.scope && !flow.integrations.length ? 'classes' : diagramMode;
  const modes = selectBox(choices, view, mode => {
    view = mode;
    if (!flow.scope) {
      diagramMode = mode;
      localStorage.setItem('diagramMode', mode);
    }
    paint();
  });
  const head = box('panel-head', make('h2', 'Flow diagram'), info, box('spacer'), modes, expand);
  const canvas = box('canvas');
  function paint() {
    releaseDiagram?.();
    releaseDiagram = null;
    canvas.classList.toggle('class-canvas', view === 'classes');
    canvas.classList.toggle('dots', view === 'graph');
    if (view === 'spans') {
      canvas.replaceChildren(spanTimeline(flow));
    } else if (view === 'classes') {
      const trace = classFlowView(flow, session);
      releaseDiagram = trace.disconnect;
      canvas.replaceChildren(trace.element);
    } else if (!flow.integrations.length) {
      canvas.replaceChildren(empty('No calls recorded', 'See Issues for linked exceptions.', 'Workflow'));
    } else if (view === 'graph') {
      const graph = graphView(flow);
      releaseDiagram = graph.disconnect;
      canvas.replaceChildren(graph.rows);
    } else canvas.replaceChildren(timelineView(flow));
  }
  panel.append(head, canvas);
  const decisions = flow.events.filter(e => e.kind === 'decision');
  for (const d of decisions) {
    const row = button(d.name + ' · ' + d.value + (d.inferred ? ' (inferred)' : ''), () => {
      const content = openDrawer(d.name, 'Internal decision', 'GitBranch');
      content.append(detailsGrid([['Decision', d.value], ['Link', d.inferred ? 'Inferred from same thread' : 'Explicit UID'], ['Source', refs(d)]]));
    }, 'decision', 'GitBranch');
    panel.append(row);
  }
  area.append(panel);
  paint();
}

function nextConfigCall(e, flow) {
  if (e.category === 'Observed context' || !e.thread || !e.async || !Number.isFinite(e.time)) return 'Unknown';
  const sources = new Set((e.refs || []).map(r => r.source));
  const candidates = (flow.events || []).filter(x => x.kind === 'request' && x.caller === 'Gateway' && x.service &&
    x.async === e.async && x.thread === e.thread && Number.isFinite(x.time) && x.time > e.time && x.time - e.time <= 60000 &&
    (x.refs || []).some(r => sources.has(r.source))).sort((a, b) => a.time - b.time);
  if (!candidates.length || candidates.some(x => x.time === candidates[0].time && x.service !== candidates[0].service)) return 'Unknown';
  return candidates[0].service + ' (same thread and Async UID, sequence only)';
}
