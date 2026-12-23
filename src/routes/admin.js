import { classLabel, requireRole, revokeUserSessions } from '../auth.js';
import { json } from '../http.js';
import { bodyOf, HttpError, iso, normCode, reqEmail, reqString, toId } from '../util.js';
import { ensureEmailAvailable } from '../users.js';

/**
 * Administrator API.
 *
 * Administrators are branch-specific: an "IT branch" administrator, a "CSE
 * branch" administrator, and so on. Each administrator has their own username
 * and password and manages only the faculty accounts they created; those
 * faculty belong to the administrator's branch. All queries below are scoped
 * to `ctx.user.id`, so administrators never see or manage each other's faculty.
 */
export function registerAdminRoutes(router, { db, now }) {
  const assignmentsOf = (facultyId) => db.prepare(`
    SELECT id, branch, year, section, subject FROM faculty_assignments
    WHERE faculty_id = ? ORDER BY year, section, subject, id
  `).all(facultyId);

  router.get('/api/admin/dashboard', requireRole('admin'), (ctx) => {
    const adminId = ctx.user.id;
    const faculty = db.prepare(`
      SELECT id, name, email, branch, is_active, created_at FROM faculty
      WHERE created_by_admin_id = ?
      ORDER BY created_at DESC, id DESC
    `).all(adminId);

    // Students are a shared class pool (branch + year + section): a faculty
    // member's students are everyone in the classes they teach.
    const studentCountStmt = db.prepare(`
      SELECT COUNT(DISTINCT s.id) AS c FROM students s
      WHERE lower(s.branch) = lower(?) AND EXISTS (
        SELECT 1 FROM faculty_assignments a
        WHERE a.faculty_id = ? AND lower(a.branch) = lower(s.branch)
          AND a.year = s.year AND lower(a.section) = lower(s.section)
      )
    `);
    const examCountStmt = db.prepare('SELECT COUNT(*) AS c FROM exams WHERE faculty_id = ?');
    const examsStmt = db.prepare(`
      SELECT e.id, e.title, e.subject, e.branch, e.year, e.section, e.class_section, e.status,
             e.start_at, e.end_at, e.duration_minutes, e.violation_threshold, e.results_released_at,
             (SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id) AS question_count,
             (SELECT COUNT(*) FROM exam_submissions s WHERE s.exam_id = e.id) AS submission_count
      FROM exams e WHERE e.faculty_id = ?
      ORDER BY e.start_at DESC, e.id DESC
    `);

    const out = faculty.map((f) => {
      const assignments = assignmentsOf(f.id).map((a) => ({
        id: a.id, branch: a.branch, year: a.year, section: a.section, subject: a.subject,
      }));
      const classLabels = [...new Set(assignments.map((a) => classLabel(a.branch, a.year, a.section)))];
      return {
        id: f.id,
        name: f.name,
        email: f.email,
        branch: f.branch || '',
        is_active: !!f.is_active,
        created_at: f.created_at,
        assignments,
        student_count: studentCountStmt.get(f.branch || '', f.id).c,
        exam_count: examCountStmt.get(f.id).c,
        classes: classLabels,
        exams: examsStmt.all(f.id).map((e) => ({
          id: e.id, title: e.title, subject: e.subject, branch: e.branch || '', year: e.year,
          section: e.section || '', class_section: e.class_section, status: e.status,
          start_at: e.start_at, end_at: e.end_at, duration_minutes: e.duration_minutes,
          violation_threshold: e.violation_threshold,
          question_count: e.question_count, submission_count: e.submission_count,
          results_released: !!e.results_released_at,
        })),
      };
    });

    // Everything in the statistics is limited to this administrator's own faculty.
    const ownedStudents = db.prepare(`
      SELECT COUNT(DISTINCT s.id) AS c FROM students s
      WHERE EXISTS (
        SELECT 1 FROM faculty_assignments a JOIN faculty f ON f.id = a.faculty_id
        WHERE f.created_by_admin_id = ? AND lower(a.branch) = lower(s.branch)
          AND a.year = s.year AND lower(a.section) = lower(s.section)
      )
    `).get(adminId).c;
    const ownedExams = db.prepare(`
      SELECT COUNT(*) AS c FROM exams e JOIN faculty f ON f.id = e.faculty_id WHERE f.created_by_admin_id = ?
    `).get(adminId).c;
    const ownedLive = db.prepare(`
      SELECT COUNT(*) AS c FROM exams e JOIN faculty f ON f.id = e.faculty_id WHERE f.created_by_admin_id = ? AND e.status = 'live'
    `).get(adminId).c;

    const stats = {
      faculty_total: out.length,
      faculty_active: out.filter((f) => f.is_active).length,
      students_total: ownedStudents,
      exams_total: ownedExams,
      live_exams: ownedLive,
    };

    return json(ctx.res, 200, {
      admin: {
        id: adminId, name: ctx.user.name, username: ctx.user.username,
        college: ctx.user.college || '', branch: ctx.user.branch || '',
      },
      stats,
      faculty: out,
      server_now: ctx.now,
    });
  });

  router.post('/api/admin/faculty', requireRole('admin'), (ctx) => {
    const body = bodyOf(ctx);
    const name = reqString(body.name, 'name', 'Full name', { max: 80 });
    const email = reqEmail(body.email);
    ensureEmailAvailable(db, email);

    // A branch-scoped administrator always creates faculty in their own branch.
    // The bootstrap administrator (no branch) chooses the branch for each
    // faculty account; a branch can belong to only one administrator.
    const adminBranch = normCode(ctx.user.branch);
    let branch;
    if (adminBranch) {
      if (body.branch !== undefined && body.branch !== null && String(body.branch).trim() !== ''
        && normCode(body.branch) !== adminBranch) {
        throw new HttpError(400, 'VALIDATION_ERROR', `This administrator only manages the ${adminBranch} branch.`, { field: 'branch' });
      }
      branch = adminBranch;
    } else {
      branch = normCode(body.branch);
      if (!branch) throw new HttpError(400, 'VALIDATION_ERROR', 'Branch is required.', { field: 'branch' });
      if (branch.length > 40) throw new HttpError(400, 'VALIDATION_ERROR', 'Branch must be at most 40 characters.', { field: 'branch' });
      const taken = db.prepare('SELECT id FROM admins WHERE lower(branch) = lower(?) AND id <> ?').get(branch, ctx.user.id);
      if (taken) throw new HttpError(409, 'BRANCH_TAKEN', `The ${branch} branch already belongs to another administrator.`);
    }

    // No password is issued: the faculty member chooses their own password the
    // first time they sign in (password_hash starts NULL).
    const ts = iso(now());
    const res = db.prepare(`
      INSERT INTO faculty (name, email, branch, password_hash, is_active, created_by_admin_id, created_at, updated_at)
      VALUES (?, ?, ?, NULL, 1, ?, ?, ?)
    `).run(name, email, branch, ctx.user.id, ts, ts);

    return json(ctx.res, 201, {
      faculty: { id: Number(res.lastInsertRowid), name, email, branch, is_active: true, created_at: ts },
    });
  });

  router.patch('/api/admin/faculty/:id', requireRole('admin'), (ctx) => {
    const id = toId(ctx.params.id);
    // Only faculty belonging to this administrator's branch can be managed.
    const row = db.prepare('SELECT * FROM faculty WHERE id = ? AND created_by_admin_id = ?').get(id, ctx.user.id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Faculty account not found.');
    const body = bodyOf(ctx);
    if (typeof body.is_active !== 'boolean') throw new HttpError(400, 'VALIDATION_ERROR', 'is_active must be true or false.', { field: 'is_active' });

    const ts = iso(now());
    db.prepare('UPDATE faculty SET is_active = ?, updated_at = ? WHERE id = ?').run(body.is_active ? 1 : 0, ts, id);
    if (!body.is_active) revokeUserSessions(db, 'faculty', id);

    return json(ctx.res, 200, {
      faculty: { id: row.id, name: row.name, email: row.email, branch: row.branch || '', is_active: body.is_active, created_at: row.created_at },
    });
  });
}
