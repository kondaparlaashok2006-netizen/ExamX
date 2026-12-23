import { api } from '../api.js';
import { navigate } from '../core.js';
import {
  backLink, esc, fmtDuration, fmtWindow, fromLocalInput, icon, loadingBlock, shell, toast, toLocalInput,
} from '../ui.js';

const YEAR_NAMES = { 1: '1st Year', 2: '2nd Year', 3: '3rd Year', 4: '4th Year' };
const yearLabel = (y) => YEAR_NAMES[Number(y)] || `Year ${y}`;

function defaultSchedule() {
  const start = new Date(Date.now() + 15 * 60000);
  start.setSeconds(0, 0);
  return { start: toLocalInput(start.toISOString()), end: toLocalInput(new Date(start.getTime() + 2 * 3600000).toISOString()) };
}

function distinctSubjects(assignments, year, section) {
  const seen = [];
  for (const a of assignments) {
    if (year && section && (Number(a.year) !== Number(year) || a.section !== section)) continue;
    if (!seen.includes(a.subject)) seen.push(a.subject);
  }
  return seen;
}

function distinctClasses(assignments, subject) {
  const seen = new Map();
  for (const a of assignments) {
    if (subject && a.subject !== subject) continue;
    const key = `${a.year}|${a.section}`;
    if (!seen.has(key)) seen.set(key, { year: Number(a.year), section: a.section, label: `${yearLabel(a.year)} · Section ${a.section}` });
  }
  return [...seen.values()].sort((x, y) => x.year - y.year || x.section.localeCompare(y.section));
}

