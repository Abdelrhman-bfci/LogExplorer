'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { mergeFiles, analyzeFiles } = require('./analyze');
const { data, context, restore, elapsed, diffLines } = require('./comparison');
const { askCursor } = require('./cursor-agent');
const { createFixes } = require('./issue-fixes');

function log(worker, id, end, status) {
  const h = ms => '[12/17/26 13:46:52:' + ms + ' GMT+02:00] default task-' + worker + '  Service INFO ';
  const ids = ', Request UID: r' + id + ', Async UID: ' + id;
  return [
    h('010') + 'Message received by Gateway:', 'Request Message Business Info: Msg Code: PayRq' + ids,
    h('012') + 'configuration RetryLimit=' + worker,
    h(end) + 'Response sent by Gateway', 'Response Message Business Info: Msg Code: PayRs' + ids + ', Status code: (' + status + ')'
  ].join('\n');
}
test('merging two same-named files keeps both invocations, source lines and original files', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowline-compare-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const paths = ['one', 'two'].map(n => path.join(dir, n, 'gateway.log'));
  const logs = [log(12, 'id-one', '050', '200'), log(16, 'id-two', '075', '500')];
  for (const [i, file] of paths.entries()) {
    await fs.mkdir(path.dirname(file));
    await fs.writeFile(file, logs[i]);
  }
  const first = await analyzeFiles([paths[0]]);
  const merged = mergeFiles([paths[0]], paths);
  assert.deepEqual(merged, paths);
  const { data: { flows, files }, readLog } = await analyzeFiles(merged);
  assert.deepEqual(files, ['gateway.log', 'gateway.log (2)']);
  assert.equal(flows.length, 2);
  const a = restore(first.data.flows[0], flows);
  const b = flows.find(f => f !== a);
  assert.equal(a.id, 'id-one');
  assert.equal(await readLog(0, flows.indexOf(a)), logs[0]);
  assert.equal(await readLog(1, flows.indexOf(b)), logs[1]);
  assert.equal(await readLog(1, flows.indexOf(a)), null);
  const report = data(a, b);
  assert.equal(report.calls.length, 1);
  assert.equal(report.calls[0].change, 'Changed');
  assert.equal(elapsed(b.duration, a.duration), 25);
  assert.equal(report.events[0].change, 'Same');
  assert.equal(report.settings[0].change, 'Changed');
  assert.equal(report.issues[0].change, 'Only B');
  assert.equal(elapsed(null, 10), null);
});
test('match repeated calls by occurrence and route even when IDs change', () => {
  const call = (service, duration) => ({ caller: 'Gateway', service, duration, messages: [{code:'PayRq', kind:'request'}] });
  const f = (...integrations) => ({ integrations, events: [], issues: [] });
  const rows = data(f(call('A', 2), call('A', 3), call('B', 4)), f(call('A', 2), call('C', 5), call('A', 6))).calls;
  assert.deepEqual(rows.map(r => r.change), ['Same', 'Changed', 'Only A', 'Only B']);
  assert.equal(rows[1].b.duration, 6);
  assert.equal(rows[1].j, 2);
});
test('restoring a repeated UID requires its original worker and evidence line', () => {
  const flow = (thread, line) => ({ id:'shared', thread, events:[{ refs:[{ source:'a.log', line }] }] });
  const a = flow('task-2', 50);
  const b = flow('task-1', 50);
  assert.equal(restore(a, [b, flow('task-2', 10)]), undefined);
  assert.equal(restore(a, [b, a]), a);
});
test('payload diff distinguishes added and changed lines without losing either document', () => {
  const lines = diffLines('first\nabc\nlast', 'first\nextra\nabc\nlast');
  assert.deepEqual(lines, [['first','first'], [null,'extra'], ['abc','abc'], ['last','last']]);
  assert.deepEqual(diffLines('a\n1\nb','a\n2\nb')[1], ['1','2']);
  const long = 'a\n'.repeat(1200);
  const result = diffLines(long, long.replaceAll('a','b'));
  assert.equal(result.map(r => r[0]).join('\n'), long);
  assert.equal(result.map(r => r[1]).join('\n'), long.replaceAll('a','b'));
});
test('default chat context limits fields and omits UIDs, paths, raw values and credentials', () => {
  const call = { caller: 'Gateway', service: 'Wallet', status: '500', duration: 12,
    receiver:'private', clientUrl:'https://private', statusMessage:'private', messages:[{code:'PayRq',payload:{raw:'private'}}] };
  const flow = { id: 'private', thread:'private', traceId:'private', code:'PayRs', state:'error', integrations:[call],
    issues:[{ code:'TimeoutException', site:'Payment.java:23', exceptionId:'private', statusMessage:'private' }],
    events:[{kind:'config', name:'RetryLimit', value:'private'}] };
  const text = context(flow, flow);
  assert.match(text,/Flow A/);
  assert.match(text,/Flow B/);
  assert.match(text,/Wallet.*12 ms/);
  assert.match(text,/Payment.java:23/);
  assert.doesNotMatch(text,/private|https/);
});
test('chat uses an empty virtual workspace with zero tools and disposes the temporary store', async () => {
  const { tempFs, JsonlLocalAgentStore } = require('@cursor/sdk');
  let cwd, closed = false;
  const Agent = { async create(opts) {
    cwd = opts.local.cwd;
    assert.deepEqual(opts.tools, []);
    assert.deepEqual(opts.local.settingSources, []);
    const files = [];
    for await (const part of opts.local.fs.list('/')) files.push(part);
    assert.equal(files.length, 0);
    return { close() { closed = true; }, async send(prompt) {
      assert.match(prompt,/first answer/);
      assert.doesNotMatch(prompt,/secret-key/);
      return { wait: async () => ({status:'finished', result:'second answer'}) };
    } };
  } };
  const result = await askCursor({ apiKey:'secret-key', model:'unit', history:[{question:'Before?',answer:'first answer'}],
    question:'Now?', context:'Evidence',signal:new AbortController().signal }, { Agent, tempFs, JsonlLocalAgentStore });
  assert.equal(result, 'second answer');
  assert.equal(closed, true);
  await assert.rejects(fs.access(cwd));
});
test('chat does not need a repository and neither cancellation nor invalid input starts a solve', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowline-chat-config-'));
  t.after(() => fs.rm(dir, { recursive:true, force:true }));
  const provider = { async askCursor({ model, apiKey, history, question, signal }) {
    assert.equal(model, 'unit');
    assert.equal(apiKey, 'chat-key');
    assert.deepEqual(history, []);
    if (question === 'stop') {
      fixes.cancel('solve');
      assert.equal(signal.aborted, false);
      fixes.cancel('chat');
      signal.throwIfAborted();
    }
    return 'reply';
  } };
  const fixes = createFixes({directory:dir, storage:{isAsyncEncryptionAvailable: async()=>false}, envKey:'', provider});
  const chat = (question,history) => fixes.execute('chat',{question, history, context:'hello'});
  await assert.rejects(chat('Hello'), /API key/);
  await fixes.execute('save',{apiKey:'chat-key',model:'unit',remember:false});
  assert.equal(await chat('Hello'), 'reply');
  await assert.rejects(chat('stop'),/cancelled/);
  await assert.rejects(chat('a'.repeat(3001)),/length/);
  await assert.rejects(chat('ok',Array(5).fill({question:'a',answer:'b'})),/length/);
  await assert.rejects(fixes.execute('prepare'),/repository/);
  assert.doesNotMatch(await fs.readFile(path.join(dir,'cursor-settings.json'),'utf8'),/chat-key|Hello|reply/);
});

