import { api, serverNow } from '../api.js';
import { refresh } from '../core.js';
import {
  autoReasonSentence, autoReasonText, esc, fmtClock, fmtCountdown, fmtDateTime, fmtDuration, fmtWindow, footerCredit,
  icon, openModal, setRole, toast,
} from '../ui.js';

const VIOLATION_LABEL = { tab_switch: 'Tab switch', window_blur: 'App / window switch', paste_attempt: 'Paste attempt' };
const AUTOSAVE_MS = 20000;

function wordCount(text) {
  const t = String(text || '').trim();
  return t ? t.split(/\s+/).length : 0;
}

function messagePage(root, { iconName = 'info', title, text = '', extra = '' }) {
  setRole('student');
  document.title = 'Exam · ExamX';
  root.innerHTML = `
    <div class="exam-message-wrap">
      <div class="card exam-message">
        <a class="back-link" href="/student" data-link>${icon('arrow-left', 16)} My exams</a>
        <div class="exam-message-ic">${icon(iconName, 28)}</div>
        <h1 class="exam-message-title">${esc(title)}</h1>
        ${text ? `<p class="exam-message-text">${esc(text)}</p>` : ''}
        ${extra}
        <a class="btn btn-secondary" href="/student" data-link>Back to my exams</a>
      </div>
      ${footerCredit()}
    </div>`;
}

function renderSubmitted(root, { submission, exam, threshold, resultsReleased }) {
  setRole('student');
  document.title = 'Submitted · ExamX';
  const auto = submission.status === 'auto_submitted';
  const reason = auto ? autoReasonSentence(submission.auto_submit_reason) : 'Your answers were received. You can’t edit them anymore.';
  root.innerHTML = `
    <div class="exam-final">
      <div class="card final-card">
        <div class="final-badge ${auto ? 'is-warn' : 'is-ok'}">${icon(auto ? 'clock' : 'check', 34)}</div>
        <h1 class="final-title">${auto ? 'Exam auto-submitted' : 'Exam submitted'}</h1>
        <p class="final-sub">${esc(reason)}</p>
        <dl class="final-meta">
          <div><dt>Exam</dt><dd>${esc(exam.title)}</dd></div>
          <div><dt>Subject</dt><dd>${esc(exam.subject)} · ${esc(exam.class_section)}</dd></div>
          <div><dt>Submitted</dt><dd>${esc(fmtDateTime(submission.submitted_at))}</dd></div>
          <div><dt>Violations</dt><dd>${submission.violation_count} of ${threshold}</dd></div>
        </dl>
        ${auto ? `<div class="final-reason">${icon('info', 15)}<span>${esc(autoReasonText(submission.auto_submit_reason))}</span></div>` : ''}
        <div class="final-actions">
          <a class="btn btn-primary btn-lg" href="/student" data-link>Back to my exams</a>
          ${resultsReleased ? `<a class="btn btn-secondary btn-lg" href="/student/results/${exam.id}" data-link>View results</a>` : ''}
        </div>
        <div class="final-note">${icon('award', 16)}<span>Your marks and feedback will appear after your faculty releases results for this exam.</span></div>
      </div>
      ${footerCredit()}
    </div>`;
  window.scrollTo(0, 0);
}

