#!/usr/bin/env node
/**
 * Seed one sample college for showing ExamX — one college administrator (admin1),
 * two faculty members in the CSE branch, two students in CSE 2nd Year, and one
 * live exam with essay and multiple-choice questions — all ready to sign in.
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
import { classLabel } from '../src/auth.js';
import { openDb } from '../src/db.js';
import { hashPassword } from '../src/crypto.js';

export const DEMO = {
  college: 'Sunrise Institute of Technology',
  collegeDomain: 'sunrise.edu',
  branch: 'CSE',
  year: 2,
  section: '',
  admin: { username: 'admin1', name: 'Sunita Rao', password: 'Admin1@ExamX' },
  faculty: [
    {
      name: 'Dr. Meera Krishnan', email: 'meera.krishnan@sunrise.edu', password: 'Faculty1@ExamX',
      subject: 'Computer Science',
    },
    {
      name: 'Dr. Rajesh Verma', email: 'rajesh.verma@sunrise.edu', password: 'Faculty2@ExamX',
      subject: 'Data Structures',
    },
  ],
  students: [
    { name: 'Aarav Sharma', roll_number: 'CS23-014', email: 'aarav.sharma@sunrise.edu', password: 'Student1@ExamX' },
    { name: 'Sita Reddy', roll_number: 'CS23-015', email: 'sita.reddy@sunrise.edu', password: 'Student2@ExamX' },
  ],
  exam: {
    title: 'CS301 · Midterm Essay',
    subject: 'Computer Science',
    duration_minutes: 45,
    violation_threshold: 3,
    questions: [
      {
        question_text: 'Explain the CAP theorem and illustrate it with a real-world distributed system.',
        max_marks: 10,
        requires_diagram: true,
        model_answer: 'The CAP theorem states that a distributed data store can guarantee only two of three properties: consistency, availability and partition tolerance. When a network partition occurs a system must choose between consistency and availability. For example a banking ledger chooses consistency (CP), while a social feed may choose availability (AP).',
      },
      { question_text: 'Compare SQL and NoSQL databases and recommend one for a banking ledger, justifying your choice.', max_marks: 15 },
      {
        question_text: 'Which layer of the OSI model does TCP operate at?',
        question_type: 'mcq',
        options: ['Application', 'Transport', 'Network', 'Data Link'],
        correct_answer: 'B',
        max_marks: 2,
      },
    ],
  },
};

function usage() {
  console.log(`Usage: npm run seed:demo -- [options]

Options:
  --db <path|url>       Local data directory or postgres:// URL (default: DATABASE_URL or data/pgdata)
  --help                Show this help

Creates (when missing):
  Administrator  ${DEMO.admin.username}  (${DEMO.college}, single administrator)
  Faculty        ${DEMO.faculty.map((f) => `${f.email} (${f.subject})`).join(', ')}
  Class          ${classLabel(DEMO.branch, DEMO.year, DEMO.section)}
  Students       ${DEMO.students.map((s) => s.email).join(', ')}
  Exam           ${DEMO.exam.title} (live, ${DEMO.exam.subject})`);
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
  const created = { admin: false, faculty: 0, students: 0, exam: false };
  const skipped = [];
  const classText = classLabel(DEMO.branch, DEMO.year, DEMO.section);

  /* ------------------------------------------------------------- administrator */
  // Administrators own separate college workspaces. Find or create the demo
  // administrator: on a fresh database the passwordless bootstrap "admin" is
  // upgraded into admin1; on a database with other administrators, admin1 is
  // created as its own separate demo college without touching them.
  let admin = db.prepare('SELECT * FROM admins WHERE lower(username) = ?').get(DEMO.admin.username);
  if (!admin) {
    const claimable = db.prepare('SELECT * FROM admins WHERE password_hash IS NULL ORDER BY id LIMIT 1').get();
    if (claimable) {
      db.prepare(`
        UPDATE admins SET username = ?, name = ?, college = ?, college_domain = ?, branch = NULL,
          password_hash = ?, password_set_at = ? WHERE id = ?
      `).run(DEMO.admin.username, DEMO.admin.name, DEMO.college, DEMO.collegeDomain,
        hashPassword(DEMO.admin.password), ts, claimable.id);
      admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(claimable.id);
      created.admin = true;
    } else {
      const res = db.prepare(`
        INSERT INTO admins (username, name, email, college, college_domain, branch, password_hash, password_set_at, created_at)
        VALUES (?, ?, NULL, ?, ?, NULL, ?, ?, ?)
      `).run(DEMO.admin.username, DEMO.admin.name, DEMO.college, DEMO.collegeDomain, hashPassword(DEMO.admin.password), ts, ts);
      admin = { id: Number(res.lastInsertRowid) };
      created.admin = true;
    }
  } else {
    if (!admin.password_hash) {
      db.prepare('UPDATE admins SET password_hash = ?, password_set_at = ? WHERE id = ?')
        .run(hashPassword(DEMO.admin.password), ts, admin.id);
      created.admin = true;
    } else {
      skipped.push(`administrator ${DEMO.admin.username} already exists`);
    }
    db.prepare(`
      UPDATE admins SET college = COALESCE(NULLIF(college, ''), ?),
        college_domain = COALESCE(NULLIF(college_domain, ''), ?), branch = NULL WHERE id = ?
    `).run(DEMO.college, DEMO.collegeDomain, admin.id);
  }

  /* -------------------------------------------------------------------- faculty */
  const facultyRows = [];
  for (const f of DEMO.faculty) {
    let faculty = db.prepare('SELECT * FROM faculty WHERE lower(email) = ?').get(f.email);
    if (faculty) {
      if (faculty.created_by_admin_id !== admin.id) {
        throw new Error(`The faculty email ${f.email} already belongs to another administrator's branch.`);
      }
      if (!faculty.branch) db.prepare('UPDATE faculty SET branch = ? WHERE id = ?').run(DEMO.branch, faculty.id);
      skipped.push(`faculty ${f.email} already exists`);
    } else {
      const res = db.prepare(`
        INSERT INTO faculty (name, email, branch, password_hash, password_set_at, is_active, created_by_admin_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(f.name, f.email, DEMO.branch, hashPassword(f.password), ts, admin.id, ts, ts);
      faculty = { id: Number(res.lastInsertRowid) };
      created.faculty += 1;
    }
    // Branch-wide access replaces the old per-class teaching assignments; remove
    // any legacy assignment rows for the demo faculty.
    db.prepare('DELETE FROM faculty_assignments WHERE faculty_id = ?').run(faculty.id);
    facultyRows.push(faculty);
  }
  const examFaculty = facultyRows[0];

  /* ------------------------------------------------------------------- students */
  for (const student of DEMO.students) {
    const existing = db.prepare('SELECT * FROM students WHERE lower(email) = ?').get(student.email);
    if (existing) {
      // Upgrade demo rows seeded before branches/year/section or college ownership existed.
      if (existing.year !== DEMO.year || existing.branch !== DEMO.branch || (existing.section || '') !== DEMO.section
        || existing.created_by_admin_id !== admin.id) {
        db.prepare(`UPDATE students SET branch = ?, year = ?, section = ?, class_section = ?,
          created_by_admin_id = COALESCE(created_by_admin_id, ?), updated_at = ? WHERE id = ?`)
          .run(DEMO.branch, DEMO.year, DEMO.section, classText, admin.id, ts, existing.id);
      }
      skipped.push(`student ${student.email} already exists`);
      continue;
    }
    db.prepare(`
      INSERT INTO students (faculty_id, name, roll_number, email, password_hash, password_set_at,
                            branch, year, section, class_section, is_active, created_by_admin_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(examFaculty.id, student.name, student.roll_number, student.email, hashPassword(student.password), ts,
      DEMO.branch, DEMO.year, DEMO.section, classText, admin.id, ts, ts);
    created.students += 1;
  }

  /* ----------------------------------------------------------------------- exam */
  const existingExam = db.prepare('SELECT * FROM exams WHERE faculty_id = ? AND title = ?').get(examFaculty.id, DEMO.exam.title);
  if (existingExam) {
    if (existingExam.branch !== DEMO.branch || existingExam.year !== DEMO.year || (existingExam.section || '') !== DEMO.section) {
      db.prepare('UPDATE exams SET branch = ?, year = ?, section = ?, class_section = ?, subject = ?, updated_at = ? WHERE id = ?')
        .run(DEMO.branch, DEMO.year, DEMO.section, classText, DEMO.exam.subject, ts, existingExam.id);
    }
    // Upgrade demo questions seeded before diagram photos / model answers existed.
    const upQ = db.prepare(`
      UPDATE exam_questions
      SET model_answer = COALESCE(NULLIF(model_answer, ''), ?),
          requires_diagram = CASE WHEN requires_diagram = 1 OR ? = 1 THEN 1 ELSE 0 END
      WHERE exam_id = ? AND position = ? AND question_text = ?
    `);
    DEMO.exam.questions.forEach((q, i) => upQ.run(q.model_answer || null, q.requires_diagram ? 1 : 0, existingExam.id, i + 1, q.question_text));
    skipped.push(`exam “${DEMO.exam.title}” already exists`);
  } else {
    const startAt = new Date(nowMs - 5 * 60 * 1000).toISOString();
    const endAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
    const res = db.prepare(`
      INSERT INTO exams (faculty_id, created_by_admin_id, title, subject, branch, year, section, class_section,
                         start_at, end_at, duration_minutes, violation_threshold, status, published_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, ?, ?)
    `).run(examFaculty.id, admin.id, DEMO.exam.title, DEMO.exam.subject, DEMO.branch, DEMO.year, DEMO.section, classText,
      startAt, endAt, DEMO.exam.duration_minutes, DEMO.exam.violation_threshold, startAt, ts, ts);
    const examId = Number(res.lastInsertRowid);
    const ins = db.prepare(`
      INSERT INTO exam_questions
        (exam_id, position, question_text, question_type, options, correct_answer, max_marks, requires_diagram, model_answer)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    DEMO.exam.questions.forEach((q, i) => ins.run(
      examId, i + 1, q.question_text, q.question_type || 'essay',
      q.options ? JSON.stringify(q.options) : null, q.correct_answer || null,
      q.max_marks, q.requires_diagram ? 1 : 0, q.model_answer || null,
    ));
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
    if (created.faculty) c.push(`${created.faculty} faculty`);
    if (created.students) c.push(`${created.students} student${created.students === 1 ? '' : 's'}`);
    if (created.exam) c.push(`live exam “${DEMO.exam.title}”`);

    console.log('');
    console.log(c.length ? `Sample college ready — created ${c.join(', ')}.` : 'Sample college was already seeded — nothing changed.');
    for (const s of skipped) console.log(`  • already there: ${s}`);
    console.log('');
    console.log(`College: ${DEMO.college}`);
    console.log(`Branch:  ${DEMO.branch}   ·   Students: ${classLabel(DEMO.branch, DEMO.year, DEMO.section)}`);
    console.log('Sign-in details (demo credentials — for showing ExamX only):');
    console.log(`  Administrator  /admin/login     username ${DEMO.admin.username}  ·  password ${DEMO.admin.password}  (college administrator)`);
    for (const f of DEMO.faculty) {
      console.log(`  Faculty        /faculty/login   ${f.email}  ·  password ${f.password}  (teaches ${f.subject})`);
    }
    for (const s of DEMO.students) {
      console.log(`  Student        /student/login   ${s.email} (or ${s.roll_number})  ·  password ${s.password}`);
    }
    console.log(`  Exam           ${DEMO.exam.title} — live for ${classLabel(DEMO.branch, DEMO.year, DEMO.section)}, ${DEMO.exam.duration_minutes} min, violation limit ${DEMO.exam.violation_threshold}`);
    console.log('');
  } catch (err) {
    console.error(`Seeding failed: ${err.message}`);
    process.exitCode = 1;
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}
