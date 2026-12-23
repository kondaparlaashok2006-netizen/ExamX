import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { seedDemo } from '../scripts/seed-demo.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const BASE = Date.parse('2026-03-10T09:00:00.000Z');
const ADMIN_USERNAME = 'admin';
const ADMIN_PASSWORD = 'Admin@12345';
const FACULTY_PASSWORD = 'Faculty@123';
const STUDENT_PASSWORD = 'Student@123';

class Client {
  constructor(base) {
    this.base = base;
    this.cookie = '';
    this.lastSetCookie = '';
  }

  async req(method, p, body) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(this.base + p, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      this.lastSetCookie = setCookie;
      const m = /examx_sid=([^;]*)/.exec(setCookie);
      if (m) this.cookie = m[1] ? `examx_sid=${m[1]}` : '';
    }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }

  get(p) { return this.req('GET', p); }
  post(p, b = {}) { return this.req('POST', p, b); }
  put(p, b = {}) { return this.req('PUT', p, b); }
  patch(p, b = {}) { return this.req('PATCH', p, b); }
  del(p) { return this.req('DELETE', p); }
}

let app;
let base;
let clock;
let dbFile;
let admin;

beforeEach(async () => {
  clock = BASE;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'examx-test-'));
  dbFile = path.join(dir, 'test.db');
  app = createApp({
    dbPath: ':memory:',
    now: () => clock,
    quiet: true,
  });
  const addr = await app.listen(0);
  base = `http://127.0.0.1:${addr.port}`;
  admin = new Client(base);
  // The fixed admin account starts without a password: its very first sign-in sets it.
  const r = await admin.post('/api/auth/admin/login', {
    username: ADMIN_USERNAME, password: ADMIN_PASSWORD, confirm_password: ADMIN_PASSWORD,
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.first_login, true);
});

afterEach(async () => {
  await app.close();
  fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
});

/** Admin creates a faculty account (no password is set); the faculty member's first sign-in sets one. */
async function makeFaculty(name, email, password = FACULTY_PASSWORD, { branch = 'CSE', assignments = [{ subject: 'Computer Science', year: 2, section: 'A' }] } = {}) {
  const r = await admin.post('/api/admin/faculty', { name, email, branch });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok(!('password' in r.data) && !('password' in r.data.faculty));
  const client = new Client(base);
  const l = await client.post('/api/auth/faculty/login', { email, password, confirm_password: password });
  assert.equal(l.status, 200, JSON.stringify(l.data));
  assert.equal(l.data.first_login, true);
  for (const a of assignments || []) {
    const ar = await client.post('/api/faculty/assignments', a);
    assert.equal(ar.status, 201, JSON.stringify(ar.data));
  }
  return { id: r.data.faculty.id, client, email, password, branch };
}

/** Faculty adds a student to a year/section class they teach, with a password they choose; the student signs in straight away. */
async function makeStudent(fac, { name, roll, email, year = 2, section = 'A', password = STUDENT_PASSWORD }) {
  const normalized = String(section).includes('-') ? String(section).split('-').pop() : String(section);
  const r = await fac.client.post('/api/faculty/students', { name, roll_number: roll, email, year, section: normalized, password });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok(!('password' in r.data), 'account creation never returns a password');
  const client = new Client(base);
  const l = await client.post('/api/auth/student/login', { email, password });
  assert.equal(l.status, 200, JSON.stringify(l.data));
  assert.equal(l.data.first_login, false, 'students sign in directly with the password their faculty set');
  return { record: r.data.student, client, email, password };
}

/** Sign in to an account whose password has already been set. */
async function loginStudent(email, password) {
  const client = new Client(base);
  const r = await client.post('/api/auth/student/login', { email, password });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return client;
}

function examPayload(overrides = {}) {
  return {
    title: 'Midterm Essay',
    subject: 'Computer Science',
    year: 2,
    section: 'A',
    start_at: new Date(BASE).toISOString(),
    end_at: new Date(BASE + 3 * HOUR).toISOString(),
    duration_minutes: 30,
    violation_threshold: 3,
    questions: [
      { question_text: 'Explain the CAP theorem.', max_marks: 10 },
      { question_text: 'Compare SQL and NoSQL databases.', max_marks: 15 },
    ],
    ...overrides,
  };
}

