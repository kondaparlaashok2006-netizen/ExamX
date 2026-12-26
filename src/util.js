export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const iso = (ms) => new Date(ms).toISOString();

/** Run fn inside a database transaction (all-or-nothing). */
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

export function toId(value, label = 'id') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'NOT_FOUND', 'Not found.');
  return n;
}

function bad(message, field) {
  return new HttpError(400, 'VALIDATION_ERROR', message, field ? { field } : {});
}

export function reqString(value, field, label, { min = 1, max = 200 } = {}) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (v.length < min) throw bad(min <= 1 ? `${label} is required.` : `${label} must be at least ${min} characters.`, field);
  if (v.length > max) throw bad(`${label} must be at most ${max} characters.`, field);
  return v;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function reqEmail(value, field = 'email', label = 'Email') {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!v) throw bad(`${label} is required.`, field);
  if (v.length > 254 || !EMAIL_RE.test(v)) throw bad(`Enter a valid ${label.toLowerCase()} address.`, field);
  return v;
}

export function reqPassword(value, field = 'password', label = 'Password', { optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    throw bad(`${label} is required.`, field);
  }
  if (typeof value !== 'string') throw bad(`${label} must be text.`, field);
  if (value.length < 8) throw bad(`${label} must be at least 8 characters.`, field);
  if (value.length > 128) throw bad(`${label} must be at most 128 characters.`, field);
  return value;
}

export function reqInt(value, field, label, { min, max } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n)) {
    throw bad(`${label} must be a whole number.`, field);
  }
  if (min !== undefined && n < min) throw bad(`${label} must be at least ${min}.`, field);
  if (max !== undefined && n > max) throw bad(`${label} must be at most ${max}.`, field);
  return n;
}

export function reqDate(value, field, label) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) throw bad(`${label} must be a valid date and time.`, field);
  return ms;
}

/** Normalise a short code such as a section letter: trimmed and upper-case. */
export function normCode(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

/** Normalise a branch label: trimmed; short codes (CSE, IT, CSD, EEE) upper-case, names keep their casing. */
export function normBranch(value) {
  const v = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!v) return '';
  if (/^[A-Za-z]{1,5}$/.test(v)) return v.toUpperCase();
  return v.charAt(0).toUpperCase() + v.slice(1);
}

export function reqBranch(value, field = 'branch', label = 'Branch') {
  const v = normBranch(value);
  if (!v) throw bad(`${label} is required.`, field);
  if (v.length > 40) throw bad(`${label} must be at most 40 characters.`, field);
  if (!/^[A-Za-z0-9][A-Za-z0-9 .&_-]*$/.test(v)) {
    throw bad(`${label} may only contain letters, digits, spaces, dots, dashes, underscores or '&'.`, field);
  }
  return v;
}

/** Optional email: returns '' when blank, otherwise validates like reqEmail. */
export function optEmail(value, field = 'email', label = 'Email') {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) return '';
  return reqEmail(value, field, label);
}

/** B.Tech year: 1 (1st), 2 (2nd), 3 (3rd) or 4 (4th). */
export function reqYear(value, field = 'year', label = 'Year') {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n < 1 || n > 4) {
    throw bad(`${label} must be a B.Tech year: 1, 2, 3 or 4.`, field);
  }
  return n;
}

export function bodyOf(ctx) {
  return ctx.body && typeof ctx.body === 'object' && !Array.isArray(ctx.body) ? ctx.body : {};
}
