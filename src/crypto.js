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

const PASSWORD_WORDS = [
  'Maple', 'Cedar', 'Quartz', 'Harbor', 'Lantern', 'Orbit', 'Kestrel', 'Willow',
  'Cobalt', 'Ember', 'Summit', 'Falcon', 'Marble', 'Juniper', 'Saffron', 'Tundra',
];

/** Human-readable generated password, e.g. "Maple-4821". Always >= 8 chars. */
export function generatePassword() {
  const word = PASSWORD_WORDS[crypto.randomInt(PASSWORD_WORDS.length)];
  const digits = String(crypto.randomInt(1000, 10000));
  return `${word}-${digits}`;
}

// Unambiguous characters only (no 0/O/1/l/I) so the password can be copied by hand.
const STRONG_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/**
 * Strong random password for the administrator account, e.g. "Kq7M-2xRt-9Wp4-Zb8H".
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

// Upper-case + digits only, so a hand-typed setup code is case-insensitive.
const SETUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * One-time administrator setup code, e.g. "K7QM-2XRT-9WP4-ZB8H".
 * 16 symbols from a 32-symbol alphabet (80 bits). Printed once at first start,
 * stored only as a SHA-256 hash, and discarded as soon as setup completes.
 */
export function generateSetupCode(groups = 4, size = 4) {
  const parts = [];
  for (let g = 0; g < groups; g += 1) {
    let part = '';
    for (let i = 0; i < size; i += 1) part += SETUP_ALPHABET[crypto.randomInt(SETUP_ALPHABET.length)];
    parts.push(part);
  }
  return parts.join('-');
}