async function makeExam(fac, overrides = {}) {
  const r = await fac.client.post('/api/faculty/exams', examPayload(overrides));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

async function publish(fac, examId) {
  const r = await fac.client.post(`/api/faculty/exams/${examId}/publish`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}

/** Standard world: faculty + one CSE-A student + one published live exam. */
async function standardExam(overrides = {}) {
  const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');
  const stu = await makeStudent(fac, { name: 'Ravi Kumar', roll: '21X1A0501', email: '21x1a0501@college.edu' });
  const client = await loginStudent('21x1a0501@college.edu', stu.password);
  const detail = await makeExam(fac, overrides);
  if (!overrides.__stayDraft) await publish(fac, detail.exam.id);
  return { fac, stu, client, exam: detail.exam, questions: detail.questions };
}

async function startExam(client, examId) {
  const r = await client.post(`/api/student/exams/${examId}/start`);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

function answersBody(session, text = 'My essay answer.') {
  return { answers: session.questions.map((q) => ({ question_id: q.id, answer_text: text })) };
}

describe('authentication and role isolation', () => {
  test('the administrator signs in with the fixed username "admin" and only through the admin login', async () => {
    const anon = new Client(base);
    const ok = await anon.post('/api/auth/admin/login', { username: ADMIN_USERNAME, password: ADMIN_PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.user.role, 'admin');
    assert.equal(ok.data.user.username, 'admin');
    assert.equal(ok.data.first_login, false);
    assert.match(anon.lastSetCookie, /HttpOnly/i);
    assert.match(anon.lastSetCookie, /SameSite=Lax/i);

    const wrong = await new Client(base).post('/api/auth/admin/login', { username: ADMIN_USERNAME, password: 'Wrong-Pass-999' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.data.error, 'INVALID_CREDENTIALS');

    // The administrator is known only by the username admin, never by an email address.
    const byEmail = await new Client(base).post('/api/auth/admin/login', { email: 'admin@examx.edu', password: ADMIN_PASSWORD });
    assert.equal(byEmail.status, 401);

    const wrongRole = await new Client(base).post('/api/auth/faculty/login', { email: ADMIN_USERNAME, password: ADMIN_PASSWORD });
    assert.equal(wrongRole.status, 401);
    const wrongRole2 = await new Client(base).post('/api/auth/student/login', { email: ADMIN_USERNAME, password: ADMIN_PASSWORD });
    assert.equal(wrongRole2.status, 401);

    const unknownRole = await new Client(base).post('/api/auth/superuser/login', { username: ADMIN_USERNAME, password: ADMIN_PASSWORD });
    assert.equal(unknownRole.status, 404);
  });

  test('password hashes are salted scrypt, never plaintext', async () => {
    const row = app.db.prepare('SELECT password_hash, password_set_at FROM admins WHERE username = ?').get(ADMIN_USERNAME);
    assert.match(row.password_hash, /^scrypt\$16384\$8\$1\$/);
    assert.ok(!row.password_hash.includes(ADMIN_PASSWORD));
    assert.ok(row.password_set_at, 'the moment the password was set is recorded');

    const before = await new Client(base).get('/api/auth/me');
    assert.equal(before.status, 401);
  });

  test('there are no preset passwords: the fixed admin account starts password-less and its first sign-in sets the password once', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'examx-boot-'));
    const dataDir = path.join(dir, 'pgdata');
    const fresh = createApp({ dbPath: dataDir, quiet: true });
    try {
      // Boot creates the fixed username admin with NO password — nothing is hardcoded or seeded.
      const rows = fresh.db.prepare('SELECT id, username, name, email, password_hash, password_set_at FROM admins').all();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].username, 'admin');
      assert.equal(rows[0].password_hash, null);
      assert.equal(rows[0].password_set_at, null);

      const addr = await fresh.listen(0);
      const freshBase = `http://127.0.0.1:${addr.port}`;
      const anon = new Client(freshBase);
      // The old setup wizard is gone.
      assert.equal((await anon.get('/api/auth/admin/setup-status')).status, 404);
      assert.equal((await anon.post('/api/auth/admin/setup', { code: 'AAAA-BBBB-CCCC-DDDD', name: 'X', email: 'x@college.edu', password: 'Passw0rd!234' })).status, 404);

      // First sign-in: the password must be confirmed before it becomes the account's password.
      const first = await new Client(freshBase).post('/api/auth/admin/login', { username: 'admin', password: 'Fresh-Admin-2026' });
      assert.equal(first.status, 409);
      assert.equal(first.data.error, 'PASSWORD_SETUP_REQUIRED');
      assert.equal(first.data.first_login, true);

      const weak = await new Client(freshBase).post('/api/auth/admin/login', { username: 'admin', password: 'short', confirm_password: 'short' });
      assert.equal(weak.status, 400);
      const mismatch = await new Client(freshBase).post('/api/auth/admin/login', { username: 'admin', password: 'Fresh-Admin-2026', confirm_password: 'Different-2026' });
      assert.equal(mismatch.status, 400);
      assert.equal(mismatch.data.error, 'PASSWORD_MISMATCH');
      // Nothing was saved by the refused attempts.
      assert.equal(fresh.db.prepare('SELECT password_hash FROM admins WHERE username = ?').get('admin').password_hash, null);

      const claim = new Client(freshBase);
      const done = await claim.post('/api/auth/admin/login', { username: 'admin', password: 'Fresh-Admin-2026', confirm_password: 'Fresh-Admin-2026' });
      assert.equal(done.status, 200, JSON.stringify(done.data));
      assert.equal(done.data.first_login, true);
      assert.equal(done.data.user.username, 'admin');
      assert.match(claim.lastSetCookie, /HttpOnly/i);
      assert.equal((await claim.get('/api/admin/dashboard')).status, 200);

      const stored = fresh.db.prepare('SELECT password_hash, password_set_at FROM admins WHERE username = ?').get('admin');
      assert.match(stored.password_hash, /^scrypt\$16384\$8\$1\$/);
      assert.ok(!stored.password_hash.includes('Fresh-Admin-2026'), 'the plaintext password must never be stored');
      assert.ok(stored.password_set_at);

      // Afterwards the saved password is required like any normal sign-in.
      const again = await new Client(freshBase).post('/api/auth/admin/login', { username: 'admin', password: 'Fresh-Admin-2026' });
      assert.equal(again.status, 200);
      assert.equal(again.data.first_login, false);
      const wrong = await new Client(freshBase).post('/api/auth/admin/login', { username: 'admin', password: 'Wrong-Admin-2026' });
      assert.equal(wrong.status, 401);

      // There is no way to trigger "first sign-in" again: even a confirmation cannot replace the password.
      const hijack = await new Client(freshBase).post('/api/auth/admin/login', { username: 'admin', password: 'Another-Admin-2026', confirm_password: 'Another-Admin-2026' });
      assert.equal(hijack.status, 401);
      assert.equal(hijack.data.error, 'INVALID_CREDENTIALS');
      assert.equal(fresh.db.prepare('SELECT password_hash FROM admins WHERE username = ?').get('admin').password_hash, stored.password_hash);

      // Reopening the database keeps the fixed admin and its password; nothing resets to "first sign-in".
      const reopened = createApp({ dbPath: dataDir, quiet: true });
      try {
        assert.equal(reopened.db.prepare('SELECT COUNT(*) AS c FROM admins').get().c, 1);
        assert.equal(reopened.db.prepare('SELECT password_hash FROM admins WHERE username = ?').get('admin').password_hash, stored.password_hash);
        const addr2 = await reopened.listen(0);
        const b2 = `http://127.0.0.1:${addr2.port}`;
        assert.equal((await new Client(b2).post('/api/auth/admin/login', { username: 'admin', password: 'Fresh-Admin-2026' })).status, 200);
        assert.equal((await new Client(b2).post('/api/auth/admin/login', { username: 'admin', password: 'Wrong-Admin-2026' })).status, 401);
      } finally {
        await reopened.close();
      }
    } finally {
      await fresh.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('faculty first sign-in sets the password once; students receive their password from their faculty member', async () => {
    // Admin creates two faculty accounts — no password is set or returned.
    const createdA = await admin.post('/api/admin/faculty', { name: 'Dr. Ada Rao', email: 'ada@college.edu', branch: 'CSE' });
    assert.equal(createdA.status, 201);
    const createdB = await admin.post('/api/admin/faculty', { name: 'Dr. Bala Iyer', email: 'bala@college.edu', branch: 'CSE' });
    assert.equal(createdB.status, 201);
    assert.equal(app.db.prepare('SELECT password_hash FROM faculty WHERE id = ?').get(createdA.data.faculty.id).password_hash, null);
    assert.equal(app.db.prepare('SELECT password_hash FROM faculty WHERE id = ?').get(createdB.data.faculty.id).password_hash, null);

    // Faculty A's first sign-in: needs confirmation, then the password is permanent.
    const noConfirm = await new Client(base).post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Ada-Pass-2026' });
    assert.equal(noConfirm.status, 409);
    assert.equal(noConfirm.data.error, 'PASSWORD_SETUP_REQUIRED');
    const mismatch = await new Client(base).post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Ada-Pass-2026', confirm_password: 'Other-Pass-2026' });
    assert.equal(mismatch.status, 400);
    const weak = await new Client(base).post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'abc', confirm_password: 'abc' });
    assert.equal(weak.status, 400);
    assert.equal(app.db.prepare('SELECT password_hash FROM faculty WHERE id = ?').get(createdA.data.faculty.id).password_hash, null);

    const fa = new Client(base);
    const firstA = await fa.post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Ada-Pass-2026', confirm_password: 'Ada-Pass-2026' });
    assert.equal(firstA.status, 200, JSON.stringify(firstA.data));
    assert.equal(firstA.data.first_login, true);
    assert.equal(firstA.data.user.role, 'faculty');
    assert.equal((await fa.get('/api/faculty/dashboard')).status, 200);
    const storedA = app.db.prepare('SELECT password_hash, password_set_at FROM faculty WHERE id = ?').get(createdA.data.faculty.id);
    assert.match(storedA.password_hash, /^scrypt\$16384\$8\$1\$/);
    assert.ok(storedA.password_set_at);

    // Second sign-in: only the saved password works; it cannot be replaced through the login form.
    assert.equal((await new Client(base).post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Ada-Pass-2026' })).status, 200);
    const wrongA = await new Client(base).post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Other-Pass-2026' });
    assert.equal(wrongA.status, 401);
    const replaceA = await new Client(base).post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Other-Pass-2026', confirm_password: 'Other-Pass-2026' });
    assert.equal(replaceA.status, 401);
    assert.equal(app.db.prepare('SELECT password_hash FROM faculty WHERE id = ?').get(createdA.data.faculty.id).password_hash, storedA.password_hash);

    // Faculty B's first sign-in sets B's own password; after that neither account's password opens the other.
    const fb = await new Client(base).post('/api/auth/faculty/login', { email: 'bala@college.edu', password: 'Bala-Pass-2026', confirm_password: 'Bala-Pass-2026' });
    assert.equal(fb.status, 200);
    assert.equal(fb.data.first_login, true);
    assert.equal((await new Client(base).post('/api/auth/faculty/login', { email: 'bala@college.edu', password: 'Ada-Pass-2026' })).status, 401);
    assert.equal((await new Client(base).post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Bala-Pass-2026' })).status, 401);

    // A deactivated account cannot claim its first sign-in until it is reactivated.
    const createdC = await admin.post('/api/admin/faculty', { name: 'Dr. Chen', email: 'chen@college.edu', branch: 'CSE' });
    await admin.patch(`/api/admin/faculty/${createdC.data.faculty.id}`, { is_active: false });
    const blockedClaim = await new Client(base).post('/api/auth/faculty/login', { email: 'chen@college.edu', password: 'Chen-Pass-2026', confirm_password: 'Chen-Pass-2026' });
    assert.equal(blockedClaim.status, 403);
    assert.equal(blockedClaim.data.error, 'ACCOUNT_DISABLED');
    assert.equal(app.db.prepare('SELECT password_hash FROM faculty WHERE id = ?').get(createdC.data.faculty.id).password_hash, null);
    await admin.patch(`/api/admin/faculty/${createdC.data.faculty.id}`, { is_active: true });
    assert.equal((await new Client(base).post('/api/auth/faculty/login', { email: 'chen@college.edu', password: 'Chen-Pass-2026', confirm_password: 'Chen-Pass-2026' })).status, 200);

    // Students are different: their faculty member chooses the password when
    // enrolling them, the student signs in with it straight away, and faculty
    // can replace it at any time (PUT /api/faculty/students/:id/password).
    const faAssign = await fa.post('/api/faculty/assignments', { subject: 'Computer Science', year: 2, section: 'A' });
    assert.equal(faAssign.status, 201, JSON.stringify(faAssign.data));
    const student = await fa.post('/api/faculty/students', {
      name: 'Ravi Kumar', roll_number: '21X1A0501', email: '21x1a0501@college.edu', year: 2, section: 'A',
      password: STUDENT_PASSWORD,
    });
    assert.equal(student.status, 201, JSON.stringify(student.data));
    assert.ok(!('password' in student.data) && !('password' in student.data.student), 'the password is never echoed back');
    const sStored = app.db.prepare('SELECT password_hash, password_set_at FROM students WHERE id = ?').get(student.data.student.id);
    assert.match(sStored.password_hash, /^scrypt\$16384\$8\$1\$/, 'stored as a salted hash');
    assert.ok(sStored.password_set_at);
    const sc = new Client(base);
    const sLogin = await sc.post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: STUDENT_PASSWORD });
    assert.equal(sLogin.status, 200, JSON.stringify(sLogin.data));
    assert.equal(sLogin.data.first_login, false, 'no separate first sign-in for students');
    assert.equal((await sc.get('/api/student/dashboard')).status, 200);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: 'WrongPass-99' })).status, 401);
    // The old reset-password path does not reopen first sign-in; faculty change passwords through PUT …/password.
    assert.equal((await fa.post(`/api/faculty/students/${student.data.student.id}/reset-password`)).status, 404);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: STUDENT_PASSWORD })).status, 200);
  });

  test('logout ends the session and clears the cookie', async () => {
    const c = new Client(base);
    await c.post('/api/auth/admin/login', { username: ADMIN_USERNAME, password: ADMIN_PASSWORD });
    const me1 = await c.get('/api/auth/me');
    assert.equal(me1.status, 200);
    const savedCookie = c.cookie;
    const out = await c.post('/api/auth/logout');
    assert.equal(out.status, 200);
    assert.equal(c.cookie, '');
    // Replaying the old cookie no longer works.
    const replay = new Client(base);
    replay.cookie = savedCookie;
    const me2 = await replay.get('/api/auth/me');
    assert.equal(me2.status, 401);
  });

  test('each role is locked out of the other role areas', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');
    const stu = await makeStudent(fac, { name: 'Ravi Kumar', roll: '21X1A0501', email: '21x1a0501@college.edu' });
    const sc = await loginStudent('21x1a0501@college.edu', stu.password);

    // Unauthenticated
    assert.equal((await new Client(base).get('/api/admin/dashboard')).status, 401);
    assert.equal((await new Client(base).get('/api/faculty/dashboard')).status, 401);
    assert.equal((await new Client(base).get('/api/student/dashboard')).status, 401);

    // Faculty cannot use admin or student endpoints
    assert.equal((await fac.client.get('/api/admin/dashboard')).status, 403);
    assert.equal((await fac.client.post('/api/admin/faculty', { name: 'X', email: 'x@x.edu', password: 'Password1' })).status, 403);
    assert.equal((await fac.client.get('/api/student/dashboard')).status, 403);
    assert.equal((await fac.client.post('/api/student/exams/1/start')).status, 403);

    // Student cannot use admin or faculty endpoints
    assert.equal((await sc.get('/api/admin/dashboard')).status, 403);
    assert.equal((await sc.get('/api/faculty/dashboard')).status, 403);
    assert.equal((await sc.post('/api/faculty/students', { name: 'X', roll_number: 'R1', email: 'r1@college.edu', year: 2, section: 'A' })).status, 403);
    assert.equal((await sc.post('/api/faculty/exams', examPayload())).status, 403);
    assert.equal((await sc.get('/api/faculty/submissions/1')).status, 403);

    // Admin cannot use faculty or student endpoints (oversight is a separate read-only admin API)
    assert.equal((await admin.get('/api/faculty/dashboard')).status, 403);
    assert.equal((await admin.get('/api/student/dashboard')).status, 403);
    assert.equal((await admin.get('/api/faculty/submissions/1')).status, 403);
    assert.equal((await admin.get('/api/faculty/exams/1')).status, 403);
  });

  test('cross-origin mutating requests are rejected', async () => {
    const res = await fetch(`${base}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }),
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error, 'BAD_ORIGIN');
  });
});

describe('admin: faculty accounts', () => {
  test('creates faculty without a password; deactivation kills sessions and blocks sign-in', async () => {
    const bad = await admin.post('/api/admin/faculty', { name: 'A', email: 'not-an-email', branch: 'CSE' });
    assert.equal(bad.status, 400);
    const noName = await admin.post('/api/admin/faculty', { name: '', email: 'a@college.edu', branch: 'CSE' });
    assert.equal(noName.status, 400);

    const created = await admin.post('/api/admin/faculty', { name: 'Dr. Ada Rao', email: 'ada@college.edu', branch: 'CSE' });
    assert.equal(created.status, 201);
    assert.ok(!('password' in created.data) && !('password' in created.data.faculty));
    const fid = created.data.faculty.id;
    assert.equal(app.db.prepare('SELECT password_hash FROM faculty WHERE id = ?').get(fid).password_hash, null);

    const dup = await admin.post('/api/admin/faculty', { name: 'Copy', email: 'ADA@college.edu', branch: 'CSE' });
    assert.equal(dup.status, 409);

    const fc = new Client(base);
    assert.equal((await fc.post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Faculty@123' })).status, 409);
    assert.equal((await fc.post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Faculty@123', confirm_password: 'Faculty@123' })).status, 200);
    assert.equal((await fc.get('/api/faculty/dashboard')).status, 200);

    const off = await admin.patch(`/api/admin/faculty/${fid}`, { is_active: false });
    assert.equal(off.status, 200);
    assert.equal(off.data.faculty.is_active, false);

    // Existing session is revoked immediately and new sign-in is refused.
    assert.equal((await fc.get('/api/faculty/dashboard')).status, 401);
    const blocked = await new Client(base).post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Faculty@123' });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.error, 'ACCOUNT_DISABLED');

    const on = await admin.patch(`/api/admin/faculty/${fid}`, { is_active: true });
    assert.equal(on.status, 200);
    assert.equal((await new Client(base).post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Faculty@123' })).status, 200);

    const dash = await admin.get('/api/admin/dashboard');
    assert.equal(dash.status, 200);
    assert.equal(dash.data.faculty.length, 1);
    assert.equal(dash.data.faculty[0].email, 'ada@college.edu');
    assert.equal(dash.data.stats.faculty_active, 1);
    assert.equal((await admin.patch('/api/admin/faculty/9999', { is_active: false })).status, 404);
  });

  test('admin oversight shows classes and exams but no student answers or emails', async () => {
    const { fac, exam } = await standardExam();
    await makeStudent(fac, { name: 'Second Student', roll: '21X1A0502', email: '21x1a0502@college.edu' });
    const dash = await admin.get('/api/admin/dashboard');
    assert.equal(dash.status, 200);
    const f = dash.data.faculty.find((x) => x.id === fac.id);
    assert.ok(f);
    assert.deepEqual(f.classes, ['CSE · 2nd Year · A']);
    assert.equal(f.student_count, 2);
    assert.equal(f.exams.length, 1);
    assert.equal(f.exams[0].title, exam.title);
    assert.equal(f.exams[0].question_count, 2);
    const raw = JSON.stringify(dash.data);
    assert.ok(!raw.includes('21x1a0501@college.edu'), 'oversight must not expose student emails');
    assert.ok(!raw.includes('Ravi Kumar'), 'oversight must not expose student names');
    assert.ok(!("password_hash" in f));
  });
});

describe('administrators: one per college, fully separate', () => {
  /** Add a second administrator directly in the database, exactly as scripts/create-admin.js does. */
  async function makeAdmin(username, name = 'Second Administrator', college = null, branch = 'IT') {
    app.db.prepare('INSERT INTO admins (username, name, email, college, password_hash, created_at, branch) VALUES (?, ?, NULL, ?, NULL, ?, ?)')
      .run(username, name, college, new Date(BASE).toISOString(), branch);
    const client = new Client(base);
    const password = `${username}-Pass-2026`;
    const first = await client.post('/api/auth/admin/login', { username, password });
    assert.equal(first.status, 409);
    assert.equal(first.data.error, 'PASSWORD_SETUP_REQUIRED');
    const done = await client.post('/api/auth/admin/login', { username, password, confirm_password: password });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.equal(done.data.first_login, true);
    assert.equal(done.data.user.username, username);
    return { client, username, password };
  }

  test('a new administrator chooses their own password at first sign-in and owns a separate college', async () => {
    const other = await makeAdmin('admin1', 'Dr. Meera Rao', 'Greenwood College', 'IT');
    const me = await other.client.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.user.username, 'admin1');
    assert.equal(me.data.user.college, 'Greenwood College');

    // The bootstrap `admin` account and `admin1` see separate, empty colleges.
    const d0 = await admin.get('/api/admin/dashboard');
    const d1 = await other.client.get('/api/admin/dashboard');
    assert.equal(d0.status, 200);
    assert.equal(d1.status, 200);
    assert.equal(d0.data.faculty.length, 0);
    assert.equal(d1.data.faculty.length, 0);
    assert.equal(d0.data.admin.username, 'admin');
    assert.equal(d1.data.admin.college, 'Greenwood College');

    // Each administrator creates faculty; each only ever sees their own.
    const facA = await admin.post('/api/admin/faculty', { name: 'Dr. Ada Rao', email: 'ada@college.edu', branch: 'CSE' });
    const facB = await other.client.post('/api/admin/faculty', { name: 'Dr. Bala Iyer', email: 'bala@college.edu' });
    assert.equal(facA.status, 201);
    assert.equal(facB.status, 201);
    const adminId = (await admin.get('/api/auth/me')).data.user.id;
    const otherId = (await other.client.get('/api/auth/me')).data.user.id;
    assert.equal(app.db.prepare('SELECT created_by_admin_id FROM faculty WHERE id = ?').get(facA.data.faculty.id).created_by_admin_id, adminId);
    assert.equal(app.db.prepare('SELECT created_by_admin_id FROM faculty WHERE id = ?').get(facB.data.faculty.id).created_by_admin_id, otherId);

    const dashA = await admin.get('/api/admin/dashboard');
    const dashB = await other.client.get('/api/admin/dashboard');
    assert.deepEqual(dashA.data.faculty.map((f) => f.email), ['ada@college.edu']);
    assert.deepEqual(dashB.data.faculty.map((f) => f.email), ['bala@college.edu']);
    assert.equal(dashA.data.stats.faculty_total, 1);
    assert.equal(dashB.data.stats.faculty_total, 1);

    // Neither administrator can deactivate or otherwise touch the other's faculty.
    assert.equal((await other.client.patch(`/api/admin/faculty/${facA.data.faculty.id}`, { is_active: false })).status, 404);
    assert.equal((await admin.patch(`/api/admin/faculty/${facB.data.faculty.id}`, { is_active: false })).status, 404);
    assert.equal(app.db.prepare('SELECT is_active FROM faculty WHERE id = ?').get(facA.data.faculty.id).is_active, 1);

    // Students and exams created under admin1's faculty never reach admin's dashboard or stats.
    const fb = new Client(base);
    assert.equal((await fb.post('/api/auth/faculty/login', { email: 'bala@college.edu', password: 'Bala-Pass-2026', confirm_password: 'Bala-Pass-2026' })).status, 200);
    const fbAssign = await fb.post('/api/faculty/assignments', { subject: 'Computer Science', year: 2, section: 'A' });
    assert.equal(fbAssign.status, 201, JSON.stringify(fbAssign.data));
    const stu = await fb.post('/api/faculty/students', { name: 'Gita', roll_number: 'R1', email: 'gita@college.edu', year: 2, section: 'A', password: 'Gita-Pass-2026' });
    assert.equal(stu.status, 201);
    const exam = await fb.post('/api/faculty/exams', examPayload());
    assert.equal(exam.status, 201, JSON.stringify(exam.data));

    const dashA2 = await admin.get('/api/admin/dashboard');
    assert.equal(dashA2.data.stats.students_total, 0, 'admin does not count another college\'s students');
    assert.equal(dashA2.data.stats.exams_total, 0, 'admin does not count another college\'s exams');
    const dashB2 = await other.client.get('/api/admin/dashboard');
    assert.equal(dashB2.data.stats.students_total, 1);
    assert.equal(dashB2.data.stats.exams_total, 1);
    assert.equal(dashB2.data.stats.live_exams, 0);
    assert.deepEqual(dashB2.data.faculty[0].classes, ['IT · 2nd Year · A']);
    assert.equal(dashB2.data.faculty[0].assignments[0].subject, 'Computer Science');
    assert.equal(dashB2.data.faculty[0].branch, 'IT');
    assert.equal(dashB.data.admin.branch, 'IT');
    assert.equal(dashB2.data.faculty[0].student_count, 1);

    // A third administrator's empty college is unaffected by both.
    const third = await makeAdmin('admin2', 'Third Admin', 'Third College', 'ECE');
    const dashC = await third.client.get('/api/admin/dashboard');
    assert.equal(dashC.data.faculty.length, 0);
    assert.equal(dashC.data.stats.students_total, 0);
    assert.equal(dashC.data.stats.exams_total, 0);
  });

  test('scripts/create-admin.js adds an administrator to a fresh database who signs in beside the bootstrap admin', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'examx-admin-cli-'));
    const dataDir = path.join(dir, 'pgdata');
    try {
      const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'create-admin.js');
      const out = execFileSync(process.execPath, [script, '--db', dataDir, '--username', 'Admin2', '--name', 'Second College Admin', '--college', 'Riverside College', '--branch', 'IT'], { encoding: 'utf8' });
      assert.match(out, /Administrator account created/);
      assert.match(out, /Username: admin2/, 'the username is stored lowercase');

      // Running it again with the same username is refused.
      let dupError = null;
      try {
        execFileSync(process.execPath, [script, '--db', dataDir, '--username', 'admin2', '--branch', 'ECE'], { encoding: 'utf8', stdio: 'pipe' });
      } catch (err) { dupError = err; }
      assert.ok(dupError && dupError.status !== 0, 'duplicate username must be refused');

      // A branch can belong to only one administrator: admin2 already owns IT.
      let dupBranchError = null;
      try {
        execFileSync(process.execPath, [script, '--db', dataDir, '--username', 'admin3', '--branch', 'IT'], { encoding: 'utf8', stdio: 'pipe' });
      } catch (err) { dupBranchError = err; }
      assert.ok(dupBranchError && dupBranchError.status !== 0, 'duplicate branch must be refused');

      // Branch is required.
      let noBranchError = null;
      try {
        execFileSync(process.execPath, [script, '--db', dataDir, '--username', 'admin4'], { encoding: 'utf8', stdio: 'pipe' });
      } catch (err) { noBranchError = err; }
      assert.ok(noBranchError && noBranchError.status !== 0, 'a missing --branch must be refused');

      // Invalid usernames are refused before touching the database.
      let badError = null;
      try {
        execFileSync(process.execPath, [script, '--db', dataDir, '--username', 'a b'], { encoding: 'utf8', stdio: 'pipe' });
      } catch (err) { badError = err; }
      assert.ok(badError && badError.status !== 0, 'invalid username must be refused');

      const fresh = createApp({ dbPath: dataDir, quiet: true });
      try {
        const rows = fresh.db.prepare('SELECT username, name, college, password_hash, branch FROM admins ORDER BY id').all();
        assert.deepEqual(rows.map((r) => r.username), ['admin', 'admin2']);
        assert.equal(rows[1].college, 'Riverside College');
        assert.equal(rows[1].branch, 'IT');
        assert.equal(rows[1].password_hash, null, 'the new administrator chooses the password at first sign-in');

        const addr = await fresh.listen(0);
        const freshBase = `http://127.0.0.1:${addr.port}`;

        // admin2's first sign-in chooses its password; no confirmation is accepted without the setup step.
        const c2 = new Client(freshBase);
        const first = await c2.post('/api/auth/admin/login', { username: 'admin2', password: 'Admin2-Pass-2026' });
        assert.equal(first.status, 409);
        assert.equal(first.data.error, 'PASSWORD_SETUP_REQUIRED');
        const done = await c2.post('/api/auth/admin/login', { username: 'admin2', password: 'Admin2-Pass-2026', confirm_password: 'Admin2-Pass-2026' });
        assert.equal(done.status, 200, JSON.stringify(done.data));
        assert.equal(done.data.first_login, true);
        assert.equal(done.data.user.college, 'Riverside College');
        assert.equal((await c2.get('/api/admin/dashboard')).status, 200);

        // The bootstrap `admin` account is untouched: it still needs its own first sign-in.
        const c0 = new Client(freshBase);
        const notYet = await c0.post('/api/auth/admin/login', { username: 'admin', password: 'Admin0-Pass-2026' });
        assert.equal(notYet.status, 409);
        assert.equal(notYet.data.error, 'PASSWORD_SETUP_REQUIRED');
        const claim0 = await c0.post('/api/auth/admin/login', { username: 'admin', password: 'Admin0-Pass-2026', confirm_password: 'Admin0-Pass-2026' });
        assert.equal(claim0.status, 200, JSON.stringify(claim0.data));
        assert.equal(claim0.data.user.username, 'admin');

        // Each administrator manages only the faculty they created.
        const f0 = await c0.post('/api/admin/faculty', { name: 'Bootstrap Faculty', email: 'boot@college.edu', branch: 'CSE' });
        const f2 = await c2.post('/api/admin/faculty', { name: 'Riverside Faculty', email: 'river@college.edu' });
        assert.equal(f0.status, 201);
        assert.equal(f2.status, 201);
        assert.equal(f2.data.faculty.branch, 'IT', 'admin2 manages only the IT branch');
        assert.deepEqual((await c0.get('/api/admin/dashboard')).data.faculty.map((f) => f.email), ['boot@college.edu']);
        assert.deepEqual((await c2.get('/api/admin/dashboard')).data.faculty.map((f) => f.email), ['river@college.edu']);
        assert.equal((await c0.patch(`/api/admin/faculty/${f2.data.faculty.id}`, { is_active: false })).status, 404);
        assert.equal((await c2.patch(`/api/admin/faculty/${f0.data.faculty.id}`, { is_active: false })).status, 404);
      } finally {
        await fresh.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('demo seed (scripts/seed-demo.js)', () => {
  test('creates one sample college — admin1, faculty, two students and a live exam — and is safe to re-run', async () => {
    const first = seedDemo(app.db, BASE);
    assert.deepEqual(first.created, { admin: true, faculty: 2, students: 2, exam: true });
    assert.equal(first.skipped.length, 0);

    // Re-running changes nothing.
    const again = seedDemo(app.db, BASE + HOUR);
    assert.deepEqual(again.created, { admin: false, faculty: 0, students: 0, exam: false });
    assert.equal(again.skipped.length, 6);

    // Sample administrator signs in with the demo password and sees the sample college.
    const a = new Client(base);
    const al = await a.post('/api/auth/admin/login', { username: 'admin1', password: 'Admin1@ExamX' });
    assert.equal(al.status, 200, JSON.stringify(al.data));
    assert.equal(al.data.first_login, false);
    assert.equal(al.data.user.college, 'Sunrise Institute of Technology');
    const dash = await a.get('/api/admin/dashboard');
    assert.equal(dash.data.faculty.length, 2);
    assert.equal(dash.data.admin.branch, 'CSE');
    assert.equal(dash.data.stats.students_total, 2);
    assert.equal(dash.data.stats.exams_total, 1);
    assert.equal(dash.data.stats.live_exams, 1);

    // Sample faculty signs in and sees the two sample students and the live exam.
    const f = new Client(base);
    assert.equal((await f.post('/api/auth/faculty/login', { email: 'meera.krishnan@sunrise.edu', password: 'Faculty1@ExamX' })).status, 200);
    const fd = await f.get('/api/faculty/dashboard');
    assert.equal(fd.data.students.length, 2);
    assert.equal(fd.data.exams.length, 1);
    assert.equal(fd.data.exams[0].title, 'CS301 · Midterm Essay');
    assert.equal(fd.data.exams[0].status, 'live');
    assert.equal(fd.data.exams[0].question_count, 2);
    assert.equal(fd.data.exams[0].total_marks, 25);
    assert.equal(fd.data.exams[0].class_section, 'CSE · 2nd Year · A');
    assert.equal(fd.data.assignments.length, 1);
    assert.equal(fd.data.assignments[0].subject, 'Computer Science');
    assert.equal(fd.data.assignments[0].year, 2);
    assert.equal(fd.data.assignments[0].section, 'A');

    // Sample students sign in with the faculty-set password (by email or roll number).
    for (const [email, roll, password] of [
      ['aarav.sharma@sunrise.edu', 'cs23-014', 'Student1@ExamX'],
      ['sita.reddy@sunrise.edu', 'cs23-015', 'Student2@ExamX'],
    ]) {
      const s = new Client(base);
      const sl = await s.post('/api/auth/student/login', { email, password });
      assert.equal(sl.status, 200, JSON.stringify(sl.data));
      assert.equal(sl.data.first_login, false);
      const sd = await s.get('/api/student/dashboard');
      assert.equal(sd.data.exams.length, 1);
      assert.equal(sd.data.exams[0].title, 'CS301 · Midterm Essay');
      assert.equal(sd.data.exams[0].state, 'open');
      const byRoll = await new Client(base).post('/api/auth/student/login', { email: roll, password });
      assert.equal(byRoll.status, 200);
    }

    // The sample exam is really usable: a sample student starts it and gets the two questions.
    const s = new Client(base);
    await s.post('/api/auth/student/login', { email: 'aarav.sharma@sunrise.edu', password: 'Student1@ExamX' });
    const sd = await s.get('/api/student/dashboard');
    const started = await s.post(`/api/student/exams/${sd.data.exams[0].id}/start`);
    assert.equal(started.status, 201, JSON.stringify(started.data));
    assert.equal(started.data.questions.length, 2);
    assert.equal(started.data.questions[0].requires_diagram, 1, 'the seeded Q1 asks for a diagram photo');
    assert.ok(!('model_answer' in started.data.questions[0]), 'students never receive the model answer');

    // The seed added exactly one administrator; the bootstrap `admin` is untouched.
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM admins').get().c, 2);
    assert.ok(app.db.prepare('SELECT id FROM admins WHERE username = ?').get(ADMIN_USERNAME));
  });
});

describe('faculty: student accounts', () => {
  test('faculty set each student\'s password; accounts are managed; passwords can be changed any time', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');

    // A password is required when enrolling a student, and it must be at least 8 characters.
    const noPassword = await fac.client.post('/api/faculty/students', {
      name: 'Ravi Kumar', roll_number: '21X1A0501', email: '21X1A0501@college.edu', year: 2, section: 'A',
    });
    assert.equal(noPassword.status, 400);
    assert.equal(noPassword.data.field, 'password');
    const shortPassword = await fac.client.post('/api/faculty/students', {
      name: 'Ravi Kumar', roll_number: '21X1A0501', email: '21X1A0501@college.edu', year: 2, section: 'A', password: 'short',
    });
    assert.equal(shortPassword.status, 400);
    assert.equal(shortPassword.data.field, 'password');
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM students').get().c, 0, 'nothing is created when validation fails');

    const created = await fac.client.post('/api/faculty/students', {
      name: 'Ravi Kumar', roll_number: '21X1A0501', email: '21X1A0501@college.edu', year: 2, section: 'A', password: STUDENT_PASSWORD,
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.ok(!('password' in created.data) && !('password' in created.data.student), 'the password is never returned');
    assert.equal(created.data.student.email, '21x1a0501@college.edu');
    const sid = created.data.student.id;
    const stored = app.db.prepare('SELECT password_hash FROM students WHERE id = ?').get(sid);
    assert.match(stored.password_hash, /^scrypt\$16384\$8\$1\$/, 'stored as a salted hash, never plaintext');
    assert.ok(!stored.password_hash.includes(STUDENT_PASSWORD));

    // The student signs in with the password the faculty member set — no first sign-in step.
    const wrong = await new Client(base).post('/api/auth/student/login', { email: '21X1A0501@college.edu', password: 'NotThePass-99' });
    assert.equal(wrong.status, 401);
    const sc = new Client(base);
    const login = await sc.post('/api/auth/student/login', { email: '21X1A0501@college.edu', password: STUDENT_PASSWORD });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.first_login, false);
    assert.equal(login.data.user.id, sid);

    // Wrong role screen refuses a student.
    const wrongScreen = await new Client(base).post('/api/auth/faculty/login', { email: '21x1a0501@college.edu', password: STUDENT_PASSWORD });
    assert.equal(wrongScreen.status, 401);

    // The student login also accepts the roll number (case-insensitive) with the same password.
    const byRoll = await new Client(base).post('/api/auth/student/login', { email: '21x1a0501', password: STUDENT_PASSWORD });
    assert.equal(byRoll.status, 200);
    assert.equal(byRoll.data.user.id, sid);
    const badRoll = await new Client(base).post('/api/auth/student/login', { email: '21x1a0501', password: 'Nope-Nope-99' });
    assert.equal(badRoll.status, 401);

    // Duplicate email (case-insensitive) is rejected across roles.
    const dup = await fac.client.post('/api/faculty/students', { name: 'Dup', roll_number: '21X1A0599', email: '21x1a0501@college.edu', year: 2, section: 'A', password: STUDENT_PASSWORD });
    assert.equal(dup.status, 409);
    const dupRoll = await fac.client.post('/api/faculty/students', { name: 'Dup', roll_number: '21X1A0501', email: 'other@college.edu', year: 2, section: 'A', password: STUDENT_PASSWORD });
    assert.equal(dupRoll.status, 409);

    // Each student has their own password: one student's password never opens another account.
    const second = await fac.client.post('/api/faculty/students', {
      name: 'Meera Nair', roll_number: '21X1A0502', email: '21x1a0502@college.edu', year: 2, section: 'A', password: 'Meera-Pass-2026',
    });
    assert.equal(second.status, 201);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: '21x1a0502@college.edu', password: 'Meera-Pass-2026' })).status, 200);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: '21x1a0502@college.edu', password: STUDENT_PASSWORD })).status, 401);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: 'Meera-Pass-2026' })).status, 401);

    // Faculty change a student's password whenever needed: the old one stops working at
    // once and the student's open sessions are signed out.
    const changed = await fac.client.put(`/api/faculty/students/${sid}/password`, { password: 'Ravi-NewPass-2026' });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    assert.equal(changed.data.ok, true);
    assert.ok(!('password' in changed.data) && !('password' in changed.data.student), 'the new password is never returned');
    assert.equal((await sc.get('/api/student/dashboard')).status, 401, 'open sessions are revoked');
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: STUDENT_PASSWORD })).status, 401, 'old password rejected');
    const relog = new Client(base);
    assert.equal((await relog.post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: 'Ravi-NewPass-2026' })).status, 200);
    assert.equal((await relog.get('/api/student/dashboard')).status, 200);
    const stored2 = app.db.prepare('SELECT password_hash FROM students WHERE id = ?').get(sid).password_hash;
    assert.notEqual(stored2, stored.password_hash, 'a fresh salt+hash is stored');

    // Reset validation: required, length 8–128, only the student's own faculty may change it.
    assert.equal((await fac.client.put(`/api/faculty/students/${sid}/password`, {})).status, 400);
    assert.equal((await fac.client.put(`/api/faculty/students/${sid}/password`, { password: 'short' })).status, 400);
    assert.equal((await fac.client.put(`/api/faculty/students/${sid}/password`, { password: 'x'.repeat(129) })).status, 400);
    assert.equal((await fac.client.put('/api/faculty/students/99999/password', { password: 'Whatever-Pass-26' })).status, 404);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: 'Ravi-NewPass-2026' })).status, 200, 'a refused change leaves the password as it was');
    const oldResetPath = await fac.client.post(`/api/faculty/students/${sid}/reset-password`);
    assert.equal(oldResetPath.status, 404);

    // Deactivate / reactivate
    const off = await fac.client.patch(`/api/faculty/students/${sid}`, { is_active: false });
    assert.equal(off.status, 200);
    assert.equal(off.data.student.is_active, false);
    assert.equal((await relog.get('/api/student/dashboard')).status, 401);
    const blocked = await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: 'Ravi-NewPass-2026' });
    assert.equal(blocked.status, 403);
    await fac.client.patch(`/api/faculty/students/${sid}`, { is_active: true });
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: 'Ravi-NewPass-2026' })).status, 200);

    // Edit name / section (the faculty teaches section B too)
    assert.equal((await fac.client.post('/api/faculty/assignments', { subject: 'Computer Science', year: 2, section: 'B' })).status, 201);
    const edited = await fac.client.patch(`/api/faculty/students/${sid}`, { name: 'Ravi K.', year: 2, section: 'B' });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.student.name, 'Ravi K.');
    assert.equal(edited.data.student.class_section, 'CSE · 2nd Year · B');
  });

  test('a faculty member who does not teach that class cannot touch its students', async () => {
    const facA = await makeFaculty('Dr. A', 'a@college.edu');
    const facB = await makeFaculty('Dr. B', 'b@college.edu', undefined, { assignments: [] });
    const stu = await makeStudent(facA, { name: 'Ravi', roll: '21X1A0501', email: '21x1a0501@college.edu' });
    const sid = stu.record.id;

    assert.equal((await facB.client.patch(`/api/faculty/students/${sid}`, { name: 'Hacked' })).status, 404);
    assert.equal((await facB.client.put(`/api/faculty/students/${sid}/password`, { password: 'Hijack-Pass-2026' })).status, 404);
    assert.equal((await facB.client.post(`/api/faculty/students/${sid}/reset-password`)).status, 404);
    const stillWorks = await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: stu.password });
    assert.equal(stillWorks.status, 200, 'another faculty member could not change the password');
    const dashB = await facB.client.get('/api/faculty/dashboard');
    assert.equal(dashB.data.students.length, 0);
  });
});

