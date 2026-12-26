import { api, serverNow } from '../api.js';
import {
  autoReasonText, backLink, esc, fmtCountdown, fmtDateTime, fmtDuration, fmtRelative, fmtWindow, icon, loadingBlock,
  shell, statCard,
} from '../ui.js';

const STATE_ORDER = { open: 0, not_open: 1, submitted: 2, closed: 3 };

function examCard(e) {
  const nowMs = serverNow();
  const sub = e.submission;
  let chip = '';
  let foot = '';
  let cardClass = '';

  if (e.state === 'open') {
    chip = '<span class="chip chip-live"><span class="pulse-dot"></span>Open now</span>';
    cardClass = 'exam-card-open';
    if (sub && sub.status === 'in_progress') {
      const remaining = Date.parse(sub.deadline_at) - nowMs;
      foot = `
        <div class="card-note">${icon('clock', 15)} <span>Attempt in progress — <b>${esc(fmtCountdown(remaining))}</b> left. It resumes exactly where you left off.</span></div>
        <a class="btn btn-primary btn-block" href="/student/exam/${e.id}" data-link>Resume exam ${icon('arrow-right', 16)}</a>`;
    } else {
      foot = `
        <div class="card-note">${icon('clock', 15)} <span>Closes ${esc(fmtRelative(e.end_at, nowMs))} · ${esc(fmtDateTime(e.end_at))}</span></div>
        <a class="btn btn-primary btn-block" href="/student/exam/${e.id}" data-link>Start exam ${icon('arrow-right', 16)}</a>`;
    }
  } else if (e.state === 'not_open') {
    chip = '<span class="chip chip-warn">Not yet open</span>';
    foot = `
      <div class="card-note">${icon('calendar', 15)} <span>Opens ${esc(fmtDateTime(e.start_at))} (${esc(fmtRelative(e.start_at, nowMs))})</span></div>
      <button class="btn btn-secondary btn-block" type="button" disabled>Not yet open</button>`;
  } else if (e.state === 'submitted') {
    chip = sub && sub.auto_submitted
      ? '<span class="chip chip-warn">Auto-submitted</span>'
      : '<span class="chip chip-info">Submitted</span>';
    cardClass = e.results_available ? 'exam-card-results' : '';
    const parts = [`<div class="card-note">${icon('check-circle', 15)} <span>Submitted ${esc(fmtDateTime(sub.submitted_at))}</span></div>`];
    if (sub.auto_submitted) {
      parts.push(`<div class="card-note card-note-warn">${icon('alert-triangle', 15)} <span>Auto-submitted — ${esc(autoReasonText(sub.auto_submit_reason))}</span></div>`);
    }
    if (e.results_available && e.score) {
      parts.push(`
        <div class="score-row">
          <div><div class="score-big">${esc(e.score.obtained)}<span>/ ${esc(e.score.maximum)}</span></div><div class="hint">${e.score.passed ? 'Passed' : 'Failed'} · pass mark ${esc(e.score.pass_mark)}</div></div>
          <a class="btn btn-primary" href="/student/results/${e.id}" data-link>View results ${icon('arrow-right', 15)}</a>
        </div>`);
    } else {
      parts.push(`<div class="pending-row"><span class="chip chip-muted">${icon('lock', 12)} Results pending</span><span class="hint">Marks appear after your faculty releases results.</span></div>`);
    }
    foot = parts.join('');
  } else {
    chip = '<span class="chip chip-closed">Closed</span>';
    foot = `
      <div class="card-note">${icon('lock', 15)} <span>Closed ${esc(fmtDateTime(e.end_at))}${sub ? '' : ' — no attempt was recorded'}</span></div>
      <button class="btn btn-secondary btn-block" type="button" disabled>Closed</button>`;
  }

  return `
    <article class="card exam-card ${cardClass}">
      <div class="exam-card-top">
        <span class="chip chip-subject">${esc(e.subject)}</span>
        ${chip}
      </div>
      <h3 class="exam-card-title">${esc(e.title)}</h3>
      <div class="exam-meta">
        <span>${icon('calendar', 15)} ${esc(fmtWindow(e.start_at, e.end_at))}</span>
        <span>${icon('clock', 15)} ${esc(fmtDuration(e.duration_minutes))} attempt · ${e.question_count} question${e.question_count === 1 ? '' : 's'}</span>
        <span>${icon('award', 15)} ${e.total_marks} marks</span>
      </div>
      <div class="exam-card-foot">${foot}</div>
    </article>`;
}

