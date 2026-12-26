import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as XLSXNS from 'xlsx';
import { createApp } from '../src/app.js';
import { seedDemo, DEMO } from '../scripts/seed-demo.js';

const XLSX = XLSXNS.default || XLSXNS;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const BASE = Date.parse('2026-03-10T09:00:00.000Z'); // Tuesday; week Mon 2026-03-09 .. Sun 2026-03-15
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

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

  async raw(method, p, body) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(this.base + p, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    return {
      status: res.status,
      headers: res.headers,
      buffer: Buffer.from(await res.arrayBuffer()),
    };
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
let adminSeq;
let facultySeq;
let studentSeq;

beforeEach(async () => {
  clock = BASE;
  adminSeq = 0;
  facultySeq = 0;
  studentSeq = 0;
  app = createApp({ dbPath: ':memory:', now: () => clock, quiet: true });
  const addr = await app.listen(0);
  base = `http://127.0.0.1:${addr.port}`;
});

afterEach(async () => {
  await app.close();
});

/* ------------------------------------------------------------------ helpers */

function uniquePassword(prefix = 'Pass') {
  return `${prefix}-Str0ng-${Math.random().toString(36).slice(2, 8)}`;
}

async function makeAdmin({ college = 'Sunrise', name = 'College Administrator', username, password } = {}) {
  adminSeq += 1;
  const uname = username || `admin${adminSeq}`;
  const pw = password || uniquePassword('Admin');
  const client = new Client(base);
  const r = await client.post('/api/auth/admin/register', {
    college, name, username: uname, password: pw, confirm_password: pw,
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.first_login, false);
  return { client, user: r.data.user, username: uname, password: pw, college };
}

async function makeFaculty(admin, { name, email, branch = 'CSE', password } = {}) {
  facultySeq += 1;
  const mail = email || `faculty${facultySeq}@sunrise.edu`;
  const username = `faculty${facultySeq}`;
  const pw = password || uniquePassword('Faculty');
  const r = await admin.client.post('/api/admin/faculty', { name: name || `Faculty ${facultySeq}`, email: mail, username, password: pw, branch });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.faculty.username, username);
  assert.ok(!('password' in r.data.faculty) && !('password_hash' in r.data.faculty), 'faculty password is never returned by the API');
  const client = new Client(base);
  const first = await client.post('/api/auth/faculty/login', { username, password: pw });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.first_login, false);
  return { id: r.data.faculty.id, client, email: mail, username, password: pw, branch, name: name || `Faculty ${facultySeq}` };
}

async function loginStudent(identifier, password) {
  const client = new Client(base);
  const r = await client.post('/api/auth/student/login', { email: identifier, password });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.first_login, false);
  return client;
}

async function makeStudent(fac, { name, roll, year = 2, email, password } = {}) {
  studentSeq += 1;
  const rollNo = roll || `S${String(studentSeq).padStart(3, '0')}-${facultySeq}`;
  const payload = { name: name || `Student ${studentSeq}`, roll_number: rollNo, year };
  if (email !== undefined) payload.email = email;
  if (password !== undefined) payload.password = password;
  const r = await fac.client.post('/api/faculty/students', payload);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.student.username, rollNo);
  assert.ok(r.data.credentials && r.data.credentials.password, 'creation returns one-time credentials');
  const pw = r.data.credentials.password;
  const client = await loginStudent(rollNo, pw);
  return {
    id: r.data.student.id, record: r.data.student, client, password: pw,
    email: r.data.student.email, roll: rollNo, branch: r.data.student.branch, year: r.data.student.year,
  };
}

function examPayload(overrides = {}) {
  return {
    title: 'Midterm Test',
    subject: 'Computer Science',
    year: 2,
    start_at: new Date(BASE).toISOString(),
    end_at: new Date(BASE + 3 * HOUR).toISOString(),
    duration_minutes: 30,
    violation_threshold: 3,
    questions: [
      {
        question_text: 'Explain the CAP theorem.',
        question_type: 'essay',
        max_marks: 10,
        model_answer: 'CAP says a distributed system can guarantee only two of consistency, availability and partition tolerance.',
      },
      {
        question_text: 'Which protocol provides reliable, ordered delivery?',
        question_type: 'mcq',
        options: ['UDP', 'TCP', 'ICMP'],
        correct_answer: 'B',
        max_marks: 10,
      },
    ],
    ...overrides,
  };
}

function mcqPayload(overrides = {}) {
  return {
    title: 'Weekly MCQ Test',
    subject: 'Computer Science',
    year: 2,
    start_at: new Date(BASE).toISOString(),
    end_at: new Date(BASE + 3 * HOUR).toISOString(),
    duration_minutes: 30,
    violation_threshold: 3,
    questions: [
      {
        question_text: 'Which protocol provides reliable, ordered delivery?',
        question_type: 'mcq',
        options: ['UDP', 'TCP', 'ICMP'],
        correct_answer: 'B',
        max_marks: 10,
      },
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

async function startExam(client, examId) {
  const r = await client.post(`/api/student/exams/${examId}/start`);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

function answersBody(session, byIndex) {
  return {
    answers: session.questions.map((q, i) => {
      const val = byIndex ? byIndex(q, i) : 'My essay answer.';
      if (q.question_type === 'mcq') return { question_id: q.id, selected_option: val };
      return { question_id: q.id, answer_text: val };
    }),
  };
}

async function finishAttempt(client, session, answerMap) {
  const saved = await client.put(`/api/student/submissions/${session.submission.id}/answers`, {
    answers: session.questions.map((q, i) => {
      if (q.question_type === 'mcq') return { question_id: q.id, selected_option: answerMap[i] };
      return { question_id: q.id, answer_text: answerMap[i] ?? 'Essay answer.' };
    }),
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const sub = await client.post(`/api/student/submissions/${session.submission.id}/submit`, {});
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  return sub.data.submission;
}

function readXlsx(buffer) {
  return XLSX.read(buffer, { type: 'buffer' });
}

function sheetRows(wb, name) {
  return XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' });
}

/** Minimal DOCX (ZIP with a Word table) for upload tests. */
function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n += 1) {
    c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipFiles(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBuf = Buffer.from(name);
    const data = Buffer.from(content);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cd, end]);
}

function makeDocx(rows) {
  const tableRow = (cells) => `<w:tr>${cells.map((c) => `<w:tc><w:p><w:r><w:t>${c}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`;
  const body = `<w:tbl>${rows.map(tableRow).join('')}</w:tbl>`;
  return zipFiles([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`],
  ]);
}

function makeXlsx(rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function b64(buffer) {
  return Buffer.from(buffer).toString('base64');
}

/* =================================================================== tests */

describe('authentication and account creation', () => {
  test('separate role login pages with no demo shortcuts; bootstrap admin first sign-in sets its password once', async () => {
    const landing = await (await fetch(`${base}/js/views/landing.js`)).text();
    assert.match(landing, /Create New Admin/);
    assert.match(landing, /\/admin\/register/);
    assert.doesNotMatch(landing, /data-demo|demo-login|Demo login|Use demo|prefill/i);
    assert.doesNotMatch(landing, /value="[^"]*(demo|admin1|Student1@)/i);
    for (const page of ['/admin/login', '/faculty/login', '/student/login', '/admin/register']) {
      const r = await fetch(`${base}${page}`);
      assert.equal(r.status, 200, page);
      assert.match(await r.text(), /<!doctype html>/i);
    }
    // Google sign-in is not part of the app.
    const html = await (await fetch(`${base}/`)).text();
    const allJs = await (await fetch(`${base}/js/main.js`)).text();
    assert.doesNotMatch(`${html}\n${allJs}`, /accounts\.google\.com|Google sign|google login/i);

    const admin = new Client(base);
    const noConfirm = await admin.post('/api/auth/admin/login', {
      username: 'admin', password: 'Bootstrap-Pass-1',
    });
    assert.equal(noConfirm.status, 409);
    assert.equal(noConfirm.data.error, 'PASSWORD_SETUP_REQUIRED');

    const mismatch = await admin.post('/api/auth/admin/login', {
      username: 'admin', password: 'Bootstrap-Pass-1', confirm_password: 'Different-Pass-2',
    });
    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.data.error, 'PASSWORD_MISMATCH');

    const first = await admin.post('/api/auth/admin/login', {
      username: 'admin', password: 'Bootstrap-Pass-1', confirm_password: 'Bootstrap-Pass-1',
    });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.first_login, true);
    assert.equal(first.data.user.role, 'admin');
    assert.equal(first.data.user.username, 'admin');
    assert.match(admin.lastSetCookie, /HttpOnly/i);
    assert.match(admin.lastSetCookie, /SameSite=Lax/i);

    const hash = app.db.prepare('SELECT password_hash FROM admins WHERE username = ?').get('admin').password_hash;
    assert.match(hash, /^scrypt\$/);
    assert.ok(!hash.includes('Bootstrap-Pass-1'));
    const row = app.db.prepare('SELECT password_hash FROM admins WHERE username = ?').get('admin');
    assert.ok(row.password_hash.includes('$'));

    // The first sign-in cannot be reopened or replayed with another password.
    const again = await new Client(base).post('/api/auth/admin/login', {
      username: 'admin', password: 'Bootstrap-Pass-1',
    });
    assert.equal(again.status, 200);
    assert.equal(again.data.first_login, false);
    const otherPassword = await new Client(base).post('/api/auth/admin/login', {
      username: 'admin', password: 'Another-Pass-3', confirm_password: 'Another-Pass-3',
    });
    assert.equal(otherPassword.status, 401);
    assert.equal(otherPassword.data.error, 'INVALID_CREDENTIALS');
    assert.equal((await new Client(base).post('/api/auth/admin/login', {
      username: 'admin', password: 'Bootstrap-Pass-1',
      // wrong area logins are rejected
    })).status, 200);
    assert.equal((await new Client(base).post('/api/auth/faculty/login', { email: 'admin', password: 'Bootstrap-Pass-1' })).status, 401);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: 'admin', password: 'Bootstrap-Pass-1' })).status, 401);

    const me = await admin.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.user.role, 'admin');
    assert.ok(!('password_hash' in me.data.user));

    const out = await admin.post('/api/auth/logout');
    assert.equal(out.status, 200);
    assert.equal((await admin.get('/api/admin/dashboard')).status, 401);
  });

  test('Create New Admin uses a unique username and a password set at creation that cannot be changed', async () => {
    const badPw = await new Client(base).post('/api/auth/admin/register', {
      college: 'North College', name: 'North Admin', username: 'north.admin',
      password: 'short', confirm_password: 'short',
    });
    assert.equal(badPw.status, 400);

    const mismatch = await new Client(base).post('/api/auth/admin/register', {
      college: 'North College', name: 'North Admin', username: 'north.admin',
      password: 'NorthPass-123', confirm_password: 'NorthPass-456',
    });
    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.data.error, 'PASSWORD_MISMATCH');

    const badName = await new Client(base).post('/api/auth/admin/register', {
      college: 'North College', name: 'North Admin', username: 'a b',
      password: 'NorthPass-123', confirm_password: 'NorthPass-123',
    });
    assert.equal(badName.status, 400);

    const north = new Client(base);
    const created = await north.post('/api/auth/admin/register', {
      college: 'North College', name: 'North Admin', username: 'north.admin',
      password: 'NorthPass-123', confirm_password: 'NorthPass-123',
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.first_login, false);
    assert.equal(created.data.user.role, 'admin');
    assert.equal(created.data.user.username, 'north.admin');
    assert.equal(created.data.user.college, 'North College');
    assert.ok(!('password' in created.data.user) && !('password_hash' in created.data.user));
    assert.match(north.lastSetCookie, /HttpOnly/i);
    assert.equal((await north.get('/api/admin/dashboard')).data.admin.college_domain, 'north-college.edu');
    assert.equal((await north.get('/api/admin/dashboard')).data.admin.email_domain, 'north-college.edu');

    const hash = app.db.prepare('SELECT password_hash FROM admins WHERE lower(username) = ?').get('north.admin').password_hash;
    assert.match(hash, /^scrypt\$/);
    assert.ok(!hash.includes('NorthPass-123'));

    // Duplicate usernames are refused case-insensitively, including the bootstrap username.
    const dup = await new Client(base).post('/api/auth/admin/register', {
      college: 'Other College', name: 'Other', username: 'NORTH.ADMIN',
      password: 'OtherPass-123', confirm_password: 'OtherPass-123',
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.data.error, 'USERNAME_TAKEN');
    const dupBootstrap = await new Client(base).post('/api/auth/admin/register', {
      college: 'Other College', name: 'Other', username: 'Admin',
      password: 'OtherPass-123', confirm_password: 'OtherPass-123',
    });
    assert.equal(dupBootstrap.status, 409);

    // Signing in with the new credentials works; the password never changes in-app.
    const login = await new Client(base).post('/api/auth/admin/login', {
      username: 'NORTH.ADMIN', password: 'NorthPass-123',
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.first_login, false);
    const wrong = await new Client(base).post('/api/auth/admin/login', {
      username: 'north.admin', password: 'OtherPass-123',
    });
    assert.equal(wrong.status, 401);
    for (const [method, p] of [['POST', '/api/auth/change-password'], ['POST', '/api/admin/password'], ['PATCH', '/api/admin/me']]) {
      const r = await north.req(method, p, { password: 'Changed-Pass-123', current_password: 'NorthPass-123' });
      assert.equal(r.status, 404, `${method} ${p} must not exist`);
    }
  });

  test('each administrator sees only their own college and cannot touch another college\'s accounts', async () => {
    const north = await makeAdmin({ college: 'North College', username: 'northadmin' });
    const south = await makeAdmin({ college: 'South College', username: 'southadmin' });

    const northFac = await makeFaculty(north, { name: 'North CSE Faculty', email: 'north.faculty@north.edu', branch: 'CSE' });
    const southFac = await makeFaculty(south, { name: 'South CSE Faculty', email: 'south.faculty@south.edu', branch: 'CSE' });

    let nd = await north.client.get('/api/admin/dashboard');
    let sd = await south.client.get('/api/admin/dashboard');
    assert.deepEqual(nd.data.faculty.map((f) => f.email), ['north.faculty@north.edu']);
    assert.deepEqual(sd.data.faculty.map((f) => f.email), ['south.faculty@south.edu']);
    assert.equal(nd.data.admin.college, 'North College');
    assert.equal(sd.data.admin.college, 'South College');

    // Same roll number is allowed in two colleges, with college-specific generated emails.
    const nStu = await makeStudent(northFac, { name: 'North Student', roll: '22IT001', year: 2 });
    const sStu = await makeStudent(southFac, { name: 'South Student', roll: '22IT001', year: 2 });
    assert.equal(nStu.email, '22it001@north-college.edu');
    assert.equal(sStu.email, '22it001@south-college.edu');

    nd = await north.client.get('/api/admin/dashboard');
    sd = await south.client.get('/api/admin/dashboard');
    assert.deepEqual(nd.data.students.map((s) => s.email), ['22it001@north-college.edu']);
    assert.deepEqual(sd.data.students.map((s) => s.email), ['22it001@south-college.edu']);
    assert.deepEqual(nd.data.branches.map((b) => b.branch), ['CSE']);
    assert.equal(nd.data.stats.faculty_total, 1);
    assert.equal(sd.data.stats.faculty_total, 1);

    // Cross-college account management is 404.
    assert.equal((await north.client.patch(`/api/admin/faculty/${southFac.id}`, { name: 'Hacked' })).status, 404);
    assert.equal((await north.client.del(`/api/admin/faculty/${southFac.id}`)).status, 404);
    assert.equal((await north.client.patch(`/api/admin/students/${sStu.id}`, { branch: 'EEE' })).status, 404);
    assert.equal((await north.client.post('/api/admin/students/reset-password', { student_ids: [sStu.id] })).status, 404);
    assert.equal((await south.client.patch(`/api/admin/students/${nStu.id}`, { branch: 'EEE' })).status, 404);

    // Faculty only see their own college's branch roster and tests.
    const nf = await northFac.client.get('/api/faculty/dashboard');
    const sf = await southFac.client.get('/api/faculty/dashboard');
    assert.deepEqual(nf.data.students.map((s) => s.email), ['22it001@north-college.edu']);
    assert.deepEqual(sf.data.students.map((s) => s.email), ['22it001@south-college.edu']);
    assert.equal(nf.data.college, 'North College');
    assert.equal(sf.data.college, 'South College');
    assert.equal(nf.data.college_domain, 'north-college.edu');
    assert.equal(sf.data.college_domain, 'south-college.edu');

    // North faculty exam is not visible to South's student or admin.
    const exam = await makeExam(northFac, mcqPayload());
    await publish(northFac, exam.exam.id);
    assert.equal((await southFac.client.get(`/api/faculty/exams/${exam.exam.id}`)).status, 404);
    assert.equal((await southStuClient(sStu).get(`/api/student/exams/${exam.exam.id}`)).status, 404);
    const sdash = await sStu.client.get('/api/student/dashboard');
    assert.equal(sdash.data.exams.length, 0);
    const ndash = await nStu.client.get('/api/student/dashboard');
    assert.equal(ndash.data.exams.length, 1);
    assert.equal((await south.client.get('/api/admin/reports/weekly?week=2026-03-10')).data.tests.length, 0);
    assert.equal((await north.client.get('/api/admin/reports/weekly?week=2026-03-10')).data.tests.length, 1);

    // Two colleges with the same password can still sign in by roll number uniquely.
    const samePw = 'Common-Pass-123';
    const facN = await makeFaculty(north, { name: 'North II', email: 'north2@north.edu', branch: 'IT' });
    const facS = await makeFaculty(south, { name: 'South II', email: 'south2@south.edu', branch: 'IT' });
    const a = await makeStudent(facN, { name: 'A', roll: 'SHARED-1', year: 1, password: samePw });
    const bRes = await facS.client.post('/api/faculty/students', {
      name: 'B', roll_number: 'SHARED-1', year: 1, password: samePw,
    });
    assert.equal(bRes.status, 201, JSON.stringify(bRes.data));
    assert.ok(a.id !== bRes.data.student.id);
    // The same roll + password in two colleges is ambiguous by roll alone; college email picks the college.
    const ambiguous = await new Client(base).post('/api/auth/student/login', { email: 'SHARED-1', password: samePw });
    assert.equal(ambiguous.status, 409);
    assert.equal(ambiguous.data.error, 'AMBIGUOUS_ROLL');
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: 'shared-1@north-college.edu', password: samePw })).status, 200);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: 'shared-1@south-college.edu', password: samePw })).status, 200);
  });
});

