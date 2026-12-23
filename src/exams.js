import { iso, tx } from './util.js';

export const VIOLATION_TYPES = ['tab_switch', 'window_blur', 'paste_attempt', 'fullscreen_exit'];

/**
 * Server-side clock enforcement. Called before every API request:
 *  1. Any in-progress attempt whose deadline (personal timer OR exam window end,
 *     whichever is earlier) has passed is auto-submitted.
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
    const lock = db.prepare(`
      UPDATE exam_submissions
      SET status = 'auto_submitted', auto_submitted = 1, submitted_at = ?, auto_submit_reason = ?
      WHERE id = ? AND status = 'in_progress'
    `);
    tx(db, () => {
      for (const row of overdue) {
        const deadline = Date.parse(row.deadline_at);
        const examEnd = Date.parse(row.end_at);
        const reason = examEnd <= deadline ? 'exam_window_closed' : 'time_limit';
        lock.run(row.deadline_at, reason, row.id);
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

/** Questions as students see them: never includes the faculty model answer. */
export function examQuestions(db, examId) {
  return db.prepare(`
    SELECT id, position, question_text, max_marks, requires_diagram
    FROM exam_questions WHERE exam_id = ? ORDER BY position, id
  `).all(examId);
}

/** Questions for the owning faculty member, including the model / correct answer. */
export function examQuestionsWithKeys(db, examId) {
  return db.prepare(`
    SELECT id, position, question_text, max_marks, requires_diagram, model_answer
    FROM exam_questions WHERE exam_id = ? ORDER BY position, id
  `).all(examId);
}

export function submissionAnswers(db, submissionId) {
  return db.prepare('SELECT question_id, answer_text, diagram_image, diagram_saved_at FROM submission_answers WHERE submission_id = ?').all(submissionId);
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
