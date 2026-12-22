/**
 * Database layer for ExamX — PostgreSQL everywhere.
 *
 *   - Production / any hosted deployment: a managed PostgreSQL service reached
 *     through a standard connection string (DATABASE_URL), e.g. Neon, Supabase,
 *     Amazon RDS, Google Cloud SQL, Azure Database for PostgreSQL, Render,
 *     Railway or Fly Postgres. Storage and compute scale on the database side,
 *     independently of the web process.
 *   - Local development, tests and offline demos: PGlite — the same PostgreSQL
 *     engine compiled to WebAssembly, stored in a local directory.
 *
 * Either way the app runs the same SQL and the same schema below. Queries go
 * through `createDbBridge` (a worker thread), which exposes a small synchronous
 * API: `db.exec(sql)` and `db.prepare(sql).get/all/run(...params)`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './crypto.js';
import { createDbBridge } from './db-bridge.js';
import {
  issueSetupCode, metaDel, metaSet, META_SETUP_CODE_HASH, META_SETUP_COMPLETE,
} from './setup.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data', 'pgdata');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admins (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_admins_email_lower ON admins (lower(email));

CREATE TABLE IF NOT EXISTS faculty (
  id                  SERIAL PRIMARY KEY,
  name                TEXT NOT NULL,
  email               TEXT NOT NULL,
  password_hash       TEXT NOT NULL,
  is_active           INTEGER NOT NULL DEFAULT 1,
  created_by_admin_id INTEGER REFERENCES admins(id),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_faculty_email_lower ON faculty (lower(email));

CREATE TABLE IF NOT EXISTS students (
  id            SERIAL PRIMARY KEY,
  faculty_id    INTEGER NOT NULL REFERENCES faculty(id),
  name          TEXT NOT NULL,
  roll_number   TEXT NOT NULL,
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  class_section TEXT NOT NULL,
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (faculty_id, roll_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_students_email_lower ON students (lower(email));

CREATE TABLE IF NOT EXISTS exams (
  id                    SERIAL PRIMARY KEY,
  faculty_id            INTEGER NOT NULL REFERENCES faculty(id),
  title                 TEXT NOT NULL,
  subject               TEXT NOT NULL,
  class_section         TEXT NOT NULL,
  start_at              TEXT NOT NULL,
  end_at                TEXT NOT NULL,
  duration_minutes      INTEGER NOT NULL,
  violation_threshold   INTEGER NOT NULL DEFAULT 3,
  status                TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'closed')),
  results_released_at   TEXT,
  published_at          TEXT,
  closed_at             TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exam_questions (
  id            SERIAL PRIMARY KEY,
  exam_id       INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,
  question_text TEXT NOT NULL,
  max_marks     DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS exam_submissions (
  id                 SERIAL PRIMARY KEY,
  exam_id            INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id         INTEGER NOT NULL REFERENCES students(id),
  status             TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'auto_submitted')),
  started_at         TEXT NOT NULL,
  deadline_at        TEXT NOT NULL,
  submitted_at       TEXT,
  auto_submitted     INTEGER NOT NULL DEFAULT 0,
  auto_submit_reason TEXT,
  violation_count    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (exam_id, student_id)
);

CREATE TABLE IF NOT EXISTS submission_answers (
  id              SERIAL PRIMARY KEY,
  submission_id   INTEGER NOT NULL REFERENCES exam_submissions(id) ON DELETE CASCADE,
  question_id     INTEGER NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
  answer_text     TEXT NOT NULL DEFAULT '',
  marks_awarded   DOUBLE PRECISION,
  faculty_comment TEXT,
  updated_at      TEXT NOT NULL,
  UNIQUE (submission_id, question_id)
);

CREATE TABLE IF NOT EXISTS violation_log (
  id            SERIAL PRIMARY KEY,
  submission_id INTEGER NOT NULL REFERENCES exam_submissions(id) ON DELETE CASCADE,
  exam_id       INTEGER NOT NULL,
  student_id    INTEGER NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('tab_switch', 'window_blur', 'paste_attempt')),
  occurred_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_type  TEXT NOT NULL CHECK (user_type IN ('admin', 'faculty', 'student')),
  user_id    INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_students_faculty ON students(faculty_id);
CREATE INDEX IF NOT EXISTS idx_exams_faculty ON exams(faculty_id);
CREATE INDEX IF NOT EXISTS idx_questions_exam ON exam_questions(exam_id);
CREATE INDEX IF NOT EXISTS idx_submissions_exam ON exam_submissions(exam_id);
CREATE INDEX IF NOT EXISTS idx_submissions_student ON exam_submissions(student_id);
CREATE INDEX IF NOT EXISTS idx_answers_submission ON submission_answers(submission_id);
CREATE INDEX IF NOT EXISTS idx_violations_submission ON violation_log(submission_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_type, user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`;

export function isPostgresUrl(value) {
  return typeof value === 'string' && /^postgres(ql)?:\/\//i.test(value.trim());
}

function randomAdminEmail() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 8; i += 1) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `admin-${s}@examx.local`;
}

/**
 * Open (and initialise) the ExamX database.
 *
 * target:
 *   - a `postgres://…` connection string → managed PostgreSQL via `pg`
 *   - a directory path → embedded PGlite stored there
 *   - `':memory:'` → embedded PGlite in memory (tests)
 *   - omitted → DATABASE_URL when set, otherwise ./data/pgdata
 *
 * options:
 *   url          explicit PostgreSQL connection string (wins over target)
 *   adminEmail / adminPassword / adminName
 *                programmatic seeding for tests and tooling. Without a password
 *                no administrator is created: instead a one-time setup code is
 *                generated and exposed once as `db.bootSetup.code` so the
 *                launcher can print the /admin/setup link.
 *
 * There are NO hard-coded credentials anywhere in the codebase.
 */
