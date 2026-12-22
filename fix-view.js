'use strict';

// Only one proposal can own the review drawer. Closing it never applies a fix.
let activeFix;
const cursorButton = byId('cursor-settings');
const fixAction = (action, data) => window.logExplorer.issueFix(action, data);
// A build without the Cursor integration exposes no issueFix bridge. Remove the
// control instead of leaving a hidden button that would open an empty drawer.
if (window.logExplorer?.issueFix) {
  cursorButton.onclick = () => activeFix ? showFix(activeFix) : cursorSettings();
  // The log-files drawer repeats this beside the local-only note. It lives here
  // so a build without the integration carries neither the control nor the text.
  window.cursorPrivacyNote = 'Logs are parsed locally. Solving an issue shares the context you approve and selected source code with Cursor. Check for sensitive values before sharing or copying.';
} else {
  cursorButton.remove();
}

function fixPanel(title, subtitle, glyph) {
  const content = openDrawer(title, subtitle, glyph);
  content.classList.add('fix-panel');
  return content;
}
function fixInput(label, value = '', type = 'text') {
  const input = make('input');
  input.type = type;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.value = value;
  input.setAttribute('aria-label', label);
  return input;
}
function fixField(title, control, extra) {
  const label = make('label', title);
  label.htmlFor = control.id = 'fix-' + title.toLowerCase().replaceAll(' ', '-');
  const field = box('fix-field', box('row', label, box('spacer')), control);
  if (extra) field.firstChild.append(extra);
  return field;
}
function checkLine(control, label) {
  const el = make('label', null, 'fix-check');
  el.append(control, label);
  return el;
}
function fixNote(text, tone = 'blue', glyph = 'Info') {
  const el = box('fix-note ' + tone, icon(glyph), make('span', text));
  if (tone === 'error') el.setAttribute('role', 'alert');
  return el;
}
function fixError(content, error) {
  content.querySelector('.fix-alert')?.remove();
  const alert = fixNote(error.message, 'error', 'CircleAlert');
  alert.classList.add('fix-alert');
  const footer = content.querySelector('.fix-footer');
  if (footer) footer.before(alert);
  else content.append(alert);
  alert.scrollIntoView({ block: 'nearest' });
}
function fixFooter(...buttons) {
  return box('fix-footer', ...buttons);
}
function repoSummary(repo) {
  const badge = make('span', repo.dirty ? 'Local changes' : 'Clean', 'badge ' + (repo.dirty ? 'partial' : 'success'));
  return box('fix-repo', box('row', icon('FolderGit2'), make('strong', repo.root, 'grow'), badge),
    box('row', icon('GitBranch', 15), make('code', repo.branch), make('span', repo.head.slice(0, 8), 'mono muted')));
}
function fixProgress(stage) {
  const steps = box('fix-steps');
  ['Solve', 'Review', 'Push'].forEach((name, i) => {
    if (i) steps.append(box('spacer'));
    const step = box('row', i < stage ? icon('CircleCheck', 17) : make('span', String(i + 1)), name);
    if (i === stage) step.setAttribute('aria-current', 'step');
    if (i < stage) step.classList.add('complete');
    steps.append(step);
  });
  return steps;
}