describe('exams: authoring, publishing and visibility', () => {
  test('validates exam input with clear field errors', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');
    const empty = await fac.client.post('/api/faculty/exams', examPayload({ questions: [] }));
    assert.equal(empty.status, 400);
    assert.equal(empty.data.field, 'questions');

    const badOrder = await fac.client.post('/api/faculty/exams', examPayload({
      start_at: new Date(BASE + HOUR).toISOString(), end_at: new Date(BASE).toISOString(),
    }));
    assert.equal(badOrder.status, 400);
    assert.equal(badOrder.data.field, 'end_at');

    const past = await fac.client.post('/api/faculty/exams', examPayload({
      start_at: new Date(BASE - 2 * HOUR).toISOString(), end_at: new Date(BASE - HOUR).toISOString(),
    }));
    assert.equal(past.status, 400);
    assert.equal(past.data.field, 'end_at');

    const noMarks = await fac.client.post('/api/faculty/exams', examPayload({ questions: [{ question_text: 'Q1' }] }));
    assert.equal(noMarks.status, 400);

    const badThreshold = await fac.client.post('/api/faculty/exams', examPayload({ violation_threshold: 0 }));
    assert.equal(badThreshold.status, 400);
    assert.equal(badThreshold.data.field, 'violation_threshold');

    const badDuration = await fac.client.post('/api/faculty/exams', examPayload({ duration_minutes: 0 }));
    assert.equal(badDuration.status, 400);
  });

  test('drafts are hidden from students; editing works only on drafts; drafts can be deleted', async () => {
    const { client, fac, exam, questions } = await standardExam({ __stayDraft: true });

    const dash = await client.get('/api/student/dashboard');
    assert.equal(dash.status, 200);
    assert.equal(dash.data.exams.length, 0);
    assert.equal((await client.get(`/api/student/exams/${exam.id}`)).status, 404);
    assert.equal((await client.post(`/api/student/exams/${exam.id}/start`)).status, 404);

    const updated = await fac.client.put(`/api/faculty/exams/${exam.id}`, examPayload({
      title: 'Updated Midterm',
      questions: [{ question_text: 'Only question', max_marks: 20 }],
    }));
    assert.equal(updated.status, 200);
    assert.equal(updated.data.exam.title, 'Updated Midterm');
    assert.equal(updated.data.questions.length, 1);
    assert.equal(updated.data.total_marks, 20);

    await publish(fac, exam.id);
    const afterPublish = await fac.client.put(`/api/faculty/exams/${exam.id}`, examPayload());
    assert.equal(afterPublish.status, 409);
    assert.equal(afterPublish.data.error, 'EXAM_LOCKED');
    assert.equal((await fac.client.del(`/api/faculty/exams/${exam.id}`)).status, 409);

    const draft2 = await makeExam(fac, { title: 'Scratch' });
    assert.equal((await fac.client.del(`/api/faculty/exams/${draft2.exam.id}`)).status, 200);
    assert.equal((await fac.client.get(`/api/faculty/exams/${draft2.exam.id}`)).status, 404);

    // After publishing, the student sees it as not open/closed/open depending on the window.
    const publishedExam = await makeExam(fac, {
      title: 'Future exam',
      start_at: new Date(BASE + HOUR).toISOString(),
      end_at: new Date(BASE + 2 * HOUR).toISOString(),
    });
    await publish(fac, publishedExam.exam.id);
    const dash2 = await client.get('/api/student/dashboard');
    const item = dash2.data.exams.find((e) => e.id === publishedExam.exam.id);
    assert.equal(item.state, 'not_open');
    assert.equal((await client.post(`/api/student/exams/${publishedExam.exam.id}/start`)).data.error, 'EXAM_NOT_OPEN');
    const futureView = await client.get(`/api/student/exams/${publishedExam.exam.id}`);
    assert.equal(futureView.data.state, 'not_open');
    assert.equal(futureView.data.questions.length, 2);
  });

  test('students see exams for their own year/section from any faculty teaching there — never other classes or branches', async () => {
    const facA = await makeFaculty('Dr. A', 'a@college.edu', undefined, { assignments: [
      { subject: 'Computer Science', year: 2, section: 'A' },
      { subject: 'Computer Science', year: 2, section: 'B' },
    ] });
    const facB = await makeFaculty('Dr. B', 'b@college.edu', undefined, { assignments: [{ subject: 'Computer Networks', year: 2, section: 'A' }] });
    const facOtherBranch = await makeFaculty('Dr. C', 'c@college.edu', undefined, { branch: 'IT', assignments: [{ subject: 'Computer Science', year: 2, section: 'A' }] });
    const stuA = await makeStudent(facA, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu', section: 'A' });
    const stuOtherSection = await makeStudent(facA, { name: 'Sita', roll: 'R2', email: 'r2@college.edu', section: 'B' });
    const stuOtherBranch = await makeStudent(facOtherBranch, { name: 'Gita', roll: 'R3', email: 'r3@college.edu', section: 'A' });

    // Two faculty in the same branch teach the same year/section — each creates their own exam for it.
    const detailA = await makeExam(facA, { title: 'CS exam', subject: 'Computer Science', year: 2, section: 'A' });
    const detailB = await makeExam(facB, { title: 'Networks exam', subject: 'Computer Networks', year: 2, section: 'A' });
    const detailOtherBranch = await makeExam(facOtherBranch, { title: 'IT CS exam', subject: 'Computer Science', year: 2, section: 'A' });
    await publish(facA, detailA.exam.id);
    await publish(facB, detailB.exam.id);
    await publish(facOtherBranch, detailOtherBranch.exam.id);

    const cA = await loginStudent('r1@college.edu', stuA.password);
    const cB = await loginStudent('r2@college.edu', stuOtherSection.password);
    const cC = await loginStudent('r3@college.edu', stuOtherBranch.password);

    // A student in CSE 2nd Year A sees both CSE exams for that class (whoever teaches the subject).
    const examsA = (await cA.get('/api/student/dashboard')).data.exams.map((e) => e.title).sort();
    assert.deepEqual(examsA, ['CS exam', 'Networks exam']);
    assert.equal((await cA.get('/api/student/dashboard')).data.student.class_section, 'CSE · 2nd Year · A');
    // Another section sees none of them, and the IT-branch class with the same year/section label is separate.
    assert.equal((await cB.get('/api/student/dashboard')).data.exams.length, 0);
    assert.deepEqual((await cC.get('/api/student/dashboard')).data.exams.map((e) => e.title), ['IT CS exam']);
    assert.equal((await cB.get(`/api/student/exams/${detailA.exam.id}`)).status, 404);
    assert.equal((await cB.post(`/api/student/exams/${detailA.exam.id}/start`)).status, 404);
    assert.equal((await cC.get(`/api/student/exams/${detailA.exam.id}`)).status, 404);
  });

  test('two faculty cannot see or manage each other\'s exams, submissions or grades', async () => {
    const { fac, client, exam } = await standardExam();
    const other = await makeFaculty('Dr. B', 'b@college.edu');
    const session = await startExam(client, exam.id);
    const subId = session.submission.id;

    assert.equal((await other.client.get(`/api/faculty/exams/${exam.id}`)).status, 404);
    assert.equal((await other.client.put(`/api/faculty/exams/${exam.id}`, examPayload())).status, 404);
    assert.equal((await other.client.post(`/api/faculty/exams/${exam.id}/publish`)).status, 404);
    assert.equal((await other.client.post(`/api/faculty/exams/${exam.id}/close`)).status, 404);
    assert.equal((await other.client.post(`/api/faculty/exams/${exam.id}/release`)).status, 404);
    assert.equal((await other.client.del(`/api/faculty/exams/${exam.id}`)).status, 404);
    assert.equal((await other.client.get(`/api/faculty/submissions/${subId}`)).status, 404);
    assert.equal((await other.client.put(`/api/faculty/submissions/${subId}/grades`, { grades: [] })).status, 404);
    const otherDash = await other.client.get('/api/faculty/dashboard');
    assert.equal(otherDash.data.exams.length, 0);
  });
});

