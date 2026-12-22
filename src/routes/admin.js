import { requireRole, revokeUserSessions } from '../auth.js';
import { json } from '../http.js';
import { bodyOf, HttpError, iso, reqEmail, reqString, toId } from '../util.js';
import { ensureEmailAvailable } from '../users.js';

export function registerAdminRoutes(router, { db, now }) {
  router.get('/api/admin/dashboard', requireRole('admin'), (ctx) => {
    const faculty = db.prepare('SELECT id, name, email, is_active, created_at FROM faculty ORDER BY created_at DESC, id DESC').all();
    const studentCountStmt = db.prepare('SELECT COUNT(*) AS c FROM students WHERE faculty_id = ?');
    const examCountStmt = db.prepare('SELECT COUNT(*) AS c FROM exams WHERE faculty_id = ?');
    const classesStmt = db.prepare(`
      SELECT class_section FROM (
        SELECT class_section FROM students WHERE faculty_id = ?
        UNION
        SELECT class_section FROM exams WHERE faculty_id = ?
      ) AS classes ORDER BY LOWER(class_section)
    `);
    const examsStmt = db.prepare(`
      SELECT e.id, e.title, e.subject, e.class_section, e.status, e.start_at, e.end_at, e.duration_minutes,
             e.violation_threshold, e.results_released_at,
             (SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id) AS question_count,
             (SELECT COUNT(*) FROM exam_submissions s WHERE s.exam_id = e.id) AS submission_count
      FROM exams e WHERE e.faculty_id = ?
      ORDER BY e.start_at DESC, e.id DESC
    `);

    const out = faculty.map((f) => ({
      id: f.id,
      name: f.name,
      email: f.email,
      is_active: !!f.is_active,
      created_at: f.created_at,
      student_count: studentCountStmt.get(f.id).c,
      exam_count: examCountStmt.get(f.id).c,
      classes: classesStmt.all(f.id, f.id).map((r) => r.class_section),
      exams: examsStmt.all(f.id).map((e) => ({
        id: e.id, title: e.title, subject: e.subject, class_section: e.class_section, status: e.status,
        start_at: e.start_at, end_at: e.end_at, duration_minutes: e.duration_minutes,
        violation_threshold: e.violation_threshold,
        question_count: e.question_count, submission_count: e.submission_count,
        results_released: !!e.results_released_at,
      })),
    }));

    const stats = {
      faculty_total: out.length,
      faculty_active: out.filter((f) => f.is_active).length,
      students_total: db.prepare('SELECT COUNT(*) AS c FROM students').get().c,
      exams_total: db.prepare('SELECT COUNT(*) AS c FROM exams').get().c,
      live_exams: db.prepare("SELECT COUNT(*) AS c FROM exams WHERE status = 'live'").get().c,
    };

    return json(ctx.res, 200, { stats, faculty: out, server_now: ctx.now });
  });

  router.post('/api/admin/faculty', requireRole('admin'), (ctx) => {
    const body = bodyOf(ctx);
    const name = reqString(body.name, 'name', 'Full name', { max: 80 });
    const email = reqEmail(body.email);
    ensureEmailAvailable(db, email);

    // No password is issued: the faculty member chooses their own password the
    // first time they sign in (password_hash starts NULL).
    const ts = iso(now());
    const res = db.prepare(`
      INSERT INTO faculty (name, email, password_hash, is_active, created_by_admin_id, created_at, updated_at)
      VALUES (?, ?, NULL, 1, ?, ?, ?)
    `).run(name, email, ctx.user.id, ts, ts);

    return json(ctx.res, 201, {
      faculty: { id: Number(res.lastInsertRowid), name, email, is_active: true, created_at: ts },
    });
  });

  router.patch('/api/admin/faculty/:id', requireRole('admin'), (ctx) => {
    const id = toId(ctx.params.id);
    const row = db.prepare('SELECT * FROM faculty WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Faculty account not found.');
    const body = bodyOf(ctx);
    if (typeof body.is_active !== 'boolean') throw new HttpError(400, 'VALIDATION_ERROR', 'is_active must be true or false.', { field: 'is_active' });

    const ts = iso(now());
    db.prepare('UPDATE faculty SET is_active = ?, updated_at = ? WHERE id = ?').run(body.is_active ? 1 : 0, ts, id);
    if (!body.is_active) revokeUserSessions(db, 'faculty', id);

    return json(ctx.res, 200, {
      faculty: { id: row.id, name: row.name, email: row.email, is_active: body.is_active, created_at: row.created_at },
    });
  });
}
