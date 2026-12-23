#!/usr/bin/env node
/**
 * Seed one sample college for showing ExamX — a demo administrator, a faculty
 * member, two students and one live essay exam — all ready to sign in.
 *
 *   npm run seed:demo
 *   npm run seed:demo -- --db /path/to/pgdata        (or a postgres:// URL)
 *
 * The database is read from --db, then DATABASE_URL, then ./data/pgdata, so the
 * same command seeds a local database or a hosted one (for example the Neon
 * database behind a Vercel deployment).
 *
 * Safe to re-run: anything that already exists is left untouched. Passwords
 * below are DEMO credentials meant for showing the product — do not reuse them
 * for real accounts.
 */
import { pathToFileURL } from 'node:url';
import { openDb } from '../src/db.js';
import { hashPassword } from '../src/crypto.js';

export const DEMO = {
  college: 'Sunrise Institute of Technology',
  admin: { username: 'admin1', name: 'Sunita Rao', password: 'Admin1@ExamX' },
  faculty: { name: 'Dr. Meera Krishnan', email: 'meera.krishnan@sunrise.edu', password: 'Faculty1@ExamX' },
  students: [
    { name: 'Aarav Sharma', roll_number: 'CS23-014', email: 'aarav.sharma@sunrise.edu', password: 'Student1@ExamX' },
    { name: 'Sita Reddy', roll_number: 'CS23-015', email: 'sita.reddy@sunrise.edu', password: 'Student2@ExamX' },
  ],
  section: 'CS-301',
  exam: {
    title: 'CS301 · Midterm Essay',
    subject: 'Computer Science',
    duration_minutes: 45,
    violation_threshold: 3,
    questions: [
      { question_text: 'Explain the CAP theorem and illustrate it with a real-world distributed system.', max_marks: 10 },
      { question_text: 'Compare SQL and NoSQL databases and recommend one for a banking ledger, justifying your choice.', max_marks: 15 },
    ],
  },
};

function usage() {
  console.log(`Usage: npm run seed:demo -- [options]

Options:
  --db <path|url>       Local data directory or postgres:// URL (default: DATABASE_URL or data/pgdata)
  --help                Show this help

Creates (when missing):
  Administrator  ${DEMO.admin.username}
  Faculty        ${DEMO.faculty.email}
  Students       ${DEMO.students.map((s) => s.email).join(', ')}
  Exam           ${DEMO.exam.title} (live, ${DEMO.section})`);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { out.help = true; continue; }
    if (arg === '--db') {
      const value = argv[i + 1];
      if (value === undefined || value === '') { console.error('Missing value for --db.'); process.exit(1); }
      out.db = value;
      i += 1;
    } else {
      console.error(`Unknown argument: ${arg}\n`);
      usage();
      process.exit(1);
    }
  }
  return out;
}

