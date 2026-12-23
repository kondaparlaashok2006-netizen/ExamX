# ExamX

ExamX is a self-contained online essay examination platform with three roles — **Admin**, **Faculty** and **Student** — built on Node.js and **PostgreSQL**. Passwords are hashed with scrypt, sessions are server-side and cookie-based, the exam clock is server-authoritative, integrity monitoring auto-submits at the violation threshold, and grading is released to a whole class at once.

It supports **many colleges side by side**: every **administrator owns one college** — their own faculty accounts, and through them that college's students and exams — and no administrator can see or manage another administrator's college. There is **no public sign-up** and **no preset or default password anywhere in the code or database**: the bootstrap administrator is username `admin` (created at boot with no password), more administrators are added with `npm run admin:create -- --username admin1`, the Admin creates Faculty accounts, and Faculty enrol Students **with a password the faculty member chooses and keeps** (and can change any time). The first sign-in of an administrator or faculty account sets its permanent password exactly once.

A small floating **ExamX Assistant** chat is available to students and faculty for platform-usage help (never another user's answers, marks or private data; never exam answers or help during an active exam). Every page ends with the small footer credit “© ExamX — built by NIGHT”.

---

## Quick start

Requires **Node.js 22.5 or newer**.

```bash
npm install          # installs pg (managed PostgreSQL driver) and @electric-sql/pglite (embedded PostgreSQL)
npm start            # → http://localhost:3000
```

With no `DATABASE_URL` configured, ExamX stores its data in an embedded PostgreSQL database (PGlite) under `data/pgdata` so you can run it locally with no setup. **For any real deployment, point `DATABASE_URL` at a managed PostgreSQL server** (see [Database](#database-postgresql)).

### Accounts and passwords

No account ever has a preset or hard-coded password.

- **Administrators — one per college, fully separate.** Each administrator has their own username (`admin`, `admin1`, `admin2` …) and their own password. Boot creates the bootstrap account **`admin`** with `password_hash = NULL`; add further administrators from the server terminal with:

  ```bash
  npm run admin:create -- --username admin1 --name "Sunita Rao" --college "Sunrise Institute of Technology"
  ```

  Every administrator signs in at `/admin/login`, creates and manages only the faculty accounts they created, and sees only those faculty members' students and exams. Each administrator's dashboard stats and read-only oversight cover only their own college; `PATCH /api/admin/faculty/:id` answers 404 for another administrator's faculty.
- **Admin and Faculty first sign-in (once per account).** An administrator (`admin` or one created with `admin:create`) or a faculty account starts with `password_hash = NULL`. The first sign-in at `/admin/login` or `/faculty/login` — password typed, then confirmed — saves that password as the account's permanent password. The old `/admin/setup` wizard, setup codes and `meta` table no longer exist.
- **Faculty**: when the Admin creates a faculty account (name + email only, no password is set or shown), the faculty member signs in at `/faculty/login` with their email; the first password they enter (confirmed) becomes their password.
- **Students — the faculty member sets and keeps the password.** When faculty add a student they type the password (8–128 characters) along with name, roll number, class/section and email. The student signs in at `/student/login` with their email or roll number and that password straight away — there is no first-sign-in step for students. Faculty can change a student's password at any time with **Password** on the student's row (`PUT /api/faculty/students/:id/password`): the old password stops working immediately and the student's open sessions are signed out. Only a salted scrypt hash is stored — the password can be set and reset, never viewed.

How the rules are enforced on the server (`POST /api/auth/:role/login`, `PUT /api/faculty/students/:id/password`):

- an account whose `password_hash` is `NULL` goes through the first-sign-in path: `409 PASSWORD_SETUP_REQUIRED` without a confirmation, `400 PASSWORD_MISMATCH` if the confirmation differs, `400 VALIDATION_ERROR` for passwords under 8 characters — nothing is saved until a valid password + confirmation arrives;
- the password is saved with a guarded `UPDATE … WHERE password_hash IS NULL`, which flips `password_hash` from `NULL` to a salted scrypt hash and records `password_set_at`; a session is created in the same request and the response carries `first_login: true`;
- from then on the account is a normal account: the saved password is required, wrong passwords answer `401 INVALID_CREDENTIALS`, and sending a confirmation does nothing. **The login route never sets `password_hash` back to `NULL`**, so there is no way to trigger "first login" again through the login form;
- deactivated faculty/students cannot sign in (`403 ACCOUNT_DISABLED`) until reactivated;
- students get their password from their faculty member when created (required, 8–128 characters, stored as a salted scrypt hash and never returned by the API). Changing it replaces the hash, updates `password_set_at`, revokes the student's sessions, and only works for a student of the signed-in faculty member (another faculty member gets 404). Student accounts from older builds that still have `password_hash = NULL` keep the one-time first sign-in;
- passwords are only ever stored as salted scrypt hashes (`scrypt$16384$8$1$…`); nobody can read them back.

Operator tools (database from `--db`, then `DATABASE_URL`, then `data/pgdata`):

- `npm run admin:create -- --username admin1 [--name "…"] [--college "…"]` — adds a separate administrator who chooses their password at first sign-in.
- `npm run admin:reset [-- --username admin1] [-- --password "…"]` — writes a new password hash for `admin` (default) or the named administrator (generated strong password printed once, or `-- --password "…"`) and signs that administrator's sessions out. Never clears a password, so it cannot reopen first sign-in.

### Sample data (`npm run seed:demo`)

`npm run seed:demo` fills a database with one sample college for showing ExamX — safe to re-run (anything that already exists is left untouched). It creates a separate administrator (`admin1`), one faculty member, two students (with faculty-set passwords) and one live essay exam:

| Role | Sign in at | Username / email | Password |
| --- | --- | --- | --- |
| Administrator — Sunrise Institute of Technology | `/admin/login` | `admin1` | `Admin1@ExamX` |
| Faculty — Dr. Meera Krishnan | `/faculty/login` | `meera.krishnan@sunrise.edu` | `Faculty1@ExamX` |
| Student — Aarav Sharma (`CS23-014`, section `CS-301`) | `/student/login` | `aarav.sharma@sunrise.edu` (or `CS23-014`) | `Student1@ExamX` |
| Student — Sita Reddy (`CS23-015`, section `CS-301`) | `/student/login` | `sita.reddy@sunrise.edu` (or `CS23-015`) | `Student2@ExamX` |

The live exam is **“CS301 · Midterm Essay”** (Computer Science, section CS-301): open from 5 minutes before seeding for 24 hours, 45-minute attempts, violation limit 3, two essay questions worth 25 marks. The credentials above are demo values for showing the product — do not reuse them for real accounts. The same demo college is seeded on the hosted instance at **https://examx-mu.vercel.app**.

### Environment variables

| Variable                | Default                                    | Purpose |
| ----------------------- | ------------------------------------------ | ------- |
| `PORT`                  | `3000`                                     | HTTP port |
| `HOST`                  | `127.0.0.1`                                | Bind address (`0.0.0.0` on most PaaS hosts) |
| `DATABASE_URL`          | unset                                      | **Managed PostgreSQL connection string** (`postgres://user:pass@host/db?sslmode=require`). When set, all data lives in that database. |
| `EXAMX_DB`              | `data/pgdata`                              | Local directory for the embedded PostgreSQL database (used only when `DATABASE_URL` is unset), or a `postgres://` URL |
| `EXAMX_COOKIE_SECURE`   | unset                                      | Set to `1` when serving over HTTPS to add `Secure` to the session cookie |
| `VERCEL`                | set by Vercel                              | Detected automatically on Vercel: without `DATABASE_URL` the function answers `503 SERVICE_UNAVAILABLE` with a configuration message instead of using the embedded database |

On Vercel only `DATABASE_URL` (required) and `EXAMX_COOKIE_SECURE=1` (recommended) need to be set; `PORT`, `HOST` and `EXAMX_DB` do not apply to the serverless function.

### Scripts

| Command               | What it does                                                              |
| --------------------- | ------------------------------------------------------------------------- |
| `npm start`           | Runs `node server.js`                                                     |
| `npm run dev`         | `node --watch server.js` (restarts on change)                             |
| `npm run admin:create` | Adds a separate administrator (`-- --username admin1 [-- --name "…"] [-- --college "…"]`) who chooses their password at first sign-in; one per college |
| `npm run admin:reset` | Rotates an administrator password (`admin` by default, or `-- --username admin1`): prints a strong generated password once, or sets `-- --password …`), and signs that administrator's sessions out; never reopens first sign-in |
| `npm run seed:demo` | Seeds one sample college — administrator `admin1`, a faculty member, two students and a live exam (safe to re-run; demo credentials in the table above) |
| `npm run db:import`   | One-time import of an old ExamX 1.0 SQLite database (`-- --from data/examx.db --to <dir|url>`) into PostgreSQL |
| `npm test`            | API/integration test suite (`node --test tests/api.test.js`, 44 tests)  |
| `npm run test:e2e`    | Full browser walkthrough with Playwright + Microsoft Edge (38 steps)    |

The E2E test resolves `playwright` via Node module resolution and launches the installed Edge (`channel: 'msedge'`); it needs Playwright available to the project or globally but does not add it as a project dependency.

---

## Database (PostgreSQL)

**All exam data — accounts, questions, answers, marks, comments, violation logs and sessions — lives in PostgreSQL tables.** ExamX never stores exam content in the browser or on a local device.

ExamX runs the same code and the same schema on two PostgreSQL engines:

| Situation | Engine | How |
| --------- | ------ | --- |
| **Deployment / production** | **Managed PostgreSQL** (any standard provider) | Set `DATABASE_URL` — the app connects with `pg` (node-postgres). Works with Neon, Supabase, Prisma Postgres, Amazon RDS / Aurora, Google Cloud SQL, Azure Database for PostgreSQL, Render Postgres, Railway, Fly Postgres, or any Postgres 13+ server. |
| Local development, tests, offline demo | Embedded PostgreSQL (PGlite) | When `DATABASE_URL` is unset, the same PostgreSQL engine compiled to WebAssembly is stored in `data/pgdata` (or `EXAMX_DB`). No server to install. |

Because the database is a separate managed service reached over the network:

- storage, backups, point-in-time recovery, replication and CPU/memory of the database **scale independently** of the website process — raising web traffic load never puts exam data at risk, and growing the database never requires resizing the web host;
- the web process is stateless: you can move it between hosts, redeploy it, or run it on Vercel or a PaaS with an ephemeral filesystem (Render, Railway, Fly, App Runner …) without touching exam data;
- use the provider's managed backups/snapshots (and its TLS — connection strings with `sslmode=require` are honoured; `verify-full` validates the server certificate).

Queries go through a small worker-thread bridge (`src/db-bridge.js` + `src/db-worker.js`) that keeps the app's synchronous data-access API and adds: `?` → `$n` placeholder translation, `RETURNING id` for inserts, `int8`/`numeric` → number parsing, and one automatic reconnect when a managed database closes an idle connection.

Boot (schema creation, idempotent migrations and the fixed `admin` account) runs in one transaction holding a PostgreSQL advisory lock (`pg_advisory_xact_lock`). PostgreSQL's `CREATE TABLE IF NOT EXISTS` is not safe against concurrent sessions, and serverless platforms routinely cold-start several instances at the same moment; the lock lets the first instance create the schema while the others wait, then find everything already in place — no `pg_type` unique-index collisions on the first requests of a fresh deployment.

### Importing data from ExamX 1.0 (SQLite)

Earlier versions kept data in `data/examx.db`. To move it into PostgreSQL (local directory or `DATABASE_URL`):

```bash
npm run db:import -- --from data/examx.db --to data/pgdata
# or, into a managed database:
DATABASE_URL='postgres://…' npm run db:import -- --from data/examx.db
```

The import keeps every id, copies admins, faculty, students, exams, questions, submissions, answers and the violation log, and advances the id sequences. Imported administrators keep their existing passwords and the first one becomes the fixed username `admin`; the boot placeholder admin is replaced. It refuses to run against a database that already contains accounts or exams. Active sign-in sessions are not copied — users sign in again.

---

## Where the files and data live

| What | Where |
| --- | --- |
| Server entry point | `server.js` (local / Render / VPS) |
| Vercel serverless entry | `api/index.js` (one function for API + static), `vercel.json` (routes + function config), `.vercelignore` |
| Backend (API, auth, routes, database schema) | `src/` — `app.js`, `http.js`, `auth.js`, `crypto.js`, `db.js`, `db-bridge.js`, `db-worker.js`, `assistant.js`, `exams.js`, `util.js`, `users.js`, `static.js`, `routes/` |
| Front-end (vanilla ES modules, no build step) | `public/` — `index.html`, `favicon.svg`, `css/styles.css`, `js/` (`main.js`, `api.js`, `core.js`, `ui.js`, `assistant.js`, `views/`) |
| Operator tools | `scripts/create-admin.js` (`npm run admin:create` — a separate administrator per college), `scripts/reset-admin.js` (`npm run admin:reset`), `scripts/seed-demo.js` (`npm run seed:demo` — sample college for demos) |
| SQLite → PostgreSQL import | `scripts/import-sqlite.js` (`npm run db:import`) |
| Hosting examples | `vercel.json` + `api/index.js` (Vercel), `render.yaml` (Render Blueprint: web service + PostgreSQL), `deploy/examx.service` (systemd), `deploy/Caddyfile` (reverse proxy + HTTPS) |
| Tests | `tests/api.test.js`, `tests/browser.e2e.mjs`, generated screenshots in `tests/screenshots/` |
| License | `LICENSE` — proprietary, **All rights reserved**; no use without written permission (`package.json`: `"license": "SEE LICENSE IN LICENSE"`) |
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

ExamX is a Node.js web app plus a PostgreSQL database. Locally it runs as one long-running process (`server.js`); on Vercel the same code runs as a single serverless Node function (`api/index.js`). With `DATABASE_URL` pointing at a managed PostgreSQL service, the web side keeps no data of its own — no persistent disk is required.

### Option A — Vercel (recommended; ships with `vercel.json` + `api/index.js`)

The repository is ready to deploy on [Vercel](https://vercel.com):

- `api/index.js` is the single Vercel Function. It forwards every request to the same handler `server.js` serves locally, so routing, cookies, security headers, SPA fallback and static files behave identically.
- `vercel.json` routes all paths to that function and restores the original request path (`transforms: request.path`), so `/api/...` routes and page URLs arrive unchanged. `public/**` is bundled into the function (`includeFiles`); local data and tests stay out (`excludeFiles` and `.vercelignore`).
- The database must be **managed PostgreSQL** (Vercel has no persistent disk): Neon, Supabase, Prisma Postgres or any Postgres 13+ server. Set its connection string as `DATABASE_URL` — a pooled endpoint (e.g. Neon's `-pooler` host) works as-is.

**Deploy from the dashboard (GitHub):**

1. Create a PostgreSQL database and copy its connection string — for example [Neon](https://neon.tech) (free tier) or a Postgres integration from the Vercel Marketplace.
2. In [vercel.com/new](https://vercel.com/new), import the **ExamX** GitHub repository. Framework Preset: **Other** (auto-detected); leave Build Command, Output Directory and Install Command at their defaults.
3. Add **Environment Variables**:
   - `DATABASE_URL` = your PostgreSQL connection string (required)
   - `EXAMX_COOKIE_SECURE` = `1` (session cookie becomes `Secure` on Vercel's HTTPS)
4. Click **Deploy**. Pushes to `main` then redeploy automatically.
5. Open `https://<project>.vercel.app/admin/login`, sign in with username **`admin`** and type + confirm the password you want — that sets the admin password permanently (a fresh database has no preset password). Then create faculty accounts as usual.

**Deploy from the CLI:**

```bash
npm install -g vercel
vercel login
vercel env add DATABASE_URL production         # paste the PostgreSQL connection string
vercel env add EXAMX_COOKIE_SECURE production # value: 1
vercel --prod
```

Vercel notes:

- **`DATABASE_URL` is mandatory on Vercel**: without it the function has no persistent database and answers every request with a clear `503 SERVICE_UNAVAILABLE` message instead of silently falling back to a throwaway embedded database.
- The schema and the fixed `admin` account are created automatically on first request; no migration step exists. Seed data is whatever the managed database holds.
- Sessions live in PostgreSQL, so sign-in survives cold starts and redeploys. Login rate limiting is per function instance (best effort).
- Cold starts: the first request after idle time boots Node, opens the database connection and runs the schema check, so it takes a moment longer; warm requests are fast.
- Function config lives in `vercel.json` (`maxDuration: 60`, `includeFiles: public/**`, `excludeFiles: data/**`). The Node.js version follows `engines.node` (`>=22.5`) in `package.json`, which Vercel resolves to its latest supported major (Node 26.x at the time of writing); no custom runtime is required. `api/index.js` is ESM because `package.json` declares `"type": "module"`.
- The default function region is `iad1` (Washington, D.C.); change it in the project settings, or pick a database in the same region, to reduce latency.

### Option B — Render (Blueprint in `render.yaml`)

`render.yaml` in the repository root is a Render Blueprint that creates both the web service (`npm start`, `server.js`) and a PostgreSQL database and wires them together.

**Fast path — Blueprint (one click):**

1. Sign in at [dashboard.render.com](https://dashboard.render.com) (GitHub sign-in works) and click **New + → Blueprint**.
2. Pick the **ExamX** repository (this one). Render reads `render.yaml` and shows the web service `examx` and the database `examx-db`.
3. Click **Apply**. Render provisions PostgreSQL, builds with `npm install`, starts with `npm start`, and injects `DATABASE_URL` from the database automatically. `HOST=0.0.0.0`, `EXAMX_COOKIE_SECURE=1` and Node 24 are already set in the file.
4. When the deploy turns green, open `https://<your-service>.onrender.com/admin/login`. Sign in with username **`admin`** and type + confirm the password you want — that sets the admin password permanently. Then create faculty accounts and continue as usual.
5. Future pushes to `main` on GitHub redeploy automatically.

**Manual path — dashboard only (if you prefer, or if the Blueprint's `plan: free` is not accepted for PostgreSQL on your account):**

1. **New + → PostgreSQL**: pick a name (`examx-db`), region close to your users, and the free/cheapest plan you're offered. After it is created, copy the **Internal Database URL** (same region as the web service) or the **External Database URL**.
2. **New + → Web Service** → connect the GitHub repository. Settings:
   - **Runtime:** Node (Node 24)
   - **Build command:** `npm install`
   - **Start command:** `npm start`
   - **Health check path:** `/`
3. **Environment variables** on the web service:
   - `DATABASE_URL` = the database URL from step 1
   - `HOST` = `0.0.0.0`
   - `EXAMX_COOKIE_SECURE` = `1`
   - `NODE_VERSION` = `24` (optional if Render already picks Node 24)
4. **Deploy**, then open `https://<your-service>.onrender.com/admin/login` and set the admin password on first sign-in.

Render notes:

- The web service's disk is ephemeral, so **the managed database is mandatory** — without `DATABASE_URL` the app would fall back to its embedded database inside the container and lose data on every deploy. Both paths above set `DATABASE_URL`.
- The database schema and the fixed `admin` account are created automatically at first boot; no manual migration step exists.
- Free instances sleep after idle time: the first visit afterwards takes a few seconds to wake up. Render's free-tier terms change over time — if free PostgreSQL is not offered to you, use the cheapest paid plan or a free Postgres from Neon/Supabase as `DATABASE_URL`.
- Keep **one** web instance (in-memory sessions and login rate limits assume a single process).
- No build step exists for the front-end: `npm install` only fetches `pg` and the embedded PGlite module; `public/` is served as-is.

### Option C — VPS with systemd + Caddy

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

# 4. Start, then open http://<host>:3000/admin/login, username "admin" — the first sign-in sets the password
journalctl -u examx -n 60
```

[`deploy/examx.service`](deploy/examx.service) runs the server as the `examx` user with `HOST=127.0.0.1`, `PORT=3000`, `EXAMX_COOKIE_SECURE=1`, and shows where to put `DATABASE_URL` / `EXAMX_DB`.

Then put HTTPS in front with [Caddy](https://caddyserver.com) (it requests and renews the certificate automatically):

```bash
sudo cp /opt/examx/deploy/Caddyfile /etc/caddy/Caddyfile   # edit the domain first
sudo systemctl reload caddy
```

Open ports 80 and 443 in the firewall; the app port 3000 stays bound to localhost.

### Hosting checklist

- HTTPS in front (Vercel/Render platform TLS or Caddy/Let's Encrypt) and `EXAMX_COOKIE_SECURE=1` set.
- `DATABASE_URL` points at a managed PostgreSQL service with backups enabled and TLS (`sslmode=require` or stronger).
- Sign in once as `admin` right after the first deploy and set the administrator password (first sign-in only).
- One running web instance on Render/VPS (in-memory rate-limit state); on Vercel, production is served by the single deployed function.
- Never upload `data/` — `.vercelignore` already excludes it on Vercel, and it is git-ignored everywhere.

---

## What each role can do

### Admin
- Every administrator owns one college: their own username (`admin`, `admin1`, `admin2` …) and password. The first sign-in of a new administrator sets their password (confirmed once, permanent afterwards).
- **Create** Faculty accounts (name + email only — no password is set or shown; the faculty member chooses it on their first sign-in), view them with live counts (students enrolled, exams created), and **deactivate / reactivate** them. Deactivation immediately revokes that faculty member's sessions and blocks their first sign-in too. These lists cover only the signed-in administrator's own college.
- **Read-only oversight** of every class and exam in their college — exam state, window, question count, submission counts, violation totals and whether results were released. Admins cannot create, edit, close or grade exams, and never see another administrator's college.
- View every student account created under each faculty member of their college.

### Faculty
- Manage **students** in their own workspace: create (name, roll number, class/section; email auto-derived from the roll number if left blank; **password you choose**, 8–128 characters), edit, deactivate/reactivate. The student signs in with that password straight away. Use **Password** on a student's row to set a new password whenever needed — the old one stops working immediately and the student's open sessions are signed out. Passwords are stored hashed and can't be viewed; deactivating revokes the student's active sessions.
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
- **Exam notifications** (see below): alerted once when an exam starts, and once again 30 minutes before its window closes.

### Exam notifications (students)

While a student is signed in to any student page, ExamX polls `GET /api/student/notifications` every 15 seconds and shows any new alert as an in-app toast — and also as a native browser notification if the student allowed notifications for the site (the sidebar has an optional **Enable exam alerts** button that asks for permission; dismissing it keeps in-app toasts only).

- **Exam started** — when an exam window opens (`start_at` reached, exam still live), students of that class/section who have not started that exam yet are told once: *“Exam started: ‘…’ is open now — go to My exams to begin.”*
- **Ending soon** — 30 minutes before the window closes (`end_at − 30 min`), every student with an attempt still in progress is reminded once: *“Ending soon: ‘…’ closes in N min — finish and submit your answers.”*
- **Delivered once per student, per exam, per alert type.** The server records each alert in `student_notifications` (`UNIQUE (student_id, exam_id, type)` + `ON CONFLICT DO NOTHING`), so the same alert never repeats across polls, reloads or devices. A student who already started gets the ending-soon reminder but no "exam started" alert; a student who already submitted gets neither; students in other sections never see the exam's alerts. If a student first polls inside the final 30 minutes, only the ending-soon reminder is sent.
- Polling stops when the student logs out, when the session expires, or when a non-student route renders. The route is student-only (`401` anonymous, `403` faculty/admin). Native browser notifications are best-effort (browsers may require HTTPS and a user gesture; denied permission simply leaves the in-app toasts).
- Code: route in `src/routes/student.js`, table in `src/db.js`, poller in `public/js/notifications.js`, toast styles in `public/css/styles.css`.

### ExamX Assistant (floating chat, students & faculty)

A small round button in the bottom-right corner opens the **ExamX Assistant** — a floating help chat for students and faculty (not shown to admins, hidden inside the student exam room). It explains how the platform works: starting/resuming an exam, autosave, the timer, violations and auto-submission, submitting, results, signing in and first-time passwords, creating/publishing/closing exams, adding students, grading, releasing results, navigation.

- **Fixed, offline knowledge base** (`src/assistant.js`): the assistant is a deterministic intent matcher. It receives no database handle and no user records — the route itself only checks whether the signed-in student has an attempt in progress (`SELECT id FROM exam_submissions … status = 'in_progress'`). It therefore cannot reveal another user's answers, marks, violations, passwords or any other private data even if asked to.
- **Privacy refusals**: requests about other people's data (classmates' marks, the student list, "all students' answers", another user's password, database rows …) get an explicit refusal, never data.
- **Exam-content refusals**: requests for exam answers, essays, solving questions or subject tutoring are refused; the assistant only explains how ExamX works.
- **Active-exam silence**: while a student has an attempt in progress, *every* chat request — even small talk or general help — is declined with a fixed message telling them to stay in the exam room (and the widget is not rendered in the exam room at all). Chat works again as soon as the attempt is submitted.
- **Role-aware**: students get student guidance, faculty get faculty guidance, and a cross-role question answers where that feature lives. `POST /api/assistant/chat` requires a signed-in student or faculty session (401 anonymous, 403 admin), validates the message (1–1000 characters) and rate-limits to 30 questions per minute per user.
- Widget: `public/js/assistant.js`; styles in `public/css/styles.css`; route in `src/routes/assistant.js`.

### Footer credit

Every page — landing, all three login screens, student/faculty/admin workspaces, the exam briefing/room/submitted screens, results and the not-found page — ends with a small muted footer: **“© ExamX — built by NIGHT”** (`footerCredit()` in `public/js/ui.js`, styled by `.site-foot`). The old "Online SA Examination"-style watermark tag has been removed.

### Look & motion

The interface uses a natural, earthy palette — warm linen surfaces, ivory paper, deep forest-green chrome, terracotta Admin / forest-green Faculty / golden-ochre Student accents — with organic shapes and gentle motion. The **ExamX logo is a leaf mark** (leaf outline in a forest-green rounded badge) on the landing brand, the app-shell sidebar, the boot screen, the exam-room badge and the favicon. The landing hero shows only the headline and its one-line summary (the three feature bullets and the "Invitation-only access" note were removed).

- a slowly drifting soft-light backdrop (sage, sand, amber, clay) with a faint paper grain overlay;
- morphing organic blobs behind the landing hero and login aside, floating hero paper cards, and a gradient accent on the hero headline;
- staggered page-entrance animations (`.view-enter` is added by the router on each real navigation, so in-view repaints such as student search don't replay it); modals, toasts and the assistant panel open with a spring easing; cards, buttons, inputs, nav items and the assistant button have soft hover/focus micro-interactions;
- fully responsive to `prefers-reduced-motion: reduce`: drifting/floating animations stop, entrance animations and transitions collapse to instant, and smooth scrolling is turned off.

---

## Data model

PostgreSQL (managed `DATABASE_URL` or embedded PGlite — identical schema). Datetimes are stored as ISO-8601 UTC strings, emails are unique case-insensitively via `lower(email)` unique indexes, and all ids are `SERIAL`. Tables:

| Table                 | Purpose / key columns |
| --------------------- | --------------------- |
| `admins`              | `username` (unique case-insensitively — one administrator per college: `admin`, `admin1`, `admin2` …), `name`, `email` (optional), `college` (optional name of the administrator's college), `password_hash` (NULL until first sign-in), `password_set_at` |
| `faculty`             | `name`, `email`, `password_hash` (NULL until first sign-in), `password_set_at`, `is_active`, `created_by_admin_id` (the administrator whose college this faculty member belongs to) |
| `students`            | `faculty_id`, `name`, `roll_number`, `email`, `password_hash` (set by the faculty member), `password_set_at`, `class_section`, `is_active` — unique `(faculty_id, roll_number)` |
| `exams`               | `faculty_id`, `title`, `subject`, `class_section`, `start_at`, `end_at`, `duration_minutes`, `violation_threshold` (default 3), `status` (`draft`/`live`/`closed`), `results_released_at`, `published_at`, `closed_at` |
| `exam_questions`      | `exam_id`, `position`, `question_text`, `max_marks` |
| `exam_submissions`    | `exam_id`, `student_id` (unique pair → one attempt), `status` (`in_progress`/`submitted`/`auto_submitted`), `started_at`, `deadline_at`, `submitted_at`, `auto_submitted`, `auto_submit_reason`, `violation_count` |
| `submission_answers`  | `submission_id`, `question_id`, `answer_text`, `marks_awarded`, `faculty_comment`, `updated_at` |
| `violation_log`       | `submission_id`, `exam_id`, `student_id`, `type` (`tab_switch`/`window_blur`/`paste_attempt`), `occurred_at` |
| `student_notifications` | `student_id`, `exam_id`, `type` (`exam_started`/`exam_ending_soon`), `created_at` — unique `(student_id, exam_id, type)` so each alert is delivered once |
| `sessions`            | `token_hash`, `user_type`, `user_id`, `created_at`, `expires_at` |

Emails are unique across faculty and students (case-insensitive); administrators are identified only by username. Each faculty member belongs to the administrator who created them (`faculty.created_by_admin_id`), which is how each administrator's college is kept separate: students and exams belong to a faculty member, so they stay inside that college. Existing databases from earlier builds are upgraded in place at boot (idempotent `ALTER TABLE` migrations: `admins.username` added and set to `admin`, `admins.college` added, password columns relaxed to nullable, `password_set_at` added, and faculty with no `created_by_admin_id` assigned to the original administrator; `student_notifications` is a new `CREATE TABLE IF NOT EXISTS`). Deleting a draft exam cascades to its questions; submissions and answers cascade with their parent rows; notification rows cascade with their student and exam.

---

## Architecture

```
server.js               entry point (local / Render / VPS): reads env, creates the app, listens, graceful shutdown
api/
  index.js              Vercel serverless entry: one function handles API + static files via the same request handler
vercel.json             Vercel routing (all paths → api/index.js, original path restored) + function config (public bundled, data excluded)
.vercelignore           files the Vercel CLI does not upload (data/, tests/, scripts/, deploy/ …)
scripts/
  create-admin.js       npm run admin:create — add a separate administrator (one per college); first sign-in sets the password
  reset-admin.js        npm run admin:reset — set/rotate an administrator password (`admin` or `--username admin1`; prints a new one once)
  seed-demo.js          npm run seed:demo — one sample college: admin1, faculty, two students, a live exam (idempotent)
  import-sqlite.js      npm run db:import — copy an ExamX 1.0 SQLite database into PostgreSQL
deploy/
  examx.service         systemd unit example (VPS)
  Caddyfile             Caddy reverse-proxy example with automatic HTTPS
render.yaml             Render Blueprint: web service + managed PostgreSQL, DATABASE_URL wired automatically
src/
  app.js                request pipeline: security headers + CSP, Origin check on mutating API calls,
                        session sweep, routing, JSON error shape, static files fallback
  http.js               tiny router (:params), body parsing (1 MB cap), cookie parsing, json()
  auth.js               cookie examx_sid (HttpOnly, SameSite=Lax, 24 h, optional Secure), hashed session tokens,
                        createSession / authenticate / requireRole / revokeUserSessions
  crypto.js             scrypt password hashing + verification, random tokens, strong password generator (operator resets)
  db.js                 PostgreSQL schema + idempotent upgrades; opens managed PostgreSQL (DATABASE_URL) or embedded PGlite;
                        boot logic: ensures the bootstrap admin account (username `admin`, no password)
  db-bridge.js          main-thread synchronous API (exec / prepare().get/all/run) over a worker + Atomics.wait
  db-worker.js          worker thread: pg (node-postgres) or PGlite driver, ? → $n, RETURNING id, reconnects
  assistant.js          ExamX Assistant knowledge base (offline, role-aware) + privacy / exam-content guards
  util.js               HttpError, validation helpers, transactions, ISO dates
  exams.js              sweepExpired(): auto-submits overdue attempts, closes expired live exams,
                        prunes sessions; serializers (publicSubmission, publicExam, studentExamState)
  users.js              cross-table email uniqueness
  routes/auth.js        role login with one-time first sign-in password creation (admin & faculty), logout, me
  routes/admin.js       dashboard stats + faculty create/list, activate/deactivate — all scoped to the signed-in administrator's college
  routes/faculty.js     students CRUD with faculty-set passwords (+ PUT …/password to change one), exams CRUD + publish/close/delete,
                        submit listing, grading, release (with blockers), scoping to the owning faculty member
  routes/student.js     exam list/detail, start/resume, answer autosave, violations, submit,
                        results (gated by results_released_at), exam notifications (started / ending soon)
  routes/assistant.js   POST /api/assistant/chat — students & faculty only, active-exam guard, rate limit
  static.js             serves public/ with SPA history fallback
public/                 vanilla-JS ES-module SPA, no build step
  index.html, css/styles.css
  js/main.js            history router + auth guards per route
  js/api.js             fetch wrapper (same-origin cookies, X-Server-Time offset, 401 handling)
  js/core.js, js/ui.js  state, navigation, icons, formatters, modals, toasts, shell, footerCredit
  js/assistant.js       floating ExamX Assistant widget (student & faculty)
  js/notifications.js   student exam alerts poller (15 s) → toast + optional native Notification
  js/views/…            landing/auth (login + first-sign-in confirm), admin, faculty dashboard, student pages,
                        exam form, exam detail, grading, exam room, results
tests/
  api.test.js           44 API/integration tests against an injectable clock
  browser.e2e.mjs       full Playwright walkthrough (first sign-ins, student passwords, separate colleges, assistant, fresh deployment), screenshots → tests/screenshots/
```

### Security model

- **No built-in, preset or default passwords**: nothing in the source code or database contains a password. The bootstrap administrator `admin` and every faculty account are created with `password_hash = NULL`; their first sign-in sets the password permanently (chosen password confirmed — `409 PASSWORD_SETUP_REQUIRED` / `400 PASSWORD_MISMATCH` / minimum 8 characters — stored by a guarded `UPDATE … WHERE password_hash IS NULL` that records `password_set_at`). From then on the saved password is required, and the login route never sets `password_hash` back to `NULL`, so the first-sign-in step cannot be re-triggered through the login form; the old setup wizard (`/admin/setup`, setup codes) is gone. Additional administrators are created with `npm run admin:create` (each starts password-less and picks their password at first sign-in). Students never go through first sign-in: their faculty member chooses their password when enrolling them, and can change it later with `PUT /api/faculty/students/:id/password` (old password and sessions die immediately; the stored scrypt hash is replaced — it can never be viewed). Operator-side recovery: `npm run admin:reset` writes a new password hash for an administrator (`admin` by default, or `--username admin1`) and signs that administrator's sessions out.
- **Passwords** are hashed with scrypt (N=16384, r=8, p=1) with a per-password salt; verification is constant-time.
- **Sessions** are random 256-bit tokens stored only as SHA-256 hashes in the database, carried in an `HttpOnly`, `SameSite=Lax` cookie with a 24-hour expiry (`Secure` added when `EXAMX_COOKIE_SECURE=1`). Logout deletes the row; deactivation revokes a user's sessions immediately.
- **Role, college and route protection** is enforced on the server: every API route sits behind `requireRole('admin' | 'faculty' | 'student')`, faculty endpoints verify ownership of the exam/student being touched, and every admin query is scoped to `ctx.user.id` through `faculty.created_by_admin_id` — an administrator can only see or manage their own college's faculty, students and exams. Client-side guards are only a UX mirror.
- **Login is role-specific** (`POST /api/auth/:role/login`) — each administrator signs in with their own username (`admin`, `admin1` …); a faculty account cannot sign in on the student screen. Failed logins are rate limited in memory (8 failures per 10 minutes per role+identifier+IP). Students may sign in with their college email **or** their roll number (case-insensitive; if two students share a roll number, the saved password decides which account is used; with no password set yet and several matching roll numbers the login asks for the college email instead).
- **Assistant safety**: the ExamX Assistant is a fixed offline knowledge base with no access to user records; it refuses privacy-sensitive questions, refuses exam answers/subject help, is silent for the entire duration of an active exam attempt, is limited to students and faculty, and is rate limited per user.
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
- **Validation**: marks must be 0..max_marks (2 dp), comments ≤ 2000 chars, answers ≤ 50 000 chars, passwords 8–128 chars, emails valid and globally unique; the violation threshold is at least 1. Student passwords are required when the faculty member adds a student (missing → `400`, field `password`; too short → `400`) and on every password change.
- **First sign-in is per account, once — for administrators and faculty**: a pending account (no password hash) accepts the first confirmed password typed at its role's login screen and saves it permanently; a set account never reopens first sign-in. Deactivated accounts cannot claim it. A password with no confirmation is answered with `409 PASSWORD_SETUP_REQUIRED` so the login form can reveal the “Confirm password” field. **Students do not use first sign-in**: their password is chosen by their faculty member when they are enrolled (older student accounts with no password yet keep the one-time first sign-in).
- **Administrators are fully separate**: each administrator owns the faculty accounts they created; a faculty member's students and exams therefore belong to that same college. Another administrator's faculty is answered with `404` on `PATCH /api/admin/faculty/:id`, never listed in dashboards or oversight, and never counted in stats. Login emails stay globally unique across all colleges so sign-in is unambiguous.

---

## Tests

```bash
npm test             # 44 API tests, ~95 s (each test boots an in-memory PostgreSQL/PGlite instance)
npm run test:e2e     # 38-step browser walkthrough + screenshots (~2 min)
```

- **API suite** (`tests/api.test.js`) boots the app on an in-memory PostgreSQL (PGlite) with an **injectable clock** and covers auth/role guards, the first-sign-in model for administrators and faculty (bootstrap username `admin` starts password-less; confirmation required; mismatch/weak passwords refused without saving; password saved once and required afterwards; a second attempt with a confirmation is rejected; reopening the database never resets it; each faculty account sets its own password once; deactivated accounts cannot claim), administrators one per college (separate colleges: scoped dashboards, stats and oversight, 404 on another administrator's faculty, third administrator unaffected; `scripts/create-admin.js` adds `admin2` to a fresh database and it signs in beside the bootstrap admin), the demo seed (`scripts/seed-demo.js` creates `admin1`, faculty, two students and a live exam; idempotent re-run; every demo role signs in and the sample exam can be started), admin faculty management and deactivation, faculty-managed student passwords (required when enrolling, salted scrypt hash never returned, direct sign-in with no first-sign-in step, `PUT …/password` changes it, old password and sessions die immediately, validation and ownership), student CRUD, exam lifecycle, scoping, start/resume/one-attempt, autosave locking, violation counting and threshold auto-submit, manual submit, window-end and duration auto-submit sweeps, grading validation and locking, release blockers and release, student results visibility, exam notifications (student-only access, "exam started" once when the window opens, "ending soon" once at exactly 30 minutes before the end, per-section scoping, submitted/in-progress students handled separately, rows persisted in `student_notifications`), the ExamX Assistant (role access, role-aware answers, privacy refusals with real answer/mark data in the database, exam-content refusals, total silence during an active exam and recovery after submit), the Vercel serverless entry (`api/index.js` serves the SPA shell, static files, SPA fallback, 401/403 guards and the full first-login → dashboard flow through one handler; a Vercel deployment without `DATABASE_URL` answers `503 SERVICE_UNAVAILABLE` with a clear message), and that the engine really is PostgreSQL with all tables present.
- **Browser E2E** (`tests/browser.e2e.mjs`) drives the real UI in headless Edge through the whole story — admin first sign-in sets the password, admin creates faculty (no password) and faculty first sign-in sets theirs, faculty adds two students with passwords they set, changes one student's password (the interim password works, the old one stops) and sets it back, students ask the assistant (help answered, other students' data refused, assistant hidden and API blocked mid-exam), one student loses violations (paste, blur, tab switch) and is auto-submitted after a reload-resume, the other submits manually, faculty grades and releases, students see results, a second administrator (`admin2`) signs in and sees a separate, empty college, admin wrong-password rejection after the password is set, footer credit on landing/login/workspaces/exam/not-found, role guards bounce, and a fresh deployment walks through the fixed-username first sign-in and shows the old setup page is gone; the landing check asserts the removed hero points and invitation note are absent and the leaf brand mark is present, and the student dashboard asserts the "Exam started" alert toast arrives; no unexpected console errors occur. Screenshots land in `tests/screenshots/`.
- The `pg` driver path used for managed PostgreSQL was exercised against a PostgreSQL wire-protocol server (`pglite-server`) during development: schema creation, `RETURNING id`, transactions, numeric parsing and error propagation. The complete Vercel bundle was also rebuilt with Vercel's file tracer (`@vercel/nft`) into an isolated directory — containing only the traced files, `public/`, and the traced `pg` driver (no PGlite, no local `data/`) — and run against that server through the same handler checks as the serverless entry test.

---

## License

**Proprietary — All rights reserved.** ExamX is the property of Ashok Kondaparla and is protected by copyright law. **No permission is granted to use it**: without prior written permission from the copyright holder you may not use, copy, reproduce, modify, adapt, publish, distribute, sublicense, sell, rent, lease, host, deploy or otherwise make the software available, in whole or in part, in any form or by any means, commercial or non-commercial. Viewing or downloading the repository grants no license beyond viewing it on its hosting service. The full terms are in [`LICENSE`](LICENSE); `package.json` carries `"license": "SEE LICENSE IN LICENSE"`. Permission requests: see the contact link in `LICENSE`.
