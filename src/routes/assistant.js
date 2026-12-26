import { json } from '../http.js';
import { bodyOf, HttpError, iso } from '../util.js';
import { answerAssistant, assistantSuggestions } from '../assistant.js';
import { suggestGrades } from '../gradingAssistant.js';

// Small in-memory rate limit per signed-in user: 30 questions per minute.
const buckets = new Map();
const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 30;

function checkRate(key, nowMs) {
  const cur = buckets.get(key);
  if (!cur || cur.resetAt <= nowMs) {
    buckets.set(key, { count: 1, resetAt: nowMs + WINDOW_MS });
    if (buckets.size > 5000) buckets.clear();
    return;
  }
  cur.count += 1;
  if (cur.count > MAX_PER_WINDOW) {
    throw new HttpError(429, 'RATE_LIMITED', 'You’re sending questions very quickly. Please wait a minute and try again.');
  }
}

// "grade all submissions", "grading assistant", "grade every answer against the model answer", …
const GRADING_INTENT = /\b(grad(e|ing)|mark(ing)?|score|scoring|evaluate)\b[\s\S]{0,80}\b(all|bulk|batch|every|entire|whole)\b[\s\S]{0,40}\b(answers?|submissions?|students?|responses?|papers?|scripts?)\b|\bgrading assistant\b|\b(grade|grading|mark|score)\b[\s\S]{0,40}\b(against|using|with)\b[\s\S]{0,30}\b(answer key|model answer|correct answer|key)\b|\bgrade (all|every|the submissions|submissions|answers)\b/i;

function short(text, max = 120) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * The ExamX Assistant: a small help chat for students and faculty.
 *
 * For students and ordinary faculty questions it only explains how the
 * platform works — a fixed offline knowledge base that never reads another
 * user's records, never returns exam answers and is silent while a student has
 * an exam attempt in progress.
 *
 * For faculty it also hosts the grading assistant: a structured, faculty-only
 * flow where the faculty member supplies the model / correct answer for one
 * question of their own exam, the assistant groups similar submitted answers
 * and proposes marks, and the faculty member reviews, adjusts and explicitly
 * saves them (nothing is ever written to marks without that explicit save).
 */
