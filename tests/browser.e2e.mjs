/**
 * End-to-end browser test for ExamX using Playwright + the system Edge browser.
 * Drives the real UI through the full lifecycle:
 *   admin -> faculty -> students -> exam -> student attempt (autosave, resume,
 *   violations, auto-submit, manual submit) -> grading -> release -> results.
 *
 * Run: npm run test:e2e
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createApp } from '../src/app.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(__dirname, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
fs.rmSync(path.join(SHOTS, 'FAILURE.png'), { force: true });

const ADMIN_EMAIL = 'admin@examx.edu';
const ADMIN_PASS = 'Admin@12345';
const FAC_EMAIL = 'ada.rao@college.edu';
const FAC_PASS = 'Faculty@123';

function localInput(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

let stepNo = 0;
function step(name) {
  stepNo += 1;
  console.log(`\n[${String(stepNo).padStart(2, '0')}] ${name}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'examx-e2e-'));
  const app = createApp({
    dbPath: path.join(tmpDir, 'pgdata'),
    adminEmail: ADMIN_EMAIL,
    adminPassword: ADMIN_PASS,
    quiet: true,
  });
  const addr = await app.listen(0);
  const base = `http://127.0.0.1:${addr.port}`;
  console.log(`ExamX e2e server: ${base}`);

  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) {
      consoleErrors.push(`console: ${msg.text()}`);
    }
  });

  const shot = async (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  const confirmOk = async () => {
    await page.waitForSelector('.modal-backdrop .modal-actions [data-x="ok"]');
    await page.click('.modal-backdrop .modal-actions [data-x="ok"]');
  };
  const logout = async () => {
    await page.click('[data-action="logout"]');
    await page.waitForSelector('.landing .hero-title');
  };
  const login = async (role, email, password) => {
    await page.goto(`${base}/${role}/login`);
    await page.waitForSelector('#login-form');
    await page.fill('#login-email', email);
    await page.fill('#login-password', password);
    await page.click('#login-submit');
  };

  try {
    /* ---------------------------------------------------------------- landing */
    step('Landing page renders with three role entrances');
    await page.goto(base + '/');
    await page.waitForSelector('.hero-title');
    assert.match(await page.textContent('.hero-title'), /Exams, without/);
    assert.equal(await page.locator('.role-card').count(), 3);
    await shot('01-landing');

    step('Role guard: unauthenticated visitor is sent to the matching login');
    await page.goto(`${base}/faculty`);
    await page.waitForURL(/\/faculty\/login\?next=/);
    await page.waitForSelector('#login-form');

    step('Admin login screen rejects a wrong password with a readable error');
    await page.goto(`${base}/admin/login`);
    await page.waitForSelector('#login-form');
    await shot('02-login-admin');
    await page.fill('#login-email', ADMIN_EMAIL);
    await page.fill('#login-password', 'wrong-password');
    await page.click('#login-submit');
    await page.waitForSelector('#login-error:not([hidden])');
    assert.match(await page.textContent('#login-error'), /Incorrect email or password/i);

    /* ------------------------------------------------------------------ admin */
    step('Admin signs in and sees the empty faculty dashboard');
    await page.fill('#login-password', ADMIN_PASS);
    await page.click('#login-submit');
    await page.waitForURL(/\/admin$/);
    await page.waitForSelector('.page-title');
    assert.equal((await page.textContent('.page-title')).trim(), 'Faculty accounts');
    assert.match(await page.textContent('#faculty-table'), /No faculty accounts yet/);
    await shot('03-admin-empty');

    step('Admin creates a faculty account (credentials modal shown once)');
    await page.click('#new-faculty');
    await page.waitForSelector('#faculty-form');
    await page.fill('#nf-name', 'Dr. Ada Rao');
    await page.fill('#nf-email', FAC_EMAIL);
    await page.fill('#nf-password', FAC_PASS);
    await page.click('.modal-actions [data-x="create"]');
    await page.waitForSelector('.cred-box');
    assert.equal((await page.textContent('.cred-password')).trim(), FAC_PASS);
    assert.match(await page.textContent('.cred-box'), new RegExp(FAC_EMAIL.replace('.', '\\.')));
    await shot('04-admin-credentials');
    await page.click('.modal-actions [data-x="done"]');
    await page.waitForSelector('#faculty-table tbody tr');
    assert.equal(await page.locator('#faculty-table tbody tr').count(), 1);
    assert.match(await page.textContent('#faculty-table'), /Dr\. Ada Rao/);
    await shot('05-admin-faculty');

    step('Admin oversight shows faculty classes and exams (empty state first)');
    await page.click('.nav-item[href="/admin/oversight"]');
    await page.waitForSelector('.oversight-card');
    assert.match(await page.textContent('.oversight-card'), /No classes yet/);
    await page.click('.nav-item[href="/admin"]');
    await page.waitForSelector('#new-faculty');

    await logout();

    /* ---------------------------------------------------------------- faculty */
    step('Faculty cannot sign in on the student screen; signs in on the faculty screen');
    await page.goto(`${base}/student/login`);
    await page.waitForSelector('#login-form');
    await page.fill('#login-email', FAC_EMAIL);
    await page.fill('#login-password', FAC_PASS);
    await page.click('#login-submit');
    await page.waitForSelector('#login-error:not([hidden])');
    assert.match(await page.textContent('#login-error'), /Incorrect email or password/i);

    await login('faculty', FAC_EMAIL, FAC_PASS);
    await page.waitForURL(/\/faculty$/);
    await page.waitForSelector('.page-title');
    assert.equal((await page.textContent('.page-title')).trim(), 'Exams');
    assert.match(await page.textContent('.main'), /No exams yet/);
    await shot('06-faculty-empty');

    step('Faculty adds two students; email auto-derives from roll number; default password generated');
    await page.click('.nav-item[href="/faculty/students"]');
    await page.waitForSelector('#add-student');
    await page.click('#add-student');
    await page.waitForSelector('#student-form');
    await page.fill('#as-name', 'Ravi Kumar');
    await page.fill('#as-roll', '21X1A0501');
    assert.equal(await page.inputValue('#as-email'), '21x1a0501@college.edu', 'email should auto-fill from roll number');
    await page.fill('#as-section', 'CSE-A');
    await shot('07-add-student-modal');
    await page.click('.modal-actions [data-x="create"]');
    await page.waitForSelector('.cred-box');
    const raviEmail = (await page.locator('.cred-box .cred-value').nth(0).textContent()).trim();
    const raviPass = (await page.textContent('.cred-password')).trim();
    assert.equal(raviEmail, '21x1a0501@college.edu');
    assert.match(raviPass, /^[A-Za-z]+-\d{4}$/);
    await shot('08-student-credentials');
    await page.click('.modal-actions [data-x="done"]');

    await page.waitForSelector('#add-student');
    await page.click('#add-student');
    await page.waitForSelector('#student-form');
    await page.fill('#as-name', 'Sita Reddy');
    await page.fill('#as-roll', '21X1A0502');
    await page.fill('#as-section', 'CSE-A');
    await page.fill('#as-password', 'SitaPass!23');
    await page.click('.modal-actions [data-x="create"]');
    await page.waitForSelector('.cred-box');
    assert.equal((await page.textContent('.cred-password')).trim(), 'SitaPass!23');
    await page.click('.modal-actions [data-x="done"]');
    await page.waitForSelector('#students-table tbody tr');
    assert.equal(await page.locator('#students-table tbody tr').count(), 2);
    await shot('09-faculty-students');

    step('Faculty picks up the new section in the exam form via datalist');
    await page.click('.nav-item[href="/faculty"]');
    await page.waitForSelector('.page-title');
    await page.locator('a[href="/faculty/exams/new"]').first().click();
    await page.waitForSelector('#exam-form');
    assert.equal(await page.locator('#section-list option').count(), 1);
    assert.equal(await page.locator('#section-list option').first().getAttribute('value'), 'CSE-A');

    step('Faculty creates Exam A (draft -> edit -> publish)');
    const now = new Date();
    const startA = new Date(now.getTime() - 5 * 60000);
    const endA = new Date(now.getTime() + 3 * 3600000);
    await page.fill('#f-title', 'Midterm Essay — Databases');
    await page.fill('#f-subject', 'Computer Science');
    await page.fill('#f-section', 'CSE-A');
    await page.fill('#f-start', localInput(startA));
    await page.fill('#f-end', localInput(endA));
    await page.fill('#f-duration', '30');
    await page.fill('#f-threshold', '3');
    await page.fill('.q-edit[data-q="0"] .q-text', 'Explain the CAP theorem with a real-world example.');
    await page.fill('.q-edit[data-q="0"] .q-marks', '10');
    await page.click('#add-question');
    await page.fill('.q-edit[data-q="1"] .q-text', 'Compare SQL and NoSQL databases and argue for one for a banking ledger.');
    await page.fill('.q-edit[data-q="1"] .q-marks', '15');
    assert.match(await page.textContent('#total-marks-chip'), /25 marks/);
    await shot('10-exam-form');

    // Validation: clearing a question shows an inline error, not a crash.
    await page.fill('.q-edit[data-q="1"] .q-text', '');
    await page.click('#btn-save');
    await page.waitForSelector('#form-error:not([hidden])');
    assert.match(await page.textContent('#form-error'), /question 2/i);
    await page.fill('.q-edit[data-q="1"] .q-text', 'Compare SQL and NoSQL databases and argue for one for a banking ledger.');
    await page.click('#btn-save');
    await page.waitForURL(/\/faculty\/exams\/\d+$/);
    await page.waitForSelector('#publish-exam');
    assert.match(await page.textContent('.page-sub'), /Draft/);
    await shot('11-exam-draft');

    // Edit the draft: change threshold to 2 then back to 3? Keep 3 (tests threshold logic) but verify edit roundtrip works.
    await page.click('a[href$="/edit"]');
    await page.waitForSelector('#exam-form');
    assert.equal(await page.inputValue('#f-title'), 'Midterm Essay — Databases');
    await page.fill('#f-threshold', '3');
    await page.click('#btn-save');
    await page.waitForURL(/\/faculty\/exams\/\d+$/);
    await page.waitForSelector('#publish-exam');

    await page.click('#publish-exam');
    await confirmOk();
    await page.waitForSelector('#close-exam');
    assert.match(await page.textContent('.sub-line'), /Live/);
    await shot('12-exam-live');

    const examAUrl = page.url();
    const examAId = Number(examAUrl.split('/').pop());

    step('Faculty creates, saves & publishes Exam B (for Sita, manual submit flow)');
    await page.goto(`${base}/faculty/exams/new`);
    await page.waitForSelector('#exam-form');
    await page.fill('#f-title', 'Short Essay — Networks');
    await page.fill('#f-subject', 'Computer Networks');
    await page.fill('#f-section', 'CSE-A');
    await page.fill('#f-start', localInput(startA));
    await page.fill('#f-end', localInput(endA));
    await page.fill('#f-duration', '30');
    await page.fill('#f-threshold', '3');
    await page.fill('.q-edit[data-q="0"] .q-text', 'Describe how TCP congestion control works.');
    await page.fill('.q-edit[data-q="0"] .q-marks', '10');
    await page.click('#add-question');
    await page.fill('.q-edit[data-q="1"] .q-text', 'What is the difference between IPv4 and IPv6?');
    await page.fill('.q-edit[data-q="1"] .q-marks', '10');
    await page.click('#btn-publish');
    await page.waitForURL(/\/faculty\/exams\/\d+$/);
    await page.waitForSelector('#close-exam');
    const examBId = Number(page.url().split('/').pop());

    await logout();

    /* ---------------------------------------------------------------- student A: Ravi */
    step('Student Ravi signs in and sees only his open exam');
    await login('student', raviEmail, raviPass);
    await page.waitForURL(/\/student$/);
    await page.waitForSelector('.exam-card');
    assert.equal(await page.locator('.exam-card').count(), 2);
    assert.match(await page.textContent('.exam-card >> nth=0'), /Open now/);
    await shot('13-student-dashboard');

    step('Ravi opens the exam briefing and starts the exam');
    await page.click(`a[href="/student/exam/${examAId}"]`);
    await page.waitForSelector('#start-exam');
    assert.match(await page.textContent('.exam-brief'), /One attempt only/);
    await shot('14-exam-briefing');
    await page.click('#start-exam');
    await page.waitForSelector('.exam-shell');
    await page.waitForSelector('.q-answer');
    const timerText = await page.textContent('#timer-value');
    assert.match(timerText, /^\d{2}:\d{2}$/, `timer should render mm:ss, got ${timerText}`);
    await shot('15-exam-room');

    step('Ravi answers Q1; autosave fires within ~20s and reports Saved');
    await page.fill('.q-answer >> nth=0', 'The CAP theorem states that a distributed data store can guarantee consistency, availability, and partition tolerance — pick two. Example: DynamoDB favours availability during partitions.');
    assert.equal(await page.locator('.rail-btn.is-answered').count(), 1);
    assert.match(await page.textContent('#save-text'), /Unsaved changes/);
    await page.waitForFunction(() => /Saved \d/.test(document.querySelector('#save-text')?.textContent || ''), null, { timeout: 26000 });
    await shot('16-exam-autosaved');

    step('Paste is blocked and logged as violation 1/3');
    const pasteResult = await page.evaluate(() => {
      const ta = document.querySelector('.q-answer');
      const dt = new DataTransfer();
      dt.setData('text/plain', 'PASTED TEXT SHOULD NOT APPEAR');
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      ta.dispatchEvent(ev);
      return { prevented: ev.defaultPrevented };
    });
    assert.equal(pasteResult.prevented, true, 'paste default must be prevented');
    await page.waitForFunction(() => document.querySelector('#viol-count')?.textContent === '1');
    await page.waitForSelector('.exam-toast');
    assert.match(await page.textContent('.exam-toast'), /Paste attempt/);
    assert.ok(!(await page.inputValue('.q-answer >> nth=0')).includes('PASTED TEXT'), 'pasted text must not be inserted');
    await shot('17-violation-toast');

    step('Copy and right-click are blocked (without violating)');
    const blocked = await page.evaluate(() => {
      const ta = document.querySelector('.q-answer');
      const copyEv = new ClipboardEvent('copy', { bubbles: true, cancelable: true });
      ta.dispatchEvent(copyEv);
      const ctxEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      ta.dispatchEvent(ctxEv);
      return { copy: copyEv.defaultPrevented, ctx: ctxEv.defaultPrevented };
    });
    assert.equal(blocked.copy, true);
    assert.equal(blocked.ctx, true);
    assert.equal(await page.textContent('#viol-count'), '1');

    step('Window focus loss is detected and logged as violation 2/3');
    await page.evaluate(() => {
      window.__origHasFocus = document.hasFocus.bind(document);
      Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false });
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForFunction(() => document.querySelector('#viol-count')?.textContent === '2');
    await page.evaluate(() => { delete document.hasFocus; window.dispatchEvent(new Event('focus')); });
    await sleep(500);
    assert.match(await page.textContent('#viol-count'), /2/);

    step('Reloading mid-exam resumes the same attempt with answers and timer intact');
    const beforeReload = await page.textContent('#timer-value');
    await page.reload();
    await page.waitForSelector('.exam-shell');
    await page.waitForSelector('.q-answer');
    assert.match(await page.inputValue('.q-answer >> nth=0'), /CAP theorem states/);
    assert.equal(await page.textContent('#viol-count'), '2');
    const afterReload = await page.textContent('#timer-value');
    const toSec = (t) => { const p = t.split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
    assert.ok(toSec(afterReload) <= toSec(beforeReload) && toSec(afterReload) > toSec(beforeReload) - 60, `timer should continue, before=${beforeReload} after=${afterReload}`);

    step('Third violation (tab switch) auto-submits the exam');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForSelector('.final-card');
    assert.match(await page.textContent('.final-title'), /Exam auto-submitted/);
    assert.match(await page.textContent('.final-card'), /violation limit was reached/i);
    assert.match(await page.textContent('.final-card'), /3 of 3/);
    await shot('18-auto-submitted');
    await page.click('.final-actions a[href="/student"]');
    await page.waitForSelector('.exam-card');
    assert.match(await page.textContent('.exam-card:has-text("Midterm Essay — Databases")'), /Auto-submitted/);
    assert.match(await page.textContent('.exam-card:has-text("Midterm Essay — Databases")'), /Results pending/);
    await shot('19-student-after-auto-submit');

    // The auto-submitted exam cannot be resumed.
    await page.goto(`${base}/student/exam/${examAId}`);
    await page.waitForSelector('.final-card');
    assert.match(await page.textContent('.final-title'), /Exam auto-submitted/);
    await page.click('.final-actions a[href="/student"]');
    await page.waitForSelector('.exam-card');

    await logout();

    /* ---------------------------------------------------------------- student B: Sita */
    step('Student Sita starts Exam B, writes both answers, and submits manually');
    await login('student', '21x1a0502@college.edu', 'SitaPass!23');
    await page.waitForURL(/\/student$/);
    await page.waitForSelector(`a[href="/student/exam/${examBId}"]`);
    await page.click(`a[href="/student/exam/${examBId}"]`);
    await page.waitForSelector('#start-exam');
    await page.click('#start-exam');
    await page.waitForSelector('.exam-shell');
    await page.fill('.q-answer >> nth=0', 'TCP uses slow start, congestion avoidance, fast retransmit and fast recovery to probe available bandwidth.');
    await page.fill('.q-answer >> nth=1', 'IPv6 uses 128-bit addresses and a simplified header; IPv4 uses 32-bit addresses.');
    assert.equal(await page.locator('.rail-btn.is-answered').count(), 2);
    await shot('20-exam-room-sita');

    // Trying to leave straight away would only prompt; instead submit via the rail button.
    await page.click('#submit-top');
    await page.waitForSelector('.modal-backdrop .modal-text');
    assert.match(await page.textContent('.modal-backdrop'), /answered 2 of 2 questions/i);
    await shot('21-submit-confirm');
    await confirmOk();
    await page.waitForSelector('.final-card');
    assert.match(await page.textContent('.final-title'), /Exam submitted/);
    assert.equal(await page.locator('.final-title').textContent(), 'Exam submitted');
    await shot('22-submitted');
    await page.click('.final-actions a[href="/student"]');
    await page.waitForSelector('.exam-card');
    assert.match(await page.textContent('.exam-card:has-text("Short Essay — Networks")'), /Results pending/);
    assert.match(await page.textContent('.exam-card:has-text("Short Essay — Networks")'), /Submitted/);

    await logout();

    /* ---------------------------------------------------------------- faculty grading */
    step('Faculty reviews Exam A: submission flagged auto-submitted with 3 logged violations');
    await login('faculty', FAC_EMAIL, FAC_PASS);
    await page.waitForURL(/\/faculty$/);
    await page.waitForSelector(`a[href="/faculty/exams/${examAId}"]`);
    await page.click(`a[href="/faculty/exams/${examAId}"]`);
    await page.waitForSelector('.table-wrap');
    const rowA = await page.textContent('.table-wrap tbody tr');
    assert.match(rowA, /Ravi Kumar/);
    assert.match(rowA, /Auto-submitted/);
    assert.match(rowA, /Violation threshold reached/);
    assert.match(rowA, /3\s*\/\s*3 limit/);
    await shot('23-exam-submissions');

    step('Faculty tries to release prematurely: blocked checklist, button disabled');
    assert.equal(await page.locator('#release-btn').isDisabled(), true);
    assert.match(await page.textContent('.release-card'), /Close the exam before releasing results/);
    assert.match(await page.textContent('.release-card'), /2 still need marks/);

    step('Faculty opens the submission: full answers, violation log, auto-submit banner');
    await page.click('.table-wrap tbody tr a.btn');
    await page.waitForSelector('.answer-card');
    assert.match(await page.textContent('.main'), /Auto-submitted — Violation threshold reached/);
    assert.equal(await page.locator('.violation-list li').count(), 3);
    const answerText = await page.textContent('.answer-card >> nth=0 >> .answer-text');
    assert.match(answerText, /CAP theorem states/);
    await shot('24-grading');

    step('Faculty enters an out-of-range mark: inline validation blocks the save');
    await page.fill('.answer-card >> nth=0 >> .grade-input', '11');
    await page.click('#save-grades');
    await page.waitForSelector('.answer-card >> nth=0 >> .field-error:not([hidden])');
    assert.match(await page.textContent('.answer-card >> nth=0 >> .field-error'), /between 0 and 10/);

    step('Faculty enters valid marks + a comment and saves');
    await page.fill('.answer-card >> nth=0 >> .grade-input', '8');
    await page.fill('.answer-card >> nth=0 >> .grade-comment textarea', 'Well argued — strong example.');
    await page.fill('.answer-card >> nth=1 >> .grade-input', '12');
    await page.waitForFunction(() => document.querySelector('#sum-graded')?.textContent === '2');
    assert.match(await page.textContent('#sum-marks'), /20 \/ 25/);
    await page.click('#save-grades');
    await page.waitForFunction(() => document.querySelector('#save-hint')?.textContent === 'All changes saved.');
    assert.match(await page.textContent('.toast-stack'), /Grades saved/);
    await shot('25-graded');

    step('Back on the exam: close it, then release results to all students at once');
    await page.locator(`a[href="/faculty/exams/${examAId}"]`).first().click();
    await page.waitForSelector('#close-exam');
    assert.match(await page.textContent('.release-card'), /Close the exam before releasing results/);
    await page.click('#close-exam');
    await confirmOk();
    await page.waitForFunction(() => document.querySelector('#release-btn') && !document.querySelector('#release-btn').disabled);
    assert.match(await page.textContent('.release-card'), /Ready to release/);
    await shot('26-ready-to-release');
    await page.click('#release-btn');
    await confirmOk();
    await page.waitForSelector('.release-done');
    assert.match(await page.textContent('.release-card'), /Results released/);
    await shot('27-results-released');

    step('Faculty closes, grades and releases Exam B');
    await page.goto(`${base}/faculty/exams/${examBId}`);
    await page.waitForSelector('#close-exam');
    await page.click('#close-exam');
    await confirmOk();
    await page.waitForSelector('.table-wrap tbody tr a.btn');
    await page.click('.table-wrap tbody tr a.btn');
    await page.waitForSelector('.answer-card');
    await page.fill('.answer-card >> nth=0 >> .grade-input', '9');
    await page.fill('.answer-card >> nth=0 >> .grade-comment textarea', 'Clear and correct.');
    await page.fill('.answer-card >> nth=1 >> .grade-input', '7');
    await page.fill('.answer-card >> nth=1 >> .grade-comment textarea', 'Could mention transition mechanisms.');
    await page.click('#save-grades');
    await page.waitForFunction(() => document.querySelector('#save-hint')?.textContent === 'All changes saved.');
    await page.locator(`a[href="/faculty/exams/${examBId}"]`).first().click();
    await page.waitForFunction(() => document.querySelector('#release-btn') && !document.querySelector('#release-btn').disabled);
    await page.click('#release-btn');
    await confirmOk();
    await page.waitForSelector('.release-done');

    step('Admin oversight now lists classes and exams read-only');
    await logout();
    await login('admin', ADMIN_EMAIL, ADMIN_PASS);
    await page.waitForURL(/\/admin$/);
    await page.click('.nav-item[href="/admin/oversight"]');
    await page.waitForSelector('.oversight-card');
    const oversight = await page.textContent('.oversight-list');
    assert.match(oversight, /CSE-A/);
    assert.match(oversight, /Midterm Essay — Databases/);
    assert.match(oversight, /Released/);
    assert.ok(!oversight.includes('Ravi Kumar'), 'oversight must not reveal student names');
    await shot('28-admin-oversight');
    await logout();

    /* ---------------------------------------------------------------- results */
    step('Ravi signs in: score visible, results page shows marks, answer and comment');
    await login('student', raviEmail, raviPass);
    await page.waitForURL(/\/student$/);
    await page.waitForSelector(`a[href="/student/results/${examAId}"]`);
    const cardA = await page.textContent(`.exam-card:has(a[href="/student/results/${examAId}"])`);
    assert.match(cardA, /20\s*\/\s*25/);
    assert.match(cardA, /View results/);
    assert.match(cardA, /Submitted/);
    await shot('29-student-results-ready');
    await page.click(`a[href="/student/results/${examAId}"]`);
    await page.waitForSelector('.result-hero');
    assert.match(await page.textContent('.result-score'), /20\s*\/\s*25/);
    const resultText = await page.textContent('.result-list');
    assert.match(resultText, /8\s*\/\s*10/);
    assert.match(resultText, /12\s*\/\s*15/);
    assert.match(resultText, /Well argued/);
    assert.match(resultText, /Faculty comment/);
    await shot('30-student-results');
    await logout();

    step('Sita sees results for Exam B (published comments) and no result for the unattempted Exam A');
    await login('student', '21x1a0502@college.edu', 'SitaPass!23');
    await page.waitForURL(/\/student$/);
    await page.waitForSelector(`a[href="/student/results/${examBId}"]`);
    const cardNotAttempted = await page.textContent(`.exam-card:has-text("Midterm Essay — Databases")`);
    assert.match(cardNotAttempted, /Closed/);
    assert.match(cardNotAttempted, /no attempt was recorded/);
    await page.click(`a[href="/student/results/${examBId}"]`);
    await page.waitForSelector('.result-hero');
    assert.match(await page.textContent('.result-score'), /16\s*\/\s*20/);
    assert.match(await page.textContent('.result-list'), /Could mention transition mechanisms/);

    step('Role guard: a signed-in student is bounced from faculty/admin routes to their own dashboard');
    await page.goto(`${base}/faculty`);
    await page.waitForURL(/\/student$/);
    await page.goto(`${base}/admin/oversight`);
    await page.waitForURL(/\/student$/);

    /* -------------------------------------------------- one-time admin setup */
    step('Fresh deployment: the admin sign-in leads to the one-time setup page');
    const freshDir = path.join(tmpDir, 'fresh');
    const freshApp = createApp({ dbPath: path.join(freshDir, 'pgdata'), quiet: true });
    try {
      const freshAddr = await freshApp.listen(0);
      const freshBase = `http://127.0.0.1:${freshAddr.port}`;
      const setupCode = freshApp.db.bootSetup.code;
      await context.clearCookies();
      await page.goto(`${freshBase}/admin/login`);
      await page.waitForURL(/\/admin\/setup$/);
      await page.waitForSelector('#setup-form');

      // The link printed in the server console prefills the setup code.
      await page.goto(`${freshBase}/admin/setup?code=${encodeURIComponent(setupCode)}`);
      await page.waitForSelector('#setup-form');
      await page.waitForFunction((code) => document.querySelector('#setup-code').value === code, setupCode);
      await shot('31-admin-setup');

      // A wrong setup code is refused and nothing is created.
      await page.fill('#setup-code', 'AAAA-BBBB-CCCC-DDDD');
      await page.fill('#setup-name', 'Registrar');
      await page.fill('#setup-email', 'registrar@college.edu');
      await page.fill('#setup-password', 'Registrar-Pass-2026');
      await page.fill('#setup-confirm', 'Registrar-Pass-2026');
      await page.click('#setup-submit');
      await page.waitForSelector('#setup-error:not([hidden])');
      assert.match(await page.textContent('#setup-error'), /setup code is not valid/i);

      // Mismatched confirmation is caught before sending anything.
      await page.fill('#setup-code', setupCode);
      await page.fill('#setup-confirm', 'Different-Pass-99');
      await page.click('#setup-submit');
      assert.match(await page.textContent('#setup-error'), /do not match/i);

      // With the real code the administrator is created and signed in.
      await page.fill('#setup-confirm', 'Registrar-Pass-2026');
      await page.click('#setup-submit');
      await page.waitForURL(/\/admin$/);
      await page.waitForSelector('.page-title');
      assert.equal((await page.textContent('.page-title')).trim(), 'Faculty accounts');
      await shot('32-admin-setup-done');
      await logout();

      step('After setup: the setup page is closed and the new administrator signs in normally');
      await context.clearCookies();
      await page.goto(`${freshBase}/admin/setup`);
      await page.waitForURL(/\/admin\/login$/);
      await page.waitForSelector('#login-form');
      await page.fill('#login-email', 'registrar@college.edu');
      await page.fill('#login-password', 'Registrar-Pass-2026');
      await page.click('#login-submit');
      await page.waitForURL(/\/admin$/);
      await page.waitForSelector('.page-title');
      await logout();
    } finally {
      await freshApp.close();
      try { fs.rmSync(freshDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }

    step('No unexpected browser console errors were logged');
    assert.deepEqual(consoleErrors, [], `Browser errors:\n${consoleErrors.join('\n')}`);

    console.log('\nAll browser E2E steps passed. Screenshots in tests/screenshots/');
  } catch (err) {
    try { await page.screenshot({ path: path.join(SHOTS, 'FAILURE.png'), fullPage: true }); } catch { /* ignore */ }
    console.error('\nE2E FAILED:', err && err.stack ? err.stack : err);
    if (consoleErrors.length) console.error('Browser errors:\n' + consoleErrors.join('\n'));
    process.exitCode = 1;
  } finally {
    await browser.close();
    await app.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
