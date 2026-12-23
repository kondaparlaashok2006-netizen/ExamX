/**
 * ExamX Assistant — floating help chat for students and faculty.
 *
 * A small widget mounted once per signed-in session. It only calls
 * POST /api/assistant/chat; the server decides what it may answer (never
 * another user's data, never exam answers, nothing during an active exam).
 *
 * For faculty the chat also hosts the grading assistant: a structured,
 * faculty-only flow that groups submitted answers against a model answer and
 * proposes marks. Suggested marks are only ever saved when the faculty member
 * reviews them and explicitly clicks “Save marks”.
 */
import { api } from './api.js';
import { esc, icon } from './ui.js';

const WELCOME = {
  student: 'Hi! I’m the ExamX Assistant. Ask me how the platform works — starting an exam, autosave, the timer, violations, capturing a diagram photo, submitting, results or signing in.',
  faculty: 'Hi! I’m the ExamX Assistant. Ask me how the platform works — classes, creating and publishing exams, adding students, grading, releasing results or navigation. I can also grade all submissions for a question in bulk against your model answer.',
};

const DEFAULT_SUGGESTIONS = {
  student: ['How do I start an exam?', 'How do I capture a diagram photo?', 'What counts as a violation?', 'When can I see my results?'],
  faculty: ['How do I create an exam?', 'Grade all submissions with the grading assistant', 'How do I add students?', 'What counts as a violation?'],
};

