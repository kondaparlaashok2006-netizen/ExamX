#!/usr/bin/env node
/**
 * Reset (or create) the ExamX administrator account.
 *
 *   npm run admin:reset                                  generates a new strong password and prints it once
 *   npm run admin:reset -- --password "MyNewPass-123"    sets a password you choose
 *   npm run admin:reset -- --email you@example.com --password "..."
 *   npm run admin:reset -- --name "Your Name"
 *   npm run admin:reset -- --db /path/to/examx.db
 *
 * Every administrator session is signed out when the credentials change.
 * The database is read from --db, then EXAMX_DB, then ./data/examx.db.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, generateStrongPassword } from '../src/crypto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

function usage() {
  console.log(`Usage: npm run admin:reset -- [options]

Options:
  --email <address>     Sign-in email (changes the account's email if it differs)
  --password <value>    New password (min 8 chars). Omit to generate a strong one.
  --name <name>         Display name for the administrator
  --db <file>           Database file (default: EXAMX_DB or data/examx.db)
  --help                Show this help`);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { out.help = true; continue; }
    if (arg === '--password' || arg === '--email' || arg === '--name' || arg === '--db') {
      const value = argv[i + 1];
      if (value === undefined || value === '') { console.error(`Missing value for ${arg}.`); process.exit(1); }
      out[arg.slice(2)] = value;
      i += 1;
    } else {
      console.error(`Unknown argument: ${arg}\n`);
      usage();
      process.exit(1);
    }
  }
  return out;
}

function randomAdminEmail() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 8; i += 1) s += alphabet[crypto.randomInt(alphabet.length)];
  return `admin-${s}@examx.local`;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) { usage(); process.exit(0); }

const dbPath = args.db || process.env.EXAMX_DB || path.join(ROOT, 'data', 'examx.db');
if (!fs.existsSync(dbPath)) {
  console.error(`No database found at ${dbPath}.\nStart ExamX once with "npm start" so the database is created, then run this again.`);
  process.exit(1);
}

const emailArg = (args.email || '').trim().toLowerCase();
const nameArg = (args.name || '').trim();
const provided = args.password !== undefined ? String(args.password) : null;
if (provided !== null && provided.length < 8) {
  console.error('The password must be at least 8 characters.');
  process.exit(1);
}
if (emailArg && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailArg)) {
  console.error('That does not look like an email address.');
  process.exit(1);
}

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const admins = db.prepare('SELECT id, name, email FROM admins ORDER BY id').all();
const password = provided !== null ? provided : generateStrongPassword();
const ts = new Date().toISOString();

let target = null;
let created = false;
let email;
let name;

if (emailArg) {
  target = admins.find((a) => a.email.toLowerCase() === emailArg) || null;
}

if (target) {
  email = emailArg;
  name = nameArg || target.name;
} else if (admins.length === 0) {
  // No administrator yet — create the first one.
  email = emailArg || (process.env.EXAMX_ADMIN_EMAIL || '').trim().toLowerCase() || randomAdminEmail();
  name = nameArg || (process.env.EXAMX_ADMIN_NAME || '').trim() || 'ExamX Administrator';
  created = true;
} else {
  // Reuse the primary administrator; rename it when an email was supplied.
  target = admins[0];
  email = emailArg || target.email;
  name = nameArg || target.name;
}

if (created) {
  db.prepare('INSERT INTO admins (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(name, email, hashPassword(password), ts);
} else {
  db.prepare('UPDATE admins SET email = ?, name = ?, password_hash = ? WHERE id = ?')
    .run(email, name, hashPassword(password), target.id);
}
const revoked = db.prepare("DELETE FROM sessions WHERE user_type = 'admin'").run().changes;
db.close();

console.log('');
console.log(created ? 'Administrator account created.' : 'Administrator credentials updated.');
console.log(`  Email:    ${email}`);
if (provided !== null) {
  console.log('  Password: (the value you passed with --password)');
} else {
  console.log(`  Password: ${password}`);
  console.log('            Shown only once — save it in a password manager now.');
}
if (revoked > 0) console.log(`  ${revoked} administrator session${revoked === 1 ? ' was' : 's were'} signed out.`);
console.log('');