export function openDb(target, { url, adminEmail, adminPassword, adminName } = {}) {
  const seededPassword = adminPassword === undefined || adminPassword === null ? null : String(adminPassword);
  if (seededPassword !== null && seededPassword.length < 8) {
    throw new Error('The administrator password must be at least 8 characters.');
  }

  let config;
  if (url || isPostgresUrl(target)) {
    config = { url: String(url || target).trim() };
  } else if (typeof target === 'string' && target.length > 0) {
    config = { dataDir: target === ':memory:' ? ':memory:' : path.resolve(target) };
  } else if (process.env.DATABASE_URL) {
    config = { url: process.env.DATABASE_URL.trim() };
  } else {
    config = { dataDir: DEFAULT_DATA_DIR };
  }

  const bridge = createDbBridge(config);
  const db = {
    info: bridge.info,
    exec(sql) { bridge.exec(sql); },
    prepare(sql) {
      return {
        get: (...params) => bridge.get(sql, params),
        all: (...params) => bridge.all(sql, params),
        run: (...params) => bridge.run(sql, params),
      };
    },
    close() { bridge.close(); },
    bootAdmin: null,
    bootSetup: null,
  };

  try {
    db.exec(SCHEMA);

    const hasAdmin = db.prepare('SELECT COUNT(*) AS c FROM admins').get().c > 0;
    if (hasAdmin) {
      // Existing installation: setup is closed for good.
      metaSet(db, META_SETUP_COMPLETE, '1');
      metaDel(db, META_SETUP_CODE_HASH);
    } else if (seededPassword !== null) {
      // Programmatic seeding (tests, tooling): create the administrator directly.
      const email = (adminEmail || randomAdminEmail()).trim().toLowerCase();
      const name = (adminName || 'ExamX Administrator').trim();
      db.prepare('INSERT INTO admins (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
        .run(name, email, hashPassword(seededPassword), new Date().toISOString());
      metaSet(db, META_SETUP_COMPLETE, '1');
      metaDel(db, META_SETUP_CODE_HASH);
      db.bootAdmin = { email };
    } else {
      // Brand-new deployment: no administrator exists yet. Issue a fresh one-time
      // setup code (only its hash is stored) and hand the plaintext to the launcher.
      db.bootSetup = { code: issueSetupCode(db) };
    }
  } catch (err) {
    try { db.close(); } catch { /* ignore */ }
    throw err;
  }
  return db;
}