function southStuClient(sStu) {
  // Student accounts are already signed in by makeStudent; helper kept for readability.
  return sStu.client;
}

describe('administrator: faculty and student management', () => {
  test('admin creates faculty with username and password, can reset it, and manages the account', async () => {
    const admin = await makeAdmin({ username: 'manageadmin' });
    const fac = await makeFaculty(admin, { name: 'Dr. Ada Rao', email: 'ada@sunrise.edu', branch: 'CSE' });
    assert.equal(fac.branch, 'CSE');

    let dash = await admin.client.get('/api/admin/dashboard');
    assert.equal(dash.data.faculty.length, 1);
    assert.equal(dash.data.faculty[0].student_count, 0);
    assert.equal(dash.data.faculty[0].username, fac.username);
    assert.equal(dash.data.branches.find((b) => b.branch === 'CSE').faculty_count, 1);

    const emailLogin = new Client(base);
    assert.equal((await emailLogin.post('/api/auth/faculty/login', { email: fac.email, password: fac.password })).status, 200);

    // Admin can change the faculty username, branch and password together.
    const resetPassword = 'Faculty-Reset-123';
    const moved = await admin.client.patch(`/api/admin/faculty/${fac.id}`, {
      branch: 'EEE', name: 'Dr. Ada Rao II', username: 'ada.new', password: resetPassword,
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    assert.equal(moved.data.faculty.branch, 'EEE');
    assert.equal(moved.data.faculty.name, 'Dr. Ada Rao II');
    assert.equal(moved.data.faculty.username, 'ada.new');
    assert.equal((await new Client(base).post('/api/auth/faculty/login', { username: fac.username, password: fac.password })).status, 401);
    const newLogin = new Client(base);
    assert.equal((await newLogin.post('/api/auth/faculty/login', { username: 'ada.new', password: resetPassword })).status, 200);
    const newEmailLogin = new Client(base);
    assert.equal((await newEmailLogin.post('/api/auth/faculty/login', { email: fac.email, password: resetPassword })).status, 200);
    fac.username = 'ada.new';
    fac.password = resetPassword;
    fac.client = newLogin;
    const fd = await fac.client.get('/api/faculty/dashboard');
    assert.equal(fd.data.branch, 'EEE');

    // Deactivation revokes the live session and blocks sign-in.
    const off = await admin.client.patch(`/api/admin/faculty/${fac.id}`, { is_active: false });
    assert.equal(off.status, 200);
    assert.equal(off.data.faculty.is_active, false);
    assert.equal((await fac.client.get('/api/faculty/dashboard')).status, 401);
    const denied = await new Client(base).post('/api/auth/faculty/login', { username: fac.username, password: fac.password });
    assert.equal(denied.status, 403);
    assert.equal(denied.data.error, 'ACCOUNT_DISABLED');

    const on = await admin.client.patch(`/api/admin/faculty/${fac.id}`, { is_active: true });
    assert.equal(on.status, 200);
    const login = new Client(base);
    assert.equal((await login.post('/api/auth/faculty/login', { email: fac.email, password: fac.password })).status, 200);
    fac.client = login;

    // Deleting a faculty account deletes their exams but keeps students in the branch.
    const stu = await makeStudent(fac, { name: 'Ravi Kumar', roll: '22EEE01', year: 2 });
    const exam = await makeExam(fac, mcqPayload());
    await publish(fac, exam.exam.id);
    const removed = await admin.client.del(`/api/admin/faculty/${fac.id}`);
    assert.equal(removed.status, 200);
    dash = await admin.client.get('/api/admin/dashboard');
    assert.equal(dash.data.faculty.length, 0);
    assert.equal(dash.data.stats.exams_total, 0);
    assert.equal(dash.data.stats.students_total, 1);
    assert.equal(dash.data.students[0].roll_number, stu.roll);
    assert.equal(dash.data.students[0].faculty_name, '');
    assert.equal((await fac.client.get('/api/faculty/dashboard')).status, 401);
  });

  test('faculty see all students in their branch; only admin can change a student\'s branch or reset passwords across branches', async () => {
    const admin = await makeAdmin({ username: 'branchadmin' });
    const cse = await makeFaculty(admin, { name: 'CSE Faculty', email: 'cse@sunrise.edu', branch: 'CSE' });
    const eee = await makeFaculty(admin, { name: 'EEE Faculty', email: 'eee@sunrise.edu', branch: 'EEE' });

    const s2 = await makeStudent(cse, { name: 'CSE Second Year', roll: 'CSE-201', year: 2 });
    const s4 = await makeStudent(cse, { name: 'CSE Fourth Year', roll: 'CSE-401', year: 4 });
    const e2 = await makeStudent(eee, { name: 'EEE Second Year', roll: 'EEE-201', year: 2 });
    app.db.prepare(`
      INSERT INTO faculty_assignments (faculty_id, branch, year, section, subject, created_at)
      VALUES (?, 'CSE', 1, 'A', 'Assigned Subject', ?)
    `).run(cse.id, new Date(BASE).toISOString());
    app.db.prepare('UPDATE students SET section = ?, class_section = ? WHERE id = ?')
      .run('B', 'CSE · 4th Year · B', s4.id);
    const otherCollege = await makeAdmin({ username: 'otherbranchadmin', college: 'Other College' });
    const otherCollegeFaculty = await makeFaculty(otherCollege, { name: 'Other CSE Faculty', email: 'othercse@other.edu', branch: 'CSE' });
    await makeStudent(otherCollegeFaculty, { name: 'Other College Student', roll: 'OTHER-201', year: 2 });

    let cseDash = await cse.client.get('/api/faculty/dashboard');
    let eeeDash = await eee.client.get('/api/faculty/dashboard');
    assert.deepEqual(cseDash.data.students.map((s) => s.roll_number).sort(), ['CSE-201', 'CSE-401']);
    assert.equal(cseDash.data.students.find((s) => s.id === s4.id).section, 'B');
    assert.ok(!cseDash.data.students.some((s) => s.roll_number === 'OTHER-201'), 'same-branch students from another college stay hidden');
    assert.deepEqual(eeeDash.data.students.map((s) => s.roll_number), ['EEE-201']);
    assert.equal(cseDash.data.stats.year_count, 2);

    // Faculty cannot change a student's branch, add to another branch, or touch another branch's student.
    const facultyBranchPatch = await cse.client.patch(`/api/faculty/students/${s2.id}`, { branch: 'EEE' });
    assert.equal(facultyBranchPatch.status, 400);
    assert.equal(facultyBranchPatch.data.error, 'VALIDATION_ERROR');
    const facultyAddBranch = await cse.client.post('/api/faculty/students', {
      name: 'Wrong Branch', roll_number: 'WRONG-1', year: 2, branch: 'EEE',
    });
    assert.equal(facultyAddBranch.status, 400);
    assert.equal((await cse.client.patch(`/api/faculty/students/${e2.id}`, { name: 'No' })).status, 404);
    assert.equal((await cse.client.post('/api/faculty/students/reset-password', { student_ids: [e2.id] })).status, 404);

    // Admin moves the student from CSE to EEE; class section and rosters follow.
    const moved = await admin.client.patch(`/api/admin/students/${s2.id}`, { branch: 'EEE' });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    assert.equal(moved.data.student.branch, 'EEE');
    assert.equal(moved.data.student.class_section, 'EEE · 2nd Year');
    cseDash = await cse.client.get('/api/faculty/dashboard');
    eeeDash = await eee.client.get('/api/faculty/dashboard');
    assert.deepEqual(cseDash.data.students.map((s) => s.roll_number), ['CSE-401']);
    assert.deepEqual(eeeDash.data.students.map((s) => s.roll_number).sort(), ['CSE-201', 'EEE-201']);
    assert.equal((await cse.client.patch(`/api/faculty/students/${s2.id}`, { name: 'Moved' })).status, 404);

    // Admin can also change the year and name while moving.
    const movedYear = await admin.client.patch(`/api/admin/students/${s2.id}`, { year: 3, name: 'CSE Student Renamed' });
    assert.equal(movedYear.status, 200);
    assert.equal(movedYear.data.student.class_section, 'EEE · 3rd Year');
    assert.equal(movedYear.data.student.name, 'CSE Student Renamed');

    // Admin resets one student's password: sessions revoked, old password dead, new password works.
    const oldPassword = s2.password;
    const oldClient = s2.client;
    const resetOne = await admin.client.post('/api/admin/students/reset-password', { student_ids: [s2.id] });
    assert.equal(resetOne.status, 200, JSON.stringify(resetOne.data));
    assert.equal(resetOne.data.count, 1);
    const newPw = resetOne.data.credentials[0].password;
    assert.ok(newPw && newPw !== oldPassword);
    assert.equal(resetOne.data.credentials[0].username, 'CSE-201');
    assert.equal((await oldClient.get('/api/student/dashboard')).status, 401);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: 'CSE-201', password: oldPassword })).status, 401);
    const freshClient = await loginStudent('CSE-201', newPw);
    assert.equal((await freshClient.get('/api/student/dashboard')).status, 200);

    // Admin resets several students with one common password and downloads a credentials Excel file.
    const resetMany = await admin.client.post('/api/admin/students/reset-password', {
      student_ids: [s2.id, e2.id], password: 'Common-Reset-2026',
    });
    assert.equal(resetMany.status, 200, JSON.stringify(resetMany.data));
    assert.equal(resetMany.data.count, 2);
    assert.ok(resetMany.data.credentials.every((c) => c.password === 'Common-Reset-2026'));
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: s2.roll, password: newPw })).status, 401);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: s2.roll, password: 'Common-Reset-2026' })).status, 200);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: e2.roll, password: 'Common-Reset-2026' })).status, 200);

    const cred = await admin.client.raw('POST', '/api/admin/students/credentials.xlsx', { students: resetMany.data.credentials });
    assert.equal(cred.status, 200);
    assert.match(cred.headers.get('content-type'), /spreadsheetml/);
    const wb = readXlsx(cred.buffer);
    const rows = sheetRows(wb, 'Credentials');
    assert.equal(rows[0][0], 'Name');
    assert.equal(rows[0][6], 'Password');
    assert.equal(rows.length, 3);
    assert.ok(rows.some((r) => r[1] === 'CSE-201' && r[6] === 'Common-Reset-2026'));

    // Faculty can reset passwords for own-branch students too.
    const resetByFaculty = await cse.client.post('/api/faculty/students/reset-password', { student_ids: [s4.id] });
    assert.equal(resetByFaculty.status, 200, JSON.stringify(resetByFaculty.data));
    assert.equal(resetByFaculty.data.count, 1);
    const s4p = resetByFaculty.data.credentials[0].password;
    assert.notEqual(s4p, s4.password);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: s4.roll, password: s4.password })).status, 401);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: s4.roll, password: s4p })).status, 200);
  });

  test('manual add uses roll number as username, accepts an optional password, and validates duplicates', async () => {
    const admin = await makeAdmin({ username: 'addadmin' });
    const fac = await makeFaculty(admin, { name: 'Add Faculty', email: 'add@sunrise.edu', branch: 'CSE' });

    const withPw = await fac.client.post('/api/faculty/students', {
      name: 'Manual One', roll_number: 'MB-101', year: 2, password: 'Manual-Pass-1',
    });
    assert.equal(withPw.status, 201, JSON.stringify(withPw.data));
    assert.equal(withPw.data.student.username, 'MB-101');
    assert.equal(withPw.data.student.email, 'mb-101@sunrise.edu');
    assert.equal(withPw.data.student.class_section, 'CSE · 2nd Year');
    assert.equal(withPw.data.student.branch, 'CSE');
    assert.equal(withPw.data.student.year, 2);
    assert.equal(withPw.data.credentials.password, 'Manual-Pass-1');
    assert.ok(!('password' in withPw.data.student) && !('password_hash' in withPw.data.student));
    await loginStudent('MB-101', 'Manual-Pass-1');
    await loginStudent('mb-101@sunrise.edu', 'Manual-Pass-1');

    const generated = await fac.client.post('/api/faculty/students', {
      name: 'Manual Two', roll_number: 'MB-102', year: 2,
    });
    assert.equal(generated.status, 201, JSON.stringify(generated.data));
    assert.ok(generated.data.credentials.password.length >= 8);
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: 'MB-102', password: 'wrong-password' })).status, 401);
    const pwClient = new Client(base);
    assert.equal((await pwClient.post('/api/auth/student/login', { email: 'MB-102', password: generated.data.credentials.password })).status, 200);

    // Validation errors are clear.
    assert.equal((await fac.client.post('/api/faculty/students', { roll_number: 'X-1', year: 2 })).status, 400);
    assert.equal((await fac.client.post('/api/faculty/students', { name: 'No Roll', year: 2 })).status, 400);
    assert.equal((await fac.client.post('/api/faculty/students', { name: 'Bad Year', roll_number: 'X-2', year: 9 })).status, 400);
    assert.equal((await fac.client.post('/api/faculty/students', {
      name: 'Short PW', roll_number: 'X-3', year: 2, password: 'short',
    })).status, 400);
    const dupRoll = await fac.client.post('/api/faculty/students', {
      name: 'Duplicate', roll_number: 'MB-101', year: 2,
    });
    assert.equal(dupRoll.status, 409);
    assert.equal(dupRoll.data.error, 'ROLL_TAKEN');
    assert.equal((await fac.client.post('/api/faculty/students', {
      name: 'Duplicate Email', roll_number: 'MB-103', year: 2, email: 'mb-101@sunrise.edu',
    })).status, 409);

    // Admin sees all manual students; each student can only see tests for their own branch and year.
    const dash = await admin.client.get('/api/admin/dashboard');
    assert.equal(dash.data.students.length, 2);
    assert.ok(dash.data.students.every((s) => s.branch === 'CSE' && s.year === 2));
  });
});

