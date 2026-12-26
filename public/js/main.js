import { api } from './api.js';
import { resetAssistant, syncAssistant } from './assistant.js';
import { homePath, navigate, setUser, state } from './core.js';
import { startExamAlerts, stopExamAlerts } from './notifications.js';
import { esc, footerCredit, icon, toast } from './ui.js';
import { adminDashboardView, adminOversightView, adminStudentsView } from './views/admin.js';
import { examFormView } from './views/examForm.js';
import { examRoomView } from './views/examRoom.js';
import { facultyExamView } from './views/facultyExam.js';
import { facultyExamsView, facultyStudentsView } from './views/faculty.js';
import { gradingView } from './views/grading.js';
import { adminRegisterView, landingView, loginView } from './views/landing.js';
import { adminReportsView, facultyReportsView } from './views/reports.js';
import { studentDashboardView, studentResultView } from './views/student.js';

const routes = [
  { re: /^\/$/, keys: [], view: landingView, public: true },
  { re: /^\/(admin|faculty|student)\/login$/, keys: ['role'], view: (root, ctx) => loginView(root, ctx, ctx.params.role), public: true },
  { re: /^\/admin\/register$/, keys: [], view: adminRegisterView, public: true },
  { re: /^\/admin$/, keys: [], role: 'admin', view: adminDashboardView },
  { re: /^\/admin\/students$/, keys: [], role: 'admin', view: adminStudentsView },
  { re: /^\/admin\/reports$/, keys: [], role: 'admin', view: adminReportsView },
  { re: /^\/admin\/oversight$/, keys: [], role: 'admin', view: adminOversightView },
  { re: /^\/faculty$/, keys: [], role: 'faculty', view: facultyExamsView },
  { re: /^\/faculty\/students$/, keys: [], role: 'faculty', view: facultyStudentsView },
  { re: /^\/faculty\/reports$/, keys: [], role: 'faculty', view: facultyReportsView },
  { re: /^\/faculty\/exams\/new$/, keys: [], role: 'faculty', view: examFormView },
  { re: /^\/faculty\/exams\/(\d+)\/edit$/, keys: ['id'], role: 'faculty', view: examFormView },
  { re: /^\/faculty\/exams\/(\d+)$/, keys: ['id'], role: 'faculty', view: facultyExamView },
  { re: /^\/faculty\/submissions\/(\d+)$/, keys: ['id'], role: 'faculty', view: gradingView },
  { re: /^\/student$/, keys: [], role: 'student', view: studentDashboardView },
  { re: /^\/student\/exam\/(\d+)$/, keys: ['id'], role: 'student', view: examRoomView },
  { re: /^\/student\/results\/(\d+)$/, keys: ['id'], role: 'student', view: studentResultView },
];

function matchRoute(pathname) {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  for (const route of routes) {
    const m = route.re.exec(clean);
    if (!m) continue;
    const params = {};
    route.keys.forEach((key, i) => { params[key] = m[i + 1]; });
    return { route, params };
  }
  return null;
}

let renderToken = 0;
let cleanups = [];
let enterTimer = 0;

/** Replays the gentle page-entrance choreography on real navigations (not on in-view repaints). */
function playEnter(root) {
  root.classList.remove('view-enter');
  void root.offsetWidth;
  root.classList.add('view-enter');
  clearTimeout(enterTimer);
  enterTimer = setTimeout(() => root.classList.remove('view-enter'), 1200);
}

function notFoundHtml() {
  return `
    <div class="exam-message-wrap">
      <div class="card exam-message">
        <div class="exam-message-ic">${icon('search', 28)}</div>
        <h1 class="exam-message-title">Page not found</h1>
        <p class="exam-message-text">The page you were looking for doesn’t exist.</p>
        <a class="btn btn-secondary" href="/" data-link>Back to home</a>
      </div>
      ${footerCredit()}
    </div>`;
}