async function cursorSettings(draft) {
  const content = fixPanel('Cursor settings', 'Repository, remote and model are saved on this device', 'Settings2');
  content.append(make('p', 'Reading settings…'));
  let settings;
  try { settings = await fixAction('config'); }
  catch (error) { content.replaceChildren(); return fixError(content, error); }
  if (!content.isConnected) return;
  const { model, keySource, canRemember, warning } = settings;
  let repo = settings.repo;
  const destination = make('select');
  const preview = box('fix-location');
  const choose = button('Choose folder', async () => {
    choose.disabled = true;
    try {
      const result = await fixAction('choose');
      if (result) {
        repo = result;
        renderRepo();
        content.querySelector('.fix-alert')?.remove();
      }
    } catch (error) { fixError(content, error); }
    finally { choose.disabled = false; }
  }, 'text-btn', 'FolderOpen');
  function renderRepo() {
    preview.replaceChildren(repo ? repoSummary(repo) : fixNote(warning || 'Choose the local repository that contains the affected EJB code.', 'blue', 'FolderGit2'));
    destination.replaceChildren();
    for (const { name, label } of repo?.remotes || []) destination.add(new Option(name + '  ·  ' + label, name));
    destination.add(new Option('Local commits only', ''));
    if (settings.remote === '' || repo?.remotes.some(r => r.name === settings.remote)) destination.value = settings.remote;
    else if (repo?.remotes.some(r => r.name === 'origin')) destination.value = 'origin';
    destination.disabled = !repo?.remotes.length;
    if (repo?.dirty) preview.append(make('p', 'Commit or stash local changes before solving.'));
  }
  renderRepo();
  const apiKey = fixInput('Cursor API key', '', 'password');
  apiKey.placeholder = keySource === 'Saved' ? 'Saved on this device · Leave blank to reuse' :
    keySource ? keySource + ' · Leave blank to reuse' : 'Enter a key or set CURSOR_API_KEY';
  const remember = fixInput('Remember key', '', 'checkbox');
  remember.checked = canRemember && settings.remember;
  const forget = button('Remove key', async () => {
    try { await fixAction('forget'); cursorSettings(draft); }
    catch (error) { fixError(content, error); }
  }, 'link');
  forget.hidden = !['Session', 'Saved'].includes(keySource);
  const modelId = fixInput('Cursor model', model);
  const options = make('datalist');
  options.id = 'cursor-models';
  modelId.setAttribute('list', options.id);
  const load = button('Test key & load models', async () => {
    load.disabled = true;
    try {
      const ids = await fixAction('models', { apiKey: apiKey.value });
      options.replaceChildren(...ids.map(id => new Option(id, id)));
      if (ids.length && !ids.includes(modelId.value)) modelId.value = ids[0];
      content.querySelector('.fix-alert')?.remove();
      load.replaceChildren(icon('Check', 14), ids.length + (ids.length === 1 ? ' model available' : ' models available'));
    } catch (error) { fixError(content, error); }
    finally { load.disabled = false; }
  }, 'link', 'RefreshCw');
  load.title = 'Contact Cursor to list models. No issue or project files are included.';
  const save = button(draft ? 'Save & continue' : 'Save settings', async () => {
    save.disabled = true;
    try {
      if (draft && !keySource && !apiKey.value.trim()) throw new Error('Add a Cursor API key to continue.');
      const saved = await fixAction('save', { apiKey: apiKey.value, remember: canRemember ? remember.checked : undefined, root: repo?.root,
        model: modelId.value.trim(), remote: destination.value });
      apiKey.value = '';
      if (!content.isConnected) return;
      if (draft) return prepareIssue(draft);
      byId('drawer').close();
      notice(saved.keySource === 'Session' ? 'Settings saved. The API key is available for this session only.' : 'Cursor settings saved on this device');
    } catch (error) { fixError(content, error); }
    finally { save.disabled = false; }
  }, 'primary', 'Check');
  content.replaceChildren(
    box('fix-group', box('row', icon('FolderGit2'), make('h3', 'Project'), box('spacer'), choose),
      preview, fixField('Push remote', destination),
      make('p', 'Choose a new branch or the checked-out branch for each fix. Git uses your existing credentials.')),
    box('fix-group', box('row', icon('KeyRound'), make('h3', 'Cursor API')),
      fixField('API key', apiKey, forget),
      canRemember ? checkLine(remember, 'Remember API key on this device using OS encryption') :
        make('p', 'Encrypted storage is unavailable. A new key lasts for this session.'),
      fixField('Model ID', modelId, load), options),
    fixNote('Log analysis stays local. Testing a key contacts Cursor. Solving shares the issue context and source files you approve. Cursor usage may be billed.', 'blue', 'ShieldCheck'),
    fixFooter(button('Cancel', () => byId('drawer').close(), 'text-btn'), box('spacer'), save));
}

