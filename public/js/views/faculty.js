import { api, apiDownload } from '../api.js';
import {
  confirmDialog, emptyBlock, esc, examStatusChip, fmtDate, fmtDuration, fmtTimeShort, icon, initials,
  loadingBlock, openModal, progressBar, shell, statCard, toast, yearLabel, yearOptionsHtml,
} from '../ui.js';

export function wirePasswordToggles(scope) {
  scope.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = scope.querySelector(`#${btn.dataset.togglePassword}`);
      if (!input) return;
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      btn.innerHTML = icon(showing ? 'eye' : 'eye-off', 18);
      btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
      input.focus();
    });
  });
}

/* ------------------------------------------------------------------- exams */

function examRow(e) {
  const subLine = e.submission_count
    ? `${e.submitted_count} submitted${e.in_progress_count ? ` · ${e.in_progress_count} in progress` : ''}`
    : '';
  const grading = e.submitted_count > 0
    ? `<div class="grade-pill">${progressBar(e.graded_answers, e.total_answers)}<span>${e.graded_answers}/${e.total_answers} graded</span></div>`
    : '';
  return `
    <tr>
      <td>
        <a class="row-title" href="/faculty/exams/${e.id}" data-link>${esc(e.title)}</a>
        <div class="cell-sub">${esc(e.subject)} · ${esc(e.pass_mark)} / ${esc(e.total_marks)} pass marks / total</div>
      </td>
      <td><span class="chip chip-accent">${esc(e.class_section)}</span></td>
      <td>
        <div>${esc(fmtDate(e.start_at))}</div>
        <div class="cell-sub">${esc(fmtTimeShort(e.start_at))} – ${esc(fmtTimeShort(e.end_at))}</div>
      </td>
      <td class="num">${esc(fmtDuration(e.duration_minutes))}</td>
      <td>
        ${examStatusChip(e.status)}
        ${e.results_released ? '<span class="chip chip-released">Results released</span>' : ''}
      </td>
      <td>
        ${e.submission_count ? `<div>${esc(subLine)}</div>${grading}` : `<span class="cell-sub">No submissions</span>`}
      </td>
      <td class="cell-actions">
        <a class="btn btn-sm btn-secondary" href="/faculty/exams/${e.id}" data-link>Open ${icon('chevron-right', 14)}</a>
      </td>
    </tr>`;
}

