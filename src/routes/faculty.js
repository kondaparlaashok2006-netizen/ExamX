import { classLabel, collegeDomain, requireRole, revokeUserSessions } from '../auth.js';
import { generateStudentPassword, hashPassword } from '../crypto.js';
import {
  examQuestions, examQuestionsWithKeys, finalizeSubmissionInTx, publicExam, publicSubmission,
  round2, submissionViolations,
} from '../exams.js';
import { json, sendBuffer } from '../http.js';
import {
  buildCredentialsXlsx, buildQuestionsTemplateXlsx, buildResultsXlsx, buildStudentTemplateXlsx,
  parseQuestionFile, parseStudentFile,
} from '../importParsers.js';
import {
  bodyOf, HttpError, iso, normBranch, optEmail, reqBranch, reqDate, reqEmail, reqInt, reqPassword,
  reqString, reqYear, toId, tx,
} from '../util.js';
import { ensureEmailAvailable } from '../users.js';

const ROLL_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Faculty only see and manage students of their own branch (all years). */
function ownStudent(db, faculty, studentId) {
  const row = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
  const sameCollege = row && faculty.college_admin_id && Number(row.created_by_admin_id) === Number(faculty.college_admin_id);
  if (!row || !sameCollege || !faculty.branch || String(row.branch || '').toLowerCase() !== String(faculty.branch).toLowerCase()) {
    throw new HttpError(404, 'NOT_FOUND', 'Student not found.');
  }
  return row;
}

/** Faculty only see and manage exams of their own branch (created by them). */
function ownExam(db, faculty, examId) {
  const row = db.prepare('SELECT * FROM exams WHERE id = ? AND faculty_id = ?').get(examId, faculty.id);
  const sameCollege = row && faculty.college_admin_id && Number(row.created_by_admin_id) === Number(faculty.college_admin_id);
  if (!row || !sameCollege || !faculty.branch || String(row.branch || '').toLowerCase() !== String(faculty.branch).toLowerCase()) {
    throw new HttpError(404, 'NOT_FOUND', 'Exam not found.');
  }
  return row;
}

function ownSubmission(db, faculty, submissionId) {
  const row = db.prepare(`
    SELECT s.*, e.branch AS exam_branch, e.created_by_admin_id AS exam_admin_id FROM exam_submissions s JOIN exams e ON e.id = s.exam_id
    WHERE s.id = ? AND e.faculty_id = ?
  `).get(submissionId, faculty.id);
  const sameCollege = row && faculty.college_admin_id && Number(row.exam_admin_id) === Number(faculty.college_admin_id);
  if (!row || !sameCollege || !faculty.branch || String(row.exam_branch || '').toLowerCase() !== String(faculty.branch).toLowerCase()) {
    throw new HttpError(404, 'NOT_FOUND', 'Submission not found.');
  }
  return row;
}

function requireFacultyBranch(faculty) {
  const branch = String(faculty.branch || '').trim();
  if (!branch) {
    throw new HttpError(400, 'NO_BRANCH', 'Your faculty account has no branch yet. Ask your administrator to assign your branch.');
  }
  return branch;
}

function publicStudent(row) {
  return {
    id: row.id, name: row.name, roll_number: row.roll_number, username: row.roll_number,
    email: row.email, branch: row.branch || '', year: row.year, section: row.section || '',
    class_section: row.class_section, is_active: !!row.is_active, created_at: row.created_at,
  };
}

function deriveStudentEmail(roll, domain) {
  const local = String(roll || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '').replace(/^[._-]+|[._-]+$/g, '') || 'student';
  return `${local}@${domain}`;
}

function credentialOut(row, password) {
  return {
    id: row.id, name: row.name, roll_number: row.roll_number, username: row.roll_number,
    branch: row.branch || '', year: row.year, email: row.email, password,
    class_section: row.class_section,
  };
}

/* ------------------------------------------------------------ roster import */