// Build an editable evidence preview from the matching thread. Never include
// request identifiers, URLs, arbitrary exception messages or payload text.
async function issueContext(issue, flow, data) {
  const fields = [];
  const add = (name, value) => {
    if (value && /^[\w.$:() -]{1,180}$/.test(value)) fields.push(name + ' · ' + value);
  };
  add('Operation', flow.code);
  add('Service', issue.service);
  add(issue.kind === 'response' ? 'Failed response' : 'Exception', issue.code);
  add('Status code', issue.status);
  add('HTTP', issue.http);
  add('Site', issue.site);
  for (const cause of issue.causes || []) add('Caused by', cause);
  const ref = issue.refs?.[0];
  const file = flow.logRanges?.find(item => item.source === ref?.source);
  if (file) {
    try {
      const read = data.readLog || window.logExplorer.readLog;
      const text = await read(data.files.indexOf(file.source), flow.logIndex ?? data.flows.indexOf(flow));
      const steps = buildClassTrace(flow, file, text);
      const index = steps.findIndex(s => s.issues.includes(issue));
      if (index >= 0) {
        for (const step of steps.slice(Math.max(index - 2, 0), index + 1)) {
          if (flow.scope && step.thread !== issue.thread) continue;
          if (step.name) add('Class', [step.name, ...step.methods.slice(0, 3)].join('.'));
        }
        const record = steps[index].records.find(r => r.lines.some(l => l.line === ref.line));
        let frames = 0;
        for (const line of record?.lines || []) {
          const frame = /^\s*at ([\w.$]+\([\w$]+\.java:\d+\))/.exec(line.text);
          if (frame) add('At', frame[1]);
          if (frame && ++frames === 8) break;
        }
      }
    } catch { /* Structured issue evidence is still available if the log moved. */ }
  }
  return fields.join('\n');
}

function issueFixButton(issue, flow) {
  const open = async () => {
    if (activeFix) return showFix(activeFix);
    const content = fixPanel('Solve with Cursor', issue.code, 'WandSparkles');
    content.append(make('p', 'Preparing issue context…'));
    const draft = { issue, title: issue.code + ' · ' + time(issue.time), sample: session.sample,
      context: await issueContext(issue, flow, session) };
    if (content.isConnected) prepareIssue(draft);
  };
  const el = button('', open, 'text-btn solve-issue');
  el.fixIssue = issue;
  updateIssueButton(el);
  return el;
}
function updateIssueButton(el) {
  const same = activeFix && activeFix.issue === el.fixIssue;
  const label = same ? fixStatus(activeFix) : 'Solve with Cursor';
  el.replaceChildren(icon(same ? 'FileDiff' : 'WandSparkles', 15), label);
  el.disabled = !!activeFix && !same;
  el.title = el.disabled ? 'Finish the current fix in the top bar first' : label;
}
function fixStatus(job) {
  return { solving: 'Solving…', commit: 'Committing…', push: 'Pushing…', review: 'Review fix',
    failed: 'Retry fix', advice: 'View advice', committed: 'Local commit', pushed: 'Pushed' }[job.stage];
}
function trackFix(job) {
  activeFix = job;
  const label = job ? fixStatus(job) : 'Cursor';
  cursorButton.replaceChildren(icon(job ? 'FileDiff' : 'Settings2'), make('span', label));
  cursorButton.classList.toggle('current', !!job);
  cursorButton.title = job ? label + ' · ' + job.title : 'Cursor settings';
  cursorButton.setAttribute('aria-label', cursorButton.title);
  document.querySelectorAll('.solve-issue').forEach(updateIssueButton);
}
function sourcePicker(draft) {
  const paths = draft.preview.paths;
  const excluded = draft.excluded;
  const section = make('details', null, 'fix-files');
  const title = make('summary');
  title.title = 'Select or exclude committed source files';
  const filter = fixInput('Filter source files', '', 'search');
  filter.placeholder = 'Filter file paths';
  const items = box('fix-paths');
  const update = () => { title.textContent = (paths.length - excluded.size) + ' of ' + paths.length + (paths.length === 1 ? ' source file' : ' source files') + ' available to Cursor'; };
  const matching = () => paths.filter(p => p.toLowerCase().includes(filter.value.toLowerCase()));
  function toggle(include) {
    for (const path of matching()) include ? excluded.delete(path) : excluded.add(path);
    render();
  }
  function render() {
    update();
    const results = matching();
    items.replaceChildren();
    for (const path of results.slice(0, 100)) {
      const input = fixInput(path, '', 'checkbox');
      input.checked = !excluded.has(path);
      input.onchange = () => { input.checked ? excluded.delete(path) : excluded.add(path); update(); };
      items.append(checkLine(input, path));
    }
    if (results.length > 100) items.append(make('p', 'First 100 of ' + results.length + ' matches. Narrow the filter to see more.'));
    if (!results.length) items.append(make('p', 'No matching files.'));
  }
  filter.oninput = render;
  section.ontoggle = () => { if (section.open) render(); };
  update();
  section.append(title, box('row', filter, button('Include matches', () => toggle(true), 'link'),
    button('Exclude matches', () => toggle(false), 'link')), items);
  return section;
}

