import { api } from '../api.js';
import {
  accountCreatedModal, backLink, confirmDialog, emptyBlock, esc, examStatusChip, fmtWindow, icon,
  initials, loadingBlock, openModal, shell, statCard, toast, yearLabel, yearOptionsHtml,
} from '../ui.js';
import { showCredentialsModal } from './faculty.js';

const BRANCH_CHOICES = ['CSE', 'IT', 'CSD', 'EEE', 'Mechanical', 'Civil', 'ECE'];

function adminEyebrow(admin) {
  const parts = ['Administration'];
  if (admin && admin.college) parts.push(admin.college);
  return parts.join(' · ');
}

function branchOptionsHtml(selected = '') {
  const list = [...BRANCH_CHOICES];
  if (selected && !list.some((b) => b.toLowerCase() === selected.toLowerCase())) list.push(selected);
  const options = ['<option value="">Select branch…</option>'];
  for (const b of list) {
    const value = b === 'Mechanical' ? 'Mechanical' : b;
    options.push(`<option value="${esc(value)}" ${selected && selected.toLowerCase() === b.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`);
  }
  options.push(`<option value="__other" ${selected && !list.some((b) => b.toLowerCase() === selected.toLowerCase()) ? 'selected' : ''}>Other…</option>`);
  return options.join('');
}

function facultyRowsHtml(list) {
  return list.map((f) => `
    <tr>
      <td>
        <div class="cell-person">
          <div class="avatar avatar-sm">${esc(initials(f.name))}</div>
          <div><div class="cell-strong">${esc(f.name)}</div><div class="cell-sub">${esc(f.username || 'No username')} · ${esc(f.email)}</div></div>
        </div>
      </td>
      <td>${f.is_active ? '<span class="chip chip-live"><span class="pulse-dot"></span>Active</span>' : '<span class="chip chip-closed">Deactivated</span>'}</td>
      <td class="num">${f.student_count}</td>
      <td class="num">${f.exam_count}</td>
      <td class="cell-actions">
        <button type="button" class="btn btn-sm btn-secondary" data-faculty-edit="${f.id}" data-name="${esc(f.name)}">${icon('edit', 14)} Edit</button>
        ${f.is_active
    ? `<button type="button" class="btn btn-sm btn-danger-outline" data-faculty-off="${f.id}" data-name="${esc(f.name)}">Deactivate</button>`
    : `<button type="button" class="btn btn-sm btn-secondary" data-faculty-on="${f.id}" data-name="${esc(f.name)}">Reactivate</button>`}
        <button type="button" class="btn btn-sm btn-danger-outline" data-faculty-remove="${f.id}" data-name="${esc(f.name)}">${icon('trash', 14)} Remove</button>
      </td>
    </tr>`).join('');
}

