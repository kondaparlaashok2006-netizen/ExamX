# ExamX

ExamX is a self-contained online essay examination platform with three roles — **Admin**, **Faculty** and **Student** — built on Node.js with zero runtime dependencies. It ships a real SQLite database, scrypt-hashed passwords, server-side session cookies, a server-authoritative exam clock, integrity monitoring with auto-submit, per-question grading, and an all-at-once results release.

There is **no public sign-up**: the administrator account is created on first run with generated credentials, the Admin creates Faculty accounts, and Faculty enrol Students.

---

## Quick start

Requires **Node.js 22.5 or newer** (uses the built-in `node:sqlite` module). No `npm install` is needed — there are no runtime dependencies.

```bash
npm start            # → http://localhost:3000
```

On first run the SQLite database is created at `data/examx.db` and a single administrator account is created. **There are no hard-coded credentials** — ExamX generates a random admin email and a strong random password and prints them in the terminal **once**:

```
First-run administrator account created — save these now, the password is shown only once:
  Email:    admin-k4m9x2ab@examx.local
  Password: XeF2-qQE4-ofoa-gC4G
```

Only a scrypt hash is stored in the database. To choose your own administrator login instead, set the environment variables below **before the first start**:

```bash
EXAMX_ADMIN_EMAIL=you@college.edu EXAMX_ADMIN_PASSWORD='your-strong-password' npm start
```

Forgot the admin password, or want to change the admin email or name? Run `npm run admin:reset` — it generates a new strong password and prints it once. You can also pass values: `npm run admin:reset -- --email you@college.edu --password "your-new-password"`. All administrator sessions are signed out when credentials change.

### Environment variables

| Variable                | Default                                    | Purpose |
| ----------------------- | ------------------------------------------ | ------- |
| `PORT`                  | `3000`                                     | HTTP port |
| `HOST`                  | `127.0.0.1`                                | Bind address (`0.0.0.0` on most PaaS hosts) |
| `EXAMX_DB`              | `data/examx.db`                            | SQLite database file path |
| `EXAMX_ADMIN_EMAIL`     | generated `admin-xxxxxxxx@examx.local`     | Admin sign-in email (first run only) |
| `EXAMX_ADMIN_PASSWORD`  | generated and printed once (min 8 chars)   | Admin password (first run only) |
| `EXAMX_ADMIN_NAME`      | `ExamX Administrator`                      | Admin display name (first run only) |
| `EXAMX_COOKIE_SECURE`   | unset                                      | Set to `1` when serving over HTTPS to add `Secure` to the session cookie |

### Scripts

| Command             | What it does                                                              |
| ------------------- | ------------------------------------------------------------------------- |
| `npm start`         | Runs `node server.js`                                                     |
| `npm run dev`       | `node --watch server.js` (restarts on change)                             |
| `npm run admin:reset` | Generates a new admin password (or sets one with `-- --email … --password …`) and signs admin sessions out |
| `npm test`          | API/integration test suite (`node --test tests/api.test.js`, 30 tests)   |
| `npm run test:e2e`  | Full browser walkthrough with Playwright + Microsoft Edge (32 steps)    |

The E2E test resolves `playwright` via Node module resolution and launches the installed Edge (`channel: 'msedge'`); it needs Playwright available to the project or globally but does not add it as a project dependency.

---

## Where the files and data live

| What | Where |
| --- | --- |
| Server entry point | `server.js` |
| Backend (API, auth, routes, database schema) | `src/` — `app.js`, `http.js`, `auth.js`, `crypto.js`, `db.js`, `exams.js`, `util.js`, `users.js`, `static.js`, `routes/` |
| Front-end (vanilla ES modules, no build step) | `public/` — `index.html`, `favicon.svg`, `css/styles.css`, `js/` (`main.js`, `api.js`, `core.js`, `ui.js`, `views/`) |
| Admin password-reset tool | `scripts/reset-admin.js` (`npm run admin:reset`) |
| Hosting examples | `deploy/examx.service` (systemd), `deploy/Caddyfile` (reverse proxy + HTTPS) |
| Tests | `tests/api.test.js`, `tests/browser.e2e.mjs`, generated screenshots in `tests/screenshots/` |
| **Database — all live data** | **`data/examx.db`** (SQLite). While the server runs there are also `data/examx.db-wal` and `data/examx.db-shm` next to it. Override with `EXAMX_DB`. |

