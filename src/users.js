import { HttpError } from './util.js';

/** Emails are the sign-in identifier, so they are unique across all three account tables. */
export function ensureEmailAvailable(db, email) {
  const checks = [
    ['admins', 'administrator'],
    ['faculty', 'faculty'],
    ['students', 'student'],
  ];
  for (const [table, label] of checks) {
    const row = db.prepare(`SELECT id FROM ${table} WHERE email = ?`).get(email);
    if (row) throw new HttpError(409, 'EMAIL_TAKEN', `An account with this email already exists (used by a${label === 'administrator' ? 'n' : ''} ${label}).`);
  }
}
