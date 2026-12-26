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
    const r = db.prepare('SELECT id, name, username, email, college, college_domain FROM admins WHERE id = ?').get(id);
    return r ? { id: r.id, role: 'admin', name: r.name, username: r.username, email: r.email || '', college: r.college || '', college_domain: r.college_domain || '' } : null;
  }
  if (role === 'faculty') {
    const r = db.prepare('SELECT id, name, email, username, branch, is_active, created_by_admin_id FROM faculty WHERE id = ?').get(id);
    if (!r || !r.is_active) return null;
    return {
      id: r.id, role: 'faculty', name: r.name, email: r.email, username: r.username || '', branch: r.branch || '',
      college_admin_id: r.created_by_admin_id,
    };
  }
  if (role === 'student') {
    const r = db.prepare('SELECT id, faculty_id, created_by_admin_id, name, email, roll_number, branch, year, section, class_section, is_active FROM students WHERE id = ?').get(id);
    if (!r || !r.is_active) return null;
    return {
      id: r.id, role: 'student', name: r.name, email: r.email,
      roll_number: r.roll_number, username: r.roll_number, class_section: r.class_section,
      branch: r.branch || '', year: r.year, section: r.section || '', faculty_id: r.faculty_id,
      college_admin_id: r.created_by_admin_id,
    };
  }
  return null;
}

/**
 * The class a student belongs to (branch + year + section). A student is in the
 * shared class roster — every faculty member who teaches this class sees them.
 */
export function classLabel(branch, year, section) {
  const yearLabel = { 1: '1st Year', 2: '2nd Year', 3: '3rd Year', 4: '4th Year' }[Number(year)] || (year ? `Year ${year}` : 'Year —');
  const parts = [branch || 'General', yearLabel];
  if (section) parts.push(section);
  return parts.join(' · ');
}

/** The college's email domain used for generated student emails (admin-configured or derived). */
export function collegeDomain(db, adminId = null) {
  const a = (adminId
    ? db.prepare('SELECT email, college, college_domain FROM admins WHERE id = ?').get(adminId)
    : db.prepare('SELECT email, college, college_domain FROM admins ORDER BY id LIMIT 1').get()) || {};
  const explicit = String(a.college_domain || '').trim().toLowerCase();
  if (explicit) return explicit;
  if (a.email && String(a.email).includes('@')) return String(a.email).split('@').pop().toLowerCase();
  const slug = String(a.college || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${slug || 'college'}.edu`;
}

/** True when the faculty member teaches the given branch/year/section class (any subject). */
export function facultyTeachesClass(db, facultyId, branch, year, section) {
  return !!db.prepare(`
    SELECT 1 AS x FROM faculty_assignments
    WHERE faculty_id = ? AND lower(branch) = lower(?) AND year = ? AND lower(section) = lower(?)
    LIMIT 1
  `).get(facultyId, branch || '', Number(year), section || '');
}

/** True when the faculty member teaches the given subject to the given class. */
export function facultyTeaches(db, facultyId, branch, year, section, subject) {
  return !!db.prepare(`
    SELECT 1 AS x FROM faculty_assignments
    WHERE faculty_id = ? AND lower(branch) = lower(?) AND year = ? AND lower(section) = lower(?) AND lower(subject) = lower(?)
    LIMIT 1
  `).get(facultyId, branch || '', Number(year), section || '', subject || '');
}

/** Route guard: requires an authenticated user of the given role. */
export function requireRole(role) {
  return (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
    if (ctx.user.role !== role) throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this area.');
  };
}