There are no uploads or external services: accounts, exams, questions, submissions, answers, marks, comments and the violation log all live inside that single SQLite file. The `data/` folder is created automatically on first start and is excluded from git.

**Backup**: stop the server and copy `data/examx.db` (plus the `-wal` / `-shm` files if present), or with the SQLite CLI run `sqlite3 data/examx.db ".backup backup.db"`. Restore by putting the file back in `data/`.

---

## Putting it on GitHub

The project is initialised as a git repository with a first commit on `main`. `.gitignore` excludes the database (`data/`), runtime state (`.zwork/`), test screenshots and logs, so **no password hashes, student data or exam content are committed** — only code.

To publish it, create an empty repository on GitHub (no README, no .gitignore) and push:

```bash
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```

Never commit `data/examx.db*` or a file containing real credentials. Nothing in the source code contains an admin password any more.

---

## Hosting

ExamX is one long-running Node.js process with a file-based SQLite database. It needs a host that keeps Node running and provides a **persistent disk**. Serverless platforms (Vercel, Netlify Functions, Cloudflare Pages/Workers) are not suitable: the filesystem is ephemeral, so the database would vanish on every deploy.

### Option A — VPS with systemd + Caddy (recommended for real exams)

Any small Linux VPS (Ubuntu/Debian) with a domain name pointed at it works.

```bash
# 1. Node.js 22.5+ (24 LTS recommended)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs

# 2. Service user and folders
sudo useradd --system --home-dir /opt/examx --shell /usr/sbin/nologin examx
sudo mkdir -p /opt/examx /var/lib/examx
sudo chown -R examx:examx /opt/examx /var/lib/examx

# 3. Put the project in /opt/examx (git clone or copy), then install the unit
sudo cp /opt/examx/deploy/examx.service /etc/systemd/system/examx.service
sudo systemctl daemon-reload
sudo systemctl enable --now examx

# 4. First run: read the generated admin login from the log (shown once)
journalctl -u examx -n 50
```

[`deploy/examx.service`](deploy/examx.service) runs the server as the `examx` user with `HOST=127.0.0.1`, `PORT=3000`, `EXAMX_DB=/var/lib/examx/examx.db` and `EXAMX_COOKIE_SECURE=1`. To choose the admin credentials up front, uncomment the `EXAMX_ADMIN_EMAIL` / `EXAMX_ADMIN_PASSWORD` lines in the unit (first start only).