test('a body-only change can be filtered without exposing the body to the flow index', () => {
  const { indexBodies } = require('./payloads');
  const make = raw => ({ start:100, integrations:[], issues:[], events:[
    { kind:'request', time:101, code:'PayRq', caller:'Client', service:'Gateway', payload:{format:'JSON',raw} }
  ] });
  const flows = [make('{"private":1}'), make('{"private":2}'), make('{"private":1}')];
  const bodies = indexBodies(flows);
  assert.equal(bodies.size, 2);
  assert.equal(data(flows[0],flows[1]).events[0].change, 'Changed');
  assert.equal(data(flows[0],flows[2]).events[0].change, 'Same');
  assert.doesNotMatch(JSON.stringify(flows),/private/);
});

test('original diff preserves source numbers, whitespace, blank lines and interleaved gaps', () => {
  const { originalLines, originalDiff } = require('./comparison');
  const a = originalLines('  first\r\n\r\n\tlast\r\n', [2, 5, 9]);
  const b = originalLines('  first\n\nextra\n\tlast', [7, 8, 10, 11]);
  const rows = originalDiff(a, b);
  assert.deepEqual(rows.map(r => [r.a?.line, r.b?.line]), [[2,7], [5,8], [undefined,10], [9,11]]);
  assert.deepEqual(rows.filter(r => r.different).map(r => r.b.text), ['extra']);
  assert.equal(rows[3].a.text, '\tlast');
  assert.throws(() => originalLines('bad', [1,2]), /line count/);
});
test('align metadata-only changes while retaining failed responses and original values', () => {
  const { originalLines, originalDiff, inlineDiff } = require('./comparison');
  const a = originalLines(log(12,'a', '050', '200'), [1,2,3,4,5], 'default task-12');
  const b = originalLines(log(16,'b', '250', '500'), [7,8,9,10,11], 'default task-16');
  const rows = originalDiff(a,b);
  assert.ok(rows.every(r => r.different));
  assert.deepEqual(rows.filter(r => !r.metadataOnly).map(r => r.a.line), [3,5]);
  const x = 'Amount=12 <code>200</code>';
  const y = 'Amount=54 <code>500</code>';
  const [left, right] = inlineDiff(x, y);
  assert.equal(left.join(''), x);
  assert.equal(right.join(''), y);
  assert.deepEqual(left.filter((_, i) => i%2), ['12','200']);
  assert.deepEqual(right.filter((_, i) => i%2), ['54','500']);
  const large = 'x'.repeat(17000);
  assert.deepEqual(inlineDiff(large+'abc',large+'bc')[0], [large,'a','bc']);
});
test('long logs realign after additions and deletions', () => {
  const a = Array.from({length: 4500},(_,i) => 'line '+i);
  const b = a.slice();
  b.splice(4100,1);
  b.splice(15,0,'extra');
  assert.deepEqual(diffLines(a.join('\n'), b.join('\n')).filter(([x,y]) => x !== y), [[null,'extra'],['line 4100',null]]);
});
test('the model picker retrieves account names and persists only the chosen ID across restarts', async t => {
  const { listModels } = require('./cursor-agent');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'flowline-models-'));
  t.after(() => fs.rm(directory, {recursive:true,force:true}));
  const Cursor = { models: { list: async ({apiKey}) => {
    assert.equal(apiKey, 'temp-secret');
    return [{ id:'first', displayName:'First model', description:'private' }, {id:'second'}];
  } } };
  const start = () => createFixes({directory,storage:{isAsyncEncryptionAvailable:async()=>false},
    provider:{listModels:key=>listModels(key,{Cursor})},envKey:'temp-secret'});
  const first = start();
  assert.deepEqual(await first.execute('models'), [{id:'first', displayName:'First model'}, {id:'second', displayName:'second'}]);
  await first.execute('setModel', {model:'first'});
  await assert.rejects(first.execute('setModel', {}), /model ID/);
  await assert.rejects(first.execute('setModel', {model:'bad model'}), /model ID/);
  await assert.rejects(first.execute('setModel', {model:'second',id:'expired'}), /preview expired/);
  assert.equal((await start().execute('chatConfig')).model,'first');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory,'cursor-settings.json'))),{model:'first'});
});

