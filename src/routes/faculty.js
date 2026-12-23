import { requireRole, revokeUserSessions } from '../auth.js';
import { hashPassword } from '../crypto.js';
import { examQuestions, publicExam, publicSubmission, submissionViolations } from '../exams.js';
import { json } from '../http.js';
import {
  bodyOf, HttpError, iso, reqDate, reqEmail, reqInt, reqPassword, reqString, toId, tx,
} from '../util.js';
import { ensureEmailAvailable } from '../users.js';

const ROLL_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

function ownStudent(db, facultyId, studentId) {
  const row = db.prepare('SELECT * FROM students WHERE id = ? AND faculty_id = ?').get(studentId, facultyId);
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Student not found.');
  return row;
}

function ownExam(db, facultyId, examId) {
  const row = db.prepare('SELECT * FROM exams WHERE id = ? AND faculty_id = ?').get(examId, facultyId);
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Exam not found.');
  return row;
}

function ownSubmission(db, facultyId, submissionId) {
  const row = db.prepare(`
    SELECT s.* FROM exam_submissions s JOIN exams e ON e.id = s.exam_id
    WHERE s.id = ? AND e.faculty_id = ?
  `).get(submissionId, facultyId);
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Submission not found.');
  return row;
}

function parseExamInput(body, nowMs) {
  const title = reqString(body.title, 'title', 'Title', { max: 120 });
  const subject = reqString(body.subject, 'subject', 'Subject', { max: 80 });
  const class_section = reqString(body.class_section, 'class_section', 'Class / section', { max: 60 });
  const startMs = reqDate(body.start_at, 'start_at', 'Start time');
  const endMs = reqDate(body.end_at, 'end_at', 'End time');
  if (endMs <= startMs) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'The exam must end after it starts.', { field: 'end_at' });
  }
  if (endMs <= nowMs) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'The exam window has already ended. Choose an end time in the future.', { field: 'end_at' });
  }
  const duration_minutes = reqInt(body.duration_minutes, 'duration_minutes', 'Duration', { min: 1, max: 600 });
  const violation_threshold = (body.violation_threshold === undefined || body.violation_threshold === null || body.violation_threshold === '')
    ? 3
    : reqInt(body.violation_threshold, 'violation_threshold', 'Violation threshold', { min: 1, max: 20 });

  const rawQuestions = body.questions;
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Add at least one essay question.', { field: 'questions' });
  }
  if (rawQuestions.length > 50) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'An exam can have at most 50 questions.', { field: 'questions' });
  }
  const questions = rawQuestions.map((q, i) => {
    const question_text = reqString(q && q.question_text, 'questions', `Question ${i + 1} text`, { max: 5000 });
    const max_marks = reqInt(q ? q.max_marks : undefined, 'questions', `Question ${i + 1} max marks`, { min: 1, max: 1000 });
    return { question_text, max_marks };
  });

  return {
    title, subject, class_section,
    start_at: iso(startMs), end_at: iso(endMs),
    duration_minutes, violation_threshold, questions,
  };
}

function publicStudent(row) {
  return {
    id: row.id, name: row.name, roll_number: row.roll_number, email: row.email,
    class_section: row.class_section, is_active: !!row.is_active, created_at: row.created_at,
  };
}

