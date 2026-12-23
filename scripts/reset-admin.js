#!/usr/bin/env node
/**
 * Reset an ExamX administrator password (the bootstrap `admin` account by
 * default, or any administrator with --username).
 *
 *   npm run admin:reset                                  resets `admin`; generates a new strong password and prints it once
 *   npm run admin:reset -- --password "MyNewPass-123"    sets a password you choose
 *   npm run admin:reset -- --username admin1             resets that administrator instead of `admin`
 *   npm run admin:reset -- --name "Your Name"            also updates the display name
 *   npm run admin:reset -- --db /path/to/pgdata          local data directory (or a postgres:// URL)
 *
 * The bootstrap administrator account always exists (username `admin`, created
 * without a password on first boot); more administrators are added with
 * `npm run admin:create -- --username admin1`. This script is an operator
 * recovery tool: it writes a concrete password hash directly and signs every
 * administrator session out. It never clears a password, so it cannot reopen
 * the one-time first sign-in.
 *
 * The database is read from --db, then DATABASE_URL, then ./data/pgdata.
 */
import { openDb, ADMIN_USERNAME } from '../src/db.js';
import { generateStrongPassword, hashPassword } from '../src/crypto.js';

function usage() {
  console.log(`Usage: npm run admin:reset -- [options]

Options:
  --password <value>    New password (min 8 chars). Omit to generate a strong one.
  --username <name>     Administrator to reset (default: admin)
  --name <name>         Display name for the administrator
  --db <path|url>       Local data directory or postgres:// URL (default: DATABASE_URL or data/pgdata)
  --help                Show this help`);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { out.help = true; continue; }
    if (arg === '--password' || arg === '--username' || arg === '--name' || arg === '--db') {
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

const nameArg = (args.name || '').trim();
const targetUsername = (args.username || ADMIN_USERNAME).trim().toLowerCase();
const provided = args.password !== undefined ? String(args.password) : null;
if (provided !== null && provided.length < 8) {
  console.error('The password must be at least 8 characters.');
  process.exit(1);
}

let db;
try {
  db = openDb(args.db || undefined);
} catch (err) {
  console.error(`Could not open the database: ${err.message}`);
  process.exit(1);
}

try {
  const ts = new Date().toISOString();
  const admin = db.prepare('SELECT id, name, username FROM admins WHERE lower(username) = ?').get(targetUsername);
  if (!admin && targetUsername !== ADMIN_USERNAME) {
    console.error(`No administrator with the username "${targetUsername}". Create one first: npm run admin:create -- --username ${targetUsername}`);
    process.exit(1);
  }
  const password = provided !== null ? provided : generateStrongPassword();

  let created = false;
  if (admin) {
    db.prepare('UPDATE admins SET name = ?, password_hash = ?, password_set_at = ? WHERE id = ?')
      .run(nameArg || admin.name, hashPassword(password), ts, admin.id);
  } else {
    created = true;
    db.prepare('INSERT INTO admins (username, name, email, college, password_hash, password_set_at, created_at) VALUES (?, ?, NULL, NULL, ?, ?, ?)')
      .run(targetUsername, nameArg || 'ExamX Administrator', hashPassword(password), ts, ts);
  }
  const revoked = db.prepare('DELETE FROM sessions WHERE user_type = ? AND user_id = ?').run('admin', admin ? admin.id : 0).changes;

  console.log('');
  console.log(created ? 'Administrator account created.' : 'Administrator password updated.');
  console.log(`  Username: ${targetUsername}`);
  if (provided !== null) {
    console.log('  Password: (the value you passed with --password)');
  } else {
    console.log(`  Password: ${password}`);
    console.log('            Shown only once — save it in a password manager now.');
  }
  if (revoked > 0) console.log(`  ${revoked} administrator session${revoked === 1 ? ' was' : 's were'} signed out.`);
  console.log('');
} finally {
  try { db.close(); } catch { /* ignore */ }
}
