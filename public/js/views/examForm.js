import { api, apiDownload } from '../api.js';
import { navigate } from '../core.js';
import {
  backLink, esc, fmtDuration, fmtWindow, fromLocalInput, icon, loadingBlock, openModal, shell, toast,
  toLocalInput, yearLabel, yearOptionsHtml,
} from '../ui.js';

const LETTERS = 'ABCDEF';

function defaultSchedule() {
  const start = new Date(Date.now() + 15 * 60000);
  start.setSeconds(0, 0);
  return { start: toLocalInput(start.toISOString()), end: toLocalInput(new Date(start.getTime() + 2 * 3600000).toISOString()) };
}

function newQuestion(type = 'mcq') {
  return type === 'mcq'
    ? { question_type: 'mcq', question_text: '', options: ['', '', '', ''], correct_answer: 'A', max_marks: 5, requires_diagram: false, model_answer: '' }
    : { question_type: 'essay', question_text: '', options: ['', '', '', ''], correct_answer: 'A', max_marks: 10, requires_diagram: false, model_answer: '' };
}

function normaliseLoadedQuestion(q) {
  const opts = Array.isArray(q.options) && q.options.length >= 2 ? [...q.options] : ['', '', '', ''];
  return {
    question_type: q.question_type === 'mcq' ? 'mcq' : 'essay',
    question_text: q.question_text || '',
    options: opts,
    correct_answer: q.correct_answer || 'A',
    max_marks: q.max_marks,
    requires_diagram: !!q.requires_diagram,
    model_answer: q.model_answer || '',
  };
}

