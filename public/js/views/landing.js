import { api } from '../api.js';
import { navigate, setUser } from '../core.js';
import { esc, footerCredit, icon, setRole, toast } from '../ui.js';

const LOGIN_META = {
  admin: {
    name: 'Administrator',
    eyebrow: 'Administration',
    headline: 'Oversee faculty<br>and exams.',
    sub: 'Sign in with your administrator username and password. Each administrator manages their own college.',
    emailLabel: 'Username',
    emailPh: 'Your username',
    identifierType: 'text',
    icon: 'shield',
    points: [
      'Create and manage faculty accounts for your college',
      'Manage students, change branches and reset passwords',
      'Download weekly performance reports and check test timeliness',
    ],
  },
  faculty: {
    name: 'Faculty',
    eyebrow: 'Faculty workspace',
    headline: 'Set the paper.<br>Keep it fair.',
    sub: 'Sign in with your college email. On your first sign-in you choose your own password.',
    emailLabel: 'Email address',
    emailPh: 'you@college.edu',
    identifierType: 'email',
    icon: 'edit',
    points: [
      'Create timed exams with multiple-choice and essay questions',
      'Upload students for your branch and year in one file',
      'Download weekly performance reports for your students',
    ],
  },
  student: {
    name: 'Student',
    eyebrow: 'Student workspace',
    headline: 'One calm room.<br>Your full attention.',
    sub: 'Sign in with your college email or roll number and the password your faculty gave you.',
    emailLabel: 'College email or roll number',
    emailPh: '21X1A0501@college.edu',
    identifierType: 'email',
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
      <a class="brand brand-dark" href="/" data-link><span class="brand-mark">${icon('leaf', 18)}</span><span class="brand-name">ExamX</span></a>
    </header>

    <section class="hero">
      <div class="hero-copy">
        <div class="eyebrow">Online essay examinations</div>
        <h1 class="hero-title">Exams, without<br>the <em>chaos.</em></h1>
        <p class="hero-sub">ExamX is a calm, locked-down essay examination room for your institution — scheduled windows, server-synced timers, integrity monitoring, and one shared results release.</p>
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
        <p class="roles-sub">New college? <a href="/admin/register" data-link>Create New Admin</a> to start your college workspace.</p>
      </div>
      <div class="role-grid">
        <a class="role-card" data-role="admin" href="/admin/login" data-link>
          <div class="role-ic">${icon('shield', 24)}</div>
          <div class="role-name">Administrator</div>
          <p class="role-desc">Create faculty accounts, manage students, download weekly performance reports and see whether faculty conduct tests on time.</p>
          <span class="role-link">Admin sign in ${icon('arrow-right', 16)}</span>
        </a>
        <a class="role-card" data-role="faculty" href="/faculty/login" data-link>
          <div class="role-ic">${icon('edit', 24)}</div>
          <div class="role-name">Faculty</div>
          <p class="role-desc">Add students to your branch, create timed exams, upload questions, grade answers and download weekly reports.</p>
          <span class="role-link">Faculty sign in ${icon('arrow-right', 16)}</span>
        </a>
        <a class="role-card" data-role="student" href="/student/login" data-link>
          <div class="role-ic">${icon('book', 24)}</div>
          <div class="role-name">Student</div>
          <p class="role-desc">Take the exams for your branch and year in a focused room with autosave and a server-synced timer.</p>
          <span class="role-link">Student sign in ${icon('arrow-right', 16)}</span>
        </a>
      </div>
    </section>
    ${footerCredit()}
  </div>`;
}

export function loginView(root, ctx, role) {
  const meta = LOGIN_META[role];
  setRole(role);
  document.title = `${meta.name} sign in · ExamX`;
  root.innerHTML = `
  <div class="auth">
    <aside class="auth-aside">
      <a class="brand brand-light" href="/" data-link><span class="brand-mark">${icon('leaf', 18)}</span><span class="brand-name">ExamX</span></a>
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
            <label class="label" for="login-email">${meta.emailLabel}</label>
            <input class="input input-lg" id="login-email" name="${role === 'admin' ? 'username' : 'email'}" type="${meta.identifierType}" autocomplete="username" placeholder="${meta.emailPh}" required>
          </div>
          <div class="field">
            <label class="label" for="login-password">Password</label>
            <div class="input-wrap">
              <input class="input input-lg" id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Your password" required>
              <button type="button" class="input-affix" id="toggle-pw" aria-label="Show password">${icon('eye', 18)}</button>
            </div>
            <span class="hint" id="pw-hint" hidden>Choose at least 8 characters. This becomes your password for this account.</span>
          </div>
          <div class="field" id="confirm-field" hidden>
            <label class="label" for="login-confirm">Confirm password</label>
            <div class="input-wrap">
              <input class="input input-lg" id="login-confirm" name="confirm_password" type="password" autocomplete="new-password" placeholder="Type the password again">
              <button type="button" class="input-affix" id="toggle-confirm" aria-label="Show confirmation password">${icon('eye', 18)}</button>
            </div>
          </div>
          <div class="first-note" id="first-note" hidden>${icon('key', 16)}<span><b>First sign-in for this account.</b> The password you enter now becomes its permanent password — it can only be set once.</span></div>
          <button class="btn btn-primary btn-lg btn-block" type="submit" id="login-submit">Sign in ${icon('arrow-right', 18)}</button>
        </form>
        <div class="auth-alt">${icon('lock', 14)} <span>Only ${meta.name.toLowerCase()} accounts can sign in here. <a href="/" data-link>Choose another role</a></span></div>
        ${role === 'admin' ? `<div class="auth-alt">${icon('shield', 14)} <span>New college? <a href="/admin/register" data-link>Create New Admin</a></span></div>` : ''}
      </div>
      ${footerCredit()}
    </main>
  </div>`;

  const form = root.querySelector('#login-form');
  const errBox = root.querySelector('#login-error');
  const btn = root.querySelector('#login-submit');
  const idInput = root.querySelector('#login-email');
  const pw = root.querySelector('#login-password');
  const confirmField = root.querySelector('#confirm-field');
  const confirm = root.querySelector('#login-confirm');
  const pwHint = root.querySelector('#pw-hint');
  const firstNote = root.querySelector('#first-note');
  const signInHtml = `Sign in ${icon('arrow-right', 18)}`;
  const createHtml = `Create password &amp; sign in ${icon('arrow-right', 18)}`;
  let busy = false;
  let firstLogin = false;

  function setFirstLogin(on) {
    firstLogin = on;
    confirmField.hidden = !on;
    pwHint.hidden = !on;
    firstNote.hidden = !on;
    btn.innerHTML = on ? createHtml : signInHtml;
    pw.setAttribute('autocomplete', on ? 'new-password' : 'current-password');
    if (!on) { confirm.value = ''; errBox.hidden = true; }
  }

  function showError(message) {
    errBox.textContent = message;
    errBox.hidden = false;
  }

  function wireToggle(button, input) {
    button.addEventListener('click', () => {
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      button.innerHTML = icon(showing ? 'eye' : 'eye-off', 18);
      button.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
      input.focus();
    });
  }
  wireToggle(root.querySelector('#toggle-pw'), pw);
  wireToggle(root.querySelector('#toggle-confirm'), confirm);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const identifier = idInput.value.trim();
    const password = pw.value;
    const confirmValue = confirm.value;
    if (!identifier || !password) {
      showError(role === 'admin'
        ? 'Enter the administrator username and password to continue.'
        : role === 'student'
          ? 'Enter your college email (or roll number) and password to continue.'
          : 'Enter your email address and password to continue.');
      return;
    }
    if (firstLogin) {
      if (!confirmValue) { showError('Type the password again to confirm it.'); confirm.focus(); return; }
      if (confirmValue !== password) { showError('The two passwords do not match. Please re-enter them.'); confirm.focus(); confirm.select(); return; }
    }

    busy = true;
    errBox.hidden = true;
    btn.disabled = true;
    btn.innerHTML = firstLogin ? 'Creating your password…' : 'Signing in…';
    const payload = role === 'admin' ? { username: identifier, password } : { email: identifier, password };
    if (firstLogin) payload.confirm_password = confirmValue;
    try {
      const data = await api('POST', `/api/auth/${role}/login`, payload, { allow401: true });
      setUser(data.user);
      if (data.first_login) {
        toast('Your password is set. Welcome to ExamX.', 'success');
      }
      const next = ctx.query.get('next');
      const safeNext = next && next.startsWith('/') && !next.startsWith('//') && !next.includes(':') ? next : null;
      navigate(safeNext || `/${role}`, { replace: true });
    } catch (err) {
      busy = false;
      btn.disabled = false;
      if (err.code === 'PASSWORD_SETUP_REQUIRED' || err.code === 'PASSWORD_MISMATCH') {
        if (!firstLogin) setFirstLogin(true);
        btn.innerHTML = createHtml;
        // The blue first-sign-in note already explains the step; only real errors go in the red box.
        if (err.code === 'PASSWORD_SETUP_REQUIRED') errBox.hidden = true;
        else showError(err.message || 'The two passwords do not match. Please re-enter them.');
        confirm.focus();
        confirm.select();
        return;
      }
      btn.innerHTML = firstLogin ? createHtml : signInHtml;
      showError(err.message || 'Sign in failed. Please try again.');
      if (err.code === 'VALIDATION_ERROR' && err.data && err.data.first_login) {
        pw.focus();
        pw.select();
      } else if (err.data && err.data.field === 'confirm_password') {
        confirm.focus();
      } else {
        pw.focus();
        pw.select();
      }
    }
  });
}

/**
 * Create New Admin: register a new college administrator with a unique username
 * and a password chosen now. The password is stored as a salted hash and cannot
 * be changed later. Each administrator sees only their own college's data.
 */
export function adminRegisterView(root) {
  setRole('admin');
  document.title = 'Create New Admin · ExamX';
  root.innerHTML = `
  <div class="auth">
    <aside class="auth-aside">
      <a class="brand brand-light" href="/" data-link><span class="brand-mark">${icon('leaf', 18)}</span><span class="brand-name">ExamX</span></a>
      <div class="auth-aside-body">
        <div class="auth-role-ic">${icon('shield', 26)}</div>
        <div class="eyebrow eyebrow-light">Administration</div>
        <h1 class="auth-headline">Start your<br>college workspace.</h1>
        <ul class="auth-points">
          <li>${icon('check', 16)}<span>One administrator account per college workspace</span></li>
          <li>${icon('check', 16)}<span>Create faculty, manage students and reset passwords</span></li>
          <li>${icon('check', 16)}<span>Weekly performance reports and test timeliness</span></li>
        </ul>
      </div>
    </aside>
    <main class="auth-main">
      <div class="auth-card">
        <div class="eyebrow">Administration</div>
        <h2 class="auth-title">Create New Admin</h2>
        <p class="auth-sub">Set up a new college workspace. Your username must be unique and your password cannot be changed after this step.</p>
        <form id="register-form" class="form-stack" novalidate>
          <div class="form-error" id="register-error" hidden></div>
          <div class="field">
            <label class="label" for="reg-college">College name</label>
            <input class="input input-lg" id="reg-college" name="college" type="text" maxlength="120" autocomplete="organization" placeholder="e.g. Sunrise Institute of Technology" required>
          </div>
          <div class="field">
            <label class="label" for="reg-name">Administrator name</label>
            <input class="input input-lg" id="reg-name" name="name" type="text" maxlength="80" autocomplete="name" placeholder="Your full name" required>
          </div>
          <div class="field">
            <label class="label" for="reg-username">Username</label>
            <input class="input input-lg" id="reg-username" name="username" type="text" maxlength="40" autocomplete="username" placeholder="Choose a unique username" required>
            <span class="hint">3–40 characters: letters, digits, dots, dashes or underscores.</span>
          </div>
          <div class="field">
            <label class="label" for="reg-pw">Password</label>
            <div class="input-wrap">
              <input class="input input-lg" id="reg-pw" name="password" type="password" autocomplete="new-password" placeholder="At least 8 characters" required>
              <button type="button" class="input-affix" id="reg-toggle-pw" aria-label="Show password">${icon('eye', 18)}</button>
            </div>
            <span class="hint">Choose at least 8 characters. This password is permanent and cannot be changed later.</span>
          </div>
          <div class="field">
            <label class="label" for="reg-confirm">Confirm password</label>
            <input class="input input-lg" id="reg-confirm" name="confirm_password" type="password" autocomplete="new-password" placeholder="Type the password again" required>
          </div>
          <button class="btn btn-primary btn-lg btn-block" type="submit" id="reg-submit">Create admin account ${icon('arrow-right', 18)}</button>
        </form>
        <div class="auth-alt">${icon('lock', 14)} <span>Already have an administrator account? <a href="/admin/login" data-link>Sign in</a></span></div>
      </div>
      ${footerCredit()}
    </main>
  </div>`;

  const form = root.querySelector('#register-form');
  const errBox = root.querySelector('#register-error');
  const btn = root.querySelector('#reg-submit');
  const pw = root.querySelector('#reg-pw');
  const toggle = root.querySelector('#reg-toggle-pw');
  let busy = false;

  toggle.addEventListener('click', () => {
    const showing = pw.type === 'text';
    pw.type = showing ? 'password' : 'text';
    toggle.innerHTML = icon(showing ? 'eye' : 'eye-off', 18);
    toggle.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    pw.focus();
  });

  function showError(message) {
    errBox.textContent = message;
    errBox.hidden = false;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const college = root.querySelector('#reg-college').value.trim();
    const name = root.querySelector('#reg-name').value.trim();
    const username = root.querySelector('#reg-username').value.trim();
    const password = pw.value;
    const confirm = root.querySelector('#reg-confirm').value;
    if (!college || !name || !username || !password) { showError('Fill in every field to create the administrator account.'); return; }
    if (password.length < 8) { showError('Choose a password with at least 8 characters.'); pw.focus(); return; }
    if (confirm !== password) { showError('The two passwords do not match. Please re-enter them.'); root.querySelector('#reg-confirm').focus(); return; }
    busy = true;
    btn.disabled = true;
    errBox.hidden = true;
    btn.innerHTML = 'Creating administrator…';
    try {
      const data = await api('POST', '/api/auth/admin/register', { college, name, username, password, confirm_password: confirm }, { allow401: true });
      setUser(data.user);
      toast('Administrator account created. Welcome to ExamX.', 'success');
      navigate('/admin', { replace: true });
    } catch (err) {
      busy = false;
      btn.disabled = false;
      btn.innerHTML = `Create admin account ${icon('arrow-right', 18)}`;
      showError(err.message || 'Could not create the administrator account.');
    }
  });
}