test('compare logic without highlighting changing thread, trace, elapsed time or UID on the same line', () => {
  const { originalLines, originalDiff, inlineDiff } = require('./comparison');
  const row = (n, action) => originalLines([
    '[12/17/26 13:46:52:0'+n+' GMT+02:00] default task-'+n+'  [trace_id=t'+n+' span_id=s'+n+'] RoutingTask INFO route='+action+' took '+n+' ms',
    '<RqUID>'+n+'</RqUID><Timeout>'+n+'</Timeout>',
    '{"AsyncRqUID":"a'+n+'","traceId":"t'+n+'","thread":"worker '+n+'","timestamp":"today-'+n+'","status":'+n+'}'
  ].join('\n'));
  const pairs = originalDiff(row(12,'pay'), row(54,'retry'));
  for (const [i,{a,b,metadataOnly}] of pairs.entries()) {
    assert.equal(metadataOnly, false);
    const parts = inlineDiff(a.text,b.text,a,b);
    assert.equal(parts[0].join(''),a.text);
    assert.equal(parts[1].join(''),b.text);
    assert.deepEqual(parts.map(tokens => tokens.filter((_,j) => j%2)), i ? [['12'],['54']] : [['pay'],['retry']]);
  }
  assert.equal(originalDiff(row(12,'pay'),row(54,'pay'))[0].metadataOnly,true);
});
test('inserted logic adjacent to a changed setting does not shift the changed value', () => {
  const { originalLines, originalDiff } = require('./comparison');
  const rows = originalDiff(originalLines('Start\nRetryLimit=3\nEnd'), originalLines('Start\nApply fallback\nRetryLimit=5\nEnd'));
  assert.equal(rows[1].a, null);
  assert.equal(rows[1].b.text, 'Apply fallback');
  assert.equal(rows[2].a.text, 'RetryLimit=3');
  assert.equal(rows[2].b.text, 'RetryLimit=5');
  assert.ok(!rows[2].metadataOnly);
});
test('values and logic distinguish a business value change from a measured time or payload identity', () => {
  const { indexBodies } = require('./payloads');
  const make = (id,amount) => {
    const e = { kind:'request', time:id, code:'PayRq', caller:'Client', service:'Gateway',
      payload: { format:'XML', raw:'<RqUID>'+id+'</RqUID><Amount>'+amount+'</Amount>' } };
    return {start:0,issues:[],integrations:[{duration:id, messages:[e]}],events:[e]};
  };
  const flows = [make(12,25),make(54,25),make(62,500)];
  indexBodies(flows);
  for (const key of ['events','calls']) {
    assert.equal(data(flows[0],flows[1],true)[key][0].change,'Same');
    assert.equal(data(flows[0],flows[2],true)[key][0].change,'Changed');
    assert.equal(data(flows[0],flows[1],false)[key][0].change,'Changed');
  }
});