function facultyGroupsHtml(faculty, filter) {
  const shown = filter ? faculty.filter((f) => (f.branch || '').toLowerCase() === filter.toLowerCase()) : faculty;
  if (!faculty.length) {
    return emptyBlock({
      iconName: 'users',
      title: 'No faculty accounts yet',
      text: 'Create a faculty account, choose its branch, and that faculty member can add students and create tests for the branch.',
    });
  }
  if (!shown.length) {
    return emptyBlock({
      iconName: 'users',
      title: 'No faculty in this branch',
      text: 'Choose “All branches” or create a faculty account in this branch.',
    });
  }
  const groups = new Map();
  for (const f of shown) {
    const key = f.branch || 'No branch';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  const keys = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  return keys.map((branch) => {
    const list = groups.get(branch);
    return `
      <div class="branch-group" data-branch-group="${esc(branch)}">
        <div class="branch-group-head">
          <h3 class="branch-group-title"><span class="chip chip-accent">${esc(branch)}</span> <span class="branch-count">${list.length} faculty member${list.length === 1 ? '' : 's'}</span></h3>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Faculty member</th><th>Status</th><th class="num">Students</th><th class="num">Tests</th><th></th></tr></thead>
            <tbody>${facultyRowsHtml(list)}</tbody>
          </table>
        </div>
      </div>`;
  }).join('');
}

export async function adminDashboardView(root, ctx) {
  let data = null;
  let branchFilter = '';

  function paint() {
    const s = data.stats;
    const admin = data.admin || {};
    const branches = data.branches || [];
    root.innerHTML = shell({
      role: 'admin',
      active: 'faculty',
      eyebrow: adminEyebrow(admin),
      title: 'Faculty accounts',
      subtitle: 'Each administrator manages their own college only. Add faculty, choose their branch, and edit or remove accounts — faculty see every student and test inside their own branch only.',
      actions: `<button type="button" class="btn btn-primary" id="new-faculty">${icon('plus', 16)} New faculty</button>`,
      content: `
        <div class="stat-grid stat-grid-3">
          ${statCard({ iconName: 'users', label: 'Faculty accounts', value: s.faculty_total, hint: `${s.faculty_active} active · ${s.branch_count} branch${s.branch_count === 1 ? '' : 'es'}` })}
          ${statCard({ iconName: 'user', label: 'Students enrolled', value: s.students_total, hint: 'across all branches and years' })}
          ${statCard({ iconName: 'file', label: 'Tests created', value: s.exams_total, hint: `${s.live_exams} live right now` })}
        </div>

        <section class="card mt-24">
          <div class="card-head">
            <div>
              <h2 class="card-title">College details</h2>
              <p class="card-sub">The email domain is used to generate a college email when a student is added without one (for example <code>rollnumber@${esc(admin.email_domain || 'college.edu')}</code>).</p>
            </div>
          </div>
          <form id="college-form" class="form-grid college-form" novalidate>
            <div class="field">
              <label class="label" for="college-name">College name</label>
              <input class="input" id="college-name" maxlength="120" value="${esc(admin.college || '')}" placeholder="e.g. Sunrise Institute of Technology">
            </div>
            <div class="field">
              <label class="label" for="college-domain">Student email domain</label>
              <input class="input" id="college-domain" maxlength="253" value="${esc(admin.college_domain || '')}" placeholder="e.g. college.edu">
              <span class="hint">Leave blank to derive it from the college name${admin.email_domain ? ` (currently ${esc(admin.email_domain)})` : ''}.</span>
            </div>
            <div class="field field-actions">
              <button type="submit" class="btn btn-secondary" id="save-college">Save college details</button>
            </div>
          </form>
        </section>

        <section class="card mt-24">
          <div class="card-head">
            <div>
              <h2 class="card-title">Faculty by branch</h2>
              <p class="card-sub">Faculty list grouped by branch. Filter to one branch, then edit, deactivate or remove a faculty account.</p>
            </div>
            <div class="card-head-actions">
              <label class="label sr-only" for="branch-filter">Filter by branch</label>
              <select class="input input-sm" id="branch-filter" aria-label="Filter faculty by branch">
                <option value="">All branches</option>
                ${branches.map((b) => `<option value="${esc(b.branch)}" ${branchFilter.toLowerCase() === b.branch.toLowerCase() ? 'selected' : ''}>${esc(b.branch)} (${b.faculty_count})</option>`).join('')}
              </select>
            </div>
          </div>
          <div id="faculty-table">${facultyGroupsHtml(data.faculty, branchFilter)}</div>
        </section>`,
    });
    bind();
  }

  function facultyById(id) {
    return data.faculty.find((f) => String(f.id) === String(id));
  }

  function bind() {
    root.querySelector('#new-faculty').addEventListener('click', () => openFacultyModal(null));
    const filterEl = root.querySelector('#branch-filter');
    filterEl.addEventListener('change', () => {
      branchFilter = filterEl.value;
      root.querySelector('#faculty-table').innerHTML = facultyGroupsHtml(data.faculty, branchFilter);
      bindFacultyRows();
    });

    root.querySelector('#college-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = root.querySelector('#save-college');
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = 'Saving…';
      try {
        const res = await api('PATCH', '/api/admin/settings', {
          college: root.querySelector('#college-name').value.trim(),
          college_domain: root.querySelector('#college-domain').value.trim(),
        });
        data.admin = res.admin;
        toast('College details saved.', 'success');
        await reload();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Save college details';
      }
    });

    bindFacultyRows();
  }

  function bindFacultyRows() {
    const table = root.querySelector('#faculty-table');
    table.querySelectorAll('[data-faculty-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openFacultyModal(facultyById(btn.dataset.facultyEdit)));
    });
    table.querySelectorAll('[data-faculty-off]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Deactivate faculty account?',
          message: `<b>${esc(btn.dataset.name)}</b> will be signed out immediately and won’t be able to sign in again until you reactivate the account. Their tests are kept.`,
          confirmLabel: 'Deactivate',
          danger: true,
        });
        if (!ok) return;
        try {
          await api('PATCH', `/api/admin/faculty/${btn.dataset.facultyOff}`, { is_active: false });
          toast('Faculty account deactivated.', 'success');
          await reload();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
    table.querySelectorAll('[data-faculty-on]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api('PATCH', `/api/admin/faculty/${btn.dataset.facultyOn}`, { is_active: true });
          toast(`${btn.dataset.name} can sign in again.`, 'success');
          await reload();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
    table.querySelectorAll('[data-faculty-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Remove faculty account?',
          message: `<b>${esc(btn.dataset.name)}</b> will be removed permanently. Tests created by this faculty member and their submissions will also be removed; students stay in their branch roster.`,
          confirmLabel: 'Remove faculty',
          danger: true,
        });
        if (!ok) return;
        try {
          await api('DELETE', `/api/admin/faculty/${btn.dataset.facultyRemove}`);
          toast('Faculty account removed.', 'success');
          await reload();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
  }

  async function reload() {
    data = await api('GET', '/api/admin/dashboard');
    if (ctx.isStale()) return;
    if (branchFilter && !(data.branches || []).some((b) => b.branch.toLowerCase() === branchFilter.toLowerCase())) branchFilter = '';
    paint();
  }

  function openFacultyModal(faculty) {
    const editing = !!faculty;
    const modal = openModal({
      title: editing ? 'Edit faculty account' : 'New faculty account',
      size: 'modal-md',
      body: `
        <form id="faculty-form" class="form-stack" novalidate>
          <div class="field">
            <label class="label" for="fac-name">Full name</label>
            <input class="input" id="fac-name" name="name" maxlength="80" placeholder="e.g. Dr. Ada Rao" autocomplete="off" value="${esc(faculty ? faculty.name : '')}" required>
          </div>
          <div class="field">
            <label class="label" for="fac-email">Email address</label>
            <input class="input" id="fac-email" name="email" type="email" maxlength="254" placeholder="e.g. ada.rao@college.edu" autocomplete="off" value="${esc(faculty ? faculty.email : '')}" required>
            <span class="hint">Existing email sign-in remains available alongside the username.</span>
          </div>
          <div class="field">
            <label class="label" for="fac-username">Username</label>
            <input class="input" id="fac-username" name="username" maxlength="40" placeholder="e.g. ada.rao" autocomplete="off" value="${esc(faculty ? faculty.username : '')}" required>
          </div>
          <div class="field">
            <label class="label" for="fac-password">${editing ? 'Reset password (optional)' : 'Password'}</label>
            <input class="input" id="fac-password" name="password" type="password" minlength="8" maxlength="128" autocomplete="new-password" ${editing ? '' : 'required'}>
            <span class="hint">${editing ? 'Enter a new password to reset it; leave blank to keep the current password.' : 'Use at least 8 characters. The password can be reset later by editing this account.'}</span>
          </div>
          <div class="field">
            <label class="label" for="fac-branch">Branch</label>
            <select class="input" id="fac-branch" name="branch" required>${branchOptionsHtml(faculty ? faculty.branch : '')}</select>
            <span class="hint">Faculty see only students, tests, results and downloads of their own branch.</span>
          </div>
          <div class="field" id="fac-branch-other-field" hidden>
            <label class="label" for="fac-branch-other">Other branch name</label>
            <input class="input" id="fac-branch-other" maxlength="40" placeholder="e.g. Civil" autocomplete="off">
          </div>
        </form>`,
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>
          <button type="submit" form="faculty-form" class="btn btn-primary" data-x="save">${editing ? 'Save changes' : 'Create faculty'}</button>`);
        const form = ctl.el.querySelector('#faculty-form');
        const branchEl = ctl.el.querySelector('#fac-branch');
        const otherField = ctl.el.querySelector('#fac-branch-other-field');
        const otherInput = ctl.el.querySelector('#fac-branch-other');
        const saveBtn = ctl.actionsEl.querySelector('[data-x="save"]');
        const syncOther = () => { otherField.hidden = branchEl.value !== '__other'; };
        branchEl.addEventListener('change', syncOther);
        syncOther();
        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (saveBtn.disabled) return;
          const name = ctl.el.querySelector('#fac-name').value.trim();
          const email = ctl.el.querySelector('#fac-email').value.trim();
          const username = ctl.el.querySelector('#fac-username').value.trim();
          const password = ctl.el.querySelector('#fac-password').value;
          const branch = branchEl.value === '__other' ? otherInput.value.trim() : branchEl.value;
          if (!name || !email || !username) { ctl.error('Enter the full name, email address and username.'); return; }
          if (!branch) { ctl.error('Select the branch this faculty member belongs to.'); return; }
          if ((!editing && !password) || (password && password.length < 8)) { ctl.error('Set a password with at least 8 characters.'); return; }
          saveBtn.disabled = true;
          saveBtn.textContent = editing ? 'Saving…' : 'Creating…';
          ctl.error('');
          try {
            if (editing) {
              const payload = { name, email, username, branch };
              if (password) payload.password = password;
              await api('PATCH', `/api/admin/faculty/${faculty.id}`, payload);
              modal.close();
              toast(password ? 'Faculty account updated and password reset.' : 'Faculty account updated.', 'success');
              await reload();
            } else {
              await api('POST', '/api/admin/faculty', { name, email, username, password, branch });
              modal.close();
              accountCreatedModal({
                title: 'Faculty account created',
                intro: `<b>${esc(name)}</b> can now sign in at the Faculty workspace. Branch: <b>${esc(branch)}</b>.`,
                email: email.trim().toLowerCase(),
                username,
                password,
                note: 'Share these credentials securely. Faculty can also sign in using their email address.',
              });
              await reload();
            }
          } catch (err) {
            ctl.error(err.message);
            saveBtn.disabled = false;
            saveBtn.textContent = editing ? 'Save changes' : 'Create faculty';
          }
        });
        setTimeout(() => ctl.el.querySelector('#fac-name').focus(), 30);
      },
    });
    return modal;
  }

  root.innerHTML = shell({
    role: 'admin', active: 'faculty', eyebrow: 'Administration', title: 'Faculty accounts', content: loadingBlock(),
  });
  try {
    data = await api('GET', '/api/admin/dashboard');
  } catch (err) {
    if (!ctx.isStale()) root.innerHTML = shell({ role: 'admin', active: 'faculty', eyebrow: 'Administration', title: 'Faculty accounts', content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not load the dashboard</h3><p class="empty-text">${esc(err.message)}</p></div>` });
    return;
  }
  if (ctx.isStale()) return;
  paint();
}