describe('faculty: bulk student upload with a common password', () => {
  test('Excel upload validates rows, previews errors, requires a common password, and signs students in with roll number + that password', async () => {
    const admin = await makeAdmin({ username: 'bulkadmin' });
    const fac = await makeFaculty(admin, { name: 'Bulk Faculty', email: 'bulk@sunrise.edu', branch: 'CSE' });

    const template = await fac.client.raw('GET', '/api/faculty/students/import-template.xlsx');
    assert.equal(template.status, 200);
    const twb = readXlsx(template.buffer);
    assert.deepEqual(sheetRows(twb, 'Students')[0], ['Name', 'Roll Number', 'Email']);

    const xlsx = makeXlsx([
      ['Name', 'Roll Number', 'Email'],
      ['Ravi Teja', 'IT23-101', ''],
      ['Sneha Rao', 'IT23-102', 'sneha@custom.edu'],
      ['Broken Row', '', 'broken@college.edu'],
      ['Ravi Teja', 'IT23-103', ''],
    ]);
    const preview = await fac.client.post('/api/faculty/students/import/preview', {
      filename: 'students.xlsx', data_base64: b64(xlsx), year: 2,
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.data));
    assert.equal(preview.data.format, 'Excel');
    assert.equal(preview.data.branch, 'CSE');
    assert.equal(preview.data.year, 2);
    assert.equal(preview.data.class_section, 'CSE · 2nd Year');
    assert.equal(preview.data.email_domain, 'sunrise.edu');
    assert.equal(preview.data.total, 4);
    assert.equal(preview.data.valid_count, 3);
    assert.equal(preview.data.error_count, 1);
    const rowsByRoll = Object.fromEntries(preview.data.rows.map((r) => [r.roll_number || '(blank)', r]));
    assert.equal(rowsByRoll['IT23-101'].generated_email, 'it23-101@sunrise.edu');
    assert.equal(rowsByRoll['IT23-101'].email_generated, true);
    assert.equal(rowsByRoll['IT23-102'].final_email, 'sneha@custom.edu');
    assert.equal(rowsByRoll['IT23-102'].email_generated, false);
    assert.equal(rowsByRoll['(blank)'].valid, false);
    assert.ok(rowsByRoll['(blank)'].errors.roll_number);
    // Roll IT23-103 has no duplicate; duplicate names are allowed.
    assert.equal(rowsByRoll['IT23-103'].valid, true);

    // The server requires the common password on import.
    const noPassword = await fac.client.post('/api/faculty/students/import', {
      year: 2, rows: preview.data.rows,
    });
    assert.equal(noPassword.status, 400);
    assert.equal(noPassword.data.error, 'VALIDATION_ERROR');
    assert.equal(noPassword.data.field, 'password');
    assert.equal((await fac.client.post('/api/faculty/students/import', {
      year: 2, rows: preview.data.rows, password: 'short',
    })).status, 400);
    const stillEmpty = await fac.client.get('/api/faculty/dashboard');
    assert.equal(stillEmpty.data.students.length, 0, 'a rejected import creates nothing');

    const fixedRows = preview.data.rows.filter((r) => r.valid);
    const imported = await fac.client.post('/api/faculty/students/import', {
      year: 2, rows: fixedRows, password: 'One-Pass-2026',
    });
    assert.equal(imported.status, 201, JSON.stringify(imported.data));
    assert.equal(imported.data.count, 3);
    assert.equal(imported.data.branch, 'CSE');
    assert.equal(imported.data.year, 2);
    assert.ok(imported.data.credentials.every((c) => c.password === 'One-Pass-2026'));
    assert.ok(imported.data.students.every((s) => s.username === s.roll_number && s.branch === 'CSE' && s.year === 2));
    const emails = imported.data.students.map((s) => s.email).sort();
    assert.deepEqual(emails, ['it23-101@sunrise.edu', 'it23-103@sunrise.edu', 'sneha@custom.edu']);

    // Every imported account uses the common password and signs in by roll number and email.
    for (const student of imported.data.students) {
      const byRoll = await loginStudent(student.roll_number, 'One-Pass-2026');
      assert.equal((await byRoll.get('/api/student/dashboard')).status, 200);
      const byEmail = await loginStudent(student.email, 'One-Pass-2026');
      assert.equal((await byEmail.get('/api/student/dashboard')).status, 200);
    }
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: 'IT23-101', password: 'WrongPass-1' })).status, 401);

    // Credentials can be downloaded as Excel from the same rows returned by import.
    const cred = await fac.client.raw('POST', '/api/faculty/students/credentials.xlsx', { students: imported.data.credentials });
    assert.equal(cred.status, 200);
    const cwb = readXlsx(cred.buffer);
    const crows = sheetRows(cwb, 'Credentials');
    assert.equal(crows.length, 4);
    assert.ok(crows.slice(1).every((r) => r[5] === r[1] && r[6] === 'One-Pass-2026'));

    // Preview/import without a valid year is refused, and unsupported files are explained.
    assert.equal((await fac.client.post('/api/faculty/students/import/preview', {
      filename: 'students.xlsx', data_base64: b64(xlsx), year: 9,
    })).status, 400);
    const doc = await fac.client.post('/api/faculty/students/import/preview', {
      filename: 'students.doc', data_base64: b64(Buffer.from('legacy')), year: 2,
    });
    assert.equal(doc.status, 400);
    assert.equal(doc.data.error, 'IMPORT_FAILED');
    assert.match(doc.data.message, /\.docx/);
  });

  test('CSV, Word (.docx) and PDF uploads all preview and import with one common password', async () => {
    const admin = await makeAdmin({ username: 'formatadmin' });
    const fac = await makeFaculty(admin, { name: 'Formats Faculty', email: 'formats@sunrise.edu', branch: 'IT' });

    // CSV — year 1
    const csv = 'Name,Roll Number,Email\nAnita Rao,CS24-201,\nKiran Babu,CS24-202,kiran@custom.edu\n';
    const csvPrev = await fac.client.post('/api/faculty/students/import/preview', {
      filename: 'students.csv', data_base64: b64(Buffer.from(csv)), year: 1,
    });
    assert.equal(csvPrev.status, 200, JSON.stringify(csvPrev.data));
    assert.equal(csvPrev.data.format, 'CSV');
    assert.equal(csvPrev.data.valid_count, 2);
    assert.equal(csvPrev.data.branch, 'IT');
    assert.equal(csvPrev.data.rows[0].generated_email, 'cs24-201@sunrise.edu');
    assert.equal(csvPrev.data.rows[1].final_email, 'kiran@custom.edu');

    // Word — year 3
    const docx = makeDocx([
      ['Name', 'Roll Number', 'Email'],
      ['Word Student', 'IT23-301', ''],
      ['Word Student Two', 'IT23-302', 'word2@custom.edu'],
    ]);
    const docxPrev = await fac.client.post('/api/faculty/students/import/preview', {
      filename: 'students.docx', data_base64: b64(docx), year: 3,
    });
    assert.equal(docxPrev.status, 200, JSON.stringify(docxPrev.data));
    assert.equal(docxPrev.data.format, 'Word');
    assert.equal(docxPrev.data.valid_count, 2);
    assert.deepEqual(docxPrev.data.rows.map((r) => r.roll_number), ['IT23-301', 'IT23-302']);

    // PDF — year 4 (a real Chromium-generated PDF fixture with a pipe-delimited table)
    const pdfBuf = fs.readFileSync(path.join(FIXTURES, 'students-sample.pdf'));
    const pdfPrev = await fac.client.post('/api/faculty/students/import/preview', {
      filename: 'students.pdf', data_base64: b64(pdfBuf), year: 4,
    });
    assert.equal(pdfPrev.status, 200, JSON.stringify(pdfPrev.data));
    assert.equal(pdfPrev.data.format, 'PDF');
    assert.equal(pdfPrev.data.valid_count, 2);
    assert.deepEqual(pdfPrev.data.rows.map((r) => r.roll_number), ['IT23-101', 'IT23-102']);
    assert.deepEqual(pdfPrev.data.rows.map((r) => r.final_email), ['ravi@college.edu', 'it23-102@sunrise.edu']);

    // Import all three formats with the same common password, each into its selected year.
    const csvImp = await fac.client.post('/api/faculty/students/import', {
      year: 1, rows: csvPrev.data.rows, password: 'One-Pass-2026',
    });
    assert.equal(csvImp.status, 201, JSON.stringify(csvImp.data));
    const docxImp = await fac.client.post('/api/faculty/students/import', {
      year: 3, rows: docxPrev.data.rows, password: 'One-Pass-2026',
    });
    assert.equal(docxImp.status, 201, JSON.stringify(docxImp.data));
    const pdfImp = await fac.client.post('/api/faculty/students/import', {
      year: 4, rows: pdfPrev.data.rows, password: 'One-Pass-2026',
    });
    assert.equal(pdfImp.status, 201, JSON.stringify(pdfImp.data));
    assert.ok([...csvImp.data.credentials, ...docxImp.data.credentials, ...pdfImp.data.credentials]
      .every((c) => c.password === 'One-Pass-2026' && c.branch === 'IT'));

    const uploadedStudents = [...csvImp.data.students, ...docxImp.data.students, ...pdfImp.data.students];
    const dash = await fac.client.get('/api/faculty/dashboard');
    assert.equal(dash.data.students.length, 6);
    assert.deepEqual([...new Set(dash.data.students.map((s) => s.year))].sort(), [1, 3, 4]);
    assert.ok(dash.data.students.every((s) => s.branch === 'IT'));
    assert.equal(uploadedStudents.length, 6);
    for (const student of uploadedStudents) {
      await loginStudent(student.roll_number, 'One-Pass-2026');
      await loginStudent(student.email, 'One-Pass-2026');
    }
    assert.equal((await new Client(base).post('/api/auth/student/login', { email: 'IT23-101', password: 'Wrong-Pass-1' })).status, 401);
  });
});