export function registerAssistantRoutes(router, { db, now }) {
  /* ------------------------------------------------------ grading assistant */

  function facultyExamQuestion(ctx, examIdRaw, qidRaw) {
    const examId = Number(examIdRaw);
    if (!Number.isInteger(examId) || examId <= 0) throw new HttpError(404, 'NOT_FOUND', 'Exam not found.');
    const exam = db.prepare('SELECT * FROM exams WHERE id = ? AND faculty_id = ?').get(examId, ctx.user.id);
    if (!exam) throw new HttpError(404, 'NOT_FOUND', 'Exam not found.');
    const qid = Number(qidRaw);
    if (!Number.isInteger(qid) || qid <= 0) throw new HttpError(404, 'NOT_FOUND', 'Question not found.');
    const q = db.prepare('SELECT * FROM exam_questions WHERE id = ? AND exam_id = ?').get(qid, exam.id);
    if (!q) throw new HttpError(404, 'NOT_FOUND', 'Question not found.');
    if (q.question_type === 'mcq') {
      throw new HttpError(400, 'OBJECTIVE_AUTO_GRADED', 'Multiple-choice questions are auto-graded against their saved correct answer, so the grading assistant is only needed for essay questions.');
    }
    return { exam, q };
  }

  function gradableExams(facultyId) {
    const exams = db.prepare(`
      SELECT e.id, e.title, e.subject, e.class_section, e.status, e.results_released_at,
             (SELECT COUNT(*) FROM exam_submissions s WHERE s.exam_id = e.id AND s.status != 'in_progress') AS submitted_count
      FROM exams e WHERE e.faculty_id = ? ORDER BY e.created_at DESC, e.id DESC
    `).all(facultyId).filter((e) => !e.results_released_at && e.submitted_count > 0);
    const qStmt = db.prepare(`
      SELECT q.id, q.position, q.question_text, q.max_marks, q.model_answer,
             (SELECT COUNT(*) FROM exam_submissions s WHERE s.exam_id = q.exam_id AND s.status != 'in_progress') AS submitted_count,
             (SELECT COUNT(*) FROM submission_answers a JOIN exam_submissions s ON s.id = a.submission_id
               WHERE s.exam_id = q.exam_id AND a.question_id = q.id AND s.status != 'in_progress'
                 AND TRIM(COALESCE(a.answer_text, '')) != '') AS answered_count
      FROM exam_questions q WHERE q.exam_id = ? AND q.question_type = 'essay' ORDER BY q.position, q.id
    `);
    return exams.map((e) => ({
      id: e.id, title: e.title, subject: e.subject, class_section: e.class_section,
      status: e.status, submitted_count: e.submitted_count,
      questions: qStmt.all(e.id).map((q) => ({
        id: q.id, position: q.position, question_text: q.question_text, max_marks: q.max_marks,
        submitted_count: q.submitted_count, answered_count: q.answered_count,
        has_model_answer: !!q.model_answer,
      })),
    }));
  }

  function handleGrading(ctx, grading) {
    const out = (reply, payload) => json(ctx.res, 200, {
      reply, blocked: null, grading: payload,
      suggestions: assistantSuggestions('faculty'), server_now: ctx.now,
    });

    const g = grading && typeof grading === 'object' ? grading : null;
    if (!g) {
      const exams = gradableExams(ctx.user.id);
      if (!exams.length) {
        return out(
          'There are no submitted answers waiting for grading right now. Once students submit an exam you have not released yet, ask me again and I’ll help you grade its answers in bulk.',
          { stage: 'none' },
        );
      }
      return out(
        'Let’s grade in bulk. Pick an exam and a question, then give me the model / correct answer — I’ll group similar submissions and suggest marks for you to review. Nothing is saved until you approve it.',
        { stage: 'select', exams },
      );
    }

    const action = String(g.action || '');

    if (action === 'select') {
      const { exam, q } = facultyExamQuestion(ctx, g.exam_id, g.question_id);
      if (exam.results_released_at) {
        throw new HttpError(409, 'RESULTS_RELEASED', 'Results for this exam have been released, so grading is locked.');
      }
      const counts = db.prepare(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(CASE WHEN TRIM(COALESCE(a.answer_text, '')) != '' THEN 1 ELSE 0 END), 0) AS answered
        FROM exam_submissions s
        LEFT JOIN submission_answers a ON a.submission_id = s.id AND a.question_id = ?
        WHERE s.exam_id = ? AND s.status != 'in_progress'
      `).get(q.id, exam.id);
      return out(
        `Question ${q.position} (${q.max_marks} marks): “${short(q.question_text, 160)}” — ${counts.total} submitted answer${counts.total === 1 ? '' : 's'} (${counts.answered} non-blank). Paste or type the model / correct answer below, then choose “Grade all submissions”.`,
        {
          stage: 'model_answer', exam_id: exam.id, exam_title: exam.title,
          question_id: q.id, position: q.position, question_text: q.question_text,
          max_marks: q.max_marks, model_answer: q.model_answer || '',
          submitted_count: counts.total, answered_count: counts.answered,
        },
      );
    }

    if (action === 'propose') {
      const { exam, q } = facultyExamQuestion(ctx, g.exam_id, g.question_id);
      if (exam.results_released_at) {
        throw new HttpError(409, 'RESULTS_RELEASED', 'Results for this exam have been released, so grading is locked.');
      }
      const modelAnswer = typeof g.model_answer === 'string' ? g.model_answer.trim() : '';
      if (modelAnswer.length < 5) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Paste or type the model / correct answer first.', { field: 'model_answer' });
      }
      if (modelAnswer.length > 20000) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'The model answer is too long (20,000 characters max).', { field: 'model_answer' });
      }
      // The model answer is kept on the question so it is reused next time.
      db.prepare('UPDATE exam_questions SET model_answer = ? WHERE id = ?').run(modelAnswer, q.id);

      const answers = db.prepare(`
        SELECT s.id AS submission_id, st.name AS student_name, st.roll_number,
               COALESCE(a.answer_text, '') AS answer_text, a.marks_awarded AS current_marks
        FROM exam_submissions s
        JOIN students st ON st.id = s.student_id
        LEFT JOIN submission_answers a ON a.submission_id = s.id AND a.question_id = ?
        WHERE s.exam_id = ? AND s.status != 'in_progress'
        ORDER BY LOWER(st.name), LOWER(st.roll_number)
      `).all(q.id, exam.id);
      if (!answers.length) {
        throw new HttpError(409, 'NO_SUBMISSIONS', 'No submitted answers to grade yet for this exam.');
      }

      const result = suggestGrades({ answers, modelAnswer, maxMarks: q.max_marks });
      return out(
        `I compared ${result.student_count} submitted answer${result.student_count === 1 ? '' : 's'} with your model answer and grouped them into ${result.group_count} group${result.group_count === 1 ? '' : 's'}. Review the suggested marks below and adjust any of them — nothing is saved until you click “Save marks”.`,
        {
          ...result,
          stage: 'review', exam_id: exam.id, exam_title: exam.title,
          question_id: q.id, position: q.position, question_text: q.question_text,
          model_answer: modelAnswer,
        },
      );
    }

    if (action === 'apply') {
      const { exam, q } = facultyExamQuestion(ctx, g.exam_id, g.question_id);
      if (exam.results_released_at) {
        throw new HttpError(409, 'RESULTS_RELEASED', 'Results for this exam have been released, so grading is locked.');
      }
      if (!Array.isArray(g.marks) || g.marks.length === 0) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'No marks were sent to save.', { field: 'marks' });
      }
      if (g.marks.length > 1000) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Too many marks in one request.', { field: 'marks' });
      }
      const subs = new Map(db.prepare('SELECT id, status FROM exam_submissions WHERE exam_id = ?').all(exam.id).map((s) => [s.id, s]));
      const current = new Map(db.prepare('SELECT submission_id, marks_awarded FROM submission_answers WHERE question_id = ?').all(q.id)
        .map((r) => [r.submission_id, r.marks_awarded]));
      const seen = new Set();
      const updates = g.marks.map((m) => {
        const submissionId = Number(m && m.submission_id);
        const sub = subs.get(submissionId);
        if (!sub) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'One of the marks refers to a submission that is not part of this exam.', { field: 'marks' });
        }
        if (seen.has(submissionId)) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'The same submission was sent twice.', { field: 'marks' });
        }
        seen.add(submissionId);
        if (sub.status === 'in_progress') {
          throw new HttpError(409, 'SUBMISSION_IN_PROGRESS', 'A student’s attempt is still in progress and cannot be graded yet.');
        }
        const raw = m.marks_awarded;
        if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean' || typeof raw === 'object') {
          throw new HttpError(400, 'VALIDATION_ERROR', `Enter a valid mark (0–${q.max_marks}) for every reviewed student.`, { field: 'marks' });
        }
        const n = Number(raw);
        if (!Number.isFinite(n)) {
          throw new HttpError(400, 'VALIDATION_ERROR', `Enter a valid mark (0–${q.max_marks}) for every reviewed student.`, { field: 'marks' });
        }
        if (n < 0 || n > q.max_marks) {
          throw new HttpError(400, 'VALIDATION_ERROR', `Marks for Question ${q.position} must be between 0 and ${q.max_marks}.`, { field: 'marks' });
        }
        return { submission_id: submissionId, marks_awarded: Math.round(n * 100) / 100 };
      });

      const ts = iso(now());
      let replaced = 0;
      db.exec('BEGIN');
      try {
        const upd = db.prepare('UPDATE submission_answers SET marks_awarded = ?, updated_at = ? WHERE submission_id = ? AND question_id = ?');
        for (const u of updates) {
          const prev = current.get(u.submission_id);
          if (prev !== null && prev !== undefined) replaced += 1;
          upd.run(u.marks_awarded, ts, u.submission_id, q.id);
        }
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        throw err;
      }

      return out(
        `Saved marks for ${updates.length} student${updates.length === 1 ? '' : 's'} on Question ${q.position}${replaced ? ` (replacing ${replaced} existing mark${replaced === 1 ? '' : 's'})` : ''}. You can still adjust them on the grading page before you release results.`,
        { stage: 'done', exam_id: exam.id, question_id: q.id, position: q.position, applied: updates.length, replaced },
      );
    }

    throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown grading action.');
  }

  /* ------------------------------------------------------------ chat endpoint */

  router.post('/api/assistant/chat', (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
    if (ctx.user.role !== 'student' && ctx.user.role !== 'faculty') {
      throw new HttpError(403, 'FORBIDDEN', 'The ExamX Assistant is available to students and faculty.');
    }

    const body = bodyOf(ctx);
    const hasGradingPayload = body.grading !== undefined && body.grading !== null;

    // The grading assistant is faculty-only.
    if (hasGradingPayload && ctx.user.role !== 'faculty') {
      throw new HttpError(403, 'FORBIDDEN', 'The grading assistant is available to faculty only.');
    }

    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const isGradingIntent = ctx.user.role === 'faculty' && !hasGradingPayload && !!message && GRADING_INTENT.test(message);
    if (!hasGradingPayload && !isGradingIntent) {
      if (!message) throw new HttpError(400, 'VALIDATION_ERROR', 'Type a question for the assistant.');
      if (message.length > 1000) throw new HttpError(400, 'VALIDATION_ERROR', 'Please keep questions under 1,000 characters.');
    }

    checkRate(`${ctx.user.role}:${ctx.user.id}`, ctx.now);

    if (ctx.user.role === 'faculty' && (hasGradingPayload || isGradingIntent)) {
      return handleGrading(ctx, hasGradingPayload ? body.grading : null);
    }

    // The only database read for general chat: does this student currently have
    // an exam in progress? (No answers, marks, names or records are ever loaded.)
    let hasActiveExam = false;
    if (ctx.user.role === 'student') {
      hasActiveExam = !!db.prepare(
        "SELECT id FROM exam_submissions WHERE student_id = ? AND status = 'in_progress' LIMIT 1",
      ).get(ctx.user.id);
    }

    const out = answerAssistant(message, {
      role: ctx.user.role,
      hasActiveExam,
      userName: ctx.user.name,
    });

    return json(ctx.res, 200, {
      reply: out.reply,
      blocked: out.blocked,
      suggestions: assistantSuggestions(ctx.user.role),
      server_now: ctx.now,
    });
  });
}
