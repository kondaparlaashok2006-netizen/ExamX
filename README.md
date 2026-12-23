<div align="center">

# 🍃 ExamX

### Online Essay Examination Platform

**A secure, role-based platform for creating, conducting, monitoring, grading and publishing online examinations.**

![Node.js](https://img.shields.io/badge/Node.js-22.5%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/Database-PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Frontend](https://img.shields.io/badge/Frontend-Vanilla_JS-F7DF1E?style=for-the-badge&logo=javascript&logoColor=222)
![Tests](https://img.shields.io/badge/API_Tests-44-2E8B57?style=for-the-badge)
![E2E](https://img.shields.io/badge/Browser_E2E-38_Steps-8A2BE2?style=for-the-badge)

[Overview](#-overview) · [Architecture](#-system-architecture) · [Features](#-features) · [Quick Start](#-quick-start) · [Deployment](#-deployment) · [Security](#-security-model)

</div>

---

## 🟢 Overview

ExamX is a self-contained online essay examination platform built with **Node.js** and **PostgreSQL**. It provides three separate workspaces:

| Role | Responsibility |
|---|---|
| 🟥 **Admin** | One administrator per college (separate usernames `admin`, `admin1`, `admin2` …) — creates and manages their own college's faculty accounts and monitors that college's activity. |
| 🟩 **Faculty** | Manages students (including setting and changing each student's password), creates exams, reviews submissions, grades answers and releases results. |
| 🟨 **Student** | Signs in with the password their faculty member gave them, takes assigned exams, submits answers and views results after release. |

### Core platform principles

- **Secure account setup:** no public registration and no preset/default passwords.
- **One-time password creation for administrators and faculty:** each administrator/faculty account chooses its password on its first sign-in; the step cannot be reopened. Students receive a password from their faculty member, who can change it at any time.
- **Separate colleges:** every administrator is independent — an administrator only sees and manages the faculty they created and those faculty's students and exams.
- **Server-authoritative exams:** exam windows, deadlines, timers, violation thresholds and auto-submission are controlled by the server.
- **Persistent data:** PostgreSQL stores accounts, exams, answers, marks, sessions and integrity logs.
- **Class-wide result release:** faculty release all eligible results for an exam at once.
- **Privacy-aware assistant:** the ExamX Assistant explains platform usage but does not disclose private records or provide exam answers.

> Every page displays the footer credit: **© ExamX — built by NIGHT**.

---

## 🧭 Platform at a glance

```mermaid
flowchart TB
    U["ExamX Web Platform"]
    U --> A["🟥 Admin Workspace"]
    U --> F["🟩 Faculty Workspace"]
    U --> S["🟨 Student Workspace"]

    A --> A1["Manage your college's faculty accounts"]
    A --> A2["Activate / deactivate faculty"]
    A --> A3["College-wide read-only oversight"]

    F --> F1["Manage students and their passwords"]
    F --> F2["Create and publish exams"]
    F --> F3["Review and grade submissions"]
    F --> F4["Release class results"]

    S --> S1["View eligible exams"]
    S --> S2["Start / resume one attempt"]
    S --> S3["Write and autosave answers"]
    S --> S4["View released results"]
```

---

## 🏗️ System architecture

ExamX uses a lightweight JavaScript frontend and a Node.js backend. Both local hosting and Vercel use the same application request handler.

```mermaid
flowchart TB
    B["🌐 Browser"]
    FE["Frontend — public/<br/>Vanilla JavaScript ES Modules"]
    API["HTTP Request Handler<br/>src/app.js + src/http.js"]
    AUTH["Authentication & Role Guards<br/>src/auth.js"]
    ROUTES["Role-specific API Routes"]
    LOGIC["Exam & User Logic<br/>src/exams.js · src/users.js"]
    BRIDGE["Database Bridge<br/>src/db-bridge.js"]
    WORKER["Worker Thread<br/>src/db-worker.js"]
    DB[("PostgreSQL Database")]

    B <--> FE
    FE <--> API
    API --> AUTH
    AUTH --> ROUTES
    ROUTES --> LOGIC
    LOGIC <--> BRIDGE
    BRIDGE <--> WORKER
    WORKER <--> DB

    ROUTES --> ADMIN["Admin routes"]
    ROUTES --> FAC["Faculty routes"]
    ROUTES --> STUD["Student routes"]
    ROUTES --> ASSIST["Assistant route"]
```

### Runtime and database modes

```mermaid
flowchart TD
    START["Start ExamX"] --> ENV{"DATABASE_URL configured?"}
    ENV -- "Yes" --> MANAGED["Connect using pg<br/>Managed PostgreSQL"]
    ENV -- "No" --> LOCAL{"Running on Vercel?"}
    LOCAL -- "No" --> PGLITE["Use embedded PGlite<br/>data/pgdata or EXAMX_DB"]
    LOCAL -- "Yes" --> ERROR["Return 503<br/>DATABASE_URL is required"]
    MANAGED --> BOOT["Acquire PostgreSQL advisory lock"]
    PGLITE --> BOOT
    BOOT --> SCHEMA["Create / upgrade schema"]
    SCHEMA --> ADMIN["Ensure bootstrap admin account exists"]
    ADMIN --> READY["Application ready"]
```

| Environment | Database engine | Configuration |
|---|---|---|
| Local development / offline demo | Embedded PostgreSQL (PGlite) | Leave `DATABASE_URL` unset. Data is stored under `data/pgdata` or `EXAMX_DB`. |
| Production deployment | Managed PostgreSQL | Set `DATABASE_URL` to a PostgreSQL connection string. |
| Vercel | Managed PostgreSQL required | Set `DATABASE_URL`; Vercel does not use the embedded database fallback. |

Supported managed PostgreSQL providers include Neon, Supabase, Prisma Postgres, Amazon RDS/Aurora, Google Cloud SQL, Azure Database for PostgreSQL, Render Postgres, Railway, Fly Postgres and other PostgreSQL 13+ servers.

### Request lifecycle

```mermaid
sequenceDiagram
    participant User as Browser
    participant App as ExamX Server
    participant Auth as Auth / Role Guard
    participant DB as PostgreSQL

    User->>App: HTTP request
    App->>App: Security headers and Origin checks
    App->>Auth: Authenticate session
    Auth->>DB: Validate session token hash
    DB-->>Auth: Session and account
    Auth-->>App: Authenticated role
    App->>DB: Execute authorized operation
    DB-->>App: Result
    App-->>User: JSON response / page assets
```

---

## ✨ Features

### 🟥 Admin workspace

- **One administrator per college, fully separate.** Each administrator signs in at `/admin/login` with their own username (`admin`, `admin1`, `admin2` …) and their own password.
- The bootstrap `admin` account is created at boot. Additional administrators are added from the operator terminal with `npm run admin:create -- --username admin1 --name "Sunita Rao" --college "Sunrise Institute of Technology"` (see [Multiple administrators](#-multiple-administrators-one-per-college)). A new administrator starts with no password and chooses it at first sign-in.
- An administrator only sees and manages the faculty **they created** — dashboards, stats, faculty list and oversight are all scoped to that administrator's college. Another administrator's faculty cannot be viewed, edited or deactivated (`404`).
- Set the administrator password during the first sign-in.
- Create faculty accounts using name and email; no password is assigned by Admin.
- View faculty accounts and live counts of enrolled students and created exams.
- Deactivate or reactivate faculty accounts.
- Deactivation immediately revokes the faculty member's active sessions and prevents first sign-in until reactivation.
- View college-wide classes, exams, exam windows, question counts, submissions, violation totals and result-release status — only for the administrator's own college.
- View student accounts created under each faculty member.
- Admin oversight is **read-only** for exams: Admin cannot create, edit, close or grade exams.

### 🟩 Faculty workspace

**Student management**
- Create students with name, roll number, class/section and a **password the faculty member sets** (8–128 characters, required).
- Add an email address; if omitted, it is auto-derived from the roll number.
- Edit, deactivate and reactivate student accounts.
- **The faculty member keeps each student's password**: it is stored hashed and can never be viewed, but the owning faculty member can change it any time with the **Password** action on the Students page. Changing it signs the student out and the old password stops working immediately.
- Students never go through first sign-in: they sign in directly with the password their faculty member gave them.
- Deactivation revokes active student sessions.

**Exam creation and management**
- Set exam title, subject, class/section, start time, end time and duration.
- Configure a violation threshold (default: `3`).
- Add any number of essay questions and define maximum marks for each.
- Choose a class/section already taught or enter a new one.

**Exam lifecycle**

```mermaid
flowchart LR
    D["📝 Draft"] -->|"Publish"| L["🟢 Live"]
    L -->|"Close / window ends"| C["🔒 Closed"]
    C -->|"All release conditions met"| R["📊 Results released"]
```

- Draft exams are private and editable, including their questions.
- Publishing makes an exam visible to students in its class/section.
- Students can start only during the configured exam window.
- Closing an exam locks and auto-submits every in-progress attempt with reason `exam_closed_by_faculty`.
- Draft exams can be deleted; live and closed exams cannot.

**Submission review and grading**
- Review each submission's student, status, submission time, violation count and grading progress.
- Inspect complete answers and timestamped violation logs.
- Award marks per question, within the configured maximum, rounded to two decimal places.
- Add an optional faculty comment to each answer.
- Grading becomes locked after results are released.

**Result release conditions**

All conditions must be satisfied before the release action becomes available:

1. The exam is **closed**.
2. At least one submission exists.
3. No attempt remains in progress.
4. Every answer in every submission has marks.

Results and comments become visible to all students of that exam at once. Release is final and cannot be undone.

### 🟨 Student workspace

- View only non-draft exams created by the student's own faculty member for their class/section.
- Exam status is shown as **Open now**, **Not yet open** or **Closed**.
- One attempt is allowed per exam.
- Reloading or reopening the page resumes the same in-progress attempt with saved answers and the original deadline.
- View results only after faculty release.

### 🧪 Student exam flow

```mermaid
flowchart TD
    LOGIN["Student signs in"] --> LIST["View My Exams"]
    LIST --> CHECK{"Exam is live<br/>and inside its window?"}
    CHECK -- "No" --> WAIT["Wait until exam opens"]
    WAIT --> LIST
    CHECK -- "Yes" --> START["Start or resume attempt"]
    START --> ROOM["Exam room"]
    ROOM --> SAVE["Answers autosave"]
    SAVE --> MONITOR["Server checks time and violations"]
    MONITOR --> DECISION{"Submit condition reached?"}
    DECISION -- "No" --> ROOM
    DECISION -- "Yes" --> SUBMIT["Submit / auto-submit"]
    SUBMIT --> HIDDEN["Wait for faculty grading and release"]
    HIDDEN --> RESULT["View marks and comments"]
```

**Exam room behaviour**
- Countdown is synchronized with server time using the `X-Server-Time` response header.
- Answers autosave approximately every 20 seconds and on submit/page leave using `keepalive` fetch.
- A heartbeat keeps the attempt alive even when the student has not edited an answer.
- Copy, cut, paste, right-click and drag-and-drop are disabled in the answer area.
- Paste attempts are logged as violations.
- Tab switches and loss of window focus are logged with timestamps.
- Reloading or closing the page does not count as a violation; the attempt resumes.
- Reaching the violation threshold immediately auto-submits the attempt.
- Auto-submit also occurs when the personal timer expires or the exam window closes, whichever comes first.
- The server sweeps overdue attempts on every API request, so a closed browser does not prevent server-side auto-submission.
- Manual submission requires confirmation.

### 🔔 Exam notifications

While a student is signed in, ExamX polls `GET /api/student/notifications` every 15 seconds.

| Alert | When it is sent |
|---|---|
| **Exam started** | Once when the exam window opens, if the student has not started the exam. |
| **Ending soon** | Once, 30 minutes before the exam window closes, for students with an attempt still in progress. |

- Alerts appear as in-app toasts.
- Native browser notifications are also used when the student grants permission.
- Each alert is delivered once per student, per exam and per alert type.
- Notification records are persisted in `student_notifications`.
- Students from other sections do not receive the alert.
- A student who has already submitted receives neither alert.
- Polling stops on logout, session expiry or when a non-student route renders.

### 💬 ExamX Assistant

A small floating help chat is available to **students and faculty**. It is not shown to Admin and is hidden inside the student exam room.

The assistant can explain:
- Signing in and setting a first-time password.
- Starting or resuming an exam.
- Autosave, timers, violations and auto-submission.
- Submitting answers and viewing released results.
- Creating, publishing and closing exams.
- Adding students, grading and releasing results.
- Platform navigation.

**Assistant boundaries**
- Uses a fixed offline knowledge base and deterministic intent matching.
- Does not receive a database handle or user records.
- Refuses requests for other users' answers, marks, passwords or private information.
- Refuses exam answers, essay writing and subject tutoring.
- Declines every chat request while a student has an active exam attempt.
- Requires a signed-in student or faculty session.
- Validates messages to 1–1000 characters and rate-limits to 30 questions per minute per user.

### 🎨 Interface and visual design

ExamX uses a natural, earthy visual palette:

| Area | Accent |
|---|---|
| Shared interface | Warm linen, ivory paper and deep forest green |
| Admin | Terracotta |
| Faculty | Forest green |
| Student | Golden ochre |

Other interface details:
- Leaf-mark ExamX logo across the landing page, app sidebar, boot screen, exam room and favicon.
- Soft-light background with sage, sand, amber and clay tones.
- Organic shapes, floating cards and subtle page transitions.
- Hover and focus micro-interactions for cards, buttons, inputs and navigation.
- Responsive layout.
- Respects `prefers-reduced-motion: reduce` by stopping decorative movement and reducing transitions.

---

## 🔐 Account creation and first sign-in

There is **no public sign-up** and **no preset or default password** anywhere in the application or database.

| Account | Created by | First sign-in identifier | Password |
|---|---|---|---|
| Admin | Bootstrap `admin` created at boot; `admin1`, `admin2` … added by the operator with `npm run admin:create -- --username <name>` | Their own username | Chosen at first sign-in (one-time setup) |
| Faculty | Admin | Email | Chosen at first sign-in (one-time setup) |
| Student | Faculty | Email or roll number | Set by the faculty member when the student is created; can be changed any time |

### One-time password setup (administrators and faculty)

Administrator and faculty accounts are created with `password_hash = NULL`. On the first sign-in, the account holder enters and confirms a password. That password is saved as a salted scrypt hash.

```mermaid
flowchart TD
    A["Account created<br/>password_hash = NULL"] --> B["User opens role login"]
    B --> C["Enter new password"]
    C --> D{"Confirmation supplied?"}
    D -- "No" --> E["409 PASSWORD_SETUP_REQUIRED"]
    D -- "Yes" --> F{"Passwords match<br/>and meet validation?"}
    F -- "No" --> G["400 validation / mismatch error"]
    F -- "Yes" --> H["Guarded UPDATE<br/>WHERE password_hash IS NULL"]
    H --> I["Save salted scrypt hash<br/>and password_set_at"]
    I --> J["Create session"]
    J --> K["Normal sign-in from now on"]
```

Rules (one-time setup applies to administrator and faculty accounts):
- Password length is 8–128 characters.
- A mismatch returns `400 PASSWORD_MISMATCH`.
- Missing confirmation returns `409 PASSWORD_SETUP_REQUIRED`.
- Invalid or too-short passwords return `400 VALIDATION_ERROR`.
- The guarded update saves the password only while `password_hash IS NULL`.
- A set password is never changed by the first-sign-in flow.
- Deactivated faculty/students cannot claim first sign-in until reactivated.
- Passwords cannot be read back.

**Students do not use first sign-in.** The faculty member chooses the student's password when creating the student (`POST /api/faculty/students` requires `password`, 8–128 characters) and can change it any time with `PUT /api/faculty/students/:id/password` (or the **Password** button on the Students page). The new password replaces the stored scrypt hash and the student's sessions are revoked, so the old password stops working immediately. Student accounts imported from older versions with no password yet keep the one-time first sign-in.

**Administrator recovery:** `npm run admin:reset` writes a new password hash for the bootstrap `admin` account and signs out its sessions; `npm run admin:reset -- --username admin1` does the same for another administrator. It never clears the password hash or reopens first sign-in.

---

## 🏫 Multiple administrators (one per college)

ExamX supports **any number of completely separate administrators**, one per college:

| Administrator | Username | College (optional) | Password |
|---|---|---|---|
| Bootstrap | `admin` | — | Chosen at first sign-in |
| College A | `admin1` | e.g. `Sunrise Institute of Technology` | Chosen at first sign-in |
| College B | `admin2` | e.g. `Greenwood College` | Chosen at first sign-in |

Create an administrator from the operator terminal (the machine with database access):

```bash
# Local database (data/pgdata)
npm run admin:create -- --username admin1 --name "Sunita Rao" --college "Sunrise Institute of Technology"

# Managed PostgreSQL (any deployment — local shell or Vercel CLI)
DATABASE_URL='postgres://…' npm run admin:create -- --username admin1 --name "Sunita Rao" --college "Sunrise Institute of Technology"
```

The command prints the new administrator's username and tells you the password is not set yet — the first sign-in at `/admin/login` chooses it (exactly like the bootstrap `admin`).

How separation works:
- Each faculty account records the administrator who created it (`faculty.created_by_admin_id`). Students and exams belong to a faculty member, so they automatically belong to that college.
- An administrator's dashboard, stats, faculty list, oversight page and `PATCH /api/admin/faculty/:id` only ever touch faculty with `created_by_admin_id = <that administrator>`. Another administrator's faculty returns `404` and is never counted or listed.
- The admin workspace header shows the college name (`Administration · <college>`) and `@username · <college>` in the sidebar.
- There is no in-app screen for creating administrators — administrators never see or manage each other. Adding an administrator is an operator action.
- Login emails stay globally unique across all colleges/faculty/students so sign-in is unambiguous.

---

## 🧪 Sample data for demos (`npm run seed:demo`)

`scripts/seed-demo.js` creates one ready-to-show college (idempotent — safe to run again; existing rows are skipped):

```bash
npm run seed:demo                                    # local database (data/pgdata)
DATABASE_URL='postgres://…' npm run seed:demo        # any managed PostgreSQL database
# or: node scripts/seed-demo.js --db 'postgres://…'
```

| Role | Name | Username / identifier | Password |
|---|---|---|---|
| Admin | Sunita Rao — Sunrise Institute of Technology | `admin1` | `Admin1@ExamX` |
| Faculty | Dr. Meera Krishnan | `meera.krishnan@sunrise.edu` | `Faculty1@ExamX` |
| Student | Aarav Sharma (`CS23-014`) | `aarav.sharma@sunrise.edu` or roll `CS23-014` | `Student1@ExamX` |
| Student | Sita Reddy (`CS23-015`) | `sita.reddy@sunrise.edu` or roll `CS23-015` | `Student2@ExamX` |

It also creates section `CS-301` and the live exam **CS301 · Midterm Essay** (Computer Science, 45 minutes, 2 essay questions) so the full student flow works immediately. The same sample college is seeded on the live site https://examx-mu.vercel.app.

---

## 🚀 Quick start

### Requirements

- **Node.js 22.5 or newer**
- npm
- No local PostgreSQL installation is needed for local development because ExamX can use embedded PGlite.

### Install and run

```bash
# 1. Install dependencies
npm install

# 2. (Optional) Seed a sample college with demo logins
#    admin1 / Admin1@ExamX, faculty, two students and a live exam
npm run seed:demo

# 3. Start ExamX
npm start

# 4. Open the application
# http://localhost:3000
```

When `DATABASE_URL` is not configured, local data is stored in `data/pgdata`. Demo credentials are listed under [Sample data](#-sample-data-for-demos-npm-run-seeddemo).

> **Production note:** For a real deployment, configure `DATABASE_URL` to use managed PostgreSQL. Do not rely on an embedded database on hosts with ephemeral filesystems.

### Available scripts

| Command | Purpose |
|---|---|
| `npm start` | Starts `node server.js`. |
| `npm run dev` | Starts with `node --watch server.js`. |
| `npm run admin:create -- --username admin1 [--name …] [--college …]` | Adds a separate administrator (one per college); first sign-in sets the password. |
| `npm run admin:reset [-- --username admin1]` | Rotates the password of an administrator (default `admin`) and signs that administrator's sessions out. |
| `npm run seed:demo` | Seeds one sample college (admin1, faculty, two students, live exam) — idempotent; used for demos. |
| `npm run db:import` | Imports an older ExamX 1.0 SQLite database into PostgreSQL. |
| `npm test` | Runs the API/integration test suite (44 tests). |
| `npm run test:e2e` | Runs the Playwright + Microsoft Edge browser walkthrough (38 steps). |

The E2E test resolves Playwright through Node module resolution and launches installed Microsoft Edge using `channel: 'msedge'`. Playwright must be available to the project or globally; it is not added as a project dependency by this command.

---

## ⚙️ Environment variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port. |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` on most PaaS hosts. |
| `DATABASE_URL` | Unset | Managed PostgreSQL connection string, e.g. `postgres://user:pass@host/db?sslmode=require`. |
| `EXAMX_DB` | `data/pgdata` | Local embedded database directory when `DATABASE_URL` is unset, or a PostgreSQL URL. |
| `EXAMX_COOKIE_SECURE` | Unset | Set to `1` when serving over HTTPS to add the `Secure` cookie attribute. |
| `VERCEL` | Set by Vercel | Automatically detected. Vercel returns `503 SERVICE_UNAVAILABLE` if `DATABASE_URL` is missing. |

**Vercel configuration:** set `DATABASE_URL` (required) and `EXAMX_COOKIE_SECURE=1` (recommended). `PORT`, `HOST` and `EXAMX_DB` do not apply to the serverless function.

---

## 🗄️ Database — PostgreSQL

All application data is stored in PostgreSQL tables, including:
- Accounts and password hashes.
- Exams and questions.
- Submissions and answers.
- Marks and faculty comments.
- Violation logs and student notifications.
- Server-side sessions.

ExamX uses the same application code and schema with managed PostgreSQL and embedded PGlite.

### Why managed PostgreSQL in production?

- Database storage, backups, recovery, replication and compute scale independently from the web service.
- The web process can be redeployed or moved without moving exam data.
- The web service can run on platforms with ephemeral filesystems.
- Provider-managed backups and snapshots can protect persistent data.
- TLS is supported through PostgreSQL connection strings using `sslmode=require`; `verify-full` validates the server certificate.

### Database worker bridge

Database access passes through:
- `src/db-bridge.js` — synchronous main-thread API over a worker.
- `src/db-worker.js` — worker-thread database driver.

The bridge handles `?` to `$n` placeholder translation, `RETURNING id` for inserts, `int8`/`numeric` parsing and one automatic reconnect when a managed database closes an idle connection.

### Safe database boot

Schema creation, idempotent migrations and the bootstrap `admin` account are initialized inside a transaction protected by a PostgreSQL advisory lock (`pg_advisory_xact_lock`). This coordinates simultaneous startup instances and avoids concurrent schema-creation collisions. Existing databases are upgraded in place at boot: `admins.college` is added, and any faculty without an owner is assigned to the original administrator.

### Import an ExamX 1.0 SQLite database

```bash
# Import to a local PostgreSQL/PGlite directory
npm run db:import -- --from data/examx.db --to data/pgdata

# Import into a managed PostgreSQL database
DATABASE_URL='postgres://…' npm run db:import -- --from data/examx.db
```

The import:
- Preserves existing IDs.
- Copies admins, faculty, students, exams, questions, submissions, answers and violation logs.
- Advances ID sequences.
- Preserves imported administrator passwords; the first imported administrator becomes username `admin`.
- Refuses to run if the target database already contains accounts or exams.
- Does not copy active sessions; users must sign in again.

---

## 🧱 Data model

All IDs use `SERIAL`. Datetimes are stored as ISO-8601 UTC strings. Email uniqueness is case-insensitive through `lower(email)` unique indexes.

| Table | Purpose |
|---|---|
| `admins` | Administrator `username` (unique, e.g. `admin`, `admin1`, `admin2` — one per college), name, optional email, optional `college` name, password hash and password-set timestamp. |
| `faculty` | Faculty identity, email, password state, active status and creating admin (`created_by_admin_id` — the college they belong to). |
| `students` | Faculty ownership, name, roll number, email, password hash set by the faculty member, class/section and active status. |
| `exams` | Exam details, schedule, duration, violation threshold, lifecycle status and release timestamps. |
| `exam_questions` | Question text, order and maximum marks. |
| `exam_submissions` | One attempt per student/exam, deadline, status, submission details and violation count. |
| `submission_answers` | Student answers, awarded marks, faculty comments and update time. |
| `violation_log` | Timestamped `tab_switch`, `window_blur` and `paste_attempt` records. |
| `student_notifications` | Exam-started and ending-soon alerts, unique per student/exam/type. |
| `sessions` | Hashed session token, user type, user ID, creation and expiry timestamps. |

Additional database rules:
- Student roll numbers are unique within a faculty member.
- Faculty and student emails are globally unique, case-insensitively.
- Administrators are separate: an administrator's faculty is everything with `faculty.created_by_admin_id = admins.id`.
- Deleting a draft exam cascades to its questions.
- Submissions and answers cascade with their parent rows.
- Notification rows cascade with their student and exam.
- Existing databases are upgraded at boot using idempotent migrations.

---

## 🗂️ Project structure

```text
ExamX/
│
├── api/
│   └── index.js                 # Vercel serverless entry point
│
├── deploy/
│   ├── examx.service            # systemd service example
│   └── Caddyfile                # Reverse proxy and HTTPS example
│
├── public/
│   ├── index.html               # Frontend HTML shell
│   ├── favicon.svg              # ExamX leaf icon
│   ├── css/
│   │   └── styles.css           # Interface styling
│   └── js/
│       ├── main.js              # History router and auth guards
│       ├── api.js               # Fetch wrapper and server-time offset
│       ├── core.js              # Shared state and utilities
│       ├── ui.js                # Components, shell, modals and footer
│       ├── assistant.js         # Floating assistant widget
│       ├── notifications.js     # Student notification poller
│       └── views/               # Role pages, exam room and results
│
├── scripts/
│   ├── create-admin.js          # Add a separate administrator (one per college)
│   ├── reset-admin.js           # Administrator password recovery (--username)
│   ├── seed-demo.js             # Sample college for demos (idempotent)
│   └── import-sqlite.js         # SQLite to PostgreSQL import
│
├── src/
│   ├── app.js                   # Request pipeline and security checks
│   ├── http.js                  # Router, body and cookie parsing
│   ├── auth.js                  # Sessions and role authentication
│   ├── crypto.js                # scrypt and token utilities
│   ├── db.js                    # Schema, migrations and DB selection
│   ├── db-bridge.js             # Main-thread database bridge
│   ├── db-worker.js             # PostgreSQL / PGlite worker
│   ├── assistant.js              # Offline assistant knowledge base
│   ├── exams.js                 # Exam lifecycle and deadline sweeps
│   ├── users.js                 # User uniqueness helpers
│   ├── util.js                  # Validation and shared utilities
│   ├── static.js                # Static files and SPA fallback
│   └── routes/
│       ├── auth.js              # Login, logout and current user
│       ├── admin.js             # College-scoped faculty administration (own admin only)
│       ├── faculty.js           # Students (faculty-set passwords) and password changes, exams and grading
│       ├── student.js           # Attempts, answers and results
│       └── assistant.js         # Assistant API
│
├── tests/
│   ├── api.test.js              # 44 API/integration tests
│   ├── browser.e2e.mjs          # 38-step browser walkthrough
│   └── screenshots/             # Generated E2E screenshots
│
├── data/                        # Local database (git-ignored)
├── server.js                    # Local / Render / VPS entry point
├── vercel.json                  # Vercel routing and function config
├── .vercelignore                # Vercel upload exclusions
├── render.yaml                  # Render Blueprint
├── package.json                 # Dependencies and npm scripts
├── .gitignore                   # Runtime and secret exclusions
└── README.md                    # Project documentation
```

---

## ☁️ Deployment

ExamX supports Vercel, Render and a Linux VPS. In every production deployment, configure a persistent PostgreSQL database through `DATABASE_URL`.

### Option A — Vercel

The repository includes `api/index.js`, `vercel.json` and `.vercelignore`.

**Deployment steps**

1. Create a managed PostgreSQL database, for example with Neon, Supabase or a Vercel Marketplace integration.
2. Copy the database connection string.
3. Open [Vercel New Project](https://vercel.com/new) and import the ExamX project repository.
4. Choose **Other** as the Framework Preset. Keep the default build, output and install settings.
5. Add these environment variables:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | Your PostgreSQL connection string |
   | `EXAMX_COOKIE_SECURE` | `1` |

6. Deploy the project.
7. Open `https://<project>.vercel.app/admin/login`.
8. Sign in as `admin` and set the administrator password during the first sign-in.
9. Create faculty accounts.

**CLI deployment**

```bash
npm install -g vercel
vercel login
vercel env add DATABASE_URL production
vercel env add EXAMX_COOKIE_SECURE production
# Enter 1 for EXAMX_COOKIE_SECURE
vercel --prod
```

**Vercel notes**
- `DATABASE_URL` is mandatory. Without it, the function returns `503 SERVICE_UNAVAILABLE`.
- Schema and the bootstrap admin account are initialized automatically on the first request.
- To add a college administrator or the sample demo college on Vercel, run the operator scripts against the production database from a local shell (get `DATABASE_URL` with `vercel env pull` or the Neon dashboard): `vercel env pull .env.local && node --env-file=.env.local scripts/create-admin.js --username admin1 --college "…"` or `node --env-file=.env.local scripts/seed-demo.js`.
- Sessions are stored in PostgreSQL and survive cold starts and redeployments.
- Login rate limiting is per function instance (best effort).
- The first request after an idle period may take longer due to a cold start.
- Function configuration is in `vercel.json`; the Node.js requirement is `>=22.5` in `package.json`.
- The default function region is `iad1`; choose a region close to the database/users where appropriate.

### Option B — Render

The repository contains `render.yaml`, a Blueprint that provisions the web service and PostgreSQL database.

**Blueprint deployment**

1. Sign in at [Render Dashboard](https://dashboard.render.com).
2. Select **New + → Blueprint**.
3. Connect and select the ExamX repository.
4. Review the web service `examx` and database `examx-db`.
5. Select **Apply**.
6. Wait for the web service to deploy.
7. Open `https://<your-service>.onrender.com/admin/login`.
8. Sign in as `admin` and set the password on first sign-in.

**Manual deployment**

1. Create a PostgreSQL database in Render and copy its Internal Database URL (preferred when both services are in the same region) or External Database URL.
2. Create a **Web Service** and connect the ExamX repository.
3. Configure:

   | Setting | Value |
   |---|---|
   | Runtime | Node |
   | Node version | 24 |
   | Build command | `npm install` |
   | Start command | `npm start` |
   | Health check path | `/` |

4. Add environment variables:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | Render PostgreSQL URL |
   | `HOST` | `0.0.0.0` |
   | `EXAMX_COOKIE_SECURE` | `1` |
   | `NODE_VERSION` | `24` (optional if already selected) |

5. Deploy and open `/admin/login` on the generated service URL.

**Render notes**
- The web service filesystem is ephemeral; persistent managed PostgreSQL is required.
- Free instances may sleep after inactivity, so the first request can take a few seconds to wake.
- Render plan availability and free-tier terms can change. If free PostgreSQL is unavailable, use an available plan or an external free PostgreSQL provider.
- Keep one web instance because in-memory session-related rate-limit state assumes a single process.
- No frontend build step is required; `public/` is served as-is.

### Option C — Linux VPS with systemd and Caddy

Use an Ubuntu/Debian VPS with a domain pointed to the server. Managed PostgreSQL is recommended. A local PostgreSQL installation is also possible. For a single-machine trial, the embedded database can be stored at `/var/lib/examx/pgdata`.

```bash
# 1. Install Node.js 24
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs

# 2. Create the service account and folders
sudo useradd --system --home-dir /opt/examx --shell /usr/sbin/nologin examx
sudo mkdir -p /opt/examx /var/lib/examx
sudo chown -R examx:examx /opt/examx /var/lib/examx

# 3. Place the project in /opt/examx and install production dependencies
cd /opt/examx
sudo -u examx npm install --omit=dev

# 4. Install the systemd unit
sudo cp /opt/examx/deploy/examx.service /etc/systemd/system/examx.service

# 5. Put DATABASE_URL in /etc/examx.env
#    Make the file root-owned with permissions 600,
#    and reference it from the service unit.

sudo systemctl daemon-reload
sudo systemctl enable --now examx

# 6. Check service logs
journalctl -u examx -n 60
```

Then configure Caddy. Edit the domain in the Caddyfile before reloading:

```bash
sudo cp /opt/examx/deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Open ports **80 and 443** in the firewall. Keep the application port `3000` bound to localhost.

### Production deployment checklist

- [ ] HTTPS is enabled through the hosting platform or Caddy.
- [ ] `EXAMX_COOKIE_SECURE=1` is set.
- [ ] `DATABASE_URL` points to persistent managed PostgreSQL.
- [ ] Database backups are enabled.
- [ ] PostgreSQL TLS is enabled (`sslmode=require` or stronger).
- [ ] Admin signs in once and sets the permanent password.
- [ ] Only one web instance is used on Render/VPS.
- [ ] The `data/` directory is not uploaded or committed.
- [ ] No credentials or real passwords are committed to Git.

---

## 🛡️ Security model

| Area | Protection |
|---|---|
| Password storage | Salted scrypt hashes; passwords are never stored in plaintext. |
| Sessions | Random 256-bit tokens; only SHA-256 token hashes are stored in PostgreSQL. |
| Cookies | `HttpOnly`, `SameSite=Lax`, 24-hour expiry and optional `Secure`. |
| Role access | Server-side `requireRole('admin' | 'faculty' | 'student')`. |
| Faculty ownership | Faculty routes verify ownership of the student/exam being accessed; student passwords can only be changed by the owning faculty member. |
| College separation | Admin routes are scoped to the signed-in administrator (`faculty.created_by_admin_id = ctx.user.id`); another administrator's faculty is `404`. |
| Student passwords | Set by the owning faculty member (8–128 chars, salted scrypt hash, never returned); changing one revokes the student's sessions. |
| Login protection | In-memory rate limit: 8 failures per 10 minutes per role, identifier and IP. |
| Origin checks | Mutating requests with a foreign `Origin` are rejected with `403 BAD_ORIGIN`. |
| Browser headers | CSP, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: same-origin`. |
| Database transport | Use TLS with `sslmode=require` or `verify-full`. |
| Exam authority | Server decides deadlines, windows, attempts, thresholds, release and auto-submit. |
| Assistant privacy | Fixed offline knowledge base; no access to user records or exam answers. |

### Session details

- Session tokens are random 256-bit values.
- Only SHA-256 hashes of tokens are stored in the database.
- The browser receives an `HttpOnly`, `SameSite=Lax` cookie named `examx_sid`.
- Sessions expire after 24 hours.
- `EXAMX_COOKIE_SECURE=1` adds the `Secure` cookie attribute.
- Logout deletes the session row.
- Deactivating an account revokes that user's sessions immediately.

### Server-authoritative exam integrity

The browser displays the countdown, but the server decides whether an attempt is still valid.

- The personal deadline is `min(started_at + duration_minutes, exam.end_at)`.
- The server sweeps overdue attempts on every API request.
- A client-reported timeout is accepted as `time_limit` only within 2 seconds of the server-computed deadline.
- A faculty-closed exam locks active attempts with `exam_closed_by_faculty`.

---

## 📏 Important rule interpretations

| Rule | Behaviour |
|---|---|
| Personal deadline | `min(started_at + duration_minutes, exam.end_at)`. |
| One attempt | Unique `(exam_id, student_id)` pair. A completed attempt cannot restart. |
| Resume | An in-progress attempt returns the same saved answers and deadline. |
| Tab switch | `document.hidden`, debounced by 300 ms. |
| Window focus loss | `window_blur`, debounced by 260 ms. |
| Paste | Blocked and logged as a violation. |
| Copy / cut / right-click / drop | Blocked, but not counted as violations. |
| Violation threshold | Reaching the configured threshold auto-submits the attempt. |
| Result release | Requires closed exam, at least one submission, no in-progress attempt and all answers marked. |
| After release | Grading is locked and release cannot be undone. |
| No attempt | A student who never attempted an exam sees no result and does not block release. |
| Exam visibility | Only non-draft exams belonging to the student's faculty and class/section are visible. |

### Validation limits

- Marks: `0` to the question's `max_marks`, rounded to two decimal places.
- Faculty comments: maximum 2,000 characters.
- Answers: maximum 50,000 characters.
- Passwords (first sign-in and student passwords): 8–128 characters. A student's password is required when the faculty member creates the student.
- Student passwords are set/reset by the owning faculty member (`PUT /api/faculty/students/:id/password`); they can never be viewed.
- Emails: valid format and globally unique, case-insensitively.
- Violation threshold: at least `1`.

---

## 🧪 Testing and verification

### Run tests

```bash
# API and integration tests
npm test

# Browser end-to-end walkthrough
npm run test:e2e
```

| Suite | Scope |
|---|---|
| API/integration | 44 tests using an in-memory PostgreSQL/PGlite instance and an injectable clock. |
| Browser E2E | 38-step walkthrough using Playwright and Microsoft Edge. |

The API suite covers authentication, first-sign-in rules for administrators and faculty, separate administrators one per college (scoped dashboards/stats/oversight, 404 across colleges, `scripts/create-admin.js` CLI), faculty-managed student passwords (required at creation, hashed, changed via `PUT …/password` with session revocation), the demo seed (`scripts/seed-demo.js`), role protection, account management, exam lifecycle, one-attempt behaviour, answer autosave, violations, auto-submission, grading, release blockers, notifications, assistant restrictions, Vercel request handling and PostgreSQL schema availability.

The browser E2E walkthrough covers the complete Admin → Faculty → Student journey, including account setup, faculty setting and changing student passwords, exam creation, student attempts, integrity events, grading, result release, a second administrator seeing a separate college, assistant privacy checks, role guards, footer credit and fresh-deployment behaviour.

Additional development checks documented for the project include:
- Managed PostgreSQL driver path exercised against a PostgreSQL wire-protocol server (`pglite-server`).
- Vercel bundle traced into an isolated directory and checked through the same handler flow.

> Test counts and development verification above describe the project documentation. Run the commands in the current environment to confirm the present checkout.

---

## 📁 Important file locations

| Purpose | File / directory |
|---|---|
| Local / Render / VPS entry point | `server.js` |
| Vercel serverless entry | `api/index.js` |
| Vercel routing and function config | `vercel.json` |
| Backend and API | `src/` |
| Frontend | `public/` |
| Add a college administrator | `scripts/create-admin.js` (`npm run admin:create`) |
| Administrator password recovery | `scripts/reset-admin.js` (`npm run admin:reset -- [--username …]`) |
| Sample demo college | `scripts/seed-demo.js` (`npm run seed:demo`) |
| SQLite import | `scripts/import-sqlite.js` |
| Render Blueprint | `render.yaml` |
| VPS service | `deploy/examx.service` |
| Reverse proxy / HTTPS | `deploy/Caddyfile` |
| API tests | `tests/api.test.js` |
| Browser E2E | `tests/browser.e2e.mjs` |
| Database data | `data/` (local only; git-ignored) |

There are no file uploads or other external services in the documented application. The `data/` directory and `.env`-style runtime state are excluded from Git.

---

<div align="center">

### 🍃 ExamX

**Secure examinations. Clear workflows. Reliable results.**

© ExamX — built by NIGHT

</div>
