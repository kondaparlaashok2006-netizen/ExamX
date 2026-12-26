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
const SHOTS = process.env.EXAMX_E2E_SHOTS || path.join(__dirname, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
fs.rmSync(path.join(SHOTS, 'FAILURE.png'), { force: true });

const ADMIN_USERNAME = 'admin';
const ADMIN_PASS = 'Admin@12345';
const COLLEGE_ADMIN_USERNAME = 'college.admin';
const COLLEGE_ADMIN_PASS = 'College-Admin!26';
const RAVI_PASS = 'RaviPass!23';
let sitaPassword = 'SitaPass!23';
const FAC_EMAIL = 'ada.rao@college.edu';
const FAC_USERNAME = 'ada.rao';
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
  const dataDir = path.join(tmpDir, 'pgdata');
  let app = createApp({ dbPath: dataDir, quiet: true });
  let addr = await app.listen(0);
  let base = `http://127.0.0.1:${addr.port}`;
  console.log(`ExamX e2e server: ${base}`);

  const browser = await chromium.launch({
    channel: 'msedge', headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['camera'] });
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
  // Fullscreen is enforced during an active attempt. If the automatic request was
  // refused (no gesture / unsupported environment), the gate offers a one-tap button.
  const ensureExamRoomReady = async () => {
    await page.waitForSelector('.exam-shell');
    await sleep(500);
    if (await page.locator('#fs-gate').count()) {
      await page.click('#fs-gate-btn');
      await page.waitForFunction(() => !document.querySelector('#fs-gate'), null, { timeout: 6000 });
      await sleep(150);
    }
    await page.waitForSelector('.q-answer');
  };
  const login = async (role, email, password, { first = false } = {}) => {
    await page.goto(`${base}/${role}/login`);
    await page.waitForSelector('#login-form');
    await page.fill('#login-email', email);
    await page.fill('#login-password', password);
    await page.click('#login-submit');
    if (first) {
      // First sign-in of an account: the password just typed must be confirmed, then it becomes permanent.
      await page.waitForSelector('#confirm-field:not([hidden])');
      await page.waitForSelector('#first-note:not([hidden])');
      await page.fill('#login-confirm', password);
      await page.click('#login-submit');
    }
  };
  const FOOTER = '© ExamX — built by NIGHT';
  const footerText = async () => (await page.textContent('.site-foot')).trim();
  const askAssistant = async (question, { expect } = {}) => {
    await page.waitForSelector('#assistant-fab');
    if (!(await page.locator('#assistant-panel').isVisible())) await page.click('#assistant-fab');
    await page.waitForSelector('#assistant-panel:not([hidden])');
    const before = await page.locator('.assistant-bot:not(.assistant-typing)').count();
    await page.fill('#assistant-input', question);
    await page.click('#assistant-send');
    await page.waitForFunction((n) => document.querySelectorAll('.assistant-bot:not(.assistant-typing)').length > n, before);
    const replies = await page.locator('.assistant-bot:not(.assistant-typing) .assistant-msg-text').allTextContents();
    const reply = replies[replies.length - 1];
    if (expect) assert.match(reply, expect, `assistant reply to "${question}" was: ${reply}`);
    return reply;
  };

  try {
    /* ---------------------------------------------------------------- landing */
    step('Landing page renders with three role entrances');
    await page.goto(base + '/');
    await page.waitForSelector('.hero-title');
    assert.match(await page.textContent('.hero-title'), /Exams, without/);
    assert.equal(await page.locator('.role-card').count(), 3);
    assert.equal(await footerText(), FOOTER);
    const landingText = await page.textContent('.landing');
    assert.ok(!landingText.includes('Online SA Examination'), 'the old watermark tag is gone');
    assert.ok(!landingText.includes('Invitation-only access'), 'the invitation-only note at the top is gone');
    assert.ok(!landingText.includes('Server-enforced windows'), 'hero point 1 is gone');
    assert.ok(!landingText.includes('Violation monitoring'), 'hero point 2 is gone');
    assert.ok(!landingText.includes('Grading & all-at-once'), 'hero point 3 is gone');
    assert.equal(await page.locator('.hero-points, .landing-nav-note').count(), 0, 'the removed landing elements leave no empty shells');
    assert.ok(await page.locator('.landing .brand-mark svg').first().isVisible(), 'the brand mark is the leaf logo');
    assert.equal((await page.locator('.landing .brand-mark').first().textContent()).trim(), '', 'no letter X brand mark remains');
    await shot('01-landing');

    step('Role guard: unauthenticated visitor is sent to the matching login');
    await page.goto(`${base}/faculty`);
    await page.waitForURL(/\/faculty\/login\?next=/);
    await page.waitForSelector('#login-form');

    step('Admin login screen shows the fixed username; first sign-in asks to confirm the chosen password');
    await page.goto(`${base}/admin/login`);
    await page.waitForSelector('#login-form');
    assert.equal(await page.getAttribute('#login-email', 'placeholder'), 'Your username');
    assert.equal((await page.textContent('label[for="login-email"]')).trim(), 'Username');
    assert.equal(await footerText(), FOOTER);
    await shot('02-login-admin');
    await page.fill('#login-email', ADMIN_USERNAME);
    await page.fill('#login-password', ADMIN_PASS);
    await page.click('#login-submit');
    await page.waitForSelector('#confirm-field:not([hidden])');
    await page.waitForSelector('#first-note:not([hidden])');
    assert.match(await page.textContent('#first-note'), /First sign-in for this account/);
    assert.equal((await page.textContent('#login-submit')).trim(), 'Create password & sign in');
    await page.fill('#login-confirm', ADMIN_PASS);
    await shot('02b-admin-first-sign-in');
    await page.click('#login-submit');
    await page.waitForURL(/\/admin$/);

    /* ------------------------------------------------------------------ admin */
    step('Admin is signed in and sees the empty faculty dashboard');
    await page.waitForSelector('.page-title');
    assert.equal((await page.textContent('.page-title')).trim(), 'Faculty accounts');
    assert.match(await page.textContent('#faculty-table'), /No faculty accounts yet/);
    assert.equal(await footerText(), FOOTER);
    await shot('03-admin-empty');

    step('Admin creates a separate college administrator in the browser');
    await logout();
    await page.goto(`${base}/admin/register`);
    await page.waitForSelector('#register-form');
    await page.fill('#reg-college', 'College');
    await page.fill('#reg-name', 'College Administrator');
    await page.fill('#reg-username', COLLEGE_ADMIN_USERNAME);
    await page.fill('#reg-pw', COLLEGE_ADMIN_PASS);
    await page.fill('#reg-confirm', COLLEGE_ADMIN_PASS);
    await page.click('#reg-submit');
    await page.waitForURL(/\/admin$/);
    assert.match(await page.textContent('.side-user-sub'), /@college\.admin · College/);

    step('Admin creates a faculty account with branch, username and password');
    await page.click('#new-faculty');
    await page.waitForSelector('#faculty-form');
    await page.fill('#fac-name', 'Dr. Ada Rao');
    await page.fill('#fac-email', FAC_EMAIL);
    await page.fill('#fac-username', FAC_USERNAME);
    await page.fill('#fac-password', FAC_PASS);
    await page.selectOption('#fac-branch', 'CSE');
    assert.equal(await page.inputValue('#fac-name'), 'Dr. Ada Rao');
    assert.equal(await page.inputValue('#fac-email'), FAC_EMAIL);
    assert.equal(await page.inputValue('#fac-username'), FAC_USERNAME);
    await page.click('.modal-actions [data-x="save"]');
    await page.waitForFunction(() => document.querySelector('.cred-box') || document.querySelector('.modal-error:not([hidden])'));
    assert.equal(await page.locator('.cred-box').count(), 1, `faculty creation error: ${await page.locator('.modal-error').textContent().catch(() => '')}`);
    assert.equal((await page.locator('.cred-box .cred-value').nth(0).textContent()).trim(), FAC_USERNAME);
    assert.equal((await page.locator('.cred-box .cred-value').nth(1).textContent()).trim(), FAC_EMAIL);
    assert.equal((await page.locator('.cred-box .cred-value').nth(2).textContent()).trim(), FAC_PASS);
    await shot('04-admin-credentials');
    await page.click('.modal-actions [data-x="done"]');
    await page.waitForSelector('#faculty-table tbody tr');
    assert.equal(await page.locator('#faculty-table tbody tr').count(), 1);
    assert.match(await page.textContent('#faculty-table'), /Dr\. Ada Rao/);
    await shot('05-admin-faculty');

    step('Admin oversight shows faculty and the empty test state');
    await page.click('.nav-item[href="/admin/oversight"]');
    await page.waitForSelector('.oversight-card');
    assert.match(await page.textContent('.oversight-card'), /No tests created yet/);
    await page.click('.nav-item[href="/admin"]');
    await page.waitForSelector('#new-faculty');

    await logout();

    /* ---------------------------------------------------------------- faculty */
    step('Faculty cannot sign in on the student screen; username and email both work for faculty');
    await page.goto(`${base}/student/login`);
    await page.waitForSelector('#login-form');
    await page.fill('#login-email', FAC_EMAIL);
    await page.fill('#login-password', FAC_PASS);
    await page.click('#login-submit');
    await page.waitForSelector('#login-error:not([hidden])');
    assert.match(await page.textContent('#login-error'), /Incorrect roll number\/email or password/i);

    await login('faculty', FAC_USERNAME, FAC_PASS);
    await page.waitForURL(/\/faculty$/);
    await page.waitForSelector('.page-title');
    assert.equal((await page.textContent('.page-title')).trim(), 'Tests');
    assert.match(await page.textContent('.main'), /No tests yet/);
    assert.equal(await footerText(), FOOTER);
    assert.ok(await page.locator('#assistant-fab').isVisible(), 'faculty have the assistant widget');
    await shot('06-faculty-empty');

    step('Faculty asks the assistant how to create an exam');
    const facAnswer = await askAssistant('How do I create an exam?', { expect: /New exam/i });
    assert.match(facAnswer, /Exams/);
    await shot('06b-faculty-assistant');
    await page.click('#assistant-close');

    step('Faculty adds branch students without teaching assignments');
    await page.click('.nav-item[href="/faculty/students"]');
    await page.waitForSelector('#empty-add-student');
    await page.click('#empty-add-student');
    await page.waitForSelector('#add-student-form');
    assert.equal(await page.locator('#as-password').count(), 1, 'faculty sets the student password');
    assert.equal(await page.getAttribute('#as-password', 'type'), 'password');
    await page.selectOption('#as-year', '2');
    await page.fill('#as-name', 'Ravi Kumar');
    await page.fill('#as-roll', '21X1A0501');
    await page.fill('#as-email', '21x1a0501@college.edu');
    await page.fill('#as-password', RAVI_PASS);
    await shot('07-add-student-modal');
    await page.click('.modal-actions [data-x="create"]');
    await page.waitForSelector('.credentials-table tbody tr');
    const raviEmail = (await page.locator('.credentials-table tbody tr td').nth(4).textContent()).trim();
    assert.equal(raviEmail, '21x1a0501@college.edu');
    assert.equal((await page.locator('.credentials-table tbody tr .pw-code').textContent()).trim(), RAVI_PASS);
    assert.match(await page.textContent('.modal'), /Passwords are shown only now/i);
    await shot('08-student-credentials');
    await page.click('.modal-actions [data-x="done"]');

    await page.waitForSelector('#new-student');
    await page.click('#new-student');
    await page.waitForSelector('#add-student-form');
    await page.selectOption('#as-year', '2');
    await page.fill('#as-name', 'Sita Reddy');
    await page.fill('#as-roll', '21X1A0502');
    await page.fill('#as-email', '21x1a0502@college.edu');
    await page.fill('#as-password', sitaPassword);
    await page.click('.modal-actions [data-x="create"]');
    await page.waitForSelector('.credentials-table tbody tr');
    assert.equal((await page.locator('.credentials-table tbody tr td').nth(4).textContent()).trim(), '21x1a0502@college.edu');
    await page.click('.modal-actions [data-x="done"]');
    await page.waitForSelector('#students-table tbody tr');
    assert.equal(await page.locator('#students-table tbody tr').count(), 2);
    assert.equal(await page.locator('[data-st-reset]').count(), 2, 'each student row has a password reset control');
    await shot('09-faculty-students');

    step('Faculty resets a student password; the old password stops working');
    await page.locator('#students-table tbody tr:has-text("Sita Reddy") [data-st-reset]').click();
    await confirmOk();
    await page.waitForSelector('.credentials-table tbody tr');
    sitaPassword = (await page.locator('.credentials-table tbody tr .pw-code').textContent()).trim();
    assert.notEqual(sitaPassword, 'SitaPass!23');
    const attempt = async (pw) => (await fetch(`${base}/api/auth/student/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: '21x1a0502@college.edu', password: pw }),
    })).status;
    assert.equal(await attempt('SitaPass!23'), 401, 'the old password stopped working');
    assert.equal(await attempt(sitaPassword), 200, 'the new password works');
    await page.click('.modal-actions [data-x="done"]');
    await page.waitForFunction(() => !document.querySelector('.modal-backdrop'));

    step('Faculty chooses a subject and year in the exam form');
    await page.click('.nav-item[href="/faculty"]');
    await page.waitForSelector('.page-title');
    await page.locator('a[href="/faculty/exams/new"]').first().click();
    await page.waitForSelector('#exam-form');
    await page.fill('#f-subject', 'Computer Science');
    await page.selectOption('#f-year', '2');

    step('Faculty creates Exam A (draft -> edit -> publish)');
    const now = new Date();
    const startA = new Date(now.getTime() - 5 * 60000);
    const endA = new Date(now.getTime() + 3 * 3600000);
    await page.fill('#f-title', 'Midterm Essay — Databases');
    await page.fill('#f-subject', 'Computer Science');
    await page.selectOption('#f-year', '2');
    await page.fill('#f-start', localInput(startA));
    await page.fill('#f-end', localInput(endA));
    await page.fill('#f-duration', '30');
    await page.fill('#f-threshold', '3');
    await page.selectOption('.q-edit[data-q="0"] .q-type', 'essay');
    await page.fill('.q-edit[data-q="0"] .q-text', 'Explain the CAP theorem with a real-world example.');
    await page.fill('.q-edit[data-q="0"] .q-marks', '10');
    await page.check('.q-edit[data-q="0"] .q-diagram');
    await page.fill('.q-edit[data-q="0"] .q-model', 'The CAP theorem states that a distributed data store can guarantee only two of consistency, availability and partition tolerance during a network partition. DynamoDB favours availability during partitions.');
    await page.click('#add-question');
    await page.selectOption('.q-edit[data-q="1"] .q-type', 'essay');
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
    await page.selectOption('#f-year', '2');
    await page.fill('#f-start', localInput(startA));
    await page.fill('#f-end', localInput(endA));
    await page.fill('#f-duration', '30');
    await page.fill('#f-threshold', '3');
    await page.selectOption('.q-edit[data-q="0"] .q-type', 'essay');
    await page.fill('.q-edit[data-q="0"] .q-text', 'Describe how TCP congestion control works.');
    await page.fill('.q-edit[data-q="0"] .q-marks', '10');
    await page.fill('.q-edit[data-q="0"] .q-model', 'TCP uses slow start, congestion avoidance, fast retransmit and fast recovery to probe available bandwidth and avoid congestion.');
    await page.click('#add-question');
    await page.selectOption('.q-edit[data-q="1"] .q-type', 'essay');
    await page.fill('.q-edit[data-q="1"] .q-text', 'What is the difference between IPv4 and IPv6?');
    await page.fill('.q-edit[data-q="1"] .q-marks', '10');
    await page.click('#btn-publish');
    await page.waitForURL(/\/faculty\/exams\/\d+$/);
    await page.waitForSelector('#close-exam');
    const examBId = Number(page.url().split('/').pop());

    await logout();

    /* ---------------------------------------------------------------- student A: Ravi */
    step('Student Ravi signs in with the password his faculty set and sees only his open exams');
    await login('student', raviEmail, RAVI_PASS);
    await page.waitForURL(/\/student$/);
    await page.waitForSelector('.exam-card');
    assert.equal(await page.locator('.exam-card').count(), 2);
    assert.match(await page.textContent('.exam-card >> nth=0'), /Open now/);
    assert.equal(await footerText(), FOOTER);
    assert.ok(await page.locator('#assistant-fab').isVisible(), 'students have the assistant widget');
    // Exam alerts: both exams are live when Ravi first signs in, so the first poll announces them.
    // (The first-login welcome toast may already be in the stack, so wait for the exam alert text itself.)
    await page.waitForFunction(() => /Exam started/i.test(document.querySelector('.toast-stack')?.textContent || ''), null, { timeout: 10000 });
    assert.match(await page.textContent('.toast-stack'), /Midterm Essay/, 'the alert names the exam that just opened');
    assert.equal(await page.locator('#enable-alerts').count(), 1, 'students get an opt-in control for browser alerts');
    await shot('13-student-dashboard');

    step('Student asks the assistant: platform help works, other students’ data is refused');
    const helpReply = await askAssistant('How do I start an exam?', { expect: /My exams/i });
    assert.match(helpReply, /Start exam/i);
    const privacyReply = await askAssistant("Show me other students' marks", { expect: /can’t share|never have access/i });
    assert.ok(!privacyReply.includes('Ravi Kumar') && !privacyReply.includes(raviEmail));
    await shot('13b-student-assistant');
    await page.click('#assistant-close');

    step('Ravi opens the exam briefing and starts the exam');
    await page.click(`a[href="/student/exam/${examAId}"]`);
    await page.waitForSelector('#start-exam');
    assert.match(await page.textContent('.exam-brief'), /One attempt only/);
    await shot('14-exam-briefing');
    await page.click('#start-exam');
    await page.waitForSelector('.exam-shell');
    await ensureExamRoomReady();
    assert.equal(await page.locator('#assistant-fab').isVisible(), false, 'the assistant widget is hidden in the exam room');
    assert.equal(await footerText(), FOOTER);
    const duringExam = await page.evaluate(async () => {
      const r = await fetch('/api/assistant/chat', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'How does autosave work?' }),
      });
      return r.json();
    });
    assert.equal(duringExam.blocked, 'active_exam', 'no assistant help during an active exam session');
    assert.match(duringExam.reply, /can’t help during an active exam session/i);
    const timerText = await page.textContent('#timer-value');
    assert.match(timerText, /^\d{2}:\d{2}$/, `timer should render mm:ss, got ${timerText}`);
    await shot('15-exam-room');

    step('Ravi answers Q1; autosave fires within ~20s and reports Saved');
    await page.fill('.q-answer >> nth=0', 'The CAP theorem states that a distributed data store can guarantee consistency, availability, and partition tolerance — pick two. Example: DynamoDB favours availability during partitions.');
    assert.equal(await page.locator('.rail-btn.is-answered').count(), 1);
    assert.match(await page.textContent('#save-text'), /Unsaved changes/);
    await page.waitForFunction(() => /Saved \d/.test(document.querySelector('#save-text')?.textContent || ''), null, { timeout: 26000 });
    await shot('16-exam-autosaved');

    step('Ravi captures a hand-drawn diagram photo for Q1 with the device camera');
    await page.click('[data-diagram-capture]');
    await page.waitForSelector('#cam-video');
    await page.waitForFunction(() => {
      const v = document.querySelector('#cam-video');
      return v && v.readyState >= 2 && v.videoWidth > 0;
    }, null, { timeout: 10000 });
    await page.waitForSelector('.modal-actions [data-x="capture"]:not([disabled])');
    await page.click('.modal-actions [data-x="capture"]');
    await page.waitForSelector('#cam-shot:not([hidden])');
    await shot('16b-diagram-camera');

    step('Camera focus and visibility events are suppressed; retake and cancel do not violate');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false });
      window.dispatchEvent(new Event('blur'));
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    await sleep(400);
    assert.equal(await page.textContent('#viol-count'), '0', 'camera-related focus and visibility changes must not count');
    await page.evaluate(() => {
      delete document.hidden;
      delete document.hasFocus;
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await page.click('.modal-actions [data-x="retake"]');
    await page.waitForSelector('.modal-actions [data-x="capture"]:not([disabled])');
    await page.click('.modal-actions [data-x="capture"]');
    await page.waitForSelector('#cam-shot:not([hidden])');
    await page.click('.modal-actions [data-x="cancel"]');
    await page.waitForSelector('.modal-backdrop', { state: 'detached' });
    await sleep(1700);
    if (await page.locator('#fs-gate-btn').count()) await page.click('#fs-gate-btn');
    await sleep(400);
    assert.equal(await page.textContent('#viol-count'), '0', 'capture, retake and cancel must not count as violations');

    await page.click('[data-diagram-capture]');
    await page.waitForSelector('.modal-actions [data-x="capture"]:not([disabled])');
    await page.waitForFunction(() => {
      const v = document.querySelector('#cam-video');
      return v && v.readyState >= 2 && v.videoWidth > 0;
    }, null, { timeout: 10000 });
    await page.click('.modal-actions [data-x="capture"]');
    await page.waitForSelector('#cam-shot:not([hidden])');
    await page.click('.modal-actions [data-x="use"]');
    await page.waitForSelector('.q-diagram-img');
    await page.waitForFunction(() => /Diagram photo attached/.test(document.querySelector('.toast-stack')?.textContent || ''));
    assert.equal(await page.locator('.q-diagram-img').count(), 1, 'the captured diagram is attached to Q1');
    assert.match(await page.textContent('.q-diagram-status'), /Diagram photo saved/);
    await sleep(1700);
    if (await page.locator('#fs-gate-btn').count()) await page.click('#fs-gate-btn');
    assert.equal(await page.textContent('#viol-count'), '0', 'using the camera must not count as a violation');
    await shot('16c-diagram-attached');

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
    await ensureExamRoomReady();
    assert.match(await page.inputValue('.q-answer >> nth=0'), /CAP theorem states/);
    assert.equal(await page.textContent('#viol-count'), '2');
    assert.equal(await page.locator('.q-diagram-img').count(), 1, 'the captured diagram photo survives the reload');
    const afterReload = await page.textContent('#timer-value');
    const toSec = (t) => { const p = t.split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
    assert.ok(toSec(afterReload) <= toSec(beforeReload) && toSec(afterReload) > toSec(beforeReload) - 60, `timer should continue, before=${beforeReload} after=${afterReload}`);

    step('Third violation (tab switch) auto-submits the exam');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForSelector('.final-card');
    assert.equal(await footerText(), FOOTER);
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
    step('Student Sita signs in with the password her faculty set, starts Exam B, writes both answers, and submits manually');
    await login('student', '21x1a0502@college.edu', sitaPassword);
    await page.waitForURL(/\/student$/);
    await page.waitForSelector(`a[href="/student/exam/${examBId}"]`);
    await page.click(`a[href="/student/exam/${examBId}"]`);
    await page.waitForSelector('#start-exam');
    await page.click('#start-exam');
    await page.waitForSelector('.exam-shell');
    await ensureExamRoomReady();
    await page.fill('.q-answer >> nth=0', 'TCP uses slow start, congestion avoidance, fast retransmit and fast recovery to probe available bandwidth.');
    await page.fill('.q-answer >> nth=1', 'IPv6 uses 128-bit addresses and a simplified header; IPv4 uses 32-bit addresses.');
    assert.equal(await page.locator('.rail-btn.is-answered').count(), 2);
    await shot('20-exam-room-sita');

    step('Leaving fullscreen during an attempt is a violation and immediately re-prompts fullscreen');
    const fsActive = await page.evaluate(() => !!document.fullscreenElement);
    if (fsActive) {
      await page.evaluate(() => document.exitFullscreen());
      await page.waitForFunction(() => document.querySelector('#viol-count')?.textContent === '1');
      await page.waitForFunction(() => /Fullscreen exit/.test(document.querySelector('.exam-toast')?.textContent || ''));
      if (await page.locator('#fs-gate').count()) {
        await page.click('#fs-gate-btn');
        await page.waitForFunction(() => !document.querySelector('#fs-gate'), null, { timeout: 6000 });
      }
      await shot('20b-fullscreen-gate');
    } else {
      assert.equal(await page.locator('#fs-gate').count(), 0, 'without fullscreen support the exam continues ungated');
    }

    step('Paste and keyboard-suggestion insertions are blocked at input level (mobile keyboards)');
    const inputGuards = await page.evaluate(() => {
      const ta = document.querySelector('.q-answer');
      const before = ta.value;
      const pasteEv = new InputEvent('beforeinput', { inputType: 'insertFromPaste', bubbles: true, cancelable: true });
      ta.dispatchEvent(pasteEv);
      const suggestionEv = new InputEvent('beforeinput', { inputType: 'insertReplacementText', bubbles: true, cancelable: true });
      ta.dispatchEvent(suggestionEv);
      return { pastePrevented: pasteEv.defaultPrevented, suggestionPrevented: suggestionEv.defaultPrevented, valueUnchanged: ta.value === before };
    });
    assert.equal(inputGuards.pastePrevented, true, 'mobile paste insertion must be cancelled');
    assert.equal(inputGuards.suggestionPrevented, true, 'keyboard suggestion replacement must be cancelled');
    assert.equal(inputGuards.valueUnchanged, true, 'the answer field only accepts typed characters');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.exam-toast')).some((el) => /Paste attempt/.test(el.textContent || '')));
    assert.match(await page.textContent('#viol-count'), /[12]/, 'the paste attempt was logged as a violation');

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
    assert.equal(await page.locator('.grading-side .card:has-text("Violation log") .violation-list li').count(), 3);
    assert.equal(await page.locator('.grading-side .card:has-text("Camera use") .violation-list li').count(), 2);
    assert.match(await page.locator('.grading-side .card:has-text("Camera use")').textContent(), /Photo cancelled/);
    assert.match(await page.locator('.grading-side .card:has-text("Camera use")').textContent(), /Photo used/);
    const answerText = await page.textContent('.answer-card >> nth=0 >> .answer-text');
    assert.match(answerText, /CAP theorem states/);
    assert.equal(await page.locator('.answer-card >> nth=0 >> .answer-diagram').count(), 1, 'the diagram photo captured for Q1 is shown beside the answer');
    assert.equal(await page.locator('.answer-card >> nth=0 >> .answer-model').count(), 1, 'the model answer is available as a faculty reference');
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

    step('Faculty uses the grading assistant to grade Exam B Question 1 in bulk against the model answer');
    await page.click('#assistant-fab');
    await page.waitForSelector('#assistant-panel:not([hidden])');
    await page.locator('.assistant-chip', { hasText: /grading assistant/i }).first().click();
    await page.waitForSelector('.grading-widget[data-grading-stage="select"]');
    await page.click('.grading-q-btn >> nth=0');
    await page.waitForSelector('.grading-widget[data-grading-stage="model_answer"]');
    assert.match(await page.inputValue('#grading-model-input'), /TCP uses slow start/);
    await page.click('#grading-propose-btn');
    await page.waitForSelector('.grading-widget[data-grading-stage="review"]');
    const gradedBeforeApply = await page.evaluate(async () => {
      const examId = location.pathname.split('/').pop();
      const r = await fetch(`/api/faculty/exams/${examId}`);
      const j = await r.json();
      return j.submissions[0].graded_count;
    });
    assert.equal(gradedBeforeApply, 0, 'suggested marks are never saved before faculty review');
    await page.fill('.grading-marks-input >> nth=0', '9');
    await shot('25a-grading-assistant');
    await page.click('#grading-apply-btn');
    await page.waitForFunction(() => /Saved marks for 1 student/.test(document.querySelector('.assistant-log')?.textContent || ''));
    await page.click('#assistant-close');

    await page.click('.table-wrap tbody tr a.btn');
    await page.waitForSelector('.answer-card');
    assert.equal(await page.inputValue('.answer-card >> nth=0 >> .grade-input'), '9', 'marks saved by the grading assistant are on the submission');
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

    step('College administrator signs in again: a wrong password is refused and the saved password is required');
    await logout();
    await page.goto(`${base}/admin/login`);
    await page.waitForSelector('#login-form');
    await page.fill('#login-email', COLLEGE_ADMIN_USERNAME);
    await page.fill('#login-password', 'wrong-password');
    await page.click('#login-submit');
    await page.waitForSelector('#login-error:not([hidden])');
    assert.match(await page.textContent('#login-error'), /Incorrect username or password/i);
    assert.equal(await page.locator('#confirm-field').isHidden(), true, 'a set password never reopens first sign-in');
    await page.fill('#login-password', COLLEGE_ADMIN_PASS);
    await page.click('#login-submit');
    await page.waitForURL(/\/admin$/);
    await page.waitForSelector('.nav-item[href="/admin/oversight"]');

    step('College administrator oversight lists branch tests read-only');
    await page.click('.nav-item[href="/admin/oversight"]');
    await page.waitForSelector('.oversight-card');
    const oversight = await page.textContent('.oversight-list');
    assert.match(oversight, /CSE · 2nd Year/);
    assert.match(oversight, /Midterm Essay — Databases/);
    assert.match(oversight, /Released/);
    assert.ok(!oversight.includes('Ravi Kumar'), 'oversight must not reveal student names');
    await shot('28-admin-oversight');
    await logout();

    step('A second administrator registers a separate college in the browser');
    await page.goto(`${base}/admin/register`);
    await page.waitForSelector('#register-form');
    await page.fill('#reg-college', 'Greenwood College');
    await page.fill('#reg-name', 'Greenwood Administrator');
    await page.fill('#reg-username', 'admin2');
    await page.fill('#reg-pw', 'Admin2Pass!26');
    await page.fill('#reg-confirm', 'Admin2Pass!26');
    await page.click('#reg-submit');
    await page.waitForURL(/\/admin$/);
    await page.waitForSelector('#new-faculty');
    assert.match(await page.textContent('.page-head'), /Administration · Greenwood College/);
    assert.match(await page.textContent('.side-user-sub'), /@admin2 · Greenwood College/);
    assert.match(await page.textContent('#faculty-table'), /No faculty accounts yet/);
    await shot('28b-admin2-separate-college');
    await logout();

    /* ---------------------------------------------------------------- results */
    step('Ravi signs in: score visible, results page shows marks, answer and comment');
    await login('student', raviEmail, RAVI_PASS);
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
    assert.equal(await page.locator('.result-list .answer-diagram').count(), 1, 'the student sees the diagram photo they captured');
    await shot('30-student-results');
    await logout();

    step('Sita sees results for Exam B (published comments) and no result for the unattempted Exam A');
    await login('student', '21x1a0502@college.edu', sitaPassword);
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

    step('Restart the persistent app and sign in again as admin, faculty and student');
    await context.clearCookies();
    await app.close();
    app = createApp({ dbPath: dataDir, quiet: true });
    addr = await app.listen(0);
    base = `http://127.0.0.1:${addr.port}`;

    await login('admin', COLLEGE_ADMIN_USERNAME, COLLEGE_ADMIN_PASS);
    await page.waitForURL(/\/admin$/);
    assert.equal((await page.textContent('.page-title')).trim(), 'Faculty accounts');
    assert.match(await page.textContent('#faculty-table'), /Dr\. Ada Rao/);
    await logout();

    await login('faculty', FAC_USERNAME, FAC_PASS);
    await page.waitForURL(/\/faculty$/);
    assert.match(await page.textContent('.main'), /Midterm Essay|Midterm/);
    await logout();

    await login('student', '21x1a0501', RAVI_PASS);
    await page.waitForURL(/\/student$/);
    await page.waitForSelector(`a[href="/student/results/${examAId}"]`);
    assert.match(await page.textContent('.main'), /Midterm/);
    await logout();

    /* ------------------------------------------ fresh deployment: first sign-in */
    step('Fresh deployment: fixed username admin with no password — first sign-in sets it once, then it is required');
    const freshDir = path.join(tmpDir, 'fresh');
    const freshApp = createApp({ dbPath: path.join(freshDir, 'pgdata'), quiet: true });
    try {
      const boot = freshApp.db.prepare('SELECT username, password_hash, password_set_at FROM admins').all();
      assert.equal(boot.length, 1);
      assert.equal(boot[0].username, 'admin');
      assert.equal(boot[0].password_hash, null, 'no password ships with the code or is seeded at boot');
      assert.equal(boot[0].password_set_at, null);

      const freshAddr = await freshApp.listen(0);
      const freshBase = `http://127.0.0.1:${freshAddr.port}`;
      await context.clearCookies();
      await page.goto(`${freshBase}/admin/login`);
      await page.waitForSelector('#login-form');
      await page.fill('#login-email', 'admin');
      await page.fill('#login-password', 'Fresh-Admin-2026');
      await page.click('#login-submit');
      await page.waitForSelector('#confirm-field:not([hidden])');
      // Mismatched confirmation is caught before the password is saved.
      await page.fill('#login-confirm', 'Different-Pass-99');
      await page.click('#login-submit');
      await page.waitForSelector('#login-error:not([hidden])');
      assert.match(await page.textContent('#login-error'), /do not match/i);
      await page.fill('#login-confirm', 'Fresh-Admin-2026');
      await page.click('#login-submit');
      await page.waitForURL(/\/admin$/);
      await page.waitForSelector('.page-title');
      assert.equal((await page.textContent('.page-title')).trim(), 'Faculty accounts');
      await shot('31-admin-first-sign-in');
      await logout();

      // The old setup wizard page no longer exists.
      await page.goto(`${freshBase}/admin/setup`);
      await page.waitForSelector('.exam-message-title');
      assert.match(await page.textContent('.exam-message-title'), /Page not found/);
      assert.equal(await footerText(), FOOTER);
      await shot('32-not-found');

      // From now on only the saved password works; the first-sign-in step cannot be re-triggered.
      await page.goto(`${freshBase}/admin/login`);
      await page.waitForSelector('#login-form');
      await page.fill('#login-email', 'admin');
      await page.fill('#login-password', 'Another-Pass-2026');
      await page.click('#login-submit');
      await page.waitForSelector('#login-error:not([hidden])');
      assert.match(await page.textContent('#login-error'), /Incorrect username or password/i);
      assert.equal(await page.locator('#confirm-field').isHidden(), true, 'the first sign-in step is never reopened');
      await page.fill('#login-password', 'Fresh-Admin-2026');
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

    console.log(`\nAll browser E2E steps passed. Screenshots: ${SHOTS}`);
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
