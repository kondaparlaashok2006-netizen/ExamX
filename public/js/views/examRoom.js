import { api, serverNow } from '../api.js';
import { refresh } from '../core.js';
import {
  autoReasonSentence, autoReasonText, esc, fmtClock, fmtCountdown, fmtDateTime, fmtDuration, fmtWindow, footerCredit,
  icon, openModal, setRole, toast,
} from '../ui.js';

const VIOLATION_LABEL = {
  tab_switch: 'Tab switch', window_blur: 'App / window switch', paste_attempt: 'Paste attempt', fullscreen_exit: 'Fullscreen exit',
};
const AUTOSAVE_MS = 20000;
const MAX_DIAGRAM_DIM = 1280;
const CAMERA_USE_MAX_MS = 90000;
const CAMERA_CLOSE_EVENT_GRACE_MS = 1500;

function wordCount(text) {
  const t = String(text || '').trim();
  return t ? t.split(/\s+/).length : 0;
}

function fsElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function fsSupported() {
  const el = document.documentElement;
  const canRequest = !!(el.requestFullscreen || el.webkitRequestFullscreen);
  const enabled = document.fullscreenEnabled !== false && document.webkitFullscreenEnabled !== false;
  return canRequest && enabled;
}

async function requestFullscreenNow() {
  const el = document.documentElement;
  try {
    if (el.requestFullscreen) {
      const p = el.requestFullscreen({ navigationUI: 'hide' });
      if (p && typeof p.then === 'function') await p;
      return true;
    }
    if (el.webkitRequestFullscreen) {
      el.webkitRequestFullscreen();
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function exitFullscreenNow() {
  try {
    const p = document.exitFullscreen ? document.exitFullscreen() : (document.webkitExitFullscreen ? document.webkitExitFullscreen() : null);
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch { /* ignore */ }
}

function cameraErrorMessage(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission was blocked. Allow camera access for this site in your browser settings, then try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'The camera is busy or could not be opened. Close other apps using the camera and try again.';
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return 'This device’s camera does not support the requested mode.';
  }
  if (name === 'SecurityError') {
    return 'Camera access needs a secure (HTTPS) connection. Open ExamX over HTTPS and try again.';
  }
  return 'Could not start the camera. Check that this device has a camera and that camera access is allowed.';
}

async function requestCameraPermissionBeforeExam() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    toast('This browser can’t open the camera here. Use a browser with camera support over HTTPS (Chrome, Edge, Safari or Firefox).', 'error');
    return false;
  }
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    return true;
  } catch (err) {
    toast(cameraErrorMessage(err), 'error');
    return false;
  } finally {
    if (stream) stream.getTracks().forEach((track) => { try { track.stop(); } catch { /* ignore */ } });
  }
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
  const mcqCount = data.questions.filter((q) => q.question_type === 'mcq').length;
  const essayCount = data.questions.length - mcqCount;
  const hasDiagram = data.questions.some((q) => q.requires_diagram);
  const hasFullscreen = fsSupported();
  root.innerHTML = `
    <div class="exam-message-wrap exam-brief-wrap">
      <div class="card exam-brief">
        <a class="back-link" href="/student" data-link>${icon('arrow-left', 16)} My exams</a>
        <div class="eyebrow">${esc(e.subject)} · ${esc(e.class_section)}</div>
        <h1 class="brief-title">${esc(e.title)}</h1>
        <div class="brief-meta">
          <div>${icon('calendar', 17)}<div><span>Exam window</span><b>${esc(fmtWindow(e.start_at, e.end_at))}</b></div></div>
          <div>${icon('clock', 17)}<div><span>Duration</span><b>${esc(fmtDuration(e.duration_minutes))} per attempt</b></div></div>
          <div>${icon('file', 17)}<div><span>Questions</span><b>${data.questions.length} question${data.questions.length === 1 ? '' : 's'}${mcqCount ? ` · ${mcqCount} multiple choice` : ''}${essayCount ? ` · ${essayCount} essay` : ''} · ${totalMarks} marks</b></div></div>
          <div>${icon('shield', 17)}<div><span>Violation limit</span><b>${e.violation_threshold} violation${e.violation_threshold === 1 ? '' : 's'}</b></div></div>
        </div>
        <div class="brief-rules">
          <h3>Before you begin</h3>
          <ul>
            <li>${icon('lock', 17)}<span><b>One attempt only.</b> You can’t restart. If you reload or lose your connection, you’ll resume exactly where you left off.</span></li>
            <li>${icon('clock', 17)}<span><b>The timer is synced to the server</b>, not your device. ${hasDiagram ? 'It starts when you begin the exam after camera permission is checked.' : 'It starts the moment you click Start.'} When it reaches zero — or when the exam window closes, whichever comes first — your exam is submitted automatically.</span></li>
            <li>${icon('shield', 17)}<span><b>Stay in this tab.</b> Tab switches, switching to another app and paste attempts are each recorded as a violation. Reaching <b>${e.violation_threshold}</b> auto-submits your exam.</span></li>
            ${hasFullscreen ? `<li>${icon('maximize', 17)}<span><b>Fullscreen is enforced.</b> The exam runs in fullscreen — leaving fullscreen is recorded as a violation (just like switching tabs) and you’ll be asked to re-enter fullscreen straight away.</span></li>` : ''}
            ${mcqCount ? `<li>${icon('check-circle', 17)}<span><b>Multiple-choice questions are auto-scored</b> against the correct option. Wrong and unanswered questions score 0 — there is no negative marking.</span></li>` : ''}
            ${hasDiagram ? `<li>${icon('camera', 17)}<span><b>Some questions need a diagram photo.</b> Allow camera access before the exam starts. When a question says “Diagram photo required”, draw your diagram on paper and capture it with your device camera — it is attached to that question’s answer.</span></li>` : ''}
            <li>${icon('clipboard', 17)}<span><b>Copy, cut, paste and right-click are disabled</b> while you answer — including paste and keyboard-suggestion insertions on mobile keyboards. Answers can only be typed.</span></li>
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
    btn.innerHTML = hasDiagram ? 'Checking camera…' : 'Starting…';
    try {
      if (hasDiagram && !await requestCameraPermissionBeforeExam()) {
        btn.disabled = false;
        btn.innerHTML = `${icon('play', 18)} Start exam`;
        return;
      }
      if (ctx.isStale()) return;
      btn.innerHTML = 'Starting…';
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
      text: err.status === 404 ? 'This exam doesn’t exist or isn’t available for your branch and year.' : err.message,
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
    return [q.id, a ? (a.answer_text || '') : ''];
  }));
  const selectedMap = new Map(questions.map((q) => {
    const a = session.answers.find((x) => x.question_id === q.id);
    return [q.id, a && a.selected_option ? String(a.selected_option).toUpperCase() : ''];
  }));
  const diagramMap = new Map();
  for (const a of session.answers) {
    if (a.diagram_image) diagramMap.set(a.question_id, { image: a.diagram_image, savedAt: a.diagram_saved_at || null });
  }

  const st = {
    answers: answerMap,
    selected: selectedMap,
    diagrams: diagramMap,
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
    timeoutStarted: false,
    timers: [],
    fsSupported: fsSupported(),
    fsEver: !!fsElement(),
    lastPasteViolationAt: 0,
    cameraUse: null,
    cameraIgnoreUntil: 0,
    cameraReturnPending: false,
  };
  const active = () => !st.submitted && st.status === 'in_progress' && !st.finalized;
  let activeCameraModal = null;
  const $ = (sel) => root.querySelector(sel);
  const activeSave = { p: null };
  let tornDown = false;

  const questionById = new Map(questions.map((q) => [q.id, q]));
  const initialText = (qid) => st.answers.get(qid) ?? '';
  const initialSelected = (qid) => st.selected.get(qid) ?? '';
  const isAnswered = (qid) => {
    const q = questionById.get(qid);
    if (q && q.question_type === 'mcq') return !!st.selected.get(qid);
    return (st.answers.get(qid) ?? '').trim().length > 0 || st.diagrams.has(qid);
  };
  const endsWithWindow = Math.abs(st.deadlineMs - st.examEndMs) < 1000;

  /* ------------------------------------------------------------- shell html */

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
          ${questions.map((q, i) => `<button type="button" class="rail-btn ${isAnswered(q.id) ? 'is-answered' : ''}" data-goto="${q.id}" aria-label="Go to question ${i + 1}">${i + 1}</button>`).join('')}
        </div>
        <div class="rail-legend"><span><i class="dot dot-answered"></i>Answered</span><span><i class="dot"></i>Empty</span></div>
        <button type="button" class="btn btn-primary btn-block" id="submit-top">Submit exam</button>
      </aside>

      <main class="exam-main" id="exam-main">
        ${endsWithWindow ? `<div class="exam-deadline-note">${icon('flag', 15)}<span>Your attempt ends at <b>${esc(fmtDateTime(session.deadline_at))}</b>, when the exam window closes — even if time remains on your timer.</span></div>` : ''}
        <div class="exam-notice">${icon('info', 15)}<span>Answers autosave every 20 seconds. Copy, cut, paste, right-click and keyboard suggestions are disabled during this exam${st.fsSupported ? ' — stay in fullscreen' : ''}.</span></div>
        ${questions.map((q) => `
          <article class="q-card card" id="q-${q.id}" data-qid="${q.id}">
            <header class="q-card-head">
              <span class="q-index">Question ${q.position}</span>
              <span class="q-marks">${q.max_marks} mark${q.max_marks === 1 ? '' : 's'}</span>
            </header>
            <div class="q-text">${esc(q.question_text)}</div>
            ${q.question_type === 'mcq' ? `
            <div class="q-mcq" role="radiogroup" aria-label="Options for question ${q.position}">
              ${(q.options || []).map((opt, j) => {
    const letter = 'ABCDEF'[j];
    return `
                <label class="q-mcq-opt">
                  <input type="radio" class="q-option-input" name="q-${q.id}" value="${letter}" data-qid="${q.id}" ${initialSelected(q.id) === letter ? 'checked' : ''}>
                  <span class="q-opt-letter">${letter}</span>
                  <span class="q-opt-text">${esc(opt)}</span>
                </label>`;
  }).join('')}
            </div>` : ''}
            ${q.requires_diagram ? `
            <div class="q-diagram" data-diagram="${q.id}">
              <div class="q-diagram-head">${icon('camera', 16)}<span><b>Diagram photo required</b> — draw your diagram on paper, then capture it with your device camera. It is attached to this answer alongside your answer.</span></div>
              <div class="q-diagram-body">
                <div class="q-diagram-thumb-wrap" id="diag-thumb-${q.id}"></div>
                <div class="q-diagram-actions">
                  <button type="button" class="btn btn-secondary btn-sm" data-diagram-capture="${q.id}">${icon('camera', 15)} <span id="diag-btn-text-${q.id}">Capture diagram</span></button>
                  <button type="button" class="btn btn-ghost btn-sm btn-ghost-danger" data-diagram-remove="${q.id}" hidden>Remove photo</button>
                </div>
              </div>
              <div class="q-diagram-status" id="diag-status-${q.id}"></div>
            </div>` : ''}
            ${q.question_type === 'mcq' ? `
            <footer class="q-card-foot">
              <span class="q-words" id="words-${q.id}">${initialSelected(q.id) ? `Selected ${esc(initialSelected(q.id))}` : 'Select one option'}</span>
              <span class="q-autosave-hint">Scored automatically</span>
            </footer>` : `
            <textarea class="q-answer" id="ans-${q.id}" data-qid="${q.id}" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" placeholder="Write your answer here…" aria-label="Answer for question ${q.position}">${esc(initialText(q.id))}</textarea>
            <footer class="q-card-foot">
              <span class="q-words" id="words-${q.id}">${wordCount(initialText(q.id))} words</span>
              <span class="q-autosave-hint">Autosaves automatically</span>
            </footer>`}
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

  function updateSelectedLabel(qid) {
    const q = questionById.get(qid);
    if (!q || q.question_type !== 'mcq') return;
    const el = $(`#words-${qid}`);
    if (el) el.textContent = st.selected.get(qid) ? `Selected ${st.selected.get(qid)}` : 'Select one option';
  }

  function updateRailFor(qid) {
    const btn = examRoot.querySelector(`.rail-btn[data-goto="${qid}"]`);
    if (!btn) return;
    btn.classList.toggle('is-answered', isAnswered(qid));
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
    examRoot.querySelectorAll('.q-option-input').forEach((r) => { r.disabled = true; });
    examRoot.querySelectorAll('[data-diagram-capture], [data-diagram-remove]').forEach((b) => { b.disabled = true; });
    setSubmitDisabled(true);
  }

  /* ----------------------------------------------------------- save / sync */

  const currentValue = (id) => {
    const q = questionById.get(id);
    if (q && q.question_type === 'mcq') return st.selected.get(id) ?? '';
    return st.answers.get(id) ?? '';
  };

  const answerPayloadFor = (id) => {
    const q = questionById.get(id);
    if (q && q.question_type === 'mcq') return { question_id: id, selected_option: st.selected.get(id) || null };
    return { question_id: id, answer_text: st.answers.get(id) ?? '' };
  };

  async function saveOnce() {
    if (!active() || st.dirty.size === 0) return true;
    const ids = [...st.dirty];
    const sent = new Map(ids.map((id) => [id, currentValue(id)]));
    setSaveState('saving');
    try {
      const res = await api('PUT', `/api/student/submissions/${submissionId}/answers`, {
        answers: ids.map((id) => answerPayloadFor(id)),
      }, { keepalive: true });
      for (const [id, val] of sent) {
        if (currentValue(id) === val) st.dirty.delete(id);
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
    const answers = [...st.dirty].map((id) => answerPayloadFor(id));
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
    if (remaining <= 0 && active() && !st.timeoutStarted) {
      timeoutSubmit();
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

  async function timeoutSubmit() {
    if (st.timeoutStarted || st.submitted) return;
    st.timeoutStarted = true;
    lockInputs();
    // Flush any last-second answer (essay text or a newly selected MCQ option)
    // before the server-side auto-submit locks the attempt.
    if (st.dirty.size > 0 && active()) {
      try { await flushSave(); } catch { /* attemptFinalize retries submission */ }
    }
    if (st.submitted) return;
    st.finalized = true;
    attemptFinalize();
  }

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

  function cameraEventsSuppressed() {
    return !!st.cameraUse || Date.now() < st.cameraIgnoreUntil;
  }

  function onVisibility() {
    if (!active() || cameraEventsSuppressed()) return;
    if (document.hidden) {
      if (st.leaving) return;
      // Wait a beat before reporting: a reload or page close also flips visibility
      // to hidden, but the page unloads (pagehide) before this timer fires — and
      // reloads are explicitly allowed to resume without penalty.
      clearTimeout(pendingHiddenTimer);
      pendingHiddenTimer = setTimeout(() => {
        if (active() && !cameraEventsSuppressed() && document.hidden && !st.leaving) markAway('tab_switch');
      }, 300);
    } else {
      clearTimeout(pendingHiddenTimer);
      clearTimeout(awayClearTimer);
      st.leaving = false;
      awayClearTimer = setTimeout(() => { if (!document.hidden) st.away = false; }, 450);
    }
  }

  function onWindowBlur() {
    if (!active() || cameraEventsSuppressed()) return;
    setTimeout(() => {
      if (!active() || cameraEventsSuppressed() || st.leaving) return;
      if (document.hidden) return; // tab switch — handled by visibilitychange
      if (document.hasFocus()) return;
      markAway('window_blur');
    }, 260);
  }

  function onWindowFocus() {
    if (!active() || cameraEventsSuppressed()) return;
    st.leaving = false;
    clearTimeout(awayClearTimer);
    awayClearTimer = setTimeout(() => { if (document.hasFocus() && !document.hidden) st.away = false; }, 350);
  }

  function markAway(type) {
    if (!active() || cameraEventsSuppressed() || st.away) return;
    st.away = true;
    reportViolation(type);
  }

  function reportPasteViolation() {
    const nowMs = Date.now();
    if (nowMs - st.lastPasteViolationAt < 700) return;
    st.lastPasteViolationAt = nowMs;
    if (active()) reportViolation('paste_attempt');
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

  /* ------------------------------------------------------------ fullscreen */

  function showFsGate(buttonLabel = 'Enter fullscreen to continue') {
    if (!st.fsSupported) return;
    const existing = $('#fs-gate');
    if (existing) {
      const button = existing.querySelector('#fs-gate-btn');
      if (button) button.innerHTML = `${icon('maximize', 18)} ${buttonLabel}`;
      return;
    }
    const gate = document.createElement('div');
    gate.id = 'fs-gate';
    gate.className = 'fs-gate';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.setAttribute('aria-label', 'Fullscreen required');
    gate.innerHTML = `
      <div class="fs-gate-card">
        <div class="fs-gate-ic">${icon('maximize', 30)}</div>
        <h2 class="fs-gate-title">Fullscreen is required</h2>
        <p class="fs-gate-text">${buttonLabel === 'Return to exam' ? 'Return to fullscreen to continue your exam.' : 'This exam runs in fullscreen. Leaving fullscreen is recorded as a violation, just like switching tabs or apps.'}</p>
        <button type="button" class="btn btn-primary btn-lg" id="fs-gate-btn">${icon('maximize', 18)} ${buttonLabel}</button>
        <p class="fs-gate-sub">Your timer keeps running. Return to fullscreen to keep answering.</p>
      </div>`;
    examRoot.appendChild(gate);
    gate.querySelector('#fs-gate-btn').addEventListener('click', async () => {
      const ok = await requestFullscreenNow();
      setTimeout(() => {
        if (fsElement()) { hideFsGate(); st.fsEver = true; return; }
        if (!ok) {
          // The browser refused or does not really support fullscreen (e.g. an
          // embedded or headless environment): continue without gating.
          st.fsSupported = false;
          hideFsGate();
          toast('Fullscreen isn’t available in this browser — continuing without fullscreen.', 'warning');
        }
      }, 350);
    });
    setTimeout(() => { const b = gate.querySelector('#fs-gate-btn'); if (b) b.focus(); }, 30);
  }

  function hideFsGate() {
    const gate = $('#fs-gate');
    if (gate) gate.remove();
  }

  function onFullscreenChange() {
    if (!st.fsSupported || tornDown) return;
    if (st.cameraUse) {
      st.fsEver = !!fsElement();
      return;
    }
    if (Date.now() < st.cameraIgnoreUntil) {
      if (fsElement()) {
        st.fsEver = true;
        st.cameraReturnPending = false;
        hideFsGate();
      } else {
        st.fsEver = false;
        st.cameraReturnPending = true;
        showFsGate('Return to exam');
      }
      return;
    }
    if (fsElement()) {
      st.fsEver = true;
      st.cameraReturnPending = false;
      hideFsGate();
      return;
    }
    // Left fullscreen.
    if (!active() || st.leaving) return;
    if (st.fsEver) {
      st.fsEver = false; // one violation per exit, re-armed after re-entering fullscreen
      reportViolation('fullscreen_exit');
    }
    showFsGate();
    // Immediate re-prompt; without a user gesture the browser may refuse — the
    // gate button is the one-tap way back in.
    requestFullscreenNow().then((ok) => {
      if (ok) setTimeout(() => { if (fsElement()) { hideFsGate(); st.fsEver = true; } }, 250);
    });
  }

  function restoreFullscreenAfterCamera() {
    if (!st.fsSupported || tornDown || !active()) return;
    if (fsElement()) {
      st.fsEver = true;
      st.cameraReturnPending = false;
      hideFsGate();
      return;
    }
    st.fsEver = false;
    st.cameraReturnPending = true;
    showFsGate('Return to exam');
    requestFullscreenNow().then((ok) => {
      if (fsElement()) {
        st.fsEver = true;
        st.cameraReturnPending = false;
        hideFsGate();
      } else if (!ok) {
        showFsGate('Return to exam');
      }
    });
  }

  async function initFullscreen() {
    if (!st.fsSupported) return;
    if (fsElement()) { st.fsEver = true; return; }
    await requestFullscreenNow();
    setTimeout(() => {
      if (tornDown || !active() || !st.fsSupported) return;
      if (fsElement()) { st.fsEver = true; hideFsGate(); return; }
      showFsGate();
    }, 250);
  }

  /* ---------------------------------------------------------- diagram photo */

  function renderDiagram(qid) {
    const d = st.diagrams.get(qid);
    const box = $(`#diag-thumb-${qid}`);
    const removeBtn = examRoot.querySelector(`[data-diagram-remove="${qid}"]`);
    const btnText = $(`#diag-btn-text-${qid}`);
    const status = $(`#diag-status-${qid}`);
    if (box) {
      box.innerHTML = d
        ? `<img class="q-diagram-img" src="${esc(d.image)}" alt="Diagram photo attached to this answer">`
        : `<div class="q-diagram-empty">${icon('camera', 22)}<span>No diagram photo yet</span></div>`;
    }
    if (btnText) btnText.textContent = d ? 'Retake diagram' : 'Capture diagram';
    if (removeBtn) removeBtn.hidden = !d;
    if (status) {
      status.textContent = d && d.savedAt
        ? `Diagram photo saved at ${fmtClock(d.savedAt)} — attached to this answer.`
        : (d ? 'Diagram photo attached to this answer.' : '');
    }
  }

  function stopStream(holder) {
    if (holder.stream) {
      holder.stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } });
      holder.stream = null;
    }
  }

  function openCameraModal(q) {
    if (!active() || st.cameraUse) return;
    clearTimeout(pendingHiddenTimer);
    clearTimeout(awayClearTimer);
    const cameraUse = { startedAt: Date.now(), timer: null, finished: false };
    st.cameraUse = cameraUse;
    const holder = { stream: null, captured: null };
    let closed = false;
    let modalEl = null;
    let modalActions = null;
    let modal = null;
    let cameraOutcome = 'cancelled';

    function finishCameraUse(outcome) {
      if (cameraUse.finished) return;
      cameraUse.finished = true;
      clearTimeout(cameraUse.timer);
      if (st.cameraUse === cameraUse) st.cameraUse = null;
      st.cameraIgnoreUntil = Date.now() + CAMERA_CLOSE_EVENT_GRACE_MS;
      const durationMs = Math.min(CAMERA_USE_MAX_MS, Math.max(0, Date.now() - cameraUse.startedAt));
      api('POST', `/api/student/submissions/${submissionId}/camera-uses`, {
        question_id: q.id,
        duration_ms: durationMs,
        outcome,
      }).catch((err) => {
        console.error('Could not record camera use:', err);
        if (active()) toast(err.message || 'Could not record camera use.', 'error');
      });
      restoreFullscreenAfterCamera();
    }

    cameraUse.timer = setTimeout(() => {
      if (closed) return;
      cameraOutcome = 'timed_out';
      if (modal) modal.close();
      toast('Camera use ended after 90 seconds. Return to the exam to continue.', 'warning');
    }, CAMERA_USE_MAX_MS);

    function showError(msg) {
      const box = modalEl.querySelector('#cam-error');
      if (box) { box.textContent = msg; box.hidden = !msg; }
    }

    function setLoading(text) {
      const el = modalEl.querySelector('#cam-loading');
      const t = modalEl.querySelector('#cam-loading-text');
      if (el) el.hidden = !text;
      if (t && text) t.textContent = text;
    }

    async function startCamera() {
      const video = modalEl.querySelector('#cam-video');
      const captureBtn = modalActions.querySelector('[data-x="capture"]');
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        cameraOutcome = 'failed';
        setLoading('');
        showError('This browser can’t open the camera here. Use a browser with camera support over HTTPS (Chrome, Edge, Safari or Firefox).');
        return;
      }
      showError('');
      setLoading('Starting camera…');
      if (captureBtn) captureBtn.disabled = true;
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch (err2) {
          if (closed) return;
          cameraOutcome = 'failed';
          setLoading('');
          showError(cameraErrorMessage(err2));
          return;
        }
      }
      if (closed) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      holder.stream = stream;
      video.srcObject = stream;
      try { await video.play(); } catch { /* autoplay/playsinline handled by browser */ }
      if (closed) return;
      setLoading('');
      if (captureBtn) captureBtn.disabled = false;
      const hint = modalEl.querySelector('#cam-hint');
      if (hint) hint.textContent = 'Point your device camera at your hand-drawn diagram, then tap “Capture photo”.';
    }

    function showLive() {
      const video = modalEl.querySelector('#cam-video');
      const shot = modalEl.querySelector('#cam-shot');
      if (video) video.hidden = false;
      if (shot) { shot.hidden = true; shot.removeAttribute('src'); }
    }

    function setCapturedActions() {
      modalActions.innerHTML = `
        <button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>
        <button type="button" class="btn btn-secondary" data-x="retake">Retake</button>
        <button type="button" class="btn btn-primary" data-x="use">Use photo</button>`;
      modalActions.querySelector('[data-x="cancel"]').addEventListener('click', () => modal.close());
      modalActions.querySelector('[data-x="retake"]').addEventListener('click', () => {
        holder.captured = null;
        showError('');
        showLive();
        setLiveActions();
        const video = modalEl.querySelector('#cam-video');
        if (video && holder.stream) {
          video.play().then(() => {
            const captureBtn = modalActions.querySelector('[data-x="capture"]');
            if (captureBtn) captureBtn.disabled = false;
          }).catch(() => startCamera());
        } else {
          startCamera();
        }
      });
      modalActions.querySelector('[data-x="use"]').addEventListener('click', usePhoto);
    }

    function setLiveActions() {
      modalActions.innerHTML = `
        <button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>
        <button type="button" class="btn btn-primary" data-x="capture" disabled>Capture photo</button>`;
      modalActions.querySelector('[data-x="cancel"]').addEventListener('click', () => modal.close());
      modalActions.querySelector('[data-x="capture"]').addEventListener('click', capture);
    }

    function capture() {
      const video = modalEl.querySelector('#cam-video');
      const shot = modalEl.querySelector('#cam-shot');
      showError('');
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) {
        showError('The camera isn’t ready yet. Wait a moment and tap “Capture photo” again.');
        return;
      }
      const scale = Math.min(1, MAX_DIAGRAM_DIM / Math.max(vw, vh));
      const w = Math.max(1, Math.round(vw * scale));
      const h = Math.max(1, Math.round(vh * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext('2d');
      g.drawImage(video, 0, 0, w, h);
      holder.captured = canvas.toDataURL('image/jpeg', 0.82);
      shot.src = holder.captured;
      shot.hidden = false;
      video.hidden = true;
      const hint = modalEl.querySelector('#cam-hint');
      if (hint) hint.textContent = 'Check the photo is clear and shows your whole diagram. Use photo to attach it, or retake.';
      setCapturedActions();
    }

    async function usePhoto() {
      if (!holder.captured) return;
      const btn = modalActions.querySelector('[data-x="use"]');
      if (btn && btn.disabled) return;
      if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
      showError('');
      try {
        const res = await api('PUT', `/api/student/submissions/${submissionId}/questions/${q.id}/diagram`, { image: holder.captured });
        if (closed) return;
        st.diagrams.set(q.id, { image: res.diagram_image, savedAt: res.diagram_saved_at });
        renderDiagram(q.id);
        updateRailFor(q.id);
        cameraOutcome = 'used';
        modal.close();
        toast(`Diagram photo attached to question ${q.position}.`, 'success');
      } catch (err) {
        if (err.data && err.data.submission) { modal.close(); finishWith(err.data.submission); return; }
        showError(err.message || 'Could not save the diagram photo. Please try again.');
        if (btn) { btn.disabled = false; btn.textContent = 'Use photo'; }
      }
    }

    modal = openModal({
      title: `Capture diagram — Question ${q.position}`,
      size: 'modal-md camera-modal',
      body: `
        <div class="camera-stage">
          <video id="cam-video" class="camera-video" autoplay playsinline muted></video>
          <img id="cam-shot" class="camera-shot" alt="Captured diagram preview" hidden>
          <div class="camera-loading" id="cam-loading"><span class="spinner"></span><span id="cam-loading-text">Starting camera…</span></div>
        </div>
        <p class="camera-hint" id="cam-hint">Point your device camera at your hand-drawn diagram, then tap “Capture photo”.</p>
        <div class="camera-error" id="cam-error" hidden></div>`,
      onMount(ctl) {
        modalEl = ctl.el;
        modalActions = ctl.actionsEl;
        setLiveActions();
        const captureBtn = ctl.actionsEl.querySelector('[data-x="capture"]');
        if (captureBtn) captureBtn.disabled = true;
        startCamera();
      },
      onClose() {
        closed = true;
        stopStream(holder);
        finishCameraUse(cameraOutcome);
        if (activeCameraModal === modal) activeCameraModal = null;
      },
    });
    activeCameraModal = modal;
    return modal;
  }

  async function removeDiagram(q) {
    if (!active() || !st.diagrams.has(q.id)) return;
    const btn = examRoot.querySelector(`[data-diagram-remove="${q.id}"]`);
    if (btn) btn.disabled = true;
    try {
      await api('DELETE', `/api/student/submissions/${submissionId}/questions/${q.id}/diagram`);
      st.diagrams.delete(q.id);
      renderDiagram(q.id);
      updateRailFor(q.id);
      toast(`Diagram photo removed from question ${q.position}.`, 'success');
    } catch (err) {
      if (err.data && err.data.submission) { finishWith(err.data.submission); return; }
      toast(err.message || 'Could not remove the diagram photo.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* ---------------------------------------------------------------- submit */

  function askSubmit() {
    if (!active() || st.submitting) return;
    const answered = questions.filter((q) => isAnswered(q.id)).length;
    const unanswered = questions.length - answered;
    const missingDiagrams = questions.filter((q) => q.requires_diagram && !st.diagrams.has(q.id));
    openModal({
      title: 'Submit exam?',
      body: `
        <p class="modal-text">You have answered <b>${answered}</b> of <b>${questions.length}</b> question${questions.length === 1 ? '' : 's'}.${unanswered ? ` <b>${unanswered}</b> still ${unanswered === 1 ? 'has' : 'have'} no answer.` : ''}</p>
        ${missingDiagrams.length ? `<p class="modal-text modal-warn">${icon('camera', 15)} Question${missingDiagrams.length === 1 ? '' : 's'} ${missingDiagrams.map((q) => q.position).join(', ')} still ${missingDiagrams.length === 1 ? 'has' : 'have'} no diagram photo — you can still go back and capture ${missingDiagrams.length === 1 ? 'it' : 'them'}.</p>` : ''}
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
      // Mark the transition so the visibility/blur/fullscreen handlers don't count it.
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

  examRoot.querySelectorAll('.q-option-input').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (!active() || !radio.checked) return;
      const qid = Number(radio.dataset.qid);
      st.selected.set(qid, radio.value);
      st.dirty.add(qid);
      updateSelectedLabel(qid);
      updateRailFor(qid);
      setSaveState('unsaved');
    });
  });

  questions.filter((q) => q.requires_diagram).forEach((q) => renderDiagram(q.id));

  examRoot.addEventListener('click', (e) => {
    const cap = e.target.closest('[data-diagram-capture]');
    if (cap) {
      const q = questions.find((x) => x.id === Number(cap.dataset.diagramCapture));
      if (q) openCameraModal(q);
      return;
    }
    const rem = e.target.closest('[data-diagram-remove]');
    if (rem) {
      const q = questions.find((x) => x.id === Number(rem.dataset.diagramRemove));
      if (q) removeDiagram(q);
    }
  });

  $('#rail-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-goto]');
    if (!btn) return;
    const card = $(`#q-${btn.dataset.goto}`);
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const ta = card.querySelector('.q-answer');
    if (ta && active()) ta.focus({ preventScroll: true });
    else {
      const radio = card.querySelector('.q-option-input');
      if (radio && active()) radio.focus({ preventScroll: true });
    }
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
    reportPasteViolation();
  });
  // Mobile keyboards don't always fire `paste` — block paste/drop/suggestion
  // insertions at the input-event level so the answer field only accepts typed characters.
  examRoot.addEventListener('beforeinput', (e) => {
    const t = e.target;
    if (!t || !t.classList || !t.classList.contains('q-answer')) return;
    if (!active()) return;
    const type = e.inputType || '';
    if (type === 'insertFromPaste' || type === 'insertFromDrop' || type === 'insertFromYank' || type === 'insertFromPasteAsQuotation') {
      e.preventDefault();
      reportPasteViolation();
      return;
    }
    if (type === 'insertReplacementText') {
      // Keyboard suggestion / autocorrect replacement — silently ignored.
      e.preventDefault();
    }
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
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('focus', onWindowFocus);
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('pagehide', onPageHide);

  function teardown() {
    if (tornDown) return;
    tornDown = true;
    if (activeCameraModal) activeCameraModal.close();
    st.timers.forEach((t) => clearInterval(t));
    clearTimeout(awayClearTimer);
    clearTimeout(pendingHiddenTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('fullscreenchange', onFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('focus', onWindowFocus);
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('pagehide', onPageHide);
    hideFsGate();
    if (fsElement()) exitFullscreenNow();
    flushOnLeave();
  }
  ctx.onCleanup(teardown);

  st.timers.push(setInterval(updateClock, 250));
  st.timers.push(setInterval(autosaveTick, AUTOSAVE_MS));
  updateClock();
  updateViolationHud();
  initFullscreen();
}
