import { api } from '../api.js';
import { navigate, setUser } from '../core.js';
import { esc, icon, setRole } from '../ui.js';

const LOGIN_META = {
  admin: {
    name: 'Administrator',
    eyebrow: 'Administration',
    headline: 'Oversee faculty<br>and exams.',
    sub: 'Sign in with the administrator account for this installation.',
    emailPh: 'you@college.edu',
    icon: 'shield',
    points: [
      'Create and manage faculty accounts',
      'Suspend access and active sessions immediately',
      'Read-only oversight of every class and exam',
    ],
  },
  faculty: {
    name: 'Faculty',
    eyebrow: 'Faculty workspace',
    headline: 'Set the paper.<br>Keep it fair.',
    sub: 'Sign in with the credentials your administrator issued to you.',
    emailPh: 'you@college.edu',
    icon: 'edit',
    points: [
      'Create timed essay exams with violation limits',
      'Review every violation and auto-submitted attempt',
      'Grade each answer, then release results all at once',
    ],
  },
  student: {
    name: 'Student',
    eyebrow: 'Student workspace',
    headline: 'One calm room.<br>Your full attention.',
    sub: 'Sign in with your college email — or your roll number — and the password your faculty gave you.',
    emailPh: '21X1A0501@college.edu',
    icon: 'book',
    points: [
      'Your exams, open only inside their window',
      'Answers autosave — resume exactly where you left off',
      'Marks appear only after your faculty releases results',
    ],
  },
};

export const ROLE_NAMES = { admin: 'Administrator', faculty: 'Faculty', student: 'Student' };

export function landingView(root) {
  setRole('');
  document.title = 'ExamX — Online Essay Examinations';
  root.innerHTML = `
  <div class="landing">
    <header class="landing-nav">
      <a class="brand brand-dark" href="/" data-link><span class="brand-mark">X</span><span class="brand-name">ExamX</span></a>
      <div class="landing-nav-note">${icon('lock', 14)} Invitation-only access</div>
    </header>

    <section class="hero">
      <div class="hero-copy">
        <div class="eyebrow">Online essay examinations</div>
        <h1 class="hero-title">Exams, without<br>the <em>chaos.</em></h1>
        <p class="hero-sub">ExamX is a calm, locked-down essay examination room for your institution — scheduled windows, server-synced timers, integrity monitoring, and one shared results release.</p>
        <ul class="hero-points">
          <li>${icon('clock', 16)} Server-enforced windows &amp; timers</li>
          <li>${icon('shield', 16)} Violation monitoring with auto-submit</li>
          <li>${icon('award', 16)} Grading &amp; all-at-once release</li>
        </ul>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="paper paper-back"></div>
        <div class="paper paper-front">
          <div class="paper-top">
            <span class="paper-chip">CS301 · Midterm essay</span>
            <span class="paper-timer">${icon('clock', 13)} 42:18</span>
          </div>
          <div class="paper-q"><span class="paper-qnum">Q1</span><span class="paper-lines"><i class="w-70"></i><i class="w-90"></i><i class="w-55"></i></span></div>
          <div class="paper-lines paper-lines-solo"><i class="w-85"></i><i class="w-95"></i><i class="w-60"></i><i class="w-40"></i></div>
          <div class="paper-q"><span class="paper-qnum">Q2</span><span class="paper-lines"><i class="w-80"></i><i class="w-50"></i></span></div>
          <div class="paper-lines paper-lines-solo"><i class="w-90"></i><i class="w-70"></i></div>
        </div>
        <div class="paper-badge">${icon('shield', 15)} Focus mode on</div>
      </div>
    </section>

    <section class="roles">
      <div class="roles-head">
        <h2 class="roles-title">Sign in to your workspace</h2>
        <p class="roles-sub">Accounts are issued top-down by your institution — there is no public sign-up.</p>
      </div>
      <div class="role-grid">
        <a class="role-card" data-role="admin" href="/admin/login" data-link>
          <div class="role-ic">${icon('shield', 24)}</div>
          <div class="role-name">Administrator</div>
          <p class="role-desc">Create and manage faculty accounts, with read-only oversight of every class and exam.</p>
          <span class="role-link">Admin sign in ${icon('arrow-right', 16)}</span>
        </a>
        <a class="role-card" data-role="faculty" href="/faculty/login" data-link>
          <div class="role-ic">${icon('edit', 24)}</div>
          <div class="role-name">Faculty</div>
          <p class="role-desc">Enrol students, create timed essay exams, review violations, grade answers and release results.</p>
          <span class="role-link">Faculty sign in ${icon('arrow-right', 16)}</span>
        </a>
        <a class="role-card" data-role="student" href="/student/login" data-link>
          <div class="role-ic">${icon('book', 24)}</div>
          <div class="role-name">Student</div>
          <p class="role-desc">Take the exams assigned to your class in a focused room with autosave and a server-synced timer.</p>
          <span class="role-link">Student sign in ${icon('arrow-right', 16)}</span>
        </a>
      </div>
    </section>
  </div>`;
}