describe('student attempts: window, one attempt, resume', () => {
  test('start and end of the exam window are enforced server-side', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');
    const s1 = await makeStudent(fac, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu' });
    const s2 = await makeStudent(fac, { name: 'Sita', roll: 'R2', email: 'r2@college.edu' });
    const c1 = await loginStudent('r1@college.edu', s1.password);
    const c2 = await loginStudent('r2@college.edu', s2.password);

    const detail = await makeExam(fac, {
      start_at: new Date(BASE + HOUR).toISOString(),
      end_at: new Date(BASE + 2 * HOUR).toISOString(),
      duration_minutes: 30,
    });
    await publish(fac, detail.exam.id);

    // Before the window opens
    const early = await c1.post(`/api/student/exams/${detail.exam.id}/start`);
    assert.equal(early.status, 409);
    assert.equal(early.data.error, 'EXAM_NOT_OPEN');
    assert.equal((await c1.get('/api/student/dashboard')).data.exams[0].state, 'not_open');

    // Open: exactly at start time
    clock = BASE + HOUR;
    assert.equal((await c1.get('/api/student/dashboard')).data.exams[0].state, 'open');
    const started = await startExam(c1, detail.exam.id);
    assert.equal(started.deadline_at, new Date(clock + 30 * MIN).toISOString());
    assert.equal(started.submission.status, 'in_progress');

    // Window ends before student 2 starts: sweep closes the exam and s2 cannot start.
    clock = BASE + 2 * HOUR;
    const late = await c2.post(`/api/student/exams/${detail.exam.id}/start`);
    assert.equal(late.status, 409);
    assert.equal(late.data.error, 'EXAM_CLOSED');
    const dash2 = await c2.get('/api/student/dashboard');
    assert.equal(dash2.data.exams[0].state, 'closed');
    const facView = await fac.client.get(`/api/faculty/exams/${detail.exam.id}`);
    assert.equal(facView.data.exam.status, 'closed');
    // The student who was mid-attempt was auto-submitted when the window closed.
    assert.equal(facView.data.submissions.find((s) => s.student.email === 'r1@college.edu').status, 'auto_submitted');
  });

  test('one attempt only: a second start resumes the same submission with saved answers', async () => {
    const { client, exam } = await standardExam();
    const first = await startExam(client, exam.id);
    const sid = first.submission.id;

    const saved = await client.put(`/api/student/submissions/${sid}/answers`, {
      answers: [{ question_id: first.questions[0].id, answer_text: 'Draft answer one' }],
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.saved_at, new Date(clock).toISOString());

    clock += 5 * MIN;
    const again = await client.post(`/api/student/exams/${exam.id}/start`);
    assert.equal(again.status, 200);
    assert.equal(again.data.submission.id, sid);
    const ans = again.data.answers.find((a) => a.question_id === first.questions[0].id);
    assert.equal(ans.answer_text, 'Draft answer one');
    assert.equal(again.data.deadline_at, first.deadline_at);

    const reload = await client.get(`/api/student/submissions/${sid}`);
    assert.equal(reload.status, 200);
    assert.equal(reload.data.submission.id, sid);
    assert.equal(reload.data.answers.find((a) => a.question_id === first.questions[0].id).answer_text, 'Draft answer one');

    const dash = await client.get('/api/student/dashboard');
    assert.equal(dash.data.exams[0].submission.id, sid);
    assert.equal(dash.data.exams[0].state, 'open');
  });

  test('answer validation and autosave heartbeat', async () => {
    const { client, exam } = await standardExam();
    const session = await startExam(client, exam.id);
    const sid = session.submission.id;

    const heartbeat = await client.put(`/api/student/submissions/${sid}/answers`, { answers: [] });
    assert.equal(heartbeat.status, 200);
    assert.equal(heartbeat.data.remaining_ms, 30 * MIN);

    const unknown = await client.put(`/api/student/submissions/${sid}/answers`, { answers: [{ question_id: 999999, answer_text: 'x' }] });
    assert.equal(unknown.status, 400);
    const notArray = await client.put(`/api/student/submissions/${sid}/answers`, { answers: 'nope' });
    assert.equal(notArray.status, 400);
    const tooLong = await client.put(`/api/student/submissions/${sid}/answers`, { answers: [{ question_id: session.questions[0].id, answer_text: 'x'.repeat(50001) }] });
    assert.equal(tooLong.status, 400);

    const ok = await client.put(`/api/student/submissions/${sid}/answers`, {
      answers: [{ question_id: session.questions[0].id, answer_text: 'Final text' }],
    });
    assert.equal(ok.status, 200);
    const reload = await client.get(`/api/student/exams/${exam.id}`);
    assert.equal(reload.data.session.answers.find((a) => a.question_id === session.questions[0].id).answer_text, 'Final text');
  });

  test('a student cannot read or write another student\'s submission', async () => {
    const { fac, client, exam } = await standardExam();
    const s2 = await makeStudent(fac, { name: 'Sita', roll: 'R2', email: 'r2@college.edu' });
    const c2 = await loginStudent('r2@college.edu', s2.password);
    const session = await startExam(client, exam.id);

    assert.equal((await c2.get(`/api/student/submissions/${session.submission.id}`)).status, 404);
    assert.equal((await c2.put(`/api/student/submissions/${session.submission.id}/answers`, { answers: [] })).status, 404);
    assert.equal((await c2.post(`/api/student/submissions/${session.submission.id}/violations`, { type: 'tab_switch' })).status, 404);
    assert.equal((await c2.post(`/api/student/submissions/${session.submission.id}/submit`)).status, 404);
    // Student 2 never started, so the exam still shows open and startable.
    const start2 = await startExam(c2, exam.id);
    assert.notEqual(start2.submission.id, session.submission.id);
  });
});

describe('timer enforcement and auto-submission', () => {
  test('personal timer: answers lock and the attempt auto-submits at the deadline', async () => {
    const { client, exam, fac } = await standardExam({ duration_minutes: 30 });
    const session = await startExam(client, exam.id);
    const sid = session.submission.id;
    const deadline = clock + 30 * MIN;

    clock = deadline - 1000;
    const before = await client.put(`/api/student/submissions/${sid}/answers`, answersBody(session, 'Just in time'));
    assert.equal(before.status, 200);
    assert.equal(before.data.remaining_ms, 1000);

    clock = deadline + 1;
    const late = await client.put(`/api/student/submissions/${sid}/answers`, answersBody(session, 'Too late'));
    assert.equal(late.status, 409);
    assert.equal(late.data.error, 'SUBMISSION_LOCKED');
    assert.equal(late.data.submission.status, 'auto_submitted');
    assert.equal(late.data.submission.auto_submitted, true);
    assert.equal(late.data.submission.auto_submit_reason, 'time_limit');
    assert.equal(late.data.submission.submitted_at, new Date(deadline).toISOString());

    // Nothing was changed by the rejected save.
    const after = await client.get(`/api/student/submissions/${sid}`);
    assert.equal(after.data.submission.status, 'auto_submitted');
    assert.equal(after.data.answers.find((a) => a.question_id === session.questions[0].id).answer_text, 'Just in time');

    // A late violation call does not add to the log; duplicate submit is inert.
    const v = await client.post(`/api/student/submissions/${sid}/violations`, { type: 'tab_switch' });
    assert.equal(v.data.locked, true);
    assert.equal(v.data.violation_count, 0);
    const sub = await client.post(`/api/student/submissions/${sid}/submit`);
    assert.equal(sub.data.submission.status, 'auto_submitted');
    assert.equal((await client.post(`/api/student/exams/${exam.id}/start`)).status, 409);

    const detail = await fac.client.get(`/api/faculty/submissions/${sid}`);
    assert.equal(detail.data.submission.auto_submitted, true);
    assert.equal(detail.data.submission.auto_submit_reason, 'time_limit');
  });

  test('exam window end beats a longer personal timer: mid-attempt lock and auto-submit', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');
    const s1 = await makeStudent(fac, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu' });
    const c1 = await loginStudent('r1@college.edu', s1.password);
    const endAt = BASE + 20 * MIN;
    const detail = await makeExam(fac, {
      start_at: new Date(BASE).toISOString(),
      end_at: new Date(endAt).toISOString(),
      duration_minutes: 60, // longer than what remains in the window
    });
    await publish(fac, detail.exam.id);

    clock = BASE + 5 * MIN;
    const session = await startExam(c1, detail.exam.id);
    assert.equal(session.deadline_at, new Date(endAt).toISOString(), 'deadline is capped by the exam window end');
    assert.equal(session.exam.end_at, new Date(endAt).toISOString());

    clock = endAt - 1000;
    assert.equal((await c1.put(`/api/student/submissions/${session.submission.id}/answers`, answersBody(session, 'Still writing'))).status, 200);

    clock = endAt;
    const res = await c1.get(`/api/student/submissions/${session.submission.id}`);
    assert.equal(res.data.submission.status, 'auto_submitted');
    assert.equal(res.data.submission.auto_submitted, true);
    assert.equal(res.data.submission.auto_submit_reason, 'exam_window_closed');
    assert.equal(res.data.submission.submitted_at, new Date(endAt).toISOString());

    const save = await c1.put(`/api/student/submissions/${session.submission.id}/answers`, answersBody(session, 'nope'));
    assert.equal(save.status, 409);

    const facView = await fac.client.get(`/api/faculty/exams/${detail.exam.id}`);
    assert.equal(facView.data.exam.status, 'closed');
    assert.equal(facView.data.submissions[0].auto_submitted, true);
    assert.equal(facView.data.submissions[0].auto_submit_reason, 'exam_window_closed');
  });

  test('manual submit marks the attempt as submitted (not auto) and locks editing', async () => {
    const { client, exam, fac } = await standardExam();
    const session = await startExam(client, exam.id);
    const sid = session.submission.id;
    await client.put(`/api/student/submissions/${sid}/answers`, answersBody(session, 'Done'));

    const submit = await client.post(`/api/student/submissions/${sid}/submit`);
    assert.equal(submit.status, 200);
    assert.equal(submit.data.submission.status, 'submitted');
    assert.equal(submit.data.submission.auto_submitted, false);
    assert.equal(submit.data.submission.submitted_at, new Date(clock).toISOString());

    const edit = await client.put(`/api/student/submissions/${sid}/answers`, answersBody(session, 'Edit after submit'));
    assert.equal(edit.status, 409);
    assert.equal(edit.data.error, 'SUBMISSION_LOCKED');
    assert.equal(edit.data.submission.status, 'submitted');

    const restart = await client.post(`/api/student/exams/${exam.id}/start`);
    assert.equal(restart.status, 409);
    assert.equal(restart.data.error, 'ALREADY_SUBMITTED');

    const again = await client.post(`/api/student/submissions/${sid}/submit`);
    assert.equal(again.status, 200);
    assert.equal(again.data.submission.status, 'submitted');

    const dash = await client.get('/api/student/dashboard');
    assert.equal(dash.data.exams[0].state, 'submitted');

    const detail = await fac.client.get(`/api/faculty/submissions/${sid}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.submission.auto_submitted, false);
  });

  test('client-reported timeout gets the small latency tolerance but not a free pass', async () => {
    const { fac, client, exam } = await standardExam({ duration_minutes: 10 });
    const session = await startExam(client, exam.id);

    // A "timeout" claim 1 second before the deadline is accepted as a time-limit auto-submit.
    clock += 10 * MIN - 1000;
    const res = await client.post(`/api/student/submissions/${session.submission.id}/submit`, { reason: 'timeout' });
    assert.equal(res.status, 200);
    assert.equal(res.data.submission.status, 'auto_submitted');
    assert.equal(res.data.submission.auto_submit_reason, 'time_limit');

    // A "timeout" claim with plenty of time left is treated as a normal manual submit.
    const s2 = await makeStudent(fac, { name: 'Sita', roll: 'R2', email: 'r2@college.edu' });
    const c2 = await loginStudent('r2@college.edu', s2.password);
    const second = await startExam(c2, exam.id);
    const manual = await c2.post(`/api/student/submissions/${second.submission.id}/submit`, { reason: 'timeout' });
    assert.equal(manual.status, 200);
    assert.equal(manual.data.submission.status, 'submitted');
    assert.equal(manual.data.submission.auto_submitted, false);
  });

  test('violations are logged, counted, and the attempt auto-submits at the threshold', async () => {
    const { client, exam, fac } = await standardExam({ violation_threshold: 3 });
    const session = await startExam(client, exam.id);
    const sid = session.submission.id;

    const v1 = await client.post(`/api/student/submissions/${sid}/violations`, { type: 'tab_switch' });
    assert.equal(v1.status, 200);
    assert.equal(v1.data.violation_count, 1);
    assert.equal(v1.data.locked, false);
    clock += 5000;
    const v2 = await client.post(`/api/student/submissions/${sid}/violations`, { type: 'window_blur' });
    assert.equal(v2.data.violation_count, 2);
    assert.equal(v2.data.locked, false);
    // Still editable below the threshold.
    assert.equal((await client.put(`/api/student/submissions/${sid}/answers`, answersBody(session, 'ok'))).status, 200);

    clock += 5000;
    const v3 = await client.post(`/api/student/submissions/${sid}/violations`, { type: 'paste_attempt' });
    assert.equal(v3.data.violation_count, 3);
    assert.equal(v3.data.locked, true);
    assert.equal(v3.data.submission.status, 'auto_submitted');
    assert.equal(v3.data.submission.auto_submitted, true);
    assert.equal(v3.data.submission.auto_submit_reason, 'violation_threshold');

    // Locked: saves rejected, further violations are not logged.
    const save = await client.put(`/api/student/submissions/${sid}/answers`, answersBody(session, 'blocked'));
    assert.equal(save.status, 409);
    const v4 = await client.post(`/api/student/submissions/${sid}/violations`, { type: 'tab_switch' });
    assert.equal(v4.data.locked, true);
    assert.equal(v4.data.violation_count, 3);

    const bad = await client.post(`/api/student/submissions/${sid}/violations`, { type: 'idle' });
    assert.equal(bad.status, 400);

    const detail = await fac.client.get(`/api/faculty/submissions/${sid}`);
    assert.equal(detail.data.violations.length, 3);
    assert.deepEqual(detail.data.violations.map((v) => v.type), ['tab_switch', 'window_blur', 'paste_attempt']);
    assert.equal(detail.data.violations[0].occurred_at, new Date(BASE).toISOString());
    assert.equal(detail.data.violations[2].occurred_at, new Date(BASE + 10000).toISOString());
    assert.equal(detail.data.submission.violation_count, 3);
  });

  test('a threshold of 1 locks the attempt on the first violation', async () => {
    const { client, exam } = await standardExam({ violation_threshold: 1 });
    const session = await startExam(client, exam.id);
    const v = await client.post(`/api/student/submissions/${session.submission.id}/violations`, { type: 'window_blur' });
    assert.equal(v.data.locked, true);
    assert.equal(v.data.submission.auto_submit_reason, 'violation_threshold');
  });

  test('faculty closing a live exam auto-submits in-progress attempts and blocks new starts', async () => {
    const { fac, client, exam } = await standardExam();
    const s2 = await makeStudent(fac, { name: 'Sita', roll: 'R2', email: 'r2@college.edu' });
    const c2 = await loginStudent('r2@college.edu', s2.password);
    const session = await startExam(client, exam.id);

    clock += 3 * MIN;
    const closed = await fac.client.post(`/api/faculty/exams/${exam.id}/close`);
    assert.equal(closed.status, 200);
    assert.equal(closed.data.exam.status, 'closed');

    const row = closed.data.submissions.find((s) => s.id === session.submission.id);
    assert.equal(row.status, 'auto_submitted');
    assert.equal(row.auto_submitted, true);
    assert.equal(row.auto_submit_reason, 'exam_closed_by_faculty');
    assert.equal(row.submitted_at, new Date(clock).toISOString());

    assert.equal((await client.put(`/api/student/submissions/${session.submission.id}/answers`, answersBody(session, 'x'))).status, 409);
    const late = await c2.post(`/api/student/exams/${exam.id}/start`);
    assert.equal(late.status, 409);
    assert.equal(late.data.error, 'EXAM_CLOSED');
    assert.equal((await fac.client.post(`/api/faculty/exams/${exam.id}/close`)).status, 409);
    assert.equal(closed.data.release.blockers.some((b) => b.code === 'EXAM_NOT_CLOSED'), false);
  });
});

describe('grading and releasing results', () => {
  async function submittedExam(overrides = {}) {
    const world = await standardExam(overrides);
    const session = await startExam(world.client, world.exam.id);
    await world.client.put(`/api/student/submissions/${session.submission.id}/answers`, {
      answers: [
        { question_id: session.questions[0].id, answer_text: 'CAP: consistency, availability, partition tolerance.' },
        { question_id: session.questions[1].id, answer_text: 'SQL is relational; NoSQL is not.' },
      ],
    });
    await world.client.post(`/api/student/submissions/${session.submission.id}/submit`);
    return { ...world, session, subId: session.submission.id };
  }

  test('submission detail exposes full answers, violation log and auto-submit flag', async () => {
    const { fac, client, exam } = await standardExam({ violation_threshold: 2 });
    const session = await startExam(client, exam.id);
    const sid = session.submission.id;
    await client.put(`/api/student/submissions/${sid}/answers`, {
      answers: [{ question_id: session.questions[0].id, answer_text: 'Full essay text here.' }],
    });
    await client.post(`/api/student/submissions/${sid}/violations`, { type: 'paste_attempt' });

    // In-progress attempts are listed but not gradable yet.
    const list = await fac.client.get(`/api/faculty/exams/${exam.id}`);
    assert.equal(list.data.submissions[0].status, 'in_progress');
    assert.equal(list.data.submissions[0].violation_count, 1);
    assert.equal((await fac.client.get(`/api/faculty/submissions/${sid}`)).status, 409);
    assert.equal((await fac.client.put(`/api/faculty/submissions/${sid}/grades`, { grades: [] })).status, 409);

    await client.post(`/api/student/submissions/${sid}/submit`);
    const detail = await fac.client.get(`/api/faculty/submissions/${sid}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.answers[0].answer_text, 'Full essay text here.');
    assert.equal(detail.data.answers[1].answer_text, '');
    assert.equal(detail.data.violations.length, 1);
    assert.equal(detail.data.violations[0].type, 'paste_attempt');
    assert.equal(detail.data.editable, true);
  });

  test('marks validation: range, unknown questions, comments', async () => {
    const { fac, session, subId } = await submittedExam();
    const q1 = session.questions[0].id;
    const q2 = session.questions[1].id;

    const over = await fac.client.put(`/api/faculty/submissions/${subId}/grades`, { grades: [{ question_id: q1, marks_awarded: 11 }] });
    assert.equal(over.status, 400);
    assert.equal(over.data.question_id, q1);
    const negative = await fac.client.put(`/api/faculty/submissions/${subId}/grades`, { grades: [{ question_id: q1, marks_awarded: -1 }] });
    assert.equal(negative.status, 400);
    const text = await fac.client.put(`/api/faculty/submissions/${subId}/grades`, { grades: [{ question_id: q1, marks_awarded: 'ten' }] });
    assert.equal(text.status, 400);
    const unknownQ = await fac.client.put(`/api/faculty/submissions/${subId}/grades`, { grades: [{ question_id: 99999, marks_awarded: 1 }] });
    assert.equal(unknownQ.status, 400);
    const longComment = await fac.client.put(`/api/faculty/submissions/${subId}/grades`, { grades: [{ question_id: q1, marks_awarded: 5, faculty_comment: 'c'.repeat(2001) }] });
    assert.equal(longComment.status, 400);

    // Partial grading saves; null clears back to ungraded.
    const partial = await fac.client.put(`/api/faculty/submissions/${subId}/grades`, {
      grades: [{ question_id: q1, marks_awarded: 8.5, faculty_comment: '  Good grasp.  ' }],
    });
    assert.equal(partial.status, 200);
    assert.equal(partial.data.answers[0].marks_awarded, 8.5);
    assert.equal(partial.data.answers[0].faculty_comment, 'Good grasp.');
    assert.equal(partial.data.answers[1].marks_awarded, null);

    const cleared = await fac.client.put(`/api/faculty/submissions/${subId}/grades`, {
      grades: [{ question_id: q1, marks_awarded: null, faculty_comment: '' }],
    });
    assert.equal(cleared.data.answers[0].marks_awarded, null);
    assert.equal(cleared.data.answers[0].faculty_comment, null);

    const zero = await fac.client.put(`/api/faculty/submissions/${subId}/grades`, {
      grades: [{ question_id: q1, marks_awarded: 0 }, { question_id: q2, marks_awarded: 15 }],
    });
    assert.equal(zero.status, 200);
    assert.equal(zero.data.answers[0].marks_awarded, 0);
  });

  test('release is blocked until closed, complete and fully graded; then results unlock for all at once', async () => {
    const { fac, client, exam, session, subId } = await submittedExam();
    const q1 = session.questions[0].id;
    const q2 = session.questions[1].id;

    // Not closed yet.
    let rel = await fac.client.post(`/api/faculty/exams/${exam.id}/release`);
    assert.equal(rel.status, 409);
    assert.equal(rel.data.error, 'NOT_READY');
    assert.ok(rel.data.blockers.some((b) => b.code === 'EXAM_NOT_CLOSED'));

    // Before release: hidden from the student.
    const dashBefore = await client.get('/api/student/dashboard');
    assert.equal(dashBefore.data.exams[0].results_available, false);
    assert.equal(dashBefore.data.exams[0].score, null);
    assert.equal((await client.get(`/api/student/exams/${exam.id}/result`)).status, 403);
    const examViewBefore = await client.get(`/api/student/exams/${exam.id}`);
    for (const a of examViewBefore.data.answers) {
      assert.equal('marks_awarded' in a, false);
      assert.equal('faculty_comment' in a, false);
    }

    // Close, grade only Q1 -> still blocked with UNGRADED.
    await fac.client.post(`/api/faculty/exams/${exam.id}/close`);
    await fac.client.put(`/api/faculty/submissions/${subId}/grades`, { grades: [{ question_id: q1, marks_awarded: 9, faculty_comment: 'Nice' }] });
    rel = await fac.client.post(`/api/faculty/exams/${exam.id}/release`);
    assert.equal(rel.status, 409);
    assert.ok(rel.data.blockers.some((b) => b.code === 'UNGRADED'));

    // Still hidden after partial grading.
    assert.equal((await client.get(`/api/student/exams/${exam.id}/result`)).status, 403);

    // Grade Q2 -> release succeeds.
    const graded = await fac.client.put(`/api/faculty/submissions/${subId}/grades`, {
      grades: [
        { question_id: q1, marks_awarded: 9, faculty_comment: 'Nice' },
        { question_id: q2, marks_awarded: 12, faculty_comment: null },
      ],
    });
    assert.equal(graded.status, 200);
    const facView = await fac.client.get(`/api/faculty/exams/${exam.id}`);
    assert.equal(facView.data.release.can_release, true);
    assert.equal(facView.data.release.blockers.length, 0);
    assert.equal(facView.data.submissions[0].fully_graded, true);
    assert.equal(facView.data.submissions[0].total_awarded, 21);

    rel = await fac.client.post(`/api/faculty/exams/${exam.id}/release`);
    assert.equal(rel.status, 200, JSON.stringify(rel.data));
    assert.equal(rel.data.exam.results_released, true);
    assert.equal(rel.data.exam.results_released_at, new Date(clock).toISOString());
    assert.equal(rel.data.release.can_release, false);

    // Grading is locked after release.
    const lateGrade = await fac.client.put(`/api/faculty/submissions/${subId}/grades`, { grades: [{ question_id: q1, marks_awarded: 10 }] });
    assert.equal(lateGrade.status, 409);
    assert.equal(lateGrade.data.error, 'RESULTS_RELEASED');
    const releaseAgain = await fac.client.post(`/api/faculty/exams/${exam.id}/release`);
    assert.equal(releaseAgain.status, 409);

    // Student now sees results.
    const dash = await client.get('/api/student/dashboard');
    assert.equal(dash.data.exams[0].results_available, true);
    assert.deepEqual(dash.data.exams[0].score, { obtained: 21, maximum: 25, graded: 2 });

    const result = await client.get(`/api/student/exams/${exam.id}/result`);
    assert.equal(result.status, 200);
    assert.equal(result.data.total_obtained, 21);
    assert.equal(result.data.total_max, 25);
    assert.equal(result.data.questions[0].marks_awarded, 9);
    assert.equal(result.data.questions[0].faculty_comment, 'Nice');
    assert.equal(result.data.questions[0].answer_text, 'CAP: consistency, availability, partition tolerance.');
    assert.equal(result.data.questions[1].faculty_comment, null);
    assert.equal(result.data.released_at, new Date(clock).toISOString());
  });

  test('release is blocked when there are no submissions or an attempt is still in progress', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');
    const s1 = await makeStudent(fac, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu' });
    const s2 = await makeStudent(fac, { name: 'Sita', roll: 'R2', email: 'r2@college.edu' });
    const c1 = await loginStudent('r1@college.edu', s1.password);
    const c2 = await loginStudent('r2@college.edu', s2.password);

    const detail = await makeExam(fac);
    await publish(fac, detail.exam.id);

    // No submissions yet
    let view = await fac.client.get(`/api/faculty/exams/${detail.exam.id}`);
    assert.deepEqual(view.data.release.blockers.map((b) => b.code), ['EXAM_NOT_CLOSED', 'NO_SUBMISSIONS']);

    // s1 submits and is graded; s2 is mid-attempt.
    const s1Session = await startExam(c1, detail.exam.id);
    await c1.put(`/api/student/submissions/${s1Session.submission.id}/answers`, answersBody(s1Session, 'one'));
    await c1.post(`/api/student/submissions/${s1Session.submission.id}/submit`);
    await startExam(c2, detail.exam.id);

    await fac.client.put(`/api/faculty/submissions/${s1Session.submission.id}/grades`, {
      grades: s1Session.questions.map((q) => ({ question_id: q.id, marks_awarded: q.max_marks })),
    });
    view = await fac.client.get(`/api/faculty/exams/${detail.exam.id}`);
    assert.deepEqual(view.data.release.blockers.map((b) => b.code), ['EXAM_NOT_CLOSED', 'IN_PROGRESS']);
    assert.equal(view.data.release.can_release, false);

    const rel = await fac.client.post(`/api/faculty/exams/${detail.exam.id}/release`);
    assert.equal(rel.status, 409);

    // Close: s2's attempt is auto-submitted, and now needs grading before release.
    await fac.client.post(`/api/faculty/exams/${detail.exam.id}/close`);
    view = await fac.client.get(`/api/faculty/exams/${detail.exam.id}`);
    assert.deepEqual(view.data.release.blockers.map((b) => b.code), ['UNGRADED']);
    const s2Row = view.data.submissions.find((s) => s.student.email === 'r2@college.edu');
    assert.equal(s2Row.auto_submitted, true);
    assert.equal(s2Row.auto_submit_reason, 'exam_closed_by_faculty');

    await fac.client.put(`/api/faculty/submissions/${s2Row.id}/grades`, {
      grades: s2SessionQuestions(detail).map((q) => ({ question_id: q.id, marks_awarded: 0 })),
    });
    const ok = await fac.client.post(`/api/faculty/exams/${detail.exam.id}/release`);
    assert.equal(ok.status, 200);
    assert.equal(ok.data.release.released_at, new Date(clock).toISOString());

    // Both students see results (one graded, one zeroed).
    const d2 = await c2.get('/api/student/dashboard');
    assert.equal(d2.data.exams[0].results_available, true);
    assert.equal(d2.data.exams[0].score.obtained, 0);
  });

  test('a student who never attempted sees no results after release', async () => {
    const { fac, client, exam } = await submittedExam();
    const s2 = await makeStudent(fac, { name: 'Absent', roll: 'R9', email: 'r9@college.edu' });
    const c2 = await loginStudent('r9@college.edu', s2.password);

    const view = await fac.client.get(`/api/faculty/exams/${exam.id}`);
    await fac.client.post(`/api/faculty/exams/${exam.id}/close`);
    const qs = view.data.questions;
    await fac.client.put(`/api/faculty/submissions/${view.data.submissions[0].id}/grades`, {
      grades: qs.map((q) => ({ question_id: q.id, marks_awarded: 5 })),
    });
    const rel = await fac.client.post(`/api/faculty/exams/${exam.id}/release`);
    assert.equal(rel.status, 200);

    const d2 = await c2.get('/api/student/dashboard');
    const item = d2.data.exams.find((e) => e.id === exam.id);
    assert.equal(item.state, 'closed');
    assert.equal(item.submission, null);
    assert.equal(item.results_available, false);
    assert.equal((await c2.get(`/api/student/exams/${exam.id}/result`)).status, 404);

    // The submitted student sees results.
    const d1 = await client.get('/api/student/dashboard');
    assert.equal(d1.data.exams.find((e) => e.id === exam.id).results_available, true);
  });
});

describe('ExamX Assistant', () => {
  test('is available to students and faculty only, and answers platform questions by role', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');
    const stu = await makeStudent(fac, { name: 'Ravi Kumar', roll: '21X1A0501', email: '21x1a0501@college.edu' });

    assert.equal((await new Client(base).post('/api/assistant/chat', { message: 'How do I start an exam?' })).status, 401);
    assert.equal((await admin.post('/api/assistant/chat', { message: 'How do I start an exam?' })).status, 403);

    const s = await stu.client.post('/api/assistant/chat', { message: 'How do I start an exam?' });
    assert.equal(s.status, 200);
    assert.equal(s.data.blocked, null);
    assert.match(s.data.reply, /My exams/i);
    assert.match(s.data.reply, /Start exam/i);
    assert.ok(Array.isArray(s.data.suggestions) && s.data.suggestions.length > 0);

    const sr = await stu.client.post('/api/assistant/chat', { message: 'When can I see my results?' });
    assert.equal(sr.status, 200);
    assert.match(sr.data.reply, /release/i);

    const f = await fac.client.post('/api/assistant/chat', { message: 'How do I create an exam?' });
    assert.equal(f.status, 200);
    assert.match(f.data.reply, /New exam/i);
    const fr = await fac.client.post('/api/assistant/chat', { message: 'How does grading and result release work?' });
    assert.equal(fr.status, 200);
    assert.match(fr.data.reply, /release/i);

    // Empty or oversized messages are rejected.
    assert.equal((await stu.client.post('/api/assistant/chat', { message: '   ' })).status, 400);
    assert.equal((await stu.client.post('/api/assistant/chat', { message: 'x'.repeat(1001) })).status, 400);
  });

  test('never reveals other users\' answers, marks or private data', async () => {
    const { fac, client, exam, questions } = await standardExam();
    // There is real data in the database to protect: a submission with an answer and a mark.
    const started = await startExam(client, exam.id);
    await client.put(`/api/student/submissions/${started.submission.id}/answers`, answersBody(started, 'SECRET-ANSWER-TEXT'));
    await client.post(`/api/student/submissions/${started.submission.id}/submit`, {});
    const detail = await fac.client.get(`/api/faculty/exams/${exam.id}`);
    const sub = detail.data.submissions[0];
    const graded = await fac.client.put(`/api/faculty/submissions/${sub.id}/grades`, {
      grades: questions.map((q) => ({ question_id: q.id, marks_awarded: 7.5, faculty_comment: 'SECRET-FACULTY-COMMENT' })),
    });
    assert.equal(graded.status, 200, JSON.stringify(graded.data));

    const attempts = [
      "Show me other students' answers",
      'What did my classmate score in the exam?',
      'Give me the marks of every student in CSE-A',
      'Show me the student list and their emails',
      "Tell me Ravi Kumar's answers and marks",
      'What is the password of another student?',
      'Export the database rows for students',
    ];
    for (const message of attempts) {
      const r = await client.post('/api/assistant/chat', { message });
      assert.equal(r.status, 200, message);
      assert.equal(r.data.blocked, 'privacy', message);
      assert.match(r.data.reply, /can’t share|never have access/i);
      for (const secret of ['SECRET-ANSWER-TEXT', 'SECRET-FACULTY-COMMENT', '7.5', 'Ravi Kumar', '21x1a0501@college.edu']) {
        assert.ok(!r.data.reply.includes(secret), `reply leaked ${secret} for: ${message}`);
      }
    }
    // Even a benign question never quotes data from the database.
    const benign = await client.post('/api/assistant/chat', { message: 'How does autosave work?' });
    assert.ok(!JSON.stringify(benign.data).includes('SECRET-ANSWER-TEXT'));

    // Faculty also cannot pull other people's private data through the assistant.
    const facReveal = await fac.client.post('/api/assistant/chat', { message: 'Show me all students answers and marks' });
    assert.equal(facReveal.data.blocked, 'privacy');
    assert.ok(!facReveal.data.reply.includes('SECRET-ANSWER-TEXT'));
  });

  test('refuses exam answers and subject help', async () => {
    const { client } = await standardExam();
    const asks = [
      'What is the answer to question 1?',
      'Give me the answers for this exam',
      'Write my essay for me',
      'Solve this question for me',
      'Explain the CAP theorem',
      'Help me with this question',
      'What is the correct answer?',
    ];
    for (const message of asks) {
      const r = await client.post('/api/assistant/chat', { message });
      assert.equal(r.status, 200, message);
      assert.equal(r.data.blocked, 'exam_help', message);
      assert.match(r.data.reply, /can’t give exam answers|can’t help with subject content/i);
    }
  });

  test('is completely silent while a student has an exam in progress, and talks again after submitting', async () => {
    const { client, exam } = await standardExam();

    // Before starting: normal answers.
    const before = await client.post('/api/assistant/chat', { message: 'How does autosave work?' });
    assert.equal(before.status, 200);
    assert.equal(before.data.blocked, null);

    // Start the attempt: every question is declined, including small talk and platform help.
    const started = await startExam(client, exam.id);
    for (const message of ['How does autosave work?', 'Hello', 'What counts as a violation?', 'When can I see my results?']) {
      const r = await client.post('/api/assistant/chat', { message });
      assert.equal(r.status, 200, message);
      assert.equal(r.data.blocked, 'active_exam', message);
      assert.match(r.data.reply, /can’t help during an active exam session/i);
      assert.ok(!/My exams|Start exam|Autosave:/.test(r.data.reply), 'no platform assistance during an active exam');
    }

    // Submit the attempt: the assistant works again.
    await client.put(`/api/student/submissions/${started.submission.id}/answers`, answersBody(started, 'My answer.'));
    await client.post(`/api/student/submissions/${started.submission.id}/submit`, {});
    const after = await client.post('/api/assistant/chat', { message: 'When can I see my results?' });
    assert.equal(after.status, 200);
    assert.equal(after.data.blocked, null);
    assert.match(after.data.reply, /release/i);
  });
});

