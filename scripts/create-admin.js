#!/usr/bin/env node
/**
 * Create a new college administrator account from the command line.
 *
 * In the app, anyone can use "Create New Admin" on the admin sign-in page
 * (`/admin/register`). This script is the operator equivalent: each
 * administrator has a unique username and a password that cannot be changed
 * inside the app, and each administrator sees only their own college's data.
 *
 *   npm run admin:create -- --username admin2 --password "StrongPass-123" --college "North College"
 *   npm run admin:create -- --username admin2 --password "StrongPass-123" --college "North College" --name "North Admin"
 *   npm run admin:create -- --db /path/to/pgdata ...   (local data directory or postgres:// URL)
 *
 * If no administrator exists yet (fresh local database), running with no
 * arguments creates the bootstrap `admin` account without a password; its
 * first sign-in sets the password.
 */
import { openDb } from '../src/db.js';
import { hashPassword } from '../src/crypto.js';

function usage() {
  console.log(`Usage: npm run admin:create -- [options]

Create a new college administrator with a unique username and password.
In the app, use "Create New Admin" on /admin/login instead.

Options:
  --username <name>     Unique administrator username (3-40 letters, digits, . _ -)
  --password <value>    Password (8-128 chars). Required for a new administrator.
  --college <name>      College name (required)
  --name <name>         Administrator display name (default: "<college> Administrator")
  --email <email>       Optional administrator email
  --domain <domain>     Optional generated-email domain (default: <college-slug>.edu)
  --db <path|url>       Local data directory or postgres:// URL (default: DATABASE_URL or data/pgdata)
  --help                Show this help

With no options on a fresh database, creates the bootstrap "admin" account
with no password; its first sign-in at /admin/login sets the password.`);
}

function parseArgs(argv) {
  const out = {};
  const valued = ['--username', '--password', '--college', '--name', '--email', '--domain', '--db'];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { out.help = true; continue; }
    if (valued.includes(arg)) {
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

let db;
try {
  db = openDb(args.db || undefined);
} catch (err) {
  console.error(`Could not open the database: ${err.message}`);
  process.exit(1);
}

try {
  const existingCount = db.prepare('SELECT COUNT(*) AS n FROM admins').get().n;
  if (!args.username && !args.password && !args.college && existingCount === 0) {
    const ts = new Date().toISOString();
    db.prepare('INSERT INTO admins (username, name, email, college, college_domain, branch, password_hash, created_at) VALUES (?, ?, NULL, NULL, NULL, NULL, NULL, ?)')
      .run('admin', 'ExamX Administrator', ts);
    console.log('Created the bootstrap administrator "admin" with no password; its first sign-in at /admin/login sets the password.');
    process.exitCode = 0;
  } else {
    const username = String(args.username || '').trim();
    const password = String(args.password || '');
    const college = String(args.college || '').trim();
    const name = String(args.name || '').trim() || `${college} Administrator`;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/.test(username)) {
      console.error('Username must be 3-40 characters: letters, digits, dot, underscore or hyphen, starting with a letter or digit.');
      process.exit(1);
    }
    if (password.length < 8 || password.length > 128) {
      console.error('Password must be 8-128 characters.');
      process.exit(1);
    }
    if (!college) {
      console.error('--college is required when creating a new administrator.');
      process.exit(1);
    }
    const taken = db.prepare('SELECT id FROM admins WHERE lower(username) = ?').get(username.toLowerCase());
    if (taken) {
      console.error(`The username "${username}" is already taken. Each administrator signs in with a unique username.`);
      process.exit(1);
    }
    const domainArg = String(args.domain || '').trim().toLowerCase();
    if (domainArg && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domainArg)) {
      console.error('--domain must be a valid domain such as north.edu.');
      process.exit(1);
    }
    const collegeSlug = college.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const domain = domainArg || `${collegeSlug || 'college'}.edu`;
    const emailArg = String(args.email || '').trim().toLowerCase();
    if (emailArg && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailArg)) {
      console.error('--email must be a valid email address.');
      process.exit(1);
    }
    if (emailArg) {
      const eTaken = db.prepare('SELECT id FROM admins WHERE lower(email) = ?').get(emailArg);
      if (eTaken) { console.error(`The email "${emailArg}" is already in use.`); process.exit(1); }
    }
    const ts = new Date().toISOString();
    db.prepare(`INSERT INTO admins (username, name, email, college, college_domain, branch, password_hash, password_set_at, created_at)
                VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`)
      .run(username, name, emailArg || null, college, domain, hashPassword(password), ts, ts);
    console.log(`Created administrator "${username}" for "${college}" (email domain ${domain}).`);
    console.log('The password was set at creation and cannot be changed inside the app.');
  }
} catch (err) {
  console.error(`Could not create the administrator: ${err.message}`);
  process.exitCode = 1;
} finally {
  try { db.close(); } catch { /* ignore */ }
}
