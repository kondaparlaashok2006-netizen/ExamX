import { json, sendBuffer } from '../http.js';
import { buildWeeklyReport, buildWeeklyReportPdf, buildWeeklyReportXlsx } from '../reports.js';
import { requireRole } from '../auth.js';
import { HttpError, reqInt, reqString, reqYear } from '../util.js';

function queryOptions(ctx) {
  const week = ctx.query.get('week') || null;
  const yearRaw = ctx.query.get('year');
  let year = null;
  if (yearRaw !== null && String(yearRaw).trim() !== '') {
    year = reqYear(yearRaw, 'year', 'Year');
  }
  const subjectRaw = ctx.query.get('subject');
  const subject = subjectRaw === null || !subjectRaw.trim()
    ? null
    : reqString(subjectRaw, 'subject', 'Subject', { max: 80 });
  const testRaw = ctx.query.get('test_id');
  const testId = testRaw === null || !testRaw.trim()
    ? null
    : reqInt(testRaw, 'test_id', 'Test', { min: 1 });
  const studentRaw = ctx.query.get('student_id');
  const studentId = studentRaw === null || !studentRaw.trim()
    ? null
    : reqInt(studentRaw, 'student_id', 'Student', { min: 1 });
  const resultRaw = ctx.query.get('result');
  const result = resultRaw === null || !resultRaw.trim() ? null : resultRaw.trim().toLowerCase();
  if (result && result !== 'passed' && result !== 'failed') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Result must be Passed or Failed.', { field: 'result' });
  }
  return { week, year, subject, testId, studentId, result: result ? (result === 'passed' ? 'Passed' : 'Failed') : null };
}

function adminBranch(ctx) {
  const raw = ctx.query.get('branch');
  if (raw === null) return null;
  const branch = String(raw).trim();
  if (!branch) return null;
  if (branch.length > 40) throw new HttpError(400, 'VALIDATION_ERROR', 'Branch is too long.', { field: 'branch' });
  return branch;
}

/**
 * Weekly performance reports and faculty timeliness.
 *
 * - Faculty download reports for their own tests (branch fixed to theirs).
 * - Administrators download reports for their whole college, optionally
 *   filtered by branch and year; each admin only ever sees their own college.
 */
export function registerReportRoutes(router, { db, now }) {
  const faculty = requireRole('faculty');
  const admin = requireRole('admin');

  router.get('/api/faculty/reports/weekly', faculty, (ctx) => {
    const filters = queryOptions(ctx);
    const report = buildWeeklyReport(db, {
      adminId: ctx.user.college_admin_id,
      facultyId: ctx.user.id,
      branch: ctx.user.branch || '',
      ...filters,
      nowMs: now(),
    });
    return json(ctx.res, 200, { ...report, server_now: ctx.now });
  });

  router.get('/api/faculty/reports/weekly.xlsx', faculty, (ctx) => {
    const filters = queryOptions(ctx);
    const report = buildWeeklyReport(db, {
      adminId: ctx.user.college_admin_id,
      facultyId: ctx.user.id,
      branch: ctx.user.branch || '',
      ...filters,
      nowMs: now(),
    });
    return sendBuffer(ctx.res, 200, buildWeeklyReportXlsx(report),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      `weekly-performance-${report.week_start_date}.xlsx`);
  });

  router.get('/api/faculty/reports/weekly.pdf', faculty, (ctx) => {
    const filters = queryOptions(ctx);
    const report = buildWeeklyReport(db, {
      adminId: ctx.user.college_admin_id, facultyId: ctx.user.id,
      branch: ctx.user.branch || '', ...filters, nowMs: now(),
    });
    return sendBuffer(ctx.res, 200, buildWeeklyReportPdf(report), 'application/pdf',
      `weekly-performance-${report.week_start_date}.pdf`);
  });

  router.get('/api/admin/reports/weekly', admin, (ctx) => {
    const filters = queryOptions(ctx);
    const branch = adminBranch(ctx);
    const report = buildWeeklyReport(db, {
      adminId: ctx.user.id,
      branch,
      ...filters,
      nowMs: now(),
    });
    return json(ctx.res, 200, { ...report, server_now: ctx.now });
  });

  router.get('/api/admin/reports/weekly.xlsx', admin, (ctx) => {
    const filters = queryOptions(ctx);
    const branch = adminBranch(ctx);
    const report = buildWeeklyReport(db, {
      adminId: ctx.user.id,
      branch,
      ...filters,
      nowMs: now(),
    });
    return sendBuffer(ctx.res, 200, buildWeeklyReportXlsx(report),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      `weekly-performance-${report.week_start_date}.xlsx`);
  });

  router.get('/api/admin/reports/weekly.pdf', admin, (ctx) => {
    const filters = queryOptions(ctx);
    const branch = adminBranch(ctx);
    const report = buildWeeklyReport(db, {
      adminId: ctx.user.id, branch, ...filters, nowMs: now(),
    });
    return sendBuffer(ctx.res, 200, buildWeeklyReportPdf(report), 'application/pdf',
      `weekly-performance-${report.week_start_date}.pdf`);
  });
}
