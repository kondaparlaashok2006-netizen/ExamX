#!/usr/bin/env node
/**
 * Recover administrator access for ExamX.
 *
 *   npm run admin:reset                                  generates a new strong password and prints it once
 *   npm run admin:reset -- --password "MyNewPass-123"    sets a password you choose
 *   npm run admin:reset -- --email you@example.com --password "..."
 *   npm run admin:reset -- --name "Your Name"
 *   npm run admin:reset -- --db /path/to/pgdata          local data directory (or a postgres:// URL)
 *
 * On a deployment where setup has not been completed yet (no administrator
 * exists): without --password it prints a fresh one-time setup link instead;
 * with --password it creates the administrator and closes the setup for good.
 *
 * On an existing installation it resets the administrator's credentials. Every
 * administrator session is signed out when the credentials change.
 *
 * The database is read from --db, then DATABASE_URL, then ./data/pgdata.
 */
import crypto from 'node:crypto';
import { openDb } from '../src/db.js';
import { generateStrongPassword, hashPassword } from '../src/crypto.js';
import {
  issueSetupCode, metaDel, metaSet, META_SETUP_CODE_HASH, META_SETUP_COMPLETE,
} from '../src/setup.js';

function usage() {
  console.log(`Usage: npm run admin:reset -- [options]

Options:
  --email <address>     Sign-in email (changes the account's email if it differs)
  --password <value>    New password (min 8 chars). Omit to generate a strong one.
  --name <name>         Display name for the administrator
  --db <path|url>       Local data directory or postgres:// URL (default: DATABASE_URL or data/pgdata)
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

let db;
try {
  db = openDb(args.db || undefined);
} catch (err) {
  console.error(`Could not open the database: ${err.message}`);
  process.exit(1);
}

try {
  const admins = db.prepare('SELECT id, name, email FROM admins ORDER BY id').all();
  const ts = new Date().toISOString();

  if (admins.length === 0 && provided === null) {
    // Setup has not been completed yet and no password was supplied: hand out
    // a fresh one-time setup link instead of creating an account.
    const code = (db.bootSetup && db.bootSetup.code) || issueSetupCode(db);
    const port = process.env.PORT || 3000;
    const base = (process.env.EXAMX_PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, '');
    console.log('');
    console.log('No administrator exists yet — first-time setup has not been completed.');
    console.log('Open this one-time link in a browser and create the administrator password:');
    console.log(`  ${base}/admin/setup?code=${encodeURIComponent(code)}`);
    console.log(`  Setup code: ${code}`);
    console.log('(Or re-run with --password "..." to create the administrator from here.)');
    console.log('');
  } else {
    let target = null;
    let created = false;
    let email;
    let name;
    const password = provided !== null ? provided : generateStrongPassword();

    if (admins.length === 0) {
      email = emailArg || randomAdminEmail();
      name = nameArg || 'ExamX Administrator';
      created = true;
    } else {
      if (emailArg) target = admins.find((a) => a.email.toLowerCase() === emailArg) || null;
      if (target) {
        email = emailArg;
        name = nameArg || target.name;
      } else {
        target = admins[0];
        email = emailArg || target.email;
        name = nameArg || target.name;
      }
    }

    db.exec('BEGIN');
    try {
      if (created) {
        db.prepare('INSERT INTO admins (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
          .run(name, email, hashPassword(password), ts);
      } else {
        db.prepare('UPDATE admins SET email = ?, name = ?, password_hash = ? WHERE id = ?')
          .run(email, name, hashPassword(password), target.id);
      }
      metaSet(db, META_SETUP_COMPLETE, '1');
      metaDel(db, META_SETUP_CODE_HASH);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    const revoked = db.prepare("DELETE FROM sessions WHERE user_type = 'admin'").run().changes;

    console.log('');
    console.log(created ? 'Administrator account created — first-time setup is now closed.' : 'Administrator credentials updated.');
    console.log(`  Email:    ${email}`);
    if (provided !== null) {
      console.log('  Password: (the value you passed with --password)');
    } else {
      console.log(`  Password: ${password}`);
      console.log('            Shown only once — save it in a password manager now.');
    }
    if (revoked > 0) console.log(`  ${revoked} administrator session${revoked === 1 ? ' was' : 's were'} signed out.`);
    console.log('');
  }
} finally {
  try { db.close(); } catch { /* ignore */ }
}