const st = {
  role: null,
  open: false,
  busy: false,
  messages: [],
  suggestions: [],
  grading: null,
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

function shortText(text, max = 110) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/* ------------------------------------------------------------- grading UI */

function gradingEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function buildGradingWidget(errMsg = '') {
  const g = st.grading;
  if (!g || !st.role || st.role !== 'faculty') return null;
  const stage = g.stage;
  if (stage !== 'select' && stage !== 'model_answer' && stage !== 'review') return null;

  const wrap = gradingEl('div', 'grading-widget');
  wrap.dataset.gradingStage = stage;

  function errorBox() {
    const box = gradingEl('div', 'grading-error', errMsg);
    box.id = 'grading-error';
    box.hidden = !errMsg;
    return box;
  }

  if (stage === 'select') {
    wrap.appendChild(gradingEl('div', 'grading-head', 'Grading assistant — pick an exam and question'));
    const list = gradingEl('div', 'grading-exams');
    for (const exam of g.exams || []) {
      const card = gradingEl('div', 'grading-exam');
      const title = gradingEl('div', 'grading-exam-title');
      title.innerHTML = `${esc(exam.title)} <span class="grading-exam-meta">${esc(exam.subject)} · ${esc(exam.class_section)} · ${exam.submitted_count} submitted</span>`;
      card.appendChild(title);
      for (const q of exam.questions || []) {
        const btn = gradingEl('button', 'grading-q-btn');
        btn.type = 'button';
        btn.dataset.gExam = String(exam.id);
        btn.dataset.gQ = String(q.id);
        btn.innerHTML = `
          <span class="grading-q-no">Q${esc(q.position)}</span>
          <span class="grading-q-text">${esc(shortText(q.question_text, 90))}</span>
          <span class="grading-q-meta">${esc(q.answered_count)}/${esc(q.submitted_count)} answered · ${esc(q.max_marks)} marks${q.has_model_answer ? ' · model answer saved' : ''}</span>`;
        btn.addEventListener('click', () => {
          st.grading = { ...st.grading, stage: 'select' };
          gradingAction(
            { action: 'select', exam_id: exam.id, question_id: q.id },
            `Grade Question ${q.position} — ${exam.title}`,
          );
        });
        card.appendChild(btn);
      }
      list.appendChild(card);
    }
    wrap.appendChild(list);
    return wrap;
  }

  if (stage === 'model_answer') {
    wrap.appendChild(gradingEl('div', 'grading-head', `Model answer — ${g.exam_title} · Question ${g.position}`));
    wrap.appendChild(gradingEl('div', 'grading-question', g.question_text));
    wrap.appendChild(gradingEl('div', 'grading-sub', `${g.submitted_count} submitted answer${g.submitted_count === 1 ? '' : 's'} · ${g.answered_count} non-blank · ${g.max_marks} marks. Paste or type the model / correct answer — students never see it.`));
    const ta = document.createElement('textarea');
    ta.className = 'textarea grading-model-input';
    ta.id = 'grading-model-input';
    ta.rows = 4;
    ta.maxLength = 20000;
    ta.placeholder = 'Write or paste the correct / model answer here…';
    ta.setAttribute('aria-label', 'Model answer');
    ta.value = g.model_answer || '';
    wrap.appendChild(ta);
    wrap.appendChild(errorBox());
    const actions = gradingEl('div', 'grading-actions');
    const cancel = gradingEl('button', 'btn btn-secondary btn-sm', 'Cancel');
    cancel.type = 'button';
    cancel.dataset.gradingCancel = '1';
    cancel.addEventListener('click', () => { st.grading = null; render(); });
    const go = gradingEl('button', 'btn btn-primary btn-sm', 'Grade all submissions');
    go.type = 'button';
    go.id = 'grading-propose-btn';
    go.disabled = st.busy;
    go.addEventListener('click', () => {
      const modelAnswer = ta.value.trim();
      if (modelAnswer.length < 5) {
        st.grading = { ...st.grading, _err: 'Paste or type the model / correct answer first.' };
        render();
        return;
      }
      st.grading = { ...st.grading, model_answer: modelAnswer, _err: '' };
      gradingAction(
        { action: 'propose', exam_id: g.exam_id, question_id: g.question_id, model_answer: modelAnswer },
        `Grade all submissions for Question ${g.position} against my model answer`,
      );
    });
    actions.appendChild(cancel);
    actions.appendChild(go);
    wrap.appendChild(actions);
    return wrap;
  }

  // stage === 'review'
  wrap.appendChild(gradingEl('div', 'grading-head', `Review suggested marks — ${g.exam_title} · Question ${g.position}`));
  wrap.appendChild(gradingEl('div', 'grading-question', g.question_text));
  wrap.appendChild(gradingEl('div', 'grading-sub', `${g.student_count} submitted answer${g.student_count === 1 ? '' : 's'} grouped into ${g.group_count} group${g.group_count === 1 ? '' : 's'} · max ${g.max_marks} marks. Nothing is saved yet — adjust any suggested mark, then click “Save marks”.`));

  const groups = gradingEl('div', 'grading-groups');
  (g.groups || []).forEach((grp, idx) => {
    const card = gradingEl('div', 'grading-group');
    const head = gradingEl('div', 'grading-group-head');
    head.innerHTML = `
      <span class="grading-group-title">Group ${idx + 1} · ${grp.student_count} student${grp.student_count === 1 ? '' : 's'}</span>
      <span class="chip chip-accent">Suggested ${esc(grp.suggested_marks)} / ${esc(g.max_marks)}</span>`;
    card.appendChild(head);
    card.appendChild(gradingEl('div', 'grading-approach', grp.approach || ''));
    if (grp.shared_key_points && grp.shared_key_points.length) {
      const kp = gradingEl('div', 'grading-keypoints');
      kp.appendChild(gradingEl('span', 'grading-kp-label', 'Shared key points:'));
      for (const p of grp.shared_key_points) kp.appendChild(gradingEl('span', 'chip chip-muted grading-kp', p));
      card.appendChild(kp);
    }
    const table = gradingEl('div', 'grading-students');
    for (const s of grp.students || []) {
      const row = gradingEl('div', 'grading-student');
      const who = gradingEl('div', 'grading-student-who');
      who.innerHTML = `<b>${esc(s.student_name)}</b> <span class="grading-roll">${esc(s.roll_number)}</span>`;
      const prev = gradingEl('div', 'grading-preview', shortText(s.preview, 160));
      const marksWrap = gradingEl('label', 'grading-marks-wrap');
      marksWrap.appendChild(gradingEl('span', 'grading-marks-label', 'Marks'));
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.className = 'input input-sm grading-marks-input';
      inp.min = '0';
      inp.max = String(g.max_marks);
      inp.step = '0.5';
      inp.value = String(s.suggested_marks);
      inp.dataset.gMarks = '1';
      inp.dataset.sub = String(s.submission_id);
      inp.setAttribute('aria-label', `Marks for ${s.student_name}`);
      marksWrap.appendChild(inp);
      const of = gradingEl('span', 'grading-marks-of', `/ ${g.max_marks}`);
      marksWrap.appendChild(of);
      const left = gradingEl('div', 'grading-student-left');
      left.appendChild(who);
      left.appendChild(prev);
      row.appendChild(left);
      row.appendChild(marksWrap);
      table.appendChild(row);
    }
    card.appendChild(table);
    groups.appendChild(card);
  });
  wrap.appendChild(groups);
  wrap.appendChild(errorBox());

  const actions = gradingEl('div', 'grading-actions');
  const cancel = gradingEl('button', 'btn btn-secondary btn-sm', 'Cancel');
  cancel.type = 'button';
  cancel.dataset.gradingCancel = '1';
  cancel.addEventListener('click', () => { st.grading = null; render(); });
  const save = gradingEl('button', 'btn btn-primary btn-sm', `Save marks (${g.student_count})`);
  save.type = 'button';
  save.id = 'grading-apply-btn';
  save.disabled = st.busy;
  save.addEventListener('click', () => {
    const marks = [];
    let bad = null;
    wrap.querySelectorAll('[data-g-marks]').forEach((inp) => {
      const raw = inp.value.trim();
      const n = Number(raw);
      if (raw === '' || !Number.isFinite(n) || n < 0 || n > g.max_marks) { if (!bad) bad = inp; return; }
      marks.push({ submission_id: Number(inp.dataset.sub), marks_awarded: n });
    });
    if (bad) {
      st.grading = { ...st.grading, _err: `Enter a mark between 0 and ${g.max_marks} for every reviewed student.` };
      render();
      return;
    }
    gradingAction(
      { action: 'apply', exam_id: g.exam_id, question_id: g.question_id, marks },
      `Save reviewed marks for Question ${g.position} (${marks.length} student${marks.length === 1 ? '' : 's'})`,
    );
  });
  actions.appendChild(cancel);
  actions.appendChild(save);
  wrap.appendChild(actions);
  return wrap;
}

function render() {
  if (!st.els) return;
  const log = st.els.log;
  log.textContent = '';
  for (const m of st.messages) {
    if (m.from === 'widget') continue;
    const el = document.createElement('div');
    el.className = `assistant-msg assistant-${m.from}${m.blocked ? ' is-blocked' : ''}`;
    const text = document.createElement('div');
    text.className = 'assistant-msg-text';
    text.textContent = m.text;
    el.appendChild(text);
    log.appendChild(el);
  }
  const widget = buildGradingWidget(st.grading && st.grading._err ? st.grading._err : '');
  if (widget) log.appendChild(widget);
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

function setBusy(busy) {
  st.busy = busy;
  if (!st.els) return;
  st.els.input.disabled = busy;
  st.els.send.disabled = busy;
}

function applyResponse(res) {
  st.messages.push({ from: 'bot', text: res.reply, blocked: res.blocked || null });
  if (Array.isArray(res.suggestions) && res.suggestions.length) st.suggestions = res.suggestions;
  if (res.grading) {
    const stage = res.grading.stage;
    st.grading = (stage === 'select' || stage === 'model_answer' || stage === 'review') ? res.grading : null;
  }
  st.messages = st.messages.slice(-60);
}

function showClientError(message) {
  if (st.grading) {
    st.grading = { ...st.grading, _err: message };
    render();
  } else {
    st.messages.push({ from: 'bot', text: message });
    render();
  }
}

async function gradingAction(payload, userLabel) {
  if (st.busy || !st.role || !st.els) return;
  if (userLabel) st.messages.push({ from: 'user', text: userLabel });
  setBusy(true);
  render();
  try {
    const res = await api('POST', '/api/assistant/chat', { grading: payload });
    applyResponse(res);
  } catch (err) {
    showClientError(err && err.message ? err.message : 'The grading assistant is unavailable right now. Please try again.');
  } finally {
    setBusy(false);
    if (st.els) {
      render();
      st.els.input.focus();
    }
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
  setBusy(true);
  st.els.input.value = '';
  render();
  try {
    const res = await api('POST', '/api/assistant/chat', { message });
    applyResponse(res);
  } catch (err) {
    st.messages.push({ from: 'bot', text: err && err.message ? err.message : 'The assistant is unavailable right now. Please try again.' });
  } finally {
    setBusy(false);
    if (st.els) {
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
    st.grading = null;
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
  st.grading = null;
}