/** Full faculty-facing view of one exam: questions, submissions with grading progress, release readiness. */
export function examDetail(db, examId) {
  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId);
  const questions = examQuestions(db, examId);
  const qCount = questions.length;

  const rows = db.prepare(`
    SELECT s.id, s.student_id, s.status, s.started_at, s.deadline_at, s.submitted_at,
           s.auto_submitted, s.auto_submit_reason, s.violation_count,
           st.name AS student_name, st.roll_number, st.email AS student_email,
           (SELECT COUNT(*) FROM submission_answers a WHERE a.submission_id = s.id AND a.marks_awarded IS NOT NULL) AS graded_count,
           (SELECT COALESCE(SUM(a.marks_awarded), 0) FROM submission_answers a WHERE a.submission_id = s.id) AS total_awarded
    FROM exam_submissions s
    JOIN students st ON st.id = s.student_id
    WHERE s.exam_id = ?
    ORDER BY LOWER(st.name), LOWER(st.roll_number)
  `).all(examId);

  const submissions = rows.map((s) => ({
    id: s.id,
    student_id: s.student_id,
    student: { id: s.student_id, name: s.student_name, roll_number: s.roll_number, email: s.student_email },
    status: s.status,
    started_at: s.started_at,
    deadline_at: s.deadline_at,
    submitted_at: s.submitted_at || null,
    auto_submitted: !!s.auto_submitted,
    auto_submit_reason: s.auto_submit_reason || null,
    violation_count: s.violation_count,
    graded_count: s.graded_count,
    question_count: qCount,
    total_awarded: Math.round((s.total_awarded || 0) * 100) / 100,
    fully_graded: s.status !== 'in_progress' && qCount > 0 && s.graded_count === qCount,
  }));

  const submitted = submissions.filter((s) => s.status !== 'in_progress');
  const inProgress = submissions.filter((s) => s.status === 'in_progress');
  const totalAnswers = submitted.length * qCount;
  const gradedAnswers = submitted.reduce((n, s) => n + s.graded_count, 0);
  const totalMarks = questions.reduce((n, q) => n + q.max_marks, 0);

  const blockers = [];
  if (!exam.results_released_at) {
    if (exam.status !== 'closed') {
      blockers.push({ code: 'EXAM_NOT_CLOSED', message: exam.status === 'draft' ? 'Publish the exam first.' : 'Close the exam before releasing results.' });
    }
    if (submissions.length === 0) {
      blockers.push({ code: 'NO_SUBMISSIONS', message: 'No students have submitted this exam yet.' });
    }
    if (inProgress.length > 0) {
      blockers.push({ code: 'IN_PROGRESS', message: `${inProgress.length} attempt${inProgress.length === 1 ? ' is' : 's are'} still in progress.` });
    }
    if (submitted.length > 0 && gradedAnswers < totalAnswers) {
      const left = totalAnswers - gradedAnswers;
      blockers.push({ code: 'UNGRADED', message: `${left} answer${left === 1 ? '' : 's'} still need${left === 1 ? 's' : ''} marks.` });
    }
  }

  return {
    exam: publicExam(exam),
    total_marks: totalMarks,
    questions,
    submissions,
    release: {
      released_at: exam.results_released_at || null,
      can_release: !exam.results_released_at && blockers.length === 0,
      blockers,
      submitted_count: submitted.length,
      in_progress_count: inProgress.length,
      graded_answers: gradedAnswers,
      total_answers: totalAnswers,
    },
  };
}

function submissionDetail(db, sub) {
  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(sub.exam_id);
  const student = db.prepare('SELECT id, name, roll_number, email, class_section FROM students WHERE id = ?').get(sub.student_id);
  const questions = examQuestions(db, exam.id);
  const answerRows = db.prepare('SELECT * FROM submission_answers WHERE submission_id = ?').all(sub.id);
  const answerMap = new Map(answerRows.map((a) => [a.question_id, a]));
  const answers = questions.map((q) => {
    const a = answerMap.get(q.id);
    return {
      question_id: q.id,
      answer_text: a ? a.answer_text : '',
      marks_awarded: a ? a.marks_awarded : null,
      faculty_comment: a ? a.faculty_comment : null,
    };
  });
  return {
    submission: {
      ...publicSubmission(sub),
      student: { ...student },
      exam: {
        id: exam.id, title: exam.title, subject: exam.subject, class_section: exam.class_section,
        status: exam.status, violation_threshold: exam.violation_threshold,
        results_released_at: exam.results_released_at || null,
      },
    },
    questions,
    answers,
    violations: submissionViolations(db, sub.id),
    editable: !exam.results_released_at && sub.status !== 'in_progress',
  };
}

