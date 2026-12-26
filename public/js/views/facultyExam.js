import { api, apiDownload } from '../api.js';
import { navigate } from '../core.js';
import {
  autoReasonText, backLink, confirmDialog, emptyBlock, esc, examStatusChip, fmtDateTime, fmtDuration, fmtRelative,
  fmtWindow, icon, initials, loadingBlock, progressBar, shell, toast, yearLabel,
} from '../ui.js';

function metaItem(ic, label, value, hint = '') {
  return `
    <div class="meta-item">
      <div class="meta-ic">${icon(ic, 18)}</div>
      <div>
        <div class="meta-label">${esc(label)}</div>
        <div class="meta-value">${esc(value)}</div>
        ${hint ? `<div class="meta-hint">${esc(hint)}</div>` : ''}
      </div>
    </div>`;
}

export async function facultyExamView(root, ctx) {
  const examId = Number(ctx.params.id);
  let data = null;
  let busy = false;

  function windowHint(exam) {
    const now = Date.now();
    if (exam.status === 'draft') return 'Not visible to students until published';
    if (exam.status === 'live') {
      if (now < Date.parse(exam.start_at)) return `Opens ${fmtRelative(exam.start_at, now)}`;
      return `Closes ${fmtRelative(exam.end_at, now)}`;
    }
    const closedAt = exam.closed_at || exam.end_at;
    return `Closed ${fmtRelative(closedAt, now)}`;
  }

  function releaseChecklist(exam, release, submittedCount, totalAnswers) {
    const codes = new Set(release.blockers.map((b) => b.code));
    const items = [
      {
        ok: exam.status === 'closed',
        text: exam.status === 'closed'
          ? 'Exam is closed — no one can start or continue'
          : (exam.status === 'draft' ? 'Publish the exam first' : 'Close the exam before releasing results'),
      },
      {
        ok: submittedCount > 0,
        text: submittedCount > 0 ? `${submittedCount} submission${submittedCount === 1 ? '' : 's'} received` : 'No submissions yet',
      },
      {
        ok: release.in_progress_count === 0 && submittedCount > 0,
        text: release.in_progress_count === 0
          ? 'No attempts in progress'
          : `${release.in_progress_count} attempt${release.in_progress_count === 1 ? ' is' : 's are'} still in progress`,
      },
      {
        ok: submittedCount > 0 && release.graded_answers === release.total_answers,
        text: release.total_answers === 0
          ? 'No answers to grade yet'
          : (release.graded_answers === release.total_answers
            ? `All ${release.total_answers} answers are graded`
            : `${release.graded_answers} of ${release.total_answers} answers graded — ${release.total_answers - release.graded_answers} still need marks`),
      },
    ];
    void codes;
    return items.map((it) => `
      <li class="check-item ${it.ok ? 'is-ok' : 'is-todo'}">
        <span class="check-ic">${icon(it.ok ? 'check' : 'x', 13)}</span><span>${esc(it.text)}</span>
      </li>`).join('');
  }

  function submissionRow(s, threshold) {
    let statusCell;
    if (s.status === 'in_progress') {
      statusCell = `<span class="chip chip-muted">In progress</span><div class="cell-sub">Started ${esc(fmtDateTime(s.started_at))}</div>`;
    } else if (s.auto_submitted) {
      statusCell = `<span class="chip chip-warn">Auto-submitted</span><div class="cell-sub">${esc(autoReasonText(s.auto_submit_reason))}</div>`;
    } else {
      statusCell = '<span class="chip chip-info">Submitted</span>';
    }
    const submittedCell = s.submitted_at
      ? `<div>${esc(fmtDateTime(s.submitted_at))}</div><div class="cell-sub">${esc(fmtRelative(s.submitted_at))}</div>`
      : '<span class="cell-sub">—</span>';
    const gradedCell = s.status === 'in_progress'
      ? '<span class="cell-sub">—</span>'
      : `<div class="grade-pill">${progressBar(s.status === 'in_progress' ? 0 : (s.question_count ? s.graded_count : 0), s.question_count, s.fully_graded ? 'pbar-ok' : '')}<span>${s.graded_count}/${s.question_count} graded</span></div>${s.fully_graded ? '<div class="cell-sub text-ok">Fully graded</div>' : ''}`;
    const action = s.status === 'in_progress'
      ? '<span class="cell-sub">Awaiting submission</span>'
      : `<a class="btn btn-sm ${s.fully_graded ? 'btn-secondary' : 'btn-primary'}" href="/faculty/submissions/${s.id}" data-link>${s.fully_graded ? 'Review' : 'Grade'}</a>`;
    return `
      <tr>
        <td>
          <div class="cell-person">
            <div class="avatar avatar-sm">${esc(initials(s.student.name))}</div>
            <div><div class="cell-strong">${esc(s.student.name)}</div><div class="cell-sub">${esc(s.student.roll_number)}</div></div>
          </div>
        </td>
        <td>${statusCell}</td>
        <td>${submittedCell}</td>
        <td>
          <span class="chip ${s.violation_count > 0 ? 'chip-danger' : 'chip-muted'}">${s.violation_count}</span>
          <span class="cell-sub"> / ${threshold} limit</span>
        </td>
        <td>${gradedCell}</td>
        <td class="cell-actions">${action}</td>
      </tr>`;
  }

  function paint() {
    const exam = data.exam;
    const release = data.release;
    const examUrl = `/faculty/exams/${exam.id}`;
    const released = !!release.released_at;

    let actions = '';
    if (exam.status === 'draft') {
      actions = `
        <a class="btn btn-secondary" href="${examUrl}/edit" data-link>${icon('edit', 16)} Edit draft</a>
        <button type="button" class="btn btn-primary" id="publish-exam">${icon('send', 16)} Publish exam</button>
        <button type="button" class="btn btn-danger-outline" id="delete-exam">${icon('trash', 16)} Delete</button>`;
    } else if (exam.status === 'live') {
      actions = `<button type="button" class="btn btn-danger-outline" id="close-exam">${icon('lock', 16)} Close exam now</button>`;
    }

    const releaseBlock = released
      ? `
        <div class="release-done">
          <div class="release-done-ic">${icon('check-circle', 26)}</div>
          <div>
            <div class="release-done-title">Results released ${esc(fmtDateTime(release.released_at))}</div>
            <div class="release-done-text">Every student who submitted this exam can now see their marks and your comments. Grading is locked.</div>
          </div>
        </div>`
      : `
        <ul class="check-list">${releaseChecklist(exam, release, release.submitted_count, release.total_answers)}</ul>
        <div class="release-actions">
          <button type="button" class="btn btn-primary btn-lg" id="release-btn" ${release.can_release ? '' : 'disabled'}>${icon('award', 18)} Release results to all students</button>
          <p class="hint">${release.can_release
    ? `Marks and feedback become visible to every student in <b>${esc(exam.class_section)}</b> at the same moment. This cannot be undone.`
    : 'Release unlocks once the checklist above is clear.'}</p>
        </div>`;

    const subsTable = data.submissions.length
      ? `
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Student</th><th>Status</th><th>Submitted</th><th>Violations</th><th>Grading</th><th></th></tr></thead>
            <tbody>${data.submissions.map((s) => submissionRow(s, exam.violation_threshold)).join('')}</tbody>
          </table>
        </div>`
      : emptyBlock({
        iconName: 'inbox',
        title: 'No submissions yet',
        text: exam.status === 'draft'
          ? 'Publish the exam so students in this class / section can attempt it during the window.'
          : 'Submissions will appear here as soon as students start the exam.',
      });

    root.innerHTML = shell({
      role: 'faculty',
      active: 'exams',
      title: exam.title,
      eyebrow: 'Exam',
      subtitle: `
        <div class="sub-line">
          <span>${esc(exam.subject)}</span><span class="sub-dot">·</span><span class="chip chip-accent">${esc(exam.class_section)}</span>
          ${exam.branch ? `<span class="chip chip-accent">${esc(exam.branch)} branch</span>` : ''}
          <span class="sub-dot">·</span>${examStatusChip(exam.status)}
          ${released ? '<span class="chip chip-released">Results released</span>' : ''}
        </div>`,
      actions,
      content: `
        <div class="form-back">${backLink('/faculty', 'Back to exams')}</div>

        <section class="card card-pad">
          <div class="meta-grid">
            ${metaItem('calendar', 'Exam window', fmtWindow(exam.start_at, exam.end_at), windowHint(exam))}
            ${metaItem('clock', 'Duration per attempt', fmtDuration(exam.duration_minutes), 'Capped by the window close time')}
            ${metaItem('shield', 'Violation threshold', `${exam.violation_threshold} violation${exam.violation_threshold === 1 ? '' : 's'}`, 'Auto-submits when the limit is reached')}
            ${metaItem('file', 'Questions & marks', `${data.questions.length} question${data.questions.length === 1 ? '' : 's'} · ${data.total_marks} total · ${exam.pass_mark} to pass`, exam.status === 'draft' ? 'Visible after publishing' : `Published ${fmtDateTime(exam.published_at)}`)}
            ${metaItem('users', 'Audience', data.audience.mode === 'selected'
    ? `${data.audience.target_count} selected student${data.audience.target_count === 1 ? '' : 's'}`
    : `All ${data.audience.eligible_count} student${data.audience.eligible_count === 1 ? '' : 's'} in ${exam.branch} · ${yearLabel(exam.year)}`,
    data.audience.mode === 'selected' ? `Only selected ${exam.branch} ${yearLabel(exam.year)} students see this test` : 'Everyone in this branch and year sees it')}
          </div>
          ${exam.status === 'draft' ? `
            <div class="notice notice-info mt-16">${icon('info', 18)}<div>This exam is a <b>draft</b> — students cannot see it. Publish it to make it available in its window.</div></div>` : ''}
        </section>

        <section class="card card-pad mt-16 release-card ${released ? 'is-released' : ''}">
          <div class="section-head">
            <div>
              <h2 class="section-title">Release results</h2>
              <p class="section-sub">Results are released for the whole exam at once — never student by student.</p>
            </div>
            ${released ? '<span class="chip chip-released">Released</span>' : (release.can_release ? '<span class="chip chip-live"><span class="pulse-dot"></span>Ready to release</span>' : '<span class="chip chip-muted">Locked</span>')}
          </div>
          ${releaseBlock}
        </section>

        <section class="card mt-24">
          <div class="card-head">
            <div>
              <h2 class="card-title">Submissions <span class="count-badge">${data.submissions.length}</span></h2>
              <p class="card-sub">Open a submission to read the full answers, the timestamped violation log and enter marks per question.</p>
            </div>
            <div class="card-head-actions">
              ${data.submissions.length ? `<button type="button" class="btn btn-sm btn-secondary" id="download-results">${icon('file', 15)} Download results (Excel)</button>` : ''}
            </div>
          </div>
          ${subsTable}
        </section>`,
    });
    bind();
  }

  function bind() {
    const publishBtn = root.querySelector('#publish-exam');
    if (publishBtn) publishBtn.addEventListener('click', async () => {
      if (busy) return;
      const exam = data.exam;
      const ok = await confirmDialog({
        title: 'Publish this exam?',
        message: `Students in <b>${esc(exam.class_section)}</b> will see “${esc(exam.title)}” and can start once the window opens (${esc(fmtDateTime(exam.start_at))}). <br><br>Published exams can’t be edited — only closed.`,
        confirmLabel: 'Publish exam',
      });
      if (!ok) return;
      busy = true;
      try {
        await api('POST', `/api/faculty/exams/${examId}/publish`);
        toast('Exam published.', 'success');
        await reload();
      } catch (err) { toast(err.message, 'error', { duration: 6000 }); } finally { busy = false; }
    });

    const closeBtn = root.querySelector('#close-exam');
    if (closeBtn) closeBtn.addEventListener('click', async () => {
      if (busy) return;
      const inProgress = data.release.in_progress_count;
      const extra = inProgress > 0
        ? ` <b>${inProgress}</b> attempt${inProgress === 1 ? ' is' : 's are'} still in progress and will be auto-submitted immediately.`
        : '';
      const ok = await confirmDialog({
        title: 'Close this exam now?',
        message: `No student will be able to start or continue this exam after it closes.${extra} Submitted answers are kept.`,
        confirmLabel: 'Close exam now',
        danger: true,
      });
      if (!ok) return;
      busy = true;
      try {
        await api('POST', `/api/faculty/exams/${examId}/close`);
        toast('Exam closed.', 'success');
        await reload();
      } catch (err) { toast(err.message, 'error'); } finally { busy = false; }
    });

    const deleteBtn = root.querySelector('#delete-exam');
    if (deleteBtn) deleteBtn.addEventListener('click', async () => {
      if (busy) return;
      const ok = await confirmDialog({
        title: 'Delete this draft?',
        message: `“${esc(data.exam.title)}” and its ${data.questions.length} question${data.questions.length === 1 ? '' : 's'} will be permanently deleted. This can’t be undone.`,
        confirmLabel: 'Delete draft',
        danger: true,
      });
      if (!ok) return;
      busy = true;
      try {
        await api('DELETE', `/api/faculty/exams/${examId}`);
        toast('Draft deleted.', 'success');
        navigate('/faculty');
      } catch (err) { toast(err.message, 'error'); busy = false; }
    });

    const downloadBtn = root.querySelector('#download-results');
    if (downloadBtn) downloadBtn.addEventListener('click', async () => {
      downloadBtn.disabled = true;
      try {
        await apiDownload('GET', `/api/faculty/exams/${examId}/results.xlsx`, undefined, `exam-${examId}-results.xlsx`);
      } catch (err) { toast(err.message, 'error'); } finally { downloadBtn.disabled = false; }
    });

    const releaseBtn = root.querySelector('#release-btn');
    if (releaseBtn) releaseBtn.addEventListener('click', async () => {
      if (busy || releaseBtn.disabled) return;
      const ok = await confirmDialog({
        title: 'Release results to all students?',
        message: `Marks and feedback for “${esc(data.exam.title)}” will become visible to <b>all ${data.release.submitted_count} student${data.release.submitted_count === 1 ? '' : 's'}</b> in ${esc(data.exam.class_section)} at once. <br><br>Grading will be locked and results cannot be un-released.`,
        confirmLabel: 'Release results',
      });
      if (!ok) return;
      busy = true;
      try {
        await api('POST', `/api/faculty/exams/${examId}/release`);
        toast('Results released to all students.', 'success');
        await reload();
      } catch (err) { toast(err.message, 'error', { duration: 6000 }); } finally { busy = false; }
    });
  }

  async function reload() {
    data = await api('GET', `/api/faculty/exams/${examId}`);
    if (ctx.isStale()) return;
    paint();
  }

  root.innerHTML = shell({ role: 'faculty', active: 'exams', eyebrow: 'Exam', title: 'Exam', content: loadingBlock() });
  try {
    data = await api('GET', `/api/faculty/exams/${examId}`);
  } catch (err) {
    if (ctx.isStale()) return;
    root.innerHTML = shell({
      role: 'faculty', active: 'exams', eyebrow: 'Exam', title: 'Exam not available',
      content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not open this exam</h3><p class="empty-text">${esc(err.message)}</p>${backLink('/faculty', 'Back to exams')}</div>`,
    });
    return;
  }
  if (ctx.isStale()) return;
  paint();
}
