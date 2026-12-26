import { requireRole } from '../auth.js';
import {
  buildSession, examQuestions, finalizeSubmissionInTx, parseOptions, publicExam, publicSubmission,
  round2, studentExamState, submissionViolations, VIOLATION_TYPES,
} from '../exams.js';
import { json } from '../http.js';
import { bodyOf, HttpError, iso, toId, tx } from '../util.js';

const MAX_ANSWER_CHARS = 50000;
const ENDING_SOON_MS = 30 * 60 * 1000;

/**
 * Exam visibility: non-draft exams of the student's branch and year. When an
 * exam lists individual students, only those students can see it.
 */
function scopeExam(db, user, examId) {
  const exam = db.prepare(`
    SELECT e.* FROM exams e
    WHERE e.id = ? AND e.created_by_admin_id = ? AND lower(e.branch) = lower(?) AND e.year = ? AND e.status != 'draft'
      AND (
        NOT EXISTS (SELECT 1 FROM exam_students es WHERE es.exam_id = e.id)
        OR EXISTS (SELECT 1 FROM exam_students es WHERE es.exam_id = e.id AND es.student_id = ?)
      )
  `).get(examId, user.college_admin_id, user.branch || '', Number(user.year), user.id);
  if (!exam) throw new HttpError(404, 'NOT_FOUND', 'Exam not found.');
  return exam;
}

function ownSubmission(db, user, submissionId) {
  const sub = db.prepare('SELECT * FROM exam_submissions WHERE id = ? AND student_id = ?').get(submissionId, user.id);
  if (!sub) throw new HttpError(404, 'NOT_FOUND', 'Submission not found.');
  return sub;
}

function lockedError(db, sub) {
  const exam = db.prepare('SELECT violation_threshold FROM exams WHERE id = ?').get(sub.exam_id);
  return new HttpError(409, 'SUBMISSION_LOCKED', 'This exam has been submitted and can no longer be edited.', {
    submission: publicSubmission(sub),
    threshold: exam ? exam.violation_threshold : null,
  });
}