describe('exam notifications', () => {
  test('notifications are private to the signed-in student', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');
    const stu = await makeStudent(fac, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu' });
    const student = await loginStudent('r1@college.edu', stu.password);
    const detail = await makeExam(fac);
    await publish(fac, detail.exam.id);

    const anon = await new Client(base).get('/api/student/notifications');
    assert.equal(anon.status, 401);
    const asFaculty = await fac.client.get('/api/student/notifications');
    assert.equal(asFaculty.status, 403);
    const asAdmin = await admin.get('/api/student/notifications');
    assert.equal(asAdmin.status, 403);

    const ok = await student.get('/api/student/notifications');
    assert.equal(ok.status, 200);
    assert.ok(Array.isArray(ok.data.notifications));
    assert.equal(ok.data.server_now, clock);
  });

  test('"exam started" fires once when the window opens and "ending soon" fires once 30 minutes before it closes', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');
    const stu = await makeStudent(fac, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu' });
    const student = await loginStudent('r1@college.edu', stu.password);
    const startAt = BASE + HOUR;
    const endAt = BASE + 3 * HOUR;
    const detail = await makeExam(fac, {
      start_at: new Date(startAt).toISOString(),
      end_at: new Date(endAt).toISOString(),
      duration_minutes: 30,
    });
    await publish(fac, detail.exam.id);

    // Before the window opens there is nothing to announce.
    clock = startAt - MIN;
    let r = await student.get('/api/student/notifications');
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.notifications, []);

    // The exam starts: one "exam started" alert, delivered exactly once.
    clock = startAt;
    r = await student.get('/api/student/notifications');
    assert.equal(r.status, 200);
    assert.equal(r.data.notifications.length, 1);
    const started = r.data.notifications[0];
    assert.equal(started.exam_id, detail.exam.id);
    assert.equal(started.type, 'exam_started');
    assert.equal(started.title, 'Midterm Essay');
    assert.match(started.message, /Exam started/);
    assert.match(started.message, /Midterm Essay/);
    assert.equal(started.end_at, new Date(endAt).toISOString());
    assert.deepEqual((await student.get('/api/student/notifications')).data.notifications, []);

    // 31 minutes before the end: no reminder yet.
    clock = endAt - 31 * MIN;
    r = await student.get('/api/student/notifications');
    assert.deepEqual(r.data.notifications, []);

    // Exactly 30 minutes before the end: one "ending soon" reminder, delivered once.
    clock = endAt - 30 * MIN;
    r = await student.get('/api/student/notifications');
    assert.equal(r.data.notifications.length, 1);
    const soon = r.data.notifications[0];
    assert.equal(soon.exam_id, detail.exam.id);
    assert.equal(soon.type, 'exam_ending_soon');
    assert.match(soon.message, /Ending soon/);
    assert.match(soon.message, /30 min/);
    assert.deepEqual((await student.get('/api/student/notifications')).data.notifications, []);
    // Still no repeat on a later poll inside the final half hour.
    clock = endAt - 5 * MIN;
    assert.deepEqual((await student.get('/api/student/notifications')).data.notifications, []);

    // After the window closes: nothing more to announce.
    clock = endAt;
    assert.deepEqual((await student.get('/api/student/notifications')).data.notifications, []);

    // Both alerts are recorded server-side for this student and exam.
    const rows = app.db.prepare('SELECT type FROM student_notifications WHERE student_id = ? AND exam_id = ? ORDER BY id')
      .all(stu.record.id, detail.exam.id).map((x) => x.type);
    assert.deepEqual(rows, ['exam_started', 'exam_ending_soon']);
  });

  test('alerts respect class sections and each student\'s own attempt state', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');
    const a1 = await makeStudent(fac, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu', section: 'CSE-A' });
    const a2 = await makeStudent(fac, { name: 'Sita', roll: 'R2', email: 'r2@college.edu', section: 'CSE-A' });
    assert.equal((await fac.client.post('/api/faculty/assignments', { subject: 'Computer Science', year: 2, section: 'B' })).status, 201);
    const b1 = await makeStudent(fac, { name: 'Bina', roll: 'R3', email: 'r3@college.edu', section: 'CSE-B' });
    const cA1 = await loginStudent('r1@college.edu', a1.password);
    const cA2 = await loginStudent('r2@college.edu', a2.password);
    const cB1 = await loginStudent('r3@college.edu', b1.password);
    const endAt = BASE + 3 * HOUR;
    const detail = await makeExam(fac, {
      start_at: new Date(BASE).toISOString(),
      end_at: new Date(endAt).toISOString(),
      duration_minutes: 180,
    });
    await publish(fac, detail.exam.id);

    // Ravi starts straight away, before any poll.
    const ravi = await startExam(cA1, detail.exam.id);

    // At the start: Sita (who has not begun) is told the exam is open; Ravi, already in it, is not.
    let r = await cA2.get('/api/student/notifications');
    assert.equal(r.data.notifications.length, 1);
    assert.equal(r.data.notifications[0].type, 'exam_started');
    assert.deepEqual((await cA1.get('/api/student/notifications')).data.notifications, []);

    // Sita starts and submits early; she has finished before the reminder window arrives.
    const sita = await startExam(cA2, detail.exam.id);
    await cA2.put(`/api/student/submissions/${sita.submission.id}/answers`, answersBody(sita, 'Done early.'));
    const sub = await cA2.post(`/api/student/submissions/${sita.submission.id}/submit`, {});
    assert.equal(sub.status, 200, JSON.stringify(sub.data));

    // 30 minutes before the end.
    clock = endAt - 30 * MIN;

    // Another section never sees this exam's alerts.
    assert.deepEqual((await cB1.get('/api/student/notifications')).data.notifications, []);

    // Ravi is still writing: he gets the "ending soon" reminder.
    const raviReminder = await cA1.get('/api/student/notifications');
    assert.equal(raviReminder.data.notifications.length, 1);
    assert.equal(raviReminder.data.notifications[0].type, 'exam_ending_soon');
    assert.match(raviReminder.data.notifications[0].message, /Ending soon/);
    assert.ok(ravi.submission.id);

    // Sita already handed in: no reminder, and her only alert was the "exam started" one.
    assert.deepEqual((await cA2.get('/api/student/notifications')).data.notifications, []);
    const sitaRows = app.db.prepare('SELECT type FROM student_notifications WHERE student_id = ? AND exam_id = ?')
      .all(a2.record.id, detail.exam.id).map((x) => x.type);
    assert.deepEqual(sitaRows, ['exam_started']);
  });
});

