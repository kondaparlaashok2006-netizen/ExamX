import { state, homePath } from './core.js';

/* ------------------------------------------------------------------ escaping */

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/* --------------------------------------------------------------------- icons */

const ICONS = {
  shield: '<path d="M12 3l7 3v5c0 4.6-3 7.6-7 9-4-1.4-7-4.4-7-9V6l7-3z"/>',
  users: '<path d="M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19"/><circle cx="9.5" cy="7.5" r="3.5"/><path d="M20 19v-1.4a3.4 3.4 0 0 0-2.6-3.3"/><path d="M15.6 4.2a3.5 3.5 0 0 1 0 6.6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  'alert-triangle': '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  'alert-circle': '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  'arrow-left': '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  'arrow-right': '<path d="M5 12h14M12 5l7 7-7 7"/>',
  'chevron-right': '<path d="M9 6l6 6-6 6"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  key: '<circle cx="7.5" cy="16.5" r="3.5"/><path d="M21 2l-9.6 9.6"/><path d="M15.5 7.5l2 2"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M8.2 13.5L7 22l5-3 5 3-1.2-8.5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M3 3l18 18"/><path d="M10.6 5.2A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.5 6.7A17 17 0 0 0 2 12s3.6 7 10 7a10 10 0 0 0 4.2-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  monitor: '<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 22h8M12 18v4"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.5L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.5A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.5z"/>',
  send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/>',
  play: '<path d="M6 4l14 8-14 8V4z"/>',
  flag: '<path d="M5 22V4M5 4h12l-2 4 2 4H5"/>',
  'message-circle': '<path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.3 8.9 8.9 0 0 1-3.8-.8L3 21l1.5-4.7A8.1 8.1 0 0 1 3.5 11.5 8.4 8.4 0 0 1 12 3.2a8.4 8.4 0 0 1 9 8.3z"/>',
  leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  layers: '<path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
};

export function icon(name, size = 18) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

/* -------------------------------------------------------------------- format */

export function setRole(role) {
  if (role) document.body.dataset.role = role;
  else delete document.body.dataset.role;
}

export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

const pad2 = (n) => String(n).padStart(2, '0');

export function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function yearLabel(year) {
  return { 1: '1st Year', 2: '2nd Year', 3: '3rd Year', 4: '4th Year' }[Number(year)] || '—';
}

export function yearOptionsHtml(selected = 0) {
  const opts = ['<option value="">Select year…</option>'];
  for (const y of [1, 2, 3, 4]) {
    opts.push(`<option value="${y}" ${Number(selected) === y ? 'selected' : ''}>${yearLabel(y)}</option>`);
  }
  return opts.join('');
}