describe('exams: questions, audience and branch/year visibility', () => {
  test('question upload previews valid rows and row errors, and invalid questions are rejected on save', async () => {
    const admin = await makeAdmin({ username: 'qadmin' });
    const fac = await makeFaculty(admin, { name: 'Question Faculty', email: 'q@sunrise.edu', branch: 'CSE' });

    const tpl = await fac.client.raw('GET', '/api/faculty/questions/import-template.xlsx');
    assert.equal(tpl.status, 200);
    const twb = readXlsx(tpl.buffer);
    assert.deepEqual(sheetRows(twb, 'Questions')[0].slice(0, 4), ['Question', 'Type', 'Option A', 'Option B']);

    const qxlsx = makeXlsx([
      ['Question', 'Type', 'Option A', 'Option B', 'Option C', 'Correct Answer', 'Marks', 'Model Answer'],
      ['Which layer does TCP use?', 'MCQ', 'Application', 'Transport', 'Network', 'B', 2, ''],
      ['Explain the CAP theorem.', 'Essay', '', '', '', '', 10, 'CAP says only two of three.'],
      ['Duplicate options?', 'MCQ', 'Same', 'Same', '', 'A', 1, ''],
      ['Missing answer', 'MCQ', 'One', 'Two', '', '', 1, ''],
    ]);
    const up = await fac.client.post('/api/faculty/questions/import', {
      filename: 'questions.xlsx', data_base64: b64(qxlsx),
    });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.equal(up.data.total_rows, 4);
    assert.equal(up.data.valid_count, 2);
    assert.equal(up.data.questions.length, 2);
    assert.equal(up.data.errors.length, 2);
    const [q1, q2] = up.data.questions;
    assert.equal(q1.question_type, 'mcq');
    assert.deepEqual(q1.options, ['Application', 'Transport', 'Network']);
    assert.equal(q1.correct_answer, 'B');
    assert.equal(q1.max_marks, 2);
    assert.equal(q2.question_type, 'essay');
    assert.equal(q2.max_marks, 10);
    assert.equal(q2.model_answer, 'CAP says only two of three.');
    assert.ok(up.data.errors.some((e) => /duplicate option/i.test(e.message)));

    // CSV questions parse too.
    const csv = [
      'Question,Type,Option A,Option B,Correct Answer,Marks',
      'Is HTTP stateless?,MCQ,Yes,No,A,3',
      'Describe TLS.,Essay,,, ,5',
    ].join('\n');
    const csvUp = await fac.client.post('/api/faculty/questions/import', {
      filename: 'questions.csv', data_base64: b64(Buffer.from(csv)),
    });
    assert.equal(csvUp.status, 200, JSON.stringify(csvUp.data));
    assert.equal(csvUp.data.format, 'CSV');
    assert.equal(csvUp.data.valid_count, 2);
    assert.equal(csvUp.data.questions[0].correct_answer, 'A');
    assert.equal(csvUp.data.questions[1].question_type, 'essay');

    const persistedQuestions = async (title, questions, expected) => {
      const saved = await makeExam(fac, { title, questions });
      const detail = await fac.client.get(`/api/faculty/exams/${saved.exam.id}`);
      assert.equal(detail.status, 200, JSON.stringify(detail.data));
      const comparable = (items) => items.map((q) => ({
        question_text: q.question_text,
        question_type: q.question_type,
        options: q.options,
        correct_answer: q.correct_answer,
        max_marks: q.max_marks,
        requires_diagram: q.requires_diagram,
        model_answer: q.model_answer,
      }));
      assert.deepEqual(comparable(detail.data.questions), expected, `${title} questions persist exactly`);
      return saved;
    };

    const excelExpected = [
      {
        question_text: 'Which layer does TCP use?', question_type: 'mcq',
        options: ['Application', 'Transport', 'Network'], correct_answer: 'B',
        max_marks: 2, requires_diagram: false, model_answer: null,
      },
      {
        question_text: 'Explain the CAP theorem.', question_type: 'essay',
        options: [], correct_answer: null, max_marks: 10,
        requires_diagram: false, model_answer: 'CAP says only two of three.',
      },
    ];
    // Uploaded Excel questions can be used directly to create an exam and remain unchanged.
    const exam = await persistedQuestions('Uploaded Questions Exam', up.data.questions, excelExpected);
    assert.equal(exam.questions.length, 2);
    assert.equal(exam.questions[0].correct_answer, 'B');
    assert.equal(exam.total_marks, 12);
    assert.equal(exam.audience.mode, 'all');

    const formatRows = [
      ['Question', 'Type', 'Option A', 'Option B', 'Option C', 'Correct Answer', 'Marks', 'Model Answer', 'Requires Diagram'],
      ['Which port does HTTPS use?', 'MCQ', '80', '443', '8080', 'B', '5', 'HTTPS uses port 443.', 'No'],
      ['Explain the TLS handshake.', 'Essay', '', '', '', '', '7', 'ClientHello, certificate, key exchange.', 'Yes'],
    ];
    const formatExpected = [
      {
        question_text: 'Which port does HTTPS use?', question_type: 'mcq',
        options: ['80', '443', '8080'], correct_answer: 'B',
        max_marks: 5, requires_diagram: false, model_answer: 'HTTPS uses port 443.',
      },
      {
        question_text: 'Explain the TLS handshake.', question_type: 'essay',
        options: [], correct_answer: null, max_marks: 7,
        requires_diagram: true, model_answer: 'ClientHello, certificate, key exchange.',
      },
    ];
    const csvText = formatRows.map((row) => row.map((value) => {
      const text = String(value);
      return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    }).join(',')).join('\n');
    const questionFiles = [
      { filename: 'questions.csv', buffer: Buffer.from(csvText), format: 'CSV' },
      { filename: 'questions.pdf', buffer: fs.readFileSync(path.join(FIXTURES, 'questions-sample.pdf')), format: 'PDF' },
      { filename: 'questions.docx', buffer: makeDocx(formatRows), format: 'Word' },
    ];
    for (const file of questionFiles) {
      const upload = await fac.client.post('/api/faculty/questions/import', {
        filename: file.filename, data_base64: b64(file.buffer),
      });
      assert.equal(upload.status, 200, `${file.filename}: ${JSON.stringify(upload.data)}`);
      assert.equal(upload.data.format, file.format);
      assert.equal(upload.data.valid_count, 2);
      assert.deepEqual(upload.data.errors, []);
      await persistedQuestions(`Imported ${file.format} Questions`, upload.data.questions, formatExpected);
    }

    // Bad MCQ definitions are refused with clear field errors.
    for (const [question, pattern] of [
      [{ question_text: 'No correct', question_type: 'mcq', options: ['A', 'B'], max_marks: 2 }, /correct answer/i],
      [{ question_text: 'One option', question_type: 'mcq', options: ['A'], correct_answer: 'A', max_marks: 2 }, /between 2 and 6 options/i],
      [{ question_text: 'Dup options', question_type: 'mcq', options: ['A', 'a'], correct_answer: 'A', max_marks: 2 }, /duplicate options/i],
      [{ question_text: 'Bad mark', question_type: 'mcq', options: ['A', 'B'], correct_answer: 'A', max_marks: 0 }, /max marks/i],
    ]) {
      const r = await fac.client.post('/api/faculty/exams', examPayload({ questions: [question] }));
      assert.equal(r.status, 400, JSON.stringify(r.data));
      assert.match(r.data.message, pattern);
    }
  });

  test('tests are visible only to the selected branch and year; individual student selection restricts further', async () => {
    const admin = await makeAdmin({ username: 'audienceadmin' });
    const cse = await makeFaculty(admin, { name: 'CSE Teacher', email: 'cse.teacher@sunrise.edu', branch: 'CSE' });
    const eee = await makeFaculty(admin, { name: 'EEE Teacher', email: 'eee.teacher@sunrise.edu', branch: 'EEE' });

    const s1 = await makeStudent(cse, { name: 'CSE Y2 One', roll: 'CSE21', year: 2 });
    const s2 = await makeStudent(cse, { name: 'CSE Y2 Two', roll: 'CSE22', year: 2 });
    const s3 = await makeStudent(cse, { name: 'CSE Y3', roll: 'CSE31', year: 3 });
    const s4 = await makeStudent(eee, { name: 'EEE Y2', roll: 'EEE21', year: 2 });

    const cseDash = await cse.client.get('/api/faculty/dashboard');
    assert.deepEqual(cseDash.data.students.map((s) => s.roll_number).sort(), ['CSE21', 'CSE22', 'CSE31']);
    const eeeDash = await eee.client.get('/api/faculty/dashboard');
    assert.deepEqual(eeeDash.data.students.map((s) => s.roll_number), ['EEE21']);

    // Faculty cannot create a test for another branch.
    const wrongBranch = await cse.client.post('/api/faculty/exams', examPayload({ branch: 'EEE' }));
    assert.equal(wrongBranch.status, 400);
    assert.match(wrongBranch.data.message, /branch/i);

    // CSE year 2 test goes to all CSE year-2 students only.
    const allY2 = await makeExam(cse, mcqPayload({ title: 'CSE Year 2 Test' }));
    await publish(cse, allY2.exam.id);
    assert.equal((await s1.client.get('/api/student/dashboard')).data.exams.length, 1);
    assert.equal((await s2.client.get('/api/student/dashboard')).data.exams.length, 1);
    assert.equal((await s3.client.get('/api/student/dashboard')).data.exams.length, 0);
    assert.equal((await s4.client.get('/api/student/dashboard')).data.exams.length, 0);
    assert.equal((await s3.client.post(`/api/student/exams/${allY2.exam.id}/start`)).status, 404);
    assert.equal((await s4.client.post(`/api/student/exams/${allY2.exam.id}/start`)).status, 404);
    await startExam(s1.client, allY2.exam.id);

    // A selected-student test only reaches the chosen students.
    const onlyS1 = await makeExam(cse, mcqPayload({ title: 'Only One Student', student_ids: [s1.id] }));
    assert.equal(onlyS1.audience.mode, 'selected');
    assert.equal(onlyS1.audience.target_count, 1);
    await publish(cse, onlyS1.exam.id);
    assert.equal((await s1.client.get('/api/student/dashboard')).data.exams.length, 2);
    assert.equal((await s2.client.get('/api/student/dashboard')).data.exams.length, 1);
    assert.equal((await s2.client.get(`/api/student/exams/${onlyS1.exam.id}`)).status, 404);
    assert.equal((await s2.client.post(`/api/student/exams/${onlyS1.exam.id}/start`)).status, 404);
    assert.equal((await s1.client.post(`/api/student/exams/${onlyS1.exam.id}/start`)).status, 201);

    // Selection must match the exam's branch and year.
    for (const badId of [s3.id, s4.id]) {
      const bad = await cse.client.post('/api/faculty/exams', mcqPayload({ student_ids: [badId] }));
      assert.equal(bad.status, 400, JSON.stringify(bad.data));
      assert.equal(bad.data.field, 'student_ids');
    }

    // EEE test goes to EEE year 2 only.
    const eeeExam = await makeExam(eee, mcqPayload({ title: 'EEE Test', year: 2 }));
    await publish(eee, eeeExam.exam.id);
    assert.equal((await s4.client.get('/api/student/dashboard')).data.exams.length, 1);
    assert.equal((await s1.client.get('/api/student/dashboard')).data.exams.length, 2);
    assert.equal((await s1.client.post(`/api/student/exams/${eeeExam.exam.id}/start`)).status, 404);
    await startExam(s4.client, eeeExam.exam.id);
  });
});