export async function studentDashboardView(root, ctx) {
  root.innerHTML = shell({ role: 'student', active: 'exams', eyebrow: 'Student workspace', title: 'My exams', content: loadingBlock() });
  let data;
  try {
    data = await api('GET', '/api/student/dashboard');
  } catch (err) {
    if (!ctx.isStale()) root.innerHTML = shell({ role: 'student', active: 'exams', eyebrow: 'Student workspace', title: 'My exams', content: `<div class="card empty-state"><div class="empty-ic">${icon('alert-circle', 26)}</div><h3 class="empty-title">Could not load your exams</h3><p class="empty-text">${esc(err.message)}</p></div>` });
    return;
  }
  if (ctx.isStale()) return;

  const student = data.student;
  const exams = [...data.exams].sort((a, b) => {
    const d = STATE_ORDER[a.state] - STATE_ORDER[b.state];
    if (d !== 0) return d;
    if (a.state === 'open') return Date.parse(a.end_at) - Date.parse(b.end_at);
    if (a.state === 'not_open') return Date.parse(a.start_at) - Date.parse(b.start_at);
    return Date.parse(b.end_at) - Date.parse(a.end_at);
  });

  const openNow = exams.filter((e) => e.state === 'open').length;
  const upcoming = exams.filter((e) => e.state === 'not_open').length;
  const submitted = exams.filter((e) => e.state === 'submitted').length;
  const results = exams.filter((e) => e.results_available).length;

  const listHtml = exams.length
    ? `<div class="exam-grid">${exams.map(examCard).join('')}</div>`
    : `<div class="card empty-state">
        <div class="empty-ic">${icon('book', 26)}</div>
        <h3 class="empty-title">No exams assigned yet</h3>
        <p class="empty-text">When your faculty publishes an exam for your branch and year (${esc(student.class_section)}), it will appear here.</p>
      </div>`;

  root.innerHTML = shell({
    role: 'student',
    active: 'exams',
    eyebrow: 'Student workspace',
    title: 'My exams',
    subtitle: `Hello, <b>${esc(student.name)}</b> — these are the exams for <span class="chip chip-accent">${esc(student.class_section)}</span> · roll no. <span class="mono">${esc(student.roll_number)}</span>`,
    content: `
      <div class="stat-grid stat-grid-4">
        ${statCard({ iconName: 'play', label: 'Open now', value: openNow, hint: 'ready to start or resume' })}
        ${statCard({ iconName: 'calendar', label: 'Upcoming', value: upcoming, hint: 'not yet open' })}
        ${statCard({ iconName: 'check-circle', label: 'Submitted', value: submitted, hint: 'awaiting or with results' })}
        ${statCard({ iconName: 'award', label: 'Results available', value: results, hint: 'released by faculty' })}
      </div>
      <div class="section-bar mt-24">
        <h2 class="section-title">Assigned to you</h2>
        <span class="hint">Open now · Not yet open · Submitted · Closed</span>
      </div>
      ${listHtml}`,
  });
}

