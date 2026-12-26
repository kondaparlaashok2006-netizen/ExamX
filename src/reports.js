import * as XLSXNS from 'xlsx';
import { HttpError, iso } from './util.js';

const XLSX = XLSXNS.default || XLSXNS;
const DAY = 24 * 60 * 60 * 1000;

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function mondayOf(ms) {
  const d = new Date(ms);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const day = new Date(midnight).getUTCDay(); // 0 Sun … 6 Sat
  return midnight - ((day + 6) % 7) * DAY; // Monday 00:00 UTC
}

/** Normalise a `week=YYYY-MM-DD` query value (any date inside the week) to Mon–Sun UTC. */
export function normalizeWeek(weekRaw, nowMs = Date.now()) {
  let ms = nowMs;
  const raw = typeof weekRaw === 'string' ? weekRaw.trim() : '';
  if (raw) {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? Date.parse(`${raw}T00:00:00.000Z`) : Date.parse(raw);
    if (!Number.isFinite(parsed)) throw new HttpError(400, 'VALIDATION_ERROR', 'Choose a valid week date.', { field: 'week' });
    ms = parsed;
  }
  const start = mondayOf(ms);
  return {
    weekStartMs: start,
    weekEndMs: start + 7 * DAY,
    weekStartIso: iso(start),
    weekEndIso: iso(start + 7 * DAY),
    weekStartDate: iso(start).slice(0, 10),
    weekEndDate: iso(start + 7 * DAY - DAY).slice(0, 10),
  };
}

function timelinessOf(exam, nowMs) {
  if (!exam.published_at) {
    if (Date.parse(exam.start_at) > nowMs) return 'Upcoming';
    return Date.parse(exam.end_at) <= nowMs ? 'Missed' : 'Late';
  }
  return Date.parse(exam.published_at) <= Date.parse(exam.start_at) ? 'On time' : 'Late';
}

/**
 * Build a weekly performance report for one college (and optionally one faculty
 * member, branch and year). Everything is scoped to `adminId` (the college):
 * the admin report covers the whole college, the faculty report only that
 * faculty member's own tests inside the same college.
 */