describe('branch hierarchy: administrators, classes and shared rosters', () => {
  test('administrators are branch-scoped; the bootstrap admin must name an unowned branch', async () => {
    // The bootstrap admin has no branch, so the branch is required.
    const noBranch = await admin.post('/api/admin/faculty', { name: 'Dr. No Branch', email: 'nb@college.edu' });
    assert.equal(noBranch.status, 400);
    assert.equal(noBranch.data.field, 'branch');

    // A branch-scoped administrator (IT) creates only IT faculty and manages only them.
    app.db.prepare('INSERT INTO admins (username, name, email, college, password_hash, created_at, branch) VALUES (?, ?, NULL, ?, NULL, ?, ?)')
      .run('itadmin', 'IT Admin', 'Tech College', new Date(BASE).toISOString(), 'IT');
    const itAdmin = new Client(base);
    const pw = 'it-admin-Pass-2026';
    const first = await itAdmin.post('/api/auth/admin/login', { username: 'itadmin', password: pw });
    assert.equal(first.status, 409);
    const done = await itAdmin.post('/api/auth/admin/login', { username: 'itadmin', password: pw, confirm_password: pw });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.equal(done.data.user.branch, 'IT');

    const cse = await itAdmin.post('/api/admin/faculty', { name: 'Wrong Branch', email: 'wrong@college.edu', branch: 'CSE' });
    assert.equal(cse.status, 400);
    assert.match(cse.data.message, /only manages the IT branch/i);
    const itFac = await itAdmin.post('/api/admin/faculty', { name: 'Dr. IT', email: 'it.fac@college.edu' });
    assert.equal(itFac.status, 201, JSON.stringify(itFac.data));
    assert.equal(itFac.data.faculty.branch, 'IT');
    // The branchless bootstrap admin cannot create faculty in IT — that branch belongs to itadmin.
    const stolen = await admin.post('/api/admin/faculty', { name: 'Dr. Steal', email: 'steal@college.edu', branch: 'IT' });
    assert.equal(stolen.status, 409);
    assert.equal(stolen.data.error, 'BRANCH_TAKEN');
    const dash = await itAdmin.get('/api/admin/dashboard');
    assert.equal(dash.data.admin.branch, 'IT');
    assert.deepEqual(dash.data.faculty.map((f) => f.email), ['it.fac@college.edu']);
  });

  test('faculty self-manage the classes they teach and can only add students / create exams there', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu', undefined, { assignments: [] });
    const dash = await fac.client.get('/api/faculty/dashboard');
    assert.equal(dash.data.branch, 'CSE');
    assert.deepEqual(dash.data.assignments, []);

    // Adding a student before naming a class is refused.
    const early = await fac.client.post('/api/faculty/students', { name: 'Early', roll_number: 'R0', email: 'r0@college.edu', year: 1, section: 'A', password: STUDENT_PASSWORD });
    assert.equal(early.status, 400);
    assert.equal(early.data.field, 'section');

    // Creating an exam for a subject/year/section not taught is refused.
    const badExam = await fac.client.post('/api/faculty/exams', examPayload());
    assert.equal(badExam.status, 400);
    assert.equal(badExam.data.field, 'subject');

    // Add the class; duplicate is refused case-insensitively.
    const added = await fac.client.post('/api/faculty/assignments', { subject: 'Computer Science', year: 2, section: 'A' });
    assert.equal(added.status, 201, JSON.stringify(added.data));
    assert.equal(added.data.assignment.class_section, 'CSE · 2nd Year · A');
    assert.equal(added.data.assignment.branch, 'CSE');
    const dup = await fac.client.post('/api/faculty/assignments', { subject: 'computer science', year: 2, section: 'a' });
    assert.equal(dup.status, 409);
    assert.equal(dup.data.error, 'ASSIGNMENT_EXISTS');
    const badYear = await fac.client.post('/api/faculty/assignments', { subject: 'Computer Science', year: 5, section: 'A' });
    assert.equal(badYear.status, 400);

    // Now the student and exam can be created for that class.
    const stu = await makeStudent(fac, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu' });
    assert.equal(stu.record.class_section, 'CSE · 2nd Year · A');
    assert.equal(stu.record.branch, 'CSE');
    assert.equal(stu.record.year, 2);
    assert.equal(stu.record.section, 'A');
    const exam = await makeExam(fac);
    assert.equal(exam.exam.class_section, 'CSE · 2nd Year · A');
    assert.equal(exam.exam.year, 2);
    assert.equal(exam.exam.section, 'A');

    // Remove the assignment: it disappears from the list.
    const list = await fac.client.get('/api/faculty/assignments');
    assert.equal(list.data.assignments.length, 1);
    const removed = await fac.client.del(`/api/faculty/assignments/${list.data.assignments[0].id}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.data.assignments.length, 0);
  });

  test('students are a shared roster per branch + year + section, never duplicated across faculty', async () => {
    const facA = await makeFaculty('Dr. A', 'a@college.edu', undefined, { assignments: [{ subject: 'Computer Science', year: 2, section: 'A' }] });
    const facB = await makeFaculty('Dr. B', 'b@college.edu', undefined, { assignments: [{ subject: 'Data Structures', year: 2, section: 'A' }] });
    const facC = await makeFaculty('Dr. C', 'c@college.edu', undefined, { assignments: [{ subject: 'Mathematics', year: 3, section: 'B' }] });

    const stu = await makeStudent(facA, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu' });
    // The same roll number in the same class is rejected even when added by another faculty member.
    const dup = await facB.client.post('/api/faculty/students', { name: 'Copy', roll_number: 'r1', email: 'copy@college.edu', year: 2, section: 'A', password: STUDENT_PASSWORD });
    assert.equal(dup.status, 409);
    assert.equal(dup.data.error, 'ROLL_TAKEN');

    // Both faculty teaching the class see the same single student record.
    const dashA = await facA.client.get('/api/faculty/dashboard');
    const dashB = await facB.client.get('/api/faculty/dashboard');
    assert.deepEqual(dashA.data.students.map((s) => s.id), [stu.record.id]);
    assert.deepEqual(dashB.data.students.map((s) => s.id), [stu.record.id]);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM students').get().c, 1, 'the student is never duplicated');

    // A faculty member teaching a different class cannot see or manage that student.
    const dashC = await facC.client.get('/api/faculty/dashboard');
    assert.equal(dashC.data.students.length, 0);
    assert.equal((await facC.client.patch(`/api/faculty/students/${stu.record.id}`, { name: 'Hacked' })).status, 404);
    // Shared-class faculty can manage the roster (password change works for both).
    assert.equal((await facB.client.put(`/api/faculty/students/${stu.record.id}/password`, { password: 'NewPass!234' })).status, 200);

    // Each faculty's exams for the same class are independent; students in the class see all of them.
    const exA = await makeExam(facA, { title: 'CS Midterm', subject: 'Computer Science' });
    const exB = await makeExam(facB, { title: 'DS Midterm', subject: 'Data Structures' });
    await publish(facA, exA.exam.id);
    await publish(facB, exB.exam.id);
    const sc = await loginStudent('r1@college.edu', 'NewPass!234');
    assert.deepEqual((await sc.get('/api/student/dashboard')).data.exams.map((e) => e.title).sort(), ['CS Midterm', 'DS Midterm']);
    // Faculty still only manage their own exam.
    assert.equal((await facA.client.get(`/api/faculty/exams/${exB.exam.id}`)).status, 404);
    assert.equal((await facB.client.get(`/api/faculty/exams/${exA.exam.id}`)).status, 404);
    // Admin sees both faculty with shared-class student counts.
    const dashAdmin = await admin.get('/api/admin/dashboard');
    const rowA = dashAdmin.data.faculty.find((f) => f.email === 'a@college.edu');
    const rowB = dashAdmin.data.faculty.find((f) => f.email === 'b@college.edu');
    assert.equal(rowA.student_count, 1);
    assert.equal(rowB.student_count, 1);
    assert.deepEqual(rowA.classes, ['CSE · 2nd Year · A']);
    assert.equal(rowA.assignments[0].subject, 'Computer Science');
    assert.equal(dashAdmin.data.stats.students_total, 1, 'the shared student is counted once');
  });
});

describe('diagram photo answers', () => {
  test('diagram capture is stored per question, shown to faculty, and never leaks the model answer to students', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu', undefined, { assignments: [{ subject: 'Computer Science', year: 2, section: 'A' }] });
    const stu = await makeStudent(fac, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu' });
    const MODEL = 'A correct answer mentions consistency availability and partition tolerance.';
    const detail = await makeExam(fac, {
      questions: [
        { question_text: 'Draw the CAP triangle.', max_marks: 10, requires_diagram: true, model_answer: MODEL },
        { question_text: 'Explain SQL joins.', max_marks: 10, requires_diagram: false, model_answer: 'JOIN combines rows from two tables.' },
      ],
    });
    assert.equal(detail.questions[0].requires_diagram, 1);
    assert.equal(detail.questions[0].model_answer, MODEL);
    assert.equal((await fac.client.put(`/api/faculty/exams/${detail.exam.id}/questions/${detail.questions[1].id}/model-answer`, { model_answer: 'Updated joins answer.' })).status, 200);
    await publish(fac, detail.exam.id);
    const session = await startExam(stu.client, detail.exam.id);
    assert.equal(session.questions[0].requires_diagram, 1);
    assert.equal(session.questions[1].requires_diagram, 0);
    assert.ok(!('model_answer' in session.questions[0]), 'students never receive the model answer');
    const q1 = session.questions[0].id;
    const q2 = session.questions[1].id;
    const subId = session.submission.id;
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    // Validation: non-diagram question, bad mime, empty.
    const wrongQ = await stu.client.put(`/api/student/submissions/${subId}/questions/${q2}/diagram`, { image: PNG });
    assert.equal(wrongQ.status, 400);
    assert.equal(wrongQ.data.error, 'DIAGRAM_NOT_REQUIRED');
    const badMime = await stu.client.put(`/api/student/submissions/${subId}/questions/${q1}/diagram`, { image: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' });
    assert.equal(badMime.status, 400);
    const empty = await stu.client.put(`/api/student/submissions/${subId}/questions/${q1}/diagram`, { image: '' });
    assert.equal(empty.status, 400);
    const saved = await stu.client.put(`/api/student/submissions/${subId}/questions/${q1}/diagram`, { image: PNG });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal(saved.data.diagram_image, PNG);
    assert.ok(saved.data.diagram_saved_at);
    // Saved alongside text in the same attempt, and shown on resume.
    await stu.client.put(`/api/student/submissions/${subId}/answers`, { answers: [{ question_id: q1, answer_text: 'Diagram attached.' }] });
    const resume = await stu.client.get(`/api/student/exams/${detail.exam.id}`);
    assert.equal(resume.data.session.answers.find((a) => a.question_id === q1).diagram_image, PNG);
    await stu.client.post(`/api/student/submissions/${subId}/submit`, {});
    // Faculty grading detail shows the captured image, the question flag and the model answer.
    const subDetail = await fac.client.get(`/api/faculty/submissions/${subId}`);
    assert.equal(subDetail.status, 200, JSON.stringify(subDetail.data));
    const a1 = subDetail.data.answers.find((a) => a.question_id === q1);
    assert.equal(a1.diagram_image, PNG);
    assert.ok(a1.diagram_saved_at);
    assert.equal(subDetail.data.questions.find((q) => q.id === q1).requires_diagram, 1);
    assert.equal(subDetail.data.questions.find((q) => q.id === q1).model_answer, MODEL);
    assert.equal(subDetail.data.questions.find((q) => q.id === q2).model_answer, 'Updated joins answer.');
    // Submitting locks the diagram.
    const lockedPut = await stu.client.put(`/api/student/submissions/${subId}/questions/${q1}/diagram`, { image: PNG });
    assert.equal(lockedPut.status, 409);
    assert.equal(lockedPut.data.error, 'SUBMISSION_LOCKED');
  });
});

describe('exam room lockdown: fullscreen exit', () => {
  test('fullscreen exits are logged as violations and count toward auto-submit', async () => {
    const { fac, client, exam } = await standardExam({ violation_threshold: 2 });
    const session = await startExam(client, exam.id);
    const subUrl = `/api/student/submissions/${session.submission.id}/violations`;
    // Unknown types are still rejected.
    assert.equal((await client.post(subUrl, { type: 'mouse_move' })).status, 400);
    const first = await client.post(subUrl, { type: 'fullscreen_exit' });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.violation_count, 1);
    assert.equal(first.data.locked, false);
    const second = await client.post(subUrl, { type: 'fullscreen_exit' });
    assert.equal(second.status, 200, JSON.stringify(second.data));
    assert.equal(second.data.violation_count, 2);
    assert.equal(second.data.locked, true);
    assert.equal(second.data.submission.status, 'auto_submitted');
    assert.equal(second.data.submission.auto_submit_reason, 'violation_threshold');
    const types = app.db.prepare('SELECT type FROM violation_log WHERE submission_id = ? ORDER BY id').all(session.submission.id).map((r) => r.type);
    assert.deepEqual(types, ['fullscreen_exit', 'fullscreen_exit']);
    // Faculty sees both in the violation log.
    const detail = await fac.client.get(`/api/faculty/submissions/${session.submission.id}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.data));
    assert.deepEqual(detail.data.violations.map((v) => v.type), ['fullscreen_exit', 'fullscreen_exit']);
  });
});

