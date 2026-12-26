import { verifyPassword, hashPassword } from '../crypto.js';
import { clearSessionCookie, createSession, destroyRequestSession, setSessionCookie } from '../auth.js';
import { ADMIN_USERNAME } from '../db.js';
import { json } from '../http.js';
import { bodyOf, HttpError, iso, reqPassword, reqString } from '../util.js';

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

/** The identifier field is `username` for admins/faculty and roll number or email for students. */
function identifierOf(body) {
  const raw = typeof body.username === 'string' ? body.username
    : typeof body.email === 'string' ? body.email
      : typeof body.identifier === 'string' ? body.identifier : '';
  return raw.trim().toLowerCase();
}

function profileOf(role, user) {
  if (role === 'admin') {
    return {
      id: user.id, role, name: user.name, username: user.username, email: user.email || '',
      college: user.college || '', college_domain: user.college_domain || '',
    };
  }
  if (role === 'student') {
    return {
      id: user.id, role, name: user.name, email: user.email,
      roll_number: user.roll_number, username: user.roll_number, class_section: user.class_section,
      branch: user.branch || '', year: user.year, section: user.section || '', faculty_id: user.faculty_id,
    };
  }
  return { id: user.id, role, name: user.name, email: user.email, username: user.username || '', branch: user.branch || '' };
}

export function registerAuthRoutes(router, { db, now }) {
  /* ------------------------------------------------------- Create New Admin */

  /**
   * Create a new administrator account for a new college.
   *
   * Every administrator owns one college workspace: unique username, a password
   * chosen at creation (stored as a salted hash; there is no change-password
   * flow for administrators), and a college name. The new administrator is
   * signed in immediately and only ever sees the faculty, students, tests and
   * reports created inside their own college.
   */
  router.post('/api/auth/admin/register', (ctx) => {
    const body = bodyOf(ctx);
    const college = reqString(body.college, 'college', 'College name', { max: 120 });
    const name = reqString(body.name, 'name', 'Your name', { max: 80 });
    const usernameRaw = typeof body.username === 'string' ? body.username.trim() : '';
    if (!usernameRaw) throw new HttpError(400, 'VALIDATION_ERROR', 'Username is required.', { field: 'username' });
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/.test(usernameRaw)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Username must be 3–40 characters: letters, digits, dots, dashes or underscores, starting with a letter or digit.', { field: 'username' });
    }
    const username = usernameRaw;
    const password = reqPassword(body.password, 'password', 'Password');
    const confirm = typeof body.confirm_password === 'string' ? body.confirm_password
      : typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
    if (!confirm) throw new HttpError(400, 'VALIDATION_ERROR', 'Confirm the password.', { field: 'confirm_password' });
    if (confirm !== password) throw new HttpError(400, 'PASSWORD_MISMATCH', 'The two passwords do not match. Please re-enter them.', { field: 'confirm_password' });

    const existing = db.prepare('SELECT id FROM admins WHERE lower(username) = lower(?)').get(username);
    if (existing) throw new HttpError(409, 'USERNAME_TAKEN', 'That administrator username is already taken. Choose a unique username.', { field: 'username' });

    const nowMs = now();
    const ts = iso(nowMs);
    const slug = college.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const domain = `${slug || 'college'}.edu`;
    const res = db.prepare(`
      INSERT INTO admins (username, name, email, college, college_domain, branch, password_hash, password_set_at, created_at)
      VALUES (?, ?, NULL, ?, ?, NULL, ?, ?, ?)
    `).run(username, name, college, domain, hashPassword(password), ts, ts);
    const row = db.prepare('SELECT * FROM admins WHERE id = ?').get(Number(res.lastInsertRowid));
    const token = createSession(db, 'admin', row.id, nowMs);
    setSessionCookie(ctx.res, token);
    return json(ctx.res, 201, { user: profileOf('admin', row), first_login: false, server_now: nowMs });
  });

  /* --------------------------------------------------------------- sign in */

  /**
   * Sign in for any role.
   *
   * Accounts that still have a NULL password hash (the bootstrap admin and
   * legacy accounts) can set it once at first sign-in after confirmation.
   * Newly registered admins and faculty already have their permanent password.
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
        : role === 'student' ? 'Enter your roll number (username) or college email and password.'
          : 'Enter your faculty username or email address and password.';
      throw new HttpError(400, 'VALIDATION_ERROR', msg);
    }

    const nowMs = now();
    const key = attemptKey(ctx, role, identifier);
    checkBrake(key, nowMs);

    const badCredentials = () => new HttpError(
      401,
      'INVALID_CREDENTIALS',
      role === 'admin' ? 'Incorrect username or password.'
        : role === 'student' ? 'Incorrect roll number/email or password.' : 'Incorrect username/email or password.',
    );

    // One college has exactly one administrator account; it signs in with its username.
    // Students sign in with their username (= roll number) or their college email.
    let user;
    if (role === 'admin') {
      user = db.prepare('SELECT * FROM admins WHERE lower(username) = ?').get(identifier);
    } else if (role === 'student') {
      user = db.prepare('SELECT * FROM students WHERE lower(email) = ?').get(identifier);
      if (!user && !identifier.includes('@')) {
        const candidates = db.prepare('SELECT * FROM students WHERE lower(roll_number) = ?').all(identifier);
        if (candidates.length === 1) {
          user = candidates[0];
        } else if (candidates.length > 1) {
          const matched = candidates.filter((c) => c.password_hash && verifyPassword(password, c.password_hash));
          if (matched.length === 1) user = matched[0];
          else if (matched.length > 1) throw new HttpError(409, 'AMBIGUOUS_ROLL', 'More than one student matches this roll number. Please sign in with your college email.');
          // No match: fall through to the normal invalid-credentials error.
        }
      }
    } else if (identifier.includes('@')) {
      user = db.prepare('SELECT * FROM faculty WHERE lower(email) = ?').get(identifier);
    } else {
      user = db.prepare('SELECT * FROM faculty WHERE lower(username) = ?').get(identifier);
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
