/**
 * ExamX Assistant — floating help chat for students and faculty.
 *
 * A small widget mounted once per signed-in session. It only calls
 * POST /api/assistant/chat; the server decides what it may answer (never
 * another user's data, never exam answers, nothing during an active exam).
 */
import { api } from './api.js';
import { icon } from './ui.js';

const WELCOME = {
  student: 'Hi! I’m the ExamX Assistant. Ask me how the platform works — starting an exam, autosave, the timer, violations, submitting, results or signing in.',
  faculty: 'Hi! I’m the ExamX Assistant. Ask me how the platform works — creating and publishing exams, adding students, grading, releasing results or navigation.',
};

const DEFAULT_SUGGESTIONS = {
  student: ['How do I start an exam?', 'How does autosave work?', 'What counts as a violation?', 'When can I see my results?'],
  faculty: ['How do I create an exam?', 'How does grading and result release work?', 'How do I add students?', 'What counts as a violation?'],
};

const st = {
  role: null,
  open: false,
  busy: false,
  messages: [],
  suggestions: [],
  els: null,
};

function buildDom() {
  const root = document.createElement('div');
  root.id = 'assistant-root';
  root.className = 'assistant-root';
  root.hidden = true;
  root.innerHTML = `
    <section class="assistant-panel" id="assistant-panel" role="dialog" aria-label="ExamX Assistant" hidden>
      <header class="assistant-head">
        <div class="assistant-head-ic">${icon('message-circle', 18)}</div>
        <div class="assistant-head-text">
          <div class="assistant-title">ExamX Assistant</div>
          <div class="assistant-sub">Platform help · never shares other users’ data</div>
        </div>
        <button type="button" class="icon-btn assistant-close" id="assistant-close" aria-label="Close assistant">${icon('x', 16)}</button>
      </header>
      <div class="assistant-log" id="assistant-log" role="log" aria-live="polite"></div>
      <div class="assistant-sugg" id="assistant-sugg"></div>
      <form class="assistant-form" id="assistant-form" novalidate>
        <input class="input assistant-input" id="assistant-input" type="text" maxlength="1000" placeholder="Ask how ExamX works…" autocomplete="off" aria-label="Your question">
        <button type="submit" class="btn btn-primary assistant-send" id="assistant-send" aria-label="Send question">${icon('send', 16)}</button>
      </form>
    </section>
    <button type="button" class="assistant-fab" id="assistant-fab" aria-label="Ask the ExamX Assistant" aria-expanded="false" title="Need help? Ask the ExamX Assistant">
      ${icon('message-circle', 22)}
    </button>`;
  document.body.appendChild(root);

  const els = {
    root,
    panel: root.querySelector('#assistant-panel'),
    log: root.querySelector('#assistant-log'),
    sugg: root.querySelector('#assistant-sugg'),
    form: root.querySelector('#assistant-form'),
    input: root.querySelector('#assistant-input'),
    send: root.querySelector('#assistant-send'),
    fab: root.querySelector('#assistant-fab'),
    close: root.querySelector('#assistant-close'),
  };

  els.fab.addEventListener('click', () => setOpen(!st.open));
  els.close.addEventListener('click', () => setOpen(false));
  els.panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); els.fab.focus(); }
  });
  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    send(els.input.value);
  });
  return els;
}

function setOpen(open) {
  if (!st.els) return;
  st.open = open;
  st.els.panel.hidden = !open;
  st.els.fab.setAttribute('aria-expanded', open ? 'true' : 'false');
  st.els.root.classList.toggle('is-open', open);
  if (open && st.role) {
    if (!st.messages.length) {
      st.messages.push({ from: 'bot', text: WELCOME[st.role] });
      st.suggestions = DEFAULT_SUGGESTIONS[st.role].slice();
      render();
    }
    setTimeout(() => st.els.input.focus(), 20);
  }
}

function scrollLog() {
  if (!st.els) return;
  st.els.log.scrollTop = st.els.log.scrollHeight;
}

function render() {
  if (!st.els) return;
  const log = st.els.log;
  log.textContent = '';
  for (const m of st.messages) {
    const el = document.createElement('div');
    el.className = `assistant-msg assistant-${m.from}${m.blocked ? ' is-blocked' : ''}`;
    const text = document.createElement('div');
    text.className = 'assistant-msg-text';
    text.textContent = m.text;
    el.appendChild(text);
    log.appendChild(el);
  }
  if (st.busy) {
    const typing = document.createElement('div');
    typing.className = 'assistant-msg assistant-bot assistant-typing';
    typing.innerHTML = '<span class="assistant-dot"></span><span class="assistant-dot"></span><span class="assistant-dot"></span>';
    log.appendChild(typing);
  }
  scrollLog();

  const sugg = st.els.sugg;
  sugg.textContent = '';
  const chips = st.suggestions.length ? st.suggestions : (st.role ? DEFAULT_SUGGESTIONS[st.role] : []);
  for (const q of chips) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'assistant-chip';
    b.textContent = q;
    b.addEventListener('click', () => send(q));
    sugg.appendChild(b);
  }
}

async function send(raw) {
  if (st.busy || !st.role || !st.els) return;
  const message = String(raw || '').trim();
  if (!message) { st.els.input.focus(); return; }
  if (message.length > 1000) {
    st.messages.push({ from: 'bot', text: 'Please keep your question under 1,000 characters.' });
    render();
    return;
  }
  st.messages.push({ from: 'user', text: message });
  st.messages = st.messages.slice(-60);
  st.busy = true;
  st.els.input.value = '';
  st.els.input.disabled = true;
  st.els.send.disabled = true;
  render();
  try {
    const res = await api('POST', '/api/assistant/chat', { message });
    st.messages.push({ from: 'bot', text: res.reply, blocked: res.blocked || null });
    if (Array.isArray(res.suggestions) && res.suggestions.length) st.suggestions = res.suggestions;
  } catch (err) {
    st.messages.push({ from: 'bot', text: err && err.message ? err.message : 'The assistant is unavailable right now. Please try again.' });
  } finally {
    st.busy = false;
    if (st.els) {
      st.els.input.disabled = false;
      st.els.send.disabled = false;
      render();
      st.els.input.focus();
    }
  }
}

/**
 * Called by the router after each render. Shows the widget for students and
 * faculty on every page except the exam room itself (the server also blocks
 * any chat while an attempt is in progress).
 */
export function syncAssistant({ role, hidden = false } = {}) {
  const show = !hidden && (role === 'student' || role === 'faculty');
  if (!show) {
    if (st.els) st.els.root.hidden = true;
    if (st.open) setOpen(false);
    return;
  }
  if (!st.els) st.els = buildDom();
  if (st.role !== role) {
    // New sign-in or different role: start a fresh conversation.
    st.role = role;
    st.messages = [];
    st.suggestions = DEFAULT_SUGGESTIONS[role].slice();
    st.open = false;
    st.busy = false;
    st.els.panel.hidden = true;
    st.els.fab.setAttribute('aria-expanded', 'false');
    st.els.root.classList.remove('is-open');
    render();
  }
  st.els.root.hidden = false;
}

/** Forget the conversation and remove the widget (used on sign-out). */
export function resetAssistant() {
  if (st.els) {
    st.els.root.remove();
    st.els = null;
  }
  st.role = null;
  st.open = false;
  st.busy = false;
  st.messages = [];
  st.suggestions = [];
}