export function loginView(root, ctx, role) {
  const meta = LOGIN_META[role];
  setRole(role);
  document.title = `${meta.name} sign in · ExamX`;
  root.innerHTML = `
  <div class="auth">
    <aside class="auth-aside">
      <a class="brand brand-light" href="/" data-link><span class="brand-mark">X</span><span class="brand-name">ExamX</span></a>
      <div class="auth-aside-body">
        <div class="auth-role-ic">${icon(meta.icon, 26)}</div>
        <div class="eyebrow eyebrow-light">${meta.eyebrow}</div>
        <h1 class="auth-headline">${meta.headline}</h1>
        <ul class="auth-points">
          ${meta.points.map((p) => `<li>${icon('check', 16)}<span>${p}</span></li>`).join('')}
        </ul>
      </div>
    </aside>
    <main class="auth-main">
      <div class="auth-card">
        <div class="eyebrow">${meta.eyebrow}</div>
        <h2 class="auth-title">Sign in as ${meta.name}</h2>
        <p class="auth-sub">${meta.sub}</p>
        <form id="login-form" class="form-stack" novalidate>
          <div class="form-error" id="login-error" hidden></div>
          <div class="field">
            <label class="label" for="login-email">${role === 'student' ? 'College email or roll number' : 'Email address'}</label>
            <input class="input input-lg" id="login-email" name="email" type="email" autocomplete="username" placeholder="${meta.emailPh}" required>
          </div>
          <div class="field">
            <label class="label" for="login-password">Password</label>
            <div class="input-wrap">
              <input class="input input-lg" id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Your password" required>
              <button type="button" class="input-affix" id="toggle-pw" aria-label="Show password">${icon('eye', 18)}</button>
            </div>
          </div>
          <button class="btn btn-primary btn-lg btn-block" type="submit" id="login-submit">Sign in ${icon('arrow-right', 18)}</button>
        </form>
        <div class="auth-alt">${icon('lock', 14)} <span>Only ${meta.name.toLowerCase()} accounts can sign in here. <a href="/" data-link>Choose another role</a></span></div>
      </div>
    </main>
  </div>`;

  const form = root.querySelector('#login-form');
  const errBox = root.querySelector('#login-error');
  const btn = root.querySelector('#login-submit');
  const pw = root.querySelector('#login-password');
  let busy = false;

  // A brand-new deployment has no administrator yet: send the operator straight
  // to the one-time setup page instead of a sign-in form that cannot work.
  if (role === 'admin') {
    api('GET', '/api/auth/admin/setup-status')
      .then((status) => { if (status.setup_required) navigate('/admin/setup', { replace: true }); })
      .catch(() => { /* keep the sign-in form if the status cannot be read */ });
  }

  root.querySelector('#toggle-pw').addEventListener('click', (e) => {
    const showing = pw.type === 'text';
    pw.type = showing ? 'password' : 'text';
    e.currentTarget.innerHTML = icon(showing ? 'eye' : 'eye-off', 18);
    e.currentTarget.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    pw.focus();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const email = root.querySelector('#login-email').value.trim();
    const password = pw.value;
    if (!email || !password) {
      errBox.textContent = 'Enter your email and password to continue.';
      errBox.hidden = false;
      return;
    }
    busy = true;
    errBox.hidden = true;
    btn.disabled = true;
    btn.innerHTML = 'Signing in…';
    try {
      const data = await api('POST', `/api/auth/${role}/login`, { email, password }, { allow401: true });
      setUser(data.user);
      const next = ctx.query.get('next');
      const safeNext = next && next.startsWith('/') && !next.startsWith('//') && !next.includes(':') ? next : null;
      navigate(safeNext || `/${role}`, { replace: true });
    } catch (err) {
      if (err.code === 'SETUP_REQUIRED') {
        navigate('/admin/setup', { replace: true });
        return;
      }
      errBox.textContent = err.message || 'Sign in failed. Please try again.';
      errBox.hidden = false;
      busy = false;
      btn.disabled = false;
      btn.innerHTML = `Sign in ${icon('arrow-right', 18)}`;
      pw.focus();
      pw.select();
    }
  });
}