export function buildWeeklyReport(db, {
  adminId, facultyId = null, branch = null, year = null, week = null,
  subject = null, testId = null, studentId = null, result = null, nowMs = Date.now(),
}) {
  const wk = normalizeWeek(week, nowMs);
  const branchFilter = typeof branch === 'string' && branch.trim() ? branch.trim() : '';
  const yearFilter = year !== null && year !== undefined && year !== '' ? Number(year) : null;
  const subjectFilter = typeof subject === 'string' ? subject.trim() : '';
  const selectedTestId = testId ? Number(testId) : null;
  const selectedStudentId = studentId ? Number(studentId) : null;
  const resultFilter = typeof result === 'string' ? result.trim() : '';

  const facultyRows = db.prepare(`
    SELECT id, name, email, branch FROM faculty
    WHERE created_by_admin_id = ?
    ORDER BY LOWER(branch), LOWER(name), id
  `).all(adminId);
  const allBranchRows = db.prepare(`
    SELECT branch FROM (
      SELECT branch FROM faculty WHERE created_by_admin_id = ?
      UNION SELECT branch FROM students WHERE created_by_admin_id = ?
      UNION SELECT branch FROM exams WHERE created_by_admin_id = ?
    ) b WHERE branch IS NOT NULL AND branch <> ''
    GROUP BY branch ORDER BY LOWER(branch)
  `).all(adminId, adminId, adminId);
  const branches = allBranchRows.map((r) => r.branch);

  // Every test scheduled in the week (drafts included for the timeliness view).
  const allWeekExams = db.prepare(`
    SELECT e.*, f.name AS faculty_name, f.email AS faculty_email
    FROM exams e JOIN faculty f ON f.id = e.faculty_id
    WHERE e.created_by_admin_id = ? AND e.start_at >= ? AND e.start_at < ?
    ORDER BY e.start_at, e.id
  `).all(adminId, wk.weekStartIso, wk.weekEndIso).filter((e) => {
    if (facultyId && e.faculty_id !== facultyId) return false;
    if (branchFilter && String(e.branch || '').toLowerCase() !== branchFilter.toLowerCase()) return false;
    if (yearFilter !== null && Number(e.year) !== yearFilter) return false;
    return true;
  });
  const weekExams = allWeekExams.filter((e) => {
    if (subjectFilter && String(e.subject || '').toLowerCase() !== subjectFilter.toLowerCase()) return false;
    if (selectedTestId && e.id !== selectedTestId) return false;
    return true;
  });

  const scopedFaculty = facultyRows.filter((f) => {
    if (facultyId && f.id !== facultyId) return false;
    if (branchFilter && String(f.branch || '').toLowerCase() !== branchFilter.toLowerCase()) return false;
    if ((selectedTestId || subjectFilter) && !weekExams.some((e) => e.faculty_id === f.id)) return false;
    return true;
  });

  const publishedExams = weekExams.filter((e) => e.status !== 'draft');
  const questionMarksStmt = db.prepare('SELECT COALESCE(SUM(max_marks), 0) AS m FROM exam_questions WHERE exam_id = ?');
  const studentsStmt = db.prepare(`
    SELECT s.id, s.name, s.roll_number, s.email, s.branch, s.year FROM students s
    WHERE s.created_by_admin_id = ? AND lower(s.branch) = lower(?) AND s.year = ?
      AND (
        NOT EXISTS (SELECT 1 FROM exam_students es WHERE es.exam_id = ?)
        OR EXISTS (SELECT 1 FROM exam_students es WHERE es.exam_id = ? AND es.student_id = s.id)
      )
    ORDER BY LOWER(name), LOWER(roll_number), id
  `);
  const subStmt = db.prepare('SELECT * FROM exam_submissions WHERE exam_id = ?');
  const marksStmt = db.prepare('SELECT COALESCE(SUM(marks_awarded), 0) AS obtained FROM submission_answers WHERE submission_id = ?');

  const studentRows = [];
  const tests = [];
  const summaryByStudent = new Map();
  const availableStudents = new Map();

  for (const exam of publishedExams) {
    const totalMarks = round2(questionMarksStmt.get(exam.id).m);
    const eligible = studentsStmt.all(adminId, exam.branch || '', exam.year, exam.id, exam.id);
    for (const stu of eligible) availableStudents.set(stu.id, stu);
    const eligibleForFilter = eligible.filter((stu) => !selectedStudentId || stu.id === selectedStudentId);
    const subs = new Map(subStmt.all(exam.id).map((s) => [s.student_id, s]));
    const timeliness = timelinessOf(exam, nowMs);
    const passMark = round2(exam.pass_mark);
    const t = {
      exam_id: exam.id, title: exam.title, subject: exam.subject,
      branch: exam.branch || '', year: exam.year, class_section: exam.class_section,
      faculty_id: exam.faculty_id, faculty_name: exam.faculty_name,
      status: exam.status, start_at: exam.start_at, end_at: exam.end_at,
      published_at: exam.published_at || null, closed_at: exam.closed_at || null,
      results_released: !!exam.results_released_at,
      timeliness, on_time: timeliness === 'On time', total_marks: totalMarks, pass_mark: passMark,
      eligible_count: eligibleForFilter.length, submitted_count: 0, passed_count: 0, failed_count: 0,
      not_attempted_count: 0, pending_count: 0, average_percentage: null,
    };
    const percentages = [];

    for (const stu of eligibleForFilter) {
      const sub = subs.get(stu.id) || null;
      const attempted = !!sub && sub.status !== 'in_progress';
      let obtained = null;
      let percentage = null;
      let result;
      let submissionStatus = 'not_attempted';
      let submittedAt = null;
      if (attempted) {
        obtained = round2(marksStmt.get(sub.id).obtained);
        percentage = totalMarks > 0 ? round2((obtained / totalMarks) * 100) : 0;
        result = obtained >= passMark ? 'Passed' : 'Failed';
        submissionStatus = sub.status;
        submittedAt = sub.submitted_at || null;
        t.submitted_count += 1;
        if (result === 'Passed') t.passed_count += 1; else t.failed_count += 1;
        percentages.push(percentage);
      } else if (sub && sub.status === 'in_progress') {
        result = 'Pending';
        submissionStatus = 'in_progress';
        t.pending_count += 1;
      } else {
        result = 'Not attempted';
        t.not_attempted_count += 1;
      }
      if (resultFilter && result !== resultFilter) {
        if (result === 'Passed') t.passed_count -= 1;
        else if (result === 'Failed') t.failed_count -= 1;
        else if (result === 'Pending') t.pending_count -= 1;
        else if (result === 'Not attempted') t.not_attempted_count -= 1;
        if (attempted) {
          t.submitted_count -= 1;
          percentages.pop();
        }
        continue;
      }

      studentRows.push({
        week_start: wk.weekStartDate, week_end: wk.weekEndDate,
        student_id: stu.id, student_name: stu.name, roll_number: stu.roll_number,
        email: stu.email, branch: exam.branch || '', year: exam.year,
        class_section: exam.class_section,
        exam_id: exam.id, test_title: exam.title, subject: exam.subject,
        faculty_name: exam.faculty_name, start_at: exam.start_at, end_at: exam.end_at,
        published_at: exam.published_at || null, exam_status: exam.status, timeliness,
        submission_status: submissionStatus, submitted_at: submittedAt,
        auto_submitted: sub ? !!sub.auto_submitted : false,
        auto_submit_reason: sub ? (sub.auto_submit_reason || null) : null,
        marks_obtained: obtained, total_marks: totalMarks, pass_mark: passMark, percentage, result,
      });

      const key = stu.id;
      if (!summaryByStudent.has(key)) {
        summaryByStudent.set(key, {
          student_id: stu.id, student_name: stu.name, roll_number: stu.roll_number, email: stu.email,
          branch: exam.branch || '', year: exam.year,
          tests_scheduled: 0, attempted: 0, passed: 0, failed: 0, not_attempted: 0, pending: 0,
          marks_obtained: 0, marks_maximum: 0, pass_marks_required: 0,
        });
      }
      const s = summaryByStudent.get(key);
      s.tests_scheduled += 1;
      if (attempted) {
        s.attempted += 1;
        if (result === 'Passed') s.passed += 1; else s.failed += 1;
        s.marks_obtained += obtained;
        s.marks_maximum += totalMarks;
        s.pass_marks_required += passMark;
      } else if (result === 'Pending') s.pending += 1;
      else s.not_attempted += 1;
    }
    if (percentages.length) {
      t.average_percentage = round2(percentages.reduce((a, b) => a + b, 0) / percentages.length);
    }
    tests.push(t);
  }

  const studentSummary = [...summaryByStudent.values()].map((s) => {
    const avg = s.marks_maximum > 0 ? round2((s.marks_obtained / s.marks_maximum) * 100) : null;
    return {
      ...s,
      marks_obtained: round2(s.marks_obtained),
      pass_marks_required: round2(s.pass_marks_required),
      average_percentage: avg,
      overall_result: s.attempted > 0 && s.marks_obtained >= s.pass_marks_required ? 'Passed' : 'Failed',
    };
  }).sort((a, b) => {
    const br = String(a.branch).localeCompare(String(b.branch));
    if (br) return br;
    if (Number(a.year) !== Number(b.year)) return Number(a.year) - Number(b.year);
    return String(a.student_name).localeCompare(String(b.student_name));
  });

  const facultyTimeliness = scopedFaculty.map((f) => {
    const own = weekExams.filter((e) => e.faculty_id === f.id);
    const onTime = own.filter((e) => timelinessOf(e, nowMs) === 'On time').length;
    const late = own.filter((e) => timelinessOf(e, nowMs) === 'Late').length;
    const missed = own.filter((e) => timelinessOf(e, nowMs) === 'Missed').length;
    const upcoming = own.filter((e) => timelinessOf(e, nowMs) === 'Upcoming').length;
    return {
      faculty_id: f.id, faculty_name: f.name, faculty_email: f.email, branch: f.branch || '',
      tests_scheduled: own.length,
      on_time: onTime,
      late,
      missed,
      upcoming,
      on_time_percentage: own.length ? round2((onTime / own.length) * 100) : null,
      tests: own.map((e) => ({
        exam_id: e.id, title: e.title, class_section: e.class_section,
        start_at: e.start_at, end_at: e.end_at,
        published_at: e.published_at || null, status: e.status, subject: e.subject,
        timeliness: timelinessOf(e, nowMs),
      })),
    };
  });

  const summary = {
    tests_scheduled: weekExams.length,
    tests_published: publishedExams.length,
    tests_on_time: weekExams.filter((e) => timelinessOf(e, nowMs) === 'On time').length,
    tests_late: weekExams.filter((e) => timelinessOf(e, nowMs) === 'Late').length,
    tests_missed: weekExams.filter((e) => timelinessOf(e, nowMs) === 'Missed').length,
    tests_upcoming: weekExams.filter((e) => timelinessOf(e, nowMs) === 'Upcoming').length,
    tests_not_published: weekExams.filter((e) => !e.published_at).length,
    student_results_total: studentRows.length,
    passed_count: tests.reduce((n, t) => n + t.passed_count, 0),
    failed_count: tests.reduce((n, t) => n + t.failed_count, 0),
    not_attempted_count: tests.reduce((n, t) => n + t.not_attempted_count, 0),
    pending_count: tests.reduce((n, t) => n + t.pending_count, 0),
    students_total: studentSummary.length,
    students_passed: studentSummary.filter((s) => s.overall_result === 'Passed').length,
    students_failed: studentSummary.filter((s) => s.overall_result === 'Failed').length,
  };

  return {
    week_start: wk.weekStartIso,
    week_end: wk.weekEndIso,
    week_start_date: wk.weekStartDate,
    week_end_date: wk.weekEndDate,
    scope: {
      college_admin_id: adminId,
      faculty_id: facultyId,
      branch: branchFilter || null,
      year: yearFilter,
      subject: subjectFilter || null,
      test_id: selectedTestId,
      student_id: selectedStudentId,
      result: resultFilter || null,
    },
    branches,
    filter_options: {
      subjects: [...new Set(allWeekExams.map((e) => e.subject))].sort((a, b) => a.localeCompare(b)),
      tests: allWeekExams.map((e) => ({ id: e.id, title: e.title, subject: e.subject })),
      students: [...availableStudents.values()].map((s) => ({ id: s.id, name: s.name, roll_number: s.roll_number }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name))),
    },
    summary,
    tests,
    student_rows: studentRows,
    student_summary: studentSummary,
    faculty_timeliness: facultyTimeliness,
  };
}

