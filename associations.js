'use strict';
function groupRequestAsync(flows, wanted) {
  const grouped = new Map([...wanted].filter(Boolean).map(id => [id, new Map()]));
  for (const [index, flow] of flows.entries()) {
    for (const event of flow.events || []) {
      if (event.inferred || !event.request || !event.async || !grouped.has(event.request)) continue;
      const ids = grouped.get(event.request);
      const key = JSON.stringify([index, event.async]);
      if (!ids.has(key)) ids.set(key, { id: event.async, index, refs: new Map() });
      for (const ref of event.refs || []) ids.get(key).refs.set(`${ref.source}:${ref.line}`, ref);
    }
  }
  return [...grouped].map(([request, ids]) => ({
    request,
    pairs: [...ids.values()].map(({ id, index, refs }) => ({ id, index, refs: [...refs.values()] }))
  }));
}
if (typeof module !== 'undefined' && module.exports) module.exports = { groupRequestAsync };
else globalThis.groupRequestAsync = groupRequestAsync;
function addRequestAsync(flow, area) {
  const wanted = new Set(flow.events.filter(e => !e.inferred && e.request).map(e => e.request));
  const groups = groupRequestAsync(session.flows, wanted);
  if (!groups.length) return area.append(empty('No explicit request IDs', 'No linked request was observed.', 'Link2'));
  area.append(make('p', 'Explicit pairs across all loaded flows. Select an Async UID to open its flow.', 'note'));
  for (const group of groups) {
    const section = box('config-group');
    section.append(box('pair-title', icon('Fingerprint'), make('strong', 'Request UID'), make('code', group.request), copyButton(group.request)));
    if (!group.pairs.length) section.append(make('p', 'No explicit Async UID observed.', 'note'));
    for (const pair of group.pairs) {
      const target = session.flows[pair.index];
      const link = button(pair.id, () => flow.scope ? switchGroup('thread', target) : selectFlow(target), 'link', 'CornerDownRight');
      const caption = make('span', [target.code, time(target.start), target.thread].filter(Boolean).join(' · '), 'muted');
      if (flow === target) link.setAttribute('aria-current', 'true');
      const evidence = make('details', null, 'evidence');
      evidence.append(make('summary', pair.refs.length + ' source lines'), make('p', refs(pair)));
      section.append(box('pair', link, copyButton(pair.id), caption, evidence));
    }
    area.append(section);
  }
}
