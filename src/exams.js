import { iso, tx } from './util.js';

export const VIOLATION_TYPES = ['tab_switch', 'window_blur', 'paste_attempt', 'fullscreen_exit'];

export function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function parseOptions(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((o) => String(o ?? '')) : [];
  } catch {
    return [];
  }
}

/** Auto-score every multiple-choice answer of a submission against the saved correct answers. */
export function evaluateObjectiveAnswers(db, submissionId, tsIso) {
  const rows = db.prepare(`
    SELECT a.id, a.selected_option, q.correct_answer, q.max_marks
    FROM submission_answers a
    JOIN exam_questions q ON q.id = a.question_id
    WHERE a.submission_id = ? AND q.question_type = 'mcq'
  `).all(submissionId);
  if (!rows.length) return 0;
  const upd = db.prepare('UPDATE submission_answers SET marks_awarded = ?, updated_at = ? WHERE id = ?');
  const ts = tsIso || iso(Date.now());
  for (const r of rows) {
    const selected = String(r.selected_option || '').toUpperCase();
    const correct = String(r.correct_answer || '').toUpperCase();
    const marks = selected && correct && selected === correct ? round2(r.max_marks) : 0;
    upd.run(marks, ts, r.id);
  }
  return rows.length;
}

/**
 * Finalise an in-progress attempt inside an existing transaction (or without one
 * when the caller manages it): mark it submitted/auto-submitted and auto-score
 * its multiple-choice answers. Unanswered and wrong MCQs score 0 (the app has no
 * negative marking).
 */
export function finalizeSubmissionInTx(db, submissionId, {
  status = 'submitted', submittedAt, autoSubmitted = false, reason = null,
} = {}) {
  const ts = submittedAt || iso(Date.now());
  const st = status === 'auto_submitted' ? 'auto_submitted' : 'submitted';
  db.prepare(`
    UPDATE exam_submissions
    SET status = ?, auto_submitted = ?, submitted_at = ?, auto_submit_reason = ?
    WHERE id = ? AND status = 'in_progress'
  `).run(st, autoSubmitted ? 1 : 0, ts, autoSubmitted ? reason : null, submissionId);
  evaluateObjectiveAnswers(db, submissionId, ts);
}

/** Same as finalizeSubmissionInTx but wraps the update in its own transaction. */
export function finalizeSubmission(db, submissionId, opts) {
  tx(db, () => finalizeSubmissionInTx(db, submissionId, opts));
}

/**
 * Server-side clock enforcement. Called before every API request:
 *  1. Any in-progress attempt whose deadline (personal timer OR exam window end,
 *     whichever is earlier) has passed is auto-submitted and its objective
 *     answers are scored.
 *  2. Any live exam whose window has ended is closed.
 */
export function sweepExpired(db, nowMs) {
  const nowIso = iso(nowMs);

  const overdue = db.prepare(`
    SELECT s.id, s.deadline_at, e.end_at
    FROM exam_submissions s
    JOIN exams e ON e.id = s.exam_id
    WHERE s.status = 'in_progress' AND s.deadline_at <= ?
  `).all(nowIso);

  if (overdue.length) {
    tx(db, () => {
      for (const row of overdue) {
        const deadline = Date.parse(row.deadline_at);
        const examEnd = Date.parse(row.end_at);
        const reason = examEnd <= deadline ? 'exam_window_closed' : 'time_limit';
        finalizeSubmissionInTx(db, row.id, {
          status: 'auto_submitted', submittedAt: row.deadline_at, autoSubmitted: true, reason,
        });
      }
    });
  }

  db.prepare(`
    UPDATE exams SET status = 'closed', closed_at = end_at, updated_at = ?
    WHERE status = 'live' AND end_at <= ?
  `).run(nowIso, nowIso);

  // Housekeeping: drop expired sessions.
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
}

export function publicSubmission(s) {
  return {
    id: s.id,
    exam_id: s.exam_id,
    student_id: s.student_id,
    status: s.status,
    started_at: s.started_at,
    deadline_at: s.deadline_at,
    submitted_at: s.submitted_at || null,
    auto_submitted: !!s.auto_submitted,
    auto_submit_reason: s.auto_submit_reason || null,
    violation_count: s.violation_count,
  };
}

