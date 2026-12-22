# ExamX

ExamX is a self-contained online essay examination platform with three roles — **Admin**, **Faculty** and **Student** — built on Node.js and **PostgreSQL**. Passwords are hashed with scrypt, sessions are server-side and cookie-based, the exam clock is server-authoritative, integrity monitoring auto-submits at the violation threshold, and grading is released to a whole class at once.

There is **no public sign-up** and **no default password anywhere in the code**: on a fresh deployment the first administrator is created through a one-time setup step, the Admin creates Faculty accounts, and Faculty enrol Students.

---

## Quick start

Requires **Node.js 22.5 or newer**.

```bash
npm install          # installs pg (managed PostgreSQL driver) and @electric-sql/pglite (embedded PostgreSQL)
npm start            # → http://localhost:3000
```

With no `DATABASE_URL` configured, ExamX stores its data in an embedded PostgreSQL database (PGlite) under `data/pgdata` so you can run it locally with no setup. **For any real deployment, point `DATABASE_URL` at a managed PostgreSQL server** (see [Database](#database-postgresql)).

### First-time administrator setup (runs once per deployment)

A brand-new database contains **no administrator at all** — no default email, no default password. Each time ExamX starts while setup is still pending it generates a fresh random setup code and prints it **once** in the server console:

```
First-time administrator setup is required.
Open this one-time link in a browser and create the administrator password:
  http://localhost:3000/admin/setup?code=K7QM-2XRT-9WP4-ZB8H
  Setup code: K7QM-2XRT-9WP4-ZB8H
```

Open the link (or go to `/admin/login` — it redirects to `/admin/setup`), enter the code, your name, email and a password you choose. That creates the administrator, signs you in, and **permanently closes setup**:

- only the SHA-256 hash of the setup code is stored; the code itself is never written to the database;
- once completed, the code hash is deleted and `meta.admin_setup_complete = 1` is set — every later `POST /api/auth/admin/setup` answers `409 SETUP_COMPLETE`, even if every administrator row were later removed;
- restarting the server before setup is finished invalidates the old code and prints a new one;
- until setup is complete, administrator sign-in answers `409 SETUP_REQUIRED` and no other API is reachable as an admin;
- wrong setup codes are rate limited (10 per 10 minutes per IP).

The setup code is printed to the server console, so only someone who operates the server can complete first-time setup. Lost it before finishing? Run `npm run admin:reset` — it prints a fresh one-time setup link. After setup, `npm run admin:reset` rotates the administrator credentials (it generates a strong password and prints it once, or takes `-- --email you@college.edu --password "…"`) and signs all administrator sessions out.

### Environment variables

| Variable                | Default                                    | Purpose |
| ----------------------- | ------------------------------------------ | ------- |
| `PORT`                  | `3000`                                     | HTTP port |
| `HOST`                  | `127.0.0.1`                                | Bind address (`0.0.0.0` on most PaaS hosts) |
| `DATABASE_URL`          | unset                                      | **Managed PostgreSQL connection string** (`postgres://user:pass@host/db?sslmode=require`). When set, all data lives in that database. |
| `EXAMX_DB`              | `data/pgdata`                              | Local directory for the embedded PostgreSQL database (used only when `DATABASE_URL` is unset), or a `postgres://` URL |
| `EXAMX_PUBLIC_URL`      | `http://localhost:<PORT>`                  | Public base URL used in the one-time setup link printed at first start |
| `EXAMX_COOKIE_SECURE`   | unset                                      | Set to `1` when serving over HTTPS to add `Secure` to the session cookie |

### Scripts

| Command               | What it does                                                              |
| --------------------- | ------------------------------------------------------------------------- |
| `npm start`           | Runs `node server.js`                                                     |
| `npm run dev`         | `node --watch server.js` (restarts on change)                             |
| `npm run admin:reset` | First-time setup pending → prints a fresh setup link. Otherwise rotates the admin credentials (or sets them with `-- --email … --password …`) and signs admin sessions out |
| `npm run db:import`   | One-time import of an old ExamX 1.0 SQLite database (`-- --from data/examx.db --to <dir|url>`) into PostgreSQL |
| `npm test`            | API/integration test suite (`node --test tests/api.test.js`, 33 tests)   |
| `npm run test:e2e`    | Full browser walkthrough with Playwright + Microsoft Edge (34 steps)    |

The E2E test resolves `playwright` via Node module resolution and launches the installed Edge (`channel: 'msedge'`); it needs Playwright available to the project or globally but does not add it as a project dependency.

---

## Database (PostgreSQL)

**All exam data — accounts, questions, answers, marks, comments, violation logs and sessions — lives in PostgreSQL tables.** ExamX never stores exam content in the browser or on a local device.

ExamX runs the same code and the same schema on two PostgreSQL engines:

| Situation | Engine | How |
| --------- | ------ | --- |
| **Deployment / production** | **Managed PostgreSQL** (any standard provider) | Set `DATABASE_URL` — the app connects with `pg` (node-postgres). Works with Neon, Supabase, Amazon RDS / Aurora, Google Cloud SQL, Azure Database for PostgreSQL, Render Postgres, Railway, Fly Postgres, or any Postgres 13+ server. |
| Local development, tests, offline demo | Embedded PostgreSQL (PGlite) | When `DATABASE_URL` is unset, the same PostgreSQL engine compiled to WebAssembly is stored in `data/pgdata` (or `EXAMX_DB`). No server to install. |

Because the database is a separate managed service reached over the network:

- storage, backups, point-in-time recovery, replication and CPU/memory of the database **scale independently** of the website process — raising web traffic load never puts exam data at risk, and growing the database never requires resizing the web host;
- the web process is stateless: you can move it between hosts, redeploy it, or run it on a PaaS with an ephemeral filesystem (Render, Railway, Fly, App Runner …) without touching exam data;
- use the provider's managed backups/snapshots (and its TLS — connection strings with `sslmode=require` are honoured; `verify-full` validates the server certificate).

Queries go through a small worker-thread bridge (`src/db-bridge.js` + `src/db-worker.js`) that keeps the app's synchronous data-access API and adds: `?` → `$n` placeholder translation, `RETURNING id` for inserts, `int8`/`numeric` → number parsing, and one automatic reconnect when a managed database closes an idle connection.

### Importing data from ExamX 1.0 (SQLite)

Earlier versions kept data in `data/examx.db`. To move it into PostgreSQL (local directory or `DATABASE_URL`):

```bash
npm run db:import -- --from data/examx.db --to data/pgdata
# or, into a managed database:
DATABASE_URL='postgres://…' npm run db:import -- --from data/examx.db
```

The import keeps every id, copies admins, faculty, students, exams, questions, submissions, answers and the violation log, marks setup as complete and advances the id sequences. It refuses to run against a database that already contains accounts or exams. Active sign-in sessions are not copied — users sign in again.

---

## Where the files and data live

| What | Where |
| --- | --- |
| Server entry point | `server.js` |
| Backend (API, auth, routes, database schema) | `src/` — `app.js`, `http.js`, `auth.js`, `crypto.js`, `db.js`, `db-bridge.js`, `db-worker.js`, `setup.js`, `exams.js`, `util.js`, `users.js`, `static.js`, `routes/` |
| Front-end (vanilla ES modules, no build step) | `public/` — `index.html`, `favicon.svg`, `css/styles.css`, `js/` (`main.js`, `api.js`, `core.js`, `ui.js`, `views/`) |
| Admin reset / recovery tool | `scripts/reset-admin.js` (`npm run admin:reset`) |
| SQLite → PostgreSQL import | `scripts/import-sqlite.js` (`npm run db:import`) |
| Hosting examples | `deploy/examx.service` (systemd), `deploy/Caddyfile` (reverse proxy + HTTPS) |
| Tests | `tests/api.test.js`, `tests/browser.e2e.mjs`, generated screenshots in `tests/screenshots/` |
| **Database — all live data** | **Managed PostgreSQL via `DATABASE_URL`** in any deployment. Without `DATABASE_URL`, a local embedded PostgreSQL database in `data/pgdata/` (override with `EXAMX_DB`). Both are excluded from git. |

There are no uploads or other external services. The `data/` folder is excluded from git, as is `.env`-style runtime state.

---

## Putting it on GitHub

The project is initialised as a git repository on `main`. `.gitignore` excludes the database (`data/`), runtime state (`.zwork/`), test screenshots and logs, so **no password hashes, student data or exam content are committed** — only code.

To publish it, create an empty repository on GitHub (no README, no .gitignore) and push:

```bash
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```

Never commit a `DATABASE_URL` with credentials or a file containing real passwords. Nothing in the source code contains an administrator password.

---

## Hosting

ExamX is one long-running Node.js process plus a PostgreSQL database. With `DATABASE_URL` pointing at a managed PostgreSQL service, the web process keeps no data of its own — no persistent disk is required.

### Option A — PaaS + managed PostgreSQL (Render, Railway, Fly.io, Koyeb …)

- Create a **managed PostgreSQL instance** with the provider (or use Neon / Supabase — any standard Postgres) and copy its connection string.
- Deploy this repository as a **Web Service** from GitHub. Build command: `npm install`; start command: `npm start`; runtime: Node 24.
- Environment: `DATABASE_URL=<your postgres connection string>`, `HOST=0.0.0.0`, `EXAMX_COOKIE_SECURE=1`, and `EXAMX_PUBLIC_URL=https://your-domain` so the setup link printed at first start is correct.
- First boot: open the deploy log, copy the `/admin/setup?code=…` link and complete the administrator setup in the browser.
- Run one web instance (session/rate-limit state is in memory). The database is sized and scaled separately from the web service.

### Option B — VPS with systemd + Caddy

Any small Linux VPS (Ubuntu/Debian) with a domain name pointed at it works. Use a managed PostgreSQL instance for the database (recommended), or a locally installed PostgreSQL server; only for a single-machine trial leave `DATABASE_URL` unset and ExamX keeps its embedded database under `/var/lib/examx/pgdata`.

```bash
# 1. Node.js 22.5+ (24 LTS recommended)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs

# 2. Service user and folders
sudo useradd --system --home-dir /opt/examx --shell /usr/sbin/nologin examx
sudo mkdir -p /opt/examx /var/lib/examx
sudo chown -R examx:examx /opt/examx /var/lib/examx

# 3. Put the project in /opt/examx, install dependencies, install the unit
cd /opt/examx && sudo -u examx npm install --omit=dev
sudo cp /opt/examx/deploy/examx.service /etc/systemd/system/examx.service
#    put DATABASE_URL in /etc/examx.env (root-owned, mode 600) and reference it from the unit
sudo systemctl daemon-reload
sudo systemctl enable --now examx

# 4. First start: read the one-time setup link from the log
journalctl -u examx -n 60
```

[`deploy/examx.service`](deploy/examx.service) runs the server as the `examx` user with `HOST=127.0.0.1`, `PORT=3000`, `EXAMX_COOKIE_SECURE=1`, and shows where to put `DATABASE_URL` / `EXAMX_DB` / `EXAMX_PUBLIC_URL`.

Then put HTTPS in front with [Caddy](https://caddyserver.com) (it requests and renews the certificate automatically):

```bash
sudo cp /opt/examx/deploy/Caddyfile /etc/caddy/Caddyfile   # edit the domain first
sudo systemctl reload caddy
```

Open ports 80 and 443 in the firewall; the app port 3000 stays bound to localhost.

### Hosting checklist

- HTTPS in front (Caddy/Let's Encrypt or the platform's TLS) and `EXAMX_COOKIE_SECURE=1` set.
- `DATABASE_URL` points at a managed PostgreSQL service with backups enabled and TLS (`sslmode=require` or stronger).
- `EXAMX_PUBLIC_URL` set to your HTTPS origin so the first-start setup link is correct.
- Complete the one-time administrator setup right after the first start — the setup code is in the server log and can be used once.
- One running web instance.

---

## What each role can do

### Admin
- Sign in with the administrator account created during the one-time setup.
- **Create** Faculty accounts (name, email, password or generated one), view them with live counts (students enrolled, exams created), and **deactivate / reactivate** them. Deactivation immediately revokes that faculty member's sessions.
- **Read-only oversight** of every class and exam across the institution — exam state, window, question count, submission counts, violation totals and whether results were released. Admins cannot create, edit, close or grade exams.
- View every student account created under each faculty member.

### Faculty
- Manage **students** in their own workspace: create (name, roll number, class/section; email auto-derived from the roll number if left blank; password generated or chosen), edit, reset password, deactivate/reactivate. Resetting a password or deactivating revokes the student's active sessions.
- Create **exams**: title, subject, class/section (picked from the sections they already teach or typed fresh), start & end window (datetime), duration in minutes, violation threshold (default 3), and any number of essay questions each with a max-marks value.
- Lifecycle **draft → live → closed**:
  - Drafts are private and fully editable (including questions).
  - Publishing makes the exam visible to students of that class/section; they can start only inside the window.
  - Closing ends the exam immediately; any in-progress attempt is locked and auto-submitted (`exam_closed_by_faculty`).
  - Drafts can be deleted; live/closed exams cannot.
- **Submissions** for each exam: student, status (in progress / submitted / auto-submitted), submitted time, violation count, grading progress. Opening a submission shows the full answers, the timestamped violation log with types, the auto-submitted flag and reason.
- **Grade** per question: marks (0 ≤ marks ≤ max marks, rounded to 2 dp) and an optional comment. Grading is locked once results are released.
- **Release results** with one button, enabled only when the release checklist is clear:
  1. the exam is **closed**,
  2. at least one submission exists,
  3. no attempt is still in progress,
  4. every answer of every submission has marks.
  Release makes marks and comments visible to **all students of that exam at once** — there is no student-by-student publish. This cannot be undone.

### Student
- See only exams that match **their faculty member and their class/section** (plus exams must not be drafts). Each exam shows as *Open now*, *Not yet open*, or *Closed*.
- **One attempt per exam.** Starting returns an attempt with a personal deadline computed server-side as `min(now + duration, exam end)`. Reloading or closing the tab and coming back **resumes the same attempt** with saved answers and the same deadline.
- **Exam room**:
  - Server-synced countdown (the client derives a clock offset from the `X-Server-Time` response header; the server is the authority for start/deadline/window).
  - Answers **autosave about every 20 seconds** (and on submit / page leave via `keepalive` fetch); a heartbeat keeps the attempt alive even with no edits.
  - **Copy, cut, paste, right-click and drag-drop are disabled** in the answer area. A paste attempt is logged as a violation.
  - **Integrity monitoring**: switching tabs, switching apps or the window losing focus are logged with timestamps. Reloads and closing the page do not count as violations (the attempt simply resumes).
  - Reaching the **violation threshold** auto-submits the attempt immediately (`violation_threshold`).
  - **Auto-submit** also happens at the personal timer (`time_limit`) or when the exam window closes, whichever comes first (`exam_window_closed`) — even mid-answer, and even if the student's browser is closed (the server sweeps overdue attempts on every API request).
  - **Manual submit** requires confirmation. After submission a confirmation page states whether it was submitted normally or auto-submitted and why.
- **Results** stay hidden until the faculty member releases them. When released, the student sees a score ring, total, per-question marks, their answer and the faculty comment. An exam the student never attempted shows no result.

---

## Data model

PostgreSQL (managed `DATABASE_URL` or embedded PGlite — identical schema). Datetimes are stored as ISO-8601 UTC strings, emails are unique case-insensitively via `lower(email)` unique indexes, and all ids are `SERIAL`. Tables:

| Table                 | Purpose / key columns |
| --------------------- | --------------------- |
| `meta`                | `key`, `value` — `admin_setup_complete`, `admin_setup_code_hash` (one-time setup state) |
| `admins`              | `name`, `email`, `password_hash` |
| `faculty`             | `name`, `email`, `password_hash`, `is_active`, `created_by_admin_id` |
| `students`            | `faculty_id`, `name`, `roll_number`, `email`, `password_hash`, `class_section`, `is_active` — unique `(faculty_id, roll_number)` |
| `exams`               | `faculty_id`, `title`, `subject`, `class_section`, `start_at`, `end_at`, `duration_minutes`, `violation_threshold` (default 3), `status` (`draft`/`live`/`closed`), `results_released_at`, `published_at`, `closed_at` |
| `exam_questions`      | `exam_id`, `position`, `question_text`, `max_marks` |
| `exam_submissions`    | `exam_id`, `student_id` (unique pair → one attempt), `status` (`in_progress`/`submitted`/`auto_submitted`), `started_at`, `deadline_at`, `submitted_at`, `auto_submitted`, `auto_submit_reason`, `violation_count` |
| `submission_answers`  | `submission_id`, `question_id`, `answer_text`, `marks_awarded`, `faculty_comment`, `updated_at` |
| `violation_log`       | `submission_id`, `exam_id`, `student_id`, `type` (`tab_switch`/`window_blur`/`paste_attempt`), `occurred_at` |
| `sessions`            | `token_hash`, `user_type`, `user_id`, `created_at`, `expires_at` |

Emails are unique across admins, faculty and students (case-insensitive). Deleting a draft exam cascades to its questions; submissions and answers cascade with their parent rows.

---

## Architecture

```
server.js               entry point: reads env, creates the app, listens, graceful shutdown
scripts/
  reset-admin.js        npm run admin:reset — issue a setup link, or rotate the admin login (prints a new password once)
  import-sqlite.js      npm run db:import — copy an ExamX 1.0 SQLite database into PostgreSQL
deploy/
  examx.service         systemd unit example (VPS)
  Caddyfile             Caddy reverse-proxy example with automatic HTTPS
src/
  app.js                request pipeline: security headers + CSP, Origin check on mutating API calls,
                        session sweep, routing, JSON error shape, static files fallback
  http.js               tiny router (:params), body parsing (1 MB cap), cookie parsing, json()
  auth.js               cookie examx_sid (HttpOnly, SameSite=Lax, 24 h, optional Secure), hashed session tokens,
                        createSession / authenticate / requireRole / revokeUserSessions
  crypto.js             scrypt password hashing + verification, random tokens, password + setup-code generators
  db.js                 PostgreSQL schema; opens managed PostgreSQL (DATABASE_URL) or embedded PGlite;
                        boot logic: existing install → setup closed, programmatic seed option, otherwise a fresh setup code
  db-bridge.js          main-thread synchronous API (exec / prepare().get/all/run) over a worker + Atomics.wait
  db-worker.js          worker thread: pg (node-postgres) or PGlite driver, ? → $n, RETURNING id, reconnects
  setup.js              one-time administrator setup: code issue/verify (hashed), completeAdminSetup (transactional)
  util.js               HttpError, validation helpers, transactions, ISO dates
  exams.js              sweepExpired(): auto-submits overdue attempts, closes expired live exams,
                        prunes sessions; serializers (publicSubmission, publicExam, studentExamState)
  users.js              cross-table email uniqueness
  routes/auth.js        admin setup-status + one-time setup endpoint, role-specific login (rate limited), logout, me
  routes/admin.js       dashboard stats, faculty create/list, activate/deactivate
  routes/faculty.js     students CRUD, exams CRUD + publish/close/delete, submit listing,
                        grading, release (with blockers), scoping to the owning faculty member
  routes/student.js     exam list/detail, start/resume, answer autosave, violations, submit,
                        results (gated by results_released_at)
  static.js             serves public/ with SPA history fallback
public/                 vanilla-JS ES-module SPA, no build step
  index.html, css/styles.css
  js/main.js            history router + auth guards per route
  js/api.js             fetch wrapper (same-origin cookies, X-Server-Time offset, 401 handling)
  js/core.js, js/ui.js  state, navigation, icons, formatters, modals, toasts, shell
  js/views/…            landing/auth, admin setup, admin, faculty dashboard, student pages, exam form,
                        exam detail, grading, exam room, results
tests/
  api.test.js           33 API/integration tests against an injectable clock
  browser.e2e.mjs       full Playwright walkthrough (incl. the one-time setup), screenshots → tests/screenshots/
```

### Security model

- **No built-in or default credentials**: the code contains no administrator password and no default admin account. A fresh database has no administrator at all; the first administrator is created through the one-time setup page using a random setup code printed only in the server console. Only the code's SHA-256 hash is stored, the code is deleted on completion, and setup can never be run again (`409 SETUP_COMPLETE`) — so nobody can later replay “first setup” to take over the real administrator account. Setup codes are rate limited per IP. `npm run admin:reset` is the operator-side recovery path and signs all admin sessions out.
- **Passwords** are hashed with scrypt (N=16384, r=8, p=1) with a per-password salt; verification is constant-time.
- **Sessions** are random 256-bit tokens stored only as SHA-256 hashes in the database, carried in an `HttpOnly`, `SameSite=Lax` cookie with a 24-hour expiry (`Secure` added when `EXAMX_COOKIE_SECURE=1`). Logout deletes the row; deactivation or password reset revokes a user's sessions immediately.
- **Role and route protection** is enforced on the server: every API route sits behind `requireRole('admin' | 'faculty' | 'student')`, and faculty endpoints verify ownership of the exam/student being touched. Client-side guards are only a UX mirror.
- **Login is role-specific** (`POST /api/auth/:role/login`) — a faculty account cannot sign in on the student screen. Failed logins are rate limited in memory (8 failures per 10 minutes per role+email+IP). Students may sign in with their college email **or** their roll number (case-insensitive; if two students share a roll number, the password decides which account is used).
- **CSRF / origin**: mutating API requests with a foreign `Origin` header are rejected with `403 BAD_ORIGIN`; cookies are `SameSite=Lax`.
- **Headers**: strict CSP (no inline scripts; Google Fonts allowed for typography), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`.
- **Database connections** should use TLS (`sslmode=require` or `verify-full` in `DATABASE_URL`); credentials stay in the environment / a root-owned env file and are never printed (startup logs show only the database host).
- **Server-side authority**: exam windows, deadlines, duration, violation thresholds, one-attempt rule, release gating and auto-submission are all decided on the server. `sweepExpired` runs on every API request, so an attempt whose deadline or window passed is auto-submitted even if the client never reports it. The client clock only drives the on-screen countdown via the `X-Server-Time` offset. A client-reported timeout submit is accepted as `time_limit` only within 2 seconds of the server-computed deadline.

---

## Rule interpretations worth knowing

- **Deadline**: `deadline_at = min(started_at + duration_minutes, exam.end_at)`. Whichever comes first triggers auto-submit (`time_limit` vs `exam_window_closed`). If the faculty member closes the exam early, in-progress attempts are locked as `exam_closed_by_faculty`.
- **One attempt**: a unique `(exam_id, student_id)` row; starting again returns the same in-progress attempt, and a finished attempt can never be restarted.
- **Violation sources**: `tab_switch` (document hidden — debounced 300 ms so a reload/close doesn't count), `window_blur` (focus loss without the tab being hidden — debounced 260 ms), `paste_attempt` (blocked paste). Copy/cut/right-click/drop are blocked but are not violations. Each violation is logged with a timestamp and increments the counter; hitting the threshold auto-submits with `violation_threshold`.
- **Release checklist** (stricter than the spec's minimum): the exam must be `closed`, have at least one submission, no attempt in progress, and every answer marked. After release, grading is locked (`409 RESULTS_RELEASED`) and the release is final.
- **Students without an attempt** simply see no result for that exam; they don't block release.
- **Exam visibility**: a student sees exams created by their own faculty member for their own `class_section` whose status is not `draft`. A live exam before its start time shows as *Not yet open* and cannot be started.
- **Validation**: marks must be 0..max_marks (2 dp), comments ≤ 2000 chars, answers ≤ 50 000 chars, passwords ≥ 8 chars, emails valid and globally unique; the violation threshold is at least 1.

---

## Tests

```bash
npm test             # 33 API tests, ~75 s (each test boots an in-memory PostgreSQL/PGlite instance)
npm run test:e2e     # 34-step browser walkthrough + screenshots (~2 min)
```

- **API suite** (`tests/api.test.js`) boots the app on an in-memory PostgreSQL (PGlite) with an **injectable clock** and covers auth/role guards, the one-time admin setup flow (setup code hashed, wrong code refused, weak password refused, setup closes forever, restart invalidates the old code, setup cannot be re-run even with no admins left), admin faculty management and deactivation, student CRUD, exam lifecycle, scoping, start/resume/one-attempt, autosave locking, violation counting and threshold auto-submit, manual submit, window-end and duration auto-submit sweeps, grading validation and locking, release blockers and release, student results visibility, and that the engine really is PostgreSQL with all tables present.
- **Browser E2E** (`tests/browser.e2e.mjs`) drives the real UI in headless Edge through the whole story — admin creates faculty, faculty adds two students and publishes two exams, one student loses violations (paste, blur, tab switch) and is auto-submitted after a reload-resume, the other submits manually, faculty grades and releases, students see results, role guards bounce, a fresh deployment walks through the one-time administrator setup in the browser (wrong code refused, setup closed afterwards, new admin signs in), and no unexpected console errors occur. Screenshots land in `tests/screenshots/`.
- The `pg` driver path used for managed PostgreSQL was exercised against a PostgreSQL wire-protocol server (`pglite-server`) during development: schema creation, `RETURNING id`, transactions, numeric parsing and error propagation.