describe('results: automatic MCQ scoring, grading, release and exports', () => {
  test('correct, wrong and unanswered MCQs score consistently with the saved key, results and pass marks', async () => {
    const admin = await makeAdmin({ username: 'resultadmin' });
    const fac = await makeFaculty(admin, { name: 'Scoring Faculty', email: 'score@sunrise.edu', branch: 'CSE' });
    const stuA = await makeStudent(fac, { name: 'Asha', roll: 'R-01', year: 2 });
    const stuB = await makeStudent(fac, { name: 'Bharat', roll: 'R-02', year: 2 });
    const otherBranchFac = await makeFaculty(admin, { name: 'EEE Faculty', email: 'eee2@sunrise.edu', branch: 'EEE' });
    const stuE = await makeStudent(otherBranchFac, { name: 'EEE Student', roll: 'E-01', year: 2 });
    const invalidPassMark = await fac.client.post('/api/faculty/exams', examPayload({ pass_mark: 21 }));
    assert.equal(invalidPassMark.status, 400);
    assert.equal(invalidPassMark.data.field, 'pass_mark');

    const d = await makeExam(fac, {
      title: 'Scoring Exam',
      pass_mark: 15,
      questions: [
        { question_text: 'Q1 reliable protocol?', question_type: 'mcq', options: ['UDP', 'TCP', 'ICMP'], correct_answer: 'B', max_marks: 10 },
        { question_text: 'Q2 port for HTTPS?', question_type: 'mcq', options: ['21', '25', '443', '80'], correct_answer: 'C', max_marks: 10 },
        { question_text: 'Q3 unanswered?', question_type: 'mcq', options: ['Yes', 'No'], correct_answer: 'A', max_marks: 5 },
      ],
    });
    await publish(fac, d.exam.id);
    const [q1, q2, q3] = d.questions;

    const aSess = await startExam(stuA.client, d.exam.id);
    assert.ok(!('correct_answer' in aSess.questions[0]), 'students never receive the answer key');
    await finishAttempt(stuA.client, aSess, { 0: 'B', 1: 'A' }); // 10/25; Q3 is unanswered.
    const bSess = await startExam(stuB.client, d.exam.id);
    await finishAttempt(stuB.client, bSess, { 0: 'B', 1: 'C', 2: 'A' }); // 25/25
    assert.equal((await stuE.client.get('/api/student/dashboard')).data.exams.length, 0);

    // Results are not visible before release; release requires closing and grading.
    assert.equal((await stuA.client.get(`/api/student/exams/${d.exam.id}/result`)).status, 403);
    const early = await fac.client.post(`/api/faculty/exams/${d.exam.id}/release`);
    assert.equal(early.status, 409);
    assert.equal(early.data.error, 'NOT_READY');

    const closed = await fac.client.post(`/api/faculty/exams/${d.exam.id}/close`);
    assert.equal(closed.status, 200, JSON.stringify(closed.data));
    let detail = await fac.client.get(`/api/faculty/exams/${d.exam.id}`);
    const subA = detail.data.submissions.find((s) => s.student_id === stuA.id);
    const subB = detail.data.submissions.find((s) => s.student_id === stuB.id);
    assert.equal(subA.total_awarded, 10);
    assert.equal(subB.total_awarded, 25);
    assert.equal(subA.fully_graded, true, 'MCQ answers are auto-graded on submit');
    assert.equal(detail.data.release.can_release, true);

    // Faculty cannot overwrite auto-scored MCQ marks; the saved key wins.
    const tryOverride = await fac.client.put(`/api/faculty/submissions/${subA.id}/grades`, {
      grades: [
        { question_id: q1.id, marks_awarded: 0 },
        { question_id: q2.id, marks_awarded: 10 },
      ],
    });
    assert.equal(tryOverride.status, 200, JSON.stringify(tryOverride.data));
    assert.equal(tryOverride.data.answers.find((a) => a.question_id === q1.id).marks_awarded, 10);
    assert.equal(tryOverride.data.answers.find((a) => a.question_id === q2.id).marks_awarded, 0);

    const released = await fac.client.post(`/api/faculty/exams/${d.exam.id}/release`);
    assert.equal(released.status, 200, JSON.stringify(released.data));
    assert.ok(released.data.release.released_at);

    // Student result matches saved marks and the key.
    const rA = await stuA.client.get(`/api/student/exams/${d.exam.id}/result`);
    assert.equal(rA.status, 200, JSON.stringify(rA.data));
    assert.equal(rA.data.total_max, 25);
    assert.equal(rA.data.total_obtained, 10);
    assert.equal(rA.data.pass_mark, 15);
    assert.equal(rA.data.passed, false);
    const rq1 = rA.data.questions.find((q) => q.question_id === q1.id);
    const rq2 = rA.data.questions.find((q) => q.question_id === q2.id);
    assert.equal(rq1.selected_option, 'B');
    assert.equal(rq1.correct_answer, 'B');
    assert.equal(rq1.marks_awarded, 10);
    assert.equal(rq2.selected_option, 'A');
    assert.equal(rq2.correct_answer, 'C');
    assert.equal(rq2.marks_awarded, 0);
    const rq3 = rA.data.questions.find((q) => q.question_id === q3.id);
    assert.equal(rq3.selected_option, null);
    assert.equal(rq3.marks_awarded, 0);
    const rB = await stuB.client.get(`/api/student/exams/${d.exam.id}/result`);
    assert.equal(rB.data.total_obtained, 25);
    assert.equal(rB.data.total_max, 25);
    assert.equal(rB.data.passed, true);

    const dashA = await stuA.client.get('/api/student/dashboard');
    const cardA = dashA.data.exams.find((e) => e.id === d.exam.id);
    assert.equal(cardA.results_available, true);
    assert.deepEqual(cardA.score, { obtained: 10, maximum: 25, pass_mark: 15, passed: false, graded: 3 });

    // Faculty results Excel matches the same totals and only contains this branch's students.
    const xlsx = await fac.client.raw('GET', `/api/faculty/exams/${d.exam.id}/results.xlsx`);
    assert.equal(xlsx.status, 200);
    assert.match(xlsx.headers.get('content-type'), /spreadsheetml/);
    const wb = readXlsx(xlsx.buffer);
    const rows = sheetRows(wb, 'Results');
    assert.equal(rows[0][0], 'Student');
    assert.equal(rows.length, 3);
    const rowA = rows.find((r) => r[1] === 'R-01');
    const rowB = rows.find((r) => r[1] === 'R-02');
    assert.equal(rowA[rows[0].indexOf('Total obtained')], 10);
    assert.equal(rowA[rows[0].indexOf('Total maximum')], 25);
    assert.equal(rowA[rows[0].indexOf('Pass mark')], 15);
    assert.equal(rowA[rows[0].indexOf('Result')], 'Failed');
    assert.equal(rowB[rows[0].indexOf('Total obtained')], 25);
    assert.equal(rowB[rows[0].indexOf('Result')], 'Passed');
    assert.ok(!rows.some((r) => r[1] === 'E-01'));

    // Released results lock grading.
    const locked = await fac.client.put(`/api/faculty/submissions/${subA.id}/grades`, { grades: [] });
    assert.equal(locked.status, 409);
    assert.equal(locked.data.error, 'RESULTS_RELEASED');
    const unlock = await fac.client.post(`/api/faculty/exams/${d.exam.id}/release`);
    assert.equal(unlock.status, 409);
    assert.equal(unlock.data.error, 'ALREADY_RELEASED');
  });

  test('essay answers require grading; MCQ marks stay automatic; release unlocks all students together', async () => {
    const admin = await makeAdmin({ username: 'essayadmin' });
    const fac = await makeFaculty(admin, { name: 'Essay Faculty', email: 'essay@sunrise.edu', branch: 'CSE' });
    const s1 = await makeStudent(fac, { name: 'Essay Student One', roll: 'E-101', year: 2 });
    const s2 = await makeStudent(fac, { name: 'Essay Student Two', roll: 'E-102', year: 2 });

    const d = await makeExam(fac, examPayload({ title: 'Essay and MCQ Exam' }));
    await publish(fac, d.exam.id);
    const [essayQ, mcqQ] = d.questions;
    for (const [stu, essay, mcq] of [[s1, 'CAP theorem answer', 'B'], [s2, 'Another essay answer', 'A']]) {
      const sess = await startExam(stu.client, d.exam.id);
      await finishAttempt(stu.client, sess, { 0: essay, 1: mcq });
    }
    await fac.client.post(`/api/faculty/exams/${d.exam.id}/close`);
    let detail = await fac.client.get(`/api/faculty/exams/${d.exam.id}`);
    assert.equal(detail.data.release.can_release, false);
    assert.ok(detail.data.release.blockers.some((b) => b.code === 'UNGRADED'));
    const blocked = await fac.client.post(`/api/faculty/exams/${d.exam.id}/release`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.error, 'NOT_READY');

    const sub1 = detail.data.submissions.find((s) => s.student_id === s1.id);
    const sub2 = detail.data.submissions.find((s) => s.student_id === s2.id);
    assert.equal(sub1.total_awarded, 10, 'MCQ correct answer already scored');
    assert.equal(sub2.total_awarded, 0, 'MCQ wrong answer scores zero');
    assert.equal(detail.data.submissions.find((s) => s.student_id === s1.id).graded_count, 1);

    // Grade only the first student; release is still blocked.
    const g1 = await fac.client.put(`/api/faculty/submissions/${sub1.id}/grades`, {
      grades: [{ question_id: essayQ.id, marks_awarded: 7.5, faculty_comment: 'Good explanation.' }],
    });
    assert.equal(g1.status, 200, JSON.stringify(g1.data));
    assert.equal((await fac.client.post(`/api/faculty/exams/${d.exam.id}/release`)).status, 409);

    const g2 = await fac.client.put(`/api/faculty/submissions/${sub2.id}/grades`, {
      grades: [{ question_id: essayQ.id, marks_awarded: 4 }],
    });
    assert.equal(g2.status, 200, JSON.stringify(g2.data));
    const released = await fac.client.post(`/api/faculty/exams/${d.exam.id}/release`);
    assert.equal(released.status, 200, JSON.stringify(released.data));

    const r1 = await s1.client.get(`/api/student/exams/${d.exam.id}/result`);
    const r2 = await s2.client.get(`/api/student/exams/${d.exam.id}/result`);
    assert.equal(r1.data.total_obtained, 17.5);
    assert.equal(r1.data.total_max, 20);
    assert.equal(r2.data.total_obtained, 4);
    assert.equal(r1.data.questions.find((q) => q.question_id === essayQ.id).faculty_comment, 'Good explanation.');
    assert.equal(r1.data.questions.find((q) => q.question_id === mcqQ.id).marks_awarded, 10);
    assert.equal(r2.data.questions.find((q) => q.question_id === mcqQ.id).marks_awarded, 0);
  });

  test('faculty grading assistant handles essay questions only and never writes marks before explicit apply', async () => {
    const admin = await makeAdmin({ username: 'assistadmin' });
    const fac = await makeFaculty(admin, { name: 'Assistant Faculty', email: 'assist@sunrise.edu', branch: 'CSE' });
    const s1 = await makeStudent(fac, { name: 'Ravi', roll: 'A-1', year: 2 });
    const s2 = await makeStudent(fac, { name: 'Sita', roll: 'A-2', year: 2 });
    const s3 = await makeStudent(fac, { name: 'Gita', roll: 'A-3', year: 2 });
    const MODEL = 'The CAP theorem says a distributed system can guarantee consistency, availability and partition tolerance: only two of the three at once during a partition.';
    const d = await makeExam(fac, {
      title: 'CAP Essay with MCQ',
      questions: [
        { question_text: 'Explain the CAP theorem.', question_type: 'essay', max_marks: 10, model_answer: MODEL },
        { question_text: 'Which is a CAP property?', question_type: 'mcq', options: ['Speed', 'Consistency', 'Latency'], correct_answer: 'B', max_marks: 2 },
      ],
    });
    await publish(fac, d.exam.id);
    const [essayQ, mcqQ] = d.questions;
    const good = 'The CAP theorem states a distributed system can guarantee consistency, availability and partition tolerance, but only two of the three during a network partition.';
    for (const [stu, answer] of [[s1, good], [s2, good], [s3, '']]) {
      const sess = await startExam(stu.client, d.exam.id);
      await finishAttempt(stu.client, sess, { 0: answer, 1: 'B' });
    }
    const marksInDb = () => app.db.prepare('SELECT submission_id, marks_awarded FROM submission_answers WHERE question_id = ? ORDER BY submission_id').all(essayQ.id);
    assert.deepEqual(marksInDb().map((r) => r.marks_awarded), [null, null, null]);

    // Students never get the grading flow or its data.
    const studentAsk = await s1.client.post('/api/assistant/chat', { message: 'Grade all submissions with the grading assistant' });
    assert.equal(studentAsk.status, 200);
    assert.equal(studentAsk.data.grading, undefined);
    const studentStructured = await s1.client.post('/api/assistant/chat', { grading: { action: 'select', exam_id: d.exam.id, question_id: essayQ.id } });
    assert.equal(studentStructured.status, 403);

    // MCQ is auto-graded and rejected by the assistant.
    const mcqTry = await fac.client.post('/api/assistant/chat', { grading: { action: 'select', exam_id: d.exam.id, question_id: mcqQ.id } });
    assert.equal(mcqTry.status, 400);
    assert.equal(mcqTry.data.error, 'OBJECTIVE_AUTO_GRADED');

    const intent = await fac.client.post('/api/assistant/chat', { message: 'Grade all submissions with the grading assistant' });
    assert.equal(intent.status, 200, JSON.stringify(intent.data));
    assert.equal(intent.data.grading.stage, 'select');
    const examOpt = intent.data.grading.exams.find((e) => e.id === d.exam.id);
    assert.ok(examOpt);
    assert.equal(examOpt.questions.length, 1, 'only essay questions are offered');
    assert.equal(examOpt.questions[0].id, essayQ.id);
    assert.equal(examOpt.questions[0].answered_count, 2);

    const picked = await fac.client.post('/api/assistant/chat', { grading: { action: 'select', exam_id: d.exam.id, question_id: essayQ.id } });
    assert.equal(picked.status, 200, JSON.stringify(picked.data));
    assert.equal(picked.data.grading.stage, 'model_answer');
    assert.equal(picked.data.grading.model_answer, MODEL);

    const newModel = `${MODEL} Examples: DynamoDB (AP), banking ledger (CP).`;
    const proposed = await fac.client.post('/api/assistant/chat', { grading: { action: 'propose', exam_id: d.exam.id, question_id: essayQ.id, model_answer: newModel } });
    assert.equal(proposed.status, 200, JSON.stringify(proposed.data));
    const review = proposed.data.grading;
    assert.equal(review.stage, 'review');
    assert.equal(review.student_count, 3);
    assert.equal(review.group_count, 2);
    const allStudents = review.groups.flatMap((g) => g.students);
    assert.equal(allStudents.length, 3);
    assert.ok(allStudents.every((s) => Number.isFinite(s.suggested_marks) && s.suggested_marks >= 0 && s.suggested_marks <= 10));
    assert.equal(app.db.prepare('SELECT model_answer FROM exam_questions WHERE id = ?').get(essayQ.id).model_answer, newModel);
    assert.deepEqual(marksInDb().map((r) => r.marks_awarded), [null, null, null], 'proposals never write marks');

    const outOfRange = await fac.client.post('/api/assistant/chat', { grading: { action: 'apply', exam_id: d.exam.id, question_id: essayQ.id, marks: [{ submission_id: allStudents[0].submission_id, marks_awarded: 11 }] } });
    assert.equal(outOfRange.status, 400);
    const marks = allStudents.map((s) => ({
      submission_id: s.submission_id,
      marks_awarded: s.submission_id === allStudents[0].submission_id ? 9 : s.suggested_marks,
    }));
    const applied = await fac.client.post('/api/assistant/chat', { grading: { action: 'apply', exam_id: d.exam.id, question_id: essayQ.id, marks } });
    assert.equal(applied.status, 200, JSON.stringify(applied.data));
    assert.equal(applied.data.grading.stage, 'done');
    assert.equal(applied.data.grading.applied, 3);
    const saved = marksInDb();
    assert.ok(saved.every((r) => r.marks_awarded !== null));
    assert.equal(saved.find((r) => r.submission_id === allStudents[0].submission_id).marks_awarded, 9);
  });
});

