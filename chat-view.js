'use strict';

// Scope conversations to the exact flow objects and their order in this session.
// No transcripts go into localStorage, history or the issue-fix proposal.
const flowChats = new Map();
let pendingChat;

function clearFlowChats() {
  if (pendingChat) fixAction('stopChat').catch(() => {});
  pendingChat = null;
  flowChats.clear();
}

function chatButton(a, b) {
  const ask = button('Ask Cursor', () => openFlowChat(a, b), 'chat-trigger', 'Sparkles');
  ask.title = b ? 'Ask Cursor about these flows' : 'Ask Cursor about this flow';
  ask.hidden = !window.logExplorer?.issueFix;
  return ask;
}

function openFlowChat(a, b) {
  const key = [a, b].map(f => f ? f.logIndex ?? session.flows.indexOf(f) : '-').join('/');
  const fresh = () => ({ context: comparison.context(a, b), turns: [], draft: '', error: '' });
  if (!flowChats.has(key)) flowChats.set(key, fresh());
  const state = flowChats.get(key);
  const panel = openDrawer('Ask Cursor', b ? 'Compare two flows' : 'Explore this flow', 'Sparkles');
  panel.classList.add('chat-panel');
  const scope = box('chat-scope');
  for (const [f, side] of [[a, 'A'], [b, 'B']]) {
    if (!f) continue;
    const identity = make('span', threadLabel(f) || f.id, 'ellipsis muted');
    identity.title = f.id;
    scope.append(box('row side-' + side, make('span', side, 'side-tag'), make('strong', f.code, 'ellipsis'),
      identity, box('spacer'), make('span', duration(f.duration)), compareBadge(f)));
  }
  const review = make('details', null, 'chat-context');
  const summary = make('summary');
  summary.append(icon('FileCheck2', 15), 'Review context', icon('ChevronDown', 14));
  const editor = make('textarea');
  editor.maxLength = 12000;
  editor.setAttribute('aria-label', 'Context shared with Cursor');
  editor.spellcheck = false;
  editor.value = state.context;
  editor.oninput = () => { state.context = editor.value; };
  review.append(summary, make('p', 'Edit or clear this summary before sending. The default omits IDs, raw logs, payloads, URLs and configuration values.'),
    editor, button('Reset summary', () => { state.context = editor.value = comparison.context(a, b); }, 'link'));
  const model = box('chat-model');
  let picker;
  const settings = button('Settings', () => cursorSettings(null, () => openFlowChat(a, b)), 'text-btn', 'Settings2');
  const reset = button('New chat', () => {
    Object.assign(state, fresh());
    openFlowChat(a, b);
  }, 'text-btn', 'MessageSquarePlus');
  const log = box('chat-messages');
  log.setAttribute('role', 'log');
  const field = make('textarea');
  field.setAttribute('aria-label', 'Message Cursor');
  field.placeholder = b ? 'Ask about the difference between A and B…' : 'Ask about this flow…';
  field.rows = 2;
  field.maxLength = 3000;
  field.value = state.draft;
  const send = button('Send', submit, 'primary', 'Send');
  send.title = 'Send to Cursor (Ctrl or ⌘ + Enter)';
  const stop = button('Stop', async () => {
    stop.disabled = true;
    try { await fixAction('stopChat'); }
    catch (error) { state.error = error.message; }
    finally { stop.disabled = false; }
  }, 'text-btn', 'Square');
  const status = make('span', '', 'chat-error');
  status.setAttribute('role', 'alert');
  const footer = box('chat-composer', status, field, box('row', model, settings, box('spacer'), stop, send),
    make('p', 'Send shares your message, the context and up to four previous turns with Cursor. Usage may be billed. Chat has no access to your repository.'));
  panel.append(scope, box('row chat-controls', review, reset), log, footer);
  let configured;
  fixAction('chatConfig').then(config => {
    if (!panel.isConnected) return;
    configured = !!config.keySource;
    picker = cursorModelPicker(config.model);
    model.replaceChildren(picker.host);
    model.hidden = !configured;
    sync();
  }).catch(error => {
    if (pendingChat !== state && panel.isConnected) status.textContent = error.message;
  });

  function sync() {
    const busy = pendingChat === state;
    if (picker) picker.trigger.disabled = busy;
    send.hidden = busy;
    stop.hidden = !busy;
    field.disabled = editor.disabled = settings.disabled = reset.disabled = busy;
    review.querySelector('button').disabled = busy;
    send.disabled = !configured || !state.draft.trim() || busy;
    status.textContent = state.error || (configured === false ? 'Set up a Cursor API key to start chatting.' : '');
    if (configured === false) {
      send.replaceChildren(icon('KeyRound'), 'Set up Cursor');
      send.disabled = false;
    }
  }
  field.oninput = () => { state.draft = field.value; sync(); };
  field.onkeydown = e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); send.click(); }
  };
  function message(question, text) {
    const item = box('chat-message ' + (question ? 'from-user' : 'from-cursor'),
      box('row', icon(question ? 'UserRound' : 'Sparkles', 15), make('strong', question ? 'You' : 'Cursor'),
        box('spacer'), copyButton(text, 'Copy message')), make('div', text, 'chat-text'));
    log.append(item);
  }
  function render() {
    log.replaceChildren();
    if (!state.turns.length && pendingChat !== state) {
      const prompts = b ? ['What changed between A and B?', 'Which call explains the timing difference?', 'Which issues should I check first?'] :
        ['Walk me through this request.', 'Where was time spent?', 'What could explain the errors and how can I check?'];
      const intro = box('chat-prompts', make('h3', 'Start with a question'));
      for (const prompt of prompts) intro.append(button(prompt, () => {
        state.draft = field.value = prompt;
        sync();
        field.focus();
      }, 'text-btn', 'ArrowUpRight'));
      log.append(intro);
    }
    for (const t of state.turns) {
      message(true, t.question);
      message(false, t.answer);
    }
    if (pendingChat === state) {
      message(true, state.draft);
      log.append(box('row chat-wait', icon('Sparkles'), 'Waiting for Cursor…'));
    }
    sync();
    log.scrollTop = log.scrollHeight;
  }
  async function submit() {
    if (configured === false) return settings.click();
    if (!state.draft.trim() || pendingChat) return;
    const question = state.draft.trim();
    state.error = '';
    pendingChat = state;
    review.open = false;
    render();
    try {
      const answer = await fixAction('chat', { question, context: state.context, history: state.turns.slice(-4) });
      if (pendingChat !== state) return;
      state.turns.push({ question, answer });
      state.draft = field.value = '';
    } catch (error) { state.error = error.message; }
    finally {
      if (pendingChat === state) pendingChat = null;
      state.refresh?.();
    }
  }
  const refresh = () => {
    if (!panel.isConnected) return;
    field.value = state.draft;
    render();
    field.focus();
  };
  state.refresh = refresh;
  byId('drawer').addEventListener('close', () => {
    if (state.refresh !== refresh || byId('drawer').open) return;
    delete state.refresh;
    if (pendingChat === state) fixAction('stopChat').catch(() => {});
  }, { once: true });
  render();
  field.focus();
}