export function classLabelText(branch, year) {
  return [branch || '—', yearLabel(year)].join(' · ');
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtTimeShort(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function fmtClock(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function sameDay(a, b) {
  const da = new Date(a); const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

export function fmtWindow(startIso, endIso) {
  if (startIso && endIso && sameDay(startIso, endIso)) {
    return `${fmtDate(startIso)} · ${fmtTimeShort(startIso)} – ${fmtTimeShort(endIso)}`;
  }
  return `${fmtDateTime(startIso)} → ${fmtDateTime(endIso)}`;
}

export function fmtDuration(minutes) {
  const m = Number(minutes);
  if (!Number.isFinite(m)) return '—';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h}h ${rest}m` : `${h}h`;
}

export function fmtCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

export function fmtRelative(iso, nowMs = Date.now()) {
  const diff = Date.parse(iso) - nowMs;
  const abs = Math.abs(diff);
  const future = diff > 0;
  if (abs < 45000) return future ? 'in a few seconds' : 'just now';
  let text;
  if (abs < 3600000) {
    text = `${Math.max(1, Math.round(abs / 60000))} min`;
  } else if (abs < 86400000) {
    const h = Math.floor(abs / 3600000);
    const m = Math.round((abs % 3600000) / 60000);
    text = m && h < 12 ? `${h}h ${m}m` : `${h}h`;
  } else {
    const d = Math.round(abs / 86400000);
    text = `${d} day${d === 1 ? '' : 's'}`;
  }
  return future ? `in ${text}` : `${text} ago`;
}

export function toLocalInput(iso) {
  const d = iso ? new Date(iso) : new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fromLocalInput(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/* ------------------------------------------------------------------- chips */

export function examStatusChip(status) {
  if (status === 'live') return `<span class="chip chip-live"><span class="pulse-dot"></span>Live</span>`;
  if (status === 'draft') return `<span class="chip chip-muted">Draft</span>`;
  return `<span class="chip chip-closed">Closed</span>`;
}

export function autoReasonText(reason) {
  switch (reason) {
    case 'time_limit': return 'Time limit reached';
    case 'exam_window_closed': return 'Exam window closed';
    case 'violation_threshold': return 'Violation threshold reached';
    case 'exam_closed_by_faculty': return 'Exam closed by faculty';
    default: return 'Automatically submitted';
  }
}

export function autoReasonSentence(reason) {
  switch (reason) {
    case 'time_limit': return 'Your time ran out, so your answers were submitted automatically.';
    case 'exam_window_closed': return 'The exam window closed, so your answers were submitted automatically.';
    case 'violation_threshold': return 'The violation limit was reached, so your exam was submitted automatically.';
    case 'exam_closed_by_faculty': return 'Your faculty closed the exam, so your answers were submitted automatically.';
    default: return 'Your exam was submitted automatically.';
  }
}

export function violationLabel(type) {
  switch (type) {
    case 'tab_switch': return 'Tab switch';
    case 'window_blur': return 'App / window switch';
    case 'paste_attempt': return 'Paste attempt';
    case 'fullscreen_exit': return 'Fullscreen exit';
    default: return type;
  }
}

export function violationIcon(type) {
  if (type === 'tab_switch') return 'monitor';
  if (type === 'window_blur') return 'eye-off';
  if (type === 'fullscreen_exit') return 'maximize';
  return 'clipboard';
}

/* ------------------------------------------------------------------- toasts */

let toastStack = null;

export function toast(message, type = 'info', opts = {}) {
  if (!toastStack) {
    toastStack = document.createElement('div');
    toastStack.className = 'toast-stack';
    toastStack.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastStack);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  const ic = { success: 'check-circle', error: 'alert-circle', warning: 'alert-triangle', info: 'info' }[type] || 'info';
  el.innerHTML = `<span class="toast-ic">${icon(ic, 18)}</span><div class="toast-msg">${esc(message)}</div><button class="toast-x" aria-label="Dismiss">${icon('x', 14)}</button>`;
  const remove = () => {
    if (!el.isConnected) return;
    el.classList.add('toast-out');
    setTimeout(() => el.remove(), 180);
  };
  el.querySelector('.toast-x').addEventListener('click', remove);
  toastStack.appendChild(el);
  setTimeout(remove, opts.duration ?? 4500);
}

/* ------------------------------------------------------------------- modals */

export function openModal({ title, body = '', size = '', onMount, onClose, dismissible = true }) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal ${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head">
        <h2 class="modal-title">${esc(title)}</h2>
        <button class="icon-btn modal-close" type="button" aria-label="Close">${icon('x', 18)}</button>
      </div>
      <div class="modal-body">${body}</div>
      <div class="modal-actions"></div>
    </div>`;
  document.body.appendChild(backdrop);
  document.body.classList.add('no-scroll');

  const modal = backdrop.querySelector('.modal');
  const actionsEl = backdrop.querySelector('.modal-actions');
  let closed = false;
  const onKey = (e) => { if (e.key === 'Escape' && dismissible) close(); };
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (!document.querySelector('.modal-backdrop')) document.body.classList.remove('no-scroll');
    if (onClose) onClose();
  }
  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop && dismissible) close(); });
  backdrop.querySelector('.modal-close').addEventListener('click', close);

  const ctl = {
    el: modal,
    bodyEl: backdrop.querySelector('.modal-body'),
    actionsEl,
    close,
    setActions(html) { actionsEl.innerHTML = html; },
    setBusy(busy) { modal.classList.toggle('is-busy', busy); },
    error(message) {
      let box = backdrop.querySelector('.modal-error');
      if (!box) {
        box = document.createElement('div');
        box.className = 'form-error modal-error';
        ctl.bodyEl.prepend(box);
      }
      box.textContent = message;
      box.hidden = !message;
    },
  };
  if (onMount) onMount(ctl);
  return ctl;
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (val) => { if (!settled) { settled = true; resolve(val); } };
    const modal = openModal({
      title,
      body: `<p class="modal-text">${message}</p>`,
      onClose: () => settle(false),
      onMount(ctl) {
        ctl.setActions(`
          <button type="button" class="btn btn-secondary" data-x="cancel">${esc(cancelLabel)}</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-x="ok">${esc(confirmLabel)}</button>`);
        ctl.actionsEl.querySelector('[data-x="cancel"]').addEventListener('click', () => ctl.close());
        ctl.actionsEl.querySelector('[data-x="ok"]').addEventListener('click', () => { settle(true); modal.close(); });
      },
    });
  });
}