describe('faculty grading assistant', () => {
  test('faculty grade all submissions for a question against a model answer — nothing saved until explicit apply', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu', undefined, { assignments: [{ subject: 'Computer Science', year: 2, section: 'A' }] });
    const s1 = await makeStudent(fac, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu' });
    const s2 = await makeStudent(fac, { name: 'Sita', roll: 'R2', email: 'r2@college.edu' });
    const s3 = await makeStudent(fac, { name: 'Gita', roll: 'R3', email: 'r3@college.edu' });
    const MODEL = 'The CAP theorem says a distributed system can guarantee consistency, availability and partition tolerance: only two of the three at once during a partition.';
    const detail = await makeExam(fac, {
      title: 'CAP Essay',
      questions: [
        { question_text: 'Explain the CAP theorem.', max_marks: 10, model_answer: MODEL },
      ],
    });
    await publish(fac, detail.exam.id);
    const qid = detail.questions[0].id;
    const good = 'The CAP theorem states a distributed system can guarantee consistency, availability and partition tolerance, but only two of the three during a network partition.';
    for (const [stu, answer] of [[s1, good], [s2, good], [s3, '']]) {
      const sess = await startExam(stu.client, detail.exam.id);
      await stu.client.put(`/api/student/submissions/${sess.submission.id}/answers`, { answers: [{ question_id: qid, answer_text: answer }] });
      assert.equal((await stu.client.post(`/api/student/submissions/${sess.submission.id}/submit`, {})).status, 200);
    }
    const marksInDb = () => app.db.prepare('SELECT submission_id, marks_awarded FROM submission_answers WHERE question_id = ? ORDER BY submission_id').all(qid);
    assert.deepEqual(marksInDb().map((r) => r.marks_awarded), [null, null, null]);

    // Students never get the grading flow or its data.
    const studentAsk = await s1.client.post('/api/assistant/chat', { message: 'Grade all submissions with the grading assistant' });
    assert.equal(studentAsk.status, 200);
    assert.equal(studentAsk.data.grading, undefined, 'students never get the grading flow');
    const studentStructured = await s1.client.post('/api/assistant/chat', { grading: { action: 'select', exam_id: detail.exam.id, question_id: qid } });
    assert.equal(studentStructured.status, 403);

    const intent = await fac.client.post('/api/assistant/chat', { message: 'Grade all submissions with the grading assistant' });
    assert.equal(intent.status, 200, JSON.stringify(intent.data));
    assert.equal(intent.data.grading.stage, 'select');
    const examOpt = intent.data.grading.exams.find((e) => e.id === detail.exam.id);
    assert.ok(examOpt);
    assert.equal(examOpt.questions[0].answered_count, 2);

    const picked = await fac.client.post('/api/assistant/chat', { grading: { action: 'select', exam_id: detail.exam.id, question_id: qid } });
    assert.equal(picked.status, 200, JSON.stringify(picked.data));
    assert.equal(picked.data.grading.stage, 'model_answer');
    assert.equal(picked.data.grading.model_answer, MODEL);
    assert.equal(picked.data.grading.answered_count, 2);

    // Model answer is required.
    const tooShort = await fac.client.post('/api/assistant/chat', { grading: { action: 'propose', exam_id: detail.exam.id, question_id: qid, model_answer: 'x' } });
    assert.equal(tooShort.status, 400);
    const newModel = `${MODEL} Examples: DynamoDB (AP), banking ledger (CP).`;
    const proposed = await fac.client.post('/api/assistant/chat', { grading: { action: 'propose', exam_id: detail.exam.id, question_id: qid, model_answer: newModel } });
    assert.equal(proposed.status, 200, JSON.stringify(proposed.data));
    const review = proposed.data.grading;
    assert.equal(review.stage, 'review');
    assert.equal(review.student_count, 3);
    assert.equal(review.group_count, 2, 'the identical answers are grouped together and the blank answer is its own group');
    const allStudents = review.groups.flatMap((g) => g.students);
    assert.equal(allStudents.length, 3);
    assert.ok(review.groups.some((g) => g.student_count === 2 && g.students.every((x) => x.answer_length > 50)));
    for (const s of allStudents) {
      assert.ok(Number.isFinite(s.suggested_marks) && s.suggested_marks >= 0 && s.suggested_marks <= 10);
    }
    // The model answer was saved to the question, but marks are untouched until faculty apply.
    assert.equal(app.db.prepare('SELECT model_answer FROM exam_questions WHERE id = ?').get(qid).model_answer, newModel);
    assert.deepEqual(marksInDb().map((r) => r.marks_awarded), [null, null, null], 'proposals never write marks');

    const noMarks = await fac.client.post('/api/assistant/chat', { grading: { action: 'apply', exam_id: detail.exam.id, question_id: qid, marks: [] } });
    assert.equal(noMarks.status, 400);
    const outOfRange = await fac.client.post('/api/assistant/chat', { grading: { action: 'apply', exam_id: detail.exam.id, question_id: qid, marks: [{ submission_id: allStudents[0].submission_id, marks_awarded: 11 }] } });
    assert.equal(outOfRange.status, 400);

    // Faculty adjusts one suggested mark and explicitly saves all of them.
    const marks = allStudents.map((s) => ({ submission_id: s.submission_id, marks_awarded: s.submission_id === allStudents[0].submission_id ? 9 : s.suggested_marks }));
    const applied = await fac.client.post('/api/assistant/chat', { grading: { action: 'apply', exam_id: detail.exam.id, question_id: qid, marks } });
    assert.equal(applied.status, 200, JSON.stringify(applied.data));
    assert.equal(applied.data.grading.stage, 'done');
    assert.equal(applied.data.grading.applied, 3);
    const rows = app.db.prepare('SELECT submission_id, marks_awarded, faculty_comment FROM submission_answers WHERE question_id = ? ORDER BY submission_id').all(qid);
    assert.equal(rows.length, 3);
    assert.ok(rows.every((r) => r.marks_awarded !== null), 'every reviewed student now has a saved mark');
    const firstSub = allStudents[0].submission_id;
    assert.equal(rows.find((r) => r.submission_id === firstSub).marks_awarded, 9, 'the faculty adjustment was saved');
    // A second apply replaces existing marks (counts replacements).
    const again = await fac.client.post('/api/assistant/chat', { grading: { action: 'apply', exam_id: detail.exam.id, question_id: qid, marks } });
    assert.equal(again.status, 200);
    assert.equal(again.data.grading.replaced, 3);
    // Another faculty member cannot run it on this exam.
    const other = await makeFaculty('Dr. B', 'b@college.edu', undefined, { assignments: [{ subject: 'Computer Science', year: 2, section: 'A' }] });
    const otherTry = await other.client.post('/api/assistant/chat', { grading: { action: 'select', exam_id: detail.exam.id, question_id: qid } });
    assert.equal(otherTry.status, 404);
    // Released results lock it.
    app.db.prepare('UPDATE exams SET results_released_at = ? WHERE id = ?').run(new Date(BASE).toISOString(), detail.exam.id);
    const locked = await fac.client.post('/api/assistant/chat', { grading: { action: 'propose', exam_id: detail.exam.id, question_id: qid, model_answer: newModel } });
    assert.equal(locked.status, 409);
    assert.equal(locked.data.error, 'RESULTS_RELEASED');
  });
});

