#!/usr/bin/env node
/**
 * Create another ExamX administrator — one per college.
 *
 *   npm run admin:create -- --username admin1
 *   npm run admin:create -- --username admin1 --name "Sunita Rao" --college "Sunrise Institute of Technology"
 *   npm run admin:create -- --username admin1 --db /path/to/pgdata     (or a postgres:// URL)
 *
 * Each administrator is completely separate: they sign in at /admin/login with
 * their own username, manage only the faculty accounts they create, and never
 * see another administrator's faculty, students or exams.
 *
 * No password is set here: like the bootstrap `admin` account, a new
 * administrator chooses their own password the first time they sign in.
 * The database is read from --db, then DATABASE_URL, then ./data/pgdata.
 */
import { openDb } from '../src/db.js';

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;

function usage() {
  console.log(`Usage: npm run admin:create -- --username <name> [options]

Options:
  --username <name>     Sign-in username (3–32 chars: letters, digits, . _ -)   required
  --name <name>         Display name for the administrator
  --college <name>      College / institution this administrator manages
  --db <path|url>       Local data directory or postgres:// URL (default: DATABASE_URL or data/pgdata)
  --help                Show this help

The new administrator signs in at /admin/login and chooses their own password
on that first sign-in.`);
}

function parseArgs(argv) {
  const out = {};
  const takesValue = ['--username', '--name', '--college', '--db'];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { out.help = true; continue; }
    if (takesValue.includes(arg)) {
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

const args = parseArgs(process.argv.slice(2));
if (args.help) { usage(); process.exit(0); }

const username = String(args.username || '').trim().toLowerCase();
if (!username) {
  console.error('The --username is required.\n');
  usage();
  process.exit(1);
}
if (!USERNAME_RE.test(username)) {
  console.error('The username must be 3–32 characters: lowercase letters, digits, dots, dashes or underscores, starting with a letter or digit.');
  process.exit(1);
}
const name = (args.name || '').trim() || 'ExamX Administrator';
const college = (args.college || '').trim() || null;

let db;
try {
  db = openDb(args.db || undefined);
} catch (err) {
  console.error(`Could not open the database: ${err.message}`);
  process.exit(1);
}

try {
  const existing = db.prepare('SELECT id, username FROM admins WHERE lower(username) = ?').get(username);
  if (existing) {
    console.error(`An administrator with the username "${username}" already exists.`);
    process.exitCode = 1;
  } else {
    const ts = new Date().toISOString();
    // password_hash stays NULL: the first sign-in chooses the password.
    db.prepare('INSERT INTO admins (username, name, email, college, password_hash, created_at) VALUES (?, ?, NULL, ?, NULL, ?)')
      .run(username, name, college, ts);
    console.log('');
    console.log('Administrator account created.');
    console.log(`  Username: ${username}`);
    if (college) console.log(`  College:  ${college}`);
    console.log('  Password: not set yet — the first sign-in at /admin/login chooses it.');
    console.log('');
    console.log('This administrator is separate from every other administrator: they manage only');
    console.log('the faculty accounts they create, and nobody else can see that college.');
  }
} finally {
  try { db.close(); } catch { /* ignore */ }
}
