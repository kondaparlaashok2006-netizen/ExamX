import { api } from '../api.js';
import { navigate, setUser } from '../core.js';
import { icon, setRole } from '../ui.js';

/**
 * One-time administrator setup (/admin/setup).
 *
 * A fresh deployment has no administrator and no default password. The server
 * prints a one-time setup code at startup; the person who operates the server
 * enters it here and chooses the administrator's email and password. Once
 * completed, setup is closed for good and this page redirects to the sign-in.
 */
export function adminSetupView(root, ctx) {
  setRole('admin');
  document.title = 'Administrator setup · ExamX';

  root.innerHTML = `
  <div class="auth">
    <aside class="auth-aside">
      <a class="brand brand-light" href="/" data-link><span class="brand-mark">X</span><span class="brand-name">ExamX</span></a>
      <div class="auth-aside-body">
        <div class="auth-role-ic">${icon('key', 26)}</div>
        <div class="eyebrow eyebrow-light">First-time setup</div>
        <h1 class="auth-headline">Create your<br>administrator account.</h1>
        <ul class="auth-points">
          <li>${icon('check', 16)}<span>Runs once per deployment — then setup closes for good</span></li>
          <li>${icon('check', 16)}<span>No default password ships with ExamX</span></li>
          <li>${icon('check', 16)}<span>You choose the email and password yourself</span></li>
        </ul>
      </div>
    </aside>
    <main class="auth-main">
      <div class="auth-card">
        <div class="eyebrow">Administration</div>
        <h2 class="auth-title">Set up the administrator</h2>
        <p class="auth-sub">This installation has no administrator yet. Enter the setup code printed in the server console when ExamX started, then choose the account details.</p>
        <form id="setup-form" class="form-stack" novalidate>
          <div class="form-error" id="setup-error" hidden></div>
          <div class="field">
            <label class="label" for="setup-code">Setup code</label>
            <input class="input input-lg" id="setup-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX" maxlength="40" required>
            <span class="hint">Printed once in the server console at first start. It works only until setup is completed.</span>
          </div>
          <div class="field">
            <label class="label" for="setup-name">Full name</label>
            <input class="input input-lg" id="setup-name" name="name" type="text" autocomplete="name" maxlength="80" placeholder="e.g. Dr. Meera Krishnan" required>
          </div>
          <div class="field">
            <label class="label" for="setup-email">Email address</label>
            <input class="input input-lg" id="setup-email" name="email" type="email" autocomplete="username" maxlength="254" placeholder="you@college.edu" required>
          </div>
          <div class="field">
            <label class="label" for="setup-password">Password</label>
            <div class="input-wrap">
              <input class="input input-lg" id="setup-password" name="password" type="password" autocomplete="new-password" maxlength="128" placeholder="At least 8 characters" required>
              <button type="button" class="input-affix" id="setup-toggle" aria-label="Show password">${icon('eye', 18)}</button>
            </div>
          </div>
          <div class="field">
            <label class="label" for="setup-confirm">Confirm password</label>
            <input class="input input-lg" id="setup-confirm" name="confirm" type="password" autocomplete="new-password" maxlength="128" placeholder="Re-enter the password" required>
          </div>
          <button class="btn btn-primary btn-lg btn-block" type="submit" id="setup-submit">Create administrator ${icon('arrow-right', 18)}</button>
        </form>
        <div class="auth-alt">${icon('lock', 14)} <span>After setup you can sign in at the <a href="/admin/login" data-link>administrator sign-in</a>.</span></div>
      </div>
    </main>
  </div>`;

  const form = root.querySelector('#setup-form');
  const errBox = root.querySelector('#setup-error');
  const btn = root.querySelector('#setup-submit');
  const codeInput = root.querySelector('#setup-code');
  const nameInput = root.querySelector('#setup-name');
  const emailInput = root.querySelector('#setup-email');
  const pw = root.querySelector('#setup-password');
  const confirm = root.querySelector('#setup-confirm');
  let busy = false;

  const prefill = ctx.query.get('code');
  if (prefill) codeInput.value = prefill;

  root.querySelector('#setup-toggle').addEventListener('click', (e) => {
    const showing = pw.type === 'text';
    pw.type = showing ? 'password' : 'text';
    confirm.type = showing ? 'password' : 'text';
    e.currentTarget.innerHTML = icon(showing ? 'eye' : 'eye-off', 18);
    e.currentTarget.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    pw.focus();
  });

  function showError(message) {
    errBox.textContent = message;
    errBox.hidden = false;
  }

  // If setup is already complete (or the admin exists), this page is not available any more.
  (async () => {
    try {
      const status = await api('GET', '/api/auth/admin/setup-status');
      if (!status.setup_required) {
        navigate('/admin/login', { replace: true });
        return;
      }
    } catch { /* keep the form; the server still enforces setup state on submit */ }
    if (prefill) codeInput.value = prefill;
    (prefill ? nameInput : codeInput).focus();
  })();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const code = codeInput.value.trim();
    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    const password = pw.value;
    if (!code || !name || !email || !password) {
      showError('Fill in the setup code, your name, email address and a password.');
      return;
    }
    if (password.length < 8) {
      showError('Choose a password with at least 8 characters.');
      pw.focus();
      return;
    }
    if (password !== confirm.value) {
      showError('The two passwords do not match.');
      confirm.focus();
      return;
    }
    busy = true;
    errBox.hidden = true;
    btn.disabled = true;
    btn.innerHTML = 'Creating administrator…';
    try {
      const data = await api('POST', '/api/auth/admin/setup', { code, name, email, password });
      setUser(data.user);
      navigate('/admin', { replace: true });
    } catch (err) {
      showError(err.message || 'Setup could not be completed. Please try again.');
      busy = false;
      btn.disabled = false;
      btn.innerHTML = `Create administrator ${icon('arrow-right', 18)}`;
    }
  });
}