export async function examFormView(root, ctx) {
  const editingId = ctx.params.id ? Number(ctx.params.id) : null;
  const backHref = editingId ? `/faculty/exams/${editingId}` : '/faculty';

  root.innerHTML = shell({
    role: 'faculty', active: 'exams', eyebrow: editingId ? 'Edit draft' : 'New exam',
    title: editingId ? 'Edit exam' : 'Create exam', content: loadingBlock(),
  });

  let detail = null;
  let assignments = [];
  try {
    const [dash, examDetail] = await Promise.all([
      api('GET', '/api/faculty/dashboard'),
      editingId ? api('GET', `/api/faculty/exams/${editingId}`) : Promise.resolve(null),
    ]);
    assignments = dash.assignments || [];
    detail = examDetail;
  } catch (err) {
    if (ctx.isStale()) return;
    root.innerHTML = shell({
      role: 'faculty', active: 'exams', eyebrow: 'Exam', title: editingId ? 'Edit exam' : 'Create exam',
      content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not open the exam editor</h3><p class="empty-text">${esc(err.message)}</p>${backLink(backHref, 'Go back')}</div>`,
    });
    return;
  }
  if (ctx.isStale()) return;

  if (detail && detail.exam.status !== 'draft') {
    toast('Only draft exams can be edited. This exam has already been published.', 'warning');
    navigate(`/faculty/exams/${editingId}`, { replace: true });
    return;
  }

  // Current selection (subject + year + section) must always be a class the faculty teaches.
  const current = {
    subject: detail ? detail.exam.subject : '',
    year: detail ? Number(detail.exam.year) : null,
    section: detail ? detail.exam.section : '',
  };
  const initialClasses = distinctClasses(assignments, current.subject);
  if (!initialClasses.length && assignments.length) {
    current.subject = assignments[0].subject;
    current.year = Number(assignments[0].year);
    current.section = assignments[0].section;
  } else if (current.subject && !initialClasses.some((c) => c.year === current.year && c.section === current.section)) {
    current.year = initialClasses[0].year;
    current.section = initialClasses[0].section;
  }

  const sched = detail
    ? { start: toLocalInput(detail.exam.start_at), end: toLocalInput(detail.exam.end_at) }
    : defaultSchedule();
  let questions = detail
    ? detail.questions.map((q) => ({
      question_text: q.question_text,
      max_marks: q.max_marks,
      requires_diagram: !!q.requires_diagram,
      model_answer: q.model_answer || '',
    }))
    : [{ question_text: '', max_marks: 10, requires_diagram: false, model_answer: '' }];
  let busy = false;

  function subjectOptions() {
    const subjects = distinctSubjects(assignments, current.year, current.section);
    if (current.subject && !subjects.includes(current.subject)) subjects.unshift(current.subject);
    return subjects.map((s) => `<option value="${esc(s)}" ${s === current.subject ? 'selected' : ''}>${esc(s)}</option>`).join('');
  }

  function classOptions() {
    const classes = distinctClasses(assignments, current.subject);
    return classes.map((c) => `<option value="${c.year}|${esc(c.section)}" ${c.year === Number(current.year) && c.section === current.section ? 'selected' : ''}>${esc(c.label)}</option>`).join('');
  }

  function questionEditor(q, i) {
    return `
      <div class="q-edit" data-q="${i}">
        <div class="q-edit-head">
          <span class="q-num">Question ${i + 1}</span>
          <div class="q-edit-meta">
            <label class="inline-field"><span>Max marks</span>
              <input type="number" class="input input-sm q-marks" min="1" max="1000" step="1" value="${q.max_marks === '' || q.max_marks == null ? '' : esc(q.max_marks)}" placeholder="10" aria-label="Max marks for question ${i + 1}">
            </label>
            <button type="button" class="icon-btn q-remove" data-remove="${i}" title="Remove question" aria-label="Remove question ${i + 1}" ${questions.length <= 1 ? 'disabled' : ''}>${icon('trash', 16)}</button>
          </div>
        </div>
        <textarea class="textarea q-text" rows="3" placeholder="Write the essay question…" aria-label="Question ${i + 1} text">${esc(q.question_text)}</textarea>
        <label class="check-line q-diagram-line">
          <input type="checkbox" class="q-diagram" ${q.requires_diagram ? 'checked' : ''}>
          <span><b>Requires a diagram photo</b> — the student must capture a hand-drawn diagram with their device camera and attach it to this answer.</span>
        </label>
        <div class="field q-model-field">
          <label class="label q-model-label">Model / correct answer <span class="label-opt">optional — used by the grading assistant, never shown to students</span></label>
          <textarea class="textarea q-model" rows="2" placeholder="Write the key points a full-mark answer contains…" aria-label="Model answer for question ${i + 1}">${esc(q.model_answer || '')}</textarea>
        </div>
      </div>`;
  }

  function questionsHtml() {
    return questions.map(questionEditor).join('');
  }

  function collectQuestions() {
    const blocks = root.querySelectorAll('.q-edit');
    if (!blocks.length) return questions;
    questions = [...blocks].map((b) => ({
      question_text: b.querySelector('.q-text').value,
      max_marks: b.querySelector('.q-marks').value,
      requires_diagram: b.querySelector('.q-diagram').checked,
      model_answer: b.querySelector('.q-model').value,
    }));
    return questions;
  }

  function updateSummary() {
    const qList = collectQuestions();
    const marks = qList.reduce((n, q) => n + (Number(q.max_marks) || 0), 0);
    const setText = (id, text) => { const el = root.querySelector(id); if (el) el.textContent = text; };
    setText('#sum-q', String(qList.length));
    setText('#sum-m', String(marks));
    setText('#total-marks-chip', `${marks} mark${marks === 1 ? '' : 's'}`);
    setText('#sum-class', current.subject && current.year ? `${current.subject} · ${yearLabel(current.year)} · ${current.section}` : '—');
    const dur = Number(root.querySelector('#f-duration').value);
    setText('#sum-d', Number.isFinite(dur) && dur > 0 ? fmtDuration(dur) : '—');
    const start = fromLocalInput(root.querySelector('#f-start').value);
    const end = fromLocalInput(root.querySelector('#f-end').value);
    setText('#sum-w', start && end ? fmtWindow(start, end) : '—');
    setText('#sum-v', root.querySelector('#f-threshold').value || '—');
  }

  function refreshClassSelects() {
    const subjectEl = root.querySelector('#f-subject');
    const classEl = root.querySelector('#f-class');
    if (!subjectEl || !classEl) return;
    subjectEl.innerHTML = subjectOptions();
    classEl.innerHTML = classOptions();
  }

  function showError(message) {
    const box = root.querySelector('#form-error');
    if (!box) return;
    box.textContent = message;
    box.hidden = !message;
    if (message) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function setBusy(state) {
    busy = state;
    root.querySelectorAll('.side-actions .btn').forEach((b) => {
      if (b.tagName === 'BUTTON') { b.disabled = state; }
    });
    const save = root.querySelector('#btn-save');
    if (save) save.textContent = state ? 'Saving…' : (editingId ? 'Save changes' : 'Save draft');
  }

  function validate() {
    const $ = (sel) => root.querySelector(sel);
    const title = $('#f-title').value.trim();
    const subject = current.subject;
    const year = Number(current.year);
    const section = current.section;
    if (!title) return { ok: false, message: 'Give the exam a title.', focus: $('#f-title') };
    if (!subject) return { ok: false, message: 'Choose the subject you teach for this exam.', focus: $('#f-subject') };
    if (!Number.isInteger(year) || year < 1 || year > 4) return { ok: false, message: 'Choose the year this exam is for.', focus: $('#f-class') };
    if (!section) return { ok: false, message: 'Choose the year / section this exam is for.', focus: $('#f-class') };
    if (!assignments.some((a) => a.subject === subject && Number(a.year) === year && a.section === section)) {
      return { ok: false, message: 'You can only create exams for a subject you teach to that year/section. Add it under Classes first.', focus: $('#f-subject') };
    }
    const start = fromLocalInput($('#f-start').value);
    const end = fromLocalInput($('#f-end').value);
    if (!start) return { ok: false, message: 'Set the date and time the exam window opens.', focus: $('#f-start') };
    if (!end) return { ok: false, message: 'Set the date and time the exam window closes.', focus: $('#f-end') };
    if (Date.parse(end) <= Date.parse(start)) return { ok: false, message: 'The exam window must end after it starts.', focus: $('#f-end') };
    if (Date.parse(end) <= Date.now()) return { ok: false, message: 'The exam window has already ended. Choose an end time in the future.', focus: $('#f-end') };
    const duration = Number($('#f-duration').value);
    if (!Number.isInteger(duration) || duration < 1 || duration > 600) return { ok: false, message: 'Duration must be a whole number of minutes between 1 and 600.', focus: $('#f-duration') };
    const threshold = Number($('#f-threshold').value);
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 20) return { ok: false, message: 'Violation threshold must be a whole number between 1 and 20.', focus: $('#f-threshold') };

    const qList = collectQuestions();
    if (qList.length < 1) return { ok: false, message: 'Add at least one essay question.', focus: root.querySelector('#add-question') };
    for (let i = 0; i < qList.length; i += 1) {
      const block = root.querySelectorAll('.q-edit')[i];
      const textEl = block.querySelector('.q-text');
      const marksEl = block.querySelector('.q-marks');
      if (!qList[i].question_text.trim()) return { ok: false, message: `Write the text for question ${i + 1} (or remove it).`, focus: textEl };
      const marks = Number(qList[i].max_marks);
      if (!Number.isInteger(marks) || marks < 1 || marks > 1000) return { ok: false, message: `Question ${i + 1}: max marks must be a whole number between 1 and 1000.`, focus: marksEl };
      if (qList[i].model_answer.trim().length > 20000) return { ok: false, message: `Question ${i + 1}: the model answer is too long.`, focus: block.querySelector('.q-model') };
    }

    return {
      ok: true,
      payload: {
        title, subject, year, section,
        start_at: start, end_at: end,
        duration_minutes: duration,
        violation_threshold: threshold,
        questions: qList.map((q) => ({
          question_text: q.question_text.trim(),
          max_marks: Number(q.max_marks),
          requires_diagram: !!q.requires_diagram,
          model_answer: q.model_answer.trim() || null,
        })),
      },
    };
  }

  async function save(publish) {
    if (busy) return;
    const check = validate();
    if (!check.ok) {
      showError(check.message);
      if (check.focus) { check.focus.focus(); }
      return;
    }
    showError('');
    setBusy(true);
    try {
      const saved = editingId
        ? await api('PUT', `/api/faculty/exams/${editingId}`, check.payload)
        : await api('POST', '/api/faculty/exams', check.payload);
      const id = saved.exam.id;
      if (publish) {
        try {
          await api('POST', `/api/faculty/exams/${id}/publish`);
          toast(`Exam published for ${saved.exam.class_section}.`, 'success');
        } catch (err) {
          toast(err.message, 'error', { duration: 6500 });
        }
      } else {
        toast(editingId ? 'Draft updated.' : 'Draft saved.', 'success');
      }
      navigate(`/faculty/exams/${id}`);
    } catch (err) {
      showError(err.message || 'Could not save the exam.');
      setBusy(false);
      const field = err.data && err.data.field;
      const map = { title: '#f-title', subject: '#f-subject', year: '#f-class', section: '#f-class', start_at: '#f-start', end_at: '#f-end', duration_minutes: '#f-duration', violation_threshold: '#f-threshold' };
      const target = map[field] ? root.querySelector(map[field]) : null;
      if (target) target.focus();
    }
  }

  function paint() {
    const hasClasses = assignments.length > 0;
    root.innerHTML = shell({
      role: 'faculty',
      active: 'exams',
      eyebrow: editingId ? 'Edit draft' : 'New exam',
      title: editingId ? 'Edit exam' : 'Create exam',
      subtitle: editingId
        ? 'Changes apply to this draft only — students cannot see it until you publish.'
        : 'Set the details, window and rules, write your essay questions, then save as a draft or publish straight away.',
      content: `
        <div class="form-back">${backLink(backHref, editingId ? 'Back to exam' : 'Back to exams')}</div>
        ${hasClasses ? '' : `<div class="notice notice-warn">${icon('layers', 18)}<div><b>No classes yet.</b> You can only create an exam for a subject and year/section you teach. <a href="/faculty/classes" data-link>Add your classes first</a>.</div></div>`}
        <form id="exam-form" class="exam-form" novalidate>
          <div class="form-layout">
            <div class="form-main">
              <div class="form-error" id="form-error" hidden></div>

              <section class="card card-pad form-section">
                <h2 class="section-title">Exam details</h2>
                <div class="grid-2">
                  <div class="field span-2">
                    <label class="label" for="f-title">Title</label>
                    <input class="input" id="f-title" maxlength="120" placeholder="e.g. Midterm Essay — Data Structures" value="${esc(detail ? detail.exam.title : '')}" autocomplete="off">
                  </div>
                  <div class="field">
                    <label class="label" for="f-subject">Subject</label>
                    ${hasClasses
    ? `<select class="input" id="f-subject">${subjectOptions()}</select>`
    : `<select class="input" id="f-subject" disabled><option value="">Add a class first</option></select>`}
                    <span class="hint">Only subjects you teach (from your Classes page) are listed.</span>
                  </div>
                  <div class="field">
                    <label class="label" for="f-class">Year / section</label>
                    ${hasClasses
    ? `<select class="input" id="f-class">${classOptions()}</select>`
    : `<select class="input" id="f-class" disabled><option value="">Add a class first</option></select>`}
                    <span class="hint">Only students in this year/section of your branch will see the exam — whoever teaches them the subject.</span>
                  </div>
                  <div class="field span-2">
                    ${hasClasses ? `<span class="hint">This exam is created for <b>${esc(current.subject)} · ${esc(yearLabel(current.year))} · Section ${esc(current.section)}</b>. Other faculty may have their own exams for the same class — yours are independent.</span>` : ''}
                  </div>
                </div>
              </section>

              <section class="card card-pad form-section">
                <h2 class="section-title">Window &amp; rules</h2>
                <p class="section-sub">Students can start only between these times. When the window closes, every in-progress attempt locks and auto-submits — even mid-answer.</p>
                <div class="grid-2">
                  <div class="field">
                    <label class="label" for="f-start">Window opens</label>
                    <input class="input" id="f-start" type="datetime-local" value="${esc(sched.start)}">
                  </div>
                  <div class="field">
                    <label class="label" for="f-end">Window closes</label>
                    <input class="input" id="f-end" type="datetime-local" value="${esc(sched.end)}">
                  </div>
                  <div class="field">
                    <label class="label" for="f-duration">Duration per attempt (minutes)</label>
                    <input class="input" id="f-duration" type="number" min="1" max="600" step="1" value="${detail ? detail.exam.duration_minutes : 60}">
                    <span class="hint">A student’s timer starts when they begin. It never runs past the window close time.</span>
                  </div>
                  <div class="field">
                    <label class="label" for="f-threshold">Violation threshold</label>
                    <input class="input" id="f-threshold" type="number" min="1" max="20" step="1" value="${detail ? detail.exam.violation_threshold : 3}">
                    <span class="hint">Tab/app switches, fullscreen exits and paste attempts each count as one. Reaching this limit auto-submits.</span>
                  </div>
                </div>
              </section>

              <section class="card card-pad form-section">
                <div class="section-head">
                  <div>
                    <h2 class="section-title">Essay questions</h2>
                    <p class="section-sub">Students answer each question in a text box. Flag a question if it needs a hand-drawn diagram photo; add a model answer to use the grading assistant.</p>
                  </div>
                  <span class="chip chip-accent" id="total-marks-chip">0 marks</span>
                </div>
                <div id="questions-list" class="questions-edit">${questionsHtml()}</div>
                <button type="button" class="btn btn-secondary" id="add-question">${icon('plus', 15)} Add question</button>
              </section>
            </div>

            <aside class="form-side">
              <div class="card card-pad side-card">
                <h3 class="side-title">Summary</h3>
                <dl class="summary-list">
                  <div><dt>Class</dt><dd id="sum-class">—</dd></div>
                  <div><dt>Questions</dt><dd id="sum-q">0</dd></div>
                  <div><dt>Total marks</dt><dd id="sum-m">0</dd></div>
                  <div><dt>Attempt length</dt><dd id="sum-d">—</dd></div>
                  <div><dt>Window</dt><dd id="sum-w">—</dd></div>
                  <div><dt>Violation limit</dt><dd id="sum-v">3</dd></div>
                </dl>
                <div class="side-actions">
                  <button type="submit" class="btn btn-primary btn-block" id="btn-save" ${hasClasses ? '' : 'disabled'}>${editingId ? 'Save changes' : 'Save draft'}</button>
                  <button type="button" class="btn btn-secondary btn-block" id="btn-publish" ${hasClasses ? '' : 'disabled'}>${icon('send', 15)} Save &amp; publish</button>
                  <a class="btn btn-ghost btn-block" href="${backHref}" data-link>Cancel</a>
                </div>
                <p class="hint side-hint">Drafts are private to you. Publishing makes the exam visible to students in the chosen year/section; they can start once the window opens.</p>
              </div>
            </aside>
          </div>
        </form>`,
    });
    bind();
    updateSummary();
  }

  function bind() {
    const form = root.querySelector('#exam-form');
    const list = root.querySelector('#questions-list');

    form.addEventListener('submit', (e) => { e.preventDefault(); save(false); });
    root.querySelector('#btn-publish').addEventListener('click', () => save(true));
    form.addEventListener('input', updateSummary);
    form.addEventListener('change', updateSummary);

    const subjectEl = root.querySelector('#f-subject');
    const classEl = root.querySelector('#f-class');
    subjectEl.addEventListener('change', () => {
      current.subject = subjectEl.value;
      const classes = distinctClasses(assignments, current.subject);
      if (!classes.some((c) => c.year === Number(current.year) && c.section === current.section) && classes.length) {
        current.year = classes[0].year;
        current.section = classes[0].section;
      }
      refreshClassSelects();
      updateSummary();
    });
    classEl.addEventListener('change', () => {
      const [y, s] = classEl.value.split('|');
      current.year = Number(y);
      current.section = s;
      const subjects = distinctSubjects(assignments, current.year, current.section);
      if (!subjects.includes(current.subject) && subjects.length) current.subject = subjects[0];
      refreshClassSelects();
      updateSummary();
    });

    root.querySelector('#add-question').addEventListener('click', () => {
      collectQuestions();
      questions.push({ question_text: '', max_marks: 10, requires_diagram: false, model_answer: '' });
      list.innerHTML = questionsHtml();
      updateSummary();
      const blocks = list.querySelectorAll('.q-edit');
      const last = blocks[blocks.length - 1];
      if (last) { last.scrollIntoView({ behavior: 'smooth', block: 'center' }); last.querySelector('.q-text').focus(); }
    });

    list.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove]');
      if (!btn || btn.disabled) return;
      collectQuestions();
      questions.splice(Number(btn.dataset.remove), 1);
      list.innerHTML = questionsHtml();
      updateSummary();
    });
  }

  paint();
}