/** Confirmation shown after an account is created, including credentials set by an administrator. */
export function accountCreatedModal({ title = 'Account created', intro = '', email, username, password, note = '' }) {
  openModal({
    title,
    body: `
      ${intro ? `<p class="modal-text">${intro}</p>` : ''}
      <div class="cred-box">
        <div class="cred-row">
          <div><div class="cred-label">Username</div><div class="cred-value">${esc(username || email)}</div></div>
        </div>
        ${email ? `<div class="cred-row"><div><div class="cred-label">Email sign-in</div><div class="cred-value">${esc(email)}</div></div></div>` : ''}
        ${password ? `<div class="cred-row"><div><div class="cred-label">Password</div><div class="cred-value">${esc(password)}</div></div></div>` : ''}
      </div>
      <p class="hint">${esc(note)}</p>`,
    onMount(ctl) {
      ctl.setActions(`<button type="button" class="btn btn-primary" data-x="done">Done</button>`);
      ctl.actionsEl.querySelector('[data-x="done"]').addEventListener('click', () => ctl.close());
    },
  });
}

/* -------------------------------------------------------------------- shell */

const NAV = {
  admin: [
    { key: 'faculty', href: '/admin', label: 'Faculty', icon: 'users' },
    { key: 'students', href: '/admin/students', label: 'Students', icon: 'user' },
    { key: 'reports', href: '/admin/reports', label: 'Reports', icon: 'chart' },
    { key: 'oversight', href: '/admin/oversight', label: 'Oversight', icon: 'eye' },
  ],
  faculty: [
    { key: 'exams', href: '/faculty', label: 'Tests', icon: 'file' },
    { key: 'students', href: '/faculty/students', label: 'Students', icon: 'users' },
    { key: 'reports', href: '/faculty/reports', label: 'Reports', icon: 'chart' },
  ],
  student: [
    { key: 'exams', href: '/student', label: 'My exams', icon: 'book' },
  ],
};

const ROLE_LABEL = { admin: 'Administrator', faculty: 'Faculty', student: 'Student' };

/** The site-wide footer credit shown at the very bottom of every page. */
export const FOOTER_CREDIT = '© ExamX — built by NIGHT';

export function footerCredit() {
  return `<footer class="site-foot"><span>${FOOTER_CREDIT}</span></footer>`;
}

