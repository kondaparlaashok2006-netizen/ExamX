import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, generateStrongPassword } from './crypto.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS faculty (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT NOT NULL,
  email               TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash       TEXT NOT NULL,
  is_active           INTEGER NOT NULL DEFAULT 1,
  created_by_admin_id INTEGER REFERENCES admins(id),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  faculty_id    INTEGER NOT NULL REFERENCES faculty(id),
  name          TEXT NOT NULL,
  roll_number   TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  class_section TEXT NOT NULL,
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (faculty_id, roll_number)
);

CREATE TABLE IF NOT EXISTS exams (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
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
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id       INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,
  question_text TEXT NOT NULL,
  max_marks     REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS exam_submissions (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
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
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id   INTEGER NOT NULL REFERENCES exam_submissions(id) ON DELETE CASCADE,
  question_id     INTEGER NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
  answer_text     TEXT NOT NULL DEFAULT '',
  marks_awarded   REAL,
  faculty_comment TEXT,
  updated_at      TEXT NOT NULL,
  UNIQUE (submission_id, question_id)
);

CREATE TABLE IF NOT EXISTS violation_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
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

function randomAdminEmail() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 8; i += 1) s += alphabet[crypto.randomInt(alphabet.length)];
  return `admin-${s}@examx.local`;
}

/**
 * Open (and initialise) the SQLite database. Creates the schema on first run
 * and creates the administrator account when none exists.
 *
 * There are NO hard-coded credentials. On first run the administrator email and
 * password are either taken from EXAMX_ADMIN_EMAIL / EXAMX_ADMIN_PASSWORD (or the
 * adminEmail / adminPassword options) or generated randomly. When generated, the
 * plaintext is exposed once as `db.bootAdmin.generatedPassword` so the launcher
 * can print it to the console; only the scrypt hash is stored in the database.
 */
export function openDb(dbPath, { adminEmail, adminPassword, adminName } = {}) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);

  db.bootAdmin = null;
  const hasAdmin = db.prepare('SELECT COUNT(*) AS c FROM admins').get().c > 0;
  if (!hasAdmin) {
    const email = (adminEmail || process.env.EXAMX_ADMIN_EMAIL || randomAdminEmail()).trim().toLowerCase();
    const name = (adminName || process.env.EXAMX_ADMIN_NAME || 'ExamX Administrator').trim();
    const provided = adminPassword || process.env.EXAMX_ADMIN_PASSWORD || null;
    if (provided !== null && String(provided).length < 8) {
      throw new Error('The administrator password must be at least 8 characters.');
    }
    const password = provided !== null ? String(provided) : generateStrongPassword();
    db.prepare('INSERT INTO admins (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(name, email, hashPassword(password), new Date().toISOString());
    db.bootAdmin = { email, generatedPassword: provided !== null ? null : password };
  }
  return db;
}