export async function studentResultView(root, ctx) {
  const examId = Number(ctx.params.id);
  root.innerHTML = shell({ role: 'student', active: 'exams', eyebrow: 'Results', title: 'Results', content: loadingBlock() });
  let data;
  try {
    data = await api('GET', `/api/student/exams/${examId}/result`);
  } catch (err) {
    if (ctx.isStale()) return;
    const notReleased = err.code === 'RESULTS_NOT_RELEASED';
    root.innerHTML = shell({
      role: 'student', active: 'exams', eyebrow: 'Results', title: 'Results not available',
      content: `<div class="card empty-state">
        <div class="empty-ic">${icon(notReleased ? 'lock' : 'alert-circle', 26)}</div>
        <h3 class="empty-title">${notReleased ? 'Results haven’t been released yet' : 'Could not load these results'}</h3>
        <p class="empty-text">${esc(err.message)}</p>
        <a class="btn btn-secondary" href="/student" data-link>${icon('arrow-left', 16)} Back to my exams</a>
      </div>`,
    });
    return;
  }
  if (ctx.isStale()) return;

  const pct = data.total_max > 0 ? Math.round((data.total_obtained / data.total_max) * 100) : 0;
  const sub = data.submission;

  const questionCards = data.questions.map((q) => {
    const isMcq = q.question_type === 'mcq';
    const hasAnswer = isMcq ? !!q.selected_option : !!(q.answer_text && q.answer_text.trim().length > 0);
    const marks = q.marks_awarded;
    const tone = marks === null || marks === undefined ? 'chip-muted' : (marks >= q.max_marks ? 'chip-live' : (marks <= 0 ? 'chip-danger' : 'chip-accent'));
    const marksText = marks === null || marks === undefined ? 'Not graded' : `${marks} / ${q.max_marks}`;
    const selected = String(q.selected_option || '').toUpperCase();
    const correct = String(q.correct_answer || '').toUpperCase();
    const letters = 'ABCDEF';
    const mcqHtml = isMcq ? `
      <div class="answer-label">Your answer <span class="label-opt">multiple choice · auto-graded</span></div>
      <div class="mcq-verdict">
        ${!selected
    ? '<span class="chip chip-muted">Unanswered · 0 marks</span>'
    : (selected === correct
      ? `<span class="chip chip-live">Correct · ${esc(marks ?? q.max_marks)} / ${q.max_marks}</span>`
      : `<span class="chip chip-danger">Incorrect · ${esc(marks ?? 0)} / ${q.max_marks}</span>`)}
      </div>
      <ul class="mcq-options-readonly">
        ${(q.options || []).map((opt, j) => {
    const letter = letters[j];
    const cls = [letter === correct ? 'is-correct' : '', letter === selected ? 'is-selected' : '', letter === selected && letter !== correct ? 'is-wrong' : ''].filter(Boolean).join(' ');
    return `
            <li class="mcq-opt ${cls}">
              <span class="mcq-letter">${letter}</span>
              <span class="mcq-text">${esc(opt)}</span>
              <span class="mcq-tags">
                ${letter === correct ? '<span class="chip chip-live">Correct answer</span>' : ''}
                ${letter === selected ? '<span class="chip chip-info">Your choice</span>' : ''}
              </span>
            </li>`;
  }).join('')}
      </ul>` : `
      <div class="answer-label">Your answer</div>
      <div class="answer-text ${hasAnswer ? '' : 'answer-empty'}">${hasAnswer ? esc(q.answer_text) : 'You did not write an answer for this question.'}</div>`;
    return `
      <article class="card result-q">
        <header class="answer-head">
          <div class="answer-no"><span class="q-dot">${q.position}</span> Question ${q.position}</div>
          <div class="answer-head-tags">
            ${isMcq ? '<span class="chip chip-info">Multiple choice</span>' : ''}
            <span class="chip ${tone}">${esc(marksText)}</span>
          </div>
        </header>
        <div class="answer-q">${esc(q.question_text)}</div>
        ${mcqHtml}
        ${q.diagram_image ? `
          <div class="answer-diagram-wrap">
            <div class="answer-label">Your diagram photo</div>
            <a href="${esc(q.diagram_image)}" target="_blank" rel="noopener" class="answer-diagram-link" title="Open your diagram photo full size">
              <img class="answer-diagram" src="${esc(q.diagram_image)}" alt="Diagram photo you captured for question ${q.position}">
            </a>
          </div>` : ''}
        ${q.faculty_comment ? `
          <div class="comment-block">
            <div class="comment-label">${icon('edit', 14)} Faculty comment</div>
            <div class="comment-text">${esc(q.faculty_comment)}</div>
          </div>` : ''}
      </article>`;
  }).join('');

  root.innerHTML = shell({
    role: 'student',
    active: 'exams',
    eyebrow: 'Results',
    title: data.exam.title,
    subtitle: `<div class="sub-line"><span>${esc(data.exam.subject)}</span><span class="sub-dot">·</span><span class="chip chip-accent">${esc(data.exam.class_section)}</span><span class="sub-dot">·</span><span>Results released ${esc(fmtDateTime(data.released_at))}</span></div>`,
    actions: `<a class="btn btn-secondary" href="/student" data-link>${icon('arrow-left', 16)} My exams</a>`,
    content: `
      <section class="card card-pad result-hero">
        <div>
          <div class="eyebrow">Final score</div>
          <div class="result-score">${esc(data.total_obtained)}<span class="result-score-of">/ ${esc(data.total_max)}</span></div>
          <div class="hint">${esc(pct)}% · ${data.passed ? 'Passed' : 'Failed'} (pass mark ${esc(data.pass_mark)}) · ${sub.auto_submitted ? `Auto-submitted (${esc(autoReasonText(sub.auto_submit_reason))})` : 'Submitted'} on ${esc(fmtDateTime(sub.submitted_at))}</div>
        </div>
        <div class="result-ring" style="--pct:${pct}">
          <div class="result-ring-inner"><b>${esc(pct)}%</b></div>
        </div>
      </section>

      <div class="section-bar mt-24">
        <h2 class="section-title">Question breakdown</h2>
        <span class="hint">${data.questions.length} question${data.questions.length === 1 ? '' : 's'}</span>
      </div>
      <div class="result-list">${questionCards}</div>

      <div class="page-foot">${backLink('/student', 'Back to my exams')}</div>`,
  });
}