export function seedDemo(db, nowMs = Date.now()) {
  const ts = new Date(nowMs).toISOString();
  const created = { admin: false, faculty: false, students: 0, exam: false };
  const skipped = [];

  /* ------------------------------------------------------------- administrator */
  let admin = db.prepare('SELECT * FROM admins WHERE lower(username) = ?').get(DEMO.admin.username);
  if (admin) {
    if (!admin.password_hash) {
      // An administrator created earlier with `admin:create` has no password yet: give the demo one.
      db.prepare('UPDATE admins SET password_hash = ?, password_set_at = ? WHERE id = ?')
        .run(hashPassword(DEMO.admin.password), ts, admin.id);
      created.admin = true;
    } else {
      skipped.push(`administrator ${DEMO.admin.username} already exists`);
    }
  } else {
    const res = db.prepare(`
      INSERT INTO admins (username, name, email, college, password_hash, password_set_at, created_at)
      VALUES (?, ?, NULL, ?, ?, ?, ?)
    `).run(DEMO.admin.username, DEMO.admin.name, DEMO.college, hashPassword(DEMO.admin.password), ts, ts);
    admin = { id: Number(res.lastInsertRowid) };
    created.admin = true;
  }

  /* -------------------------------------------------------------------- faculty */
  let faculty = db.prepare('SELECT * FROM faculty WHERE lower(email) = ?').get(DEMO.faculty.email);
  if (faculty) {
    if (faculty.created_by_admin_id !== admin.id) {
      throw new Error(`The faculty email ${DEMO.faculty.email} already belongs to another administrator's college.`);
    }
    skipped.push(`faculty ${DEMO.faculty.email} already exists`);
  } else {
    const res = db.prepare(`
      INSERT INTO faculty (name, email, password_hash, password_set_at, is_active, created_by_admin_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?)
    `).run(DEMO.faculty.name, DEMO.faculty.email, hashPassword(DEMO.faculty.password), ts, admin.id, ts, ts);
    faculty = { id: Number(res.lastInsertRowid) };
    created.faculty = true;
  }

  /* ------------------------------------------------------------------- students */
  for (const student of DEMO.students) {
    const existing = db.prepare('SELECT * FROM students WHERE lower(email) = ?').get(student.email);
    if (existing) {
      if (existing.faculty_id !== faculty.id) {
        throw new Error(`The student email ${student.email} already belongs to another faculty member's class.`);
      }
      skipped.push(`student ${student.email} already exists`);
      continue;
    }
    db.prepare(`
      INSERT INTO students (faculty_id, name, roll_number, email, password_hash, password_set_at, class_section, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(faculty.id, student.name, student.roll_number, student.email, hashPassword(student.password), ts, DEMO.section, ts, ts);
    created.students += 1;
  }

  /* ----------------------------------------------------------------------- exam */
  const existingExam = db.prepare('SELECT id FROM exams WHERE faculty_id = ? AND title = ?').get(faculty.id, DEMO.exam.title);
  if (existingExam) {
    skipped.push(`exam “${DEMO.exam.title}” already exists`);
  } else {
    const startAt = new Date(nowMs - 5 * 60 * 1000).toISOString();
    const endAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
    const res = db.prepare(`
      INSERT INTO exams (faculty_id, title, subject, class_section, start_at, end_at, duration_minutes, violation_threshold, status, published_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, ?, ?)
    `).run(faculty.id, DEMO.exam.title, DEMO.exam.subject, DEMO.section, startAt, endAt,
      DEMO.exam.duration_minutes, DEMO.exam.violation_threshold, ts, ts, ts);
    const examId = Number(res.lastInsertRowid);
    const ins = db.prepare('INSERT INTO exam_questions (exam_id, position, question_text, max_marks) VALUES (?, ?, ?, ?)');
    DEMO.exam.questions.forEach((q, i) => ins.run(examId, i + 1, q.question_text, q.max_marks));
    created.exam = true;
  }

  return { created, skipped };
}

const invokedDirectly = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) {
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
    const { created, skipped } = seedDemo(db);
    const c = [];
    if (created.admin) c.push(`administrator ${DEMO.admin.username}`);
    if (created.faculty) c.push(`faculty ${DEMO.faculty.email}`);
    if (created.students) c.push(`${created.students} student${created.students === 1 ? '' : 's'}`);
    if (created.exam) c.push(`live exam “${DEMO.exam.title}”`);

    console.log('');
    console.log(c.length ? `Sample college ready — created ${c.join(', ')}.` : 'Sample college was already seeded — nothing changed.');
    for (const s of skipped) console.log(`  • already there: ${s}`);
    console.log('');
    console.log(`College: ${DEMO.college}`);
    console.log('Sign-in details (demo credentials — for showing ExamX only):');
    console.log(`  Administrator  /admin/login     username ${DEMO.admin.username}  ·  password ${DEMO.admin.password}`);
    console.log(`  Faculty        /faculty/login   ${DEMO.faculty.email}  ·  password ${DEMO.faculty.password}`);
    for (const s of DEMO.students) {
      console.log(`  Student        /student/login   ${s.email} (or ${s.roll_number})  ·  password ${s.password}`);
    }
    console.log(`  Exam           ${DEMO.exam.title} — live for ${DEMO.section}, ${DEMO.exam.duration_minutes} min, violation limit ${DEMO.exam.violation_threshold}`);
    console.log('');
  } catch (err) {
    console.error(`Seeding failed: ${err.message}`);
    process.exitCode = 1;
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}