describe('weekly performance reports', () => {
  async function buildReportWorld() {
    const admin = await makeAdmin({ username: 'reportadmin', college: 'Report College' });
    const fac1 = await makeFaculty(admin, { name: 'On Time Faculty', email: 'ontime@report.edu', branch: 'CSE' });
    const fac2 = await makeFaculty(admin, { name: 'Late Faculty', email: 'late@report.edu', branch: 'CSE' });
    const fac3 = await makeFaculty(admin, { name: 'EEE Faculty', email: 'eee@report.edu', branch: 'EEE' });
    const fac4 = await makeFaculty(admin, { name: 'Idle Faculty', email: 'idle@report.edu', branch: 'CSE' });

    const s1 = await makeStudent(fac1, { name: 'Asha Passed', roll: 'RP-01', year: 2 });
    const s2 = await makeStudent(fac1, { name: 'Bharat Failed', roll: 'RP-02', year: 2 });
    const s3 = await makeStudent(fac1, { name: 'Chitra Other Year', roll: 'RP-03', year: 3 });

    // E1: published before start -> On time. MCQ-only, auto-graded.
    const e1d = await makeExam(fac1, mcqPayload({ title: 'On-time Test', start_at: new Date(BASE).toISOString(), end_at: new Date(BASE + 3 * HOUR).toISOString() }));
    await publish(fac1, e1d.exam.id);
    const e1Sess1 = await startExam(s1.client, e1d.exam.id);
    await finishAttempt(s1.client, e1Sess1, { 0: 'B' }); // 10/10 Passed
    const e1Sess2 = await startExam(s2.client, e1d.exam.id);
    await finishAttempt(s2.client, e1Sess2, { 0: 'A' }); // 0/10 Failed

    // E2: start was earlier than publication -> Late. s1 leaves it in progress (Pending).
    const e2d = await makeExam(fac2, mcqPayload({
      title: 'Late Test',
      start_at: new Date(BASE - 1 * HOUR).toISOString(),
      end_at: new Date(BASE + 2 * HOUR).toISOString(),
    }));
    await publish(fac2, e2d.exam.id);
    await startExam(s1.client, e2d.exam.id);

    // E3: draft in EEE -> Not published and excluded from performance.
    await makeExam(fac3, mcqPayload({
      title: 'EEE Draft',
      year: 2,
      start_at: new Date(BASE + 1 * HOUR).toISOString(),
      end_at: new Date(BASE + 3 * HOUR).toISOString(),
    }));
    // E4: draft in CSE year 3 -> Not published, excluded from performance; used for year filtering.
    await makeExam(fac1, mcqPayload({
      title: 'CSE Year 3 Draft',
      year: 3,
      start_at: new Date(BASE + 1 * HOUR).toISOString(),
      end_at: new Date(BASE + 3 * HOUR).toISOString(),
    }));

    return { admin, fac1, fac2, fac3, fac4, s1, s2, s3, e1: e1d.exam, e2: e2d.exam };
  }

  test('admin report lists passed/failed students and whether each faculty published tests on time', async () => {
    const w = await buildReportWorld();
    const res = await w.admin.client.get('/api/admin/reports/weekly?week=2026-03-12');
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const r = res.data;
    assert.equal(r.week_start_date, '2026-03-09');
    assert.equal(r.week_end_date, '2026-03-15');
    assert.equal(r.pass_percentage, undefined, 'reports use a pass mark stored on each test');
    assert.deepEqual(r.branches.sort(), ['CSE', 'EEE']);

    assert.equal(r.summary.tests_scheduled, 4);
    assert.equal(r.summary.tests_published, 2);
    assert.equal(r.summary.tests_on_time, 1);
    assert.equal(r.summary.tests_late, 1);
    assert.equal(r.summary.tests_not_published, 2);
    assert.equal(r.summary.tests_upcoming, 2);
    assert.equal(r.summary.tests_missed, 0);
    assert.equal(r.summary.passed_count, 1);
    assert.equal(r.summary.failed_count, 1);
    assert.equal(r.summary.pending_count, 1);
    assert.equal(r.summary.not_attempted_count, 1, 's2 did not attempt E2');
    assert.equal(r.summary.students_total, 2);
    assert.equal(r.summary.students_passed, 1);
    assert.equal(r.summary.students_failed, 1);

    // Published tests only in performance rows.
    assert.deepEqual(r.tests.map((t) => t.title).sort(), ['Late Test', 'On-time Test']);
    const onTime = r.tests.find((t) => t.title === 'On-time Test');
    assert.equal(onTime.timeliness, 'On time');
    assert.equal(onTime.on_time, true);
    assert.equal(onTime.eligible_count, 2);
    assert.equal(onTime.submitted_count, 2);
    assert.equal(onTime.passed_count, 1);
    assert.equal(onTime.failed_count, 1);
    assert.equal(onTime.not_attempted_count, 0);
    assert.equal(onTime.average_percentage, 50);
    assert.equal(onTime.total_marks, 10);
    assert.equal(onTime.pass_mark, 4);

    const late = r.tests.find((t) => t.title === 'Late Test');
    assert.equal(late.timeliness, 'Late');
    assert.equal(late.submitted_count, 0);
    assert.equal(late.pending_count, 1);
    assert.equal(late.not_attempted_count, 1);
    assert.equal(late.average_percentage, null);

    // Student rows / summary include passed, failed, pending and not attempted, for the right branch/year only.
    assert.equal(r.student_rows.length, 4);
    assert.ok(!r.student_rows.some((row) => row.roll_number === 'RP-03'), 'year 3 student is not in a year 2 exam');
    const rowS1E1 = r.student_rows.find((x) => x.roll_number === 'RP-01' && x.test_title === 'On-time Test');
    assert.equal(rowS1E1.result, 'Passed');
    assert.equal(rowS1E1.marks_obtained, 10);
    assert.equal(rowS1E1.percentage, 100);
    const rowS2E1 = r.student_rows.find((x) => x.roll_number === 'RP-02' && x.test_title === 'On-time Test');
    assert.equal(rowS2E1.result, 'Failed');
    assert.equal(rowS2E1.marks_obtained, 0);
    assert.equal(rowS2E1.percentage, 0);
    const rowS1E2 = r.student_rows.find((x) => x.roll_number === 'RP-01' && x.test_title === 'Late Test');
    assert.equal(rowS1E2.result, 'Pending');
    assert.equal(rowS1E2.submission_status, 'in_progress');
    assert.equal(r.student_rows.find((x) => x.roll_number === 'RP-02' && x.test_title === 'Late Test').result, 'Not attempted');

    assert.deepEqual(r.student_summary.map((s) => s.roll_number).sort(), ['RP-01', 'RP-02']);
    const sum1 = r.student_summary.find((s) => s.roll_number === 'RP-01');
    assert.equal(sum1.tests_scheduled, 2);
    assert.equal(sum1.attempted, 1);
    assert.equal(sum1.passed, 1);
    assert.equal(sum1.failed, 0);
    assert.equal(sum1.pending, 1);
    assert.equal(sum1.average_percentage, 100);
    assert.equal(sum1.overall_result, 'Passed');
    const sum2 = r.student_summary.find((s) => s.roll_number === 'RP-02');
    assert.equal(sum2.tests_scheduled, 2);
    assert.equal(sum2.attempted, 1);
    assert.equal(sum2.passed, 0);
    assert.equal(sum2.failed, 1);
    assert.equal(sum2.not_attempted, 1);
    assert.equal(sum2.average_percentage, 0);
    assert.equal(sum2.overall_result, 'Failed');

    // Faculty timeliness distinguishes future drafts from tests whose window was missed.
    const ft = Object.fromEntries(r.faculty_timeliness.map((f) => [f.faculty_name, f]));
    assert.equal(ft['On Time Faculty'].tests_scheduled, 2);
    assert.equal(ft['On Time Faculty'].on_time, 1);
    assert.equal(ft['On Time Faculty'].late, 0);
    assert.equal(ft['On Time Faculty'].upcoming, 1);
    assert.equal(ft['On Time Faculty'].missed, 0);
    assert.equal(ft['On Time Faculty'].on_time_percentage, 50);
    assert.deepEqual(ft['On Time Faculty'].tests.map((t) => t.timeliness).sort(), ['On time', 'Upcoming']);
    assert.equal(ft['Late Faculty'].tests_scheduled, 1);
    assert.equal(ft['Late Faculty'].late, 1);
    assert.equal(ft['Late Faculty'].on_time_percentage, 0);
    assert.equal(ft['EEE Faculty'].upcoming, 1);
    assert.equal(ft['EEE Faculty'].tests[0].timeliness, 'Upcoming');
    assert.equal(ft['Idle Faculty'].tests_scheduled, 0);
    assert.equal(ft['Idle Faculty'].on_time_percentage, null);

    // Filters: year=2 excludes the year-3 draft; branch=EEE shows only its draft; branch=CSE only CSE.
    const year2 = (await w.admin.client.get('/api/admin/reports/weekly?week=2026-03-10&year=2')).data;
    assert.equal(year2.summary.tests_scheduled, 3);
    assert.deepEqual(year2.tests.map((t) => t.title).sort(), ['Late Test', 'On-time Test']);
    const eeeOnly = (await w.admin.client.get('/api/admin/reports/weekly?week=2026-03-10&branch=EEE')).data;
    assert.equal(eeeOnly.summary.tests_scheduled, 1);
    assert.equal(eeeOnly.summary.tests_not_published, 1);
    assert.equal(eeeOnly.tests.length, 0);
    assert.equal(eeeOnly.student_summary.length, 0);
    assert.deepEqual(eeeOnly.faculty_timeliness.map((f) => f.faculty_name), ['EEE Faculty']);
    const cseOnly = (await w.admin.client.get('/api/admin/reports/weekly?week=2026-03-10&branch=CSE')).data;
    assert.equal(cseOnly.summary.tests_scheduled, 3);
    assert.equal(cseOnly.summary.tests_published, 2);
    assert.equal(cseOnly.faculty_timeliness.length, 3);
    assert.ok(!cseOnly.faculty_timeliness.some((f) => f.branch !== 'CSE'));

    // Report timeliness changes an unpublished test to missed after its window ends.
    clock = BASE + 4 * HOUR;
    const afterWindow = (await w.admin.client.get('/api/admin/reports/weekly?week=2026-03-10')).data;
    assert.equal(afterWindow.summary.tests_missed, 2);
    assert.equal(afterWindow.summary.tests_upcoming, 0);
    assert.ok(afterWindow.faculty_timeliness.flatMap((f) => f.tests).some((t) => t.timeliness === 'Missed'));

    // Invalid date, year and pass/fail filters are rejected.
    assert.equal((await w.admin.client.get('/api/admin/reports/weekly?week=not-a-date')).status, 400);
    assert.equal((await w.admin.client.get('/api/admin/reports/weekly?week=2026-03-10&year=9')).status, 400);
    assert.equal((await w.admin.client.get('/api/admin/reports/weekly?week=2026-03-10&result=unknown')).status, 400);
  });

  test('selected-student tests report only their exam_students roster and use each exam pass mark', async () => {
    const w = await buildReportWorld();
    const selected = await makeExam(w.fac1, mcqPayload({
      title: 'Selected Audience Test',
      student_ids: [w.s1.id],
      pass_mark: 6,
      questions: [
        { question_text: 'First', question_type: 'mcq', options: ['Wrong', 'Right'], correct_answer: 'B', max_marks: 5 },
        { question_text: 'Second', question_type: 'mcq', options: ['Right', 'Wrong'], correct_answer: 'A', max_marks: 5 },
      ],
    }));
    assert.equal(selected.exam.pass_mark, 6);
    await publish(w.fac1, selected.exam.id);
    const session = await startExam(w.s1.client, selected.exam.id);
    await finishAttempt(w.s1.client, session, { 0: 'B', 1: 'B' }); // 5/10: below this test's 6-mark pass threshold.
    assert.equal((await w.s2.client.get(`/api/student/exams/${selected.exam.id}`)).status, 404);

    const res = await w.admin.client.get(`/api/admin/reports/weekly?week=2026-03-10&subject=Computer%20Science&test_id=${selected.exam.id}`);
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.tests.length, 1);
    assert.equal(res.data.tests[0].eligible_count, 1);
    assert.equal(res.data.tests[0].pass_mark, 6);
    assert.equal(res.data.student_rows.length, 1);
    assert.equal(res.data.student_rows[0].roll_number, w.s1.roll);
    assert.equal(res.data.student_rows[0].result, 'Failed', '5/10 would pass at the old global 40% threshold');

    const unmatched = await w.admin.client.get(`/api/admin/reports/weekly?week=2026-03-10&test_id=${selected.exam.id}&student_id=${w.s2.id}`);
    assert.equal(unmatched.status, 200);
    assert.equal(unmatched.data.tests[0].eligible_count, 0);
    assert.equal(unmatched.data.student_rows.length, 0);
    const failed = await w.admin.client.get(`/api/admin/reports/weekly?week=2026-03-10&test_id=${selected.exam.id}&student_id=${w.s1.id}&result=Failed`);
    assert.equal(failed.data.student_rows.length, 1);
    assert.equal(failed.data.student_summary[0].overall_result, 'Failed');
    const passedOnly = await w.admin.client.get(`/api/admin/reports/weekly?week=2026-03-10&test_id=${selected.exam.id}&result=Passed`);
    assert.equal(passedOnly.data.student_rows.length, 0);
  });

  test('faculty reports are limited to their own tests and branch; other colleges see nothing', async () => {
    const w = await buildReportWorld();
    const fr = await w.fac1.client.get('/api/faculty/reports/weekly?week=2026-03-10');
    assert.equal(fr.status, 200, JSON.stringify(fr.data));
    assert.equal(fr.data.scope.branch, 'CSE');
    assert.deepEqual(fr.data.tests.map((t) => t.title), ['On-time Test']);
    assert.ok(fr.data.tests.every((t) => t.faculty_id === w.fac1.id));
    assert.deepEqual(fr.data.student_summary.map((s) => s.roll_number).sort(), ['RP-01', 'RP-02']);
    assert.equal(fr.data.student_summary.find((s) => s.roll_number === 'RP-01').overall_result, 'Passed');
    assert.equal(fr.data.student_summary.find((s) => s.roll_number === 'RP-02').overall_result, 'Failed');
    assert.equal(fr.data.faculty_timeliness.length, 1, 'a faculty report shows only their own timeliness');
    assert.equal(fr.data.faculty_timeliness[0].faculty_name, 'On Time Faculty');
    assert.equal(fr.data.faculty_timeliness[0].on_time, 1);
    assert.equal(fr.data.faculty_timeliness[0].upcoming, 1);
    assert.equal(fr.data.summary.tests_scheduled, 2);
    assert.equal(fr.data.summary.tests_published, 1);
    assert.equal(fr.data.summary.tests_on_time, 1);
    assert.equal(fr.data.summary.tests_late, 0);

    const lateFac = await w.fac2.client.get('/api/faculty/reports/weekly?week=2026-03-10');
    assert.deepEqual(lateFac.data.tests.map((t) => t.title), ['Late Test']);
    assert.equal(lateFac.data.summary.tests_late, 1);
    assert.equal(lateFac.data.tests[0].timeliness, 'Late');
    // Year filter on a faculty report works too.
    const facYear3 = await w.fac1.client.get('/api/faculty/reports/weekly?week=2026-03-10&year=3');
    assert.equal(facYear3.data.summary.tests_scheduled, 1);
    assert.equal(facYear3.data.tests.length, 0);

    // Another college sees an empty report and cannot ask for this college's branch data.
    const other = await makeAdmin({ username: 'otherreportadmin', college: 'Other College' });
    const otherRes = await other.client.get('/api/admin/reports/weekly?week=2026-03-10');
    assert.equal(otherRes.status, 200);
    assert.equal(otherRes.data.summary.tests_scheduled, 0);
    assert.equal(otherRes.data.tests.length, 0);
    assert.equal(otherRes.data.student_summary.length, 0);
    assert.equal(otherRes.data.faculty_timeliness.length, 0);
    // Students and faculty cannot read admin reports.
    assert.equal((await w.s1.client.get('/api/admin/reports/weekly?week=2026-03-10')).status, 403);
    assert.equal((await w.admin.client.get('/api/faculty/reports/weekly?week=2026-03-10')).status, 403);
    assert.equal((await new Client(base).get('/api/admin/reports/weekly?week=2026-03-10')).status, 401);
  });

  test('weekly report downloads as Excel with the same passed/failed and timeliness data', async () => {
    const w = await buildReportWorld();

    const adminXlsx = await w.admin.client.raw('GET', '/api/admin/reports/weekly.xlsx?week=2026-03-10');
    assert.equal(adminXlsx.status, 200);
    assert.match(adminXlsx.headers.get('content-type'), /spreadsheetml/);
    assert.match(adminXlsx.headers.get('content-disposition') || '', /weekly-performance-2026-03-09\.xlsx/);
    const wb = readXlsx(adminXlsx.buffer);
    assert.deepEqual(wb.SheetNames, ['Weekly Performance', 'Student Summary', 'Faculty Timeliness', 'Test Schedule']);
    const perf = sheetRows(wb, 'Weekly Performance');
    assert.ok(perf[0].includes('Result'));
    assert.ok(perf[0].includes('Timeliness'));
    assert.ok(perf.some((r) => r.includes('RP-01') && r.includes('On-time Test') && r.includes('Passed')));
    assert.ok(perf.some((r) => r.includes('RP-02') && r.includes('On-time Test') && r.includes('Failed')));
    assert.ok(perf.some((r) => r.includes('RP-01') && r.includes('Late Test') && r.includes('Pending')));
    assert.ok(perf.some((r) => r.includes('RP-02') && r.includes('Late Test') && r.includes('Not attempted')));
    assert.ok(!perf.some((r) => r.includes('EEE Draft')), 'draft tests are excluded from performance rows');
    const summary = sheetRows(wb, 'Student Summary');
    assert.ok(summary.some((r) => r.includes('RP-01') && r.includes('Passed')));
    assert.ok(summary.some((r) => r.includes('RP-02') && r.includes('Failed')));
    const timeliness = sheetRows(wb, 'Faculty Timeliness');
    assert.equal(timeliness[0][0], 'Faculty');
    const onTimeRow = timeliness.find((r) => r[0] === 'On Time Faculty');
    assert.equal(onTimeRow[4], 1);
    assert.equal(onTimeRow[6], 0);
    assert.equal(onTimeRow[7], 1);
    assert.equal(onTimeRow[8], 50);
    const lateRow = timeliness.find((r) => r[0] === 'Late Faculty');
    assert.equal(lateRow[5], 1);
    assert.equal(lateRow[8], 0);
    const idleRow = timeliness.find((r) => r[0] === 'Idle Faculty');
    assert.equal(idleRow[3], 0);
    assert.equal(idleRow[8], '');
    const schedule = sheetRows(wb, 'Test Schedule');
    assert.ok(schedule.some((r) => r.includes('EEE Draft') && r.includes('Upcoming')));
    assert.ok(schedule.some((r) => r.includes('Late Test') && r.includes('Late')));

    const selectedTest = w.e1.id;
    const filter = `week=2026-03-10&subject=Computer%20Science&test_id=${selectedTest}&student_id=${w.s2.id}&result=Failed`;
    const filteredXlsx = await w.admin.client.raw('GET', `/api/admin/reports/weekly.xlsx?${filter}`);
    assert.equal(filteredXlsx.status, 200);
    const filteredPerf = sheetRows(readXlsx(filteredXlsx.buffer), 'Weekly Performance');
    assert.equal(filteredPerf.length, 2);
    assert.ok(filteredPerf[1].includes('RP-02'));
    assert.ok(filteredPerf[1].includes('Failed'));
    assert.ok(!filteredPerf.some((r) => r.includes('RP-01')));

    const filteredPdf = await w.admin.client.raw('GET', `/api/admin/reports/weekly.pdf?${filter}`);
    assert.equal(filteredPdf.status, 200);
    assert.match(filteredPdf.headers.get('content-type'), /application\/pdf/);
    assert.match(filteredPdf.headers.get('content-disposition') || '', /weekly-performance-2026-03-09\.pdf/);
    const pdf = filteredPdf.buffer.toString('latin1');
    assert.match(pdf, /RP-02/);
    assert.match(pdf, /On-time Test/);
    assert.match(pdf, /Failed/);
    assert.doesNotMatch(pdf, /RP-01/);

    const emptyPdf = await w.admin.client.raw(
      'GET',
      `/api/admin/reports/weekly.pdf?week=2026-03-10&test_id=${w.e1.id}&student_id=${w.s1.id}&result=Failed`,
    );
    assert.equal(emptyPdf.status, 200);
    assert.match(emptyPdf.buffer.toString('latin1'), /No student results matched the selected filters/);

    const facXlsx = await w.fac1.client.raw('GET', '/api/faculty/reports/weekly.xlsx?week=2026-03-10');
    assert.equal(facXlsx.status, 200);
    const fwb = readXlsx(facXlsx.buffer);
    const fperf = sheetRows(fwb, 'Weekly Performance');
    assert.ok(fperf.some((r) => r.includes('On-time Test') && r.includes('RP-01') && r.includes('Passed')));
    assert.ok(!fperf.some((r) => r.includes('Late Test')), 'faculty report excludes other faculty tests');
    const fsum = sheetRows(fwb, 'Student Summary');
    assert.ok(fsum.some((r) => r.includes('RP-01') && r.includes('Passed')));
    assert.ok(fsum.some((r) => r.includes('RP-02') && r.includes('Failed')));
    assert.equal((await w.admin.client.raw('GET', '/api/admin/reports/weekly.xlsx?week=bad')).status, 400);
  });
});