export function shell({ role, active = '', eyebrow = '', title = '', subtitle = '', actions = '', content = '' }) {
  setRole(role);
  const u = state.user || { name: '?', email: '' };
  const userSub = u.role === 'admin'
    ? [u.username ? `@${u.username}` : '', u.college || ''].filter(Boolean).join(' · ')
    : u.role === 'faculty'
      ? [u.email || '', u.branch ? `${u.branch} branch` : ''].filter(Boolean).join(' · ')
      : [u.roll_number ? `Roll ${u.roll_number}` : (u.email || ''), u.class_section || ''].filter(Boolean).join(' · ');
  document.title = `${title ? `${title} · ` : ''}ExamX ${ROLE_LABEL[role] || ''}`.trim();
  const nav = (NAV[role] || []).map((item) => `
    <a class="nav-item ${item.key === active ? 'active' : ''}" href="${item.href}" data-link>
      ${icon(item.icon, 18)}<span>${item.label}</span>
    </a>`).join('');

  return `
  <div class="app-shell">
    <aside class="sidebar">
      <a class="brand brand-light" href="${homePath(role)}" data-link>
        <span class="brand-mark">${icon('leaf', 18)}</span><span class="brand-name">ExamX</span>
      </a>
      <div class="side-role">${ROLE_LABEL[role]}</div>
      <nav class="side-nav" aria-label="Main navigation">${nav}</nav>
      ${role === 'student' ? `<button type="button" class="side-alert" id="enable-alerts">${icon('bell', 16)}<span>Enable exam alerts</span></button>` : ''}
      <div class="side-user">
        <div class="avatar">${esc(initials(u.name))}</div>
        <div class="side-user-meta">
          <div class="side-user-name">${esc(u.name)}</div>
          <div class="side-user-sub">${esc(userSub)}</div>
        </div>
        <button class="side-logout" type="button" data-action="logout" title="Sign out" aria-label="Sign out">${icon('logout', 18)}</button>
      </div>
    </aside>
    <main class="main">
      <header class="page-head">
        <div class="page-head-text">
          ${eyebrow ? `<div class="eyebrow">${esc(eyebrow)}</div>` : ''}
          <h1 class="page-title">${esc(title)}</h1>
          ${subtitle ? `<div class="page-sub">${subtitle}</div>` : ''}
        </div>
        ${actions ? `<div class="page-actions">${actions}</div>` : ''}
      </header>
      ${content}
      ${footerCredit()}
    </main>
  </div>`;
}

/* ----------------------------------------------------------- small fragments */

export function loadingBlock(text = 'Loading…') {
  return `<div class="loading-block"><span class="spinner"></span><span>${esc(text)}</span></div>`;
}

export function errorBlock(message) {
  return `
    <div class="card empty-state">
      <div class="empty-ic">${icon('alert-circle', 26)}</div>
      <h3 class="empty-title">Something went wrong</h3>
      <p class="empty-text">${esc(message || 'Please try again.')}</p>
      <button class="btn btn-secondary" type="button" onclick="location.reload()">${icon('refresh', 16)} Reload</button>
    </div>`;
}

export function emptyBlock({ iconName = 'inbox', title, text = '', action = '' }) {
  return `
    <div class="empty-state">
      <div class="empty-ic">${icon(iconName, 26)}</div>
      <h3 class="empty-title">${esc(title)}</h3>
      ${text ? `<p class="empty-text">${esc(text)}</p>` : ''}
      ${action}
    </div>`;
}

export function statCard({ iconName, label, value, hint = '' }) {
  return `
    <div class="card stat-card">
      <div class="stat-ic">${icon(iconName, 20)}</div>
      <div class="stat-body">
        <div class="stat-value">${esc(value)}</div>
        <div class="stat-label">${esc(label)}</div>
        ${hint ? `<div class="stat-hint">${esc(hint)}</div>` : ''}
      </div>
    </div>`;
}

export function progressBar(done, total, tone = '') {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return `<div class="pbar ${tone}"><span style="width:${pct}%"></span></div>`;
}

export function backLink(href, label) {
  return `<a class="back-link" href="${href}" data-link>${icon('arrow-left', 16)} ${esc(label)}</a>`;
}
