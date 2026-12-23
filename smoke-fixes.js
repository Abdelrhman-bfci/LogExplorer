'use strict';
// Exercise the real Electron bridge and local Git flow without a Cursor account,
// the user's SDK settings, a live remote, or any imported log files.
const { app, dialog } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'flowline-ui-'));
app.setPath('userData', temp);
delete process.env.CURSOR_API_KEY;
const repo = path.join(temp, 'ejb-gateway');
fs.mkdirSync(repo);
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
git('init', '-b', 'main');
git('config', 'user.email', 'test@example.invalid');
git('config', 'user.name', 'Flowline test');
git('config', 'commit.gpgsign', 'false');
git('config', 'core.hooksPath', path.join(temp, 'no-hooks'));
git('config', 'core.autocrlf', 'false');
git('init', '--bare', '-b', 'main', path.join(temp, 'origin.git'));
git('remote', 'add', 'origin', path.join(temp, 'origin.git'));
fs.writeFileSync(path.join(repo, 'MessageProcessor.java'), 'class MessageProcessor {\n    String normalize(String id) {\n        return id.trim();\n    }\n}\n');
fs.writeFileSync(path.join(repo, 'Internal.java'), 'class Internal {}\n');
git('add', 'MessageProcessor.java', 'Internal.java');
git('commit', '-m', 'Initial');
dialog.showOpenDialog = async () => ({ filePaths: [repo] });
const adapter = require('./cursor-agent');
adapter.listModels = async () => [{ id:'composer-2.5', displayName:'Composer' }, { id:'test-fix', displayName:'Test fix model' }];
let release;
adapter.solveWithCursor = async ({ context, original, apiKey, model }) => {
  assert.equal(model, 'test-fix');
  assert.ok(context.includes('ServiceUnavailableException') && context.includes('MessageProcessor.java:84') && context.includes('GatewayFacade'));
  assert.ok(!context.includes('UID') && !context.includes('https') && !context.includes('amount') && !context.includes('example-key'));
  assert.equal(apiKey, 'example-key');
  assert.deepEqual([...original.keys()], ['MessageProcessor.java']);
  await new Promise(resolve => { release = resolve; });
  const updated = original.get('MessageProcessor.java').replace('return id.trim();', 'return id == null ? "" : id.trim();');
  return { changes: new Map([['MessageProcessor.java', updated]]),
    summary: 'Sample proposal for review. Check the message identifier before trimming it. Test both missing and blank identifiers.' };
};
function finish(code) {
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(path.join(temp, 'origin.git'), { recursive: true, force: true });
  fs.rmSync(path.join(temp, 'cursor-settings.json'), { force: true });
  try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* Electron may still hold its cache open on Windows. */ }
  app.exit(code);
}
const timer = setTimeout(() => { console.error('Issue UI test timed out'); finish(1); }, 30000);
app.on('browser-window-created', (_e, win) => {
  win.hide();
  win.setContentSize(1280, 880);
  const web = win.webContents;
  web.setBackgroundThrottling(false);
  const js = code => web.executeJavaScript(code);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function waitFor(expression) {
    for (let i = 0; i < 130; i++) {
      if (await js(expression)) return;
      await delay(40);
    }
    throw new Error('Missing ' + expression + ' / ' + await js('one("#drawer")?.innerText?.slice(-400)'));
  }
  async function capture(name) {
    if (!process.env.FLOWLINE_TEST_PREVIEWS) return;
    await js('document.getAnimations().forEach(animation => animation.finish())');
    await delay(350);
    const page = await web.capturePage();
    fs.writeFileSync(path.join(process.env.FLOWLINE_TEST_PREVIEWS, name + '.png'), page.resize({ width: 1280 }).toPNG());
  }
  web.once('did-finish-load', async () => {
    try {
      await js(`window.one = s => document.querySelector(s);
        window.press = s => one(s).click();
        press('#filters .error');
        press('.tabs button:nth-child(4)');
        const firstException = selected.issues.findIndex(e => e.kind === 'exception');
        document.querySelectorAll('.solve-issue')[firstException].click();`);
      await waitFor('!!one("#fix-api-key")');
      await js(`const remember = one('.fix-group input[type="checkbox"]');
        if (remember) {
          if (!remember.checked) throw new Error('Remember key should default on when encryption is available');
          remember.click();
        }`);
      await js('press(".fix-group .text-btn")');
      await waitFor('!!one(".fix-repo")');
      await js("one('#fix-api-key').value = 'example-key'; press('#fix-model')");
      await waitFor('one("#cursor-models").children.length === 2');
      await js("press('.model-option')");
      await capture('cursor-settings');
      await js('press(".fix-footer .primary")');
      await waitFor('!!one("#fix-issue-context")');
      await js("press('.model-trigger')");
      await waitFor('one("#cursor-models").children.length === 2');
      await js("press('.model-option:last-child')");
      await waitFor('one(".model-trigger").textContent.includes("Test fix model")');
      await js('press(".fix-files summary")');
      await waitFor('!!one(".fix-paths input")');
      await js(`press('.fix-paths input[aria-label="Internal.java"]');
        press('.fix-files summary');
        press('.fix-field .segments button:last-child');`);
      assert.equal(await js('one("#fix-fix-branch").value'), 'main');
      await js(`press('.fix-field .segments button:first-child');
        one('#fix-fix-branch').value = "codex/fix-message-processor";
        one('#fix-fix-branch').dispatchEvent(new Event('input'));`);
      await capture('solve');
      await js('press(".fix-footer .primary"); one("#drawer").close()');
      for (let i = 0; !release && i < 100; i++) await delay(35);
      if (!release) throw new Error('Cursor adapter did not run');
      release();
      await waitFor('one("#cursor-settings").innerText.includes("Review fix")');
      await js('press("#cursor-settings")');
      await waitFor('!!one(".fix-diff .add")');
      assert.equal(await js('one(".fix-footer .primary").disabled'), true);
      assert.equal(git('status', '--porcelain'), '');
      await capture('review');
      await js('one("#drawer").close(); press("#theme"); press("#cursor-settings")');
      await capture('review-dark');
      await js('one("#drawer").close(); press("#theme"); press("#cursor-settings")');
      await js('press(".fix-check input"); press(".fix-footer .primary")');
      await waitFor('!!one(".fix-footer .primary") && one(".fix-footer .primary").innerText.includes("Push to origin/codex/fix-message-processor")');
      assert.equal(git('ls-remote', '--heads', 'origin'), '');
      assert.equal(git('branch', '--show-current'), 'codex/fix-message-processor');
      await capture('push');
      await js('press(".fix-footer .primary")');
      await waitFor('one("#drawer-title")?.innerText === "Pushed"');
      assert.equal(git('ls-remote', '--heads', 'origin'), git('rev-parse', 'HEAD') + '\trefs/heads/codex/fix-message-processor');
      await js('press(".fix-footer button")');
      await waitFor('!one("#drawer").open && !one(".solve-issue").disabled');
      console.log('Issue fix smoke test passed');
      clearTimeout(timer);
      finish(0);
    } catch (error) { console.error(error); finish(1); }
  });
});
require('./main');
