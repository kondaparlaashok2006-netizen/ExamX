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
 *   There are NO hard-coded or preset passwords anywhere.
 *   - Administrators: the bootstrap account `admin` is created without a
 *     password. New administrator accounts are created with a permanent
 *     password through the registration page. Each administrator owns the
 *     faculty, students, exams and reports created in their workspace.
 *   - Faculty: created by an administrator with a branch, username and
 *     password. They can sign in with their username or existing email address.
 *     Faculty belong to a branch and may teach one or more subjects to one or
 *     more year/section classes (`faculty_assignments`).
 *   - Students: belong to a branch + year + section — a shared class roster,
 *     NOT to one faculty member. Any faculty member who teaches that class can
 *     add the student, and every faculty member teaching that class sees and
 *     manages the same pool of students (never duplicated). Students are created
 *     WITH a password chosen by the faculty member (stored as a hash). Faculty
 *     can set a new password for a student at any time. (Accounts from older
 *     builds with no password yet keep the one-time first sign-in.)
 *   - Exams: created by a faculty member for a subject they teach to a specific
 *     year/section, with their own window, duration and violation threshold.
 *     Students see every non-draft exam for their own branch + year + section.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDbBridge } from './db-bridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data', 'pgdata');

/** Bootstrap administrator username — created at boot when missing; more admins come from scripts/create-admin.js. */
export const ADMIN_USERNAME = 'admin';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id              SERIAL PRIMARY KEY,
  username        TEXT NOT NULL,
  name            TEXT NOT NULL,
  email           TEXT,
  college         TEXT,
  college_domain  TEXT,
  branch          TEXT,
  password_hash   TEXT,
  password_set_at TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS faculty (
  id                  SERIAL PRIMARY KEY,
  name                TEXT NOT NULL,
  email               TEXT NOT NULL,
  username            TEXT,
  branch              TEXT NOT NULL DEFAULT '',
  password_hash       TEXT,
  password_set_at     TEXT,
  is_active           INTEGER NOT NULL DEFAULT 1,
  created_by_admin_id INTEGER REFERENCES admins(id),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_faculty_email_lower ON faculty (lower(email));

-- What a faculty member teaches: one row per subject + year + section class.
CREATE TABLE IF NOT EXISTS faculty_assignments (
  id         SERIAL PRIMARY KEY,
  faculty_id INTEGER NOT NULL REFERENCES faculty(id) ON DELETE CASCADE,
  branch     TEXT NOT NULL DEFAULT '',
  year       INTEGER NOT NULL,
  section    TEXT NOT NULL,
  subject    TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id              SERIAL PRIMARY KEY,
  faculty_id      INTEGER REFERENCES faculty(id),
  created_by_admin_id INTEGER REFERENCES admins(id),
  name            TEXT NOT NULL,
  roll_number     TEXT NOT NULL,
  email           TEXT NOT NULL,
  password_hash   TEXT,
  password_set_at TEXT,
  branch          TEXT NOT NULL DEFAULT '',
  year            INTEGER,
  section         TEXT,
  class_section   TEXT NOT NULL DEFAULT '',
  is_active       INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_students_email_lower ON students (lower(email));

CREATE TABLE IF NOT EXISTS exams (
  id                    SERIAL PRIMARY KEY,
  faculty_id            INTEGER NOT NULL REFERENCES faculty(id),
  created_by_admin_id   INTEGER REFERENCES admins(id),
  title                 TEXT NOT NULL,
  subject               TEXT NOT NULL,
  branch                TEXT NOT NULL DEFAULT '',
  year                  INTEGER,
  section               TEXT,
  class_section         TEXT NOT NULL DEFAULT '',
  start_at              TEXT NOT NULL,
  end_at                TEXT NOT NULL,
  duration_minutes      INTEGER NOT NULL,
  violation_threshold   INTEGER NOT NULL DEFAULT 3,
  pass_mark             DOUBLE PRECISION NOT NULL DEFAULT 0,
  status                TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'closed')),
  results_released_at   TEXT,
  published_at          TEXT,
  closed_at             TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exam_questions (
  id               SERIAL PRIMARY KEY,
  exam_id          INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  position         INTEGER NOT NULL,
  question_text    TEXT NOT NULL,
  max_marks        DOUBLE PRECISION NOT NULL,
  question_type    TEXT NOT NULL DEFAULT 'essay',
  options          TEXT,
  correct_answer   TEXT,
  requires_diagram INTEGER NOT NULL DEFAULT 0,
  model_answer     TEXT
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
  selected_option TEXT,
  marks_awarded   DOUBLE PRECISION,
  faculty_comment TEXT,
  diagram_image   TEXT,
  diagram_saved_at TEXT,
  updated_at      TEXT NOT NULL,
  UNIQUE (submission_id, question_id)
);

-- Individual students selected for an exam. When an exam has no rows here,
-- it is visible to every student of its branch and year.
CREATE TABLE IF NOT EXISTS exam_students (
  exam_id    INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  PRIMARY KEY (exam_id, student_id)
);

CREATE TABLE IF NOT EXISTS violation_log (
  id            SERIAL PRIMARY KEY,
  submission_id INTEGER NOT NULL REFERENCES exam_submissions(id) ON DELETE CASCADE,
  exam_id       INTEGER NOT NULL,
  student_id    INTEGER NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('tab_switch', 'window_blur', 'paste_attempt', 'fullscreen_exit')),
  occurred_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS camera_use_log (
  id            SERIAL PRIMARY KEY,
  submission_id INTEGER NOT NULL REFERENCES exam_submissions(id) ON DELETE CASCADE,
  exam_id       INTEGER NOT NULL,
  student_id    INTEGER NOT NULL,
  question_id   INTEGER REFERENCES exam_questions(id) ON DELETE SET NULL,
  started_at    TEXT NOT NULL,
  duration_ms   INTEGER NOT NULL CHECK (duration_ms BETWEEN 0 AND 90000),
  outcome       TEXT NOT NULL CHECK (outcome IN ('used', 'cancelled', 'timed_out', 'failed'))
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

CREATE INDEX IF NOT EXISTS idx_faculty_admin ON faculty(created_by_admin_id);
CREATE INDEX IF NOT EXISTS idx_students_faculty ON students(faculty_id);
CREATE INDEX IF NOT EXISTS idx_exams_faculty ON exams(faculty_id);
CREATE INDEX IF NOT EXISTS idx_questions_exam ON exam_questions(exam_id);
CREATE INDEX IF NOT EXISTS idx_submissions_exam ON exam_submissions(exam_id);
CREATE INDEX IF NOT EXISTS idx_submissions_student ON exam_submissions(student_id);
CREATE INDEX IF NOT EXISTS idx_answers_submission ON submission_answers(submission_id);
CREATE INDEX IF NOT EXISTS idx_violations_submission ON violation_log(submission_id);
CREATE INDEX IF NOT EXISTS idx_camera_uses_submission ON camera_use_log(submission_id);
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
ALTER TABLE admins ADD COLUMN IF NOT EXISTS college TEXT;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS branch TEXT;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS college_domain TEXT;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS password_set_at TEXT;
ALTER TABLE admins ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE admins ALTER COLUMN email DROP NOT NULL;
UPDATE admins SET username = 'admin' WHERE username IS NULL AND id = (SELECT MIN(id) FROM admins);
UPDATE admins SET username = 'admin-' || id WHERE username IS NULL;
ALTER TABLE admins ALTER COLUMN username SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_admins_username_lower ON admins (lower(username));
-- Administrators represent colleges, not branches: drop the old branch-uniqueness rule.
DROP INDEX IF EXISTS uq_admins_branch_lower;
ALTER TABLE admins ALTER COLUMN branch DROP NOT NULL;

ALTER TABLE faculty ADD COLUMN IF NOT EXISTS password_set_at TEXT;
ALTER TABLE faculty ADD COLUMN IF NOT EXISTS branch TEXT NOT NULL DEFAULT '';
ALTER TABLE faculty ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE faculty ALTER COLUMN password_hash DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_faculty_username_lower
  ON faculty (lower(username)) WHERE username IS NOT NULL AND username <> '';
-- Faculty created before branches existed belong to the original administrator.
UPDATE faculty SET created_by_admin_id = (SELECT MIN(id) FROM admins) WHERE created_by_admin_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_faculty_branch ON faculty (lower(branch));

-- College ownership for every student and exam: each administrator sees only
-- the faculty, students and tests belonging to their own college.
ALTER TABLE students ADD COLUMN IF NOT EXISTS created_by_admin_id INTEGER REFERENCES admins(id);
ALTER TABLE exams ADD COLUMN IF NOT EXISTS created_by_admin_id INTEGER REFERENCES admins(id);
UPDATE students SET created_by_admin_id = COALESCE(
  (SELECT f.created_by_admin_id FROM faculty f WHERE f.id = students.faculty_id),
  (SELECT id FROM admins WHERE password_hash IS NOT NULL ORDER BY id LIMIT 1),
  (SELECT MIN(id) FROM admins)
) WHERE created_by_admin_id IS NULL;
UPDATE exams SET created_by_admin_id = COALESCE(
  (SELECT f.created_by_admin_id FROM faculty f WHERE f.id = exams.faculty_id),
  (SELECT id FROM admins WHERE password_hash IS NOT NULL ORDER BY id LIMIT 1),
  (SELECT MIN(id) FROM admins)
) WHERE created_by_admin_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_students_admin ON students (created_by_admin_id);
CREATE INDEX IF NOT EXISTS idx_exams_admin ON exams (created_by_admin_id);

ALTER TABLE students ADD COLUMN IF NOT EXISTS password_set_at TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS branch TEXT NOT NULL DEFAULT '';
ALTER TABLE students ADD COLUMN IF NOT EXISTS year INTEGER;
ALTER TABLE students ADD COLUMN IF NOT EXISTS section TEXT;
ALTER TABLE students ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE students ALTER COLUMN faculty_id DROP NOT NULL;
-- Students now belong to a branch + year + section shared class, not to one
-- faculty member: the old (faculty_id, roll_number) uniqueness is replaced by
-- one roll-number uniqueness per class.
ALTER TABLE students DROP CONSTRAINT IF EXISTS students_faculty_id_roll_number_key;
CREATE INDEX IF NOT EXISTS idx_students_class ON students (lower(branch), year, lower(section));
-- Roll numbers are unique within a class (branch + year + section); enforced by
-- the API (index only, so a legacy database with duplicate legacy rows still boots).
CREATE INDEX IF NOT EXISTS idx_students_class_roll ON students (lower(branch), year, lower(section), lower(roll_number));

ALTER TABLE exams ADD COLUMN IF NOT EXISTS branch TEXT NOT NULL DEFAULT '';
ALTER TABLE exams ADD COLUMN IF NOT EXISTS year INTEGER;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS section TEXT;
ALTER TABLE exams ALTER COLUMN class_section SET DEFAULT '';
ALTER TABLE exams ADD COLUMN IF NOT EXISTS pass_mark DOUBLE PRECISION;
UPDATE exams e SET pass_mark = COALESCE(
  (SELECT SUM(q.max_marks) FROM exam_questions q WHERE q.exam_id = e.id), 0
) * 0.4 WHERE pass_mark IS NULL;
ALTER TABLE exams ALTER COLUMN pass_mark SET DEFAULT 0;
ALTER TABLE exams ALTER COLUMN pass_mark SET NOT NULL;
CREATE INDEX IF NOT EXISTS idx_exams_class ON exams (lower(branch), year, lower(section));

ALTER TABLE exam_questions ADD COLUMN IF NOT EXISTS question_type TEXT NOT NULL DEFAULT 'essay';
ALTER TABLE exam_questions ADD COLUMN IF NOT EXISTS options TEXT;
ALTER TABLE exam_questions ADD COLUMN IF NOT EXISTS correct_answer TEXT;
ALTER TABLE exam_questions ADD COLUMN IF NOT EXISTS requires_diagram INTEGER NOT NULL DEFAULT 0;
ALTER TABLE exam_questions ADD COLUMN IF NOT EXISTS model_answer TEXT;

ALTER TABLE submission_answers ADD COLUMN IF NOT EXISTS selected_option TEXT;
ALTER TABLE submission_answers ADD COLUMN IF NOT EXISTS diagram_image TEXT;
ALTER TABLE submission_answers ADD COLUMN IF NOT EXISTS diagram_saved_at TEXT;

-- Exiting fullscreen during an exam is a violation, like a tab/app switch.
ALTER TABLE violation_log DROP CONSTRAINT IF EXISTS violation_log_type_check;
ALTER TABLE violation_log ADD CONSTRAINT violation_log_type_check CHECK (type IN ('tab_switch', 'window_blur', 'paste_attempt', 'fullscreen_exit'));
`;

/**
 * One-time data upgrade for databases created before the Branch → Faculty →
 * Year/Section → Students hierarchy existed. Runs only when the old schema is
 * detected (students.year missing before the migrations are applied). Legacy
 * students and exams are placed in year 1 with their old class label as the
 * section, the branch is taken from their faculty/administrator, and each
 * faculty member gets a matching teaching assignment so their existing
 * students stay visible to them.
 */
const LEGACY_BACKFILL = `
UPDATE faculty SET branch = COALESCE((SELECT a.branch FROM admins a WHERE a.id = faculty.created_by_admin_id), '') WHERE branch = '';
UPDATE students SET
  branch = COALESCE((SELECT f.branch FROM faculty f WHERE f.id = students.faculty_id), ''),
  year = 1,
  section = class_section
WHERE year IS NULL;
UPDATE exams SET
  branch = COALESCE((SELECT f.branch FROM faculty f WHERE f.id = exams.faculty_id), ''),
  year = 1,
  section = class_section
WHERE year IS NULL;
INSERT INTO faculty_assignments (faculty_id, branch, year, section, subject, created_at)
SELECT DISTINCT s.faculty_id, s.branch, s.year, s.section, 'General', s.created_at
FROM students s
WHERE s.faculty_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM faculty_assignments a
    WHERE a.faculty_id = s.faculty_id AND lower(a.branch) = lower(s.branch)
      AND a.year = s.year AND lower(a.section) = lower(s.section)
  );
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
 * Boot makes sure the bootstrap administrator account (`admin`) exists. It
 * starts with no password: the first person to sign in as `admin` sets it.
 * Other administrators are registered with their own permanent credentials
 * and remain isolated from the bootstrap account and each other.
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
      // Detect a database built before the branch / year / section hierarchy:
      // its students table has no year column yet.
      const legacySchema = !db.prepare(
        "SELECT 1 AS x FROM information_schema.columns WHERE table_name = 'students' AND column_name = 'year'",
      ).get();
      db.exec(MIGRATIONS);
      if (legacySchema) {
        const hasRows = db.prepare('SELECT 1 AS x FROM students LIMIT 1').get() || db.prepare('SELECT 1 AS x FROM exams LIMIT 1').get();
        if (hasRows) db.exec(LEGACY_BACKFILL);
      }

      // Boot creates the bootstrap administrator only when the admins table is empty.
      const existing = db.prepare('SELECT id FROM admins LIMIT 1').get();
      if (!existing) {
        db.prepare('INSERT INTO admins (username, name, email, college, branch, password_hash, created_at) VALUES (?, ?, NULL, NULL, NULL, NULL, ?)')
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
