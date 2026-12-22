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
 *
 * Accounts & passwords:
 *   There are NO hard-coded or preset passwords anywhere. Every account —
 *   the administrator, each faculty member and each student — is created with
 *   `password_hash = NULL`. The very first time that account signs in, the
 *   password entered becomes its permanent password (`password_set_at` marks
 *   the moment); from then on the saved password is required. Nothing in the
 *   application can put an account back into the "no password yet" state.
 *
 *   The administrator account is fixed: username `admin`, created at boot.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDbBridge } from './db-bridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data', 'pgdata');

/** Fixed administrator username — the only administrator account. */
export const ADMIN_USERNAME = 'admin';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id              SERIAL PRIMARY KEY,
  username        TEXT NOT NULL,
  name            TEXT NOT NULL,
  email           TEXT,
  password_hash   TEXT,
  password_set_at TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS faculty (
  id                  SERIAL PRIMARY KEY,
  name                TEXT NOT NULL,
  email               TEXT NOT NULL,
  password_hash       TEXT,
  password_set_at     TEXT,
  is_active           INTEGER NOT NULL DEFAULT 1,
  created_by_admin_id INTEGER REFERENCES admins(id),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_faculty_email_lower ON faculty (lower(email));

CREATE TABLE IF NOT EXISTS students (
  id              SERIAL PRIMARY KEY,
  faculty_id      INTEGER NOT NULL REFERENCES faculty(id),
  name            TEXT NOT NULL,
  roll_number     TEXT NOT NULL,
  email           TEXT NOT NULL,
  password_hash   TEXT,
  password_set_at TEXT,
  class_section   TEXT NOT NULL,
  is_active       INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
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

CREATE TABLE IF NOT EXISTS student_notifications (
  id         SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  exam_id    INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('exam_started', 'exam_ending_soon')),
  created_at TEXT NOT NULL,
  UNIQUE (student_id, exam_id, type)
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
CREATE INDEX IF NOT EXISTS idx_notifications_student ON student_notifications(student_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_type, user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`;

/**
 * Idempotent upgrades for databases created by earlier ExamX builds (where the
 * administrator signed in by email and accounts were born with a password).
 * Existing accounts keep their passwords; only the schema is relaxed.
 */
const MIGRATIONS = `
ALTER TABLE admins ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS password_set_at TEXT;
ALTER TABLE admins ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE admins ALTER COLUMN email DROP NOT NULL;
UPDATE admins SET username = 'admin' WHERE username IS NULL AND id = (SELECT MIN(id) FROM admins);
UPDATE admins SET username = 'admin-' || id WHERE username IS NULL;
ALTER TABLE admins ALTER COLUMN username SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_admins_username_lower ON admins (lower(username));

ALTER TABLE faculty ADD COLUMN IF NOT EXISTS password_set_at TEXT;
ALTER TABLE faculty ALTER COLUMN password_hash DROP NOT NULL;

ALTER TABLE students ADD COLUMN IF NOT EXISTS password_set_at TEXT;
ALTER TABLE students ALTER COLUMN password_hash DROP NOT NULL;
`;

export function isPostgresUrl(value) {
  return typeof value === 'string' && /^postgres(ql)?:\/\//i.test(value.trim());
}

/**
 * Transaction-scoped advisory lock held while the schema, migrations and the
 * fixed admin account are (re)created at boot.
 *
 * PostgreSQL's CREATE TABLE IF NOT EXISTS is not safe against concurrent
 * sessions: when two instances cold-start at the same moment (serverless
 * platforms routinely do, e.g. Vercel functions handling the first requests in
 * parallel) the simultaneous creates collide on pg_type's unique index
 * (SQLSTATE 23505, "duplicate key value violates unique constraint
 * pg_type_typname_nsp_index"). Taking one lock for the whole boot serialises
 * them: the first instance creates everything, the others then see the schema
 * already in place and every statement becomes a no-op. The lock is released
 * automatically when the transaction commits or rolls back.
 */
const BOOT_LOCK_KEY = 1163411790;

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
 *
 * Boot always makes sure the fixed administrator account (`admin`) exists. It
 * starts with no password: the first person to sign in as `admin` sets it.
 */
export function openDb(target, { url } = {}) {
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
  };

  try {
    db.exec('BEGIN');
    try {
      db.exec(`SELECT pg_advisory_xact_lock(${BOOT_LOCK_KEY})`);
      db.exec(SCHEMA);
      db.exec(MIGRATIONS);

      // Ensure the one fixed administrator account exists — with no password.
      const existing = db.prepare('SELECT id FROM admins WHERE lower(username) = ?').get(ADMIN_USERNAME);
      if (!existing) {
        db.prepare('INSERT INTO admins (username, name, email, password_hash, created_at) VALUES (?, ?, NULL, NULL, ?)')
          .run(ADMIN_USERNAME, 'ExamX Administrator', new Date().toISOString());
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* connection already gone */ }
      throw err;
    }
  } catch (err) {
    try { db.close(); } catch { /* ignore */ }
    throw err;
  }
  return db;
}