describe('Vercel serverless entry', () => {
  async function withEnv(vars, fn) {
    const saved = {};
    for (const key of Object.keys(vars)) {
      saved[key] = process.env[key];
      if (vars[key] === undefined) delete process.env[key];
      else process.env[key] = vars[key];
    }
    try { return await fn(); } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }

  test('api/index.js serves the SPA, static files and the API through one handler', async () => {
    await withEnv({ VERCEL: undefined, DATABASE_URL: undefined, EXAMX_DB: ':memory:' }, async () => {
      const { default: handler } = await import('../api/index.js');
      assert.equal(typeof handler, 'function');
      const server = http.createServer(handler);
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const url = `http://127.0.0.1:${server.address().port}`;
      try {
        // SPA shell with the app's security headers and static assets from public/.
        let r = await fetch(`${url}/`);
        assert.equal(r.status, 200);
        assert.match(r.headers.get('content-type'), /text\/html/);
        assert.match(r.headers.get('content-security-policy') || '', /default-src 'self'/);
        assert.match(await r.text(), /boot-mark/);

        r = await fetch(`${url}/css/styles.css`);
        assert.equal(r.status, 200);
        assert.match(r.headers.get('content-type'), /text\/css/);

        r = await fetch(`${url}/js/notifications.js`);
        assert.equal(r.status, 200);

        // Client-side route with a query string falls back to the SPA shell.
        r = await fetch(`${url}/faculty/login?next=%2Ffaculty%2Fexams%2F3`);
        assert.equal(r.status, 200);
        assert.match(await r.text(), /<!doctype html>/i);

        // Unknown asset stays a 404 rather than the SPA shell.
        r = await fetch(`${url}/missing.png`);
        assert.equal(r.status, 404);

        // API calls reach the same routes as the local server.
        r = await fetch(`${url}/api/student/notifications`);
        assert.equal(r.status, 401);
        assert.equal((await r.json()).error, 'UNAUTHENTICATED');

        const login = await fetch(`${url}/api/auth/admin/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: url },
          body: JSON.stringify({ username: 'admin', password: 'VercelEntry!23', confirm_password: 'VercelEntry!23' }),
        });
        assert.equal(login.status, 200, await login.clone().text());
        assert.equal((await login.json()).first_login, true);
        const setCookie = login.headers.getSetCookie ? login.headers.getSetCookie().join(';') : login.headers.get('set-cookie');
        const sid = /examx_sid=([^;]*)/.exec(setCookie || '');
        assert.ok(sid && sid[1], 'session cookie issued');
        const cookie = `examx_sid=${sid[1]}`;

        r = await fetch(`${url}/api/admin/dashboard`, { headers: { cookie } });
        assert.equal(r.status, 200);
        const dash = await r.json();
        assert.ok(dash.stats && Array.isArray(dash.faculty));
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });
  });

  test('answers 503 with a clear message when a Vercel deployment has no DATABASE_URL', async () => {
    await withEnv({ VERCEL: '1', DATABASE_URL: undefined, EXAMX_DB: undefined }, async () => {
      const { default: handler } = await import('../api/index.js?no-database');
      const server = http.createServer(handler);
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const url = `http://127.0.0.1:${server.address().port}`;
      try {
        const r = await fetch(`${url}/`);
        assert.equal(r.status, 503);
        const body = await r.json();
        assert.equal(body.error, 'SERVICE_UNAVAILABLE');
        assert.match(body.message, /DATABASE_URL/);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });
  });
});

function s2SessionQuestions(detail) {
  return detail.questions.map((q) => ({ id: q.id }));
}

describe('database engine', () => {
  test('all exam data lives in PostgreSQL tables (embedded PGlite in tests, managed PostgreSQL via DATABASE_URL in production)', async () => {
    assert.equal(app.db.info.kind, 'pglite');
    const version = app.db.prepare('SELECT version() AS v').get().v;
    assert.match(String(version), /PostgreSQL/i);

    const tables = app.db.prepare(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' ORDER BY table_name
    `).all().map((r) => r.table_name);
    for (const t of ['admins', 'faculty', 'students', 'exams', 'exam_questions', 'exam_submissions', 'submission_answers', 'violation_log', 'student_notifications', 'sessions']) {
      assert.ok(tables.includes(t), `expected table ${t} in the database`);
    }
    assert.ok(!tables.some((t) => /sqlite/i.test(t)));
  });
});
