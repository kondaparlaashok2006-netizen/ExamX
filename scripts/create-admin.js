#!/usr/bin/env node
/**
 * Create another ExamX administrator — one per branch of the college.
 *
 *   npm run admin:create -- --username admin1 --branch CSE
 *   npm run admin:create -- --username admin2 --branch IT --name "Ravi Teja" --college "Sunrise Institute of Technology"
 *   npm run admin:create -- --username admin1 --branch CSE --db /path/to/pgdata     (or a postgres:// URL)
 *
 * Administrators are branch-specific: they sign in at /admin/login with their
 * own username, create and manage faculty accounts only within their own
 * branch, and never see another administrator's faculty, students or exams.
 * A branch can belong to only one administrator.
 *
 * No password is set here: like the bootstrap `admin` account, a new
 * administrator chooses their own password the first time they sign in.
 * The database is read from --db, then DATABASE_URL, then ./data/pgdata.
 */
import { openDb } from '../src/db.js';

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const normCode = (v) => String(v == null ? '' : v).trim().toUpperCase();

function usage() {
  console.log(`Usage: npm run admin:create -- --username <name> --branch <branch> [options]

Options:
  --username <name>     Sign-in username (3–32 chars: letters, digits, . _ -)   required
  --branch <name>       Branch this administrator manages (e.g. CSE, IT)        required
  --name <name>         Display name for the administrator
  --college <name>      College / institution name (shown in the workspace)
  --db <path|url>       Local data directory or postgres:// URL (default: DATABASE_URL or data/pgdata)
  --help                Show this help

The new administrator signs in at /admin/login and chooses their own password
on that first sign-in. Each branch belongs to one administrator; faculty
created by this administrator always belong to its branch.`);
}

function parseArgs(argv) {
  const out = {};
  const takesValue = ['--username', '--name', '--college', '--branch', '--db'];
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
const branch = normCode(args.branch);
if (!branch) {
  console.error('The --branch is required (for example: --branch CSE).\n');
  usage();
  process.exit(1);
}
if (branch.length > 40) {
  console.error('The branch must be at most 40 characters.');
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
  const branchOwner = db.prepare('SELECT id, username FROM admins WHERE lower(branch) = lower(?)').get(branch);
  if (existing) {
    console.error(`An administrator with the username "${username}" already exists.`);
    process.exitCode = 1;
  } else if (branchOwner) {
    console.error(`The ${branch} branch already belongs to another administrator (${branchOwner.username}). Each branch can have only one administrator.`);
    process.exitCode = 1;
  } else {
    const ts = new Date().toISOString();
    // password_hash stays NULL: the first sign-in chooses the password.
    db.prepare('INSERT INTO admins (username, name, email, college, branch, password_hash, created_at) VALUES (?, ?, NULL, ?, ?, NULL, ?)')
      .run(username, name, college, branch, ts);
    console.log('');
    console.log('Administrator account created.');
    console.log(`  Username: ${username}`);
    console.log(`  Branch:   ${branch}`);
    if (college) console.log(`  College:  ${college}`);
    console.log('  Password: not set yet — the first sign-in at /admin/login chooses it.');
    console.log('');
    console.log(`This administrator manages the ${branch} branch only: they create and manage only`);
    console.log(`their own ${branch} faculty accounts, and nobody else can see that branch.`);
  }
} finally {
  try { db.close(); } catch { /* ignore */ }
}