export function publicExam(e) {
  return {
    id: e.id,
    title: e.title,
    subject: e.subject,
    branch: e.branch || '',
    year: e.year,
    section: e.section || '',
    class_section: e.class_section,
    start_at: e.start_at,
    end_at: e.end_at,
    duration_minutes: e.duration_minutes,
    violation_threshold: e.violation_threshold,
    pass_mark: Number(e.pass_mark) || 0,
    status: e.status,
    results_released: !!e.results_released_at,
    results_released_at: e.results_released_at || null,
    published_at: e.published_at || null,
    closed_at: e.closed_at || null,
    created_at: e.created_at,
    updated_at: e.updated_at,
  };
}

/** Effective state of an exam from a student's point of view. */
export function studentExamState(exam, submission, nowMs) {
  if (submission && submission.status !== 'in_progress') return 'submitted';
  if (exam.status === 'draft') return 'hidden';
  if (nowMs < Date.parse(exam.start_at)) return exam.status === 'live' ? 'not_open' : 'closed';
  if (exam.status !== 'live') return 'closed';
  if (nowMs >= Date.parse(exam.end_at)) return 'closed';
  return 'open';
}

/** Questions as students see them: never includes the correct answer or faculty model answer. */
export function examQuestions(db, examId) {
  return db.prepare(`
    SELECT id, position, question_text, question_type, options, max_marks, requires_diagram
    FROM exam_questions WHERE exam_id = ? ORDER BY position, id
  `).all(examId).map((q) => ({
    id: q.id,
    position: q.position,
    question_text: q.question_text,
    question_type: q.question_type === 'mcq' ? 'mcq' : 'essay',
    options: q.question_type === 'mcq' ? parseOptions(q.options) : [],
    max_marks: q.max_marks,
    requires_diagram: !!q.requires_diagram,
  }));
}

/** Questions for the owning faculty member, including options, correct answer and model answer. */
export function examQuestionsWithKeys(db, examId) {
  return db.prepare(`
    SELECT id, position, question_text, question_type, options, correct_answer, max_marks, requires_diagram, model_answer
    FROM exam_questions WHERE exam_id = ? ORDER BY position, id
  `).all(examId).map((q) => ({
    id: q.id,
    position: q.position,
    question_text: q.question_text,
    question_type: q.question_type === 'mcq' ? 'mcq' : 'essay',
    options: q.question_type === 'mcq' ? parseOptions(q.options) : [],
    correct_answer: q.question_type === 'mcq' ? (q.correct_answer || null) : null,
    max_marks: q.max_marks,
    requires_diagram: !!q.requires_diagram,
    model_answer: q.model_answer || null,
  }));
}

export function submissionAnswers(db, submissionId) {
  return db.prepare(`
    SELECT question_id, answer_text, selected_option, diagram_image, diagram_saved_at
    FROM submission_answers WHERE submission_id = ?
  `).all(submissionId);
}

export function submissionViolations(db, submissionId) {
  return db.prepare('SELECT id, type, occurred_at FROM violation_log WHERE submission_id = ? ORDER BY id').all(submissionId);
}

/** Full state needed by the student exam room (start / resume / reload). */
export function buildSession(db, submission, nowMs) {
  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(submission.exam_id);
  const questions = examQuestions(db, exam.id);
  const answers = submissionAnswers(db, submission.id);
  const violations = submissionViolations(db, submission.id);
  return {
    submission: publicSubmission(submission),
    exam: {
      id: exam.id, title: exam.title, subject: exam.subject,
      branch: exam.branch || '', year: exam.year, section: exam.section || '',
      class_section: exam.class_section,
      start_at: exam.start_at, end_at: exam.end_at, duration_minutes: exam.duration_minutes,
      violation_threshold: exam.violation_threshold, status: exam.status,
      results_released: !!exam.results_released_at,
    },
    questions,
    answers,
    violations,
    deadline_at: submission.deadline_at,
    threshold: exam.violation_threshold,
    results_released: !!exam.results_released_at,
    server_now: nowMs,
  };
}
