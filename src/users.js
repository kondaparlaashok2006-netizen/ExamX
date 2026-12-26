import { HttpError } from './util.js';

/** Emails are a sign-in identifier, so they are unique across all three account tables. */
export function ensureEmailAvailable(db, email, { exceptTable = null, exceptId = null } = {}) {
  const checks = [
    ['admins', 'administrator'],
    ['faculty', 'faculty'],
    ['students', 'student'],
  ];
  for (const [table, label] of checks) {
    const hasExcept = exceptTable === table;
    const row = db.prepare(`SELECT id FROM ${table} WHERE lower(email) = lower(?${hasExcept ? ' AND id <> ?' : ''})`)
      .get(...(hasExcept ? [email, exceptId] : [email]));
    if (row) throw new HttpError(409, 'EMAIL_TAKEN', `An account with this email already exists (used by a${label === 'administrator' ? 'n' : ''} ${label}).`);
  }
}

/** Student usernames are roll numbers, so a roll number can belong to only one student account. */
export function ensureRollAvailable(db, rollNumber, { exceptId = null } = {}) {
  const row = db.prepare(`SELECT id FROM students WHERE lower(roll_number) = lower(?${exceptId ? ' AND id <> ?' : ''})`)
    .get(...(exceptId ? [rollNumber, exceptId] : [rollNumber]));
  if (row) throw new HttpError(409, 'ROLL_TAKEN', 'A student with this roll number already exists.');
}