function renderBriefing(root, ctx, data) {
  setRole('student');
  document.title = `${data.exam.title} · ExamX`;
  const e = data.exam;
  const totalMarks = data.questions.reduce((n, q) => n + q.max_marks, 0);
  root.innerHTML = `
    <div class="exam-message-wrap exam-brief-wrap">
      <div class="card exam-brief">
        <a class="back-link" href="/student" data-link>${icon('arrow-left', 16)} My exams</a>
        <div class="eyebrow">${esc(e.subject)} · ${esc(e.class_section)}</div>
        <h1 class="brief-title">${esc(e.title)}</h1>
        <div class="brief-meta">
          <div>${icon('calendar', 17)}<div><span>Exam window</span><b>${esc(fmtWindow(e.start_at, e.end_at))}</b></div></div>
          <div>${icon('clock', 17)}<div><span>Duration</span><b>${esc(fmtDuration(e.duration_minutes))} per attempt</b></div></div>
          <div>${icon('file', 17)}<div><span>Questions</span><b>${data.questions.length} essay${data.questions.length === 1 ? '' : 's'} · ${totalMarks} marks</b></div></div>
          <div>${icon('shield', 17)}<div><span>Violation limit</span><b>${e.violation_threshold} violation${e.violation_threshold === 1 ? '' : 's'}</b></div></div>
        </div>
        <div class="brief-rules">
          <h3>Before you begin</h3>
          <ul>
            <li>${icon('lock', 17)}<span><b>One attempt only.</b> You can’t restart. If you reload or lose your connection, you’ll resume exactly where you left off.</span></li>
            <li>${icon('clock', 17)}<span><b>The timer is synced to the server</b>, not your device. It starts the moment you click Start. When it reaches zero — or when the exam window closes, whichever comes first — your exam is submitted automatically.</span></li>
            <li>${icon('shield', 17)}<span><b>Stay in this tab.</b> Tab switches, switching to another app and paste attempts are each recorded as a violation. Reaching <b>${e.violation_threshold}</b> auto-submits your exam.</span></li>
            <li>${icon('clipboard', 17)}<span><b>Copy, cut, paste and right-click are disabled</b> while you answer.</span></li>
            <li>${icon('check-circle', 17)}<span><b>Answers autosave every 20 seconds</b>, so nothing is lost on a crash or accidental close.</span></li>
          </ul>
        </div>
        <div class="brief-actions">
          <a class="btn btn-secondary btn-lg" href="/student" data-link>Not now</a>
          <button type="button" class="btn btn-primary btn-lg" id="start-exam">${icon('play', 18)} Start exam</button>
        </div>
        <p class="hint centered">The timer starts the moment you click “Start exam”.</p>
      </div>
      ${footerCredit()}
    </div>`;

  const btn = root.querySelector('#start-exam');
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.innerHTML = 'Starting…';
    try {
      const session = await api('POST', `/api/student/exams/${Number(ctx.params.id)}/start`, {});
      if (ctx.isStale()) return;
      mountRoom(root, ctx, session);
    } catch (err) {
      if (err.code === 'ALREADY_SUBMITTED') { refresh(); return; }
      toast(err.message || 'Could not start the exam.', 'error');
      btn.disabled = false;
      btn.innerHTML = `${icon('play', 18)} Start exam`;
    }
  });
}

export async function examRoomView(root, ctx) {
  setRole('student');
  const examId = Number(ctx.params.id);
  root.innerHTML = `<div class="exam-message-wrap"><div class="exam-message card"><div class="loading-block"><span class="spinner"></span><span>Opening exam…</span></div></div>${footerCredit()}</div>`;

  let data;
  try {
    data = await api('GET', `/api/student/exams/${examId}`);
  } catch (err) {
    if (ctx.isStale()) return;
    messagePage(root, {
      iconName: err.status === 404 ? 'search' : 'alert-circle',
      title: err.status === 404 ? 'Exam not found' : 'Could not open this exam',
      text: err.status === 404 ? 'This exam doesn’t exist or isn’t assigned to your class / section.' : err.message,
    });
    return;
  }
  if (ctx.isStale()) return;

  if (data.session) { mountRoom(root, ctx, data.session); return; }
  if (data.submission && data.submission.status !== 'in_progress') {
    renderSubmitted(root, { submission: data.submission, exam: data.exam, threshold: data.threshold, resultsReleased: data.exam.results_released });
    return;
  }
  if (data.state === 'not_open') {
    messagePage(root, {
      iconName: 'calendar',
      title: 'This exam is not open yet',
      text: `“${data.exam.title}” opens on ${fmtDateTime(data.exam.start_at)} (${fmtRelativeSafe(data.exam.start_at)}). It will become available here automatically during its window.`,
    });
    return;
  }
  if (data.state === 'closed') {
    messagePage(root, {
      iconName: 'lock',
      title: 'This exam is closed',
      text: `The window for “${data.exam.title}” ended on ${fmtDateTime(data.exam.end_at)}${data.submission ? '' : '. No attempt was recorded for you'}.`,
    });
    return;
  }
  renderBriefing(root, ctx, data);
}

