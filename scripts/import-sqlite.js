#!/usr/bin/env node
/**
 * One-time data import: copy an ExamX SQLite database (from ExamX 1.0) into the
 * PostgreSQL database ExamX now uses (managed PostgreSQL via DATABASE_URL, or
 * the local embedded PostgreSQL directory).
 *
 *   node scripts/import-sqlite.js                          from data/examx.db into DATABASE_URL / data/pgdata
 *   node scripts/import-sqlite.js --from old.db --to data/pgdata
 *   node scripts/import-sqlite.js --from old.db --to postgres://user:pass@host/db
 *
 * Copies administrators, faculty, students, exams, questions, submissions,
 * answers and the violation log — keeping every id — and advances the id
 * sequences afterwards. Active sessions are not copied: everyone signs in again.
 * Refuses to run against a database that already contains accounts or exams.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const TABLES = [
  'admins', 'faculty', 'students', 'exams', 'exam_questions',
  'exam_submissions', 'submission_answers', 'violation_log',
];

function usage() {
  console.log(`Usage: node scripts/import-sqlite.js [options]

Options:
  --from <file>        Source SQLite database (default: data/examx.db)
  --to <path|url>      Target data directory or postgres:// URL (default: DATABASE_URL, then data/pgdata)
  --help               Show this help`);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { out.help = true; continue; }
    if (arg === '--from' || arg === '--to') {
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

const from = path.resolve(args.from || path.join(ROOT, 'data', 'examx.db'));
if (!fs.existsSync(from)) {
  console.error(`No SQLite database found at ${from}.`);
  process.exit(1);
}

const src = new DatabaseSync(from, { readOnly: true });
const db = openDb(args.to || undefined);

try {
  const occupied = db.prepare(`
    SELECT (SELECT COUNT(*) FROM faculty) + (SELECT COUNT(*) FROM students)
         + (SELECT COUNT(*) FROM exams) AS c
  `).get().c;
  // A fresh database always holds the fixed password-less placeholder admin; anything else is occupied.
  const placeholderOnly = db.prepare('SELECT COUNT(*) AS c FROM admins WHERE password_hash IS NOT NULL').get().c === 0
    && db.prepare('SELECT COUNT(*) AS c FROM admins').get().c <= 1;
  if (occupied > 0 || !placeholderOnly) {
    console.error('The target database already contains accounts or exams — refusing to import into it.');
    process.exit(1);
  }

  const counts = {};
  db.exec('BEGIN');
  try {
    const srcAdmins = src.prepare('SELECT * FROM admins ORDER BY rowid').all();
    if (srcAdmins.length) {
      // Replace the boot placeholder with the imported administrator(s); the first becomes the fixed username 'admin'.
      db.prepare('DELETE FROM admins WHERE password_hash IS NULL').run();
    }
    for (const table of TABLES) {
      const cols = src.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name);
      const rows = src.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
      counts[table] = rows.length;
      if (!rows.length) continue;
      const targetCols = table === 'admins' && !cols.includes('username') ? [...cols, 'username'] : cols;
      const insert = db.prepare(
        `INSERT INTO ${table} (${targetCols.join(', ')}) VALUES (${targetCols.map(() => '?').join(', ')})`,
      );
      for (const row of rows) {
        const values = cols.map((c) => row[c]);
        if (targetCols !== cols) values.push(row.id === rows[0].id ? 'admin' : `admin-${row.id}`);
        insert.run(...values);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }

  // Explicit ids were inserted above, so move each id sequence past the imported rows.
  for (const table of TABLES) {
    db.prepare(
      `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`,
    ).get();
  }

  const target = args.to || (process.env.DATABASE_URL ? 'DATABASE_URL' : `local data directory`);
  console.log(`Imported from ${from} into ${target}:`);
  for (const table of TABLES) console.log(`  ${table.padEnd(18)} ${counts[table]}`);
  console.log('Active sign-in sessions were not copied — users sign in again.');
} finally {
  src.close();
  try { db.close(); } catch { /* ignore */ }
}