/** Optional browser notifications: the sidebar button asks for permission on a click. */
function bindAlertButton() {
  const btn = document.getElementById('enable-alerts');
  if (!btn) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'default') {
    btn.hidden = true;
    return;
  }
  btn.addEventListener('click', async () => {
    try {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        toast('Browser exam alerts are on — you’ll be notified when exams start or are ending soon.', 'success');
      } else {
        toast('Browser alerts weren’t enabled. In-app notifications will still appear here.', 'info');
      }
    } catch {
      toast('Browser alerts aren’t available here. In-app notifications will still appear here.', 'info');
    }
    btn.hidden = true;
  });
}

async function render() {
  const token = ++renderToken;
  for (const fn of cleanups) { try { fn(); } catch { /* ignore */ } }
  cleanups = [];
  stopExamAlerts();

  const root = document.getElementById('app');
  const path = location.pathname;
  const matched = matchRoute(path);
  syncAssistant({
    role: state.user ? state.user.role : null,
    hidden: !matched || !matched.route.role || /^\/student\/exam\/\d+$/.test(path),
  });
  if (!matched) {
    delete document.body.dataset.role;
    root.innerHTML = notFoundHtml();
    playEnter(root);
    return;
  }
  const { route, params } = matched;

  if (route.role) {
    if (!state.user) {
      const next = encodeURIComponent(path + location.search);
      navigate(`/${route.role}/login?next=${next}`, { replace: true });
      return;
    }
    if (state.user.role !== route.role) {
      navigate(homePath(state.user.role), { replace: true });
      return;
    }
  }
  if ((route.public && state.user) || (path === '/' && state.user)) {
    navigate(homePath(state.user.role), { replace: true });
    return;
  }

  window.scrollTo(0, 0);
  const ctx = {
    params,
    query: new URLSearchParams(location.search),
    isStale: () => token !== renderToken,
    onCleanup: (fn) => { cleanups.push(fn); },
  };
  try {
    await route.view(root, ctx);
  } catch (err) {
    if (token !== renderToken) return;
    console.error('[examx] view failed', err);
    root.innerHTML = `<div class="exam-message-wrap"><div class="card exam-message"><h1 class="exam-message-title">Something went wrong</h1><p class="exam-message-text">${esc(err.message || 'Unexpected error')}</p><a class="btn btn-secondary" href="/" data-link>Back to home</a></div>${footerCredit()}</div>`;
  }
  if (token !== renderToken) return;
  bindAlertButton();
  playEnter(root);
  if (state.user && state.user.role === 'student' && route.role === 'student') startExamAlerts();
}

async function doLogout() {
  try { await api('POST', '/api/auth/logout', undefined, { allow401: true }); } catch { /* ignore */ }
  stopExamAlerts();
  setUser(null);
  resetAssistant();
  navigate('/', { replace: true });
}

function onClick(e) {
  const logoutBtn = e.target.closest('[data-action="logout"]');
  if (logoutBtn) {
    e.preventDefault();
    doLogout();
    return;
  }
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest('a[href]');
  if (!a) return;
  if (a.target === '_blank' || a.hasAttribute('download')) return;
  const href = a.getAttribute('href');
  if (!href || !href.startsWith('/') || href.startsWith('//')) return;
  e.preventDefault();
  if (href === location.pathname + location.search) return;
  navigate(href);
}

function onUnauthorized() {
  if (!state.user) return;
  stopExamAlerts();
  setUser(null);
  resetAssistant();
  toast('Your session has expired. Please sign in again.', 'warning');
  navigate('/', { replace: true });
}

async function boot() {
  try {
    const me = await api('GET', '/api/auth/me', undefined, { allow401: true });
    setUser(me.user);
  } catch {
    setUser(null);
  }
  window.addEventListener('examx:navigate', render);
  window.addEventListener('popstate', render);
  window.addEventListener('examx:unauthorized', onUnauthorized);
  document.addEventListener('click', onClick);
  await render();
}

boot();