function fmtRelativeSafe(iso) {
  try {
    const diff = Date.parse(iso) - serverNow();
    if (diff <= 0) return 'now';
    const mins = Math.round(diff / 60000);
    if (mins < 60) return `in ${Math.max(1, mins)} min`;
    const hrs = Math.floor(diff / 3600000);
    const rem = Math.round((diff % 3600000) / 60000);
    if (hrs < 24) return rem ? `in ${hrs}h ${rem}m` : `in ${hrs}h`;
    return `in ${Math.round(diff / 86400000)} day${Math.round(diff / 86400000) === 1 ? '' : 's'}`;
  } catch { return ''; }
}

/* ====================================================================== room */

function mountRoom(root, ctx, session) {
  const exam = session.exam;
  const questions = session.questions;
  const submissionId = session.submission.id;

  const answerMap = new Map(questions.map((q) => {
    const a = session.answers.find((x) => x.question_id === q.id);
    return [q.id, a ? a.answer_text : ''];
  }));

  const st = {
    answers: answerMap,
    violationCount: session.submission.violation_count,
    threshold: session.threshold,
    deadlineMs: Date.parse(session.deadline_at),
    examEndMs: Date.parse(exam.end_at),
    dirty: new Set(),
    submitted: false,
    finalized: false,
    submitting: false,
    away: false,
    leaving: false,
    status: 'in_progress',
    lastSavedAtIso: null,
    timers: [],
  };
  const active = () => !st.submitted && st.status === 'in_progress' && !st.finalized;
  const $ = (sel) => root.querySelector(sel);
  const activeSave = { p: null };
  let tornDown = false;

  /* ------------------------------------------------------------- shell html */

  const initialText = (qid) => st.answers.get(qid) ?? '';
  const endsWithWindow = Math.abs(st.deadlineMs - st.examEndMs) < 1000;

  root.innerHTML = `
  <div class="exam-shell" data-role="student">
    <header class="exam-top">
      <div class="exam-top-left">
        <div class="exam-badge">${icon('leaf', 17)}</div>
        <div class="exam-top-titles">
          <div class="exam-top-title">${esc(exam.title)}</div>
          <div class="exam-top-sub">${esc(exam.subject)} · ${esc(exam.class_section)}</div>
        </div>
      </div>
      <div class="exam-hud">
        <div class="hud-pill hud-viol" id="hud-viol" data-state="${st.violationCount > 0 ? 'warn' : 'ok'}" title="Violations recorded">
          ${icon('shield', 16)}<span>Violations <b id="viol-count">${st.violationCount}</b><span class="hud-of">/ ${st.threshold}</span></span>
        </div>
        <div class="hud-pill hud-save" id="hud-save" data-state="saved">
          ${icon('check', 15)}<span id="save-text">Autosave on</span>
        </div>
        <div class="hud-timer" id="hud-timer" data-state="ok" title="Countdown synced to the server clock">
          <span class="timer-label">Time left</span>
          <span class="timer-value" id="timer-value">--:--</span>
        </div>
      </div>
    </header>

    <div class="exam-toasts" id="exam-toasts" aria-live="assertive"></div>

    <div class="exam-body">
      <aside class="exam-rail" aria-label="Questions">
        <div class="rail-label">Questions</div>
        <div class="rail-grid" id="rail-grid">
          ${questions.map((q, i) => `<button type="button" class="rail-btn ${initialText(q.id).trim() ? 'is-answered' : ''}" data-goto="${q.id}" aria-label="Go to question ${i + 1}">${i + 1}</button>`).join('')}
        </div>
        <div class="rail-legend"><span><i class="dot dot-answered"></i>Answered</span><span><i class="dot"></i>Empty</span></div>
        <button type="button" class="btn btn-primary btn-block" id="submit-top">Submit exam</button>
      </aside>

      <main class="exam-main" id="exam-main">
        ${endsWithWindow ? `<div class="exam-deadline-note">${icon('flag', 15)}<span>Your attempt ends at <b>${esc(fmtDateTime(session.deadline_at))}</b>, when the exam window closes — even if time remains on your timer.</span></div>` : ''}
        <div class="exam-notice">${icon('info', 15)}<span>Answers autosave every 20 seconds. Copy, cut, paste and right-click are disabled during this exam.</span></div>
        ${questions.map((q) => `
          <article class="q-card card" id="q-${q.id}" data-qid="${q.id}">
            <header class="q-card-head">
              <span class="q-index">Question ${q.position}</span>
              <span class="q-marks">${q.max_marks} mark${q.max_marks === 1 ? '' : 's'}</span>
            </header>
            <div class="q-text">${esc(q.question_text)}</div>
            <textarea class="q-answer" id="ans-${q.id}" data-qid="${q.id}" spellcheck="true" placeholder="Write your answer here…" aria-label="Answer for question ${q.position}">${esc(initialText(q.id))}</textarea>
            <footer class="q-card-foot">
              <span class="q-words" id="words-${q.id}">${wordCount(initialText(q.id))} words</span>
              <span class="q-autosave-hint">Autosaves automatically</span>
            </footer>
          </article>`).join('')}
        <div class="exam-end card">
          <div>
            <div class="exam-end-title">Finished writing?</div>
            <div class="hint">Submit your exam when you’re done — you can’t edit your answers afterwards.</div>
          </div>
          <button type="button" class="btn btn-primary btn-lg" id="submit-bottom">Submit exam ${icon('send', 16)}</button>
        </div>
        ${footerCredit()}
      </main>
    </div>
  </div>`;

  const examRoot = $('.exam-shell');
  document.title = `${exam.title} · ExamX`;
  window.scrollTo(0, 0);

  /* --------------------------------------------------------------- helpers */

  function autoGrow(ta) {
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(170, ta.scrollHeight + 2)}px`;
  }

  function setSaveState(mode) {
    const el = $('#hud-save');
    const txt = $('#save-text');
    if (!el || !txt) return;
    el.dataset.state = mode;
    if (mode === 'saving') txt.textContent = 'Saving…';
    else if (mode === 'saved') txt.textContent = st.lastSavedAtIso ? `Saved ${fmtClock(st.lastSavedAtIso)}` : 'All changes saved';
    else if (mode === 'unsaved') txt.textContent = 'Unsaved changes';
    else if (mode === 'error') txt.textContent = 'Save failed — retrying';
  }

  function updateViolationHud() {
    const c = $('#viol-count');
    if (c) c.textContent = String(st.violationCount);
    const hud = $('#hud-viol');
    if (hud) {
      hud.dataset.state = st.violationCount <= 0 ? 'ok' : (st.violationCount >= st.threshold - 1 ? 'danger' : 'warn');
    }
  }

  function updateRailFor(qid) {
    const btn = examRoot.querySelector(`.rail-btn[data-goto="${qid}"]`);
    if (!btn) return;
    const answered = (st.answers.get(qid) ?? '').trim().length > 0;
    btn.classList.toggle('is-answered', answered);
  }

  function updateWordCount(ta) {
    const el = $(`#words-${ta.dataset.qid}`);
    if (el) el.textContent = `${wordCount(ta.value)} words`;
  }

  function setSubmitDisabled(disabled) {
    ['#submit-top', '#submit-bottom'].forEach((sel) => {
      const b = $(sel);
      if (b) b.disabled = disabled;
    });
  }

  function lockInputs() {
    examRoot.classList.add('is-locked');
    examRoot.querySelectorAll('.q-answer').forEach((ta) => { ta.readOnly = true; });
    setSubmitDisabled(true);
  }

  /* ----------------------------------------------------------- save / sync */

  async function saveOnce() {
    if (!active() || st.dirty.size === 0) return true;
    const ids = [...st.dirty];
    const sent = new Map(ids.map((id) => [id, st.answers.get(id) ?? '']));
    setSaveState('saving');
    try {
      const res = await api('PUT', `/api/student/submissions/${submissionId}/answers`, {
        answers: ids.map((id) => ({ question_id: id, answer_text: sent.get(id) })),
      }, { keepalive: true });
      for (const [id, text] of sent) {
        if ((st.answers.get(id) ?? '') === text) st.dirty.delete(id);
      }
      st.lastSavedAtIso = res.saved_at;
      if (active()) setSaveState(st.dirty.size ? 'unsaved' : 'saved');
      return true;
    } catch (err) {
      if (err.data && err.data.submission) { finishWith(err.data.submission); return true; }
      if (active()) setSaveState('error');
      return false;
    }
  }

  function flushSave() {
    if (activeSave.p) return activeSave.p.then(() => flushSave());
    activeSave.p = (async () => {
      let attempts = 0;
      while (active() && st.dirty.size > 0) {
        if (attempts >= 3) return false;
        attempts += 1;
        const ok = await saveOnce();
        if (!ok) return false;
      }
      return true;
    })().finally(() => { activeSave.p = null; });
    return activeSave.p;
  }

  async function autosaveTick() {
    if (!active()) return;
    if (st.dirty.size > 0) { await flushSave(); return; }
    // Heartbeat: an empty save keeps us informed if the server locked the attempt
    // (window closed, exam closed by faculty) and refreshes the save timestamp.
    try {
      const res = await api('PUT', `/api/student/submissions/${submissionId}/answers`, { answers: [] }, { keepalive: true });
      if (!st.dirty.size && active() && !activeSave.p) {
        st.lastSavedAtIso = res.saved_at;
        setSaveState('saved');
      }
    } catch (err) {
      if (err.data && err.data.submission) finishWith(err.data.submission);
    }
  }

  function flushOnLeave() {
    if (!active() || st.dirty.size === 0) return;
    const answers = [...st.dirty].map((id) => ({ question_id: id, answer_text: st.answers.get(id) ?? '' }));
    try {
      fetch(`/api/student/submissions/${submissionId}/answers`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
        credentials: 'same-origin',
        keepalive: true,
      }).catch(() => {});
    } catch { /* ignore */ }
  }

  /* --------------------------------------------------------------- timer */

  function updateClock() {
    const remaining = st.deadlineMs - serverNow();
    const valEl = $('#timer-value');
    const timerEl = $('#hud-timer');
    if (valEl) valEl.textContent = fmtCountdown(Math.max(0, remaining));
    if (timerEl) {
      const sec = Math.ceil(remaining / 1000);
      timerEl.dataset.state = sec <= 60 ? 'danger' : (sec <= 300 ? 'warn' : 'ok');
    }
    if (remaining <= 0 && active()) {
      st.finalized = true;
      lockInputs();
      attemptFinalize();
    }
  }

  function showOverlay(message) {
    let el = $('#exam-overlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'exam-overlay';
      el.className = 'exam-overlay';
      el.innerHTML = `<div class="overlay-card"><span class="spinner spinner-lg"></span><div class="overlay-title"></div><div class="overlay-sub">Keep this tab open while we confirm your submission.</div><button type="button" class="btn btn-primary" data-x="retry" hidden>Try again</button></div>`;
      examRoot.appendChild(el);
    }
    el.querySelector('.overlay-title').textContent = message;
    return {
      setMessage(m) { el.querySelector('.overlay-title').textContent = m; },
      showRetry(fn) {
        const sp = el.querySelector('.spinner');
        const b = el.querySelector('[data-x="retry"]');
        if (sp) sp.style.display = 'none';
        b.hidden = false;
        b.onclick = () => { b.hidden = true; if (sp) sp.style.display = ''; fn(); };
      },
    };
  }

  let finalizing = false;

  async function attemptFinalize() {
    if (finalizing || st.submitted) return;
    finalizing = true;
    const overlay = showOverlay('Time’s up — submitting your exam…');
    for (let i = 0; i < 4; i += 1) {
      try {
        const res = await api('POST', `/api/student/submissions/${submissionId}/submit`, { reason: 'timeout' }, { keepalive: true });
        finalizing = false;
        finishWith(res.submission);
        return;
      } catch (err) {
        if (err.data && err.data.submission) { finalizing = false; finishWith(err.data.submission); return; }
        overlay.setMessage(i < 3 ? 'Connection lost — retrying to submit your exam…' : 'Still offline. Your saved answers are safe.');
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    finalizing = false;
    overlay.setMessage('Could not reach the server to confirm your submission.');
    overlay.showRetry(() => attemptFinalize());
  }

  function finishWith(submission) {
    if (st.submitted) return;
    st.submitted = true;
    st.status = submission.status || 'submitted';
    teardown();
    renderSubmitted(root, {
      submission,
      exam,
      threshold: st.threshold,
      resultsReleased: !!session.results_released,
    });
  }

  /* ------------------------------------------------------------ violations */

  let awayClearTimer = null;
  let pendingHiddenTimer = null;

  function onVisibility() {
    if (!active()) return;
    if (document.hidden) {
      if (st.leaving) return;
      // Wait a beat before reporting: a reload or page close also flips visibility
      // to hidden, but the page unloads (pagehide) before this timer fires — and
      // reloads are explicitly allowed to resume without penalty.
      clearTimeout(pendingHiddenTimer);
      pendingHiddenTimer = setTimeout(() => {
        if (active() && document.hidden && !st.leaving) markAway('tab_switch');
      }, 300);
    } else {
      clearTimeout(pendingHiddenTimer);
      clearTimeout(awayClearTimer);
      st.leaving = false;
      awayClearTimer = setTimeout(() => { if (!document.hidden) st.away = false; }, 450);
    }
  }

  function onWindowBlur() {
    if (!active()) return;
    setTimeout(() => {
      if (!active() || st.leaving) return;
      if (document.hidden) return; // tab switch — handled by visibilitychange
      if (document.hasFocus()) return;
      markAway('window_blur');
    }, 260);
  }

  function onWindowFocus() {
    if (!active()) return;
    st.leaving = false;
    clearTimeout(awayClearTimer);
    awayClearTimer = setTimeout(() => { if (document.hasFocus() && !document.hidden) st.away = false; }, 350);
  }

  function markAway(type) {
    if (!active() || st.away) return;
    st.away = true;
    reportViolation(type);
  }

  function showViolationToast(type) {
    const wrap = $('#exam-toasts');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'exam-toast';
    el.innerHTML = `
      <span class="exam-toast-ic">${icon('alert-triangle', 18)}</span>
      <div class="exam-toast-body">
        <b>Violation recorded — ${esc(VIOLATION_LABEL[type] || type)}</b>
        <span>${st.violationCount} of ${st.threshold} recorded. Reaching ${st.threshold} will auto-submit your exam.</span>
      </div>`;
    wrap.appendChild(el);
    while (wrap.children.length > 2) wrap.firstElementChild.remove();
    setTimeout(() => {
      if (el.isConnected) {
        el.classList.add('is-out');
        setTimeout(() => el.remove(), 250);
      }
    }, 6000);
  }

  async function reportViolation(type) {
    try {
      const res = await api('POST', `/api/student/submissions/${submissionId}/violations`, { type }, { keepalive: true });
      if (st.submitted) return;
      st.violationCount = res.violation_count;
      st.threshold = res.threshold;
      updateViolationHud();
      if (res.locked) { finishWith(res.submission); return; }
      showViolationToast(type);
    } catch (err) {
      if (err.data && err.data.submission) finishWith(err.data.submission);
      else if (active()) setSaveState('error');
    }
  }

  /* ---------------------------------------------------------------- submit */

  function askSubmit() {
    if (!active() || st.submitting) return;
    const answered = questions.filter((q) => (st.answers.get(q.id) ?? '').trim().length > 0).length;
    const unanswered = questions.length - answered;
    openModal({
      title: 'Submit exam?',
      body: `
        <p class="modal-text">You have answered <b>${answered}</b> of <b>${questions.length}</b> question${questions.length === 1 ? '' : 's'}.${unanswered ? ` <b>${unanswered}</b> still ${unanswered === 1 ? 'has' : 'have'} no answer.` : ''}</p>
        <p class="modal-text">Once you submit you can’t edit your answers or start this exam again. Time left: <b>${esc(fmtCountdown(st.deadlineMs - serverNow()))}</b>.</p>`,
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">Keep writing</button>
          <button type="button" class="btn btn-primary" data-x="ok">Submit exam</button>`);
        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());
        ctl.actionsEl.querySelector('[data-x="ok"]').addEventListener('click', () => { ctl.close(); manualSubmit(); });
      },
    });
  }

  async function manualSubmit() {
    if (!active() || st.submitting) return;
    st.submitting = true;
    setSubmitDisabled(true);
    const ok = await flushSave();
    if (!ok) {
      st.submitting = false;
      setSubmitDisabled(false);
      if (active()) toast('Couldn’t save your latest changes. Check your connection and try again.', 'error');
      return;
    }
    if (!active()) { st.submitting = false; return; }
    try {
      const res = await api('POST', `/api/student/submissions/${submissionId}/submit`, {}, { keepalive: true });
      st.submitting = false;
      finishWith(res.submission);
    } catch (err) {
      st.submitting = false;
      setSubmitDisabled(false);
      if (err.data && err.data.submission) { finishWith(err.data.submission); return; }
      toast(err.message || 'Could not submit. Please try again.', 'error');
    }
  }

  /* ------------------------------------------------------------- listeners */

  function onBeforeUnload(e) {
    if (active()) {
      // The student may be reloading (allowed — the attempt resumes) or leaving.
      // Mark the transition so the visibility/blur handlers don't count it.
      st.leaving = true;
      clearTimeout(pendingHiddenTimer);
      setTimeout(() => { st.leaving = false; }, 2500); // in case they cancel the prompt
      e.preventDefault();
      e.returnValue = '';
    }
  }

  function onPageHide() {
    st.leaving = true;
    clearTimeout(pendingHiddenTimer);
    flushOnLeave();
  }

  examRoot.querySelectorAll('.q-answer').forEach((ta) => {
    autoGrow(ta);
    ta.addEventListener('input', () => {
      const qid = Number(ta.dataset.qid);
      if (!active()) return;
      st.answers.set(qid, ta.value);
      st.dirty.add(qid);
      autoGrow(ta);
      updateWordCount(ta);
      updateRailFor(qid);
      setSaveState('unsaved');
    });
  });

  $('#rail-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-goto]');
    if (!btn) return;
    const card = $(`#q-${btn.dataset.goto}`);
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const ta = card.querySelector('.q-answer');
    if (ta && active()) ta.focus({ preventScroll: true });
  });

  $('#submit-top').addEventListener('click', askSubmit);
  $('#submit-bottom').addEventListener('click', askSubmit);

  const block = (e) => e.preventDefault();
  examRoot.addEventListener('copy', block);
  examRoot.addEventListener('cut', block);
  examRoot.addEventListener('contextmenu', block);
  examRoot.addEventListener('drop', block);
  examRoot.addEventListener('dragstart', block);
  examRoot.addEventListener('paste', (e) => {
    e.preventDefault();
    if (active()) reportViolation('paste_attempt');
  });
  examRoot.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const key = (e.key || '').toLowerCase();
    if (key === 'c' || key === 'x') e.preventDefault();
    // Ctrl/Meta+V is deliberately not blocked here: the paste event fires, is
    // cancelled, and logged as a violation.
  });

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('focus', onWindowFocus);
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('pagehide', onPageHide);

  function teardown() {
    if (tornDown) return;
    tornDown = true;
    st.timers.forEach((t) => clearInterval(t));
    clearTimeout(awayClearTimer);
    clearTimeout(pendingHiddenTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('focus', onWindowFocus);
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('pagehide', onPageHide);
    flushOnLeave();
  }
  ctx.onCleanup(teardown);

  st.timers.push(setInterval(updateClock, 250));
  st.timers.push(setInterval(autosaveTick, AUTOSAVE_MS));
  updateClock();
  updateViolationHud();
}