function validateRosterRows(db, branch, year, rawRows, adminId) {
  const domain = collegeDomain(db, adminId);
  const rows = rawRows.map((raw, idx) => {
    const r = raw && typeof raw === 'object' ? raw : {};
    const name = typeof r.name === 'string' ? r.name.trim().replace(/\s+/g, ' ') : '';
    const roll = r.roll_number === undefined || r.roll_number === null ? '' : String(r.roll_number).trim();
    const enteredEmail = typeof r.email === 'string' ? r.email.trim().toLowerCase() : '';
    const generatedEmail = roll && !enteredEmail ? deriveStudentEmail(roll, domain) : '';
    const finalEmail = enteredEmail || generatedEmail;
    const errors = {};
    if (!name) errors.name = 'Name is missing.';
    else if (name.length > 80) errors.name = 'Name is too long (80 characters max).';
    if (!roll) errors.roll_number = 'Roll number is missing.';
    else if (roll.length < 2 || roll.length > 40) errors.roll_number = 'Roll number must be 2–40 characters.';
    else if (!ROLL_RE.test(roll)) errors.roll_number = 'Roll number may only contain letters, digits, dots, dashes, underscores or slashes.';
    if (enteredEmail && !EMAIL_RE.test(enteredEmail)) errors.email = 'Enter a valid email address.';
    return {
      row_number: Number.isInteger(r.row_number) && r.row_number > 0 ? r.row_number : idx + 1,
      name, roll_number: roll, email: enteredEmail,
      generated_email: generatedEmail,
      final_email: finalEmail,
      email_generated: !!generatedEmail,
      errors,
      duplicate_in_file: false,
      duplicate_existing: false,
    };
  });

  const rollCounts = new Map();
  const emailCounts = new Map();
  for (const r of rows) {
    if (r.roll_number) {
      const k = r.roll_number.toLowerCase();
      rollCounts.set(k, (rollCounts.get(k) || 0) + 1);
    }
    if (r.final_email) {
      const k = r.final_email.toLowerCase();
      emailCounts.set(k, (emailCounts.get(k) || 0) + 1);
    }
  }
  const rollStmt = db.prepare('SELECT id, branch, year FROM students WHERE lower(roll_number) = lower(?) AND created_by_admin_id = ?');
  const emailStmt = db.prepare('SELECT id FROM students WHERE lower(email) = lower(?)');
  const facultyEmailStmt = db.prepare('SELECT id FROM faculty WHERE lower(email) = lower(?)');
  const adminEmailStmt = db.prepare('SELECT id FROM admins WHERE lower(email) = lower(?)');

  for (const r of rows) {
    if (r.roll_number && (rollCounts.get(r.roll_number.toLowerCase()) || 0) > 1) {
      r.duplicate_in_file = true;
      if (!r.errors.roll_number) r.errors.roll_number = 'Duplicate roll number in this file.';
    }
    if (r.final_email && (emailCounts.get(r.final_email.toLowerCase()) || 0) > 1) {
      if (!r.errors.email) r.errors.email = 'Duplicate email in this file.';
    }
    if (r.roll_number) {
      const existing = rollStmt.get(r.roll_number, adminId);
      if (existing) {
        r.duplicate_existing = true;
        if (!r.errors.roll_number) r.errors.roll_number = 'A student with this roll number already exists.';
      }
    }
    if (!r.errors.email && r.final_email) {
      if (emailStmt.get(r.final_email) || facultyEmailStmt.get(r.final_email) || adminEmailStmt.get(r.final_email)) {
        r.duplicate_existing = true;
        r.errors.email = 'An account with this email already exists.';
      }
    }
    r.valid = Object.keys(r.errors).length === 0;
  }
  return rows;
}

function previewRowOut(r) {
  return {
    row_number: r.row_number,
    name: r.name,
    roll_number: r.roll_number,
    email: r.email,
    generated_email: r.generated_email,
    final_email: r.final_email,
    email_generated: r.email_generated,
    errors: r.errors,
    duplicate_in_file: r.duplicate_in_file,
    duplicate_existing: r.duplicate_existing,
    valid: r.valid,
  };
}

function decodeUpload(filename, dataBase64) {
  if (typeof filename !== 'string' || !filename.trim()) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Choose a file to upload.', { field: 'file' });
  }
  if (typeof dataBase64 !== 'string' || !dataBase64.trim()) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'The uploaded file is empty.', { field: 'file' });
  }
  let b64 = dataBase64.trim();
  const comma = b64.startsWith('data:') ? b64.indexOf(',') : -1;
  if (comma >= 0) b64 = b64.slice(comma + 1);
  let buffer;
  try {
    buffer = Buffer.from(b64, 'base64');
  } catch {
    throw new HttpError(400, 'VALIDATION_ERROR', 'The uploaded file could not be read.', { field: 'file' });
  }
  if (!buffer.length) throw new HttpError(400, 'VALIDATION_ERROR', 'The uploaded file is empty.', { field: 'file' });
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The uploaded file is too large (10 MB max).', { field: 'file' });
  }
  return { filename: filename.trim(), buffer };
}

function createStudentsFromRows(db, faculty, branch, year, validatedRows, tsIso, commonPassword = null) {
  const ts = tsIso || iso(Date.now());
  const created = [];
  const adminId = faculty.college_admin_id;
  const ins = db.prepare(`
    INSERT INTO students (faculty_id, name, roll_number, email, password_hash, password_set_at,
                          branch, year, section, class_section, is_active, created_by_admin_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, 1, ?, ?, ?)
  `);
  for (const r of validatedRows) {
    const password = commonPassword || generateStudentPassword();
    const res = ins.run(
      faculty.id, r.name, r.roll_number, r.final_email, hashPassword(password), ts,
      branch, year, classLabel(branch, year, ''), adminId, ts, ts,
    );
    const row = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(res.lastInsertRowid));
    created.push({ row, credentials: credentialOut(row, password) });
  }
  return created;
}

/* ---------------------------------------------------------------- exam input */