export function registerStudentRoutes(router, { db, now }) {
  const student = requireRole('student');

  router.get('/api/student/dashboard', student, (ctx) => {
    const user = ctx.user;
    const examRows = db.prepare(`
      SELECT e.*,
             (SELECT COUNT(*) FROM exam_questions q WHERE q.exam_id = e.id) AS question_count,
             (SELECT COALESCE(SUM(q.max_marks), 0) FROM exam_questions q WHERE q.exam_id = e.id) AS total_marks
      FROM exams e
      WHERE e.created_by_admin_id = ? AND lower(e.branch) = lower(?) AND e.year = ? AND e.status != 'draft'
        AND (
          NOT EXISTS (SELECT 1 FROM exam_students es WHERE es.exam_id = e.id)
          OR EXISTS (SELECT 1 FROM exam_students es WHERE es.exam_id = e.id AND es.student_id = ?)
        )
      ORDER BY e.start_at DESC, e.id DESC
    `).all(user.college_admin_id, user.branch || '', Number(user.year), user.id);

    const subStmt = db.prepare('SELECT * FROM exam_submissions WHERE exam_id = ? AND student_id = ?');
    const scoreStmt = db.prepare(`
      SELECT COUNT(*) AS graded, COALESCE(SUM(marks_awarded), 0) AS obtained
      FROM submission_answers WHERE submission_id = ?
    `);

    const exams = examRows.map((exam) => {
      const sub = subStmt.get(exam.id, user.id) || null;
      const state = studentExamState(exam, sub, ctx.now);
      const finished = !!sub && sub.status !== 'in_progress';
      const resultsAvailable = finished && !!exam.results_released_at;
      let score = null;
      if (resultsAvailable) {
        const sc = scoreStmt.get(sub.id);
        const obtained = round2(sc.obtained || 0);
        score = {
          obtained, maximum: round2(exam.total_marks), pass_mark: round2(exam.pass_mark),
          passed: obtained >= Number(exam.pass_mark), graded: sc.graded,
        };
      }
      return {
        id: exam.id,
        title: exam.title,
        subject: exam.subject,
        branch: exam.branch || '',
        year: exam.year,
        section: exam.section || '',
        class_section: exam.class_section,
        start_at: exam.start_at,
        end_at: exam.end_at,
        duration_minutes: exam.duration_minutes,
        pass_mark: Number(exam.pass_mark) || 0,
        violation_threshold: exam.violation_threshold,
        question_count: exam.question_count,
        total_marks: exam.total_marks,
        pass_mark: exam.pass_mark,
        status: exam.status,
        results_released: !!exam.results_released_at,
        state,
        submission: sub ? publicSubmission(sub) : null,
        results_available: resultsAvailable,
        score,
      };
    });

    return json(ctx.res, 200, {
      student: {
        id: user.id, name: user.name, email: user.email,
        roll_number: user.roll_number, username: user.roll_number, class_section: user.class_section,
        branch: user.branch || '', year: user.year, section: user.section || '',
      },
      exams,
      server_now: ctx.now,
    });
  });

  router.get('/api/student/exams/:id', student, (ctx) => {
    const examId = toId(ctx.params.id);
    const exam = scopeExam(db, ctx.user, examId);
    const sub = db.prepare('SELECT * FROM exam_submissions WHERE exam_id = ? AND student_id = ?').get(exam.id, ctx.user.id) || null;
    const state = studentExamState(exam, sub, ctx.now);
    const questions = examQuestions(db, exam.id);

    if (sub && sub.status === 'in_progress') {
      return json(ctx.res, 200, {
        exam: publicExam(exam),
        state,
        submission: publicSubmission(sub),
        session: buildSession(db, sub, ctx.now),
        server_now: ctx.now,
      });
    }

    const questionsForStudent = questions.map((q) => ({
      id: q.id, position: q.position, question_text: q.question_text, question_type: q.question_type,
      options: q.options, max_marks: q.max_marks, requires_diagram: !!q.requires_diagram,
    }));
    let answers = [];
    if (sub) {
      const rows = db.prepare(`
        SELECT q.id AS question_id, COALESCE(a.answer_text, '') AS answer_text, a.selected_option,
               a.marks_awarded, a.faculty_comment, a.diagram_image, a.diagram_saved_at
        FROM exam_questions q
        LEFT JOIN submission_answers a ON a.question_id = q.id AND a.submission_id = ?
        WHERE q.exam_id = ? ORDER BY q.position, q.id
      `).all(sub.id, exam.id);
      if (exam.results_released_at) {
        answers = rows.map((r) => ({
          question_id: r.question_id, answer_text: r.answer_text, selected_option: r.selected_option || null,
          marks_awarded: r.marks_awarded, faculty_comment: r.faculty_comment,
          diagram_image: r.diagram_image || null, diagram_saved_at: r.diagram_saved_at || null,
        }));
      } else {
        answers = rows.map((r) => ({
          question_id: r.question_id, answer_text: r.answer_text, selected_option: r.selected_option || null,
          diagram_image: r.diagram_image || null, diagram_saved_at: r.diagram_saved_at || null,
        }));
      }
    }

    return json(ctx.res, 200, {
      exam: publicExam(exam),
      state,
      submission: sub ? publicSubmission(sub) : null,
      session: null,
      questions: questionsForStudent,
      answers,
      violations: sub ? submissionViolations(db, sub.id) : [],
      threshold: exam.violation_threshold,
      deadline_at: sub ? sub.deadline_at : null,
      server_now: ctx.now,
    });
  });

  router.post('/api/student/exams/:id/start', student, (ctx) => {
    const examId = toId(ctx.params.id);
    const exam = scopeExam(db, ctx.user, examId);
    const existing = db.prepare('SELECT * FROM exam_submissions WHERE exam_id = ? AND student_id = ?').get(exam.id, ctx.user.id);
    if (existing) {
      if (existing.status === 'in_progress') {
        // One attempt only: resuming returns the same submission, never a new one.
        return json(ctx.res, 200, buildSession(db, existing, ctx.now));
      }
      throw new HttpError(409, 'ALREADY_SUBMITTED', 'You have already submitted this exam. Each exam can be attempted only once.', {
        submission: publicSubmission(existing),
      });
    }

    const nowMs = now();
    if (exam.status !== 'live') throw new HttpError(409, 'EXAM_CLOSED', 'This exam is closed and can no longer be started.');
    if (nowMs < Date.parse(exam.start_at)) throw new HttpError(409, 'EXAM_NOT_OPEN', 'This exam has not opened yet. Check back at the scheduled start time.');
    if (nowMs >= Date.parse(exam.end_at)) throw new HttpError(409, 'EXAM_CLOSED', 'This exam is closed and can no longer be started.');

    const deadlineMs = Math.min(nowMs + exam.duration_minutes * 60000, Date.parse(exam.end_at));
    const questions = examQuestions(db, exam.id);
    if (questions.length === 0) throw new HttpError(409, 'EXAM_UNAVAILABLE', 'This exam has no questions yet.');

    const submissionId = tx(db, () => {
      const res = db.prepare(`
        INSERT INTO exam_submissions (exam_id, student_id, status, started_at, deadline_at, violation_count)
        VALUES (?, ?, 'in_progress', ?, ?, 0)
      `).run(exam.id, ctx.user.id, iso(nowMs), iso(deadlineMs));
      const sid = Number(res.lastInsertRowid);
      const ins = db.prepare('INSERT INTO submission_answers (submission_id, question_id, answer_text, updated_at) VALUES (?, ?, \'\', ?)');
      for (const q of questions) ins.run(sid, q.id, iso(nowMs));
      return sid;
    });

    const sub = db.prepare('SELECT * FROM exam_submissions WHERE id = ?').get(submissionId);
    return json(ctx.res, 201, buildSession(db, sub, nowMs));
  });

  router.get('/api/student/submissions/:id', student, (ctx) => {
    const sub = ownSubmission(db, ctx.user, toId(ctx.params.id));
    return json(ctx.res, 200, buildSession(db, sub, ctx.now));
  });

  router.put('/api/student/submissions/:id/answers', student, (ctx) => {
    const sub = ownSubmission(db, ctx.user, toId(ctx.params.id));
    if (sub.status !== 'in_progress') throw lockedError(db, sub);

    const body = bodyOf(ctx);
    const list = body.answers;
    if (!Array.isArray(list)) throw new HttpError(400, 'VALIDATION_ERROR', 'answers must be a list.');
    if (list.length > 200) throw new HttpError(400, 'VALIDATION_ERROR', 'Too many answers in one request.');

    const qMap = new Map(db.prepare('SELECT id, question_type, options FROM exam_questions WHERE exam_id = ?').all(sub.exam_id)
      .map((q) => [q.id, q]));
    const nowMs = now();
    const ts = iso(nowMs);
    const updates = list.map((item) => {
      const qid = Number(item && item.question_id);
      const q = qMap.get(qid);
      if (!q) throw new HttpError(400, 'VALIDATION_ERROR', 'One of the answers refers to a question that is not part of this exam.');
      if (q.question_type === 'mcq') {
        const raw = item && item.selected_option;
        let selected = null;
        if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
          if (typeof raw !== 'string') throw new HttpError(400, 'VALIDATION_ERROR', 'Selected option must be a letter such as A, B or C.');
          const up = raw.trim().toUpperCase();
          const count = parseOptions(q.options).length;
          const letters = 'ABCDEF'.slice(0, count);
          if (!/^[A-F]$/.test(up) || !letters.includes(up)) {
            throw new HttpError(400, 'VALIDATION_ERROR', 'Selected option is not one of the choices for this question.');
          }
          selected = up;
        }
        return { qid, kind: 'mcq', selected };
      }
      const text = item.answer_text;
      if (typeof text !== 'string') throw new HttpError(400, 'VALIDATION_ERROR', 'Answer text must be a string.');
      if (text.length > MAX_ANSWER_CHARS) throw new HttpError(400, 'VALIDATION_ERROR', `An answer is too long (${MAX_ANSWER_CHARS.toLocaleString('en-US')} characters max).`);
      return { qid, kind: 'essay', text };
    });

    if (updates.length) {
      tx(db, () => {
        const updEssay = db.prepare('UPDATE submission_answers SET answer_text = ?, selected_option = NULL, updated_at = ? WHERE submission_id = ? AND question_id = ?');
        const updMcq = db.prepare('UPDATE submission_answers SET selected_option = ?, updated_at = ? WHERE submission_id = ? AND question_id = ?');
        for (const u of updates) {
          if (u.kind === 'mcq') updMcq.run(u.selected, ts, sub.id, u.qid);
          else updEssay.run(u.text, ts, sub.id, u.qid);
        }
      });
    }

    return json(ctx.res, 200, {
      saved_at: ts,
      remaining_ms: Math.max(0, Date.parse(sub.deadline_at) - nowMs),
      submission: publicSubmission(sub),
      server_now: nowMs,
    });
  });

  /* ------------------------------------------- diagram photo for an answer */

  const MAX_DIAGRAM_CHARS = 4_000_000; // base64 data URL (~3 MB image)
  const DIAGRAM_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\s]+$/;

  function diagramQuestion(db, sub, rawQid) {
    const qid = toId(rawQid);
    const q = db.prepare('SELECT * FROM exam_questions WHERE id = ? AND exam_id = ?').get(qid, sub.exam_id);
    if (!q) throw new HttpError(404, 'NOT_FOUND', 'Question not found.');
    if (!q.requires_diagram) {
      throw new HttpError(400, 'DIAGRAM_NOT_REQUIRED', 'This question does not ask for a diagram photo.', { field: 'question_id' });
    }
    return q;
  }

  /**
   * Attach a live camera capture (a data-URL JPEG/PNG/WebP photo) to one
   * diagram question of the in-progress attempt. The typed answer text can be
   * saved alongside through the normal answers endpoint.
   */
  router.put('/api/student/submissions/:id/questions/:qid/diagram', student, (ctx) => {
    const sub = ownSubmission(db, ctx.user, toId(ctx.params.id));
    if (sub.status !== 'in_progress') throw lockedError(db, sub);
    const q = diagramQuestion(db, sub, ctx.params.qid);
    const body = bodyOf(ctx);
    const image = typeof body.image === 'string' ? body.image.trim() : '';
    if (!image) throw new HttpError(400, 'VALIDATION_ERROR', 'Capture a photo of your diagram first.', { field: 'image' });
    if (image.length > MAX_DIAGRAM_CHARS) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'The diagram photo is too large. Please capture it again.', { field: 'image' });
    }
    if (!DIAGRAM_DATA_URL_RE.test(image)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'The diagram must be a JPEG, PNG or WebP camera photo.', { field: 'image' });
    }
    const nowMs = now();
    const ts = iso(nowMs);
    db.prepare(`
      UPDATE submission_answers SET diagram_image = ?, diagram_saved_at = ?, updated_at = ?
      WHERE submission_id = ? AND question_id = ?
    `).run(image, ts, ts, sub.id, q.id);
    return json(ctx.res, 200, {
      ok: true, question_id: q.id, diagram_image: image, diagram_saved_at: ts,
      remaining_ms: Math.max(0, Date.parse(sub.deadline_at) - nowMs), server_now: nowMs,
    });
  });

  router.delete('/api/student/submissions/:id/questions/:qid/diagram', student, (ctx) => {
    const sub = ownSubmission(db, ctx.user, toId(ctx.params.id));
    if (sub.status !== 'in_progress') throw lockedError(db, sub);
    const q = diagramQuestion(db, sub, ctx.params.qid);
    const ts = iso(now());
    db.prepare(`
      UPDATE submission_answers SET diagram_image = NULL, diagram_saved_at = NULL, updated_at = ?
      WHERE submission_id = ? AND question_id = ?
    `).run(ts, sub.id, q.id);
    return json(ctx.res, 200, { ok: true, question_id: q.id, diagram_image: null, server_now: now() });
  });

  router.post('/api/student/submissions/:id/camera-uses', student, (ctx) => {
    const sub = ownSubmission(db, ctx.user, toId(ctx.params.id));
    const body = bodyOf(ctx);
    const durationMs = body.duration_ms;
    const outcome = typeof body.outcome === 'string' ? body.outcome : '';
    if (!Number.isInteger(durationMs) || durationMs < 0 || durationMs > 90000) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Camera duration must be between 0 and 90000 milliseconds.', { field: 'duration_ms' });
    }
    if (!['used', 'cancelled', 'timed_out', 'failed'].includes(outcome)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown camera-use outcome.', { field: 'outcome' });
    }
    const questionId = body.question_id === undefined || body.question_id === null
      ? null
      : diagramQuestion(db, sub, body.question_id).id;
    const startedAt = iso(now() - durationMs);
    db.prepare(`
      INSERT INTO camera_use_log (submission_id, exam_id, student_id, question_id, started_at, duration_ms, outcome)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(sub.id, sub.exam_id, sub.student_id, questionId, startedAt, durationMs, outcome);
    return json(ctx.res, 201, {
      ok: true,
      camera_use: { question_id: questionId, started_at: startedAt, duration_ms: durationMs, outcome },
      server_now: now(),
    });
  });

  router.post('/api/student/submissions/:id/violations', student, (ctx) => {
    const sub = ownSubmission(db, ctx.user, toId(ctx.params.id));
    const body = bodyOf(ctx);
    const type = typeof body.type === 'string' ? body.type : '';
    if (!VIOLATION_TYPES.includes(type)) throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown violation type.');

    const exam = db.prepare('SELECT violation_threshold FROM exams WHERE id = ?').get(sub.exam_id);
    const threshold = exam ? exam.violation_threshold : 3;

    if (sub.status !== 'in_progress') {
      return json(ctx.res, 200, {
        locked: true, violation_count: sub.violation_count, threshold,
        submission: publicSubmission(sub), server_now: ctx.now,
      });
    }

    const nowMs = now();
    const ts = iso(nowMs);
    let fresh;
    tx(db, () => {
      db.prepare('INSERT INTO violation_log (submission_id, exam_id, student_id, type, occurred_at) VALUES (?, ?, ?, ?, ?)')
        .run(sub.id, sub.exam_id, sub.student_id, type, ts);
      db.prepare('UPDATE exam_submissions SET violation_count = violation_count + 1 WHERE id = ?').run(sub.id);
      fresh = db.prepare('SELECT * FROM exam_submissions WHERE id = ?').get(sub.id);
      if (fresh.violation_count >= threshold) {
        finalizeSubmissionInTx(db, sub.id, {
          status: 'auto_submitted', submittedAt: ts, autoSubmitted: true, reason: 'violation_threshold',
        });
        fresh = db.prepare('SELECT * FROM exam_submissions WHERE id = ?').get(sub.id);
      }
    });

    return json(ctx.res, 200, {
      locked: fresh.status !== 'in_progress',
      violation_count: fresh.violation_count,
      threshold,
      submission: publicSubmission(fresh),
      server_now: nowMs,
    });
  });

  router.post('/api/student/submissions/:id/submit', student, (ctx) => {
    const sub = ownSubmission(db, ctx.user, toId(ctx.params.id));
    if (sub.status !== 'in_progress') {
      return json(ctx.res, 200, { submission: publicSubmission(sub), server_now: ctx.now });
    }

    const body = bodyOf(ctx);
    const nowMs = now();
    const deadlineMs = Date.parse(sub.deadline_at);
    const deadlineIso = sub.deadline_at;

    if (body.reason === 'timeout' && nowMs >= deadlineMs - 2000) {
      // The client's server-synced timer ran out a moment before the server clock ticked past
      // the deadline; treat it as an automatic time-limit submission and score objective answers.
      tx(db, () => finalizeSubmissionInTx(db, sub.id, {
        status: 'auto_submitted', submittedAt: deadlineIso, autoSubmitted: true, reason: 'time_limit',
      }));
    } else {
      tx(db, () => finalizeSubmissionInTx(db, sub.id, {
        status: 'submitted', submittedAt: iso(nowMs), autoSubmitted: false, reason: null,
      }));
    }

    const fresh = db.prepare('SELECT * FROM exam_submissions WHERE id = ?').get(sub.id);
    return json(ctx.res, 200, { submission: publicSubmission(fresh), server_now: nowMs });
  });

  router.get('/api/student/exams/:id/result', student, (ctx) => {
    const examId = toId(ctx.params.id);
    const exam = scopeExam(db, ctx.user, examId);
    const sub = db.prepare('SELECT * FROM exam_submissions WHERE exam_id = ? AND student_id = ?').get(exam.id, ctx.user.id);
    if (!sub || sub.status === 'in_progress') {
      throw new HttpError(404, 'NO_SUBMISSION', 'You have not submitted this exam.');
    }
    if (!exam.results_released_at) {
      throw new HttpError(403, 'RESULTS_NOT_RELEASED', 'Results for this exam have not been released yet.');
    }

    const rows = db.prepare(`
      SELECT q.id AS question_id, q.position, q.question_text, q.question_type, q.options, q.correct_answer,
             q.max_marks, q.requires_diagram,
             COALESCE(a.answer_text, '') AS answer_text, a.selected_option, a.marks_awarded, a.faculty_comment,
             a.diagram_image, a.diagram_saved_at
      FROM exam_questions q
      LEFT JOIN submission_answers a ON a.question_id = q.id AND a.submission_id = ?
      WHERE q.exam_id = ? ORDER BY q.position, q.id
    `).all(sub.id, exam.id);

    const totalMax = round2(rows.reduce((n, r) => n + r.max_marks, 0));
    const obtained = rows.reduce((n, r) => n + (r.marks_awarded || 0), 0);

    return json(ctx.res, 200, {
      exam: {
        id: exam.id, title: exam.title, subject: exam.subject,
        branch: exam.branch || '', year: exam.year, section: exam.section || '',
        class_section: exam.class_section,
        start_at: exam.start_at, end_at: exam.end_at, duration_minutes: exam.duration_minutes,
        pass_mark: Number(exam.pass_mark) || 0,
      },
      released_at: exam.results_released_at,
      submission: publicSubmission(sub),
      questions: rows.map((r) => ({
        question_id: r.question_id, position: r.position, question_text: r.question_text,
        question_type: r.question_type === 'mcq' ? 'mcq' : 'essay',
        options: r.question_type === 'mcq' ? parseOptions(r.options) : [],
        correct_answer: r.question_type === 'mcq' ? (r.correct_answer || null) : null,
        max_marks: r.max_marks, requires_diagram: !!r.requires_diagram,
        answer_text: r.answer_text, selected_option: r.selected_option || null,
        marks_awarded: r.marks_awarded, faculty_comment: r.faculty_comment,
        diagram_image: r.diagram_image || null, diagram_saved_at: r.diagram_saved_at || null,
      })),
      total_obtained: round2(obtained),
      total_max: totalMax,
      pass_mark: round2(exam.pass_mark),
      passed: round2(obtained) >= Number(exam.pass_mark),
      server_now: ctx.now,
    });
  });

  /**
   * Exam alerts for the signed-in student. Each notification is delivered once
   * per student per exam and stored in student_notifications:
   *   - exam_started      → the exam window has just opened (students who haven't started yet)
   *   - exam_ending_soon  → 30 minutes before the exam window closes
   */
  router.get('/api/student/notifications', student, (ctx) => {
    const user = ctx.user;
    const nowMs = ctx.now;
    const exams = db.prepare(`
      SELECT e.id, e.title, e.start_at, e.end_at FROM exams e
      WHERE e.created_by_admin_id = ? AND lower(e.branch) = lower(?) AND e.year = ? AND e.status = 'live'
        AND (
          NOT EXISTS (SELECT 1 FROM exam_students es WHERE es.exam_id = e.id)
          OR EXISTS (SELECT 1 FROM exam_students es WHERE es.exam_id = e.id AND es.student_id = ?)
        )
      ORDER BY e.start_at, e.id
    `).all(user.college_admin_id, user.branch || '', Number(user.year), user.id);

    const seen = new Set(
      db.prepare('SELECT exam_id, type FROM student_notifications WHERE student_id = ?').all(user.id)
        .map((r) => `${r.exam_id}:${r.type}`),
    );
    const subs = new Map(
      db.prepare('SELECT exam_id, status FROM exam_submissions WHERE student_id = ?').all(user.id)
        .map((r) => [r.exam_id, r.status]),
    );
    const insert = db.prepare(`
      INSERT INTO student_notifications (student_id, exam_id, type, created_at)
      VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING
    `);

    const ts = iso(nowMs);
    const notifications = [];
    for (const exam of exams) {
      const startMs = Date.parse(exam.start_at);
      const endMs = Date.parse(exam.end_at);
      if (!(nowMs >= startMs && nowMs < endMs)) continue;

      const subStatus = subs.get(exam.id) || null;
      const finished = subStatus === 'submitted' || subStatus === 'auto_submitted';
      const endingSoon = nowMs >= endMs - ENDING_SOON_MS;

      let type = null;
      if (endingSoon) {
        if (!finished) type = 'exam_ending_soon';
      } else if (!subStatus) {
        type = 'exam_started';
      }
      if (!type || seen.has(`${exam.id}:${type}`)) continue;

      const res = insert.run(user.id, exam.id, type, ts);
      if (Number(res.changes) <= 0) continue;

      const minsLeft = Math.max(1, Math.ceil((endMs - nowMs) / 60000));
      notifications.push({
        exam_id: exam.id,
        type,
        title: exam.title,
        message: type === 'exam_started'
          ? `Exam started: “${exam.title}” is open now — go to My exams to begin.`
          : `Ending soon: “${exam.title}” closes in ${minsLeft} min — finish and submit your answers.`,
        end_at: exam.end_at,
        created_at: ts,
      });
    }

    return json(ctx.res, 200, { notifications, server_now: nowMs });
  });
}