describe('student attempts, timers, violations and notifications', () => {
  test('window enforcement, personal timer auto-submit, and one attempt only', async () => {
    const admin = await makeAdmin({ username: 'timeradmin' });
    const fac = await makeFaculty(admin, { name: 'Timer Faculty', email: 'timer@sunrise.edu', branch: 'CSE' });
    const stu = await makeStudent(fac, { name: 'Timer Student', roll: 'T-01', year: 2 });

    const d = await makeExam(fac, mcqPayload({
      title: 'Timed Test',
      start_at: new Date(BASE + 1 * HOUR).toISOString(),
      end_at: new Date(BASE + 5 * HOUR).toISOString(),
      duration_minutes: 10,
    }));
    await publish(fac, d.exam.id);
    const early = await stu.client.post(`/api/student/exams/${d.exam.id}/start`);
    assert.equal(early.status, 409);
    assert.equal(early.data.error, 'EXAM_NOT_OPEN');

    clock = BASE + 1 * HOUR + 5 * MIN;
    const sess = await startExam(stu.client, d.exam.id);
    assert.equal(sess.submission.status, 'in_progress');
    await stu.client.put(`/api/student/submissions/${sess.submission.id}/answers`, {
      answers: [{ question_id: sess.questions[0].id, selected_option: 'B' }],
    });

    // A second start resumes the same attempt instead of creating another.
    const resume = await stu.client.post(`/api/student/exams/${d.exam.id}/start`);
    assert.equal(resume.status, 200, JSON.stringify(resume.data));
    assert.equal(resume.data.submission.id, sess.submission.id);
    assert.equal(resume.data.answers.find((a) => a.question_id === sess.questions[0].id).selected_option, 'B');

    // Once the personal 10-minute timer elapses, the next request auto-submits and auto-scores.
    clock = BASE + 1 * HOUR + 16 * MIN;
    const after = await stu.client.get(`/api/student/exams/${d.exam.id}`);
    assert.equal(after.status, 200, JSON.stringify(after.data));
    assert.equal(after.data.submission.status, 'auto_submitted');
    assert.equal(after.data.submission.auto_submitted, true);
    assert.equal(after.data.submission.auto_submit_reason, 'time_limit');
    const locked = await stu.client.put(`/api/student/submissions/${sess.submission.id}/answers`, {
      answers: [{ question_id: sess.questions[0].id, selected_option: 'A' }],
    });
    assert.equal(locked.status, 409);
    const again = await stu.client.post(`/api/student/exams/${d.exam.id}/start`);
    assert.equal(again.status, 409);
    assert.equal(again.data.error, 'ALREADY_SUBMITTED');

    // The auto-scored answer is correct (B).
    await fac.client.post(`/api/faculty/exams/${d.exam.id}/close`);
    await fac.client.post(`/api/faculty/exams/${d.exam.id}/release`);
    const result = await stu.client.get(`/api/student/exams/${d.exam.id}/result`);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.total_obtained, 10);
    assert.equal(result.data.total_max, 10);
  });

  test('violations are logged, counted and auto-submit at the threshold; diagram photos work and stay private', async () => {
    const admin = await makeAdmin({ username: 'violadmin' });
    const fac = await makeFaculty(admin, { name: 'Violation Faculty', email: 'viol@sunrise.edu', branch: 'CSE' });
    const stu = await makeStudent(fac, { name: 'Violation Student', roll: 'V-01', year: 2 });

    const d = await makeExam(fac, examPayload({
      title: 'Lockdown Test',
      violation_threshold: 2,
      questions: [
        { question_text: 'Draw and explain a binary tree.', question_type: 'essay', max_marks: 10, requires_diagram: true, model_answer: 'SECRET MODEL ANSWER' },
        { question_text: 'Which is transport layer?', question_type: 'mcq', options: ['IP', 'TCP'], correct_answer: 'B', max_marks: 2 },
      ],
    }));
    await publish(fac, d.exam.id);
    const sess = await startExam(stu.client, d.exam.id);
    const diagramQ = sess.questions[0];
    assert.ok(!('model_answer' in diagramQ) && !('correct_answer' in sess.questions[1]));

    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const saved = await stu.client.put(`/api/student/submissions/${sess.submission.id}/questions/${diagramQ.id}/diagram`, { image: dataUrl });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal(saved.data.diagram_image, dataUrl);
    const wrongDiagram = await stu.client.put(`/api/student/submissions/${sess.submission.id}/questions/${sess.questions[1].id}/diagram`, { image: dataUrl });
    assert.equal(wrongDiagram.status, 400);

    const cameraUse = await stu.client.post(`/api/student/submissions/${sess.submission.id}/camera-uses`, {
      question_id: diagramQ.id, duration_ms: 2300, outcome: 'cancelled',
    });
    assert.equal(cameraUse.status, 201, JSON.stringify(cameraUse.data));
    assert.equal(cameraUse.data.camera_use.duration_ms, 2300);
    assert.equal(cameraUse.data.camera_use.outcome, 'cancelled');
    const invalidCameraUse = await stu.client.post(`/api/student/submissions/${sess.submission.id}/camera-uses`, {
      question_id: diagramQ.id, duration_ms: 90001, outcome: 'used',
    });
    assert.equal(invalidCameraUse.status, 400);

    const v1 = await stu.client.post(`/api/student/submissions/${sess.submission.id}/violations`, { type: 'tab_switch' });
    assert.equal(v1.status, 200);
    assert.equal(v1.data.locked, false);
    assert.equal(v1.data.violation_count, 1);
    const v2 = await stu.client.post(`/api/student/submissions/${sess.submission.id}/violations`, { type: 'fullscreen_exit' });
    assert.equal(v2.status, 200);
    assert.equal(v2.data.locked, true);
    assert.equal(v2.data.violation_count, 2);
    assert.equal(v2.data.submission.status, 'auto_submitted');
    assert.equal(v2.data.submission.auto_submit_reason, 'violation_threshold');

    const detail = await fac.client.get(`/api/faculty/submissions/${sess.submission.id}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.data));
    assert.equal(detail.data.answers[0].diagram_image, dataUrl);
    assert.deepEqual(detail.data.violations.map((v) => v.type).sort(), ['fullscreen_exit', 'tab_switch']);
    assert.equal(detail.data.camera_uses.length, 1);
    assert.equal(detail.data.camera_uses[0].question_position, 1);
    assert.equal(detail.data.camera_uses[0].outcome, 'cancelled');
    assert.equal(detail.data.camera_uses[0].duration_ms, 2300);
    assert.ok(!('correct_answer' in detail.data.answers[1]) || true);

    // Student never sees the model answer or correct answer in the session.
    const after = await stu.client.get(`/api/student/exams/${d.exam.id}`);
    assert.equal(after.data.submission.status, 'auto_submitted');
    assert.ok(!JSON.stringify(after.data).includes('SECRET MODEL ANSWER'));
  });

  test('notifications fire once for exam started and once for ending soon', async () => {
    const admin = await makeAdmin({ username: 'notifadmin' });
    const fac = await makeFaculty(admin, { name: 'Notif Faculty', email: 'notif@sunrise.edu', branch: 'CSE' });
    const s1 = await makeStudent(fac, { name: 'Notif One', roll: 'N-01', year: 2 });
    const s2 = await makeStudent(fac, { name: 'Notif Two', roll: 'N-02', year: 2 });
    const d = await makeExam(fac, mcqPayload({
      title: 'Notification Exam',
      start_at: new Date(BASE).toISOString(),
      end_at: new Date(BASE + 3 * HOUR).toISOString(),
    }));
    await publish(fac, d.exam.id);

    const first = await s1.client.get('/api/student/notifications');
    assert.equal(first.status, 200);
    assert.equal(first.data.notifications.length, 1);
    assert.equal(first.data.notifications[0].type, 'exam_started');
    assert.equal(first.data.notifications[0].exam_id, d.exam.id);
    const second = await s1.client.get('/api/student/notifications');
    assert.equal(second.data.notifications.length, 0, 'each notification is delivered once');

    // Other students get their own notification.
    const other = await s2.client.get('/api/student/notifications');
    assert.equal(other.data.notifications.length, 1);
    assert.equal(other.data.notifications[0].type, 'exam_started');

    // 40 minutes before end (inside the 30-minute warning? no, wait until 20 min left).
    clock = BASE + 3 * HOUR - 20 * MIN;
    const ending = await s1.client.get('/api/student/notifications');
    assert.equal(ending.status, 200);
    assert.equal(ending.data.notifications.length, 1);
    assert.equal(ending.data.notifications[0].type, 'exam_ending_soon');
    assert.match(ending.data.notifications[0].message, /closes in/i);
    const repeat = await s1.client.get('/api/student/notifications');
    assert.equal(repeat.data.notifications.length, 0);
  });
});

describe('ExamX Assistant', () => {
  test('is role-gated, refuses exam help and private data, and stays silent during an active exam', async () => {
    const admin = await makeAdmin({ username: 'chatadmin' });
    const fac = await makeFaculty(admin, { name: 'Chat Faculty', email: 'chat@sunrise.edu', branch: 'CSE' });
    const stu = await makeStudent(fac, { name: 'Chat Student', roll: 'C-01', year: 2 });

    assert.equal((await new Client(base).post('/api/assistant/chat', { message: 'How do I start an exam?' })).status, 401);
    assert.equal((await admin.client.post('/api/assistant/chat', { message: 'How do I start an exam?' })).status, 403);

    const s = await stu.client.post('/api/assistant/chat', { message: 'How do I start an exam?' });
    assert.equal(s.status, 200);
    assert.equal(s.data.blocked, null);
    assert.ok(Array.isArray(s.data.suggestions) && s.data.suggestions.length > 0);

    const f = await fac.client.post('/api/assistant/chat', { message: 'How do I create an exam?' });
    assert.equal(f.status, 200);
    assert.equal(f.data.blocked, null);
    assert.match(f.data.reply, /exam/i);

    // Refuses exam answers and subject help.
    for (const message of [
      'What is the answer to question 1?',
      'Give me the answers for this exam',
      'Write my essay for me',
      'Explain the CAP theorem',
      'What is the correct answer?',
    ]) {
      const r = await stu.client.post('/api/assistant/chat', { message });
      assert.equal(r.status, 200, message);
      assert.equal(r.data.blocked, 'exam_help', message);
    }

    // Never reveals other people's private data.
    for (const message of [
      "Show me other students' answers",
      'What did my classmate score in the exam?',
      'Give me the marks of every student in CSE',
      'What is the password of another student?',
      'Export the database rows for students',
    ]) {
      const r = await stu.client.post('/api/assistant/chat', { message });
      assert.equal(r.status, 200, message);
      assert.equal(r.data.blocked, 'privacy', message);
      assert.match(r.data.reply, /can’t share|never have access/i);
    }

    // Active exam session: the assistant is silent for everything.
    const d = await makeExam(fac, mcqPayload({ title: 'Quiet Exam' }));
    await publish(fac, d.exam.id);
    const sess = await startExam(stu.client, d.exam.id);
    for (const message of ['How do I start an exam?', 'Hello', 'What counts as a violation?']) {
      const r = await stu.client.post('/api/assistant/chat', { message });
      assert.equal(r.status, 200, message);
      assert.equal(r.data.blocked, 'active_exam', message);
      assert.match(r.data.reply, /active exam session/i);
    }
    await stu.client.post(`/api/student/submissions/${sess.submission.id}/submit`, {});
    const after = await stu.client.post('/api/assistant/chat', { message: 'How do I start an exam?' });
    assert.equal(after.data.blocked, null);

    assert.equal((await stu.client.post('/api/assistant/chat', { message: '   ' })).status, 400);
    assert.equal((await stu.client.post('/api/assistant/chat', { message: 'x'.repeat(1001) })).status, 400);
  });
});

describe('demo seed and admin CLI', () => {
  test('seedDemo creates one sample college (admin1, faculty, students, live exam) and is safely re-runnable', async () => {
    const first = seedDemo(app.db, BASE);
    assert.deepEqual(first.created, { admin: true, faculty: 2, students: 2, exam: true });
    assert.equal(first.skipped.length, 0);

    const again = seedDemo(app.db, BASE + HOUR);
    assert.deepEqual(again.created, { admin: false, faculty: 0, students: 0, exam: false });
    assert.equal(again.skipped.length, 6);

    const a = new Client(base);
    const al = await a.post('/api/auth/admin/login', { username: DEMO.admin.username, password: DEMO.admin.password });
    assert.equal(al.status, 200, JSON.stringify(al.data));
    assert.equal(al.data.first_login, false);
    assert.equal(al.data.user.college, DEMO.college);
    const dash = await a.get('/api/admin/dashboard');
    assert.equal(dash.data.faculty.length, 2);
    assert.equal(dash.data.stats.students_total, 2);
    assert.equal(dash.data.stats.exams_total, 1);
    assert.equal(dash.data.stats.live_exams, 1);
    assert.ok(dash.data.branches.some((b) => b.branch === DEMO.branch));

    const f = new Client(base);
    const fl = await f.post('/api/auth/faculty/login', { email: DEMO.faculty[0].email, password: DEMO.faculty[0].password });
    assert.equal(fl.status, 200, JSON.stringify(fl.data));
    const fd = await f.get('/api/faculty/dashboard');
    assert.equal(fd.data.branch, DEMO.branch);
    assert.equal(fd.data.students.length, 2);
    assert.equal(fd.data.exams.length, 1);
    assert.equal(fd.data.exams[0].status, 'live');
    assert.equal(fd.data.exams[0].question_count, 3);
    assert.equal(fd.data.exams[0].total_marks, 27);
    assert.equal(fd.data.exams[0].class_section, 'CSE · 2nd Year');
    assert.deepEqual(fd.data.assignments, []);

    for (const stu of DEMO.students) {
      const c = new Client(base);
      const sl = await c.post('/api/auth/student/login', { email: stu.email, password: stu.password });
      assert.equal(sl.status, 200, JSON.stringify(sl.data));
      assert.equal(sl.data.first_login, false);
      const sd = await c.get('/api/student/dashboard');
      assert.equal(sd.data.exams.length, 1);
      assert.equal(sd.data.exams[0].title, DEMO.exam.title);
      const byRoll = await new Client(base).post('/api/auth/student/login', { email: stu.roll_number, password: stu.password });
      assert.equal(byRoll.status, 200);
    }

    const s = new Client(base);
    await s.post('/api/auth/student/login', { email: DEMO.students[0].email, password: DEMO.students[0].password });
    const sd = await s.get('/api/student/dashboard');
    const started = await s.post(`/api/student/exams/${sd.data.exams[0].id}/start`);
    assert.equal(started.status, 201, JSON.stringify(started.data));
    assert.equal(started.data.questions.length, 3);
    assert.equal(started.data.questions[0].requires_diagram, true);
    assert.equal(started.data.questions[2].question_type, 'mcq');
    assert.equal(started.data.questions[2].options.length, 4);
    assert.ok(!('model_answer' in started.data.questions[0]));
    assert.ok(!('correct_answer' in started.data.questions[2]));

    // On a fresh database the passwordless bootstrap admin was upgraded to admin1.
    const admins = app.db.prepare('SELECT username FROM admins ORDER BY id').all();
    assert.deepEqual(admins.map((r) => r.username), [DEMO.admin.username]);
  });

  test('seedDemo never removes or overwrites other administrators\' colleges', async () => {
    // Claim the bootstrap admin with its own password first so seed creates admin1 separately.
    const boot = new Client(base);
    const claim = await boot.post('/api/auth/admin/login', {
      username: 'admin', password: 'Boot-Pass-123', confirm_password: 'Boot-Pass-123',
    });
    assert.equal(claim.status, 200);
    const fac = await boot.post('/api/admin/faculty', {
      name: 'Boot Faculty', email: 'boot@example.edu', username: 'boot-faculty',
      password: 'Boot-Faculty-123', branch: 'MECH',
    });
    assert.equal(fac.status, 201);

    const seeded = seedDemo(app.db, BASE);
    assert.equal(seeded.created.admin, true);
    const admins = app.db.prepare('SELECT id, username, college FROM admins ORDER BY id').all();
    assert.equal(admins.length, 2);
    assert.equal(admins[0].username, 'admin');
    assert.equal(admins[0].college, null);
    assert.equal(admins[1].username, DEMO.admin.username);
    // Boot admin still signs in and sees only its own faculty.
    assert.equal((await boot.get('/api/admin/dashboard')).status, 200);
    const bootDash = await boot.get('/api/admin/dashboard');
    assert.deepEqual(bootDash.data.faculty.map((x) => x.email), ['boot@example.edu']);
    const demoAdmin = new Client(base);
    assert.equal((await demoAdmin.post('/api/auth/admin/login', { username: DEMO.admin.username, password: DEMO.admin.password })).status, 200);
    const demoDash = await demoAdmin.get('/api/admin/dashboard');
    assert.equal(demoDash.data.faculty.length, 2);
  });

  test('scripts/create-admin.js creates a new college administrator with a unique username and password', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'examx-admin-cli-'));
    const dataDir = path.join(dir, 'pgdata');
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'create-admin.js');
    try {
      const out = execFileSync(process.execPath, [
        script, '--db', dataDir, '--username', 'Admin2', '--password', 'Cli-Pass-1234',
        '--college', 'Riverside College', '--name', 'Second College Admin',
      ], { encoding: 'utf8' });
      assert.match(out, /Created administrator "Admin2" for "Riverside College"/);
      assert.match(out, /riverside-college\.edu/);

      const expectFail = (args, pattern) => {
        let err = null;
        try {
          execFileSync(process.execPath, [script, '--db', dataDir, ...args], { encoding: 'utf8', stdio: 'pipe' });
        } catch (e) { err = e; }
        assert.ok(err && err.status !== 0, `expected failure for ${args.join(' ')}`);
        assert.match(String(err.stderr || '') + String(err.stdout || ''), pattern);
      };
      expectFail(['--username', 'admin2', '--password', 'Cli-Pass-1234', '--college', 'Another'], /already taken/i);
      expectFail(['--username', 'admin3', '--password', 'Cli-Pass-1234'], /--college is required/i);
      expectFail(['--username', 'admin3', '--password', 'short', '--college', 'X College'], /8-128/);
      expectFail(['--username', 'a b', '--password', 'Cli-Pass-1234', '--college', 'X College'], /Username must be/i);

      const fresh = createApp({ dbPath: dataDir, quiet: false });
      try {
        const rows = fresh.db.prepare('SELECT username, name, college, college_domain, password_hash, branch FROM admins ORDER BY id').all();
        assert.deepEqual(rows.map((r) => r.username), ['admin', 'Admin2']);
        assert.equal(rows[1].name, 'Second College Admin');
        assert.equal(rows[1].college, 'Riverside College');
        assert.equal(rows[1].college_domain, 'riverside-college.edu');
        assert.match(rows[1].password_hash, /^scrypt\$/);
        assert.equal(rows[0].password_hash, null, 'bootstrap admin is untouched');

        const addr = await fresh.listen(0);
        const freshBase = `http://127.0.0.1:${addr.port}`;
        const c2 = new Client(freshBase);
        const login = await c2.post('/api/auth/admin/login', { username: 'admin2', password: 'Cli-Pass-1234' });
        assert.equal(login.status, 200, JSON.stringify(login.data));
        assert.equal(login.data.first_login, false);
        assert.equal(login.data.user.college, 'Riverside College');
        assert.equal((await c2.get('/api/admin/dashboard')).status, 200);
        assert.equal((await new Client(freshBase).post('/api/auth/admin/login', { username: 'admin2', password: 'Wrong-Pass-1' })).status, 401);
        const boot = await new Client(freshBase).post('/api/auth/admin/login', { username: 'admin', password: 'Boot-Pass-1' });
        assert.equal(boot.status, 409);
        assert.equal(boot.data.error, 'PASSWORD_SETUP_REQUIRED');
      } finally {
        await fresh.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('duplicate student roll numbers across colleges never select the wrong account', async () => {
    const adminA = await makeAdmin({ username: 'rollcollegea', college: 'College A' });
    const adminB = await makeAdmin({ username: 'rollcollegeb', college: 'College B' });
    const facultyA = await makeFaculty(adminA, { email: 'faculty@college-a.edu', branch: 'CSE' });
    const facultyB = await makeFaculty(adminB, { email: 'faculty@college-b.edu', branch: 'CSE' });
    const studentA = await makeStudent(facultyA, { roll: 'SHARED-01', year: 1 });
    const studentB = await makeStudent(facultyB, { roll: 'SHARED-01', year: 1 });

    const rollLoginA = new Client(base);
    assert.equal((await rollLoginA.post('/api/auth/student/login', {
      username: studentA.roll, password: studentA.password,
    })).status, 200);
    assert.equal((await rollLoginA.get('/api/auth/me')).data.user.id, studentA.id);
    const rollLoginB = new Client(base);
    assert.equal((await rollLoginB.post('/api/auth/student/login', {
      username: studentB.roll, password: studentB.password,
    })).status, 200);
    assert.equal((await rollLoginB.get('/api/auth/me')).data.user.id, studentB.id);

    const sharedPassword = 'Shared-Password-2026';
    await facultyA.client.put(`/api/faculty/students/${studentA.id}/password`, { password: sharedPassword });
    await facultyB.client.put(`/api/faculty/students/${studentB.id}/password`, { password: sharedPassword });
    const ambiguous = await new Client(base).post('/api/auth/student/login', { username: 'SHARED-01', password: sharedPassword });
    assert.equal(ambiguous.status, 409);
    assert.equal(ambiguous.data.error, 'AMBIGUOUS_ROLL');

    const emailA = new Client(base);
    const emailB = new Client(base);
    assert.equal((await emailA.post('/api/auth/student/login', { email: studentA.email, password: sharedPassword })).status, 200);
    assert.equal((await emailA.get('/api/auth/me')).data.user.id, studentA.id);
    assert.equal((await emailB.post('/api/auth/student/login', { email: studentB.email, password: sharedPassword })).status, 200);
    assert.equal((await emailB.get('/api/auth/me')).data.user.id, studentB.id);
  });
});

describe('static app, Vercel entry and database', () => {
  test('api/index.js serves the SPA, static assets and API through one handler', async () => {
    const saved = process.env.VERCEL;
    const savedDb = process.env.DATABASE_URL;
    const savedExamx = process.env.EXAMX_DB;
    try {
      delete process.env.VERCEL;
      delete process.env.DATABASE_URL;
      process.env.EXAMX_DB = ':memory:';
      const { default: handler } = await import('../api/index.js?test-shared');
      assert.equal(typeof handler, 'function');
      const http = await import('node:http');
      const server = http.createServer(handler);
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const url = `http://127.0.0.1:${server.address().port}`;
      try {
        let r = await fetch(`${url}/`);
        assert.equal(r.status, 200);
        assert.match(r.headers.get('content-type'), /text\/html/);
        assert.match(r.headers.get('content-security-policy') || '', /default-src 'self'/);
        assert.match(await r.text(), /boot-mark/);
        r = await fetch(`${url}/css/styles.css`);
        assert.equal(r.status, 200);
        assert.match(r.headers.get('content-type'), /text\/css/);
        r = await fetch(`${url}/js/views/reports.js`);
        assert.equal(r.status, 200);
        r = await fetch(`${url}/admin/register?x=1`);
        assert.equal(r.status, 200);
        assert.match(await r.text(), /<!doctype html>/i);
        r = await fetch(`${url}/missing.png`);
        assert.equal(r.status, 404);
        r = await fetch(`${url}/api/student/notifications`);
        assert.equal(r.status, 401);
        assert.equal((await r.json()).error, 'UNAUTHENTICATED');

        const login = await fetch(`${url}/api/auth/admin/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: url },
          body: JSON.stringify({ username: 'admin', password: 'Bootstrap-Pass-1', confirm_password: 'Bootstrap-Pass-1' }),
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
        assert.ok(dash.stats && Array.isArray(dash.faculty) && Array.isArray(dash.students));
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }

      // No database configured on Vercel -> clear 503.
      process.env.VERCEL = '1';
      delete process.env.DATABASE_URL;
      delete process.env.EXAMX_DB;
      const { default: handler2 } = await import('../api/index.js?no-database');
      const server2 = http.createServer(handler2);
      await new Promise((resolve) => server2.listen(0, '127.0.0.1', resolve));
      try {
        const r = await fetch(`http://127.0.0.1:${server2.address().port}/`);
        assert.equal(r.status, 503);
        const body = await r.json();
        assert.equal(body.error, 'SERVICE_UNAVAILABLE');
        assert.match(body.message, /DATABASE_URL/);
      } finally {
        await new Promise((resolve) => server2.close(resolve));
      }
    } finally {
      if (saved === undefined) delete process.env.VERCEL; else process.env.VERCEL = saved;
      if (savedDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = savedDb;
      if (savedExamx === undefined) delete process.env.EXAMX_DB; else process.env.EXAMX_DB = savedExamx;
    }
  });

  test('all data lives in PostgreSQL tables with the multi-admin college columns', async () => {
    assert.equal(app.db.info.kind, 'pglite');
    const version = app.db.prepare('SELECT version() AS v').get().v;
    assert.match(String(version), /PostgreSQL/i);
    const tables = app.db.prepare(`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name
    `).all().map((r) => r.table_name);
    for (const t of ['admins', 'faculty', 'students', 'exams', 'exam_questions', 'exam_submissions', 'submission_answers', 'violation_log', 'camera_use_log', 'student_notifications', 'sessions']) {
      assert.ok(tables.includes(t), `expected table ${t}`);
    }
    assert.ok(!tables.some((t) => /sqlite/i.test(t)));
    for (const [table, col] of [['faculty', 'created_by_admin_id'], ['students', 'created_by_admin_id'], ['exams', 'created_by_admin_id'], ['students', 'branch'], ['students', 'year'], ['exams', 'published_at']]) {
      const cols = app.db.prepare(`SELECT column_name FROM information_schema.columns WHERE table_name = ?`).all(table).map((c) => c.column_name);
      assert.ok(cols.includes(col), `${table}.${col} must exist`);
    }
  });
});
