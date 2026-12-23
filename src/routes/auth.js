import { verifyPassword, hashPassword } from '../crypto.js';
import { clearSessionCookie, createSession, destroyRequestSession, setSessionCookie } from '../auth.js';
import { ADMIN_USERNAME } from '../db.js';
import { json } from '../http.js';
import { bodyOf, HttpError, iso } from '../util.js';

const ROLES = ['admin', 'faculty', 'student'];
const TABLES = { admin: 'admins', faculty: 'faculty', student: 'students' };

// Simple in-memory brute-force brake: 8 failed attempts per (ip, role, identifier) per 10 minutes.
const attempts = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILS = 8;

function attemptKey(ctx, role, identifier) {
  return `${ctx.ip}|${role}|${identifier}`;
}

function recordFailure(key, nowMs) {
  const cur = attempts.get(key) || { count: 0, resetAt: nowMs + WINDOW_MS };
  cur.count += 1;
  attempts.set(key, cur);
  if (attempts.size > 5000) attempts.clear();
}

function checkBrake(key, nowMs) {
  const record = attempts.get(key);
  if (record && record.resetAt <= nowMs) { attempts.delete(key); return; }
  if (record && record.count >= MAX_FAILS) {
    throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many failed sign-in attempts. Please wait a few minutes and try again.');
  }
}

/** The identifier field is `email` for faculty/students and `username` (accepted as `email` too) for the admin. */
function identifierOf(body) {
  const raw = typeof body.username === 'string' ? body.username
    : typeof body.email === 'string' ? body.email
      : typeof body.identifier === 'string' ? body.identifier : '';
  return raw.trim().toLowerCase();
}

function profileOf(role, user) {
  if (role === 'admin') {
    return { id: user.id, role, name: user.name, username: user.username, email: user.email || '', college: user.college || '', branch: user.branch || '' };
  }
  if (role === 'student') {
    return {
      id: user.id, role, name: user.name, email: user.email,
      roll_number: user.roll_number, class_section: user.class_section,
      branch: user.branch || '', year: user.year, section: user.section || '', faculty_id: user.faculty_id,
    };
  }
  return { id: user.id, role, name: user.name, email: user.email, branch: user.branch || '' };
}

