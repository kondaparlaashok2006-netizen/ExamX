import { hashToken, randomToken } from './crypto.js';
import { parseCookies } from './http.js';
import { HttpError } from './util.js';

export const SESSION_COOKIE = 'examx_sid';
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function createSession(db, role, userId, nowMs) {
  const token = randomToken(32);
  db.prepare('INSERT INTO sessions (token_hash, user_type, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(hashToken(token), role, userId, new Date(nowMs).toISOString(), new Date(nowMs + SESSION_TTL_MS).toISOString());
  return token;
}

/** Cookie attributes; add EXAMX_COOKIE_SECURE=1 when the app is served over HTTPS. */
function cookieAttrs(maxAgeSeconds) {
  const secure = process.env.EXAMX_COOKIE_SECURE === '1' ? '; Secure' : '';
  return `HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; ${cookieAttrs(Math.floor(SESSION_TTL_MS / 1000))}`);
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; ${cookieAttrs(0)}`);
}

export function destroyRequestSession(db, req) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function revokeUserSessions(db, role, userId) {
  db.prepare('DELETE FROM sessions WHERE user_type = ? AND user_id = ?').run(role, userId);
}

/** Load a still-valid user for a session token; returns null when invalid/inactive. */
export function resolveSessionToken(db, token, nowMs) {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const session = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash);
  if (!session) return null;
  if (Date.parse(session.expires_at) <= nowMs) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  const user = getUser(db, session.user_type, session.user_id);
  if (!user) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return { ...user, sessionHash: tokenHash };
}

export function authenticate(db, req, nowMs) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  return resolveSessionToken(db, token, nowMs);
}

/** Public profile for a user id within a role, or null if missing/inactive. */
export function getUser(db, role, id) {
  if (role === 'admin') {
    const r = db.prepare('SELECT id, name, username, email, college FROM admins WHERE id = ?').get(id);
    return r ? { id: r.id, role: 'admin', name: r.name, username: r.username, email: r.email || '', college: r.college || '' } : null;
  }
  if (role === 'faculty') {
    const r = db.prepare('SELECT id, name, email, is_active FROM faculty WHERE id = ?').get(id);
    if (!r || !r.is_active) return null;
    return { id: r.id, role: 'faculty', name: r.name, email: r.email };
  }
  if (role === 'student') {
    const r = db.prepare('SELECT id, faculty_id, name, email, roll_number, class_section, is_active FROM students WHERE id = ?').get(id);
    if (!r || !r.is_active) return null;
    return {
      id: r.id, role: 'student', name: r.name, email: r.email,
      roll_number: r.roll_number, class_section: r.class_section, faculty_id: r.faculty_id,
    };
  }
  return null;
}

/** Route guard: requires an authenticated user of the given role. */
export function requireRole(role) {
  return (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
    if (ctx.user.role !== role) throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this area.');
  };
}
