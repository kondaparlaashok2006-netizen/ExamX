import { verifyPassword } from '../crypto.js';
import { clearSessionCookie, createSession, destroyRequestSession, setSessionCookie } from '../auth.js';
import { json } from '../http.js';
import { adminSetupRequired, completeAdminSetup, verifySetupCode } from '../setup.js';
import { bodyOf, HttpError, reqEmail, reqPassword, reqString } from '../util.js';

const ROLES = ['admin', 'faculty', 'student'];
const TABLES = { admin: 'admins', faculty: 'faculty', student: 'students' };

// Simple in-memory brute-force brake: 8 failed attempts per (ip, role, email) per 10 minutes.
const attempts = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILS = 8;
// Setup codes get their own, slightly larger brake per IP address.
const MAX_SETUP_FAILS = 10;

function attemptKey(ctx, role, email) {
  return `${ctx.ip}|${role}|${email}`;
}

function recordFailure(key, nowMs) {
  const cur = attempts.get(key) || { count: 0, resetAt: nowMs + WINDOW_MS };
  cur.count += 1;
  attempts.set(key, cur);
  if (attempts.size > 5000) attempts.clear();
}

function checkBrake(key, nowMs, max) {
  const record = attempts.get(key);
  if (record && record.resetAt <= nowMs) { attempts.delete(key); return; }
  if (record && record.count >= max) {
    throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many failed attempts. Please wait a few minutes and try again.');
  }
}

export function registerAuthRoutes(router, { db, now }) {
  /* ------------------------------------------------- one-time admin setup */

  router.get('/api/auth/admin/setup-status', (ctx) => {
    return json(ctx.res, 200, { setup_required: adminSetupRequired(db), server_now: ctx.now });
  });

  /**
   * Complete the one-time first-run setup: the caller must present the setup
   * code printed in the server console at startup and choose the administrator
   * email and password. Once completed this endpoint answers 409 forever.
   */
  router.post('/api/auth/admin/setup', (ctx) => {
    const nowMs = now();
    if (!adminSetupRequired(db)) {
      throw new HttpError(409, 'SETUP_COMPLETE', 'Administrator setup has already been completed for this installation. Sign in with your administrator account instead.');
    }

    const brakeKey = `setup|${ctx.ip}`;
    checkBrake(brakeKey, nowMs, MAX_SETUP_FAILS);

    const body = bodyOf(ctx);
    const code = typeof body.code === 'string' ? body.code : '';
    if (!verifySetupCode(db, code)) {
      recordFailure(brakeKey, nowMs);
      throw new HttpError(403, 'INVALID_SETUP_CODE', 'That setup code is not valid. Use the code printed in the server console when ExamX started.');
    }

    const name = reqString(body.name, 'name', 'Full name', { max: 80 });
    const email = reqEmail(body.email);
    const password = reqPassword(body.password);

    const user = completeAdminSetup(db, { name, email, password, nowMs });
    attempts.delete(brakeKey);

    const token = createSession(db, 'admin', user.id, nowMs);
    setSessionCookie(ctx.res, token);
    return json(ctx.res, 201, { user, server_now: nowMs });
  });

  /* --------------------------------------------------------------- sign in */

  router.post('/api/auth/:role/login', (ctx) => {
    const role = String(ctx.params.role || '').toLowerCase();
    if (!ROLES.includes(role)) throw new HttpError(404, 'NOT_FOUND', 'Unknown sign-in area.');
    if (role === 'admin' && adminSetupRequired(db)) {
      throw new HttpError(409, 'SETUP_REQUIRED', 'First-time administrator setup has not been completed yet. Open the setup link printed in the server console.');
    }
    const body = bodyOf(ctx);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) throw new HttpError(400, 'VALIDATION_ERROR', 'Email and password are required.');

    const nowMs = now();
    const key = attemptKey(ctx, role, email);
    checkBrake(key, nowMs, MAX_FAILS);

    const table = TABLES[role];
    let user = db.prepare(`SELECT * FROM ${table} WHERE email = ?`).get(email);
    let ok = Boolean(user && verifyPassword(password, user.password_hash));

    // Students may also sign in with their roll number (the login form says so).
    // Roll numbers are unique per faculty only, so when a bare identifier matches
    // several students we accept the one whose password verifies.
    if (!ok && role === 'student' && !email.includes('@')) {
      const candidates = db.prepare('SELECT * FROM students WHERE lower(roll_number) = ?').all(email);
      const matched = candidates.filter((c) => verifyPassword(password, c.password_hash));
      if (matched.length === 1) {
        user = matched[0];
        ok = true;
      } else if (matched.length > 1) {
        throw new HttpError(409, 'AMBIGUOUS_ROLL', 'More than one student matches this roll number. Please sign in with your college email.');
      }
    }

    if (!ok) {
      recordFailure(key, nowMs);
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
    }
    if ((role === 'faculty' || role === 'student') && !user.is_active) {
      throw new HttpError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated. Contact your administrator.');
    }
    attempts.delete(key);

    const token = createSession(db, role, user.id, nowMs);
    setSessionCookie(ctx.res, token);

    const profile = role === 'student'
      ? { id: user.id, role, name: user.name, email: user.email, roll_number: user.roll_number, class_section: user.class_section, faculty_id: user.faculty_id }
      : { id: user.id, role, name: user.name, email: user.email };
    return json(ctx.res, 200, { user: profile, server_now: nowMs });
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
