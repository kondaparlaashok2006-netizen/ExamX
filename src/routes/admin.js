import { classLabel, collegeDomain, requireRole, revokeUserSessions } from '../auth.js';
import { generateStudentPassword, hashPassword } from '../crypto.js';
import { json, sendBuffer } from '../http.js';
import { buildCredentialsXlsx } from '../importParsers.js';
import {
  bodyOf, HttpError, iso, reqBranch, reqEmail, reqPassword, reqString, reqYear, toId, tx,
} from '../util.js';
import { ensureEmailAvailable } from '../users.js';

const DOMAIN_RE = /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function adminProfile(ctx) {
  const row = ctx.db.prepare('SELECT id, name, username, email, college, college_domain FROM admins WHERE id = ?').get(ctx.user.id);
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    email: row.email || '',
    college: row.college || '',
    college_domain: row.college_domain || '',
    email_domain: collegeDomain(ctx.db, ctx.user.id),
  };
}

function publicFaculty(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    username: row.username || '',
    branch: row.branch || '',
    is_active: !!row.is_active,
    created_at: row.created_at,
    updated_at: row.updated_at || row.created_at,
  };
}

function publicStudent(row) {
  return {
    id: row.id,
    name: row.name,
    roll_number: row.roll_number,
    username: row.roll_number,
    email: row.email,
    branch: row.branch || '',
    year: row.year,
    section: row.section || '',
    class_section: row.class_section,
    is_active: !!row.is_active,
    faculty_name: row.faculty_name || '',
    created_at: row.created_at,
  };
}

function credentialOut(row, password) {
  return {
    id: row.id, name: row.name, roll_number: row.roll_number, username: row.roll_number,
    branch: row.branch || '', year: row.year, email: row.email, password,
    class_section: row.class_section,
  };
}

function collegeStudents(db, adminId) {
  return db.prepare(`
    SELECT s.id, s.name, s.roll_number, s.email, s.branch, s.year, s.section, s.class_section,
           s.is_active, s.created_at, f.name AS faculty_name
    FROM students s
    LEFT JOIN faculty f ON f.id = s.faculty_id
    WHERE s.created_by_admin_id = ?
    ORDER BY LOWER(s.branch), s.year, LOWER(s.name), LOWER(s.roll_number)
  `).all(adminId);
}

/**
 * Administrator API.
 *
 * Every administrator owns one college workspace. The administrator manages
 * every faculty account, student account, test and report inside their own
 * college only — faculty, students and exams all carry `created_by_admin_id`,
 * and every query below is scoped to `ctx.user.id`. Administrators never see
 * each other's data.
 */
