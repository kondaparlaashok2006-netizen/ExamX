import crypto from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

/** Hash a plaintext password with scrypt + a random per-password salt. */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

/** Constant-time verification of a password against a stored scrypt hash. */
export function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4], 'base64url');
    const expected = Buffer.from(parts[5], 'base64url');
    const actual = crypto.scryptSync(password, salt, expected.length, { N, r, p });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// Unambiguous characters only (no 0/O/1/l/I) so the password can be copied by hand.
const STRONG_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/**
 * Strong random password for operator resets, e.g. "Kq7M-2xRt-9Wp4-Zb8H".
 * 16 characters from a 56-symbol alphabet (~93 bits) — never stored in code.
 */
export function generateStrongPassword(groups = 4, size = 4) {
  const parts = [];
  for (let g = 0; g < groups; g += 1) {
    let part = '';
    for (let i = 0; i < size; i += 1) part += STRONG_ALPHABET[crypto.randomInt(STRONG_ALPHABET.length)];
    parts.push(part);
  }
  return parts.join('-');
}

/** Unique random password generated for a new student account (shown once, stored only as a hash). */
export function generateStudentPassword() {
  return generateStrongPassword(3, 4);
}
