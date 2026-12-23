import { api } from '../api.js';
import {
  accountCreatedModal, confirmDialog, emptyBlock, esc, examStatusChip, fmtDate, fmtDuration, fmtTimeShort,
  icon, initials, loadingBlock, openModal, progressBar, shell, statCard, toast,
} from '../ui.js';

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
        <div class="cell-sub">${esc(e.subject)}</div>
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
    role: 'faculty', active: 'exams', eyebrow: 'Faculty workspace', title: 'Exams',
    actions: `<a class="btn btn-primary" href="/faculty/exams/new" data-link>${icon('plus', 16)} New exam</a>`,
    content: loadingBlock(),
  });

  let data;
  try {
    data = await api('GET', '/api/faculty/dashboard');
  } catch (err) {
    if (!ctx.isStale()) root.innerHTML = shell({ role: 'faculty', active: 'exams', eyebrow: 'Faculty workspace', title: 'Exams', content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not load your exams</h3><p class="empty-text">${esc(err.message)}</p></div>` });
    return;
  }
  if (ctx.isStale()) return;

  const s = data.stats;
  const examsHtml = data.exams.length
    ? `
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>Exam</th><th>Class / section</th><th>Window</th><th class="num">Duration</th><th>Status</th><th>Submissions</th><th></th></tr>
          </thead>
          <tbody>${data.exams.map(examRow).join('')}</tbody>
        </table>
      </div>`
    : emptyBlock({
      iconName: 'file',
      title: 'No exams yet',
      text: 'Create your first essay exam: set the window, duration and violation limit, write the questions, then publish it to your class.',
      action: `<a class="btn btn-primary" href="/faculty/exams/new" data-link>${icon('plus', 16)} Create your first exam</a>`,
    });

  root.innerHTML = shell({
    role: 'faculty',
    active: 'exams',
    eyebrow: 'Faculty workspace',
    title: 'Exams',
    subtitle: 'Draft, publish and manage your essay exams. Results stay hidden until you release them.',
    actions: `<a class="btn btn-primary" href="/faculty/exams/new" data-link>${icon('plus', 16)} New exam</a>`,
    content: `
      <div class="stat-grid stat-grid-4">
        ${statCard({ iconName: 'users', label: 'Students', value: s.student_count, hint: `${s.sections.length} class${s.sections.length === 1 ? '' : 'es'}` })}
        ${statCard({ iconName: 'play', label: 'Live now', value: s.live_count, hint: `${s.draft_count} draft${s.draft_count === 1 ? '' : 's'}` })}
        ${statCard({ iconName: 'edit', label: 'Awaiting grades', value: s.pending_grading, hint: 'submitted attempts' })}
        ${statCard({ iconName: 'award', label: 'Results released', value: s.released_count, hint: 'exams visible to students' })}
      </div>
      <section class="card mt-24">
        <div class="card-head">
          <div>
            <h2 class="card-title">Your exams</h2>
            <p class="card-sub">Open an exam to manage its window, review submissions, grade and release results.</p>
          </div>
        </div>
        ${examsHtml}
      </section>`,
  });
}

export async function facultyStudentsView(root, ctx) {
  let data = null;
  let query = '';

  function paint() {
    const sections = data.stats.sections;
    const q = query.trim().toLowerCase();
    const students = data.students.filter((st) => !q
      || st.name.toLowerCase().includes(q)
      || st.roll_number.toLowerCase().includes(q)
      || st.email.toLowerCase().includes(q)
      || st.class_section.toLowerCase().includes(q));

    const rows = students.map((st) => `
      <tr>
        <td>
          <div class="cell-person">
            <div class="avatar avatar-sm">${esc(initials(st.name))}</div>
            <div><div class="cell-strong">${esc(st.name)}</div><div class="cell-sub">${esc(st.email)}</div></div>
          </div>
        </td>
        <td><span class="mono">${esc(st.roll_number)}</span></td>
        <td><span class="chip chip-accent">${esc(st.class_section)}</span></td>
        <td>${st.is_active ? '<span class="chip chip-live"><span class="pulse-dot"></span>Active</span>' : '<span class="chip chip-closed">Deactivated</span>'}</td>
        <td class="num">${st.attempt_count}</td>
        <td class="cell-actions cell-actions-tight">
          <button type="button" class="btn btn-sm btn-ghost" data-st-edit="${st.id}">${icon('edit', 14)} Edit</button>
          <button type="button" class="btn btn-sm btn-ghost" data-st-pw="${st.id}">${icon('key', 14)} Password</button>
          ${st.is_active
    ? `<button type="button" class="btn btn-sm btn-ghost btn-ghost-danger" data-st-off="${st.id}">Deactivate</button>`
    : `<button type="button" class="btn btn-sm btn-ghost" data-st-on="${st.id}">Reactivate</button>`}
        </td>
      </tr>`).join('');

    const tableHtml = data.students.length === 0
      ? emptyBlock({
        iconName: 'users',
        title: 'No students yet',
        text: 'Add the students in your class. Each student signs in with their college email (or roll number) and the password you set for them — you can change it any time.',
        action: `<button type="button" class="btn btn-primary" id="add-student-empty">${icon('plus', 16)} Add your first student</button>`,
      })
      : (students.length
        ? `<div class="table-wrap"><table class="table">
            <thead><tr><th>Student</th><th>Roll number</th><th>Class / section</th><th>Status</th><th class="num">Exams taken</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table></div>`
        : emptyBlock({ iconName: 'search', title: 'No students match your search', text: 'Try a different name, roll number or section.' }));

    root.innerHTML = shell({
      role: 'faculty',
      active: 'students',
      eyebrow: 'Faculty workspace',
      title: 'Students',
      subtitle: `${data.students.length} student${data.students.length === 1 ? '' : 's'}${sections.length ? ` across ${sections.length} class${sections.length === 1 ? '' : 'es'}` : ''}. Students sign in with their college email (or roll number) and the password you set for them — you keep the password and can change it any time. They cannot register themselves.`,
      actions: `<button type="button" class="btn btn-primary" id="add-student">${icon('plus', 16)} Add student</button>`,
      content: `
        <section class="card">
          <div class="card-head card-head-toolbar">
            <div class="search-box">
              ${icon('search', 16)}
              <input id="student-search" class="search-input" type="search" placeholder="Search name, roll number, email or section…" value="${esc(query)}" aria-label="Search students">
            </div>
            <span class="cell-sub" id="student-count">${students.length} of ${data.students.length} shown</span>
          </div>
          <div id="students-table">${tableHtml}</div>
        </section>`,
    });
    bind();
  }

  function bind() {
    const search = root.querySelector('#student-search');
    if (search) {
      search.addEventListener('input', () => {
        query = search.value;
        const pos = search.selectionStart;
        paint();
        const next = root.querySelector('#student-search');
        if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch { /* ignore */ } }
      });
    }
    const addBtn = root.querySelector('#add-student') || root.querySelector('#add-student-empty');
    if (addBtn) addBtn.addEventListener('click', openAddModal);

    root.querySelectorAll('[data-st-edit]').forEach((btn) => btn.addEventListener('click', () => openEditModal(Number(btn.dataset.stEdit))));
    root.querySelectorAll('[data-st-pw]').forEach((btn) => btn.addEventListener('click', () => openPasswordModal(Number(btn.dataset.stPw))));
    root.querySelectorAll('[data-st-off]').forEach((btn) => btn.addEventListener('click', async () => {
      const st = data.students.find((x) => x.id === Number(btn.dataset.stOff));
      const ok = await confirmDialog({
        title: 'Deactivate student account?',
        message: `<b>${esc(st.name)}</b> (${esc(st.roll_number)}) will be signed out and won’t be able to sign in. Their submitted work is kept.`,
        confirmLabel: 'Deactivate',
        danger: true,
      });
      if (!ok) return;
      try {
        await api('PATCH', `/api/faculty/students/${st.id}`, { is_active: false });
        toast(`${st.name} can no longer sign in.`, 'success');
        await reload();
      } catch (err) { toast(err.message, 'error'); }
    }));
    root.querySelectorAll('[data-st-on]').forEach((btn) => btn.addEventListener('click', async () => {
      const st = data.students.find((x) => x.id === Number(btn.dataset.stOn));
      try {
        await api('PATCH', `/api/faculty/students/${st.id}`, { is_active: true });
        toast(`${st.name} can sign in again.`, 'success');
        await reload();
      } catch (err) { toast(err.message, 'error'); }
    }));
  }

  async function reload() {
    data = await api('GET', '/api/faculty/dashboard');
    if (ctx.isStale()) return;
    paint();
  }

  function openAddModal() {
    const sections = data.stats.sections || [];
    const modal = openModal({
      title: 'Add student',
      size: 'modal-md',
      body: `
        <form id="student-form" class="form-stack" novalidate>
          <div class="field">
            <label class="label" for="as-name">Full name</label>
            <input class="input" id="as-name" maxlength="80" placeholder="e.g. Ravi Kumar" autocomplete="off" required>
          </div>
          <div class="grid-2">
            <div class="field">
              <label class="label" for="as-roll">Roll number</label>
              <input class="input" id="as-roll" maxlength="40" placeholder="e.g. 21X1A0501" autocomplete="off" required>
            </div>
            <div class="field">
              <label class="label" for="as-section">Class / section</label>
              <input class="input" id="as-section" list="as-sections" maxlength="60" placeholder="e.g. CSE-A" autocomplete="off" required>
              <datalist id="as-sections">${sections.map((s) => `<option value="${esc(s)}"></option>`).join('')}</datalist>
            </div>
          </div>
          <div class="field">
            <label class="label" for="as-email">College email (sign-in ID)</label>
            <input class="input" id="as-email" type="email" maxlength="254" placeholder="21x1a0501@college.edu" autocomplete="off" required>
            <span class="hint">Filled from the roll number automatically — edit it if your college uses a different format.</span>
          </div>
          <div class="field">
            <label class="label" for="as-password">Password</label>
            <input class="input" id="as-password" type="password" maxlength="128" autocomplete="new-password" placeholder="At least 8 characters" required>
            <span class="hint">You set and keep this password — the student signs in with it straight away. You can change it any time from the Students page.</span>
          </div>
        </form>`,
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>
          <button type="submit" form="student-form" class="btn btn-primary" data-x="create">Create student</button>`);
        const form = ctl.el.querySelector('#student-form');
        const roll = ctl.el.querySelector('#as-roll');
        const email = ctl.el.querySelector('#as-email');
        const createBtn = ctl.actionsEl.querySelector('[data-x="create"]');
        let emailTouched = false;
        let lastDerived = '';
        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());

        roll.addEventListener('input', () => {
          const r = roll.value.trim();
          const derived = r ? `${r.toLowerCase()}@college.edu` : '';
          if (!emailTouched || email.value.trim().toLowerCase() === lastDerived) {
            email.value = derived;
            lastDerived = derived.toLowerCase();
          }
        });
        email.addEventListener('input', () => {
          emailTouched = email.value.trim() !== '' && email.value.trim().toLowerCase() !== lastDerived;
        });

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (createBtn.disabled) return;
          const payload = {
            name: ctl.el.querySelector('#as-name').value.trim(),
            roll_number: roll.value.trim(),
            email: email.value.trim(),
            class_section: ctl.el.querySelector('#as-section').value.trim(),
            password: ctl.el.querySelector('#as-password').value,
          };
          if (!payload.name || !payload.roll_number || !payload.email || !payload.class_section) {
            ctl.error('Fill in the name, roll number, email and class / section.');
            return;
          }
          if (payload.password.length < 8) {
            ctl.error('Choose a password with at least 8 characters.');
            ctl.el.querySelector('#as-password').focus();
            return;
          }
          createBtn.disabled = true;
          createBtn.textContent = 'Creating…';
          ctl.error('');
          try {
            const res = await api('POST', '/api/faculty/students', payload);
            modal.close();
            accountCreatedModal({
              title: 'Student account created',
              intro: `<b>${esc(payload.name)}</b> can now sign in at the Student workspace.`,
              email: res.student.email,
              note: 'The student signs in with the password you set. You can change it any time with “Password” on the Students page — it can never be viewed, only reset.',
            });
            await reload();
          } catch (err) {
            ctl.error(err.message);
            createBtn.disabled = false;
            createBtn.textContent = 'Create student';
          }
        });
        setTimeout(() => ctl.el.querySelector('#as-name').focus(), 30);
      },
    });
    return modal;
  }

  function openPasswordModal(id) {
    const st = data.students.find((x) => x.id === id);
    if (!st) return;
    openModal({
      title: `Change password — ${st.name}`,
      size: 'modal-md',
      body: `
        <form id="student-pw-form" class="form-stack" novalidate>
          <p class="modal-text">Set a new password for <b>${esc(st.name)}</b> (${esc(st.email)}). They sign in with the new password straight away — the old password stops working and their open sessions are signed out.</p>
          <div class="field">
            <label class="label" for="sp-password">New password</label>
            <input class="input" id="sp-password" type="password" maxlength="128" autocomplete="new-password" placeholder="At least 8 characters" required>
            <span class="hint">Passwords can’t be viewed later — note it down to share with the student.</span>
          </div>
        </form>`,
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>
          <button type="submit" form="student-pw-form" class="btn btn-primary" data-x="save">Change password</button>`);
        const form = ctl.el.querySelector('#student-pw-form');
        const saveBtn = ctl.actionsEl.querySelector('[data-x="save"]');
        const pwInput = ctl.el.querySelector('#sp-password');
        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (saveBtn.disabled) return;
          if (pwInput.value.length < 8) { ctl.error('Choose a password with at least 8 characters.'); pwInput.focus(); return; }
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving…';
          ctl.error('');
          try {
            await api('PUT', `/api/faculty/students/${id}/password`, { password: pwInput.value });
            ctl.close();
            toast(`Password changed. ${st.name} signs in with the new password.`, 'success');
            await reload();
          } catch (err) {
            ctl.error(err.message);
            saveBtn.disabled = false;
            saveBtn.textContent = 'Change password';
          }
        });
        setTimeout(() => pwInput.focus(), 30);
      },
    });
  }

  function openEditModal(id) {
    const st = data.students.find((x) => x.id === id);
    if (!st) return;
    const sections = data.stats.sections || [];
    const modal = openModal({
      title: 'Edit student',
      body: `
        <form id="edit-student-form" class="form-stack" novalidate>
          <div class="field"><label class="label" for="es-name">Full name</label>
            <input class="input" id="es-name" maxlength="80" value="${esc(st.name)}"></div>
          <div class="field"><label class="label" for="es-section">Class / section</label>
            <input class="input" id="es-section" list="es-sections" maxlength="60" value="${esc(st.class_section)}">
            <datalist id="es-sections">${sections.map((s) => `<option value="${esc(s)}"></option>`).join('')}</datalist>
            <span class="hint">Changing the section changes which exams this student sees.</span></div>
          <div class="field"><label class="label">Sign-in email</label>
            <input class="input" value="${esc(st.email)}" disabled></div>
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
          const class_section = ctl.el.querySelector('#es-section').value.trim();
          if (!name || !class_section) { ctl.error('Name and class / section are required.'); return; }
          saveBtn.disabled = true;
          ctl.error('');
          try {
            await api('PATCH', `/api/faculty/students/${id}`, { name, class_section });
            modal.close();
            toast('Student updated.', 'success');
            await reload();
          } catch (err) {
            ctl.error(err.message);
            saveBtn.disabled = false;
          }
        });
      },
    });
  }

  root.innerHTML = shell({ role: 'faculty', active: 'students', eyebrow: 'Faculty workspace', title: 'Students', content: loadingBlock() });
  try {
    data = await api('GET', '/api/faculty/dashboard');
  } catch (err) {
    if (!ctx.isStale()) root.innerHTML = shell({ role: 'faculty', active: 'students', eyebrow: 'Faculty workspace', title: 'Students', content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not load your students</h3><p class="empty-text">${esc(err.message)}</p></div>` });
    return;
  }
  if (ctx.isStale()) return;
  paint();
}