export function registerAdminRoutes(router, { db, now }) {
  /* ---------------------------------------------------------------- dashboard */

  router.get('/api/admin/dashboard', requireRole('admin'), (ctx) => {
    const adminId = ctx.user.id;
    const studentCountStmt = db.prepare('SELECT COUNT(*) AS c FROM students WHERE lower(branch) = lower(?) AND created_by_admin_id = ?');
    const examCountStmt = db.prepare('SELECT COUNT(*) AS c FROM exams WHERE faculty_id = ? AND created_by_admin_id = ?');
    const examsStmt = db.prepare(`
      SELECT e.id, e.title, e.subject, e.branch, e.year, e.section, e.class_section, e.status,
             e.start_at, e.end_at, e.duration_minutes, e.violation_threshold, e.results_released_at,
             e.pass_mark, e.published_at, e.closed_at,
             (SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id) AS question_count,
             (SELECT COUNT(*) FROM exam_submissions s WHERE s.exam_id = e.id) AS submission_count
      FROM exams e WHERE e.faculty_id = ? AND e.created_by_admin_id = ?
      ORDER BY e.start_at DESC, e.id DESC
    `);

    const facultyRows = db.prepare(`
      SELECT id, name, email, username, branch, is_active, created_at, updated_at FROM faculty
      WHERE created_by_admin_id = ?
      ORDER BY LOWER(branch), LOWER(name), id
    `).all(adminId);

    const faculty = facultyRows.map((f) => ({
      ...publicFaculty(f),
      student_count: f.branch ? studentCountStmt.get(f.branch, adminId).c : 0,
      exam_count: examCountStmt.get(f.id, adminId).c,
      exams: examsStmt.all(f.id, adminId).map((e) => ({
        id: e.id, title: e.title, subject: e.subject, branch: e.branch || '', year: e.year,
        section: e.section || '', class_section: e.class_section, status: e.status,
        start_at: e.start_at, end_at: e.end_at, duration_minutes: e.duration_minutes,
        violation_threshold: e.violation_threshold,
        pass_mark: e.pass_mark,
        question_count: e.question_count, submission_count: e.submission_count,
        results_released: !!e.results_released_at,
        published_at: e.published_at || null,
        closed_at: e.closed_at || null,
      })),
    }));

    const students = collegeStudents(db, adminId).map(publicStudent);

    const branchMap = new Map();
    const ensureBranch = (b) => {
      const key = String(b || '').trim();
      if (!key) return null;
      const lower = key.toLowerCase();
      if (!branchMap.has(lower)) branchMap.set(lower, { branch: key, faculty_count: 0, student_count: 0, test_count: 0 });
      return branchMap.get(lower);
    };
    for (const f of faculty) { const b = ensureBranch(f.branch); if (b) b.faculty_count += 1; }
    for (const s of students) { const b = ensureBranch(s.branch); if (b) b.student_count += 1; }
    for (const row of db.prepare('SELECT DISTINCT branch FROM exams WHERE created_by_admin_id = ?').all(adminId)) {
      const b = ensureBranch(row.branch); if (b) b.test_count += 1;
    }
    const branches = [...branchMap.values()].sort((a, b) => a.branch.localeCompare(b.branch));

    const stats = {
      faculty_total: faculty.length,
      faculty_active: faculty.filter((f) => f.is_active).length,
      students_total: db.prepare('SELECT COUNT(*) AS c FROM students WHERE created_by_admin_id = ?').get(adminId).c,
      active_students: db.prepare('SELECT COUNT(*) AS c FROM students WHERE created_by_admin_id = ? AND is_active = 1').get(adminId).c,
      exams_total: db.prepare('SELECT COUNT(*) AS c FROM exams WHERE created_by_admin_id = ?').get(adminId).c,
      live_exams: db.prepare("SELECT COUNT(*) AS c FROM exams WHERE created_by_admin_id = ? AND status = 'live'").get(adminId).c,
      branch_count: branches.length,
    };

    return json(ctx.res, 200, {
      admin: adminProfile(ctx),
      stats,
      branches,
      faculty,
      students,
      server_now: ctx.now,
    });
  });

  router.get('/api/admin/students', requireRole('admin'), (ctx) => {
    return json(ctx.res, 200, {
      students: collegeStudents(db, ctx.user.id).map(publicStudent),
      server_now: ctx.now,
    });
  });

  /* ----------------------------------------------------------------- settings */

  /** College name and the email domain used for generated student emails. */
  router.patch('/api/admin/settings', requireRole('admin'), (ctx) => {
    const body = bodyOf(ctx);
    const row = adminProfile(ctx);
    let college = row.college;
    let domain = row.college_domain;
    if (body.college !== undefined) college = reqString(body.college, 'college', 'College name', { max: 120 });
    if (body.college_domain !== undefined) {
      const raw = typeof body.college_domain === 'string' ? body.college_domain.trim().toLowerCase().replace(/^@/, '') : '';
      if (raw && !DOMAIN_RE.test(raw)) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Enter a valid email domain such as college.edu (no @ or spaces).', { field: 'college_domain' });
      }
      domain = raw;
    }
    db.prepare('UPDATE admins SET college = ?, college_domain = ? WHERE id = ?').run(college, domain || null, ctx.user.id);
    return json(ctx.res, 200, { ok: true, admin: adminProfile(ctx) });
  });

  /* ------------------------------------------------------------------ faculty */

  router.post('/api/admin/faculty', requireRole('admin'), (ctx) => {
    const body = bodyOf(ctx);
    const name = reqString(body.name, 'name', 'Full name', { max: 80 });
    const email = reqEmail(body.email);
    const username = reqString(body.username, 'username', 'Username', { min: 3, max: 40 });
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/.test(username)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Username must be 3–40 characters: letters, digits, dots, dashes or underscores, starting with a letter or digit.', { field: 'username' });
    }
    const password = reqPassword(body.password);
    const branch = reqBranch(body.branch);
    ensureEmailAvailable(db, email);
    if (db.prepare('SELECT id FROM faculty WHERE lower(username) = lower(?)').get(username)) {
      throw new HttpError(409, 'USERNAME_TAKEN', 'That faculty username is already taken.', { field: 'username' });
    }

    const ts = iso(now());
    const res = db.prepare(`
      INSERT INTO faculty (name, email, username, branch, password_hash, password_set_at, is_active, created_by_admin_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(name, email, username, branch, hashPassword(password), ts, ctx.user.id, ts, ts);

    return json(ctx.res, 201, {
      faculty: {
        id: Number(res.lastInsertRowid), name, email, username, branch, is_active: true,
        created_at: ts, updated_at: ts, student_count: 0, exam_count: 0,
      },
    });
  });

  /** Edit a faculty account: name, email, branch and/or active status. */
  router.patch('/api/admin/faculty/:id', requireRole('admin'), (ctx) => {
    const id = toId(ctx.params.id);
    const row = db.prepare('SELECT * FROM faculty WHERE id = ? AND created_by_admin_id = ?').get(id, ctx.user.id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Faculty account not found.');
    const body = bodyOf(ctx);

    const nextName = body.name !== undefined ? reqString(body.name, 'name', 'Full name', { max: 80 }) : row.name;
    const nextEmail = body.email !== undefined ? reqEmail(body.email) : row.email;
    if (nextEmail.toLowerCase() !== String(row.email).toLowerCase()) {
      ensureEmailAvailable(db, nextEmail, { exceptTable: 'faculty', exceptId: row.id });
    }
    const nextUsername = body.username !== undefined ? reqString(body.username, 'username', 'Username', { min: 3, max: 40 }) : (row.username || '');
    if (nextUsername && !/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/.test(nextUsername)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Username must be 3–40 characters: letters, digits, dots, dashes or underscores, starting with a letter or digit.', { field: 'username' });
    }
    if (nextUsername && nextUsername.toLowerCase() !== String(row.username || '').toLowerCase()
      && db.prepare('SELECT id FROM faculty WHERE lower(username) = lower(?) AND id <> ?').get(nextUsername, id)) {
      throw new HttpError(409, 'USERNAME_TAKEN', 'That faculty username is already taken.', { field: 'username' });
    }
    const nextBranch = body.branch !== undefined ? reqBranch(body.branch) : (row.branch || '');
    const password = body.password !== undefined ? reqPassword(body.password) : null;
    let nextActive = row.is_active;
    if (body.is_active !== undefined) {
      if (typeof body.is_active !== 'boolean') {
        throw new HttpError(400, 'VALIDATION_ERROR', 'is_active must be true or false.', { field: 'is_active' });
      }
      nextActive = body.is_active ? 1 : 0;
    }

    const ts = iso(now());
    db.prepare(`
      UPDATE faculty SET name = ?, email = ?, username = ?, branch = ?, password_hash = COALESCE(?, password_hash),
        password_set_at = COALESCE(?, password_set_at),
        is_active = ?, updated_at = ? WHERE id = ? AND created_by_admin_id = ?
    `).run(nextName, nextEmail, nextUsername || null, nextBranch, password ? hashPassword(password) : null,
      password ? ts : null, nextActive, ts, id, ctx.user.id);
    if (!nextActive && row.is_active) revokeUserSessions(db, 'faculty', id);
    if (password) revokeUserSessions(db, 'faculty', id);

    const fresh = db.prepare('SELECT * FROM faculty WHERE id = ?').get(id);
    const sc = nextBranch ? db.prepare('SELECT COUNT(*) AS c FROM students WHERE lower(branch) = lower(?) AND created_by_admin_id = ?').get(nextBranch, ctx.user.id).c : 0;
    return json(ctx.res, 200, {
      faculty: {
        ...publicFaculty(fresh),
        student_count: sc,
        exam_count: db.prepare('SELECT COUNT(*) AS c FROM exams WHERE faculty_id = ? AND created_by_admin_id = ?').get(id, ctx.user.id).c,
      },
    });
  });

  /** Remove a faculty account and the exams it created (student accounts stay in their branch). */
  router.delete('/api/admin/faculty/:id', requireRole('admin'), (ctx) => {
    const id = toId(ctx.params.id);
    const adminId = ctx.user.id;
    const row = db.prepare('SELECT * FROM faculty WHERE id = ? AND created_by_admin_id = ?').get(id, adminId);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Faculty account not found.');
    tx(db, () => {
      db.prepare('UPDATE students SET faculty_id = NULL WHERE faculty_id = ? AND created_by_admin_id = ?').run(id, adminId);
      db.prepare('DELETE FROM exams WHERE faculty_id = ? AND created_by_admin_id = ?').run(id, adminId);
      db.prepare('DELETE FROM faculty WHERE id = ? AND created_by_admin_id = ?').run(id, adminId);
    });
    revokeUserSessions(db, 'faculty', id);
    return json(ctx.res, 200, { ok: true, removed: { id: row.id, name: row.name, email: row.email } });
  });

  /* ----------------------------------------------------------------- students */

  /** Edit a student. Only an administrator may change a student's branch. */
  router.patch('/api/admin/students/:id', requireRole('admin'), (ctx) => {
    const id = toId(ctx.params.id);
    const adminId = ctx.user.id;
    const row = db.prepare('SELECT * FROM students WHERE id = ? AND created_by_admin_id = ?').get(id, adminId);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Student not found.');
    const body = bodyOf(ctx);

    const nextName = body.name !== undefined ? reqString(body.name, 'name', 'Student name', { max: 80 }) : row.name;
    const nextYear = body.year !== undefined ? reqYear(body.year, 'year', 'Year') : row.year;
    const nextBranch = body.branch !== undefined ? reqBranch(body.branch) : (row.branch || '');
    let nextEmail = row.email;
    if (body.email !== undefined) {
      nextEmail = reqEmail(body.email, 'email', 'Student email');
      if (nextEmail.toLowerCase() !== String(row.email).toLowerCase()) {
        ensureEmailAvailable(db, nextEmail, { exceptTable: 'students', exceptId: id });
      }
    }
    let nextActive = row.is_active;
    if (body.is_active !== undefined) {
      if (typeof body.is_active !== 'boolean') {
        throw new HttpError(400, 'VALIDATION_ERROR', 'is_active must be true or false.', { field: 'is_active' });
      }
      nextActive = body.is_active ? 1 : 0;
    }

    db.prepare(`
      UPDATE students SET name = ?, email = ?, branch = ?, year = ?, section = '', class_section = ?, is_active = ?, updated_at = ?
      WHERE id = ? AND created_by_admin_id = ?
    `).run(nextName, nextEmail, nextBranch, nextYear, classLabel(nextBranch, nextYear, ''), nextActive, iso(now()), id, adminId);
    if (!nextActive && row.is_active) revokeUserSessions(db, 'student', id);

    const fresh = db.prepare(`
      SELECT s.*, f.name AS faculty_name FROM students s LEFT JOIN faculty f ON f.id = s.faculty_id WHERE s.id = ?
    `).get(id);
    return json(ctx.res, 200, { student: publicStudent(fresh) });
  });

  /**
   * Reset passwords for one or more students of the administrator's college.
   * By default each student gets a new unique random password; an optional
   * common password may be supplied. Only hashes are stored, and the plain
   * passwords are returned once for download.
   */
  router.post('/api/admin/students/reset-password', requireRole('admin'), (ctx) => {
    const adminId = ctx.user.id;
    const body = bodyOf(ctx);
    if (!Array.isArray(body.student_ids) || body.student_ids.length === 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Select at least one student to reset.', { field: 'student_ids' });
    }
    if (body.student_ids.length > 1000) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Reset passwords for at most 1,000 students at a time.', { field: 'student_ids' });
    }
    const common = body.password !== undefined && body.password !== null && body.password !== ''
      ? reqPassword(body.password, 'password', 'Password') : null;
    const seen = new Set();
    const rows = [];
    for (const raw of body.student_ids) {
      const id = Number(raw);
      if (!Number.isInteger(id) || id <= 0) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'One of the selected students is invalid.', { field: 'student_ids' });
      }
      if (seen.has(id)) continue;
      seen.add(id);
      const row = db.prepare('SELECT * FROM students WHERE id = ? AND created_by_admin_id = ?').get(id, adminId);
      if (!row) throw new HttpError(404, 'NOT_FOUND', 'Student not found.');
      rows.push(row);
    }
    const ts = iso(now());
    const credentials = [];
    tx(db, () => {
      const upd = db.prepare('UPDATE students SET password_hash = ?, password_set_at = ?, updated_at = ? WHERE id = ? AND created_by_admin_id = ?');
      for (const row of rows) {
        const password = common || generateStudentPassword();
        upd.run(hashPassword(password), ts, ts, row.id, adminId);
        revokeUserSessions(db, 'student', row.id);
        credentials.push(credentialOut(row, password));
      }
    });
    return json(ctx.res, 200, { count: credentials.length, credentials });
  });

  /** Download an Excel file of student credentials (plain passwords are held only in the browser). */
  router.post('/api/admin/students/credentials.xlsx', requireRole('admin'), (ctx) => {
    const body = bodyOf(ctx);
    const rows = Array.isArray(body.students) ? body.students : [];
    if (!rows.length || rows.length > 5000) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'No credentials to download.', { field: 'students' });
    }
    const clean = rows.map((r) => ({
      name: String(r && r.name ? r.name : '').slice(0, 120),
      roll_number: String(r && r.roll_number ? r.roll_number : '').slice(0, 60),
      branch: String(r && r.branch ? r.branch : '').slice(0, 60),
      year: r && r.year !== undefined && r.year !== null ? String(r.year).slice(0, 4) : '',
      email: String(r && r.email ? r.email : '').slice(0, 254),
      username: String(r && r.username ? r.username : (r && r.roll_number) || '').slice(0, 60),
      password: String(r && r.password ? r.password : '').slice(0, 128),
    }));
    return sendBuffer(ctx.res, 200, buildCredentialsXlsx(clean),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'student-credentials.xlsx');
  });
}