function normaliseQuestion(q, i) {
  const label = `Question ${i + 1}`;
  if (!q || typeof q !== 'object') {
    throw new HttpError(400, 'VALIDATION_ERROR', `${label} is missing.`, { field: 'questions' });
  }
  const question_text = reqString(q.question_text, 'questions', `${label} text`, { max: 5000 });
  const max_marks = reqInt(q.max_marks, 'questions', `${label} max marks`, { min: 1, max: 1000 });
  const rawType = String(q.question_type || '').trim().toLowerCase();
  const hasOptions = Array.isArray(q.options) && q.options.length > 0;
  const isMcq = rawType === 'mcq' || rawType === 'objective' || rawType === 'multiple choice' || (!rawType && hasOptions);
  if (rawType && !['mcq', 'objective', 'multiple choice', 'essay', 'subjective', 'descriptive', 'long'].includes(rawType)) {
    throw new HttpError(400, 'VALIDATION_ERROR', `${label} type must be multiple choice (mcq) or essay.`, { field: 'questions' });
  }
  let model_answer = null;
  if (q.model_answer !== undefined && q.model_answer !== null) {
    if (typeof q.model_answer !== 'string') {
      throw new HttpError(400, 'VALIDATION_ERROR', `${label} model answer must be text.`, { field: 'questions' });
    }
    const trimmed = q.model_answer.trim();
    if (trimmed.length > 20000) {
      throw new HttpError(400, 'VALIDATION_ERROR', `${label} model answer is too long (20,000 characters max).`, { field: 'questions' });
    }
    model_answer = trimmed || null;
  }
  const requires_diagram = !!q.requires_diagram;

  if (!isMcq) {
    return { question_text, question_type: 'essay', options: [], correct_answer: null, max_marks, requires_diagram, model_answer };
  }

  if (!Array.isArray(q.options)) {
    throw new HttpError(400, 'VALIDATION_ERROR', `${label} needs a list of options.`, { field: 'questions' });
  }
  if (q.options.length < 2 || q.options.length > 6) {
    throw new HttpError(400, 'VALIDATION_ERROR', `${label} needs between 2 and 6 options.`, { field: 'questions' });
  }
  const options = q.options.map((opt) => {
    if (typeof opt !== 'string' || !opt.trim()) {
      throw new HttpError(400, 'VALIDATION_ERROR', `${label} has an empty option.`, { field: 'questions' });
    }
    if (opt.trim().length > 500) {
      throw new HttpError(400, 'VALIDATION_ERROR', `${label} has an option longer than 500 characters.`, { field: 'questions' });
    }
    return opt.trim();
  });
  const seen = new Set();
  for (const opt of options) {
    const k = opt.toLowerCase();
    if (seen.has(k)) {
      throw new HttpError(400, 'VALIDATION_ERROR', `${label} has duplicate options.`, { field: 'questions' });
    }
    seen.add(k);
  }
  const letters = 'ABCDEF'.slice(0, options.length);
  let correctRaw = q.correct_answer;
  if (correctRaw === undefined || correctRaw === null || String(correctRaw).trim() === '') {
    throw new HttpError(400, 'VALIDATION_ERROR', `${label} needs a correct answer.`, { field: 'questions' });
  }
  correctRaw = String(correctRaw).trim();
  let correct = null;
  const upper = correctRaw.toUpperCase();
  if (/^[A-F]$/.test(upper) && letters.includes(upper)) correct = upper;
  else if (/^[1-6]$/.test(upper) && Number(upper) <= options.length) correct = letters[Number(upper) - 1];
  else {
    const idx = options.findIndex((o) => o.toLowerCase() === correctRaw.toLowerCase());
    if (idx >= 0) correct = letters[idx];
  }
  if (!correct) {
    throw new HttpError(400, 'VALIDATION_ERROR', `${label} correct answer must be an option letter (${letters.split('').join(', ')}) or one of the options.`, { field: 'questions' });
  }
  return {
    question_text, question_type: 'mcq', options, correct_answer: correct, max_marks, requires_diagram, model_answer,
  };
}

function parseExamInput(db, body, nowMs, branch, adminId) {
  const title = reqString(body.title, 'title', 'Test name', { max: 120 });
  const subject = reqString(body.subject, 'subject', 'Subject', { max: 80 });
  const year = reqYear(body.year, 'year', 'Year');
  if (body.branch !== undefined && body.branch !== null && String(body.branch).trim() !== ''
    && normBranch(body.branch).toLowerCase() !== branch.toLowerCase()) {
    throw new HttpError(400, 'VALIDATION_ERROR', `Tests belong to your branch (${branch}); the branch cannot be changed.`, { field: 'branch' });
  }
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
    throw new HttpError(400, 'VALIDATION_ERROR', 'Add at least one question.', { field: 'questions' });
  }
  if (rawQuestions.length > 100) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'An exam can have at most 100 questions.', { field: 'questions' });
  }
  const questions = rawQuestions.map((q, i) => normaliseQuestion(q, i));
  const totalMarks = questions.reduce((sum, q) => sum + q.max_marks, 0);
  let pass_mark = totalMarks * 0.4;
  if (body.pass_mark !== undefined && body.pass_mark !== null && body.pass_mark !== '') {
    const rawPassMark = typeof body.pass_mark === 'string' ? body.pass_mark.trim() : body.pass_mark;
    pass_mark = typeof rawPassMark === 'number' ? rawPassMark : Number(rawPassMark);
    if (!Number.isFinite(pass_mark) || pass_mark < 0 || pass_mark > totalMarks) {
      throw new HttpError(400, 'VALIDATION_ERROR', `Pass marks must be between 0 and the total marks (${totalMarks}).`, { field: 'pass_mark' });
    }
    pass_mark = round2(pass_mark);
  }

  let studentIds = [];
  if (body.student_ids !== undefined && body.student_ids !== null) {
    if (!Array.isArray(body.student_ids)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'student_ids must be a list.', { field: 'student_ids' });
    }
    if (body.student_ids.length > 1000) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Too many selected students in one test.', { field: 'student_ids' });
    }
    const seen = new Set();
    for (const raw of body.student_ids) {
      const sid = Number(raw);
      if (!Number.isInteger(sid) || sid <= 0) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'One of the selected students is invalid.', { field: 'student_ids' });
      }
      if (seen.has(sid)) continue;
      seen.add(sid);
      const st = db.prepare('SELECT id, branch, year FROM students WHERE id = ? AND created_by_admin_id = ?').get(sid, adminId);
      if (!st || !branch || String(st.branch || '').toLowerCase() !== branch.toLowerCase() || Number(st.year) !== year) {
        throw new HttpError(400, 'VALIDATION_ERROR',
          `Selected students must belong to ${classLabel(branch, year, '')} (your branch and the selected year).`,
          { field: 'student_ids' });
      }
    }
    studentIds = [...seen];
  }

  return {
    title, subject, branch, year, section: '',
    class_section: classLabel(branch, year, ''),
    start_at: iso(startMs), end_at: iso(endMs),
    duration_minutes, violation_threshold, pass_mark, questions, student_ids: studentIds,
  };
}

