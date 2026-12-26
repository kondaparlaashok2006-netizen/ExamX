import { api } from '../api.js';
import {
  autoReasonSentence, autoReasonText, backLink, esc, fmtClock, fmtDate, fmtDateTime, fmtDuration, icon, loadingBlock,
  progressBar, shell, toast, violationIcon, violationLabel,
} from '../ui.js';

export async function gradingView(root, ctx) {
  const subId = Number(ctx.params.id);
  let detail = null;
  let busy = false;
  let dirty = false;

  const onBeforeUnload = (e) => {
    if (dirty) { e.preventDefault(); e.returnValue = ''; }
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  ctx.onCleanup(() => window.removeEventListener('beforeunload', onBeforeUnload));

  const answerFor = (qid) => detail.answers.find((a) => a.question_id === qid) || { question_id: qid, answer_text: '', selected_option: null, marks_awarded: null, faculty_comment: null, diagram_image: null, diagram_saved_at: null };

  function diagramBlock(q, ans) {
    if (ans.diagram_image) {
      return `
        <div class="answer-diagram-wrap">
          <div class="answer-label">Captured diagram photo${ans.diagram_saved_at ? ` · ${esc(fmtDateTime(ans.diagram_saved_at))}` : ''}</div>
          <a href="${esc(ans.diagram_image)}" target="_blank" rel="noopener" class="answer-diagram-link" title="Open the diagram photo full size">
            <img class="answer-diagram" src="${esc(ans.diagram_image)}" alt="Diagram photo captured by the student for question ${q.position}">
          </a>
          <div class="hint">Click the photo to open it full size in a new tab.</div>
        </div>`;
    }
    if (q.requires_diagram) {
      return `<div class="answer-diagram-missing">${icon('camera', 15)} This question requires a diagram photo — the student did not capture one.</div>`;
    }
    return '';
  }

  function mcqBlock(q, ans) {
    const letters = 'ABCDEF';
    const selected = String(ans.selected_option || '').toUpperCase();
    const correct = String(q.correct_answer || '').toUpperCase();
    const isCorrect = !!selected && selected === correct;
    const optionsHtml = (q.options || []).map((opt, j) => {
      const letter = letters[j];
      const cls = [
        letter === correct ? 'is-correct' : '',
        letter === selected ? 'is-selected' : '',
        letter === selected && !isCorrect ? 'is-wrong' : '',
      ].filter(Boolean).join(' ');
      return `
        <li class="mcq-opt ${cls}">
          <span class="mcq-letter">${letter}</span>
          <span class="mcq-text">${esc(opt)}</span>
          <span class="mcq-tags">
            ${letter === correct ? '<span class="chip chip-live">Correct answer</span>' : ''}
            ${letter === selected ? `<span class="chip ${isCorrect ? 'chip-live' : 'chip-danger'}">Student chose this</span>` : ''}
          </span>
        </li>`;
    }).join('');
    const verdict = !selected
      ? '<span class="chip chip-muted">Unanswered · 0 marks</span>'
      : (isCorrect
        ? `<span class="chip chip-live">Correct · ${esc(ans.marks_awarded ?? q.max_marks)} / ${q.max_marks}</span>`
        : `<span class="chip chip-danger">Incorrect · ${esc(ans.marks_awarded ?? 0)} / ${q.max_marks}</span>`);
    return `
      <div class="answer-label">Student’s answer <span class="label-opt">multiple choice · auto-graded</span></div>
      <div class="mcq-verdict">${verdict}</div>
      <ul class="mcq-options-readonly">${optionsHtml}</ul>
      <div class="hint">Scored automatically against the saved correct answer (${esc(correct || '—')}). Wrong and unanswered multiple-choice questions score 0; there is no negative marking.</div>`;
  }

  function answerCard(q, ans, locked) {
    const isMcq = q.question_type === 'mcq';
    const hasAnswer = ans.answer_text && ans.answer_text.trim().length > 0;
    const marksVal = ans.marks_awarded === null || ans.marks_awarded === undefined ? '' : String(ans.marks_awarded);
    return `
      <article class="card answer-card" data-qid="${q.id}" data-max="${q.max_marks}" data-type="${isMcq ? 'mcq' : 'essay'}">
        <header class="answer-head">
          <div class="answer-no"><span class="q-dot">${q.position}</span> Question ${q.position}</div>
          <div class="answer-head-tags">
            ${isMcq ? '<span class="chip chip-info">Multiple choice · auto-graded</span>' : '<span class="chip chip-muted">Essay · manual grading</span>'}
            ${q.requires_diagram ? `<span class="chip chip-accent">${icon('camera', 12)} Diagram photo required</span>` : ''}
            <div class="answer-max">Max ${q.max_marks} mark${q.max_marks === 1 ? '' : 's'}</div>
          </div>
        </header>
        <div class="answer-q">${esc(q.question_text)}</div>
        ${!isMcq && q.model_answer ? `
        <details class="answer-model">
          <summary>Model / correct answer (your reference — not shown to students)</summary>
          <div class="answer-model-text">${esc(q.model_answer)}</div>
        </details>` : ''}
        ${isMcq ? mcqBlock(q, ans) : `
        <div class="answer-label">Student’s answer</div>
        <div class="answer-text ${hasAnswer ? '' : 'answer-empty'}">${hasAnswer ? esc(ans.answer_text) : 'No answer was written for this question.'}</div>
        ${diagramBlock(q, ans)}`}
        <div class="grade-grid">
          <div class="field grade-marks">
            <label class="label" for="marks-${q.id}">Marks awarded${isMcq ? ' <span class="label-opt">(auto-calculated)</span>' : ''}</label>
            <div class="marks-input">
              <input class="input grade-input" id="marks-${q.id}" type="number" inputmode="decimal" min="0" max="${q.max_marks}" step="0.5" placeholder="—" value="${esc(marksVal)}" ${(locked || isMcq) ? 'disabled' : ''} aria-label="Marks for question ${q.position}">
              <span class="marks-of">/ ${q.max_marks}</span>
            </div>
            <div class="field-error" id="err-${q.id}" hidden></div>
          </div>
          <div class="field grade-comment">
            <label class="label" for="comment-${q.id}">Comment <span class="label-opt">(optional)</span></label>
            <textarea class="textarea" id="comment-${q.id}" rows="2" maxlength="2000" placeholder="Feedback for this answer…" ${locked ? 'disabled' : ''}>${esc(ans.faculty_comment || '')}</textarea>
          </div>
        </div>
      </article>`;
  }

  function violationList(violations) {
    if (!violations.length) return '<p class="hint">No violations were recorded during this attempt.</p>';
    return `<ol class="violation-list">
      ${violations.map((v, i) => `
        <li>
          <span class="v-ic">${icon(violationIcon(v.type), 15)}</span>
          <div class="v-body">
            <div class="v-type">${esc(violationLabel(v.type))}</div>
            <div class="v-time">${esc(fmtDate(v.occurred_at))} · ${esc(fmtClock(v.occurred_at))}</div>
          </div>
          <span class="v-index">#${i + 1}</span>
        </li>`).join('')}
    </ol>`;
  }

  function cameraUseList(cameraUses) {
    if (!cameraUses.length) return '<p class="hint">No camera use was recorded during this attempt.</p>';
    const outcomeLabel = { used: 'used', cancelled: 'cancelled', timed_out: 'timed out', failed: 'failed' };
    return `<ol class="violation-list">
      ${cameraUses.map((use) => `
        <li>
          <span class="v-ic">${icon('camera', 15)}</span>
          <div class="v-body">
            <div class="v-type">Photo ${esc(outcomeLabel[use.outcome] || use.outcome)}${use.question_position ? ` · Question ${use.question_position}` : ''}</div>
            <div class="v-time">${esc(fmtDate(use.started_at))} · ${esc(fmtClock(use.started_at))} · ${Math.ceil(use.duration_ms / 1000)} sec</div>
          </div>
        </li>`).join('')}
    </ol>`;
  }

  function paint() {
    const sub = detail.submission;
    const exam = sub.exam;
    const locked = !detail.editable;
    const released = !!exam.results_released_at;
    const auto = sub.auto_submitted;
    const violations = detail.violations;
    const cameraUses = detail.camera_uses || [];
    const totalMax = detail.questions.reduce((n, q) => n + q.max_marks, 0);
    const timeTaken = sub.submitted_at ? fmtDuration(Math.max(1, Math.round((Date.parse(sub.submitted_at) - Date.parse(sub.started_at)) / 60000))) : '—';

    root.innerHTML = shell({
      role: 'faculty',
      active: 'exams',
      eyebrow: 'Grading',
      title: sub.student.name,
      subtitle: `
        <div class="sub-line">
          <span class="mono">${esc(sub.student.roll_number)}</span><span class="sub-dot">·</span><span>${esc(sub.student.email)}</span>
          <span class="sub-dot">·</span><span class="chip chip-accent">${esc(sub.student.class_section)}</span>
          <span class="sub-dot">·</span>${auto ? '<span class="chip chip-warn">Auto-submitted</span>' : '<span class="chip chip-info">Submitted</span>'}
          ${released ? '<span class="chip chip-released">Results released</span>' : ''}
        </div>`,
      actions: `<a class="btn btn-secondary" href="/faculty/exams/${exam.id}" data-link>${icon('arrow-left', 16)} Back to exam</a>`,
      content: `
        ${released ? `<div class="notice notice-info">${icon('lock', 18)}<div><b>Results released ${esc(fmtDateTime(exam.results_released_at))}.</b> Grading is locked for this exam — these marks and comments are already visible to the student.</div></div>` : ''}
        ${auto ? `<div class="notice notice-warn">${icon('alert-triangle', 18)}<div><b>Auto-submitted — ${esc(autoReasonText(sub.auto_submit_reason))}.</b> ${esc(autoReasonSentence(sub.auto_submit_reason))}</div></div>` : ''}

        <div class="grading-layout">
          <form id="grade-form" class="grading-main" novalidate>
            <div class="form-error" id="grade-error" hidden></div>
            ${detail.questions.map((q) => answerCard(q, answerFor(q.id), locked)).join('')}
            ${locked ? '' : `
              <div class="card card-pad grading-foot">
                <div>
                  <div class="cell-strong">Done with this submission?</div>
                  <div class="hint">You can revise marks any time before results are released for the exam.</div>
                </div>
                <div class="grading-foot-actions">
                  <span class="hint" id="save-hint">All changes saved.</span>
                  <button type="submit" class="btn btn-primary btn-lg" id="save-grades" disabled>${icon('check', 18)} Save grades</button>
                </div>
              </div>`}
          </form>

          <aside class="grading-side">
            <section class="card card-pad">
              <h3 class="side-title">Grading summary</h3>
              <div class="grade-summary">
                <div class="grade-summary-num"><span id="sum-graded">0</span><span class="grade-summary-of">/ ${detail.questions.length}</span></div>
                <div class="hint">answers graded</div>
              </div>
              <div id="sum-bar">${progressBar(0, detail.questions.length, 'pbar-ok')}</div>
              <dl class="summary-list mt-16">
                <div><dt>Marks entered</dt><dd id="sum-marks">0 / ${totalMax}</dd></div>
                <div><dt>Time taken</dt><dd>${esc(timeTaken)}</dd></div>
              </dl>
            </section>

            <section class="card card-pad">
              <div class="side-head">
                <h3 class="side-title">Violation log</h3>
                <span class="chip ${violations.length ? 'chip-danger' : 'chip-muted'}">${violations.length}</span>
              </div>
              ${violationList(violations)}
              <p class="hint mt-12">Tab/app switches, fullscreen exits and paste attempts are logged in exam order. Reaching ${exam.violation_threshold} auto-submits the attempt.</p>
            </section>

            <section class="card card-pad">
              <div class="side-head">
                <h3 class="side-title">Camera use</h3>
                <span class="chip ${cameraUses.length ? 'chip-info' : 'chip-muted'}">${cameraUses.length}</span>
              </div>
              ${cameraUseList(cameraUses)}
            </section>

            <section class="card card-pad">
              <h3 class="side-title">Attempt</h3>
              <dl class="summary-list">
                <div><dt>Started</dt><dd>${esc(fmtDateTime(sub.started_at))}</dd></div>
                <div><dt>Submitted</dt><dd>${esc(fmtDateTime(sub.submitted_at))}</dd></div>
                <div><dt>Auto-submitted</dt><dd>${auto ? esc(autoReasonText(sub.auto_submit_reason)) : 'No'}</dd></div>
                <div><dt>Violations</dt><dd>${sub.violation_count} of ${exam.violation_threshold}</dd></div>
              </dl>
            </section>

            <div class="side-foot">${backLink(`/faculty/exams/${exam.id}`, 'Back to exam submissions')}</div>
          </aside>
        </div>`,
    });
    bind(locked);
    updateSummary();
  }

  function updateSummary() {
    const form = root.querySelector('#grade-form');
    if (!form) return;
    let graded = 0;
    let sum = 0;
    let totalMax = 0;
    form.querySelectorAll('.answer-card').forEach((card) => {
      const max = Number(card.dataset.max);
      totalMax += max;
      const raw = card.querySelector('.grade-input').value.trim();
      if (raw !== '') {
        const n = Number(raw);
        if (Number.isFinite(n) && n >= 0 && n <= max) { graded += 1; sum += n; }
      }
    });
    const sumEl = root.querySelector('#sum-graded');
    if (sumEl) sumEl.textContent = String(graded);
    const marksEl = root.querySelector('#sum-marks');
    if (marksEl) marksEl.textContent = `${Math.round(sum * 100) / 100} / ${totalMax}`;
    const bar = root.querySelector('#sum-bar .pbar span');
    if (bar) bar.style.width = `${detail.questions.length ? Math.round((graded / detail.questions.length) * 100) : 0}%`;
  }

  function bind(locked) {
    const form = root.querySelector('#grade-form');
    if (!form) return;
    const saveBtn = root.querySelector('#save-grades');
    const hint = root.querySelector('#save-hint');

    if (!locked) {
      form.addEventListener('input', (e) => {
        dirty = true;
        if (saveBtn) saveBtn.disabled = false;
        if (hint) hint.textContent = 'Unsaved changes';
        const card = e.target.closest('.answer-card');
        if (card) {
          const errEl = card.querySelector('.field-error');
          if (errEl) errEl.hidden = true;
        }
        updateSummary();
      });
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (locked || busy) return;
      const grades = [];
      let firstBad = null;
      detail.questions.forEach((q) => {
        const card = form.querySelector(`.answer-card[data-qid="${q.id}"]`);
        const input = card.querySelector('.grade-input');
        const errEl = card.querySelector('.field-error');
        errEl.hidden = true;
        const raw = input.value.trim();
        let marks = null;
        if (raw !== '') {
          const n = Number(raw);
          if (!Number.isFinite(n) || n < 0 || n > q.max_marks) {
            errEl.textContent = `Enter marks between 0 and ${q.max_marks}.`;
            errEl.hidden = false;
            if (!firstBad) firstBad = input;
            return;
          }
          marks = n;
        }
        grades.push({
          question_id: q.id,
          marks_awarded: marks,
          faculty_comment: card.querySelector('.grade-comment textarea').value,
        });
      });
      if (firstBad) {
        firstBad.focus();
        toast('Fix the highlighted marks before saving.', 'error');
        return;
      }
      busy = true;
      if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…'; }
      try {
        const res = await api('PUT', `/api/faculty/submissions/${subId}/grades`, { grades });
        detail = res;
        dirty = false;
        toast('Grades saved.', 'success');
        busy = false;
        if (!ctx.isStale()) paint();
      } catch (err) {
        busy = false;
        if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = `${icon('check', 18)} Save grades`; }
        if (hint) hint.textContent = 'Unsaved changes';
        toast(err.message || 'Could not save grades.', 'error');
      }
    });
  }

  root.innerHTML = shell({ role: 'faculty', active: 'exams', eyebrow: 'Grading', title: 'Submission', content: loadingBlock() });
  try {
    detail = await api('GET', `/api/faculty/submissions/${subId}`);
  } catch (err) {
    if (ctx.isStale()) return;
    const isInProgress = err.code === 'SUBMISSION_IN_PROGRESS';
    root.innerHTML = shell({
      role: 'faculty', active: 'exams', eyebrow: 'Grading', title: 'Submission not available',
      content: `<div class="card empty-state">
        <div class="empty-ic">${icon(isInProgress ? 'clock' : 'alert-circle', 26)}</div>
        <h3 class="empty-title">${isInProgress ? 'This attempt is still in progress' : 'Could not open this submission'}</h3>
        <p class="empty-text">${esc(err.message)}</p>
        <a class="btn btn-secondary" href="/faculty" data-link>${icon('arrow-left', 16)} Back to exams</a>
      </div>`,
    });
    return;
  }
  if (ctx.isStale()) return;
  paint();
}