function workbookBuffer(sheets) {
  const wb = XLSX.utils.book_new();
  for (const { name, rows, cols } of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    if (cols) ws['!cols'] = cols.map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/** Downloadable Excel version of the weekly report: performance, student summary and faculty timeliness. */
export function buildWeeklyReportXlsx(report) {
  const perf = [[
    'Week Start', 'Week End', 'Branch', 'Year', 'Student', 'Roll Number', 'Email',
    'Test', 'Subject', 'Faculty', 'Scheduled Start', 'Scheduled End', 'Test Status', 'Timeliness',
    'Submission Status', 'Submitted At', 'Marks Obtained', 'Total Marks', 'Pass Mark', 'Percentage (%)', 'Result',
  ]];
  for (const r of report.student_rows) {
    perf.push([
      r.week_start, r.week_end, r.branch, r.year, r.student_name, r.roll_number, r.email,
      r.test_title, r.subject, r.faculty_name, r.start_at, r.end_at, r.exam_status || '',
      r.timeliness, r.submission_status === 'not_attempted' ? 'Not attempted' : r.submission_status,
      r.submitted_at || '', r.marks_obtained === null ? '' : r.marks_obtained, r.total_marks, r.pass_mark,
      r.percentage === null ? '' : r.percentage, r.result,
    ]);
  }

  const studentSheet = [[
    'Week Start', 'Week End', 'Branch', 'Year', 'Student', 'Roll Number', 'Email',
    'Tests Scheduled', 'Attempted', 'Passed', 'Failed', 'Not Attempted', 'Pending',
    'Average Percentage (%)', 'Pass Marks Required', 'Overall Result',
  ]];
  for (const s of report.student_summary) {
    studentSheet.push([
      report.week_start_date, report.week_end_date, s.branch, s.year, s.student_name, s.roll_number, s.email,
      s.tests_scheduled, s.attempted, s.passed, s.failed, s.not_attempted, s.pending,
      s.average_percentage === null ? '' : s.average_percentage, s.pass_marks_required, s.overall_result,
    ]);
  }

  const timeliness = [[
    'Faculty', 'Email', 'Branch', 'Tests Scheduled', 'On Time', 'Late', 'Missed', 'Upcoming', 'On-time Percentage (%)',
  ]];
  for (const f of report.faculty_timeliness) {
    timeliness.push([
      f.faculty_name, f.faculty_email, f.branch, f.tests_scheduled, f.on_time, f.late, f.missed, f.upcoming,
      f.on_time_percentage === null ? '' : f.on_time_percentage,
    ]);
  }

  const schedule = [[
    'Week Start', 'Week End', 'Faculty', 'Test', 'Branch / Year', 'Scheduled Start', 'Scheduled End',
    'Published At', 'Status', 'Timeliness',
  ]];
  for (const f of report.faculty_timeliness) {
    for (const t of f.tests) {
      schedule.push([
        report.week_start_date, report.week_end_date, f.faculty_name, t.title, t.class_section,
        t.start_at, t.end_at, t.published_at || '', t.status, t.timeliness,
      ]);
    }
  }

  return workbookBuffer([
    { name: 'Weekly Performance', rows: perf, cols: [12, 12, 10, 7, 24, 14, 28, 30, 18, 22, 22, 22, 14, 14, 16, 22, 12, 10, 10, 12, 14] },
    { name: 'Student Summary', rows: studentSheet, cols: [12, 12, 10, 7, 24, 14, 28, 10, 10, 8, 8, 12, 8, 12, 16, 14] },
    { name: 'Faculty Timeliness', rows: timeliness, cols: [24, 28, 12, 10, 12, 8, 8, 8, 14] },
    { name: 'Test Schedule', rows: schedule, cols: [12, 12, 24, 30, 18, 22, 22, 22, 10, 14] },
  ]);
}

function pdfText(value) {
  return String(value ?? '').replace(/[^\x20-\x7E]/g, '?').replace(/([\\()])/g, '\\$1');
}

function wrapPdfLine(value, maxLength = 100) {
  const words = String(value ?? '').replace(/[^\x20-\x7E]/g, '?').split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let line = '';
  for (const word of words) {
    let remaining = word;
    if (line && line.length + remaining.length + 1 > maxLength) {
      lines.push(line);
      line = '';
    }
    while (remaining.length > maxLength) {
      lines.push(`${line ? `${line} ` : ''}${remaining.slice(0, maxLength)}`);
      line = '';
      remaining = remaining.slice(maxLength);
    }
    line = line ? `${line} ${remaining}` : remaining;
  }
  if (line) lines.push(line);
  return lines;
}

/** Plain, dependency-free PDF for the same filtered report data as the Excel export. */
export function buildWeeklyReportPdf(report) {
  const lines = [
    `Weekly performance report: ${report.week_start_date} to ${report.week_end_date}`,
    `Filters: ${report.scope.branch || 'All branches'}; year ${report.scope.year || 'all'}; subject ${report.scope.subject || 'all'}; test ${report.scope.test_id || 'all'}; student ${report.scope.student_id || 'all'}; result ${report.scope.result || 'all'}`,
    '',
    'STUDENT RESULTS',
    'Student | Roll | Test | Subject | Marks / Total | Pass mark | Result',
  ];
  for (const row of report.student_rows) {
    lines.push(`${row.student_name} | ${row.roll_number} | ${row.test_title} | ${row.subject} | ${row.marks_obtained ?? '-'} / ${row.total_marks} | ${row.pass_mark} | ${row.result}`);
  }
  lines.push('', 'FACULTY TEST TIMELINESS');
  for (const faculty of report.faculty_timeliness) {
    for (const test of faculty.tests) {
      lines.push(`${faculty.faculty_name} | ${test.title} | ${test.subject} | ${test.start_at} | ${test.timeliness}`);
    }
  }
  if (!report.student_rows.length) lines.push('No student results matched the selected filters.');

  const wrappedLines = lines.flatMap((line) => wrapPdfLine(line));
  const pageSize = 48;
  const chunks = [];
  for (let i = 0; i < wrappedLines.length; i += pageSize) chunks.push(wrappedLines.slice(i, i + pageSize));
  const objects = [];
  const kids = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  for (let i = 0; i < chunks.length; i += 1) {
    const pageId = 4 + i * 2;
    const contentId = pageId + 1;
    kids.push(`${pageId} 0 R`);
    const commands = chunks[i].map((line, j) =>
      `BT /F1 9 Tf 36 ${756 - j * 15} Td (${pdfText(line)}) Tj ET`).join('\n');
    const stream = `${commands}\n`;
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}endstream`;
  }
  objects[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${chunks.length} >>`;
  const body = ['%PDF-1.4\n'];
  const offsets = [0];
  let position = Buffer.byteLength(body[0], 'ascii');
  for (let i = 1; i < objects.length; i += 1) {
    const obj = `${i} 0 obj\n${objects[i]}\nendobj\n`;
    offsets[i] = position;
    body.push(obj);
    position += Buffer.byteLength(obj, 'ascii');
  }
  const xrefOffset = position;
  body.push(`xref\n0 ${objects.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < objects.length; i += 1) body.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  body.push(`trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  return Buffer.from(body.join(''), 'ascii');
}