async function prepareIssue(draft) {
  const content = fixPanel('Solve with Cursor', draft.title, 'WandSparkles');
  content.append(make('p', 'Checking local Git repository…'));
  try {
    const config = await fixAction('config');
    if (!content.isConnected) return;
    if (!config.repo || !config.keySource) return cursorSettings(draft);
    const preview = await fixAction('prepare');
    if (!content.isConnected) return;
    const remote = preview.remotes.find(r => r.name === config.remote);
    if (config.remote && !remote) throw new Error('The configured remote is unavailable. Check Cursor settings.');
    const slug = draft.issue.code.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    const branch = 'codex/fix-' + slug + '-' + Date.now().toString(36);
    const excluded = draft.preview?.root === preview.root
      ? new Set(preview.paths.filter(name => draft.excluded.has(name))) : new Set();
    Object.assign(draft, { preview, remote, branch, target: branch, excluded,
      message: 'Fix ' + draft.issue.code + ' in ' + (draft.issue.service || 'EJB') });
    solveScreen(draft);
  } catch (error) {
    content.replaceChildren(button('Cursor settings', () => cursorSettings(draft), 'text-btn', 'Settings2'));
    fixError(content, error);
  }
}
function destinationInfo(job) {
  const { preview, target, remote } = job;
  return box('fix-destination',
    box('row', icon('GitBranch'), make('code', preview.branch), icon('ArrowRight', 14), make('strong', target || 'Choose a branch', 'grow')),
    box('row', icon(remote ? 'CloudUpload' : 'GitCommitHorizontal'), make('span', remote ? 'Push to' : 'Local commit only', 'muted'),
      make('code', remote ? remote.name + '/' + target : '')),
    make('span', remote?.label || preview.root, 'muted'));
}
function solveScreen(draft) {
  const content = fixPanel('Solve with Cursor', draft.title, 'WandSparkles');
  const { preview } = draft;
  const context = make('textarea');
  context.rows = 6;
  context.maxLength = 8000;
  context.spellcheck = false;
  context.value = draft.context;
  context.oninput = () => { draft.context = context.value; };
  const target = fixInput('New branch name', draft.branch);
  const destination = destinationInfo(draft);
  function update() {
    draft.target = target.value.trim();
    if (!target.disabled) draft.branch = target.value;
    destination.replaceChildren(...destinationInfo(draft).childNodes);
  }
  const useCurrent = draft.target === preview.branch;
  target.disabled = useCurrent;
  const mode = selectBox([['new', 'New branch'], ['current', 'Current branch']], useCurrent ? 'current' : 'new', value => {
    target.disabled = value === 'current';
    target.value = target.disabled ? preview.branch : draft.branch;
    update();
  });
  if (useCurrent) target.value = preview.branch;
  target.oninput = update;
  const solve = button('Solve with Cursor', () => {
    if (!draft.target || !draft.context.trim()) return fixError(content, new Error('Enter a branch name and issue context.'));
    if (!target.disabled && draft.target.toLowerCase() === preview.branch.toLowerCase()) return fixError(content, new Error('Choose Current branch to use this name.'));
    if (draft.excluded.size === preview.paths.length) return fixError(content, new Error('Select source files to investigate.'));
    runFix(draft, 'solving', 'solve', { context: draft.context, target: draft.target, remote: draft.remote?.name, excluded: [...draft.excluded] });
  }, 'primary', 'WandSparkles');
  solve.disabled = preview.dirty;
  content.append(fixProgress(0), repoSummary(preview));
  if (preview.dirty) content.append(fixNote('Commit or stash local changes before solving. Reopen this issue to refresh.', 'partial', 'CircleAlert'));
  const evidence = fixField('Issue context', context, make('span', (draft.sample ? 'Sample issue · ' : '') + preview.model, 'muted'));
  if (draft.issue.statusMessage) {
    const add = button('Include status message', () => {
      context.value = (context.value + '\nStatus message · ' + draft.issue.statusMessage).slice(0, context.maxLength);
      draft.context = context.value;
      context.focus();
      context.scrollTop = context.scrollHeight;
      add.remove();
    }, 'link', 'Plus');
    evidence.append(add);
  }
  content.append(evidence,
    sourcePicker(draft), fixField('Fix branch', target, mode), destination,
    fixNote('Cursor can read the selected committed code and the text above. Remove sensitive data first. You’ll review a diff before any local edits.', 'blue', 'ShieldCheck'),
    fixFooter(button('Settings', () => cursorSettings(draft), 'text-btn', 'Settings2'), box('spacer'), solve));
}