test('JBoss task and timestamp changes leave matching decisions unmarked and highlight only BTC', () => {
  const { originalLines, originalDiff, inlineDiff } = require('./comparison');
  const record = (time, task, btc) => {
    const header = '[12/17/26 13:48:' + time + ' GMT+02:00] default task-' + task;
    return originalLines([
      header + 'CoreBankingService FINE isBillTypeAcctTypeEnablePromo configuration Enable Promo: false',
      header + 'CompositeNode FINE CompositeNode execute Executing Task DebitCustomerAccountTask',
      header + 'BankChannelSOFService FINE Source Retrieve for BTC: ' + btc + ' and AccountType: SDA',
      header + 'CoreBankingService FINE debitRequest Return Dummy Debit Based on Rule : true'
    ].join('\n'), null, 'default task-99');
  };
  const rows = originalDiff(record('32:896','49  ','41037'), record('29:800','37 ','41038'));
  assert.deepEqual(rows.filter(r => !r.metadataOnly).map(r => r.a.line), [3]);
  const {a,b} = rows[2];
  const parts = inlineDiff(a.text,b.text,a,b);
  assert.deepEqual(parts.map(words => words.filter((_,j) => j%2)), [['41037'],['41038']]);
  assert.equal(parts[0].join(''), a.text);
  assert.equal(parts[1].join(''), b.text);
  const added = inlineDiff('',b.text,null,b)[1];
  assert.doesNotMatch(added.filter((_,j) => j%2).join(''), /GMT|task-37/);
  assert.equal(added.join(''), b.text);
});

test('XML comparison maps formatted lines to interleaved sources and preserves malformed XML and blank lines', () => {
  const { originalView } = require('./comparison');
  const { formatLogXml } = require('./log-xml');
  const source = { text:'before\r\nbody: <a>\r\n<k/>\r\n</a>\r\n<bad></wrong>\r\n\r\n', numbers:[1,4,5,6,10,12] };
  const format = raw => formatLogXml(raw, null, (xml, rows) => {
    rows.push(0,1,2);
    return '<a>\n  <k/>\n</a>';
  });
  const {lines, count, skipped} = originalView(source, format);
  assert.equal(count, 1);
  assert.equal(skipped, 1);
  assert.deepEqual(lines.map(l=>l.line), [1,4,4,5,6,10,12]);
  assert.deepEqual(lines.map(l=>l.text), ['before','body: ','<a>','  <k/>','</a>','<bad></wrong>','']);
  assert.deepEqual(originalView(source).lines.map(l=>l.line), source.numbers);
  const noXml = { text:'Only text\n<broken>', numbers:[8,13] };
  assert.deepEqual(originalView(noXml, format).lines, originalView(noXml).lines);
});

test('large payloads leave common data and task metadata between changed values unmarked', () => {
  const { originalLines, inlineDiff } = require('./comparison');
  const middle = '<Value>same</Value>'.repeat(1500);
  const makeLine = (task, route, status) => originalLines(
    '<Action>' + route + '</Action>' + middle + '<TaskId>' + task + '</TaskId><Status>' + status + '</Status>'
  )[0];
  const a = makeLine(49, 'debit', 200), b = makeLine(37, 'skip', 500);
  const diff = inlineDiff(a.text,b.text,a,b);
  assert.deepEqual(diff.map(tokens => tokens.filter((_,j) => j%2)), [['debit','200'],['skip','500']]);
  assert.deepEqual(diff.map(parts=>parts.join('')), [a.text,b.text]);
  const inserted = inlineDiff('',b.text,null,b)[1];
  assert.equal(inserted.join(''),b.text);
  assert.doesNotMatch(inserted.filter((_,j)=>j%2).join(''),/37/);
});