export async function facultyExamsView(root, ctx) {
  root.innerHTML = shell({
    role: 'faculty', active: 'exams', eyebrow: 'Faculty workspace', title: 'Tests',
    actions: `<a class="btn btn-primary" href="/faculty/exams/new" data-link>${icon('plus', 16)} New test</a>`,
    content: loadingBlock(),
  });

  let data;
  try {
    data = await api('GET', '/api/faculty/dashboard');
  } catch (err) {
    if (!ctx.isStale()) root.innerHTML = shell({ role: 'faculty', active: 'exams', eyebrow: 'Faculty workspace', title: 'Tests', content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not load your tests</h3><p class="empty-text">${esc(err.message)}</p></div>` });
    return;
  }
  if (ctx.isStale()) return;

  const s = data.stats;
  const examsHtml = data.exams.length
    ? `
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>Test</th><th>Branch / year</th><th>Window</th><th class="num">Duration</th><th>Status</th><th>Submissions</th><th></th></tr>
          </thead>
          <tbody>${data.exams.map(examRow).join('')}</tbody>
        </table>
      </div>`
    : emptyBlock({
      iconName: 'file',
      title: 'No tests yet',
      text: `Create your first test for the ${data.branch || 'your'} branch: type a subject and test name, choose the year, add multiple-choice or essay questions, then publish it to that branch and year.`,
      action: `<a class="btn btn-primary" href="/faculty/exams/new" data-link>${icon('plus', 16)} Create your first test</a>`,
    });

  root.innerHTML = shell({
    role: 'faculty',
    active: 'exams',
    eyebrow: data.branch ? `Faculty workspace · ${data.branch} branch` : 'Faculty workspace',
    title: 'Tests',
    subtitle: `Create and manage tests for ${esc(data.branch || 'your')} branch students. A test is visible only to students of its branch and year, and results stay hidden until you release them.`,
    actions: `<a class="btn btn-primary" href="/faculty/exams/new" data-link>${icon('plus', 16)} New test</a>`,
    content: `
      <div class="stat-grid stat-grid-4">
        ${statCard({ iconName: 'users', label: `${data.branch || 'Branch'} students`, value: s.student_count, hint: `across all years · ${s.year_count} year${s.year_count === 1 ? '' : 's'}` })}
        ${statCard({ iconName: 'play', label: 'Live now', value: s.live_count, hint: `${s.draft_count} draft${s.draft_count === 1 ? '' : 's'}` })}
        ${statCard({ iconName: 'edit', label: 'Awaiting grades', value: s.pending_grading, hint: 'submitted attempts' })}
        ${statCard({ iconName: 'award', label: 'Results released', value: s.released_count, hint: 'tests visible to students' })}
      </div>
      <section class="card mt-24">
        <div class="card-head">
          <div>
            <h2 class="card-title">Your tests</h2>
            <p class="card-sub">Open a test to manage its window, review submissions, grade and release results.</p>
          </div>
        </div>
        ${examsHtml}
      </section>`,
  });
}

/* ---------------------------------------------------------------- students */

function rowClientValidate(row, allRows) {
  const errors = { ...(row.errors || {}) };
  // clear stale client errors; server duplicate errors are kept only while the field is unchanged
  delete errors.name; delete errors.roll_number; delete errors.email;
  const name = String(row.name || '').trim();
  const roll = String(row.roll_number || '').trim();
  const email = String(row.email || '').trim().toLowerCase();
  if (!name) errors.name = 'Name is missing.';
  else if (name.length > 80) errors.name = 'Name is too long (80 characters max).';
  if (!roll) errors.roll_number = 'Roll number is missing.';
  else if (roll.length < 2 || roll.length > 40) errors.roll_number = 'Roll number must be 2–40 characters.';
  else if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(roll)) errors.roll_number = 'Use letters, digits, dots, dashes, underscores or slashes only.';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address.';
  if (roll) {
    const dupInFile = (allRows || []).filter((r) => String(r.roll_number || '').trim().toLowerCase() === roll.toLowerCase()).length > 1;
    if (dupInFile && !errors.roll_number) errors.roll_number = 'Duplicate roll number in this file.';
    if (row._serverRoll && row._serverRoll.toLowerCase() === roll.toLowerCase()) {
      if (row.duplicate_existing && !errors.roll_number) errors.roll_number = 'A student with this roll number already exists.';
    } else if (row.duplicate_existing) {
      row.duplicate_existing = false;
    }
  }
  if (email && row._serverEmail && email === row._serverEmail && row._serverEmailError) {
    errors.email = row._serverEmailError;
  }
  row.errors = errors;
  row.valid = Object.keys(errors).length === 0;
  return row;
}

function validateAllRows(rows) {
  for (const r of rows) rowClientValidate(r, rows);
  return rows;
}

export function showCredentialsModal({ title, intro, rows, filename = 'student-credentials.xlsx', endpoint = '/api/faculty/students/credentials.xlsx' }) {
  const modal = openModal({
    title,
    size: 'modal-lg',
    body: `
      <p class="modal-text">${intro || ''}</p>
      <div class="notice notice-warning">${icon('key', 18)}<div><b>Passwords are shown only now.</b> Download the Excel file and distribute it before closing — ExamX stores only password hashes, so the same passwords cannot be viewed again. Use Reset password later to generate new ones.</div></div>
      <div class="table-wrap credentials-table">
        <table class="table">
          <thead><tr><th>Name</th><th>Roll / Username</th><th>Branch</th><th>Year</th><th>Email</th><th>Password</th></tr></thead>
          <tbody>
            ${rows.map((r) => `
              <tr>
                <td>${esc(r.name)}</td>
                <td class="cell-strong">${esc(r.username || r.roll_number)}</td>
                <td><span class="chip chip-accent">${esc(r.branch || '')}</span></td>
                <td>${esc(yearLabel(r.year))}</td>
                <td class="cell-sub">${esc(r.email || '')}</td>
                <td><code class="pw-code">${esc(r.password || '')}</code></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`,
    onMount(ctl) {
      ctl.setActions(`
        <button type="button" class="btn btn-secondary" data-x="done">Done</button>
        <button type="button" class="btn btn-primary" data-x="download">${icon('file', 16)} Download Excel</button>`);
      ctl.actionsEl.querySelector('[data-x="done"]').addEventListener('click', () => ctl.close());
      const btn = ctl.actionsEl.querySelector('[data-x="download"]');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await apiDownload('POST', endpoint, { students: rows }, filename);
          toast('Credentials Excel downloaded.', 'success');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    },
  });
  return modal;
}

export async function facultyStudentsView(root, ctx) {
  let data = null;
  let yearFilter = 0;
  let search = '';
  const selected = new Set();

  function visibleStudents() {
    const q = search.trim().toLowerCase();
    return data.students.filter((s) => {
      if (yearFilter && Number(s.year) !== Number(yearFilter)) return false;
      if (!q) return true;
      return [s.name, s.roll_number, s.email, yearLabel(s.year)].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }

  function tableHtml() {
    const list = visibleStudents();
    const branch = data.branch || '';
    if (!data.students.length) {
      return emptyBlock({
        iconName: 'users',
        title: `No students in ${branch || 'your branch'} yet`,
        text: 'Add students one at a time or upload an Excel/CSV/PDF/Word list. Their branch is fixed to yours — select the year, upload or add a student, and ExamX creates their login.',
        action: `<button type="button" class="btn btn-primary" id="empty-add-student">${icon('plus', 16)} Add a student</button>`,
      });
    }
    if (!list.length) {
      return emptyBlock({ iconName: 'search', title: 'No matching students', text: 'Try another year or clear the search.' });
    }
    const allVisibleSelected = list.length > 0 && list.every((s) => selected.has(s.id));
    return `
      <div class="table-wrap">
        <table class="table" id="students-table">
          <thead>
            <tr>
              <th class="check-col"><input type="checkbox" id="select-all-students" aria-label="Select all shown students" ${allVisibleSelected ? 'checked' : ''}></th>
              <th>Student</th><th>Roll / Username</th><th>Year</th><th>Status</th><th class="num">Attempts</th><th></th>
            </tr>
          </thead>
          <tbody>
            ${list.map((s) => `
              <tr>
                <td class="check-col"><input type="checkbox" class="student-select" data-id="${s.id}" aria-label="Select ${esc(s.name)}" ${selected.has(s.id) ? 'checked' : ''}></td>
                <td>
                  <div class="cell-person">
                    <div class="avatar avatar-sm">${esc(initials(s.name))}</div>
                    <div>
                      <div class="cell-strong">${esc(s.name)}</div>
                      <div class="cell-sub">${esc(s.email)}</div>
                    </div>
                  </div>
                </td>
                <td><span class="cell-strong">${esc(s.roll_number)}</span></td>
                <td><span class="chip chip-accent">${esc(yearLabel(s.year))}</span></td>
                <td>${s.is_active ? '<span class="chip chip-live"><span class="pulse-dot"></span>Active</span>' : '<span class="chip chip-closed">Deactivated</span>'}</td>
                <td class="num">${s.attempt_count || 0}</td>
                <td class="cell-actions">
                  <button type="button" class="btn btn-sm btn-secondary" data-st-edit="${s.id}">${icon('edit', 14)} Edit</button>
                  <button type="button" class="btn btn-sm btn-secondary" data-st-reset="${s.id}" data-name="${esc(s.name)}">${icon('refresh', 14)} Reset password</button>
                  ${s.is_active
    ? `<button type="button" class="btn btn-sm btn-danger-outline" data-st-off="${s.id}" data-name="${esc(s.name)}">Deactivate</button>`
    : `<button type="button" class="btn btn-sm btn-secondary" data-st-on="${s.id}" data-name="${esc(s.name)}">Reactivate</button>`}
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  function updateSelectionUi() {
    const btn = root.querySelector('#reset-selected');
    const count = root.querySelector('#selected-count');
    if (count) count.textContent = selected.size ? `${selected.size} selected` : '';
    if (btn) {
      btn.disabled = selected.size === 0;
      btn.innerHTML = `${icon('refresh', 14)} Reset password${selected.size ? ` (${selected.size})` : ''}`;
    }
  }

  function renderTable() {
    const box = root.querySelector('#students-table-box');
    box.innerHTML = tableHtml();
    bindTable();
    updateSelectionUi();
  }

  function resetSelection() {
    selected.clear();
  }

  function openAddStudent() {
    const branch = data.branch || '';
    const modal = openModal({
      title: 'Add a student',
      size: 'modal-md',
      body: `
        <form id="add-student-form" class="form-stack" novalidate>
          <div class="field">
            <label class="label" for="as-branch">Branch</label>
            <input class="input" id="as-branch" value="${esc(branch)}" readonly>
            <span class="hint">Fixed to your branch — you can only add ${esc(branch)} students.</span>
          </div>
          <div class="field">
            <label class="label" for="as-year">Year</label>
            <select class="input" id="as-year" required>${yearOptionsHtml(0)}</select>
          </div>
          <div class="field">
            <label class="label" for="as-name">Full name</label>
            <input class="input" id="as-name" maxlength="80" placeholder="e.g. Aarav Sharma" autocomplete="off" required>
          </div>
          <div class="field">
            <label class="label" for="as-roll">Roll number (username)</label>
            <input class="input" id="as-roll" maxlength="40" placeholder="e.g. 23IT0101" autocomplete="off" required>
            <span class="hint">The student signs in with this roll number as their username.</span>
          </div>
          <div class="field">
            <label class="label" for="as-email">Email (optional)</label>
            <input class="input" id="as-email" type="email" maxlength="254" placeholder="Leave blank to generate from the roll number" autocomplete="off">
            <span class="hint">If blank, ExamX generates <code>rollnumber@${esc(data.college_domain || 'college.edu')}</code>. Username = roll number.</span>
          </div>
          <div class="field">
            <label class="label" for="as-password">Password (optional)</label>
            <div class="input-wrap">
              <input class="input" id="as-password" type="password" minlength="8" maxlength="128" autocomplete="new-password" placeholder="Leave blank to generate a random password">
              <button type="button" class="input-affix" data-toggle-password="as-password" aria-label="Show password">${icon('eye', 18)}</button>
            </div>
            <span class="hint">At least 8 characters. Leave blank and ExamX generates a unique random password, shown once in the credentials download.</span>
          </div>
        </form>`,
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>
          <button type="submit" form="add-student-form" class="btn btn-primary" data-x="create">Add student</button>`);
        const form = ctl.el.querySelector('#add-student-form');
        wirePasswordToggles(ctl.el);
        const saveBtn = ctl.actionsEl.querySelector('[data-x="create"]');
        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (saveBtn.disabled) return;
          const year = Number(ctl.el.querySelector('#as-year').value);
          const name = ctl.el.querySelector('#as-name').value.trim();
          const roll = ctl.el.querySelector('#as-roll').value.trim();
          const email = ctl.el.querySelector('#as-email').value.trim();
          const password = ctl.el.querySelector('#as-password').value;
          if (!year) { ctl.error('Select the student’s year.'); return; }
          if (!name || !roll) { ctl.error('Enter the student’s name and roll number.'); return; }
          if (password && password.length < 8) { ctl.error('The password must be at least 8 characters (or leave it blank to generate one).'); return; }
          saveBtn.disabled = true;
          saveBtn.textContent = 'Adding…';
          ctl.error('');
          try {
            const payload = { name, roll_number: roll, email, year, branch };
            if (password) payload.password = password;
            const res = await api('POST', '/api/faculty/students', payload);
            modal.close();
            showCredentialsModal({
              title: 'Student added — download credentials',
              intro: `<b>${esc(name)}</b> was added to <b>${esc(res.student.class_section)}</b> as <b>${esc(res.student.roll_number)}</b>.`,
              rows: [res.credentials],
            });
            await reload();
          } catch (err) {
            ctl.error(err.message);
            saveBtn.disabled = false;
            saveBtn.textContent = 'Add student';
          }
        });
        setTimeout(() => ctl.el.querySelector('#as-name').focus(), 30);
      },
    });
    return modal;
  }

  function openEditStudent(student) {
    const modal = openModal({
      title: 'Edit student',
      size: 'modal-md',
      body: `
        <form id="edit-student-form" class="form-stack" novalidate>
          <div class="field">
            <label class="label">Roll number / Username</label>
            <input class="input" value="${esc(student.roll_number)}" readonly>
          </div>
          <div class="field">
            <label class="label" for="es-name">Full name</label>
            <input class="input" id="es-name" maxlength="80" value="${esc(student.name)}" required>
          </div>
          <div class="field">
            <label class="label" for="es-year">Year</label>
            <select class="input" id="es-year">${yearOptionsHtml(student.year)}</select>
          </div>
          <div class="field">
            <label class="label" for="es-email">Email</label>
            <input class="input" id="es-email" type="email" maxlength="254" value="${esc(student.email)}" required>
          </div>
          <div class="field">
            <label class="label">Branch</label>
            <input class="input" value="${esc(student.branch)}" readonly>
          </div>
        </form>`,
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>
          <button type="submit" form="edit-student-form" class="btn btn-primary" data-x="save">Save changes</button>`);
        const form = ctl.el.querySelector('#edit-student-form');
        const saveBtn = ctl.actionsEl.querySelector('[data-x="save"]');
        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (saveBtn.disabled) return;
          const name = ctl.el.querySelector('#es-name').value.trim();
          const year = Number(ctl.el.querySelector('#es-year').value);
          const email = ctl.el.querySelector('#es-email').value.trim();
          if (!name || !year || !email) { ctl.error('Fill in the name, year and email.'); return; }
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving…';
          try {
            await api('PATCH', `/api/faculty/students/${student.id}`, { name, year, email });
            modal.close();
            toast('Student updated.', 'success');
            await reload();
          } catch (err) {
            ctl.error(err.message);
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save changes';
          }
        });
      },
    });
    return modal;
  }

  async function resetPasswords(ids) {
    const ok = await confirmDialog({
      title: ids.length === 1 ? 'Reset this student’s password?' : `Reset passwords for ${ids.length} students?`,
      message: 'New unique random passwords will be generated. The old passwords stop working immediately and a fresh credentials Excel file will be available to download.',
      confirmLabel: ids.length === 1 ? 'Reset password' : `Reset ${ids.length} passwords`,
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await api('POST', '/api/faculty/students/reset-password', { student_ids: ids });
      resetSelection();
      showCredentialsModal({
        title: 'New passwords generated — download credentials',
        intro: `${res.count} student password${res.count === 1 ? '' : 's'} reset. The old password${res.count === 1 ? ' no longer works' : 's no longer work'}.`,
        rows: res.credentials,
        filename: 'reset-student-credentials.xlsx',
      });
      await reload();
    } catch (err) { toast(err.message, 'error'); }
  }

  function openBulkUpload() {
    const branch = data.branch || '';
    let targetYear = 0;
    let previewRows = [];
    let fileLabel = '';
    let busy = false;

    const modal = openModal({
      title: 'Bulk upload students',
      size: 'modal-lg',
      body: `
        <div class="upload-target" id="bu-target">
          <div><span class="upload-target-label">Branch</span> <span class="chip chip-accent">${esc(branch)}</span> <span class="hint-inline">fixed to your branch</span></div>
          <div id="bu-target-year"><span class="upload-target-label">Year</span> <span class="chip chip-muted">Choose a year first</span></div>
        </div>
        <div class="upload-controls">
          <div class="field">
            <label class="label" for="bu-year">Year of the students in the file</label>
            <select class="input" id="bu-year" required>${yearOptionsHtml(0)}</select>
          </div>
          <div class="field">
            <label class="label" for="bu-branch">Branch</label>
            <input class="input" id="bu-branch" value="${esc(branch)}" readonly>
          </div>
          <div class="field">
            <label class="label" for="bu-password">Common password for all students</label>
            <div class="input-wrap">
              <input class="input" id="bu-password" type="password" minlength="8" maxlength="128" autocomplete="new-password" placeholder="At least 8 characters" required>
              <button type="button" class="input-affix" data-toggle-password="bu-password" aria-label="Show password">${icon('eye', 18)}</button>
            </div>
            <span class="hint">Username = roll number. This one password is set for every student in the file; only its hash is stored.</span>
          </div>
          <div class="field field-actions">
            <button type="button" class="btn btn-secondary" id="download-student-template">${icon('file', 16)} Download sample Excel template</button>
          </div>
        </div>
        <div class="field upload-file-field">
          <label class="label" for="bu-file">Upload file — Excel (.xlsx), CSV, PDF or Word (.docx)</label>
          <input class="input" type="file" id="bu-file" accept=".xlsx,.xls,.csv,.tsv,.pdf,.docx" disabled>
          <span class="hint" id="bu-file-hint">Select the year and enter the common password above to enable upload. Every student in the file is added to the selected year and the ${esc(branch)} branch.</span>
        </div>
        <div class="form-error" id="bu-error" hidden></div>
        <div id="bu-preview"></div>`,
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">Close</button>
          <button type="button" class="btn btn-primary" id="bu-save" disabled>Confirm & create students</button>`);
        const yearEl = ctl.el.querySelector('#bu-year');
        const pwEl = ctl.el.querySelector('#bu-password');
        const fileEl = ctl.el.querySelector('#bu-file');
        const hintEl = ctl.el.querySelector('#bu-file-hint');
        const errorEl = ctl.el.querySelector('#bu-error');
        const previewEl = ctl.el.querySelector('#bu-preview');
        const saveBtn = ctl.actionsEl.querySelector('#bu-save');
        const targetYearEl = ctl.el.querySelector('#bu-target-year');
        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());
        wirePasswordToggles(ctl.el);

        function showError(msg) { errorEl.textContent = msg || ''; errorEl.hidden = !msg; }
        const passwordReady = () => pwEl.value.length >= 8;
        const saveDisabled = () => busy || !targetYear || !passwordReady() || !previewRows.length || previewRows.some((r) => !r.valid);

        function syncUploadState() {
          const y = Number(yearEl.value);
          const okPw = passwordReady();
          fileEl.disabled = busy || !y || !okPw;
          if (!y) {
            hintEl.textContent = 'Select the year and enter the common password above to enable upload. Every student in the file is added to the selected year and the branch shown above.';
          } else if (!okPw) {
            hintEl.textContent = 'Enter a common password (at least 8 characters) to enable upload. Username = roll number for every student.';
          } else {
            hintEl.textContent = `Every student in the file is added to ${branch} · ${yearLabel(y)} with username = roll number and the common password above.`;
          }
          saveBtn.disabled = saveDisabled();
        }

        function setBusy(b) {
          busy = b;
          ctl.setBusy(b);
          syncUploadState();
          if (b) saveBtn.disabled = true;
        }

        function renderPreview() {
          const validCount = previewRows.filter((r) => r.valid).length;
          const errorCount = previewRows.length - validCount;
          if (!previewRows.length && !fileLabel) { previewEl.innerHTML = ''; saveBtn.disabled = true; return; }
          previewEl.innerHTML = `
            <div class="upload-preview-head">
              <div>
                <div class="upload-preview-title">Adding <b>${previewRows.length}</b> student${previewRows.length === 1 ? '' : 's'} to <span class="chip chip-accent">${esc(branch)} · ${esc(yearLabel(targetYear))}</span></div>
                <div class="cell-sub">${esc(fileLabel)} · ${validCount} valid · ${errorCount} need attention</div>
              </div>
              <div class="cell-sub">${errorCount ? 'Correct the highlighted cells before saving.' : 'All rows look good — you can save.'}</div>
            </div>
            ${previewRows.length ? `
            <div class="table-wrap upload-preview-table">
              <table class="table">
                <thead><tr><th>#</th><th>Name</th><th>Roll number</th><th>Email (optional)</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  ${previewRows.map((r, idx) => {
    const errs = r.errors || {};
    const statusText = r.valid ? 'Ready' : Object.values(errs).join(' ');
    return `
                    <tr class="${r.valid ? '' : 'row-invalid'}" data-row="${idx}">
                      <td>${r.row_number ?? idx + 1}</td>
                      <td>
                        <input class="input input-sm ${errs.name ? 'input-error' : ''}" data-field="name" value="${esc(r.name || '')}" aria-label="Name for row ${idx + 1}">
                        ${errs.name ? `<div class="cell-error">${esc(errs.name)}</div>` : ''}
                      </td>
                      <td>
                        <input class="input input-sm ${errs.roll_number ? 'input-error' : ''}" data-field="roll_number" value="${esc(r.roll_number || '')}" aria-label="Roll number for row ${idx + 1}">
                        ${errs.roll_number ? `<div class="cell-error">${esc(errs.roll_number)}</div>` : ''}
                      </td>
                      <td>
                        <input class="input input-sm ${errs.email ? 'input-error' : ''}" data-field="email" value="${esc(r.email || '')}" placeholder="${r.generated_email ? `Auto: ${esc(r.generated_email)}` : 'Optional'}" aria-label="Email for row ${idx + 1}">
                        ${errs.email ? `<div class="cell-error">${esc(errs.email)}</div>` : ''}
                      </td>
                      <td>${r.valid ? '<span class="chip chip-live">Ready</span>' : `<span class="chip chip-closed">Fix needed</span>`}</td>
                      <td class="cell-actions"><button type="button" class="btn btn-sm btn-ghost btn-ghost-danger" data-remove-row="${idx}">Remove</button></td>
                    </tr>`;
  }).join('')}
                </tbody>
              </table>
            </div>` : '<div class="cell-sub">No rows found — fix the file and upload again, or correct it in Excel and retry.</div>'}`;
          bindPreview();
          saveBtn.disabled = saveDisabled();
        }

        function bindPreview() {
          previewEl.querySelectorAll('[data-remove-row]').forEach((btn) => {
            btn.addEventListener('click', () => {
              previewRows.splice(Number(btn.dataset.removeRow), 1);
              validateAllRows(previewRows);
              renderPreview();
            });
          });
          previewEl.querySelectorAll('input[data-field]').forEach((input) => {
            input.addEventListener('input', () => {
              const tr = input.closest('tr');
              const row = previewRows[Number(tr.dataset.row)];
              const field = input.dataset.field;
              row[field] = input.value;
              if (field === 'email') {
                row.email = input.value.trim();
                if (row._serverEmail && row.email.toLowerCase() !== row._serverEmail) row._serverEmailError = '';
              }
              validateAllRows(previewRows);
              // update error text and classes without losing the focused input
              const errs = row.errors || {};
              tr.classList.toggle('row-invalid', !row.valid);
              const cells = tr.querySelectorAll('td');
              cells[1].querySelector('.cell-error')?.remove();
              cells[2].querySelector('.cell-error')?.remove();
              cells[3].querySelector('.cell-error')?.remove();
              input.classList.toggle('input-error', !!errs[field]);
              ['name', 'roll_number', 'email'].forEach((f, i) => {
                const cell = cells[i + 1];
                const inp = cell.querySelector('input');
                inp.classList.toggle('input-error', !!errs[f]);
                let errEl = cell.querySelector('.cell-error');
                if (errs[f]) {
                  if (!errEl) { errEl = document.createElement('div'); errEl.className = 'cell-error'; cell.appendChild(errEl); }
                  errEl.textContent = errs[f];
                } else if (errEl) errEl.remove();
              });
              cells[4].innerHTML = row.valid ? '<span class="chip chip-live">Ready</span>' : '<span class="chip chip-closed">Fix needed</span>';
              const validCount = previewRows.filter((r) => r.valid).length;
              const errCount = previewRows.length - validCount;
              const sub = previewEl.querySelector('.upload-preview-head .cell-sub');
              if (sub) sub.textContent = `${fileLabel} · ${validCount} valid · ${errCount} need attention`;
              saveBtn.disabled = saveDisabled();
            });
          });
        }

        yearEl.addEventListener('change', () => {
          const y = Number(yearEl.value);
          targetYear = y;
          targetYearEl.innerHTML = y
            ? `<span class="upload-target-label">Year</span> <span class="chip chip-accent">${esc(yearLabel(y))}</span>`
            : `<span class="upload-target-label">Year</span> <span class="chip chip-muted">Choose a year first</span>`;
          if (!y) {
            previewRows = []; fileLabel = ''; fileEl.value = '';
            previewEl.innerHTML = ''; saveBtn.disabled = true;
          }
          syncUploadState();
          showError('');
        });

        pwEl.addEventListener('input', () => {
          syncUploadState();
        });

        fileEl.addEventListener('change', async () => {
          const file = fileEl.files && fileEl.files[0];
          if (!file || !targetYear) return;
          if (!passwordReady()) { showError('Enter the common password (at least 8 characters) before uploading.'); fileEl.value = ''; return; }
          showError('');
          setBusy(true);
          try {
            const dataBase64 = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('Could not read the selected file.'));
              reader.readAsDataURL(file);
            });
            const res = await api('POST', '/api/faculty/students/import/preview', { filename: file.name, data_base64: dataBase64, year: targetYear });
            previewRows = (res.rows || []).map((r) => ({
              ...r,
              _serverRoll: r.roll_number || '',
              _serverEmail: (r.email || '').toLowerCase(),
              _serverEmailError: (r.errors && r.errors.email) || '',
            }));
            fileLabel = file.name;
            validateAllRows(previewRows);
            renderPreview();
          } catch (err) {
            previewRows = []; fileLabel = '';
            previewEl.innerHTML = '';
            showError(err.message);
          } finally {
            fileEl.value = '';
            setBusy(false);
          }
        });

        ctl.el.querySelector('#download-student-template').addEventListener('click', async () => {
          try {
            await apiDownload('GET', '/api/faculty/students/import-template.xlsx', undefined, 'student-upload-template.xlsx');
          } catch (err) { toast(err.message, 'error'); }
        });

        saveBtn.addEventListener('click', async () => {
          if (saveDisabled()) return;
          if (!passwordReady()) { showError('Enter the common password (at least 8 characters) before saving.'); pwEl.focus(); return; }
          setBusy(true);
          showError('');
          try {
            const res = await api('POST', '/api/faculty/students/import', {
              year: targetYear,
              password: pwEl.value,
              rows: previewRows.map((r) => ({
                row_number: r.row_number, name: r.name, roll_number: r.roll_number, email: r.email,
              })),
            });
            modal.close();
            showCredentialsModal({
              title: `${res.count} student${res.count === 1 ? '' : 's'} added — download credentials`,
              intro: `All students were added to <b>${esc(res.class_section)}</b>.`,
              rows: res.credentials,
            });
            await reload();
          } catch (err) {
            if (err.data && Array.isArray(err.data.rows)) {
              previewRows = err.data.rows.map((r) => ({
                ...r,
                _serverRoll: r.roll_number || '',
                _serverEmail: (r.email || '').toLowerCase(),
                _serverEmailError: (r.errors && r.errors.email) || '',
              }));
              renderPreview();
            }
            showError(err.message);
          } finally {
            setBusy(false);
          }
        });
        ctl.error = (msg) => { showError(msg); };
      },
    });
    return modal;
  }

  function bindTable() {
    const box = root.querySelector('#students-table-box');
    if (!box) return;
    const selectAll = box.querySelector('#select-all-students');
    if (selectAll) {
      selectAll.addEventListener('change', () => {
        for (const s of visibleStudents()) {
          if (selectAll.checked) selected.add(s.id); else selected.delete(s.id);
        }
        renderTable();
      });
    }
    box.querySelectorAll('.student-select').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = Number(cb.dataset.id);
        if (cb.checked) selected.add(id); else selected.delete(id);
        updateSelectionUi();
      });
    });
    box.querySelectorAll('[data-st-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = data.students.find((x) => String(x.id) === btn.dataset.stEdit);
        if (s) openEditStudent(s);
      });
    });
    box.querySelectorAll('[data-st-reset]').forEach((btn) => {
      btn.addEventListener('click', () => resetPasswords([Number(btn.dataset.stReset)]));
    });
    box.querySelectorAll('[data-st-off]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Deactivate student account?',
          message: `<b>${esc(btn.dataset.name)}</b> will be signed out and cannot sign in until reactivated.`,
          confirmLabel: 'Deactivate',
          danger: true,
        });
        if (!ok) return;
        try {
          await api('PATCH', `/api/faculty/students/${btn.dataset.stOff}`, { is_active: false });
          toast('Student deactivated.', 'success');
          await reload();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
    box.querySelectorAll('[data-st-on]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api('PATCH', `/api/faculty/students/${btn.dataset.stOn}`, { is_active: true });
          toast('Student reactivated.', 'success');
          await reload();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
    box.querySelector('#empty-add-student')?.addEventListener('click', openAddStudent);
  }

  function paint() {
    const s = data.stats;
    const branch = data.branch || '';
    root.innerHTML = shell({
      role: 'faculty',
      active: 'students',
      eyebrow: `Faculty workspace · ${branch} branch`,
      title: 'Students',
      subtitle: `Every student in the <b>${esc(branch)}</b> branch across all years (1st–4th). All ${esc(branch)} faculty share this roster; other branches are never visible.`,
      actions: `
        <button type="button" class="btn btn-secondary" id="bulk-upload">${icon('file', 16)} Bulk upload</button>
        <button type="button" class="btn btn-primary" id="new-student">${icon('plus', 16)} Add student</button>`,
      content: `
        <div class="stat-grid stat-grid-3">
          ${statCard({ iconName: 'users', label: `${branch} students`, value: s.student_count, hint: `${s.active_student_count} active across ${s.year_count} year${s.year_count === 1 ? '' : 's'}` })}
          ${statCard({ iconName: 'book', label: 'Branch', value: branch, hint: 'fixed to your faculty account' })}
          ${statCard({ iconName: 'file', label: 'Tests in branch', value: s.exam_count, hint: `${s.live_count} live · ${s.pending_grading} awaiting grades` })}
        </div>
        <section class="card mt-24">
          <div class="card-head roster-head">
            <div>
              <h2 class="card-title">${esc(branch)} branch roster</h2>
              <p class="card-sub">Students added by any ${esc(branch)} faculty member appear here for everyone in the branch. Credentials are downloaded once after creation or reset.</p>
            </div>
            <div class="roster-tools">
              <input class="input input-sm" id="student-search" type="search" placeholder="Search name, roll or email" value="${esc(search)}" aria-label="Search students">
              <select class="input input-sm" id="year-filter" aria-label="Filter by year">
                <option value="0">All years</option>
                ${[1, 2, 3, 4].map((y) => `<option value="${y}" ${Number(yearFilter) === y ? 'selected' : ''}>${yearLabel(y)}</option>`).join('')}
              </select>
              <span class="cell-sub" id="selected-count"></span>
              <button type="button" class="btn btn-sm btn-secondary" id="reset-selected" disabled>${icon('refresh', 14)} Reset password</button>
            </div>
          </div>
          <div id="students-table-box">${tableHtml()}</div>
        </section>`,
    });
    bind();
    bindTable();
    updateSelectionUi();
  }

  function bind() {
    root.querySelector('#new-student').addEventListener('click', openAddStudent);
    root.querySelector('#bulk-upload').addEventListener('click', openBulkUpload);
    root.querySelector('#reset-selected').addEventListener('click', () => resetPasswords([...selected]));
    root.querySelector('#student-search').addEventListener('input', (e) => {
      search = e.target.value;
      renderTable();
    });
    root.querySelector('#year-filter').addEventListener('change', (e) => {
      yearFilter = Number(e.target.value) || 0;
      renderTable();
    });
  }

  async function reload() {
    data = await api('GET', '/api/faculty/dashboard');
    if (ctx.isStale()) return;
    // Drop selection entries that no longer exist.
    const ids = new Set(data.students.map((s) => s.id));
    for (const id of [...selected]) if (!ids.has(id)) selected.delete(id);
    paint();
  }

  root.innerHTML = shell({ role: 'faculty', active: 'students', eyebrow: 'Faculty workspace', title: 'Students', content: loadingBlock() });
  try {
    data = await api('GET', '/api/faculty/dashboard');
  } catch (err) {
    if (!ctx.isStale()) root.innerHTML = shell({ role: 'faculty', active: 'students', eyebrow: 'Faculty workspace', title: 'Students', content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not load students</h3><p class="empty-text">${esc(err.message)}</p></div>` });
    return;
  }
  if (ctx.isStale()) return;
  paint();
}
