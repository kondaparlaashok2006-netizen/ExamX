import { json } from '../http.js';
import { bodyOf, HttpError } from '../util.js';
import { answerAssistant, assistantSuggestions } from '../assistant.js';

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

/**
 * The ExamX Assistant: a small help chat for students and faculty.
 * It only explains how the platform works; it never reads another user's
 * records, never returns exam answers and is silent while a student has an
 * exam attempt in progress.
 */
export function registerAssistantRoutes(router, { db, now }) {
  router.post('/api/assistant/chat', (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
    if (ctx.user.role !== 'student' && ctx.user.role !== 'faculty') {
      throw new HttpError(403, 'FORBIDDEN', 'The ExamX Assistant is available to students and faculty.');
    }

    const body = bodyOf(ctx);
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) throw new HttpError(400, 'VALIDATION_ERROR', 'Type a question for the assistant.');
    if (message.length > 1000) throw new HttpError(400, 'VALIDATION_ERROR', 'Please keep questions under 1,000 characters.');

    checkRate(`${ctx.user.role}:${ctx.user.id}`, ctx.now);

    // The only database read: does this student currently have an exam in progress?
    // (No answers, marks, names or records are ever loaded for the assistant.)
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