function reviewDiff(diff) {
  const view = box('fix-diff');
  const files = diff.split(/(?=^diff --git )/m);
  for (const file of files) {
    const section = make('details');
    section.open = true;
    const lines = file.replace(/\n$/, '').split('\n');
    const start = lines.findIndex(line => line.startsWith('@@'));
    const name = lines.find(line => line.startsWith('+++ '))?.slice(4).replace(/^b\//, '') || lines[0];
    const header = make('summary');
    const pre = make('pre');
    let plus = 0, minus = 0;
    for (const line of lines.slice(Math.max(0, start))) {
      const type = line[0] === '+' ? 'add' : line[0] === '-' ? 'remove' : line.startsWith('@@') ? 'hunk' : '';
      if (type === 'add') plus++;
      if (type === 'remove') minus++;
      pre.append(make('span', line + '\n', type));
    }
    header.append(make('strong', name), make('span', '+' + plus, 'add'), make('span', '−' + minus, 'remove'));
    section.append(header, pre);
    view.append(section);
  }
  return view;
}
function showFix(job) {
  const { stage, preview, diff, summary, commit, remote } = job;
  const content = fixPanel(fixStatus(job), job.title, commit ? 'GitCommitHorizontal' : 'FileDiff');
  job.content = content;
  content.append(fixProgress(stage === 'pushed' ? 3 : commit ? 2 : diff ? 1 : 0));
  if (['solving', 'commit', 'push'].includes(stage)) {
    const status = stage === 'solving' ? 'Cursor is investigating the selected source files. Your local repository is unchanged.' :
      stage === 'commit' ? 'Applying the reviewed patch and creating a local commit.' : 'Publishing the reviewed commit to Git.';
    content.append(destinationInfo(job), box('fix-loading', icon('LoaderCircle', 26), make('p', status)),
      make('p', 'You can close this panel and reopen it from the top bar.'));
    if (stage === 'solving') content.append(button('Cancel request', async event => {
      event.currentTarget.disabled = true;
      await fixAction('cancel');
    }, 'text-btn', 'X'));
    return;
  }
  const end = async retry => {
    try {
      if (!retry) await fixAction('discard', { id: preview.id });
      trackFix(null);
      if (retry) solveScreen(job);
      else byId('drawer').close();
    } catch (error) { fixError(content, error); }
  };
  if (stage === 'failed' || stage === 'advice') {
    content.append(fixNote(job.error || 'Cursor returned guidance without a code change.', job.error ? 'error' : 'blue'));
    if (summary) content.append(make('p', summary, 'fix-summary'));
    content.append(fixFooter(button('Dismiss', () => end(false), 'text-btn'), box('spacer'),
      button('Edit request', () => end(true), 'primary', 'Pencil')));
    return;
  }
  if (commit) {
    content.append(fixNote(stage === 'pushed' ? 'The reviewed commit was pushed successfully.' : 'Committed locally. Run your project tests before pushing.', 'success', 'CircleCheck'),
      box('fix-repo', make('strong', job.message), box('row', icon('GitCommitHorizontal'), make('code', commit),
        copyButton(commit, 'Copy commit ID')), make('span', preview.root, 'muted')), destinationInfo(job));
    const patch = make('details', null, 'fix-files');
    patch.append(make('summary', 'Reviewed changes'), reviewDiff(diff));
    content.append(patch);
    const pending = remote && stage !== 'pushed';
    if (pending) content.append(fixNote('Pushing publishes this commit and any unpublished history from the base branch. Git will use your existing credentials.', 'blue', 'CloudUpload'));
    const footer = fixFooter(button(pending ? 'Keep local' : 'Done', () => end(false), 'text-btn'), box('spacer'));
    if (pending) footer.append(button('Push to ' + remote.name + '/' + job.target, () => runFix(job, 'push', 'push'), 'primary', 'CloudUpload'));
    content.append(footer);
  } else {
    const message = fixInput('Commit message', job.message);
    message.maxLength = 200;
    message.oninput = () => { job.message = message.value; };
    const confirm = fixInput('Approve changes', '', 'checkbox');
    const apply = button('Apply & commit locally', () => {
      if (confirm.checked) runFix(job, 'commit', 'commit', { reviewed: true, message: message.value });
    }, 'primary', 'GitCommitHorizontal');
    apply.disabled = true;
    confirm.onchange = () => { apply.disabled = !confirm.checked; };
    content.append(repoSummary(preview), destinationInfo(job));
    if (summary) content.append(make('p', summary, 'fix-summary'));
    content.append(box('row', make('h3', 'Proposed changes'), box('spacer'), copyButton(diff, 'Copy diff', true, 'Copy diff')),
      reviewDiff(diff), fixField('Commit message', message),
      checkLine(confirm, 'I reviewed the diff and approve a local commit on ' + job.target + '.'),
      fixFooter(button(job.error ? 'Close review' : 'Discard', () => end(false), 'text-btn', job.error ? 'X' : 'Trash2'), box('spacer'), apply));
  }
  if (job.error) fixError(content, new Error(job.error));
}

async function runFix(job, stage, action, data = {}) {
  job.stage = stage;
  job.error = '';
  trackFix(job);
  showFix(job);
  try {
    const result = await fixAction(action, { id: job.preview.id, ...data });
    if (action === 'solve') {
      Object.assign(job, result);
      job.stage = result.diff ? 'review' : 'advice';
    } else if (action === 'commit') {
      job.commit = result;
      job.stage = 'committed';
    } else job.stage = 'pushed';
  } catch (error) {
    job.stage = job.commit ? 'committed' : job.diff ? 'review' : 'failed';
    job.error = error.message;
  }
  trackFix(job);
  if (job.content.isConnected && byId('drawer').open) showFix(job);
  else notice(fixStatus(job) + ' · ' + job.title);
}
