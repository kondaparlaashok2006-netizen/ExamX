import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const BASE = Date.parse('2026-03-10T09:00:00.000Z');
const ADMIN_EMAIL = 'admin@examx.edu';
const ADMIN_PASSWORD = 'Admin@12345';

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
    adminEmail: ADMIN_EMAIL,
    adminPassword: ADMIN_PASSWORD,
    quiet: true,
  });
  const addr = await app.listen(0);
  base = `http://127.0.0.1:${addr.port}`;
  admin = new Client(base);
  const r = await admin.post('/api/auth/admin/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});

afterEach(async () => {
  await app.close();
  fs.rmSync(path.dirname(dbFile), { recursive: true, force: true });
});

async function makeFaculty(name, email, password = 'Faculty@123') {
  const r = await admin.post('/api/admin/faculty', { name, email, password });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const client = new Client(base);
  const l = await client.post('/api/auth/faculty/login', { email, password });
  assert.equal(l.status, 200, JSON.stringify(l.data));
  return { id: r.data.faculty.id, client, email, password };
}

async function makeStudent(fac, { name, roll, email, section = 'CSE-A', password }) {
  const payload = { name, roll_number: roll, email, class_section: section };
  if (password !== undefined) payload.password = password;
  const r = await fac.client.post('/api/faculty/students', payload);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { record: r.data.student, password: r.data.password };
}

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
    class_section: 'CSE-A',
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
  test('pre-set admin signs in only through the admin login; credentials are role-specific', async () => {
    const anon = new Client(base);
    const ok = await anon.post('/api/auth/admin/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.user.role, 'admin');
    assert.match(anon.lastSetCookie, /HttpOnly/i);
    assert.match(anon.lastSetCookie, /SameSite=Lax/i);

    const wrong = await new Client(base).post('/api/auth/admin/login', { email: ADMIN_EMAIL, password: 'nope-nope' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.data.error, 'INVALID_CREDENTIALS');

    const wrongRole = await new Client(base).post('/api/auth/faculty/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    assert.equal(wrongRole.status, 401);

    const unknownRole = await new Client(base).post('/api/auth/superuser/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    assert.equal(unknownRole.status, 404);
  });

  test('password hashes are salted scrypt, never plaintext', async () => {
    const row = app.db.prepare('SELECT password_hash FROM admins WHERE email = ?').get(ADMIN_EMAIL);
    assert.match(row.password_hash, /^scrypt\$16384\$8\$1\$/);
    assert.ok(!row.password_hash.includes(ADMIN_PASSWORD));

    const before = await new Client(base).get('/api/auth/me');
    assert.equal(before.status, 401);
  });

  test('first run requires one-time admin setup — there are no hard-coded or default credentials', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'examx-boot-'));
    const dataDir = path.join(dir, 'pgdata');
    const fresh = createApp({ dbPath: dataDir, quiet: true });
    try {
      // No administrator exists and no password is generated: the operator gets a one-time setup code.
      assert.equal(fresh.db.bootAdmin, null);
      const setup = fresh.db.bootSetup;
      assert.ok(setup && setup.code, 'a one-time setup code should be reported on first run');
      assert.match(setup.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      assert.equal(fresh.db.prepare('SELECT COUNT(*) AS c FROM admins').get().c, 0);

      // Only the SHA-256 hash of the setup code is stored, never the code itself.
      const storedHash = fresh.db.prepare("SELECT value FROM meta WHERE key = 'admin_setup_code_hash'").get();
      assert.match(storedHash.value, /^[0-9a-f]{64}$/);
      assert.ok(!storedHash.value.includes(setup.code));

      const addr = await fresh.listen(0);
      const freshBase = `http://127.0.0.1:${addr.port}`;
      const anon = new Client(freshBase);
      assert.equal((await anon.get('/api/auth/admin/setup-status')).data.setup_required, true);

      // Sign-in is refused until setup is complete, and the old built-in default does not exist.
      const early = await new Client(freshBase).post('/api/auth/admin/login', { email: 'admin@examx.edu', password: 'Admin@12345' });
      assert.equal(early.status, 409);
      assert.equal(early.data.error, 'SETUP_REQUIRED');

      // Wrong setup code, weak password and invalid email are all refused without creating an account.
      const wrongCode = await new Client(freshBase).post('/api/auth/admin/setup', { code: 'AAAA-BBBB-CCCC-DDDD', name: 'Registrar', email: 'registrar@college.edu', password: 'Registrar-Pass-2026' });
      assert.equal(wrongCode.status, 403);
      assert.equal(wrongCode.data.error, 'INVALID_SETUP_CODE');
      const weak = await new Client(freshBase).post('/api/auth/admin/setup', { code: setup.code, name: 'Registrar', email: 'registrar@college.edu', password: 'short' });
      assert.equal(weak.status, 400);
      const badEmail = await new Client(freshBase).post('/api/auth/admin/setup', { code: setup.code, name: 'Registrar', email: 'not-an-email', password: 'Registrar-Pass-2026' });
      assert.equal(badEmail.status, 400);
      assert.equal(fresh.db.prepare('SELECT COUNT(*) AS c FROM admins').get().c, 0);

      // The code is case-insensitive; the chosen password is stored only as a salted scrypt hash.
      const setupClient = new Client(freshBase);
      const done = await setupClient.post('/api/auth/admin/setup', { code: setup.code.toLowerCase(), name: 'Registrar', email: 'Registrar@College.edu', password: 'Registrar-Pass-2026' });
      assert.equal(done.status, 201, JSON.stringify(done.data));
      assert.equal(done.data.user.role, 'admin');
      assert.equal(done.data.user.email, 'registrar@college.edu');
      assert.match(setupClient.lastSetCookie, /HttpOnly/i);
      assert.equal((await setupClient.get('/api/admin/dashboard')).status, 200);

      const row = fresh.db.prepare('SELECT password_hash FROM admins WHERE email = ?').get('registrar@college.edu');
      assert.match(row.password_hash, /^scrypt\$16384\$8\$1\$/);
      assert.ok(!row.password_hash.includes('Registrar-Pass-2026'), 'the plaintext password must never be stored');

      // Setup is now closed for good: the code hash is gone and a second attempt is refused.
      assert.equal((await new Client(freshBase).get('/api/auth/admin/setup-status')).data.setup_required, false);
      assert.equal(fresh.db.prepare("SELECT COUNT(*) AS c FROM meta WHERE key = 'admin_setup_code_hash'").get().c, 0);
      const hijack = await new Client(freshBase).post('/api/auth/admin/setup', { code: setup.code, name: 'Impostor', email: 'impostor@college.edu', password: 'Impostor-Pass-2026' });
      assert.equal(hijack.status, 409);
      assert.equal(hijack.data.error, 'SETUP_COMPLETE');
      assert.equal(fresh.db.prepare('SELECT COUNT(*) AS c FROM admins').get().c, 1);

      // The administrator created during setup signs in with the password chosen then.
      const ok = await new Client(freshBase).post('/api/auth/admin/login', { email: 'registrar@college.edu', password: 'Registrar-Pass-2026' });
      assert.equal(ok.status, 200);
      assert.equal(ok.data.user.role, 'admin');
      const legacy = await new Client(freshBase).post('/api/auth/admin/login', { email: 'admin@examx.edu', password: 'Admin@12345' });
      assert.equal(legacy.status, 401);

      // Re-opening the completed database never reopens setup or exposes a code.
      const again = createApp({ dbPath: dataDir, quiet: true });
      try {
        assert.equal(again.db.bootSetup, null);
        assert.equal(again.db.bootAdmin, null);
        assert.equal(again.db.prepare('SELECT COUNT(*) AS c FROM admins').get().c, 1);
        const addr2 = await again.listen(0);
        assert.equal((await new Client(`http://127.0.0.1:${addr2.port}`).get('/api/auth/admin/setup-status')).data.setup_required, false);
      } finally {
        await again.close();
      }
    } finally {
      await fresh.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('an unfinished setup issues a fresh code on every start and the previous code stops working', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'examx-boot2-'));
    const dataDir = path.join(dir, 'pgdata');
    const first = createApp({ dbPath: dataDir, quiet: true });
    const firstCode = first.db.bootSetup.code;
    await first.close();
    const second = createApp({ dbPath: dataDir, quiet: true });
    try {
      const secondCode = second.db.bootSetup.code;
      assert.notEqual(firstCode, secondCode);
      const addr = await second.listen(0);
      const b = `http://127.0.0.1:${addr.port}`;
      const stale = await new Client(b).post('/api/auth/admin/setup', { code: firstCode, name: 'Registrar', email: 'registrar@college.edu', password: 'Registrar-Pass-2026' });
      assert.equal(stale.status, 403);
      const ok = await new Client(b).post('/api/auth/admin/setup', { code: secondCode, name: 'Registrar', email: 'registrar@college.edu', password: 'Registrar-Pass-2026' });
      assert.equal(ok.status, 201, JSON.stringify(ok.data));
    } finally {
      await second.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('setup cannot be re-run even if every administrator row is removed later', async () => {
    // The seeded test app marks setup as complete, just like any existing installation.
    app.db.prepare('DELETE FROM admins').run();
    const anon = new Client(base);
    assert.equal((await anon.get('/api/auth/admin/setup-status')).data.setup_required, false);
    const attempt = await anon.post('/api/auth/admin/setup', { code: 'AAAA-BBBB-CCCC-DDDD', name: 'Impostor', email: 'impostor@college.edu', password: 'Impostor-Pass-2026' });
    assert.equal(attempt.status, 409);
    assert.equal(attempt.data.error, 'SETUP_COMPLETE');
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM admins').get().c, 0);
  });

  test('logout ends the session and clears the cookie', async () => {
    const c = new Client(base);
    await c.post('/api/auth/admin/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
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
    assert.equal((await sc.post('/api/faculty/students', { name: 'X', roll_number: 'R1', email: 'r1@college.edu', class_section: 'CSE-A' })).status, 403);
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
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error, 'BAD_ORIGIN');
  });
});

describe('admin: faculty accounts', () => {
  test('creates, lists, deactivates and reactivates faculty; deactivation kills sessions', async () => {
    const bad = await admin.post('/api/admin/faculty', { name: 'A', email: 'not-an-email', password: 'Password1' });
    assert.equal(bad.status, 400);
    const short = await admin.post('/api/admin/faculty', { name: 'A', email: 'a@college.edu', password: 'short' });
    assert.equal(short.status, 400);

    const created = await admin.post('/api/admin/faculty', { name: 'Dr. Ada Rao', email: 'ada@college.edu', password: 'Faculty@123' });
    assert.equal(created.status, 201);
    const fid = created.data.faculty.id;

    const dup = await admin.post('/api/admin/faculty', { name: 'Copy', email: 'ADA@college.edu', password: 'Faculty@123' });
    assert.equal(dup.status, 409);

    const fc = new Client(base);
    assert.equal((await fc.post('/api/auth/faculty/login', { email: 'ada@college.edu', password: 'Faculty@123' })).status, 200);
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
    assert.deepEqual(f.classes, ['CSE-A']);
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

describe('faculty: student accounts', () => {
  test('faculty creates students with generated or chosen passwords; manages and resets them', async () => {
    const fac = await makeFaculty('Dr. Ada Rao', 'ada@college.edu');

    const created = await fac.client.post('/api/faculty/students', {
      name: 'Ravi Kumar', roll_number: '21X1A0501', email: '21X1A0501@college.edu', class_section: 'CSE-A',
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.password_generated, true);
    assert.match(created.data.password, /^[A-Za-z]+-\d{4}$/);
    assert.equal(created.data.student.email, '21x1a0501@college.edu');
    const sid = created.data.student.id;

    const sc = await loginStudent('21X1A0501@college.edu', created.data.password);

    // Wrong role screen refuses a student.
    const wrongScreen = await new Client(base).post('/api/auth/faculty/login', { email: '21x1a0501@college.edu', password: created.data.password });
    assert.equal(wrongScreen.status, 401);

    // The student login also accepts the roll number (case-insensitive) with the right password.
    const byRoll = await new Client(base).post('/api/auth/student/login', { email: '21x1a0501', password: created.data.password });
    assert.equal(byRoll.status, 200);
    assert.equal(byRoll.data.user.id, sid);
    const badRoll = await new Client(base).post('/api/auth/student/login', { email: '21x1a0501', password: 'wrong-password' });
    assert.equal(badRoll.status, 401);

    // Duplicate email (case-insensitive) is rejected across roles.
    const dup = await fac.client.post('/api/faculty/students', { name: 'Dup', roll_number: '21X1A0599', email: '21x1a0501@college.edu', class_section: 'CSE-A' });
    assert.equal(dup.status, 409);
    const dupRoll = await fac.client.post('/api/faculty/students', { name: 'Dup', roll_number: '21X1A0501', email: 'other@college.edu', class_section: 'CSE-A' });
    assert.equal(dupRoll.status, 409);

    // Custom password
    const custom = await fac.client.post('/api/faculty/students', {
      name: 'Meera Nair', roll_number: '21X1A0502', email: '21x1a0502@college.edu', class_section: 'CSE-A', password: 'MyPass!234',
    });
    assert.equal(custom.status, 201);
    assert.equal(custom.data.password, 'MyPass!234');
    assert.equal(custom.data.password_generated, false);
    const shortPass = await fac.client.post('/api/faculty/students', {
      name: 'Short', roll_number: '21X1A0503', email: '21x1a0503@college.edu', class_section: 'CSE-A', password: 'abc',
    });
    assert.equal(shortPass.status, 400);

    // Password reset revokes sessions and the old password.
    const reset = await fac.client.post(`/api/faculty/students/${sid}/reset-password`);
    assert.equal(reset.status, 200);
    assert.match(reset.data.password, /^[A-Za-z]+-\d{4}$/);
    assert.equal((await sc.get('/api/student/dashboard')).status, 401);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: created.data.password })).status, 401);
    const sc2 = await loginStudent('21x1a0501@college.edu', reset.data.password);

    // Deactivate / reactivate
    const off = await fac.client.patch(`/api/faculty/students/${sid}`, { is_active: false });
    assert.equal(off.status, 200);
    assert.equal(off.data.student.is_active, false);
    assert.equal((await sc2.get('/api/student/dashboard')).status, 401);
    const blocked = await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: reset.data.password });
    assert.equal(blocked.status, 403);
    await fac.client.patch(`/api/faculty/students/${sid}`, { is_active: true });
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: '21x1a0501@college.edu', password: reset.data.password })).status, 200);

    // Edit name / section
    const edited = await fac.client.patch(`/api/faculty/students/${sid}`, { name: 'Ravi K.', class_section: 'CSE-B' });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.student.name, 'Ravi K.');
    assert.equal(edited.data.student.class_section, 'CSE-B');
  });

  test('a faculty member cannot touch another faculty member\'s students', async () => {
    const facA = await makeFaculty('Dr. A', 'a@college.edu');
    const facB = await makeFaculty('Dr. B', 'b@college.edu');
    const stu = await makeStudent(facA, { name: 'Ravi', roll: '21X1A0501', email: '21x1a0501@college.edu' });
    const sid = stu.record.id;

    assert.equal((await facB.client.patch(`/api/faculty/students/${sid}`, { name: 'Hacked' })).status, 404);
    assert.equal((await facB.client.post(`/api/faculty/students/${sid}/reset-password`)).status, 404);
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

  test('students only see exams for their own class/section and their own faculty', async () => {
    const facA = await makeFaculty('Dr. A', 'a@college.edu');
    const facB = await makeFaculty('Dr. B', 'b@college.edu');
    const stuA = await makeStudent(facA, { name: 'Ravi', roll: 'R1', email: 'r1@college.edu', section: 'CSE-A' });
    const stuOtherSection = await makeStudent(facA, { name: 'Sita', roll: 'R2', email: 'r2@college.edu', section: 'CSE-B' });
    const stuOtherFaculty = await makeStudent(facB, { name: 'Gita', roll: 'R3', email: 'r3@college.edu', section: 'CSE-A' });

    const detail = await makeExam(facA, { class_section: 'CSE-A' });
    await publish(facA, detail.exam.id);

    const cA = await loginStudent('r1@college.edu', stuA.password);
    const cB = await loginStudent('r2@college.edu', stuOtherSection.password);
    const cC = await loginStudent('r3@college.edu', stuOtherFaculty.password);

    assert.equal((await cA.get('/api/student/dashboard')).data.exams.length, 1);
    assert.equal((await cB.get('/api/student/dashboard')).data.exams.length, 0);
    assert.equal((await cC.get('/api/student/dashboard')).data.exams.length, 0);
    assert.equal((await cB.get(`/api/student/exams/${detail.exam.id}`)).status, 404);
    assert.equal((await cC.post(`/api/student/exams/${detail.exam.id}/start`)).status, 404);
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
    for (const t of ['admins', 'faculty', 'students', 'exams', 'exam_questions', 'exam_submissions', 'submission_answers', 'violation_log', 'sessions', 'meta']) {
      assert.ok(tables.includes(t), `expected table ${t} in the database`);
    }
    assert.ok(!tables.some((t) => /sqlite/i.test(t)));
  });
});
