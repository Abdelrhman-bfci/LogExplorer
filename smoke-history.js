'use strict';

// Start Electron twice with the same disposable profile and synthetic logs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowline-recent-'));
  const log = name => [
    '[12/17/26 13:46:52:001 GMT+02:00] default task-37  Service INFO Message received by Gateway:',
    'Request Message Business Info: Msg Code: ' + name + 'Rq, Request UID: root, Async UID: root',
    '[12/17/26 13:46:52:051 GMT+02:00] default task-37  Service INFO Response sent by Gateway',
    'Response Message Business Info: Msg Code: ' + name + 'Rs, Request UID: root, Async UID: root, Status code: (200)'
  ].join('\n');
  const start = stage => require('node:child_process').execFileSync(require('electron'),
    [__filename, dir, stage], { stdio: 'inherit', timeout: 30000 });
  try {
    fs.writeFileSync(path.join(dir, 'gateway.log'), log('Payment'));
    fs.writeFileSync(path.join(dir, 'wallet.log'), 'Synthetic diagnostic');
    fs.writeFileSync(path.join(dir, 'billing.log'), log('Billing'));
    start('first');
    const data = fs.readFileSync(path.join(dir, 'recent-logs.json'), 'utf8');
    assert.doesNotMatch(data, /Payment|Billing|root|diagnostic/);
    assert.equal(JSON.parse(data).entries.length, 2);
    fs.writeFileSync(path.join(dir, 'gateway.log'), log('Customer'));
    fs.unlinkSync(path.join(dir, 'billing.log'));
    start('second');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'recent-logs.json'))).entries.length, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'gateway.log'), 'utf8'), log('Customer'));
    console.log('History restart smoke test passed');
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }); }
}

function launch() {
  const { app, dialog } = require('electron');
  const [, , dir, stage] = process.argv;
  app.setPath('userData', dir);
  const selections = [['billing.log'], ['gateway.log', 'wallet.log']];
  dialog.showOpenDialog = async () => ({ filePaths: selections.shift().map(name => path.join(dir, name)) });
  app.on('browser-window-created', (_, win) => {
    win.hide();
    win.setContentSize(1300, 830);
    const web = win.webContents;
    web.setBackgroundThrottling(false);
    const js = code => web.executeJavaScript(code);
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    async function until(condition) {
      for (let i = 0; i < 120; i++) {
        if (await js(condition)) return;
        await wait(40);
      }
      throw new Error('Timed out waiting for ' + condition);
    }
    web.once('did-finish-load', async () => {
      try {
        await js('window.one = s => document.querySelector(s); window.press = s => one(s).click(); void 0');
        await until('!one("#open").disabled');
        if (stage === 'first') {
          assert.equal(await js('session.sample'), true);
          await js('press("#open")');
          await until('!one("#open").disabled && selected?.code === "BillingRs"');
          await js('press("#open")');
          await until('!one("#open").disabled && selected?.code === "PaymentRs"');
          await js(`one('#sort').value = 'slowest'; one('#sort').dispatchEvent(new Event('change'));
            press('.panel-head .segments button:nth-child(2)'); press('#history')`);
          await until('document.querySelectorAll(".history-entry").length === 2 && !one(".history-panel").inert');
          await js('press("#restore-logs")');
          await until('one("#restore-logs").ariaChecked === "true"');
          if (process.env.FLOWLINE_TEST_PREVIEWS) {
            await web.capturePage();
            await js('document.getAnimations().forEach(animation => animation.finish())');
            await wait(350);
            const screen = await web.capturePage();
            fs.writeFileSync(path.join(process.env.FLOWLINE_TEST_PREVIEWS, 'history.png'), screen.resize({ width: 1300 }).toPNG());
          }
          await js('one(".reopen-log").click()');
          await until('!one("#drawer").open && !one("#open").disabled');
          web.session.flushStorageData();
        } else {
          assert.equal(await js('selected?.code'), 'CustomerRs');
          assert.equal(await js('one("#sort").value'), 'slowest');
          assert.ok(await js('!!one(".timeline")'));
          assert.equal(await js('session.files.length'), 2);
          await js('press("#history")');
          await until('!!one(".reopen-log") && !one(".history-panel").inert');
          await js(`const query = one('.history-tools input');
            query.value = 'BILL'; query.dispatchEvent(new Event('input')); press('.reopen-log')`);
          await until('one(".history-status").innerText.includes("missing")');
          assert.equal(await js('selected.code'), 'CustomerRs');
          await js('press(".history-entry .icon-btn")');
          await until('!!one(".history-list .empty")');
          await js('press(".clear-history"); press(".clear-history")');
          await until('one(".clear-history").disabled');
          assert.equal(await js('selected.code'), 'CustomerRs');
        }
        app.quit();
      } catch (error) { console.error(error); app.exit(1); }
    });
  });
  require('./main');
}
if (process.versions.electron) launch();
else run();
