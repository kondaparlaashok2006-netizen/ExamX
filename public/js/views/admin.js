import { api } from '../api.js';
import {
  accountCreatedModal, backLink, confirmDialog, emptyBlock, esc, examStatusChip, fmtDate, fmtWindow, icon,
  initials, loadingBlock, openModal, shell, statCard, toast,
} from '../ui.js';

function facultyTable(faculty) {
  if (!faculty.length) {
    return emptyBlock({
      iconName: 'users',
      title: 'No faculty accounts yet',
      text: 'Create a faculty account so your faculty can start enrolling students and creating exams.',
    });
  }
  const rows = faculty.map((f) => `
    <tr>
      <td>
        <div class="cell-person">
          <div class="avatar avatar-sm">${esc(initials(f.name))}</div>
          <div><div class="cell-strong">${esc(f.name)}</div><div class="cell-sub">${esc(f.email)}</div></div>
        </div>
      </td>
      <td>${f.is_active ? '<span class="chip chip-live"><span class="pulse-dot"></span>Active</span>' : '<span class="chip chip-closed">Deactivated</span>'}</td>
      <td class="num">${f.student_count}</td>
      <td class="num">${f.exam_count}</td>
      <td class="cell-sub">${fmtDate(f.created_at)}</td>
      <td class="cell-actions">
        ${f.is_active
    ? `<button type="button" class="btn btn-sm btn-danger-outline" data-faculty-off="${f.id}" data-name="${esc(f.name)}">Deactivate</button>`
    : `<button type="button" class="btn btn-sm btn-secondary" data-faculty-on="${f.id}" data-name="${esc(f.name)}">Reactivate</button>`}
      </td>
    </tr>`).join('');
  return `
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>Faculty member</th><th>Status</th><th class="num">Students</th><th class="num">Exams</th><th>Added</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

export async function adminDashboardView(root, ctx) {
  let data = null;

  function paint() {
    const s = data.stats;
    const college = (data.admin && data.admin.college) || '';
    root.innerHTML = shell({
      role: 'admin',
      active: 'faculty',
      eyebrow: college ? `Administration · ${college}` : 'Administration',
      title: 'Faculty accounts',
      subtitle: 'Create faculty accounts for your college and control who can sign in. Deactivating a faculty member signs them out immediately.',
      actions: `<button type="button" class="btn btn-primary" id="new-faculty">${icon('plus', 16)} New faculty</button>`,
      content: `
        <div class="stat-grid stat-grid-3">
          ${statCard({ iconName: 'users', label: 'Faculty accounts', value: s.faculty_total, hint: `${s.faculty_active} active` })}
          ${statCard({ iconName: 'user', label: 'Students enrolled', value: s.students_total, hint: 'across all faculty' })}
          ${statCard({ iconName: 'file', label: 'Exams created', value: s.exams_total, hint: `${s.live_exams} live right now` })}
        </div>
        <section class="card mt-24">
          <div class="card-head">
            <div>
              <h2 class="card-title">All faculty</h2>
              <p class="card-sub">Faculty create students and exams inside their own workspace; you keep read-only oversight${college ? ' — only for your college' : ''}.</p>
            </div>
          </div>
          <div id="faculty-table">${facultyTable(data.faculty)}</div>
        </section>`,
    });
    bind();
  }

  function bind() {
    root.querySelector('#new-faculty').addEventListener('click', openCreateModal);

    root.querySelectorAll('[data-faculty-off]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.facultyOff;
        const ok = await confirmDialog({
          title: 'Deactivate faculty account?',
          message: `<b>${esc(btn.dataset.name)}</b> will be signed out immediately and won’t be able to sign in again until you reactivate the account. Their classes and exams are kept.`,
          confirmLabel: 'Deactivate',
          danger: true,
        });
        if (!ok) return;
        try {
          await api('PATCH', `/api/admin/faculty/${id}`, { is_active: false });
          toast('Faculty account deactivated.', 'success');
          await reload();
        } catch (err) { toast(err.message, 'error'); }
      });
    });

    root.querySelectorAll('[data-faculty-on]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api('PATCH', `/api/admin/faculty/${btn.dataset.facultyOn}`, { is_active: true });
          toast(`${btn.dataset.name} can sign in again.`, 'success');
          await reload();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
  }

  async function reload() {
    data = await api('GET', '/api/admin/dashboard');
    if (ctx.isStale()) return;
    paint();
  }

  function openCreateModal() {
    const modal = openModal({
      title: 'New faculty account',
      size: 'modal-md',
      body: `
        <form id="faculty-form" class="form-stack" novalidate>
          <div class="field">
            <label class="label" for="nf-name">Full name</label>
            <input class="input" id="nf-name" name="name" maxlength="80" placeholder="e.g. Dr. Ada Rao" autocomplete="off" required>
          </div>
          <div class="field">
            <label class="label" for="nf-email">Email address</label>
            <input class="input" id="nf-email" name="email" type="email" maxlength="254" placeholder="e.g. ada.rao@college.edu" autocomplete="off" required>
            <span class="hint">They’ll sign in with this email and choose their own password on their first sign-in.</span>
          </div>
        </form>`,
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">Cancel</button>
          <button type="submit" form="faculty-form" class="btn btn-primary" data-x="create">Create faculty</button>`);
        const form = ctl.el.querySelector('#faculty-form');
        const createBtn = ctl.actionsEl.querySelector('[data-x="create"]');

        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (createBtn.disabled) return;
          const name = ctl.el.querySelector('#nf-name').value.trim();
          const email = ctl.el.querySelector('#nf-email').value.trim();
          if (!name || !email) { ctl.error('Enter the full name and email address.'); return; }
          createBtn.disabled = true;
          createBtn.textContent = 'Creating…';
          ctl.error('');
          try {
            await api('POST', '/api/admin/faculty', { name, email });
            modal.close();
            accountCreatedModal({
              title: 'Faculty account created',
              intro: `<b>${esc(name)}</b> can now sign in at the Faculty workspace.`,
              email: email.trim().toLowerCase(),
              note: 'No password was set by you. The first time this faculty member signs in, the password they enter becomes their permanent password.',
            });
            await reload();
          } catch (err) {
            ctl.error(err.message);
            createBtn.disabled = false;
            createBtn.textContent = 'Create faculty';
          }
        });
        setTimeout(() => ctl.el.querySelector('#nf-name').focus(), 30);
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
              <div class="cell-sub">${esc(f.email)}</div>
            </div>
          </div>
          <div class="oversight-meta">
            ${f.is_active ? '<span class="chip chip-live"><span class="pulse-dot"></span>Active</span>' : '<span class="chip chip-closed">Deactivated</span>'}
            <span class="oversight-count">${icon('users', 14)} ${f.student_count} student${f.student_count === 1 ? '' : 's'}</span>
            <span class="oversight-count">${icon('file', 14)} ${f.exam_count} exam${f.exam_count === 1 ? '' : 's'}</span>
          </div>
        </div>
        <div class="oversight-classes">
          <span class="oversight-label">Classes</span>
          ${f.classes.length ? f.classes.map((c) => `<span class="chip chip-accent">${esc(c)}</span>`).join('') : '<span class="cell-sub">No classes yet</span>'}
        </div>
        ${f.exams.length ? `
        <div class="table-wrap table-inset">
          <table class="table">
            <thead><tr><th>Exam</th><th>Class / section</th><th>Window</th><th>Status</th><th class="num">Questions</th><th class="num">Submissions</th><th>Results</th></tr></thead>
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
        </div>` : '<div class="oversight-empty">No exams created yet.</div>'}
      </section>`).join('')
    : emptyBlock({ iconName: 'users', title: 'No faculty accounts yet', text: 'Once the administrator creates faculty accounts, their classes and exams will appear here.' });

  const college = (data.admin && data.admin.college) || '';
  root.innerHTML = shell({
    role: 'admin',
    active: 'oversight',
    eyebrow: college ? `Administration · ${college}` : 'Administration',
    title: 'Oversight',
    subtitle: `A high-level, read-only view of every faculty member’s classes and exams${college ? ' in your college' : ''}.`,
    content: `
      <div class="notice notice-info">${icon('eye', 18)}<div><b>Read-only.</b> Oversight shows classes and exams at a glance — not student accounts, answers or grades.</div></div>
      <div class="oversight-list">${cards}</div>
      <div class="page-foot">${backLink('/admin', 'Back to faculty accounts')}</div>`,
  });
}