export async function examFormView(root, ctx) {
  const editingId = ctx.params.id ? Number(ctx.params.id) : null;
  const backHref = editingId ? `/faculty/exams/${editingId}` : '/faculty';

  root.innerHTML = shell({
    role: 'faculty', active: 'exams', eyebrow: editingId ? 'Edit draft' : 'New test',
    title: editingId ? 'Edit test' : 'Create test', content: loadingBlock(),
  });

  let dash;
  let detail = null;
  try {
    const [dashRes, examDetail] = await Promise.all([
      api('GET', '/api/faculty/dashboard'),
      editingId ? api('GET', `/api/faculty/exams/${editingId}`) : Promise.resolve(null),
    ]);
    dash = dashRes;
    detail = examDetail;
  } catch (err) {
    if (ctx.isStale()) return;
    root.innerHTML = shell({
      role: 'faculty', active: 'exams', eyebrow: 'Tests', title: editingId ? 'Edit test' : 'Create test',
      content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not open the test editor</h3><p class="empty-text">${esc(err.message)}</p>${backLink(backHref, 'Go back')}</div>`,
    });
    return;
  }
  if (ctx.isStale()) return;

  if (detail && detail.exam.status !== 'draft') {
    toast('Only draft tests can be edited. This test has already been published.', 'warning');
    navigate(`/faculty/exams/${editingId}`, { replace: true });
    return;
  }

  const branch = dash.branch || '';
  const students = dash.students || [];
  const subjectSuggestions = dash.subjects || [];

  const initialYear = detail ? Number(detail.exam.year) : null;
  const selectedStudentIds = new Set((detail && detail.student_ids) || []);
  let audience = detail && detail.student_ids && detail.student_ids.length ? 'selected' : 'all';
  const sched = detail
    ? { start: toLocalInput(detail.exam.start_at), end: toLocalInput(detail.exam.end_at) }
    : defaultSchedule();
  let questions = detail ? detail.questions.map(normaliseLoadedQuestion) : [newQuestion('mcq')];
  let passMarkEdited = !!detail;
  let busy = false;

  function currentYear() {
    const el = root.querySelector('#f-year');
    return el ? Number(el.value) || 0 : initialYear || 0;
  }

  function eligibleStudents() {
    const y = currentYear();
    return y ? students.filter((s) => Number(s.year) === y) : [];
  }

  function correctOptions(q) {
    return LETTERS.slice(0, Math.max(2, q.options.length)).split('').map((l) => {
      const selected = (q.correct_answer || 'A') === l ? 'selected' : '';
      return `<option value="${l}" ${selected}>${l}</option>`;
    }).join('');
  }

  function questionEditor(q, i) {
    const isMcq = q.question_type === 'mcq';
    const optRows = isMcq ? q.options.map((opt, j) => `
      <div class="q-option-row">
        <span class="q-option-letter">${LETTERS[j]}</span>
        <input class="input q-option" data-opt="${j}" value="${esc(opt)}" maxlength="500" placeholder="Option ${LETTERS[j]}" aria-label="Question ${i + 1} option ${LETTERS[j]}">
        <button type="button" class="icon-btn q-option-remove" data-remove-opt="${j}" title="Remove option" aria-label="Remove option ${LETTERS[j]}" ${q.options.length <= 2 ? 'disabled' : ''}>${icon('x', 15)}</button>
      </div>`).join('') : '';
    return `
      <div class="q-edit" data-q="${i}">
        <div class="q-edit-head">
          <span class="q-num">Question ${i + 1}</span>
          <div class="q-edit-meta">
            <label class="inline-field"><span>Type</span>
              <select class="input input-sm q-type" aria-label="Question ${i + 1} type">
                <option value="mcq" ${isMcq ? 'selected' : ''}>Multiple choice (auto-graded)</option>
                <option value="essay" ${!isMcq ? 'selected' : ''}>Essay (manual grading)</option>
              </select>
            </label>
            <label class="inline-field"><span>Max marks</span>
              <input type="number" class="input input-sm q-marks" min="1" max="1000" step="1" value="${q.max_marks === '' || q.max_marks == null ? '' : esc(q.max_marks)}" placeholder="${isMcq ? '1' : '10'}" aria-label="Max marks for question ${i + 1}">
            </label>
            <button type="button" class="icon-btn q-remove" data-remove="${i}" title="Remove question" aria-label="Remove question ${i + 1}" ${questions.length <= 1 ? 'disabled' : ''}>${icon('trash', 16)}</button>
          </div>
        </div>
        <textarea class="textarea q-text" rows="2" placeholder="${isMcq ? 'Write the multiple-choice question…' : 'Write the essay question…'}" aria-label="Question ${i + 1} text">${esc(q.question_text)}</textarea>
        ${isMcq ? `
        <div class="q-mcq-fields">
          <div class="q-options">${optRows}</div>
          <div class="q-mcq-foot">
            <button type="button" class="btn btn-sm btn-secondary q-add-option" ${q.options.length >= 6 ? 'disabled' : ''}>${icon('plus', 14)} Add option</button>
            <label class="inline-field q-correct-field"><span>Correct answer</span>
              <select class="input input-sm q-correct" aria-label="Correct answer for question ${i + 1}">${correctOptions(q)}</select>
            </label>
            <span class="hint-inline">Multiple-choice answers are scored automatically against this option; wrong and unanswered questions score 0.</span>
          </div>
        </div>` : `
        <div class="field q-model-field">
          <label class="label q-model-label">Model / correct answer <span class="label-opt">optional — used by the grading assistant, never shown to students</span></label>
          <textarea class="textarea q-model" rows="2" placeholder="Write the key points a full-mark answer contains…" aria-label="Model answer for question ${i + 1}">${esc(q.model_answer || '')}</textarea>
        </div>`}
        <label class="check-line q-diagram-line">
          <input type="checkbox" class="q-diagram" ${q.requires_diagram ? 'checked' : ''}>
          <span><b>Requires a diagram photo</b> — the student must capture a hand-drawn diagram with their device camera and attach it to this answer.</span>
        </label>
      </div>`;
  }

  function questionsHtml() {
    return questions.map(questionEditor).join('');
  }

  function syncQuestionsFromDom() {
    const blocks = root.querySelectorAll('.q-edit');
    if (!blocks.length) return questions;
    questions = [...blocks].map((b, i) => {
      const prev = questions[i] || newQuestion();
      const type = b.querySelector('.q-type')?.value || prev.question_type || 'essay';
      const opts = [...b.querySelectorAll('.q-option')].map((inp) => inp.value);
      const options = type === 'mcq'
        ? (opts.length >= 2 ? opts : (prev.options && prev.options.length >= 2 ? prev.options : ['', '', '', '']))
        : (prev.options && prev.options.length ? prev.options : ['', '', '', '']);
      const correctRaw = b.querySelector('.q-correct')?.value || prev.correct_answer || 'A';
      const correct = LETTERS.slice(0, options.length).includes(correctRaw) ? correctRaw : 'A';
      return {
        question_type: type === 'mcq' ? 'mcq' : 'essay',
        question_text: b.querySelector('.q-text')?.value ?? prev.question_text,
        options,
        correct_answer: correct,
        max_marks: b.querySelector('.q-marks')?.value ?? prev.max_marks,
        requires_diagram: !!b.querySelector('.q-diagram')?.checked,
        model_answer: b.querySelector('.q-model')?.value ?? prev.model_answer ?? '',
      };
    });
    return questions;
  }

  function updateSummary() {
    const qList = syncQuestionsFromDom();
    const marks = qList.reduce((n, q) => n + (Number(q.max_marks) || 0), 0);
    const mcq = qList.filter((q) => q.question_type === 'mcq').length;
    const setText = (id, text) => { const el = root.querySelector(id); if (el) el.textContent = text; };
    setText('#sum-q', `${qList.length}${mcq ? ` (${mcq} MCQ)` : ''}`);
    setText('#sum-m', String(marks));
    setText('#total-marks-chip', `${marks} mark${marks === 1 ? '' : 's'}`);
    const passMarkInput = root.querySelector('#f-pass-mark');
    if (passMarkInput) {
      if (!passMarkEdited) passMarkInput.value = String(Math.round(marks * 40) / 100);
      setText('#sum-pass-mark', passMarkInput.value || '—');
    }
    const y = currentYear();
    const subject = root.querySelector('#f-subject')?.value.trim() || '';
    setText('#sum-class', y ? `${subject ? `${subject} · ` : ''}${branch || 'Branch'} · ${yearLabel(y)}` : '—');
    const dur = Number(root.querySelector('#f-duration').value);
    setText('#sum-d', Number.isFinite(dur) && dur > 0 ? fmtDuration(dur) : '—');
    const start = fromLocalInput(root.querySelector('#f-start').value);
    const end = fromLocalInput(root.querySelector('#f-end').value);
    setText('#sum-w', start && end ? fmtWindow(start, end) : '—');
    setText('#sum-v', root.querySelector('#f-threshold').value || '—');
    const audiences = root.querySelector('#f-audience');
    const selectedCount = selectedStudentIds.size;
    const aud = audiences ? audiences.value : audience;
    setText('#sum-audience', aud === 'selected' ? `${selectedCount} selected student${selectedCount === 1 ? '' : 's'}` : 'All students in branch & year');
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
      if (b.tagName === 'BUTTON') b.disabled = state;
    });
    const save = root.querySelector('#btn-save');
    if (save) save.textContent = state ? 'Saving…' : (editingId ? 'Save changes' : 'Save draft');
  }

  function renderAudience() {
    const box = root.querySelector('#audience-box');
    if (!box) return;
    const y = currentYear();
    const eligible = eligibleStudents();
    const aud = root.querySelector('#f-audience')?.value || audience;
    if (!y) {
      box.innerHTML = '<div class="cell-sub">Select the year to see the students who will see this test.</div>';
      return;
    }
    if (aud === 'all') {
      box.innerHTML = `<div class="audience-note"><span class="chip chip-accent">${esc(branch)} · ${esc(yearLabel(y))}</span> All <b>${eligible.length}</b> student${eligible.length === 1 ? '' : 's'} in this branch and year will see the test (including students added later).</div>`;
      return;
    }
    if (!eligible.length) {
      box.innerHTML = `<div class="audience-note">No ${esc(branch)} ${esc(yearLabel(y))} students yet. Add them on the Students page first, or choose “All students in this branch &amp; year”.</div>`;
      return;
    }
    box.innerHTML = `
      <div class="audience-note">Select individual students — only ${esc(branch)} ${esc(yearLabel(y))} students are listed.</div>
      <div class="audience-list">
        ${eligible.map((s) => `
          <label class="audience-student-row">
            <input type="checkbox" class="audience-student" value="${s.id}" ${selectedStudentIds.has(s.id) ? 'checked' : ''}>
            <span><b>${esc(s.name)}</b> <span class="cell-sub">${esc(s.roll_number)}</span></span>
          </label>`).join('')}
      </div>`;
    box.querySelectorAll('.audience-student').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = Number(cb.value);
        if (cb.checked) selectedStudentIds.add(id); else selectedStudentIds.delete(id);
        updateSummary();
      });
    });
  }

  function validate() {
    const $ = (sel) => root.querySelector(sel);
    const title = $('#f-title').value.trim();
    const subject = $('#f-subject').value.trim();
    const year = Number($('#f-year').value);
    if (!title) return { ok: false, message: 'Enter the test name.', focus: $('#f-title') };
    if (!subject) return { ok: false, message: 'Type the subject name.', focus: $('#f-subject') };
    if (!Number.isInteger(year) || year < 1 || year > 4) return { ok: false, message: 'Choose the year this test is for (1st–4th).', focus: $('#f-year') };
    const start = fromLocalInput($('#f-start').value);
    const end = fromLocalInput($('#f-end').value);
    if (!start) return { ok: false, message: 'Set the date and time the test window opens.', focus: $('#f-start') };
    if (!end) return { ok: false, message: 'Set the date and time the test window closes.', focus: $('#f-end') };
    if (Date.parse(end) <= Date.parse(start)) return { ok: false, message: 'The test window must end after it starts.', focus: $('#f-end') };
    if (Date.parse(end) <= Date.now()) return { ok: false, message: 'The test window has already ended. Choose an end time in the future.', focus: $('#f-end') };
    const duration = Number($('#f-duration').value);
    if (!Number.isInteger(duration) || duration < 1 || duration > 600) return { ok: false, message: 'Duration must be a whole number of minutes between 1 and 600.', focus: $('#f-duration') };
    const threshold = Number($('#f-threshold').value);
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 20) return { ok: false, message: 'Violation threshold must be a whole number between 1 and 20.', focus: $('#f-threshold') };

    const aud = $('#f-audience').value;
    if (aud === 'selected') {
      const eligibleIds = new Set(eligibleStudents().map((s) => s.id));
      for (const id of [...selectedStudentIds]) if (!eligibleIds.has(id)) selectedStudentIds.delete(id);
      if (selectedStudentIds.size === 0) return { ok: false, message: 'Select at least one student for this test, or choose “All students in this branch & year”.', focus: $('#f-audience') };
    }

    const qList = syncQuestionsFromDom();
    if (qList.length < 1) return { ok: false, message: 'Add at least one question.', focus: root.querySelector('#add-question') };
    const blocks = root.querySelectorAll('.q-edit');
    for (let i = 0; i < qList.length; i += 1) {
      const q = qList[i];
      const block = blocks[i];
      if (!q.question_text.trim()) return { ok: false, message: `Write the text for question ${i + 1} (or remove it).`, focus: block.querySelector('.q-text') };
      const marks = Number(q.max_marks);
      if (!Number.isInteger(marks) || marks < 1 || marks > 1000) return { ok: false, message: `Question ${i + 1}: max marks must be a whole number between 1 and 1000.`, focus: block.querySelector('.q-marks') };
      if (q.question_type === 'mcq') {
        if (q.options.length < 2 || q.options.length > 6) return { ok: false, message: `Question ${i + 1}: multiple-choice questions need 2 to 6 options.`, focus: block.querySelector('.q-options') };
        const trimmed = q.options.map((o) => o.trim());
        for (let j = 0; j < trimmed.length; j += 1) {
          if (!trimmed[j]) return { ok: false, message: `Question ${i + 1}: fill in option ${LETTERS[j]} or remove it.`, focus: block.querySelectorAll('.q-option')[j] };
        }
        const lower = trimmed.map((o) => o.toLowerCase());
        if (new Set(lower).size !== lower.length) return { ok: false, message: `Question ${i + 1}: two options are identical — make them different.`, focus: block.querySelector('.q-options') };
        if (!LETTERS.slice(0, trimmed.length).includes(q.correct_answer)) return { ok: false, message: `Question ${i + 1}: choose the correct answer.`, focus: block.querySelector('.q-correct') };
      } else if (String(q.model_answer || '').trim().length > 20000) {
        return { ok: false, message: `Question ${i + 1}: the model answer is too long.`, focus: block.querySelector('.q-model') };
      }
    }
    const totalMarks = qList.reduce((sum, q) => sum + Number(q.max_marks), 0);
    const passMark = Number($('#f-pass-mark').value);
    if (!Number.isFinite(passMark) || passMark < 0 || passMark > totalMarks) {
      return { ok: false, message: `Pass marks must be between 0 and the total marks (${totalMarks}).`, focus: $('#f-pass-mark') };
    }

    const eligibleIds = new Set(eligibleStudents().map((s) => s.id));
    const studentIds = aud === 'selected' ? [...selectedStudentIds].filter((id) => eligibleIds.has(id)) : [];
    return {
      ok: true,
      payload: {
        title, subject, branch, year,
        start_at: start, end_at: end,
        duration_minutes: duration,
        violation_threshold: threshold,
        pass_mark: passMark,
        student_ids: studentIds,
        questions: qList.map((q) => ({
          question_text: q.question_text.trim(),
          question_type: q.question_type,
          options: q.question_type === 'mcq' ? q.options.map((o) => o.trim()) : undefined,
          correct_answer: q.question_type === 'mcq' ? q.correct_answer : undefined,
          max_marks: Number(q.max_marks),
          requires_diagram: !!q.requires_diagram,
          model_answer: String(q.model_answer || '').trim() || null,
        })),
      },
    };
  }

  async function save(publish) {
    if (busy) return;
    const check = validate();
    if (!check.ok) {
      showError(check.message);
      if (check.focus) check.focus.focus();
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
          toast(`Test published for ${saved.exam.class_section}.`, 'success');
        } catch (err) {
          toast(err.message, 'error', { duration: 6500 });
        }
      } else {
        toast(editingId ? 'Draft updated.' : 'Draft saved.', 'success');
      }
      navigate(`/faculty/exams/${id}`);
    } catch (err) {
      showError(err.message || 'Could not save the test.');
      setBusy(false);
      const field = err.data && err.data.field;
      const map = { title: '#f-title', subject: '#f-subject', branch: '#f-branch', year: '#f-year', start_at: '#f-start', end_at: '#f-end', duration_minutes: '#f-duration', violation_threshold: '#f-threshold', pass_mark: '#f-pass-mark', student_ids: '#audience-box' };
      const target = map[field] ? root.querySelector(map[field]) : null;
      if (target) target.focus();
    }
  }

  function openQuestionsPreview(parsed, fileName) {
    const valid = parsed.questions || [];
    const errors = parsed.errors || [];
    const modal = openModal({
      title: 'Questions file preview',
      size: 'modal-lg',
      body: `
        <p class="modal-text"><b>${esc(fileName)}</b> — ${valid.length} question${valid.length === 1 ? '' : 's'} ready to add${errors.length ? `, ${errors.length} row${errors.length === 1 ? '' : 's'} with problems` : ''}.</p>
        ${errors.length ? `<div class="notice notice-warning">${icon('alert-triangle', 18)}<div><b>Not added — fix these rows in the file and upload again:</b><ul class="error-list">${errors.map((e) => `<li>Row ${esc(e.row_number)}: ${esc(e.message.replace(/^Row \\d+: /, ''))}</li>`).join('')}</ul></div></div>` : ''}
        ${valid.length ? `
        <div class="table-wrap question-preview-table">
          <table class="table">
            <thead><tr><th>#</th><th>Question</th><th>Type</th><th>Options</th><th>Correct</th><th class="num">Marks</th></tr></thead>
            <tbody>
              ${valid.map((q, i) => `
                <tr>
                  <td>${i + 1}</td>
                  <td>${esc(q.question_text)}</td>
                  <td><span class="chip chip-accent">${q.question_type === 'mcq' ? 'MCQ' : 'Essay'}</span></td>
                  <td>${q.question_type === 'mcq' ? q.options.map((o, j) => `<div><b>${LETTERS[j]}.</b> ${esc(o)}</div>`).join('') : '<span class="cell-sub">—</span>'}</td>
                  <td>${q.question_type === 'mcq' ? `<span class="chip chip-live">${esc(q.correct_answer)}</span>` : '<span class="cell-sub">Manual</span>'}</td>
                  <td class="num">${esc(q.max_marks)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>` : ''}`,
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>
          <button type="button" class="btn btn-primary" data-x="add" ${valid.length ? '' : 'disabled'}>Add ${valid.length} question${valid.length === 1 ? '' : 's'}</button>`);
        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());
        ctl.actionsEl.querySelector('[data-x="add"]').addEventListener('click', () => {
          syncQuestionsFromDom();
          for (const q of valid) {
            questions.push(normaliseLoadedQuestion({
              question_type: q.question_type,
              question_text: q.question_text,
              options: q.options,
              correct_answer: q.correct_answer,
              max_marks: q.max_marks,
              requires_diagram: q.requires_diagram,
              model_answer: q.model_answer,
            }));
          }
          modal.close();
          root.querySelector('#questions-list').innerHTML = questionsHtml();
          bindQuestionLists();
          updateSummary();
          toast(`${valid.length} question${valid.length === 1 ? '' : 's'} added from the file.`, 'success');
        });
      },
    });
  }

  function bindQuestionLists() {
    const list = root.querySelector('#questions-list');
    if (!list) return;
    list.querySelectorAll('.q-type').forEach((sel) => {
      sel.addEventListener('change', () => {
        syncQuestionsFromDom();
        const idx = Number(sel.closest('.q-edit').dataset.q);
        const nextType = sel.value === 'mcq' ? 'mcq' : 'essay';
        questions[idx].question_type = nextType;
        if (nextType === 'mcq') {
          if (!questions[idx].options || questions[idx].options.length < 2) questions[idx].options = ['', '', '', ''];
          if (!LETTERS.slice(0, questions[idx].options.length).includes(questions[idx].correct_answer || '')) questions[idx].correct_answer = 'A';
        }
        list.innerHTML = questionsHtml();
        bindQuestionLists();
        updateSummary();
      });
    });
    list.querySelectorAll('.q-add-option').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncQuestionsFromDom();
        const idx = Number(btn.closest('.q-edit').dataset.q);
        if (questions[idx].options.length >= 6) return;
        questions[idx].options.push('');
        list.innerHTML = questionsHtml();
        bindQuestionLists();
        updateSummary();
      });
    });
    list.querySelectorAll('.q-option-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        syncQuestionsFromDom();
        const block = btn.closest('.q-edit');
        const idx = Number(block.dataset.q);
        const optIdx = Number(btn.dataset.removeOpt);
        const q = questions[idx];
        if (q.options.length <= 2) return;
        const removedLetter = LETTERS[optIdx];
        q.options.splice(optIdx, 1);
        if (q.correct_answer === removedLetter) q.correct_answer = 'A';
        else if (q.correct_answer > removedLetter) q.correct_answer = LETTERS[LETTERS.indexOf(q.correct_answer) - 1];
        if (!LETTERS.slice(0, q.options.length).includes(q.correct_answer)) q.correct_answer = 'A';
        list.innerHTML = questionsHtml();
        bindQuestionLists();
        updateSummary();
      });
    });
    list.querySelectorAll('.q-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        syncQuestionsFromDom();
        questions.splice(Number(btn.dataset.remove), 1);
        list.innerHTML = questionsHtml();
        bindQuestionLists();
        updateSummary();
      });
    });
  }

  function bind() {
    const form = root.querySelector('#exam-form');
    const list = root.querySelector('#questions-list');

    form.addEventListener('submit', (e) => { e.preventDefault(); save(false); });
    root.querySelector('#btn-publish').addEventListener('click', () => save(true));
    form.addEventListener('input', (e) => {
      if (e.target.id === 'f-pass-mark') passMarkEdited = true;
      if (e.target.closest('#questions-list')) syncQuestionsFromDom();
      updateSummary();
    });
    form.addEventListener('change', (e) => {
      if (e.target.id === 'f-pass-mark') passMarkEdited = true;
      if (e.target.closest('#questions-list')) syncQuestionsFromDom();
      updateSummary();
    });

    const yearEl = root.querySelector('#f-year');
    yearEl.addEventListener('change', () => {
      const y = Number(yearEl.value) || 0;
      const eligible = new Set(eligibleStudents().map((s) => s.id));
      for (const id of [...selectedStudentIds]) if (!eligible.has(id)) selectedStudentIds.delete(id);
      renderAudience();
      updateSummary();
    });

    const audEl = root.querySelector('#f-audience');
    audEl.addEventListener('change', () => {
      audience = audEl.value;
      renderAudience();
      updateSummary();
    });

    root.querySelector('#add-question').addEventListener('click', () => {
      syncQuestionsFromDom();
      questions.push(newQuestion('mcq'));
      list.innerHTML = questionsHtml();
      bindQuestionLists();
      updateSummary();
      const blocks = list.querySelectorAll('.q-edit');
      const last = blocks[blocks.length - 1];
      if (last) { last.scrollIntoView({ behavior: 'smooth', block: 'center' }); last.querySelector('.q-text').focus(); }
    });

    const fileInput = root.querySelector('#q-file');
    root.querySelector('#upload-questions-btn').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        const dataBase64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Could not read the selected file.'));
          reader.readAsDataURL(file);
        });
        const res = await api('POST', '/api/faculty/questions/import', { filename: file.name, data_base64: dataBase64 });
        openQuestionsPreview(res, file.name);
      } catch (err) {
        showError(err.message);
      } finally {
        fileInput.value = '';
      }
    });
    root.querySelector('#download-question-template').addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        await apiDownload('GET', '/api/faculty/questions/import-template.xlsx', undefined, 'questions-upload-template.xlsx');
      } catch (err) { toast(err.message, 'error'); }
    });
  }

  function paint() {
    const initialAud = detail && detail.student_ids && detail.student_ids.length ? 'selected' : 'all';
    root.innerHTML = shell({
      role: 'faculty',
      active: 'exams',
      eyebrow: editingId ? 'Edit draft' : 'New test',
      title: editingId ? 'Edit test' : 'Create test',
      subtitle: editingId
        ? 'Changes apply to this draft only — students cannot see it until you publish.'
        : 'Set the test details, window and rules, add multiple-choice or essay questions (type them or upload a file), then save or publish.',
      content: `
        <div class="form-back">${backLink(backHref, editingId ? 'Back to test' : 'Back to tests')}</div>
        ${branch ? '' : `<div class="notice notice-warn">${icon('alert-triangle', 18)}<div><b>No branch assigned.</b> Ask your administrator to assign your faculty account to a branch before creating tests.</div></div>`}
        <form id="exam-form" class="exam-form" novalidate>
          <div class="form-layout">
            <div class="form-main">
              <div class="form-error" id="form-error" hidden></div>

              <section class="card card-pad form-section">
                <h2 class="section-title">Test details</h2>
                <div class="grid-2">
                  <div class="field span-2">
                    <label class="label" for="f-title">Test name</label>
                    <input class="input" id="f-title" maxlength="120" placeholder="e.g. Midterm Test — Computer Networks" value="${esc(detail ? detail.exam.title : '')}" autocomplete="off">
                  </div>
                  <div class="field">
                    <label class="label" for="f-subject">Subject</label>
                    <input class="input" id="f-subject" maxlength="80" list="subject-suggestions" placeholder="e.g. Computer Networks" value="${esc(detail ? detail.exam.subject : '')}" autocomplete="off">
                    <datalist id="subject-suggestions">${subjectSuggestions.map((s) => `<option value="${esc(s)}"></option>`).join('')}</datalist>
                    <span class="hint">Type any subject name. One faculty member can teach several subjects.</span>
                  </div>
                  <div class="field">
                    <label class="label" for="f-branch">Branch</label>
                    <input class="input" id="f-branch" value="${esc(branch)}" readonly>
                    <span class="hint">Fixed to your branch — a test is visible only to students of your branch.</span>
                  </div>
                  <div class="field">
                    <label class="label" for="f-year">Year</label>
                    <select class="input" id="f-year">${yearOptionsHtml(initialYear || 0)}</select>
                    <span class="hint">Students of this branch and year see the test (unless you select individual students below).</span>
                  </div>
                </div>
              </section>

              <section class="card card-pad form-section">
                <h2 class="section-title">Who sees this test?</h2>
                <div class="grid-2">
                  <div class="field">
                    <label class="label" for="f-audience">Audience</label>
                    <select class="input" id="f-audience">
                      <option value="all" ${initialAud === 'all' ? 'selected' : ''}>All students in this branch &amp; year</option>
                      <option value="selected" ${initialAud === 'selected' ? 'selected' : ''}>Selected students…</option>
                    </select>
                  </div>
                </div>
                <div id="audience-box" class="audience-box"></div>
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
                  <div class="field">
                    <label class="label" for="f-pass-mark">Pass marks</label>
                    <input class="input" id="f-pass-mark" type="number" min="0" step="0.01" value="${detail ? esc(detail.exam.pass_mark) : ''}">
                    <span class="hint">Maximum is the sum of the question marks. New tests default to 40% of the total; you can change it.</span>
                  </div>
                </div>
              </section>

              <section class="card card-pad form-section">
                <div class="section-head">
                  <div>
                    <h2 class="section-title">Questions</h2>
                    <p class="section-sub">Add multiple-choice questions (auto-scored against the correct option) or essay questions (manually graded). Type them here or upload an Excel/CSV/PDF/Word file.</p>
                  </div>
                  <span class="chip chip-accent" id="total-marks-chip">0 marks</span>
                </div>
                <div class="question-tools">
                  <button type="button" class="btn btn-sm btn-secondary" id="upload-questions-btn">${icon('file', 15)} Upload questions file</button>
                  <input type="file" id="q-file" accept=".xlsx,.xls,.csv,.tsv,.pdf,.docx" hidden>
                  <button type="button" class="btn btn-sm btn-secondary" id="download-question-template">${icon('file', 15)} Sample question template</button>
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
                  <div><dt>Audience</dt><dd id="sum-audience">—</dd></div>
                  <div><dt>Questions</dt><dd id="sum-q">0</dd></div>
                  <div><dt>Total marks</dt><dd id="sum-m">0</dd></div>
                  <div><dt>Pass marks</dt><dd id="sum-pass-mark">—</dd></div>
                  <div><dt>Attempt length</dt><dd id="sum-d">—</dd></div>
                  <div><dt>Window</dt><dd id="sum-w">—</dd></div>
                  <div><dt>Violation limit</dt><dd id="sum-v">3</dd></div>
                </dl>
                <div class="side-actions">
                  <button type="submit" class="btn btn-primary btn-block" id="btn-save" ${branch ? '' : 'disabled'}>${editingId ? 'Save changes' : 'Save draft'}</button>
                  <button type="button" class="btn btn-secondary btn-block" id="btn-publish" ${branch ? '' : 'disabled'}>${icon('send', 15)} Save &amp; publish</button>
                  <a class="btn btn-ghost btn-block" href="${backHref}" data-link>Cancel</a>
                </div>
                <p class="hint side-hint">Drafts are private to you. Publishing makes the test visible to students in ${esc(branch || 'your branch')} · the chosen year (or the selected students); they can start once the window opens.</p>
              </div>
            </aside>
          </div>
        </form>`,
    });
    bind();
    bindQuestionLists();
    renderAudience();
    updateSummary();
  }

  paint();
}
