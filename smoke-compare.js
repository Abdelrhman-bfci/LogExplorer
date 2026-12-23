'use strict';

// Exercise the native multi-file picker, isolated renderer and chat IPC with
// synthetic files and an offline provider. Never load a developer's settings.
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'flowline-comparison-'));
app.setPath('userData', temp);
delete process.env.CURSOR_API_KEY;
const logs = [12, 54].map((worker, index) => {
  const folder = path.join(temp, String(worker));
  fs.mkdirSync(folder);
  const file = path.join(folder, 'gateway.log');
  const header = ms => '[12/17/26 13:46:52:' + ms + ' GMT+02:00] default task-' + worker + '  Service INFO ';
  const uid = ', Request UID: request-' + worker + ', Async UID: async-' + worker;
  fs.writeFileSync(file, [
    header(index ? '050' : '010') + 'Message received by Gateway:',
    'Request Message Business Info: Msg Code: PaymentRq' + uid,
    '<Payment><Amount>' + worker + '</Amount><Currency>EGP</Currency></Payment>',
    header('060') + 'configuration RetryLimit=' + worker,
    ...(index ? [header('070') + 'Checking fallback route'] : []),
    header(index ? '800' : '250') + 'Response sent by Gateway',
    'Response Message Business Info: Msg Code: PaymentRs' + uid + ', Status code: ' + (index ? '(500) Failed' : '(200) OK'),
    '{"private":"hidden","code":' + (index ? 500 : 200) + '}'
  ].join('\n'));
  return file;
});
const picks = [[logs[0]], null, [logs[0]], logs];
dialog.showOpenDialog = async () => {
  const choice = picks.shift();
  return { canceled: !choice, filePaths: choice || [] };
};
const conversations = [];
require('./cursor-agent').listModels = async key => {
  assert.equal(key, 'offline-key');
  return [{id:'composer-2.5', displayName:'Composer 2.5'}, {id:'test-chat', displayName:'Test chat model'}];
};
require('./cursor-agent').askCursor = async opts => {
  conversations.push(opts);
  if (opts.question === 'Stop me') await new Promise(resolve => opts.signal.addEventListener('abort', resolve, {once:true}));
  return 'Flow B took 750 ms and returned status 500. Flow A took 240 ms and returned 200.';
};
function finish(code) {
  try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* Electron may still hold its cache open. */ }
  app.exit(code);
}
const timeout = setTimeout(() => finish(1), 35000);
app.on('browser-window-created', (_, win) => {
  win.hide();
  win.setContentSize(1340, 890);
  const web = win.webContents;
  web.setBackgroundThrottling(false);
  const js = s => web.executeJavaScript(s);
  const click = selector => js('press(' + JSON.stringify(selector) + ')');
  const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
  async function until(condition) {
    for (let step = 0; step < 140; step++) {
      if (await js(condition)) return;
      await wait(35);
    }
    throw new Error(condition + ' not reached. ' + await js('one("dialog[open]")?.innerText?.slice(-300)'));
  }
  async function capture(name) {
    if (!process.env.FLOWLINE_TEST_PREVIEWS) return;
    await js('document.getAnimations().forEach(a=>a.finish())');
    await wait(350);
    const image = await web.capturePage();
    fs.writeFileSync(path.join(process.env.FLOWLINE_TEST_PREVIEWS, name+'.png'), image.resize({width:win.getContentSize()[0]}).toPNG());
  }
  web.once('did-finish-load', async () => {
    try {
      await js('window.one=s=>document.querySelector(s); window.press=s=>one(s).click(); window.type=(s,t)=>{one(s).value=t;one(s).dispatchEvent(new Event("input"))}; void 0');
      await until('!one("#open").disabled');
      await capture('overview');
      await click('.flow-actions .compare-trigger');
      await capture('picker');
      await click('.compare-option');
      await capture('compare');
      assert.equal(await js('Array.from(document.querySelectorAll(".compare-delta")).every(row=>row.textContent==="Same")'), true);
      await click('.compare-summary .segments button:last-child');
      await click('.compare-tabs button:last-child');
      await until('!!one(".original-row")');
      assert.equal(await js('document.querySelectorAll(".original-row.different").length'), 0);
      await click('.original-mode button:last-child');
      assert.equal(await js('document.querySelectorAll(".original-row mark").length'), 0);
      assert.match(await js('one(".xml-status").textContent'), /XML formatted/);
      await click('.original-mode button:first-child');
      await click('.compare-tabs button:nth-child(2)');
      await click('.compare-summary .segments button:first-child');
      await click('.compare-event summary');
      await until('!!one(".compare-code")');
      await capture('payload');
      await js('one("#comparison").close()');
      await click('#open');
      await until('selected?.id==="async-12" && !one("#open").disabled');
      await click('.flow-actions .compare-trigger');
      const add = '.compare-head .compare-trigger';
      await click(add);
      await until('!one("#open").disabled');
      assert.equal(await js('session.files.length'), 1);
      await click(add);
      await until('one("#comparison .add-log-error").textContent.includes("already")');
      await click(add);
      await until('session.files.length===2 && !!one(".compare-option")');
      assert.equal(await js('selected.id'), 'async-12');
      assert.equal(await js('one(".compare-filters select").value'), 'new');
      assert.equal(await js('one(".compare-option").textContent.includes("gateway.log (2)")'), true);
      await js('type(".compare-filters input","async-54 task-54")');
      await click('.compare-option');
      assert.match(await js('one(".compare-summary").innerText'), /510 ms slower/);
      await click('.compare-tabs button:nth-child(3)');
      assert.match(await js('one(".compare-results").innerText'),/RetryLimit/);
      await click('.compare-tabs button:nth-child(4)');
      assert.match(await js('one(".compare-results").innerText'),/Only B/);
      await click('.compare-tabs button:nth-child(2)');
      await click('.compare-event summary');
      await until('!!one(".compare-code-line.different")');
      assert.match(await js('one(".compare-code-line.different").textContent'), /12.*54/);
      await click('.compare-event:last-child summary');
      await until('one(".compare-event:last-child .compare-code")?.textContent.includes("hidden")');
      await capture('merged');
      await click('.compare-tabs button:last-child');
      await until('!!one(".original-row.different")');
      assert.equal(await js('document.querySelectorAll(".original-row").length'), 8);
      assert.equal(await js('one(".original-gap").nextElementSibling.textContent.includes("fallback route")'), true);
      assert.equal(await js('one(".original-row:last-child .original-number").title'), 'gateway.log:7');
      assert.equal(await js('one(".original-row:last-child .original-cell:last-child .original-number").title'), 'gateway.log (2):8');
      assert.equal(await js('document.querySelectorAll(".original-row.different").length'), 5);
      const marks = await js('Array.from(document.querySelectorAll(".original-row mark"), m=>m.textContent)');
      assert.deepEqual(marks, ['12','54','12','54','Service INFO Checking fallback route','200','OK','500','Failed','200','500']);
      assert.equal(await js('new Set(Array.from(document.querySelectorAll(".original-cell"), c=>getComputedStyle(c).backgroundColor)).size'), 1);
      await click('.original-tools button[title="Expand log comparison"]');
      await click('.original-mode button:last-child');
      assert.match(await js('one(".xml-status").textContent'), /A 1 · B 1/);
      assert.equal(await js('document.querySelectorAll(".original-row").length'), 11);
      assert.equal(await js('document.querySelectorAll(".original-row.different").length'), 5);
      assert.deepEqual(await js('Array.from(document.querySelectorAll(".original-row:nth-child(4) code"), c=>c.textContent)'),
        ['  <Amount>12</Amount>', '  <Amount>54</Amount>']);
      assert.deepEqual(await js('Array.from(document.querySelectorAll(".original-row:nth-child(4) .original-number"), c=>c.title)'),
        ['gateway.log:3', 'gateway.log (2):3']);
      assert.equal(await js('one(".original-row:last-child .original-number").title'), 'gateway.log:7');
      await capture('original-xml');
      await click('.compare-summary input');
      assert.equal(await js('document.querySelectorAll(".original-row").length'), 5);
      await click('.original-mode button:first-child');
      assert.match(await js('one(".original-row code").textContent'), /<Payment><Amount>12<\/Amount>/);
      assert.equal(await js('one(".original-row mark").textContent'), '12');
      await click('.original-tools button[title="Next difference"]');
      assert.equal(await js('one(".original-row.current mark").textContent'), '12');
      await click('.original-mode button:last-child');
      assert.equal(await js('one(".original-row.current code").textContent'), '  <Amount>12</Amount>');
      await click('.original-mode button:first-child');
      assert.match(await js('one(".original-row.current code").textContent'), /<Payment><Amount>12<\/Amount>/);
      await capture('original-log');
      await click('.original-tools button[title="Previous difference"]');
      assert.equal(await js('one(".original-row.current mark").textContent'), '200');
      await click('.original-tools button[title="Restore log comparison"]');
      await click('.compare-summary input');
      await click('.compare-tabs button:first-child');
      await click('.compare-head .chat-trigger');
      await until('one(".chat-error")?.textContent.includes("API key")');
      await click('.chat-composer .primary');
      await until('!!one("#fix-api-key")');
      await js('type("#fix-api-key","offline-key"); const keep=one(".fix-check input"); if(keep?.checked)keep.click()');
      await click('#fix-model');
      await until('one("#cursor-models").children.length === 2');
      await click('.model-option:last-child');
      await until('one("#fix-model").textContent.includes("Test chat model")');
      await click('.fix-footer .primary');
      await until('!!one(".chat-prompts") && one(".chat-model")?.textContent.includes("test-chat")');
      await click('.chat-prompts button');
      assert.equal(conversations.length, 0);
      await click('.chat-model .model-trigger');
      await until('one("#cursor-models").children.length === 2');
      await capture('models');
      await js('type(".model-search input", "composer")');
      assert.equal(await js('one("#cursor-models").children.length'), 1);
      await click('.model-option');
      await until('one(".model-trigger").textContent.includes("Composer 2.5") && !one(".model-menu:popover-open")');
      await capture('chat');
      await click('.chat-composer .primary');
      await until('!!one(".from-cursor")');
      assert.match(conversations[0].context, /Flow B/);
      assert.doesNotMatch(conversations[0].context, /async-|task-|request-|hidden|gateway.log|offline-key/);
      assert.equal(conversations[0].apiKey,'offline-key');
      assert.equal(conversations[0].model,'composer-2.5');
      await js('type(".chat-composer textarea","What else?")');
      await click('.chat-composer .primary');
      await until('document.querySelectorAll(".from-cursor").length===2');
      assert.equal(conversations[1].history.length, 1);
      await js('type(".chat-composer textarea","Stop me")');
      await click('.chat-composer .primary');
      await until('!!one(".chat-wait")');
      await click('.chat-composer .spacer + button');
      await until('one(".chat-error").textContent.includes("cancelled")');
      await js('one("#drawer").close()');
      await click('.compare-pair > button');
      assert.match(await js('one(".compare-summary").innerText'), /510 ms faster/);
      await click('.compare-card.side-A .row:last-child .link');
      await until('!!one(".CodeMirror")');
      assert.equal(await js('selected.id'), 'async-54');
      assert.equal(await js('one(".CodeMirror").CodeMirror.getValue().includes("task-12")'), false);
      await click('.flow-actions .chat-trigger');
      await until('!!one(".chat-prompts")');
      assert.equal(await js('!!one(".from-cursor")'),false);
      assert.equal(JSON.parse(fs.readFileSync(path.join(temp,'recent-logs.json'))).entries[0].files.length, 2);
      assert.doesNotMatch(fs.readFileSync(path.join(temp,'cursor-settings.json'),'utf8'), /offline-key|What else/);
      clearTimeout(timeout);
      console.log('Comparison, merged files, original log diff, payloads and Cursor chat passed');
      finish(0);
    } catch (err) { console.error(err); finish(1); }
  });
});
require('./main');
