import { api, apiDownload } from '../api.js';
import { navigate } from '../core.js';
import {
  emptyBlock, esc, fmtDate, fmtDateTime, fmtTimeShort, icon, loadingBlock, shell, statCard, toast,
  yearLabel, yearOptionsHtml,
} from '../ui.js';

function timelinessChip(value) {
  if (value === 'On time') return '<span class="chip chip-live">On time</span>';
  if (value === 'Late') return '<span class="chip chip-danger">Late</span>';
  if (value === 'Missed') return '<span class="chip chip-danger">Missed</span>';
  if (value === 'Upcoming') return '<span class="chip chip-warn">Upcoming</span>';
  return '<span class="chip chip-closed">—</span>';
}

function resultChip(value) {
  if (value === 'Passed') return '<span class="chip chip-live">Passed</span>';
  if (value === 'Failed') return '<span class="chip chip-danger">Failed</span>';
  if (value === 'Pending') return '<span class="chip chip-muted">Pending</span>';
  return '<span class="chip chip-muted">Not attempted</span>';
}

function pct(value) {
  return value === null || value === undefined ? '—' : `${value}%`;
}

async function reportsView(root, ctx, role) {
  const isAdmin = role === 'admin';
  const base = isAdmin ? '/api/admin/reports/weekly' : '/api/faculty/reports/weekly';
  const weekParam = ctx.query.get('week') || '';
  const yearParam = ctx.query.get('year') || '';
  const branchParam = isAdmin ? (ctx.query.get('branch') || '') : '';
  const subjectParam = ctx.query.get('subject') || '';
  const testParam = ctx.query.get('test_id') || '';
  const studentParam = ctx.query.get('student_id') || '';
  const resultParam = ctx.query.get('result') || '';

  const qs = new URLSearchParams();
  if (weekParam) qs.set('week', weekParam);
  if (yearParam) qs.set('year', yearParam);
  if (isAdmin && branchParam) qs.set('branch', branchParam);
  if (subjectParam) qs.set('subject', subjectParam);
  if (testParam) qs.set('test_id', testParam);
  if (studentParam) qs.set('student_id', studentParam);
  if (resultParam) qs.set('result', resultParam);

  root.innerHTML = shell({
    role,
    active: 'reports',
    eyebrow: isAdmin ? 'Administration' : 'Faculty workspace',
    title: 'Weekly performance reports',
    content: loadingBlock('Building your weekly report…'),
  });

  let data;
  try {
    data = await api('GET', `${base}?${qs.toString()}`);
  } catch (err) {
    if (!ctx.isStale()) {
      root.innerHTML = shell({
        role, active: 'reports', eyebrow: isAdmin ? 'Administration' : 'Faculty workspace',
        title: 'Weekly performance reports',
        content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not load the report</h3><p class="empty-text">${esc(err.message)}</p></div>`,
      });
    }
    return;
  }
  if (ctx.isStale()) return;

  const s = data.summary || {};
  const weekValue = data.week_start_date || '';
  const yearValue = yearParam || '';
  const branchValue = branchParam || '';
  const filterOptions = data.filter_options || { subjects: [], tests: [], students: [] };

  const filterBar = `
    <section class="card report-filters">
      <div class="report-filter-grid">
        <div class="field">
          <label class="label" for="report-week">Week (any day in the week)</label>
          <input class="input" type="date" id="report-week" value="${esc(weekValue)}">
        </div>
        <div class="field">
          <label class="label" for="report-year">Year</label>
          <select class="input" id="report-year">
            <option value="">All years</option>
            ${[1, 2, 3, 4].map((y) => `<option value="${y}" ${String(y) === String(yearValue) ? 'selected' : ''}>${esc(yearLabel(y))}</option>`).join('')}
          </select>
        </div>
        ${isAdmin ? `
        <div class="field">
          <label class="label" for="report-branch">Branch</label>
          <select class="input" id="report-branch">
            <option value="">All branches</option>
            ${(data.branches || []).map((b) => `<option value="${esc(b)}" ${b.toLowerCase() === branchValue.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`).join('')}
          </select>
        </div>` : `<div class="field"><span class="label">Branch</span><div class="report-fixed"><span class="chip chip-accent">${esc((data.scope && data.scope.branch) || 'Your branch')}</span></div></div>`}
        <div class="field">
          <label class="label" for="report-subject">Subject</label>
          <select class="input" id="report-subject">
            <option value="">All subjects</option>
            ${(filterOptions.subjects || []).map((subject) => `<option value="${esc(subject)}" ${subject.toLowerCase() === subjectParam.toLowerCase() ? 'selected' : ''}>${esc(subject)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="label" for="report-test">Test</label>
          <select class="input" id="report-test">
            <option value="">All tests</option>
            ${(filterOptions.tests || []).map((test) => `<option value="${test.id}" ${String(test.id) === testParam ? 'selected' : ''}>${esc(test.title)} · ${esc(test.subject)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="label" for="report-student">Student</label>
          <select class="input" id="report-student">
            <option value="">All students</option>
            ${(filterOptions.students || []).map((student) => `<option value="${student.id}" ${String(student.id) === studentParam ? 'selected' : ''}>${esc(student.name)} · ${esc(student.roll_number)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="label" for="report-result">Pass / fail</label>
          <select class="input" id="report-result">
            <option value="">All results</option>
            <option value="Passed" ${resultParam === 'Passed' ? 'selected' : ''}>Passed</option>
            <option value="Failed" ${resultParam === 'Failed' ? 'selected' : ''}>Failed</option>
          </select>
        </div>
      </div>
      <div class="report-week-note">
        ${icon('calendar', 15)} <span><b>${esc(fmtDate(data.week_start))}</b> to <b>${esc(fmtDate(data.week_end))}</b> · Each test uses its own pass marks.</span>
      </div>
    </section>`;

  const testsHtml = (data.tests || []).length
    ? `
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>Test</th><th>Faculty</th><th>Branch / year</th><th>Scheduled</th><th>Published</th><th>Timeliness</th><th class="num">Pass marks</th><th class="num">Submitted</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Not attempted</th><th class="num">Avg %</th></tr>
          </thead>
          <tbody>
            ${data.tests.map((t) => `
              <tr>
                <td><div class="cell-strong">${esc(t.title)}</div><div class="cell-sub">${esc(t.subject)}</div></td>
                <td>${esc(t.faculty_name)}</td>
                <td><span class="chip chip-accent">${esc(t.class_section)}</span></td>
                <td><div>${esc(fmtDate(t.start_at))}</div><div class="cell-sub">${esc(fmtTimeShort(t.start_at))} – ${esc(fmtTimeShort(t.end_at))}</div></td>
                <td>${t.published_at ? esc(fmtDateTime(t.published_at)) : '<span class="cell-sub">Not published</span>'}</td>
                <td>${timelinessChip(t.timeliness)}</td>
                <td class="num">${t.pass_mark} / ${t.total_marks}</td>
                <td class="num">${t.submitted_count} / ${t.eligible_count}</td>
                <td class="num">${t.passed_count}</td>
                <td class="num">${t.failed_count}</td>
                <td class="num">${t.not_attempted_count}</td>
                <td class="num">${pct(t.average_percentage)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`
    : emptyBlock({ iconName: 'calendar', title: 'No tests scheduled in this week', text: 'Pick another week, clear the filters, or publish a test scheduled in this week.' });

  const timelinessHtml = (data.faculty_timeliness || []).length
    ? `
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Faculty</th><th>Branch</th><th class="num">Tests scheduled</th><th class="num">On time</th><th class="num">Late</th><th class="num">Missed</th><th class="num">Upcoming</th><th class="num">On-time %</th><th>Tests</th></tr></thead>
          <tbody>
            ${data.faculty_timeliness.map((f) => `
              <tr>
                <td><div class="cell-strong">${esc(f.faculty_name)}</div><div class="cell-sub">${esc(f.faculty_email)}</div></td>
                <td><span class="chip chip-accent">${esc(f.branch)}</span></td>
                <td class="num">${f.tests_scheduled}</td>
                <td class="num">${f.on_time}</td>
                <td class="num">${f.late}</td>
                <td class="num">${f.missed}</td>
                <td class="num">${f.upcoming}</td>
                <td class="num">${pct(f.on_time_percentage)}</td>
                <td>
                  ${f.tests.length ? f.tests.map((t) => `
                    <div class="timeliness-test">
                      <span class="cell-strong">${esc(t.title)}</span>
                      <span class="cell-sub">${esc(fmtDate(t.start_at))} ${esc(fmtTimeShort(t.start_at))}</span>
                      ${timelinessChip(t.timeliness)}
                    </div>`).join('') : '<span class="cell-sub">No tests scheduled</span>'}
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`
    : emptyBlock({ iconName: 'users', title: 'No faculty to show', text: 'Add faculty or choose a different branch filter.' });

  const studentsHtml = (data.student_summary || []).length
    ? `
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>Student</th><th>Roll number</th><th>Branch / year</th><th class="num">Attempted</th><th class="num">Passed tests</th><th class="num">Failed tests</th><th class="num">Not attempted</th><th class="num">Average %</th><th>Overall result</th></tr>
          </thead>
          <tbody>
            ${data.student_summary.map((st) => `
              <tr>
                <td><div class="cell-strong">${esc(st.student_name)}</div><div class="cell-sub">${esc(st.email)}</div></td>
                <td class="cell-strong">${esc(st.roll_number)}</td>
                <td><span class="chip chip-accent">${esc(st.branch)} · ${esc(yearLabel(st.year))}</span></td>
                <td class="num">${st.attempted} / ${st.tests_scheduled}</td>
                <td class="num">${st.passed}</td>
                <td class="num">${st.failed}</td>
                <td class="num">${st.not_attempted + st.pending}</td>
                <td class="num">${pct(st.average_percentage)}</td>
                <td>${resultChip(st.overall_result)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`
    : emptyBlock({ iconName: 'users', title: 'No student results in this week', text: 'Students appear here once a published test scheduled in this week has eligible students in its branch and year.' });

  root.innerHTML = shell({
    role,
    active: 'reports',
    eyebrow: isAdmin
      ? `Administration${data.scope && data.scope.branch ? ` · ${data.scope.branch} branch` : ''}`
      : `Faculty workspace${data.scope && data.scope.branch ? ` · ${data.scope.branch} branch` : ''}`,
    title: 'Weekly performance reports',
    subtitle: 'Passed and failed students for the selected week, with each test using its configured pass marks and faculty tests labelled on time, late, missed or upcoming.',
    actions: `<button type="button" class="btn btn-secondary" id="download-report-xlsx">${icon('file', 16)} Download Excel</button><button type="button" class="btn btn-primary" id="download-report-pdf">${icon('file', 16)} Download PDF</button>`,
    content: `
      ${filterBar}
      <div class="stat-grid stat-grid-4 mt-24">
        ${statCard({ iconName: 'check-circle', label: 'Tests on time', value: `${s.tests_on_time || 0} / ${s.tests_scheduled || 0}`, hint: `${s.tests_late || 0} late · ${s.tests_missed || 0} missed · ${s.tests_upcoming || 0} upcoming` })}
        ${statCard({ iconName: 'users', label: 'Students passed', value: s.students_passed || 0, hint: `${s.students_failed || 0} failed · test-specific pass marks` })}
        ${statCard({ iconName: 'award', label: 'Test results passed', value: s.passed_count || 0, hint: `${s.failed_count || 0} failed · ${s.not_attempted_count || 0} not attempted` })}
        ${statCard({ iconName: 'chart', label: 'Student results', value: s.student_results_total || 0, hint: `${s.tests_published || 0} published test${s.tests_published === 1 ? '' : 's'} in this week` })}
      </div>
      <section class="card mt-24">
        <div class="card-head">
          <div>
            <h2 class="card-title">Faculty timeliness</h2>
            <p class="card-sub">Published by the start is on time; later publication is late. Unpublished tests are missed after their window ends, late once their start passes, and upcoming before then.</p>
          </div>
        </div>
        ${timelinessHtml}
      </section>
      <section class="card mt-24">
        <div class="card-head">
          <div>
            <h2 class="card-title">Tests in this week</h2>
            <p class="card-sub">Passed / failed counts per test, calculated from saved marks — the same totals students and faculty see.</p>
          </div>
        </div>
        ${testsHtml}
      </section>
      <section class="card mt-24">
        <div class="card-head">
          <div>
            <h2 class="card-title">Passed and failed students</h2>
            <p class="card-sub">An overall pass requires at least one attempted test and enough total marks to meet the sum of that student’s pass marks for attempted tests.</p>
          </div>
        </div>
        ${studentsHtml}
      </section>`,
  });

  const buildQuery = () => {
    const week = root.querySelector('#report-week').value;
    const year = root.querySelector('#report-year').value;
    const branchEl = root.querySelector('#report-branch');
    const branch = branchEl ? branchEl.value : '';
    const p = new URLSearchParams();
    if (week) p.set('week', week);
    if (year) p.set('year', year);
    if (isAdmin && branch) p.set('branch', branch);
    const subject = root.querySelector('#report-subject').value;
    const test = root.querySelector('#report-test').value;
    const student = root.querySelector('#report-student').value;
    const result = root.querySelector('#report-result').value;
    if (subject) p.set('subject', subject);
    if (test) p.set('test_id', test);
    if (student) p.set('student_id', student);
    if (result) p.set('result', result);
    return p.toString();
  };
  const applyFilters = () => navigate(`/${role}/reports?${buildQuery()}`, { replace: true });
  root.querySelector('#report-week').addEventListener('change', applyFilters);
  root.querySelector('#report-year').addEventListener('change', applyFilters);
  const branchEl = root.querySelector('#report-branch');
  if (branchEl) branchEl.addEventListener('change', applyFilters);
  root.querySelector('#report-subject').addEventListener('change', applyFilters);
  root.querySelector('#report-test').addEventListener('change', applyFilters);
  root.querySelector('#report-student').addEventListener('change', applyFilters);
  root.querySelector('#report-result').addEventListener('change', applyFilters);

  const downloadReport = async (button, extension) => {
    button.disabled = true;
    try {
      const effectiveWeek = data.week_start_date;
      const p = new URLSearchParams(buildQuery());
      p.set('week', effectiveWeek);
      const filename = `weekly-performance-${effectiveWeek}.${extension}`;
      await apiDownload('GET', `${base}.${extension}?${p.toString()}`, undefined, filename);
      toast(`Weekly report ${extension.toUpperCase()} downloaded.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  };
  root.querySelector('#download-report-xlsx').addEventListener('click', (e) => downloadReport(e.currentTarget, 'xlsx'));
  root.querySelector('#download-report-pdf').addEventListener('click', (e) => downloadReport(e.currentTarget, 'pdf'));
}

export function adminReportsView(root, ctx) { return reportsView(root, ctx, 'admin'); }
export function facultyReportsView(root, ctx) { return reportsView(root, ctx, 'faculty'); }