function saveQuestions(db, examId, questions) {
  db.prepare('DELETE FROM exam_questions WHERE exam_id = ?').run(examId);
  const ins = db.prepare(`
    INSERT INTO exam_questions
      (exam_id, position, question_text, question_type, options, correct_answer, max_marks, requires_diagram, model_answer)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  questions.forEach((q, i) => {
    ins.run(
      examId, i + 1, q.question_text, q.question_type,
      q.question_type === 'mcq' ? JSON.stringify(q.options) : null,
      q.question_type === 'mcq' ? q.correct_answer : null,
      q.max_marks, q.requires_diagram ? 1 : 0, q.model_answer,
    );
  });
}

function saveExamStudents(db, examId, studentIds) {
  db.prepare('DELETE FROM exam_students WHERE exam_id = ?').run(examId);
  const ins = db.prepare('INSERT INTO exam_students (exam_id, student_id) VALUES (?, ?)');
  for (const sid of studentIds || []) ins.run(examId, sid);
}

/** Full faculty-facing view of one exam: questions, submissions with grading progress, release readiness. */
export function examDetail(db, examId) {
  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(examId);
  const questions = examQuestionsWithKeys(db, examId);
  const qCount = questions.length;
  const studentIds = db.prepare('SELECT student_id FROM exam_students WHERE exam_id = ? ORDER BY student_id').all(examId).map((r) => r.student_id);
  const eligibleCount = db.prepare('SELECT COUNT(*) AS c FROM students WHERE lower(branch) = lower(?) AND year = ? AND created_by_admin_id = ?').get(exam.branch || '', exam.year, exam.created_by_admin_id).c;

  const rows = db.prepare(`
    SELECT s.id, s.student_id, s.status, s.started_at, s.deadline_at, s.submitted_at,
           s.auto_submitted, s.auto_submit_reason, s.violation_count,
           st.name AS student_name, st.roll_number, st.email AS student_email, st.class_section AS student_class,
           (SELECT COUNT(*) FROM submission_answers a WHERE a.submission_id = s.id AND a.marks_awarded IS NOT NULL) AS graded_count,
           (SELECT COALESCE(SUM(a.marks_awarded), 0) FROM submission_answers a WHERE a.submission_id = s.id) AS total_awarded
    FROM exam_submissions s
    JOIN students st ON st.id = s.student_id
    WHERE s.exam_id = ? AND lower(st.branch) = lower(?) AND st.created_by_admin_id = ?
    ORDER BY LOWER(st.name), LOWER(st.roll_number)
  `).all(examId, exam.branch || '', exam.created_by_admin_id);

  const submissions = rows.map((s) => ({
    id: s.id,
    student_id: s.student_id,
    student: { id: s.student_id, name: s.student_name, roll_number: s.roll_number, email: s.student_email, class_section: s.student_class },
    status: s.status,
    started_at: s.started_at,
    deadline_at: s.deadline_at,
    submitted_at: s.submitted_at || null,
    auto_submitted: !!s.auto_submitted,
    auto_submit_reason: s.auto_submit_reason || null,
    violation_count: s.violation_count,
    graded_count: s.graded_count,
    question_count: qCount,
    total_awarded: round2(s.total_awarded || 0),
    fully_graded: s.status !== 'in_progress' && qCount > 0 && s.graded_count === qCount,
  }));

  const submitted = submissions.filter((s) => s.status !== 'in_progress');
  const inProgress = submissions.filter((s) => s.status === 'in_progress');
  const totalAnswers = submitted.length * qCount;
  const gradedAnswers = submitted.reduce((n, s) => n + s.graded_count, 0);
  const totalMarks = round2(questions.reduce((n, q) => n + q.max_marks, 0));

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
    student_ids: studentIds,
    audience: {
      mode: studentIds.length ? 'selected' : 'all',
      student_ids: studentIds,
      eligible_count: eligibleCount,
      target_count: studentIds.length || eligibleCount,
    },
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
  const student = db.prepare('SELECT id, name, roll_number, email, branch, year, section, class_section FROM students WHERE id = ?').get(sub.student_id);
  const questions = examQuestionsWithKeys(db, exam.id);
  const answerRows = db.prepare('SELECT * FROM submission_answers WHERE submission_id = ?').all(sub.id);
  const answerMap = new Map(answerRows.map((a) => [a.question_id, a]));
  const answers = questions.map((q) => {
    const a = answerMap.get(q.id);
    return {
      question_id: q.id,
      answer_text: a ? a.answer_text : '',
      selected_option: a ? (a.selected_option || null) : null,
      marks_awarded: a ? a.marks_awarded : null,
      faculty_comment: a ? a.faculty_comment : null,
      diagram_image: a ? (a.diagram_image || null) : null,
      diagram_saved_at: a ? (a.diagram_saved_at || null) : null,
    };
  });
  return {
    submission: {
      ...publicSubmission(sub),
      student: { ...student },
      exam: {
        id: exam.id, title: exam.title, subject: exam.subject, branch: exam.branch || '',
        year: exam.year, section: exam.section || '', class_section: exam.class_section,
        status: exam.status, violation_threshold: exam.violation_threshold,
        results_released_at: exam.results_released_at || null,
      },
    },
    questions,
    answers,
    violations: submissionViolations(db, sub.id),
    camera_uses: db.prepare(`
      SELECT c.id, c.question_id, q.position AS question_position, c.started_at, c.duration_ms, c.outcome
      FROM camera_use_log c
      LEFT JOIN exam_questions q ON q.id = c.question_id
      WHERE c.submission_id = ?
      ORDER BY c.id
    `).all(sub.id),
    editable: !exam.results_released_at && sub.status !== 'in_progress',
  };
}

function resultsRows(db, exam) {
  const questions = examQuestionsWithKeys(db, exam.id);
  const totalMaximum = round2(questions.reduce((n, q) => n + q.max_marks, 0));
  const subs = db.prepare(`
    SELECT s.*, st.name AS student_name, st.roll_number, st.email AS student_email, st.branch AS student_branch, st.year AS student_year
    FROM exam_submissions s JOIN students st ON st.id = s.student_id
    WHERE s.exam_id = ? AND lower(st.branch) = lower(?) AND st.created_by_admin_id = ?
    ORDER BY LOWER(st.name), LOWER(st.roll_number)
  `).all(exam.id, exam.branch || '', exam.created_by_admin_id);
  const ansStmt = db.prepare('SELECT question_id, marks_awarded FROM submission_answers WHERE submission_id = ?');
  return {
    questions,
    rows: subs.map((s) => {
      const marksByQuestion = {};
      let obtained = 0;
      for (const a of ansStmt.all(s.id)) {
        marksByQuestion[a.question_id] = a.marks_awarded;
        if (a.marks_awarded !== null && a.marks_awarded !== undefined) obtained += Number(a.marks_awarded);
      }
      return {
        submission_id: s.id,
        student: {
          id: s.student_id, name: s.student_name, roll_number: s.roll_number,
          email: s.student_email, branch: s.student_branch || '', year: s.student_year,
        },
        status: s.status,
        auto_submitted: !!s.auto_submitted,
        auto_submit_reason: s.auto_submit_reason || null,
        violation_count: s.violation_count,
        marks_by_question: marksByQuestion,
        total_obtained: round2(obtained),
        total_maximum: totalMaximum,
        pass_mark: round2(exam.pass_mark),
        passed: obtained >= Number(exam.pass_mark),
      };
    }),
  };
}

export function registerFacultyRoutes(router, { db, now }) {
  const staff = requireRole('faculty');

  /* ---------------------------------------------------------------- dashboard */

  router.get('/api/faculty/dashboard', staff, (ctx) => {
    const fid = ctx.user.id;
    const branch = ctx.user.branch || '';
    const adminId = ctx.user.college_admin_id;

    // Branch-wide roster: every student of this college's branch, all years.
    const students = db.prepare(`
      SELECT s.id, s.name, s.roll_number, s.email, s.branch, s.year, s.section, s.class_section, s.is_active, s.created_at,
             (SELECT COUNT(*) FROM exam_submissions sub WHERE sub.student_id = s.id) AS attempt_count
      FROM students s
      WHERE lower(s.branch) = lower(?) AND s.created_by_admin_id = ?
      ORDER BY s.year, LOWER(s.name), LOWER(s.roll_number)
    `).all(branch, adminId);

    const examRows = db.prepare(`
      SELECT * FROM exams WHERE faculty_id = ? AND lower(branch) = lower(?) AND created_by_admin_id = ?
      ORDER BY created_at DESC, id DESC
    `).all(fid, branch, adminId);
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
        total_marks: round2(totalMarksStmt.get(e.id).m),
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

    const subjects = [...new Set(exams.map((e) => e.subject).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const stats = {
      student_count: students.length,
      active_student_count: students.filter((s) => s.is_active).length,
      exam_count: exams.length,
      live_count: exams.filter((e) => e.status === 'live').length,
      draft_count: exams.filter((e) => e.status === 'draft').length,
      pending_grading: pendingGrading,
      released_count: exams.filter((e) => e.results_released).length,
      year_count: new Set(students.map((s) => s.year)).size,
    };

    const adminRow = db.prepare('SELECT college, college_domain FROM admins WHERE id = ?').get(adminId) || {};

    return json(ctx.res, 200, {
      branch,
      college: adminRow.college || '',
      college_domain: collegeDomain(db, adminId),
      stats,
      assignments: [],
      subjects,
      students: students.map((s) => ({ ...publicStudent(s), attempt_count: s.attempt_count })),
      exams,
      server_now: ctx.now,
    });
  });

  // ---------------------------------------------------------------- students

  /** Download a blank Excel template for the bulk student upload. */
  router.get('/api/faculty/students/import-template.xlsx', staff, (ctx) => {
    return sendBuffer(ctx.res, 200, buildStudentTemplateXlsx(),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'student-upload-template.xlsx');
  });

  /** Download an Excel file of student credentials (plain passwords are held only in the browser). */
  router.post('/api/faculty/students/credentials.xlsx', staff, (ctx) => {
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

  /**
   * Parse a roster file and return a validated preview. Branch is fixed to the
   * signed-in faculty member; the year is chosen before uploading.
   */
  router.post('/api/faculty/students/import/preview', staff, async (ctx) => {
    const branch = requireFacultyBranch(ctx.user);
    const body = bodyOf(ctx);
    const year = reqYear(body.year, 'year', 'Year');
    const { filename, buffer } = decodeUpload(body.filename, body.data_base64);
    let parsed;
    try {
      parsed = await parseStudentFile(filename, buffer);
    } catch (err) {
      throw new HttpError(400, 'IMPORT_FAILED', err.message || 'Could not read the uploaded file.', { field: 'file' });
    }
    const validated = validateRosterRows(db, branch, year, parsed.rows, ctx.user.college_admin_id);
    const rows = validated.map(previewRowOut);
    return json(ctx.res, 200, {
      file_name: filename,
      format: parsed.format,
      branch,
      year,
      class_section: classLabel(branch, year, ''),
      email_domain: collegeDomain(db, ctx.user.college_admin_id),
      total: rows.length,
      valid_count: rows.filter((r) => r.valid).length,
      error_count: rows.filter((r) => !r.valid).length,
      rows,
    });
  });

  /** Create all students from the (corrected) preview rows in one transaction. */
  router.post('/api/faculty/students/import', staff, (ctx) => {
    const branch = requireFacultyBranch(ctx.user);
    const body = bodyOf(ctx);
    const year = reqYear(body.year, 'year', 'Year');
    const commonPassword = reqPassword(body.password, 'password', 'Common password');
    if (!Array.isArray(body.rows) || body.rows.length === 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'There are no student rows to save.', { field: 'rows' });
    }
    if (body.rows.length > 2000) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Too many students in one upload (2,000 max).', { field: 'rows' });
    }
    const validated = validateRosterRows(db, branch, year, body.rows, ctx.user.college_admin_id);
    const invalid = validated.filter((r) => !r.valid);
    if (invalid.length) {
      throw new HttpError(400, 'VALIDATION_ERROR',
        `Fix ${invalid.length} highlighted row${invalid.length === 1 ? '' : 's'} before saving.`,
        { field: 'rows', rows: validated.map(previewRowOut) });
    }
    const created = tx(db, () => createStudentsFromRows(db, ctx.user, branch, year, validated, iso(now()), commonPassword));
    return json(ctx.res, 201, {
      count: created.length,
      students: created.map((c) => publicStudent(c.row)),
      credentials: created.map((c) => c.credentials),
      branch,
      year,
      class_section: classLabel(branch, year, ''),
    });
  });

  router.post('/api/faculty/students', staff, (ctx) => {
    const branch = requireFacultyBranch(ctx.user);
    const body = bodyOf(ctx);
    const year = reqYear(body.year, 'year', 'Year');
    if (body.branch !== undefined && body.branch !== null && String(body.branch).trim() !== ''
      && normBranch(body.branch).toLowerCase() !== branch.toLowerCase()) {
      throw new HttpError(400, 'VALIDATION_ERROR', `Students are added to your own branch (${branch}); the branch cannot be changed.`, { field: 'branch' });
    }
    const email = optEmail(body.email, 'email', 'Student email');
    const password = body.password !== undefined && body.password !== null && body.password !== ''
      ? reqPassword(body.password, 'password', 'Password') : null;
    const validated = validateRosterRows(db, branch, year, [{
      name: body.name, roll_number: body.roll_number, email, row_number: 1,
    }], ctx.user.college_admin_id);
    const row = validated[0];
    if (!row.valid) {
      const firstKey = ['roll_number', 'name', 'email'].find((k) => row.errors[k]) || 'name';
      if (firstKey === 'roll_number' && /already exists/.test(row.errors.roll_number)) {
        throw new HttpError(409, 'ROLL_TAKEN', row.errors.roll_number, { field: 'roll_number' });
      }
      if (firstKey === 'email' && /already exists/.test(row.errors.email)) {
        throw new HttpError(409, 'EMAIL_TAKEN', row.errors.email, { field: 'email' });
      }
      throw new HttpError(400, 'VALIDATION_ERROR', row.errors[firstKey], { field: firstKey });
    }
    const created = tx(db, () => createStudentsFromRows(db, ctx.user, branch, year, [row], iso(now()), password))[0];
    return json(ctx.res, 201, {
      student: publicStudent(created.row),
      credentials: created.credentials,
    });
  });

  /**
   * Reset passwords for one or more students of the faculty member's branch.
   * Generates new unique random passwords, stores only hashes, signs the
   * students out, and returns the plain passwords once for download.
   */
  router.post('/api/faculty/students/reset-password', staff, (ctx) => {
    requireFacultyBranch(ctx.user);
    const body = bodyOf(ctx);
    if (!Array.isArray(body.student_ids) || body.student_ids.length === 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Select at least one student to reset.', { field: 'student_ids' });
    }
    if (body.student_ids.length > 500) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Reset passwords for at most 500 students at a time.', { field: 'student_ids' });
    }
    const seen = new Set();
    const rows = [];
    for (const raw of body.student_ids) {
      const id = Number(raw);
      if (!Number.isInteger(id) || id <= 0) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'One of the selected students is invalid.', { field: 'student_ids' });
      }
      if (seen.has(id)) continue;
      seen.add(id);
      rows.push(ownStudent(db, ctx.user, id));
    }
    const ts = iso(now());
    const credentials = [];
    tx(db, () => {
      const upd = db.prepare('UPDATE students SET password_hash = ?, password_set_at = ?, updated_at = ? WHERE id = ?');
      for (const row of rows) {
        const password = generateStudentPassword();
        upd.run(hashPassword(password), ts, ts, row.id);
        revokeUserSessions(db, 'student', row.id);
        credentials.push(credentialOut(row, password));
      }
    });
    return json(ctx.res, 200, { count: credentials.length, credentials });
  });

  /** Manually set a student's password (kept for compatibility; Reset password is the normal flow). */
  router.put('/api/faculty/students/:id/password', staff, (ctx) => {
    const id = toId(ctx.params.id);
    ownStudent(db, ctx.user, id);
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
    const row = ownStudent(db, ctx.user, id);
    const body = bodyOf(ctx);
    if (body.branch !== undefined && body.branch !== null && String(body.branch).trim() !== ''
      && normBranch(body.branch).toLowerCase() !== String(row.branch || '').toLowerCase()) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'A student’s branch cannot be changed.', { field: 'branch' });
    }
    const name = body.name !== undefined ? reqString(body.name, 'name', 'Student name', { max: 80 }) : row.name;
    const nextYear = body.year !== undefined ? reqYear(body.year, 'year', 'Year') : row.year;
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
      UPDATE students SET name = ?, email = ?, year = ?, class_section = ?, is_active = ?, updated_at = ? WHERE id = ?
    `).run(name, nextEmail, nextYear, classLabel(row.branch || '', nextYear, row.section || ''), nextActive, iso(now()), id);
    if (!nextActive && row.is_active) revokeUserSessions(db, 'student', id);

    const fresh = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
    return json(ctx.res, 200, { student: publicStudent(fresh) });
  });

  // ------------------------------------------------------------------- exams

  router.get('/api/faculty/questions/import-template.xlsx', staff, (ctx) => {
    return sendBuffer(ctx.res, 200, buildQuestionsTemplateXlsx(),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'questions-upload-template.xlsx');
  });

  /** Parse a questions file into preview questions + row errors (nothing saved yet). */
  router.post('/api/faculty/questions/import', staff, async (ctx) => {
    requireFacultyBranch(ctx.user);
    const body = bodyOf(ctx);
    const { filename, buffer } = decodeUpload(body.filename, body.data_base64);
    let parsed;
    try {
      parsed = await parseQuestionFile(filename, buffer);
    } catch (err) {
      throw new HttpError(400, 'IMPORT_FAILED', err.message || 'Could not read the questions file.', { field: 'file' });
    }
    if (!parsed.questions.length && !parsed.errors.length) {
      throw new HttpError(400, 'IMPORT_FAILED', 'No questions were found in the file.', { field: 'file' });
    }
    return json(ctx.res, 200, {
      file_name: filename,
      format: parsed.format,
      total_rows: parsed.total_rows,
      questions: parsed.questions,
      errors: parsed.errors,
      valid_count: parsed.questions.length,
    });
  });

  router.post('/api/faculty/exams', staff, (ctx) => {
    const branch = requireFacultyBranch(ctx.user);
    const input = parseExamInput(db, bodyOf(ctx), now(), branch, ctx.user.college_admin_id);
    const ts = iso(now());
    const examId = tx(db, () => {
      const res = db.prepare(`
        INSERT INTO exams (faculty_id, created_by_admin_id, title, subject, branch, year, section, class_section,
                           start_at, end_at, duration_minutes, violation_threshold, pass_mark, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)
      `).run(ctx.user.id, ctx.user.college_admin_id, input.title, input.subject, input.branch, input.year, input.section, input.class_section,
        input.start_at, input.end_at, input.duration_minutes, input.violation_threshold, input.pass_mark, ts, ts);
      const id = Number(res.lastInsertRowid);
      saveQuestions(db, id, input.questions);
      saveExamStudents(db, id, input.student_ids);
      return id;
    });
    return json(ctx.res, 201, examDetail(db, examId));
  });

  router.put('/api/faculty/exams/:id', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const exam = ownExam(db, ctx.user, id);
    if (exam.status !== 'draft') {
      throw new HttpError(409, 'EXAM_LOCKED', 'Only draft exams can be edited. This exam has already been published.');
    }
    const branch = requireFacultyBranch(ctx.user);
    const input = parseExamInput(db, bodyOf(ctx), now(), branch, ctx.user.college_admin_id);
    const ts = iso(now());
    tx(db, () => {
      db.prepare(`
        UPDATE exams SET title = ?, subject = ?, branch = ?, year = ?, section = ?, class_section = ?,
          start_at = ?, end_at = ?, duration_minutes = ?, violation_threshold = ?, pass_mark = ?, updated_at = ?
        WHERE id = ?
      `).run(input.title, input.subject, input.branch, input.year, input.section, input.class_section,
        input.start_at, input.end_at, input.duration_minutes, input.violation_threshold, input.pass_mark, ts, id);
      saveQuestions(db, id, input.questions);
      saveExamStudents(db, id, input.student_ids);
    });
    return json(ctx.res, 200, examDetail(db, id));
  });

  router.get('/api/faculty/exams/:id', staff, (ctx) => {
    const id = toId(ctx.params.id);
    ownExam(db, ctx.user, id);
    return json(ctx.res, 200, { ...examDetail(db, id), server_now: ctx.now });
  });

  /** Download the exam results report as Excel (same totals the student and faculty views show). */
  router.get('/api/faculty/exams/:id/results.xlsx', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const exam = ownExam(db, ctx.user, id);
    const { questions, rows } = resultsRows(db, exam);
    const buffer = buildResultsXlsx({ exam: publicExam(exam), questions, rows });
    return sendBuffer(ctx.res, 200, buffer,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `exam-${id}-results.xlsx`);
  });

  router.put('/api/faculty/exams/:id/questions/:qid/model-answer', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const qid = toId(ctx.params.qid);
    const exam = ownExam(db, ctx.user, id);
    if (exam.results_released_at) {
      throw new HttpError(409, 'RESULTS_RELEASED', 'Results for this exam have been released, so grading is locked.');
    }
    const q = db.prepare('SELECT * FROM exam_questions WHERE id = ? AND exam_id = ?').get(qid, id);
    if (!q) throw new HttpError(404, 'NOT_FOUND', 'Question not found.');
    const body = bodyOf(ctx);
    let model_answer = null;
    if (body.model_answer !== undefined && body.model_answer !== null) {
      if (typeof body.model_answer !== 'string') throw new HttpError(400, 'VALIDATION_ERROR', 'The model answer must be text.', { field: 'model_answer' });
      const trimmed = body.model_answer.trim();
      if (trimmed.length > 20000) throw new HttpError(400, 'VALIDATION_ERROR', 'The model answer is too long (20,000 characters max).', { field: 'model_answer' });
      model_answer = trimmed || null;
    }
    db.prepare('UPDATE exam_questions SET model_answer = ? WHERE id = ?').run(model_answer, qid);
    return json(ctx.res, 200, { ok: true, question_id: qid, model_answer });
  });

  router.post('/api/faculty/exams/:id/publish', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const exam = ownExam(db, ctx.user, id);
    if (exam.status !== 'draft') throw new HttpError(409, 'INVALID_STATE', 'Only draft exams can be published.');
    const nowMs = now();
    if (Date.parse(exam.end_at) <= nowMs) {
      throw new HttpError(400, 'EXAM_WINDOW_PASSED', 'The exam window has already ended. Edit the schedule before publishing.', { field: 'end_at' });
    }
    const qc = db.prepare('SELECT COUNT(*) AS c FROM exam_questions WHERE exam_id = ?').get(id).c;
    if (qc < 1) throw new HttpError(400, 'VALIDATION_ERROR', 'Add at least one question before publishing.');

    const ts = iso(nowMs);
    db.prepare("UPDATE exams SET status = 'live', published_at = ?, updated_at = ? WHERE id = ?").run(ts, ts, id);
    return json(ctx.res, 200, examDetail(db, id));
  });

  router.post('/api/faculty/exams/:id/close', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const exam = ownExam(db, ctx.user, id);
    if (exam.status !== 'live') throw new HttpError(409, 'INVALID_STATE', 'Only a live exam can be closed.');
    const nowMs = now();
    const ts = iso(nowMs);
    tx(db, () => {
      const active = db.prepare("SELECT id FROM exam_submissions WHERE exam_id = ? AND status = 'in_progress'").all(id);
      for (const s of active) {
        finalizeSubmissionInTx(db, s.id, {
          status: 'auto_submitted', submittedAt: ts, autoSubmitted: true, reason: 'exam_closed_by_faculty',
        });
      }
      db.prepare("UPDATE exams SET status = 'closed', closed_at = ?, updated_at = ? WHERE id = ?").run(ts, ts, id);
    });
    return json(ctx.res, 200, examDetail(db, id));
  });

  router.delete('/api/faculty/exams/:id', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const exam = ownExam(db, ctx.user, id);
    if (exam.status !== 'draft') throw new HttpError(409, 'INVALID_STATE', 'Only draft exams can be deleted. Live or closed exams are kept for records.');
    db.prepare('DELETE FROM exams WHERE id = ?').run(id);
    return json(ctx.res, 200, { ok: true });
  });

  router.post('/api/faculty/exams/:id/release', staff, (ctx) => {
    const id = toId(ctx.params.id);
    ownExam(db, ctx.user, id);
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
    const sub = ownSubmission(db, ctx.user, id);
    if (sub.status === 'in_progress') {
      throw new HttpError(409, 'SUBMISSION_IN_PROGRESS', 'This attempt is still in progress. You can review it once the student submits or the exam closes.');
    }
    return json(ctx.res, 200, { ...submissionDetail(db, sub), server_now: ctx.now });
  });

  router.put('/api/faculty/submissions/:id/grades', staff, (ctx) => {
    const id = toId(ctx.params.id);
    const sub = ownSubmission(db, ctx.user, id);
    const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(sub.exam_id);
    if (exam.results_released_at) {
      throw new HttpError(409, 'RESULTS_RELEASED', 'Results for this exam have been released, so grading is locked.');
    }
    if (sub.status === 'in_progress') {
      throw new HttpError(409, 'SUBMISSION_IN_PROGRESS', 'This attempt is still in progress and cannot be graded yet.');
    }

    const body = bodyOf(ctx);
    if (!Array.isArray(body.grades)) throw new HttpError(400, 'VALIDATION_ERROR', 'grades must be a list.', { field: 'grades' });

    const questions = examQuestionsWithKeys(db, exam.id);
    const qMap = new Map(questions.map((q, i) => [q.id, { ...q, number: i + 1 }]));
    const answerRows = new Map(db.prepare('SELECT question_id, selected_option FROM submission_answers WHERE submission_id = ?').all(sub.id)
      .map((a) => [a.question_id, a.selected_option || null]));
    const updates = body.grades.map((g) => {
      const q = g ? qMap.get(Number(g.question_id)) : null;
      if (!q) throw new HttpError(400, 'VALIDATION_ERROR', 'One of the grades refers to a question that is not part of this exam.', { field: 'grades' });

      let marks = null;
      if (q.question_type === 'mcq') {
        // Objective answers are always scored from the saved correct answer.
        const selected = String(answerRows.get(q.id) || '').toUpperCase();
        marks = selected && q.correct_answer && selected === String(q.correct_answer).toUpperCase() ? round2(q.max_marks) : 0;
      } else {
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
          marks = round2(n);
        }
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