export function registerAuthRoutes(router, { db, now }) {
  /* --------------------------------------------------------------- sign in */

  /**
   * Sign in for any role.
   *
   * First sign-in of an account: every account is created without a password
   * (`password_hash IS NULL`). The first time it signs in with a password of at
   * least 8 characters, that password is saved as the account's permanent
   * password — provided it is confirmed (`confirm_password`). If no confirmation
   * was sent the server answers 409 PASSWORD_SETUP_REQUIRED so the client can
   * ask for it. From then on the saved password is required; there is no way to
   * put the account back into the "first sign-in" state.
   */
  router.post('/api/auth/:role/login', (ctx) => {
    const role = String(ctx.params.role || '').toLowerCase();
    if (!ROLES.includes(role)) throw new HttpError(404, 'NOT_FOUND', 'Unknown sign-in area.');

    const body = bodyOf(ctx);
    const identifier = identifierOf(body);
    const password = typeof body.password === 'string' ? body.password : '';
    const confirm = typeof body.confirm_password === 'string' ? body.confirm_password
      : typeof body.confirmPassword === 'string' ? body.confirmPassword : undefined;
    if (!identifier || !password) {
      const msg = role === 'admin' ? 'Enter the administrator username and password.'
        : role === 'student' ? 'Enter your college email (or roll number) and password.'
          : 'Enter your email address and password.';
      throw new HttpError(400, 'VALIDATION_ERROR', msg);
    }

    const nowMs = now();
    const key = attemptKey(ctx, role, identifier);
    checkBrake(key, nowMs);

    const badCredentials = () => new HttpError(
      401,
      'INVALID_CREDENTIALS',
      role === 'admin' ? 'Incorrect username or password.' : 'Incorrect email or password.',
    );

    // Administrators sign in with their own username (admin, admin1, admin2 …).
    let user = role === 'admin'
      ? db.prepare('SELECT * FROM admins WHERE lower(username) = ?').get(identifier)
      : db.prepare(`SELECT * FROM ${TABLES[role]} WHERE email = ?`).get(identifier);

    // Students may also sign in with their roll number. Roll numbers are unique
    // per faculty only, so when several students share one, the password decides.
    if (!user && role === 'student' && !identifier.includes('@')) {
      const candidates = db.prepare('SELECT * FROM students WHERE lower(roll_number) = ?').all(identifier);
      if (candidates.length === 1) {
        user = candidates[0];
      } else if (candidates.length > 1) {
        const matched = candidates.filter((c) => c.password_hash && verifyPassword(password, c.password_hash));
        if (matched.length === 1) {
          user = matched[0];
        } else {
          throw new HttpError(409, 'AMBIGUOUS_ROLL', 'More than one student matches this roll number. Please sign in with your college email.');
        }
      }
    }

    if (!user) {
      recordFailure(key, nowMs);
      throw badCredentials();
    }
    if ((role === 'faculty' || role === 'student') && !user.is_active) {
      throw new HttpError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated. Contact your administrator.');
    }

    /* ------------------------------------- first sign-in: create the password */
    if (!user.password_hash) {
      if (password.length < 8) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Choose a password with at least 8 characters.', { field: 'password', first_login: true });
      }
      if (password.length > 128) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'The password must be at most 128 characters.', { field: 'password', first_login: true });
      }
      if (confirm === undefined || confirm === '') {
        throw new HttpError(409, 'PASSWORD_SETUP_REQUIRED', 'This is the first sign-in for this account. The password you entered will become its password — type it again to confirm it.', { first_login: true });
      }
      if (confirm !== password) {
        throw new HttpError(400, 'PASSWORD_MISMATCH', 'The two passwords do not match. Please re-enter them.', { field: 'confirm_password', first_login: true });
      }

      const ts = iso(nowMs);
      const hash = hashPassword(password);
      // Guarded by `password_hash IS NULL`: the password can be created once, never again.
      const changed = role === 'admin'
        ? db.prepare('UPDATE admins SET password_hash = ?, password_set_at = ? WHERE id = ? AND password_hash IS NULL').run(hash, ts, user.id).changes
        : db.prepare(`UPDATE ${TABLES[role]} SET password_hash = ?, password_set_at = ?, updated_at = ? WHERE id = ? AND password_hash IS NULL`).run(hash, ts, ts, user.id).changes;
      if (!changed) {
        recordFailure(key, nowMs);
        throw new HttpError(409, 'PASSWORD_ALREADY_SET', 'A password has already been set for this account. Sign in with your password.');
      }
      attempts.delete(key);

      const token = createSession(db, role, user.id, nowMs);
      setSessionCookie(ctx.res, token);
      return json(ctx.res, 200, { user: profileOf(role, user), first_login: true, server_now: nowMs });
    }

    /* ------------------------------------------------ normal password sign-in */
    if (!verifyPassword(password, user.password_hash)) {
      recordFailure(key, nowMs);
      throw badCredentials();
    }
    attempts.delete(key);

    const token = createSession(db, role, user.id, nowMs);
    setSessionCookie(ctx.res, token);
    return json(ctx.res, 200, { user: profileOf(role, user), first_login: false, server_now: nowMs });
  });

  router.post('/api/auth/logout', (ctx) => {
    destroyRequestSession(db, ctx.req);
    clearSessionCookie(ctx.res);
    return json(ctx.res, 200, { ok: true });
  });

  router.get('/api/auth/me', (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Not signed in.');
    const { sessionHash, ...user } = ctx.user;
    return json(ctx.res, 200, { user, server_now: ctx.now });
  });
}