Then put HTTPS in front with [Caddy](https://caddyserver.com) (it requests and renews the certificate automatically):

```bash
sudo cp /opt/examx/deploy/Caddyfile /etc/caddy/Caddyfile   # edit the domain first
sudo systemctl reload caddy
```

Open ports 80 and 443 in the firewall; the app port 3000 stays bound to localhost.

### Option B — PaaS with a persistent disk (Render, Railway, Fly.io, Koyeb)

- Deploy as a **Web Service** from your GitHub repository.
- Build command: none needed (there are no dependencies); start command: `npm start`.
- Runtime: Node 24.
- Environment: `HOST=0.0.0.0` (platforms route traffic to `0.0.0.0`), `EXAMX_DB=/data/examx.db`, and `EXAMX_COOKIE_SECURE=1` once HTTPS is on.
- **Attach a persistent disk/volume** mounted at `/data` (name it so that `/data/examx.db` survives redeploys).
- First boot: either set `EXAMX_ADMIN_EMAIL` + `EXAMX_ADMIN_PASSWORD` in the environment (first run only), or read the generated admin login from the deploy log once.
- Run **exactly one instance**. SQLite is a single local file, so do not use multiple replicas.

### Hosting checklist

- HTTPS in front (Caddy/Let's Encrypt or the platform's TLS) and `EXAMX_COOKIE_SECURE=1` set.
- Database on a persistent disk with regular backups.
- Admin credentials chosen by you or generated — there is no default password in the code.
- One running instance only.

---

## What each role can do

### Admin
- Sign in with the administrator account created on first run.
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

SQLite (`node:sqlite`, WAL mode, foreign keys on). Tables:

| Table                 | Purpose / key columns |
| --------------------- | --------------------- |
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
  reset-admin.js        npm run admin:reset — rotate / create the admin login (prints generated password once)
deploy/
  examx.service         systemd unit example (VPS)
  Caddyfile             Caddy reverse-proxy example with automatic HTTPS
src/
  app.js                request pipeline: security headers + CSP, Origin check on mutating API calls,
                        session sweep, routing, JSON error shape, static files fallback
  http.js               tiny router (:params), body parsing (1 MB cap), cookie parsing, json()
  auth.js               cookie examx_sid (HttpOnly, SameSite=Lax, 24 h, optional Secure), hashed session tokens,
                        createSession / authenticate / requireRole / revokeUserSessions
  crypto.js             scrypt password hashing + verification, random tokens, password generators
  db.js                 schema + first-run admin bootstrap (generated or env credentials — no defaults)
  util.js               HttpError, validation helpers, transactions, ISO dates
  exams.js              sweepExpired(): auto-submits overdue attempts, closes expired live exams,
                        prunes sessions; serializers (publicSubmission, publicExam, studentExamState)
  users.js              cross-table email uniqueness
  routes/auth.js        role-specific login (rate limited), logout, me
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
  js/views/…            landing/auth, admin, faculty dashboard, student pages, exam form,
                        exam detail, grading, exam room, results
tests/
  api.test.js           30 API/integration tests against an injectable clock
  browser.e2e.mjs       full Playwright walkthrough, screenshots → tests/screenshots/
```

### Security model

- **No built-in credentials**: the code contains no admin password. On first run the admin email and password are generated randomly (or taken from `EXAMX_ADMIN_EMAIL` / `EXAMX_ADMIN_PASSWORD`), printed once to the console, and only stored as a scrypt hash. `npm run admin:reset` rotates them and signs admin sessions out.
- **Passwords** are hashed with scrypt (N=16384, r=8, p=1) with a per-password salt; verification is constant-time.
- **Sessions** are random 256-bit tokens stored only as SHA-256 hashes in the database, carried in an `HttpOnly`, `SameSite=Lax` cookie with a 24-hour expiry (`Secure` added when `EXAMX_COOKIE_SECURE=1`). Logout deletes the row; deactivation or password reset revokes a user's sessions immediately.
- **Role and route protection** is enforced on the server: every API route sits behind `requireRole('admin' | 'faculty' | 'student')`, and faculty endpoints verify ownership of the exam/student being touched. Client-side guards are only a UX mirror.
- **Login is role-specific** (`POST /api/auth/:role/login`) — a faculty account cannot sign in on the student screen. Failed logins are rate limited in memory (8 failures per 10 minutes per role+email+IP). Students may sign in with their college email **or** their roll number (case-insensitive; if two students share a roll number, the password decides which account is used).
- **CSRF / origin**: mutating API requests with a foreign `Origin` header are rejected with `403 BAD_ORIGIN`; cookies are `SameSite=Lax`.
- **Headers**: strict CSP (no inline scripts; Google Fonts allowed for typography), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`.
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
npm test             # 30 API tests, ~12 s
npm run test:e2e     # 32-step browser walkthrough + screenshots (~60 s)
```

- **API suite** (`tests/api.test.js`) boots the app on a temp SQLite file with an **injectable clock** and covers auth/role guards, first-run generated admin credentials (and the absence of built-in defaults), admin faculty management and deactivation, student CRUD, exam lifecycle, scoping, start/resume/one-attempt, autosave locking, violation counting and threshold auto-submit, manual submit, window-end and duration auto-submit sweeps, grading validation and locking, release blockers and release, and student results visibility.
- **Browser E2E** (`tests/browser.e2e.mjs`) drives the real UI in headless Edge through the whole story — admin creates faculty, faculty adds two students and publishes two exams, one student loses violations (paste, blur, tab switch) and is auto-submitted after a reload-resume, the other submits manually, faculty grades and releases, students see results, role guards bounce, and no unexpected console errors occur. Screenshots land in `tests/screenshots/`.