export async function adminOversightView(root, ctx) {
  root.innerHTML = shell({
    role: 'admin', active: 'oversight', eyebrow: 'Administration', title: 'Oversight', content: loadingBlock(),
  });
  let data;
  try {
    data = await api('GET', '/api/admin/dashboard');
  } catch (err) {
    if (!ctx.isStale()) root.innerHTML = shell({ role: 'admin', active: 'oversight', eyebrow: 'Administration', title: 'Oversight', content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not load oversight</h3><p class="empty-text">${esc(err.message)}</p></div>` });
    return;
  }
  if (ctx.isStale()) return;

  const cards = data.faculty.length
    ? data.faculty.map((f) => `
      <section class="card oversight-card">
        <div class="oversight-head">
          <div class="cell-person">
            <div class="avatar">${esc(initials(f.name))}</div>
            <div>
              <div class="cell-strong oversize">${esc(f.name)}</div>
              <div class="cell-sub">${esc(f.email)}${f.branch ? ` · ${esc(f.branch)} branch` : ''}</div>
            </div>
          </div>
          <div class="oversight-meta">
            ${f.is_active ? '<span class="chip chip-live"><span class="pulse-dot"></span>Active</span>' : '<span class="chip chip-closed">Deactivated</span>'}
            <span class="chip chip-accent">${esc(f.branch || 'No branch')}</span>
            <span class="oversight-count">${icon('users', 14)} ${f.student_count} student${f.student_count === 1 ? '' : 's'} in branch</span>
            <span class="oversight-count">${icon('file', 14)} ${f.exam_count} test${f.exam_count === 1 ? '' : 's'}</span>
          </div>
        </div>
        ${f.exams.length ? `
        <div class="table-wrap table-inset">
          <table class="table">
            <thead><tr><th>Test</th><th>Branch / year</th><th>Window</th><th>Status</th><th class="num">Questions</th><th class="num">Submissions</th><th>Results</th></tr></thead>
            <tbody>
              ${f.exams.map((e) => `
                <tr>
                  <td><div class="cell-strong">${esc(e.title)}</div><div class="cell-sub">${esc(e.subject)}</div></td>
                  <td><span class="chip chip-accent">${esc(e.class_section)}</span></td>
                  <td class="cell-sub">${esc(fmtWindow(e.start_at, e.end_at))}</td>
                  <td>${examStatusChip(e.status)}</td>
                  <td class="num">${e.question_count}</td>
                  <td class="num">${e.submission_count}</td>
                  <td>${e.results_released ? '<span class="chip chip-released">Released</span>' : '<span class="chip chip-muted">Not released</span>'}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>` : '<div class="oversight-empty">No tests created yet.</div>'}
      </section>`).join('')
    : emptyBlock({ iconName: 'users', title: 'No faculty accounts yet', text: 'Once the administrator creates faculty accounts, their tests will appear here.' });

  const admin = data.admin || {};
  root.innerHTML = shell({
    role: 'admin',
    active: 'oversight',
    eyebrow: adminEyebrow(admin),
    title: 'Oversight',
    subtitle: 'A high-level, read-only view of every faculty member’s branch, tests and submissions across the college.',
    content: `
      <div class="notice notice-info">${icon('eye', 18)}<div><b>Read-only.</b> Oversight shows tests and submission counts at a glance — not student accounts, answers or grades.</div></div>
      <div class="oversight-list">${cards}</div>
      <div class="page-foot">${backLink('/admin', 'Back to faculty accounts')}</div>`,
  });
}

/**
 * Administrator → Students.
 *
 * Lists every student of this administrator's college across branches and years,
 * lets the administrator change a student's branch (only admins may do this) and
 * reset one or many student passwords with a downloadable credentials sheet.
 */
export async function adminStudentsView(root, ctx) {
  let data;
  try {
    data = await api('GET', '/api/admin/dashboard');
  } catch (err) {
    if (!ctx.isStale()) root.innerHTML = shell({ role: 'admin', active: 'students', eyebrow: 'Administration', title: 'Students', content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not load students</h3><p class="empty-text">${esc(err.message)}</p></div>` });
    return;
  }
  if (ctx.isStale()) return;

  const admin = data.admin || {};
  const allBranches = [...new Set([...(data.branches || []).map((b) => b.branch), ...data.students.map((s) => s.branch)].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const selected = new Set();
  let branchFilter = '';
  let yearFilter = '';
  let search = '';

  const filteredStudents = () => data.students.filter((s) => {
    if (branchFilter && String(s.branch || '').toLowerCase() !== branchFilter.toLowerCase()) return false;
    if (yearFilter && Number(s.year) !== Number(yearFilter)) return false;
    if (search) {
      const hay = `${s.name} ${s.roll_number} ${s.email} ${s.branch}`.toLowerCase();
      if (!hay.includes(search.toLowerCase())) return false;
    }
    return true;
  });

  function selectionUi() {
    const countEl = root.querySelector('#ast-selected-count');
    const resetBtn = root.querySelector('#ast-reset-selected');
    if (countEl) countEl.textContent = `${selected.size} selected`;
    if (resetBtn) resetBtn.disabled = selected.size === 0;
    const clearBtn = root.querySelector('#ast-clear-selection');
    if (clearBtn) clearBtn.disabled = selected.size === 0;
  }

  function renderTable() {
    const box = root.querySelector('#ast-table-box');
    if (!box) return;
    const shown = filteredStudents();
    box.innerHTML = shown.length ? `
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th class="cell-check"><input type="checkbox" id="ast-select-all" aria-label="Select all shown students" ${shown.length && shown.every((s) => selected.has(s.id)) ? 'checked' : ''}></th>
              <th>Student</th><th>Roll number / Username</th><th>Branch</th><th>Year</th><th>Email</th><th>Added by</th><th>Status</th><th></th>
            </tr>
          </thead>
          <tbody>
            ${shown.map((s) => `
              <tr>
                <td class="cell-check"><input type="checkbox" class="ast-select" data-id="${s.id}" aria-label="Select ${esc(s.name)}" ${selected.has(s.id) ? 'checked' : ''}></td>
                <td><div class="cell-strong">${esc(s.name)}</div><div class="cell-sub">${esc(s.class_section)}</div></td>
                <td class="cell-strong">${esc(s.roll_number)}</td>
                <td><span class="chip chip-accent">${esc(s.branch)}</span></td>
                <td>${esc(yearLabel(s.year))}</td>
                <td class="cell-sub">${esc(s.email)}</td>
                <td class="cell-sub">${esc(s.faculty_name || '—')}</td>
                <td>${s.is_active ? '<span class="chip chip-live"><span class="pulse-dot"></span>Active</span>' : '<span class="chip chip-closed">Deactivated</span>'}</td>
                <td class="cell-actions">
                  <button type="button" class="btn btn-sm btn-secondary" data-ast-edit="${s.id}">${icon('edit', 14)} Edit / Branch</button>
                  <button type="button" class="btn btn-sm btn-secondary" data-ast-reset="${s.id}" data-name="${esc(s.name)}">${icon('refresh', 14)} Reset password</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>` : emptyBlock({
      iconName: 'users',
      title: data.students.length ? 'No students match these filters' : 'No students yet',
      text: data.students.length ? 'Change the branch, year or search filter.' : 'Students are added by faculty members for their branch and year. They will appear here.',
    });

    const selectAll = box.querySelector('#ast-select-all');
    if (selectAll) {
      selectAll.addEventListener('change', () => {
        for (const s of shown) {
          if (selectAll.checked) selected.add(s.id); else selected.delete(s.id);
        }
        renderTable();
      });
    }
    box.querySelectorAll('.ast-select').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = Number(cb.dataset.id);
        if (cb.checked) selected.add(id); else selected.delete(id);
        selectionUi();
        const selAll = box.querySelector('#ast-select-all');
        if (selAll) selAll.checked = shown.length > 0 && shown.every((s) => selected.has(s.id));
      });
    });
    box.querySelectorAll('[data-ast-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = data.students.find((x) => String(x.id) === btn.dataset.astEdit);
        if (s) openEditStudent(s);
      });
    });
    box.querySelectorAll('[data-ast-reset]').forEach((btn) => {
      btn.addEventListener('click', () => resetPasswords([Number(btn.dataset.astReset)]));
    });
    selectionUi();
  }

  function paint() {
    const s = data.stats;
    root.innerHTML = shell({
      role: 'admin',
      active: 'students',
      eyebrow: adminEyebrow(admin),
      title: 'Students',
      subtitle: `Every student in ${esc(admin.college || 'this college')} across branches and years. Only an administrator can change a student’s branch. Faculty create students inside their own branch, and both faculty and administrators can reset passwords.`,
      content: `
        <div class="stat-grid stat-grid-3">
          ${statCard({ iconName: 'users', label: 'Students enrolled', value: s.students_total, hint: `${s.active_students} active` })}
          ${statCard({ iconName: 'layers', label: 'Branches', value: s.branch_count, hint: 'with faculty, students or tests' })}
          ${statCard({ iconName: 'users', label: 'Faculty accounts', value: s.faculty_total, hint: `${s.faculty_active} active` })}
        </div>
        <section class="card mt-24">
          <div class="card-head">
            <div>
              <h2 class="card-title">Student accounts</h2>
              <p class="card-sub">Search, filter by branch or year, change a student’s branch, or reset passwords. Reset passwords are shown once and can be downloaded as Excel.</p>
            </div>
          </div>
          <div class="student-toolbar">
            <div class="field">
              <label class="label" for="ast-search">Search</label>
              <input class="input" id="ast-search" type="search" placeholder="Name, roll number or email" value="${esc(search)}">
            </div>
            <div class="field">
              <label class="label" for="ast-branch">Branch</label>
              <select class="input" id="ast-branch">
                <option value="">All branches</option>
                ${allBranches.map((b) => `<option value="${esc(b)}" ${b.toLowerCase() === branchFilter.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label class="label" for="ast-year">Year</label>
              <select class="input" id="ast-year">
                <option value="">All years</option>
                ${[1, 2, 3, 4].map((y) => `<option value="${y}" ${String(y) === String(yearFilter) ? 'selected' : ''}>${esc(yearLabel(y))}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="student-actions-bar">
            <span class="selected-pill" id="ast-selected-count">0 selected</span>
            <button type="button" class="btn btn-sm btn-secondary" id="ast-clear-selection" disabled>Clear selection</button>
            <button type="button" class="btn btn-sm btn-primary" id="ast-reset-selected" disabled>${icon('refresh', 14)} Reset selected passwords</button>
          </div>
          <div id="ast-table-box"></div>
        </section>`,
    });

    root.querySelector('#ast-search').addEventListener('input', (e) => { search = e.target.value; renderTable(); });
    root.querySelector('#ast-branch').addEventListener('change', (e) => { branchFilter = e.target.value; renderTable(); });
    root.querySelector('#ast-year').addEventListener('change', (e) => { yearFilter = e.target.value; renderTable(); });
    root.querySelector('#ast-clear-selection').addEventListener('click', () => { selected.clear(); renderTable(); });
    root.querySelector('#ast-reset-selected').addEventListener('click', () => resetPasswords([...selected]));
    renderTable();
  }

  function openEditStudent(student) {
    const modal = openModal({
      title: 'Edit student',
      size: 'modal-md',
      body: `
        <form id="ast-edit-form" class="form-stack" novalidate>
          <div class="field">
            <label class="label">Roll number / Username</label>
            <input class="input" value="${esc(student.roll_number)}" readonly>
          </div>
          <div class="field">
            <label class="label" for="ast-edit-name">Full name</label>
            <input class="input" id="ast-edit-name" maxlength="80" value="${esc(student.name)}" required>
          </div>
          <div class="field">
            <label class="label" for="ast-edit-branch">Branch</label>
            <select class="input" id="ast-edit-branch">${branchOptionsHtml(student.branch)}</select>
            <input class="input" id="ast-edit-branch-other" maxlength="40" placeholder="Type the branch name" hidden>
            <span class="hint">Only an administrator can change a student’s branch. The student moves to the new branch’s rosters and sees tests for the new branch and year.</span>
          </div>
          <div class="field">
            <label class="label" for="ast-edit-year">Year</label>
            <select class="input" id="ast-edit-year">${yearOptionsHtml(student.year)}</select>
          </div>
          <div class="field">
            <label class="label" for="ast-edit-email">Email</label>
            <input class="input" id="ast-edit-email" type="email" maxlength="254" value="${esc(student.email)}" required>
          </div>
        </form>`,
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>
          <button type="submit" form="ast-edit-form" class="btn btn-primary" data-x="save">Save changes</button>`);
        const form = ctl.el.querySelector('#ast-edit-form');
        const saveBtn = ctl.actionsEl.querySelector('[data-x="save"]');
        const branchEl = ctl.el.querySelector('#ast-edit-branch');
        const otherEl = ctl.el.querySelector('#ast-edit-branch-other');
        const syncOther = () => { otherEl.hidden = branchEl.value !== '__other'; if (!otherEl.hidden) otherEl.focus(); };
        branchEl.addEventListener('change', syncOther);
        syncOther();
        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (saveBtn.disabled) return;
          const name = ctl.el.querySelector('#ast-edit-name').value.trim();
          const year = Number(ctl.el.querySelector('#ast-edit-year').value);
          const email = ctl.el.querySelector('#ast-edit-email').value.trim();
          const branch = branchEl.value === '__other' ? otherEl.value.trim() : branchEl.value;
          if (!name || !year || !email) { ctl.error('Fill in the name, year and email.'); return; }
          if (!branch) { ctl.error('Choose the student’s branch.'); return; }
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving…';
          ctl.error('');
          try {
            await api('PATCH', `/api/admin/students/${student.id}`, { name, year, email, branch });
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
      const res = await api('POST', '/api/admin/students/reset-password', { student_ids: ids });
      selected.clear();
      showCredentialsModal({
        title: 'New passwords generated — download credentials',
        intro: `${res.count} student password${res.count === 1 ? '' : 's'} reset. The old password${res.count === 1 ? ' no longer works' : 's no longer work'}.`,
        rows: res.credentials,
        filename: 'reset-student-credentials.xlsx',
        endpoint: '/api/admin/students/credentials.xlsx',
      });
      await reload();
    } catch (err) { toast(err.message, 'error'); }
  }

  async function reload() {
    try {
      data = await api('GET', '/api/admin/dashboard');
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    for (const id of [...selected]) {
      if (!data.students.some((s) => s.id === id)) selected.delete(id);
    }
    paint();
  }

  paint();
}
