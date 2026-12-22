/**
 * One-time administrator setup.
 *
 * A brand-new deployment ships with NO administrator account and NO password.
 * On first start the server generates a random setup code and prints it once
 * in the console. Whoever holds that code (i.e. whoever operates the server)
 * opens /admin/setup and creates the administrator account with a password of
 * their own choosing.
 *
 * The setup can run only once per deployment: completing it creates the
 * administrator and sets `admin_setup_complete = 1` for good. After that every
 * setup request is refused (409 SETUP_COMPLETE) — even if all administrators
 * were later removed — and the setup code hash is deleted from the database.
 */
import crypto from 'node:crypto';
import { generateSetupCode, hashPassword, hashToken } from './crypto.js';
import { iso, tx, HttpError } from './util.js';
import { ensureEmailAvailable } from './users.js';

export const META_SETUP_COMPLETE = 'admin_setup_complete';
export const META_SETUP_CODE_HASH = 'admin_setup_code_hash';

export function metaGet(db, key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : null;
}

export function metaSet(db, key, value) {
  db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`).run(key, value);
}

export function metaDel(db, key) {
  db.prepare('DELETE FROM meta WHERE key = ?').run(key);
}

/** Setup codes are case-insensitive and ignore surrounding whitespace. */
export function normalizeSetupCode(value) {
  return String(value == null ? '' : value).trim().toUpperCase();
}

/**
 * True only while this deployment has never been set up: no administrator
 * exists and setup has not been completed before.
 */
export function adminSetupRequired(db) {
  if (metaGet(db, META_SETUP_COMPLETE) === '1') return false;
  const admins = db.prepare('SELECT COUNT(*) AS c FROM admins').get().c;
  return admins === 0;
}

/**
 * Issue a fresh one-time setup code (invalidating any previous one). Only its
 * SHA-256 hash is stored; the plaintext is returned so the launcher can print
 * it to the server console once.
 */
export function issueSetupCode(db) {
  const code = generateSetupCode();
  metaSet(db, META_SETUP_CODE_HASH, hashToken(normalizeSetupCode(code)));
  metaDel(db, META_SETUP_COMPLETE);
  return code;
}

/** Constant-time check of a setup code against the stored hash. */
export function verifySetupCode(db, code) {
  const stored = metaGet(db, META_SETUP_CODE_HASH);
  if (!stored) return false;
  const given = hashToken(normalizeSetupCode(code));
  const a = Buffer.from(stored, 'hex');
  const b = Buffer.from(given, 'hex');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

/**
 * Create the first administrator and permanently close the setup.
 * Throws 409 SETUP_COMPLETE when setup has already been completed.
 */
export function completeAdminSetup(db, { name, email, password, nowMs }) {
  return tx(db, () => {
    if (!adminSetupRequired(db)) {
      throw new HttpError(409, 'SETUP_COMPLETE', 'Administrator setup has already been completed for this installation. Sign in with your administrator account instead.');
    }
    ensureEmailAvailable(db, email);
    const ts = iso(nowMs);
    const res = db.prepare('INSERT INTO admins (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(name, email, hashPassword(password), ts);
    metaSet(db, META_SETUP_COMPLETE, '1');
    metaDel(db, META_SETUP_CODE_HASH);
    return { id: Number(res.lastInsertRowid), role: 'admin', name, email };
  });
}