export function registerFacultyRoutes(router, { db, now }) {
  const staff = requireRole('faculty');

  router.get('/api/faculty/dashboard', staff, (ctx) => {
    const fid = ctx.user.id;
    const students = db.prepare(`
      SELECT s.id, s.name, s.roll_number, s.email, s.class_section, s.is_active, s.created_at,
             (SELECT COUNT(*) FROM exam_submissions sub WHERE sub.student_id = s.id) AS attempt_count
      FROM students s WHERE s.faculty_id = ?
      ORDER BY LOWER(s.class_section), LOWER(s.roll_number)
    `).all(fid);

    const examRows = db.prepare('SELECT * FROM exams WHERE faculty_id = ? ORDER BY created_at DESC, id DESC').all(fid);
    const qCountStmt = db.prepare('SELECT COUNT(*) AS c FROM exam_questions WHERE exam_id = ?');
    const subStatsStmt = db.prepare(`
      SELECT COUNT(*) AS total,
             COALESCE(SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END), 0) AS in_progress,
             COALESCE(SUM(CASE WHEN status != 'in_progress' THEN 1 ELSE 0 END), 0) AS submitted
      FROM exam_submissions WHERE exam_id = ?
    `);
    const gradedStmt = db.prepare(`
      SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN a.marks_awarded IS NOT NULL THEN 1 ELSE 0 END), 0) AS graded
      FROM submission_answers a JOIN exam_submissions s ON s.id = a.submission_id
      WHERE s.exam_id = ? AND s.status != 'in_progress'
    `);
    const totalMarksStmt = db.prepare('SELECT COALESCE(SUM(max_marks), 0) AS m FROM exam_questions WHERE exam_id = ?');

    const exams = examRows.map((e) => {
      const qc = qCountStmt.get(e.id).c;
      const st = subStatsStmt.get(e.id);
      const gr = gradedStmt.get(e.id);
      return {
        ...publicExam(e),
        question_count: qc,
        total_marks: totalMarksStmt.get(e.id).m,
        submission_count: st.total,
        in_progress_count: st.in_progress,
        submitted_count: st.submitted,
        graded_answers: gr.graded,
        total_answers: gr.total,
        fully_graded: st.submitted > 0 && st.in_progress === 0 && gr.total > 0 && gr.graded === gr.total,
      };
    });

    const pendingGrading = db.prepare(`
      SELECT COUNT(*) AS c FROM exam_submissions s JOIN exams e ON e.id = s.exam_id
      WHERE e.faculty_id = ? AND s.status != 'in_progress' AND e.results_released_at IS NULL
        AND EXISTS (SELECT 1 FROM submission_answers a WHERE a.submission_id = s.id AND a.marks_awarded IS NULL)
    `).get(fid).c;

    const stats = {
      student_count: students.length,
      active_student_count: students.filter((s) => s.is_active).length,
      exam_count: exams.length,
      live_count: exams.filter((e) => e.status === 'live').length,
      draft_count: exams.filter((e) => e.status === 'draft').length,
      pending_grading: pendingGrading,
      released_count: exams.filter((e) => e.results_released).length,
      sections: [...new Set(students.map((s) => s.class_section))].sort((a, b) => a.localeCompare(b)),
    };

    return json(ctx.res, 200, {
      stats,
      students: students.map((s) => ({ ...publicStudent(s), attempt_count: s.attempt_count })),
      exams,
      server_now: ctx.now,
    });
  });

  // ---------------------------------------------------------------- students

  router.post('/api/faculty/students', staff, (ctx) => {
    const body = bodyOf(ctx);
    const name = reqString(body.name, 'name', 'Student name', { max: 80 });
    const roll_number = reqString(body.roll_number, 'roll_number', 'Roll number', { min: 2, max: 40 });
    if (!ROLL_RE.test(roll_number)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Roll number may only contain letters, digits, dots, dashes, underscores or slashes.', { field: 'roll_number' });
    }
    const email = reqEmail(body.email, 'email', 'Student email');
    const class_section = reqString(body.class_section, 'class_section', 'Class / section', { max: 60 });
    // The faculty member chooses the student's password and keeps it: the
    // student signs in with it straight away. Only a salted hash is stored, and
    // the password is never returned by the API.
    const password = reqPassword(body.password, 'password', 'Password');
    ensureEmailAvailable(db, email);

    const dup = db.prepare('SELECT id FROM students WHERE faculty_id = ? AND roll_number = ?').get(ctx.user.id, roll_number);
    if (dup) throw new HttpError(409, 'ROLL_TAKEN', 'A student with this roll number already exists in your class list.', { field: 'roll_number' });

    const ts = iso(now());
    const res = db.prepare(`
      INSERT INTO students (faculty_id, name, roll_number, email, password_hash, password_set_at, class_section, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(ctx.user.id, name, roll_number, email, hashPassword(password), ts, class_section, ts, ts);

    const row = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(res.lastInsertRowid));
    return json(ctx.res, 201, { student: publicStudent(row) });
  });

  /**
   * Change a student's password (the faculty member keeps the password and can
   * replace it whenever needed). The old password stops working immediately and
   * the student's open sessions are signed out.
   */
  router.put('/api/faculty/students/:id/password', staff, (ctx) => {
    const id = toId(ctx.params.id);
    ownStudent(db, ctx.user.id, id);
    const body = bodyOf(ctx);
    const password = reqPassword(body.password, 'password', 'Password');
    const ts = iso(now());
    db.prepare('UPDATE students SET password_hash = ?, password_set_at = ?, updated_at = ? WHERE id = ?')
      .run(hashPassword(password), ts, ts, id);
    revokeUserSessions(db, 'student', id);
    const fresh = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
    return json(ctx.res, 200, { ok: true, student: publicStudent(fresh), password_changed_at: ts });
  });

  router.patch('/api/faculty/students/:id', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const row = ownStudent(db, ctx.user.id, id);
    const body = bodyOf(ctx);
    const next = {
      name: body.name !== undefined ? reqString(body.name, 'name', 'Student name', { max: 80 }) : row.name,
      class_section: body.class_section !== undefined ? reqString(body.class_section, 'class_section', 'Class / section', { max: 60 }) : row.class_section,
      is_active: body.is_active !== undefined ? (typeof body.is_active === 'boolean' ? (body.is_active ? 1 : 0) : null) : row.is_active,
    };
    if (next.is_active === null) throw new HttpError(400, 'VALIDATION_ERROR', 'is_active must be true or false.', { field: 'is_active' });

    db.prepare('UPDATE students SET name = ?, class_section = ?, is_active = ?, updated_at = ? WHERE id = ?')
      .run(next.name, next.class_section, next.is_active, iso(now()), id);
    if (!next.is_active) revokeUserSessions(db, 'student', id);

    const fresh = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
    return json(ctx.res, 200, { student: publicStudent(fresh) });
  });


  // ------------------------------------------------------------------- exams

  router.post('/api/faculty/exams', staff, (ctx) => {
    const input = parseExamInput(bodyOf(ctx), now());
    const ts = iso(now());
    const examId = tx(db, () => {
      const res = db.prepare(`
        INSERT INTO exams (faculty_id, title, subject, class_section, start_at, end_at, duration_minutes, violation_threshold, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)
      `).run(ctx.user.id, input.title, input.subject, input.class_section, input.start_at, input.end_at, input.duration_minutes, input.violation_threshold, ts, ts);
      const id = Number(res.lastInsertRowid);
      const ins = db.prepare('INSERT INTO exam_questions (exam_id, position, question_text, max_marks) VALUES (?, ?, ?, ?)');
      input.questions.forEach((q, i) => ins.run(id, i + 1, q.question_text, q.max_marks));
      return id;
    });
    return json(ctx.res, 201, examDetail(db, examId));
  });

  router.put('/api/faculty/exams/:id', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const exam = ownExam(db, ctx.user.id, id);
    if (exam.status !== 'draft') {
      throw new HttpError(409, 'EXAM_LOCKED', 'Only draft exams can be edited. This exam has already been published.');
    }
    const input = parseExamInput(bodyOf(ctx), now());
    const ts = iso(now());
    tx(db, () => {
      db.prepare(`
        UPDATE exams SET title = ?, subject = ?, class_section = ?, start_at = ?, end_at = ?, duration_minutes = ?, violation_threshold = ?, updated_at = ?
        WHERE id = ?
      `).run(input.title, input.subject, input.class_section, input.start_at, input.end_at, input.duration_minutes, input.violation_threshold, ts, id);
      db.prepare('DELETE FROM exam_questions WHERE exam_id = ?').run(id);
      const ins = db.prepare('INSERT INTO exam_questions (exam_id, position, question_text, max_marks) VALUES (?, ?, ?, ?)');
      input.questions.forEach((q, i) => ins.run(id, i + 1, q.question_text, q.max_marks));
    });
    return json(ctx.res, 200, examDetail(db, id));
  });

  router.get('/api/faculty/exams/:id', staff, (ctx) => {
    const id = toId(ctx.params.id);
    ownExam(db, ctx.user.id, id);
    return json(ctx.res, 200, { ...examDetail(db, id), server_now: ctx.now });
  });

  router.post('/api/faculty/exams/:id/publish', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const exam = ownExam(db, ctx.user.id, id);
    if (exam.status !== 'draft') throw new HttpError(409, 'INVALID_STATE', 'Only draft exams can be published.');
    const nowMs = now();
    if (Date.parse(exam.end_at) <= nowMs) {
      throw new HttpError(400, 'EXAM_WINDOW_PASSED', 'The exam window has already ended. Edit the schedule before publishing.', { field: 'end_at' });
    }
    if (Date.parse(exam.start_at) < nowMs) {
      // Publishing an exam whose start time has passed makes it open immediately; allowed, just refresh start? Keep original start.
    }
    const qc = db.prepare('SELECT COUNT(*) AS c FROM exam_questions WHERE exam_id = ?').get(id).c;
    if (qc < 1) throw new HttpError(400, 'VALIDATION_ERROR', 'Add at least one essay question before publishing.');

    const ts = iso(nowMs);
    db.prepare("UPDATE exams SET status = 'live', published_at = ?, updated_at = ? WHERE id = ?").run(ts, ts, id);
    return json(ctx.res, 200, examDetail(db, id));
  });

  router.post('/api/faculty/exams/:id/close', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const exam = ownExam(db, ctx.user.id, id);
    if (exam.status !== 'live') throw new HttpError(409, 'INVALID_STATE', 'Only a live exam can be closed.');
    const nowMs = now();
    const ts = iso(nowMs);
    tx(db, () => {
      db.prepare(`
        UPDATE exam_submissions
        SET status = 'auto_submitted', auto_submitted = 1, submitted_at = ?, auto_submit_reason = 'exam_closed_by_faculty'
        WHERE exam_id = ? AND status = 'in_progress'
      `).run(ts, id);
      db.prepare("UPDATE exams SET status = 'closed', closed_at = ?, updated_at = ? WHERE id = ?").run(ts, ts, id);
    });
    return json(ctx.res, 200, examDetail(db, id));
  });

  router.delete('/api/faculty/exams/:id', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const exam = ownExam(db, ctx.user.id, id);
    if (exam.status !== 'draft') throw new HttpError(409, 'INVALID_STATE', 'Only draft exams can be deleted. Live or closed exams are kept for records.');
    db.prepare('DELETE FROM exams WHERE id = ?').run(id);
    return json(ctx.res, 200, { ok: true });
  });

  router.post('/api/faculty/exams/:id/release', staff, (ctx) => {
    const id = toId(ctx.params.id);
    ownExam(db, ctx.user.id, id);
    const detail = examDetail(db, id);
    if (detail.release.released_at) throw new HttpError(409, 'ALREADY_RELEASED', 'Results have already been released for this exam.');
    if (detail.release.blockers.length > 0) {
      throw new HttpError(409, 'NOT_READY', detail.release.blockers.map((b) => b.message).join(' '), { blockers: detail.release.blockers });
    }
    const ts = iso(now());
    db.prepare('UPDATE exams SET results_released_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
    return json(ctx.res, 200, { ...examDetail(db, id), server_now: ctx.now });
  });

  // ------------------------------------------------------------- submissions

  router.get('/api/faculty/submissions/:id', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const sub = ownSubmission(db, ctx.user.id, id);
    if (sub.status === 'in_progress') {
      throw new HttpError(409, 'SUBMISSION_IN_PROGRESS', 'This attempt is still in progress. You can review it once the student submits or the exam closes.');
    }
    return json(ctx.res, 200, { ...submissionDetail(db, sub), server_now: ctx.now });
  });

  router.put('/api/faculty/submissions/:id/grades', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const sub = ownSubmission(db, ctx.user.id, id);
    const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(sub.exam_id);
    if (exam.results_released_at) {
      throw new HttpError(409, 'RESULTS_RELEASED', 'Results for this exam have been released, so grading is locked.');
    }
    if (sub.status === 'in_progress') {
      throw new HttpError(409, 'SUBMISSION_IN_PROGRESS', 'This attempt is still in progress and cannot be graded yet.');
    }

    const body = bodyOf(ctx);
    if (!Array.isArray(body.grades)) throw new HttpError(400, 'VALIDATION_ERROR', 'grades must be a list.', { field: 'grades' });

    const questions = examQuestions(db, exam.id);
    const qMap = new Map(questions.map((q, i) => [q.id, { ...q, number: i + 1 }]));
    const updates = body.grades.map((g) => {
      const q = g ? qMap.get(Number(g.question_id)) : null;
      if (!q) throw new HttpError(400, 'VALIDATION_ERROR', 'One of the grades refers to a question that is not part of this exam.', { field: 'grades' });

      let marks = null;
      const rawMarks = g.marks_awarded;
      if (rawMarks !== null && rawMarks !== undefined && rawMarks !== '') {
        if (typeof rawMarks === 'boolean' || typeof rawMarks === 'object') {
          throw new HttpError(400, 'VALIDATION_ERROR', `Marks for question ${q.number} must be a number.`, { field: `q_${q.id}`, question_id: q.id });
        }
        const n = Number(rawMarks);
        if (!Number.isFinite(n)) throw new HttpError(400, 'VALIDATION_ERROR', `Marks for question ${q.number} must be a number.`, { field: `q_${q.id}`, question_id: q.id });
        if (n < 0 || n > q.max_marks) {
          throw new HttpError(400, 'VALIDATION_ERROR', `Marks for question ${q.number} must be between 0 and ${q.max_marks}.`, { field: `q_${q.id}`, question_id: q.id });
        }
        marks = Math.round(n * 100) / 100;
      }

      let comment = null;
      if (g.faculty_comment !== null && g.faculty_comment !== undefined) {
        if (typeof g.faculty_comment !== 'string') throw new HttpError(400, 'VALIDATION_ERROR', `The comment for question ${q.number} must be text.`, { field: `c_${q.id}`, question_id: q.id });
        comment = g.faculty_comment.trim();
        if (comment.length > 2000) throw new HttpError(400, 'VALIDATION_ERROR', `The comment for question ${q.number} is too long (2,000 characters max).`, { field: `c_${q.id}`, question_id: q.id });
        if (!comment) comment = null;
      }
      return { question_id: q.id, marks, comment };
    });

    const ts = iso(now());
    tx(db, () => {
      const upd = db.prepare('UPDATE submission_answers SET marks_awarded = ?, faculty_comment = ?, updated_at = ? WHERE submission_id = ? AND question_id = ?');
      for (const u of updates) upd.run(u.marks, u.comment, ts, sub.id, u.question_id);
    });

    const fresh = db.prepare('SELECT * FROM exam_submissions WHERE id = ?').get(sub.id);
    return json(ctx.res, 200, { ...submissionDetail(db, fresh), server_now: ctx.now });
  });
}
