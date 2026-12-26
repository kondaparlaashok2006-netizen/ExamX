<div align="center">

# 🍃 ExamX

### Online Essay Examination Platform

**A secure, role-based platform for creating, conducting, monitoring, grading and publishing online examinations.**

![Node.js](https://img.shields.io/badge/Node.js-22.5%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/Database-PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Frontend](https://img.shields.io/badge/Frontend-Vanilla_JS-F7DF1E?style=for-the-badge&logo=javascript&logoColor=222)
![Tests](https://img.shields.io/badge/API_Tests-27-2E8B57?style=for-the-badge)
![E2E](https://img.shields.io/badge/Browser_E2E-45_Steps-8A2BE2?style=for-the-badge)

[Overview](#-overview) · [Architecture](#-system-architecture) · [Features](#-features) · [Quick Start](#-quick-start) · [Deployment](#-deployment) · [Security](#-security-model)

</div>

---

## 🟢 Overview

ExamX is a self-contained online essay examination platform built with **Node.js** and **PostgreSQL**. It provides three separate workspaces:

| Role | Responsibility |
|---|---|
| 🟥 **Admin** | Owns an isolated college workspace — creates faculty accounts, can change a student's branch, resets passwords, views performance reports and test timeliness, and has read-only oversight of exams. |
| 🟩 **Faculty** | Manages every student in their branch across years 1–4, creates exams, reviews submissions (typed answers and captured diagram photos), grades answers — manually or in bulk with the grading assistant — and releases results. |
| 🟨 **Student** | Signs in with the password their faculty member gave them, takes exams for their branch and year, writes answers, captures hand-drawn diagrams with the device camera when a question requires one, submits and views results after release. |

### Core platform principles

- **Secure account setup:** administrators can register an isolated workspace; the bootstrap admin chooses its password once, and faculty passwords are set/reset by their admin. Students receive a password from faculty, who can change it at any time.
- **Branch → year/section → students hierarchy:** students belong to a college + branch + year + section roster; every faculty member in that branch can see all years and sections, regardless of teaching assignments.
- **Separate colleges and branches:** each administrator is independent; faculty and students are scoped to their administrator's college workspace and branch.
- **Server-authoritative exams:** exam windows, deadlines, timers, violation thresholds and auto-submission are controlled by the server.
- **Stronger exam-room lockdown:** fullscreen is enforced during an active attempt (leaving it is a violation), and paste/clipboard/keyboard-suggestion insertions are blocked on both desktop and mobile.
- **Live diagram capture:** questions flagged as requiring a diagram open the device camera in the browser and attach the captured photo to that question's answer.
- **Persistent data:** PostgreSQL stores accounts, classes, exams, answers, captured diagrams, marks, sessions and integrity logs.
- **Class-wide result release:** faculty release all eligible results for an exam at once.
- **Privacy-aware assistant:** the ExamX Assistant explains platform usage but does not disclose private records or provide exam answers. Faculty also get a **grading assistant** that groups submissions against a model answer and proposes marks — nothing is finalized until the faculty member reviews and saves.

> Every page displays the footer credit: **© ExamX — built by NIGHT**.

---

## 🧭 Platform at a glance

```mermaid
flowchart TB
    U["ExamX Web Platform"]
    U --> A["🟥 Admin Workspace"]
    U --> F["🟩 Faculty Workspace"]
    U --> S["🟨 Student Workspace"]

    A --> A1["Manage your branch's faculty accounts"]
    A --> A2["Activate / deactivate faculty"]
    A --> A3["Branch read-only oversight of classes and exams"]

    F --> F0["Add students manually or by bulk file upload"]
    F --> F1["Branch-wide student rosters and student passwords"]
    F --> F2["Create and publish tests for your branch + year"]
    F --> F3["Review answers, diagram photos and grade (or use the grading assistant)"]
    F --> F4["Release class results"]

    S --> S1["View exams for your branch + year"]
    S --> S2["Start / resume one attempt in enforced fullscreen"]
    S --> S3["Write autosaved answers and capture diagram photos"]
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

ExamX follows a **college workspace → branch → faculty → year/section → students** hierarchy:

```
College
 └── Branch (e.g. CSE, IT)
      ├── Faculty (fixed to their branch)
      │    └── Students visible to all faculty in that branch (years 1–4)
      ├── Students grouped by year / section
      └── Exams (created by a faculty member for the branch and year)
```

- Each admin registers a college workspace at `/admin/register`; the bootstrap `admin` account remains available and sets its password on first sign-in.
- Administrators only see and manage records created in their own workspace.
- Create faculty accounts with a name, email, branch, username and password. The faculty member can sign in with either the username or existing email; an admin can reset the password later.
- View each faculty member's branch and live counts of branch students and created exams.
- Deactivate or reactivate faculty accounts.
- Change a student's branch (only an admin can do this) and reset student passwords.
- View student performance reports and whether faculty tests were on time, late, missed or upcoming.
- Deactivation immediately revokes the faculty member's active sessions and prevents first sign-in until reactivation.
- View branch-wide classes, exams, exam windows, question counts, submissions and result-release status — read-only for the administrator's own branch.
- Admin oversight is **read-only** for exams: Admin cannot create, edit, close or grade exams.

### 🟩 Faculty workspace

**Branch-wide student access**
- You are fixed to your branch by your administrator. The class label shown throughout the app is computed from the student's branch, year and section, e.g. `CSE · 2nd Year · A`.
- Every faculty member in your branch can see and manage all students in that branch, years 1–4, regardless of section or `faculty_assignments`. Other colleges and branches remain inaccessible.

**Student management (shared class roster)**
- Students belong to a **branch + year + section**, not to one faculty member. Every faculty member in that branch sees and manages the **same roster** — students are never duplicated across faculty.
- Create students with name, roll number, year, optional email and an optional password the faculty member sets (8–128 characters).
- **Bulk upload** students from Excel, CSV, PDF or Word: choose the year, enter one common password for everyone in the file, preview and correct the rows, then create the accounts. A sample Excel template and a login list download are available. The branch is always the faculty member's own. Scanned (image-only) PDFs and legacy `.doc` files are not supported.
- Roll numbers are checked within the college workspace. A repeated roll number across colleges cannot authenticate to the wrong account: password matches disambiguate it, and if credentials match multiple students the login is rejected and the student must use email.
- Add an email address; if omitted, it is auto-derived from the roll number.
- Edit, deactivate and reactivate student accounts; editing can move a student to another year/section.
- **Faculty keep each student's password**: it is stored hashed and can never be viewed, but any faculty member in the student's branch can change it any time with the **Password** action on the Students page. Changing it signs the student out and the old password stops working immediately.
- Students never go through first sign-in: they sign in directly with the password their faculty member gave them.
- Deactivation revokes active student sessions.

**Exam creation and management**
- Type the exam title and subject, choose the year, and set start time, end time and duration. The branch is fixed to the faculty member's branch.
- Make a test available to the whole branch and year, or only to selected students.
- Add questions by hand or import them from an Excel, CSV, PDF or Word file.
- Configure a violation threshold (default: `3`).
- Set a pass mark for the test, from zero through the sum of its question marks. If omitted by an API client, the backward-compatible default is 40% of the total.
- Add any number of essay or multiple-choice questions and define maximum marks for each.
- Flag any question as **“Requires a diagram photo”** — the student must capture a hand-drawn diagram with their device camera and attach it to that answer.
- Optionally write a **model / correct answer** per question. It is private to faculty (never included in any student response) and is used by the grading assistant.
- Students see published tests for their branch and year, limited to the selected students when an audience is chosen. Each test has its own window, duration and violation threshold.

**Exam lifecycle**

```mermaid
flowchart LR
    D["📝 Draft"] -->|"Publish"| L["🟢 Live"]
    L -->|"Close / window ends"| C["🔒 Closed"]
    C -->|"All release conditions met"| R["📊 Results released"]
```

- Draft exams are private and editable, including their questions.
- Publishing makes an exam visible to its eligible students.
- Students can start only during the configured exam window.
- Closing an exam locks and auto-submits every in-progress attempt with reason `exam_closed_by_faculty`.
- Draft exams can be deleted; live and closed exams cannot.

**Submission review and grading**
- Review each submission's student, status, submission time, violation count and grading progress.
- Inspect complete answers and timestamped violation logs (tab switches, app switches, paste attempts and fullscreen exits).
- For questions that require a diagram, the student's captured photo is shown **next to the question** when grading (click to open full size); a missing photo is flagged.
- Your optional model / correct answer is available as a collapsible reference on the grading page (never shown to students).
- Award marks per question, within the configured maximum, rounded to two decimal places.
- Correct MCQs are auto-scored; wrong and unanswered MCQs receive zero marks. Reports and student results compare marks with the test's own pass mark.
- Add an optional faculty comment to each answer.
- **Grading assistant (bulk, answer-key based):** open the ExamX Assistant and ask to grade submissions (or click the suggestion **“Grade all submissions with the grading assistant”**). Pick one of your exams and a question, paste or type the model / correct answer, and ask the assistant to grade all submissions. It clusters similar answers into groups (e.g. “5 students answered within this range/approach”), lists each group's shared key points, and proposes a suggested mark per group and per student. **Nothing is saved automatically** — you review the groups, adjust any mark, and click **Save marks** to write them. Saving again replaces the previous suggestions. Only your own unreleased exams can be graded this way.
- The grading assistant runs fully offline with a deterministic keyword-overlap similarity score and greedy grouping — it is a heuristic aid, not a language model. Always review suggested marks before saving.
- Grading becomes locked after results are released.

**Result release conditions**

All conditions must be satisfied before the release action becomes available:

1. The exam is **closed**.
2. At least one submission exists.
3. No attempt remains in progress.
4. Every answer in every submission has marks.

Results and comments become visible to all students of that exam at once. Release is final and cannot be undone.

**Weekly reports**
- Admin and faculty can filter reports by week, year, subject, test, student and pass/fail outcome; filtering is performed by the server.
- Download the same filtered report as Excel or PDF.
- Faculty tests are labelled **on time**, **late**, **missed** or **upcoming** in timeliness reports.

### 🟨 Student workspace

- View only published exams for your own **branch + year** (and, for selected-student tests, only if you are selected).
- Exam status is shown as **Open now**, **Not yet open** or **Closed**.
- One attempt is allowed per exam.
- Reloading or reopening the page resumes the same in-progress attempt with saved answers (including captured diagram photos) and the original deadline.
- View results only after faculty release, including marks, faculty comments and any diagram photo captured for a question.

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
- **Fullscreen is enforced on desktop and mobile** while an attempt is active: the room requests fullscreen on start/resume, and without fullscreen a blocking gate asks the student to re-enter. Leaving fullscreen is logged as a **`fullscreen_exit` violation** (just like a tab/app switch) and the student is immediately re-prompted to return. When a browser genuinely cannot do fullscreen (for example iPhone Safari or an embedded webview), the exam continues without the fullscreen gate.
- **Copy, cut, paste, right-click and drag-and-drop are disabled in the student answer area only** — faculty, Admin and the rest of the app are unaffected, so faculty can freely copy and paste when writing exam questions and model answers.
- Paste attempts are logged as violations. On mobile keyboards (which do not always fire a `paste` event) paste/drop/yank insertions are cancelled and logged at the `beforeinput` level, and keyboard-suggestion / autocorrect replacements (`insertReplacementText`) are silently ignored — the answer field only accepts typed characters. The textareas also disable autocomplete, autocorrect, autocapitalize and spellcheck.
- **Diagram photo capture:** for any question flagged “Diagram photo required”, the student taps **Capture diagram**, which opens the device camera live in the browser (`getUserMedia`, rear camera preferred). They align their hand-drawn diagram and capture a photo; the image is downscaled to at most 1280 px as JPEG, previewed, and attached to that question's answer with **Use photo** (with Retake / Remove). Attached photos are stored in `submission_answers.diagram_image` alongside typed text. Camera access requires HTTPS (or localhost); if the camera is unavailable or blocked, a clear error explains what to allow.
- Tab switches and loss of window focus are logged with timestamps.
- **Camera use is not a violation:** while the camera or its permission prompt is in use, tab-switch, focus-loss and fullscreen violations are not recorded, for at most 90 seconds. Afterwards fullscreen is restored, or a **Return to exam** button is shown. Each camera session is logged with time, duration, outcome and question, and faculty can see it while grading.
- Reloading or closing the page does not count as a violation; the attempt resumes.
- Reaching the violation threshold immediately auto-submits the attempt.
- Auto-submit also occurs when the personal timer expires or the exam window closes, whichever comes first.
- The server sweeps overdue attempts on every API request, so a closed browser does not prevent server-side auto-submission.
- Manual submission requires confirmation and warns if a required diagram photo is still missing.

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
- Students who are not eligible for the test do not receive the alert.
- A student who has already submitted receives neither alert.
- Polling stops on logout, session expiry or when a non-student route renders.

### 💬 ExamX Assistant

A small floating help chat is available to **students and faculty**. It is not shown to Admin and is hidden inside the student exam room.

The assistant can explain:
- Signing in and setting a first-time password.
- Starting or resuming an exam, and capturing a diagram photo.
- Autosave, timers, violations (including fullscreen exits and mobile paste blocking) and auto-submission.
- Submitting answers and viewing released results.
- Classes, creating, publishing and closing exams.
- Adding students to shared class rosters, grading (including the grading assistant) and releasing results.
- Platform navigation.

**Grading assistant (faculty only)**
- In the faculty assistant, a grading request (for example **“Grade all submissions with the grading assistant”**) opens a structured picker: your unreleased exams with submitted attempts → a question → a model / correct answer editor → a review screen of grouped suggestions.
- **Never auto-finalizes:** proposed marks are shown prefilled and editable per student; marks are written only when the faculty member clicks **Save marks**. The model answer is stored privately on the question and is never sent to students.
- Runs fully offline with deterministic keyword-overlap scoring and greedy grouping (no external model calls).
- Student accounts cannot reach the grading flow (structured grading calls return `403`), and the student chat keeps all its existing privacy/exam-help restrictions.

**Assistant boundaries**
- Uses a fixed offline knowledge base and deterministic intent matching.
- Does not receive a database handle or user records for general chat.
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

No default password is assigned to the bootstrap `admin` account. The explicitly seeded sample demo accounts use the credentials listed in [Sample data](#-sample-data-for-demos-npm-run-seeddemo). New administrators register a workspace at `/admin/register`; their password is set at creation and cannot be changed in the application.

| Account | Created by | Sign-in identifier | Password |
|---|---|---|---|
| Admin | Bootstrap `admin` at boot, or a new admin via `/admin/register` | Username | Bootstrap password is set once at first sign-in; registered admin password is permanent |
| Faculty | Admin | Username or existing email address | Set by admin at creation; admin can reset it later |
| Student | Faculty | Roll number or college email | Set at creation (or generated); faculty can reset it |

### Legacy first-sign-in accounts

Older faculty/student accounts whose hash is still `NULL` can set their password once during sign-in. Newly created faculty accounts are not passwordless.

```mermaid
flowchart TD
    A["Legacy account created<br/>password_hash = NULL"] --> B["User opens role login"]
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

Rules for legacy first-sign-in accounts:
- Password length is 8–128 characters.
- A mismatch returns `400 PASSWORD_MISMATCH`.
- Missing confirmation returns `409 PASSWORD_SETUP_REQUIRED`.
- Invalid or too-short passwords return `400 VALIDATION_ERROR`.
- The guarded update saves the password only while `password_hash IS NULL`.
- A set password is never changed by the first-sign-in flow.
- Deactivated faculty/students cannot claim first sign-in until reactivated.
- Passwords cannot be read back.

**Students do not use first sign-in.** Faculty can set a password when creating a student or leave it blank for a generated password. The faculty member can reset it any time with `POST /api/faculty/students/reset-password` (or the **Reset password** action on the Students page). Resetting generates a new password, revokes the student's sessions and provides a one-time credentials download; older imported student accounts with no password retain the legacy first-sign-in flow.

Admin and faculty passwords are stored as salted scrypt hashes. Faculty password changes through the admin account revoke the faculty member's active sessions. The application has no administrator password-change screen.

---

## 🏫 Separate administrator workspaces

Each administrator owns an isolated workspace. Register a new workspace at `/admin/register`; workspace data is scoped by the creating administrator, not by a globally unique branch name.

| Administrator | Username | College (optional) | Branch | Password |
|---|---|---|---|---|
| Bootstrap | `admin` | — | — | Chosen once at first sign-in |
| Registered administrator | Chosen during registration | Chosen during registration | Set on faculty accounts | Set during registration |

The operator CLI remains available for provisioning on a database host:

```bash
# Local database (data/pgdata)
npm run admin:create -- --username admin1 --password "<password>" --name "Sunita Rao" --college "Sunrise Institute of Technology"

# Managed PostgreSQL (any deployment — local shell or Vercel CLI)
DATABASE_URL='postgres://…' npm run admin:create -- --username admin1 --password "<password>" --name "Sunita Rao" --college "Sunrise Institute of Technology"
```

How separation works:
- Each faculty account records the administrator who created it (`faculty.created_by_admin_id`). An administrator's dashboard, stats, faculty list, oversight page and `PATCH /api/admin/faculty/:id` only ever touch faculty with `created_by_admin_id = <that administrator>`. Another administrator's faculty returns `404` and is never counted or listed.
- Faculty are fixed to the branch selected by their administrator. Every faculty member can see students only in their own branch and college workspace.
- Student roll numbers may repeat across colleges. If the same roll number and password identify more than one student, roll-number login is rejected as ambiguous; the student can sign in with their college email.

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
| Admin | Sunita Rao — Sunrise Institute of Technology · **CSE** branch | `admin1` | `Admin1@ExamX` |
| Faculty | Dr. Meera Krishnan — Computer Science | `meera.krishnan@sunrise.edu` | `Faculty1@ExamX` |
| Faculty | Dr. Rajesh Verma — Data Structures | `rajesh.verma@sunrise.edu` | `Faculty2@ExamX` |
| Student | Aarav Sharma (`CS23-014`) | `aarav.sharma@sunrise.edu` or roll `CS23-014` | `Student1@ExamX` |
| Student | Sita Reddy (`CS23-015`) | `sita.reddy@sunrise.edu` or roll `CS23-015` | `Student2@ExamX` |

It also creates the shared class **CSE · 2nd Year · A** with both faculty teaching their subjects to it (so both see the same two-student roster), and the live exam **CS301 · Midterm Essay** (Computer Science, 45 minutes, 2 essay questions — Q1 requires a diagram photo and has a model answer for the grading assistant) so the full student and grading flows work immediately. The same sample college is seeded on the live site https://examx-mu.vercel.app.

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
#    admin1 / Admin1@ExamX, two faculty, shared class CSE · 2nd Year · A, two students and a live exam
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
| `npm run admin:create -- --username admin1 --password <password> --college <name>` | Creates an administrator from the operator terminal. New admins can also register at `/admin/register`. |
| `npm run admin:reset [-- --username admin1]` | Rotates the password of an administrator (default `admin`) and signs that administrator's sessions out. |
| `npm run seed:demo` | Seeds one sample college (admin1, two faculty, shared class CSE · 2nd Year · A, two students, live exam with diagram Q1 and model answer) — idempotent; upgrades legacy demo rows. |
| `npm run db:import` | Imports an older ExamX 1.0 SQLite database into PostgreSQL. |
| `npm test` | Runs the API/integration test suite (27 tests). |
| `npm run test:e2e` | Runs the Playwright + Microsoft Edge browser walkthrough (45 steps). |

The E2E test uses the project Playwright development dependency and launches installed Microsoft Edge using `channel: 'msedge'`.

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
| `admins` | Administrator `username` (unique), name, optional email, college workspace, password hash and password-set timestamp. |
| `faculty` | Faculty identity, unique username, email, **branch** (fixed at creation), password hash, active status and creating admin (`created_by_admin_id`). |
| `faculty_assignments` | Legacy teaching assignments; they do not limit branch-wide student visibility. |
| `students` | College-scoped roster: `created_by_admin_id`, `branch`, `year`, `section`, name, roll number, email, password hash set by faculty and active status. |
| `exams` | Exam details, `subject`, `branch`, `year`, schedule, duration, `pass_mark`, violation threshold, lifecycle status, owning faculty (`faculty_id`) and release timestamps. |
| `exam_students` | Explicit student audience for selected-student tests; an empty audience means the whole eligible branch/year roster. |
| `exam_questions` | Question text, order, maximum marks, `requires_diagram` flag and optional `model_answer` (faculty-only). |
| `exam_submissions` | One attempt per student/exam, deadline, status, submission details and violation count. |
| `submission_answers` | Student answer text, captured `diagram_image` (data URL) + timestamp, awarded marks, faculty comments and update time. |
| Camera sessions | Time, duration, outcome and question for each camera use, shown to faculty separately from violations. |
| `violation_log` | Timestamped `tab_switch`, `window_blur`, `paste_attempt` and `fullscreen_exit` records. |
| `student_notifications` | Exam-started and ending-soon alerts, unique per student/exam/type. |
| `sessions` | Hashed session token, user type, user ID, creation and expiry timestamps. |

Additional database rules:
- Student identity and visibility are scoped to the college workspace; a roll number may repeat in another college.
- All faculty in a college workspace and branch can see the full branch roster across years 1–4, independent of teaching assignments or section.
- Faculty usernames are unique case-insensitively; faculty sign-in also accepts their existing email address.
- Administrators are separate: an administrator's records are scoped by `created_by_admin_id`.
- Deleting a draft exam cascades to its questions; deleting a faculty row cascades its assignments.
- Submissions and answers cascade with their parent rows.
- Notification rows cascade with their student and exam.
- Existing databases are upgraded at boot using idempotent migrations (`ADD COLUMN IF NOT EXISTS`, nullable legacy columns, legacy backfill of branch/year/section and assignments for old demo data).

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
│   ├── create-admin.js          # Provision an administrator from the operator terminal
│   ├── reset-admin.js           # Administrator password recovery (--username)
│   ├── seed-demo.js             # Sample college for demos (idempotent, upgrades legacy demo rows)
│   └── import-sqlite.js         # SQLite to PostgreSQL import
│
├── src/
│   ├── app.js                   # Request pipeline and security checks
│   ├── http.js                  # Router, body and cookie parsing
│   ├── auth.js                  # Sessions, role authentication and class helpers
│   ├── crypto.js                # scrypt and token utilities
│   ├── db.js                    # Schema, migrations, legacy backfill and DB selection
│   ├── db-bridge.js             # Main-thread database bridge
│   ├── db-worker.js             # PostgreSQL / PGlite worker
│   ├── assistant.js              # Offline assistant knowledge base
│   ├── gradingAssistant.js      # Offline grouping + suggested marks for the grading assistant
│   ├── exams.js                 # Exam lifecycle, questions, sessions and deadline sweeps
│   ├── users.js                 # User uniqueness helpers
│   ├── util.js                  # Validation and shared utilities
│   ├── static.js                # Static files and SPA fallback
│   └── routes/
│       ├── auth.js              # Login, logout and current user
│       ├── admin.js             # Branch-scoped faculty administration (own admin only)
│       ├── faculty.js           # Classes, shared student roster, passwords, exams and grading
│       ├── student.js           # Attempts, answers, diagram photos and results
│       └── assistant.js         # Assistant API + faculty grading assistant flow
│
├── tests/
│   ├── api.test.js              # API/integration tests
│   ├── browser.e2e.mjs          # 45-step browser walkthrough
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
7. Open `https://<project>.vercel.app/admin/login` **immediately** and set the bootstrap `admin` password. Until you do, anyone who opens the link can claim that account.
8. Register your college administrator at `/admin/register`.
9. Sign in and create faculty accounts.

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
- To add a college administrator or the sample demo college on Vercel, run the operator scripts against the production database from a local shell (get `DATABASE_URL` with `vercel env pull` or the Neon dashboard): `vercel env pull .env.local && node --env-file=.env.local scripts/create-admin.js --username admin1 --password "<password>" --college "…"` or `node --env-file=.env.local scripts/seed-demo.js`.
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
| Faculty ownership | Faculty routes verify ownership of the exam being accessed; a student can be managed by any faculty member in the same college and branch. |
| College & branch separation | Admin routes and faculty/student access are scoped to the signed-in administrator's college workspace and branch. A repeated roll number in another college cannot authenticate the wrong student. |
| Student passwords | Set by faculty of the student's branch or by the admin (8–128 chars, salted scrypt hash, never returned); changing one revokes the student's sessions. A common password set during bulk upload is shared by those students until reset. |
| Shared roster integrity | Roll numbers are checked within the college workspace; students are never duplicated per faculty member. |
| Model answers | Stored on `exam_questions.model_answer`; `examQuestions()` for student sessions never selects it — only owning-faculty endpoints return it. |
| Diagram photos | Validated as JPEG/PNG/WebP data URLs (max 4,000,000 chars), accepted only for questions flagged `requires_diagram` during an in-progress attempt, and locked on submit. |
| Grading assistant | Faculty-only: structured grading calls from students return `403`; another faculty member's exam returns `404`; released exams return `409 RESULTS_RELEASED`; marks are written only by an explicit `apply` action.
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
| Fullscreen exit | Leaving fullscreen during an active attempt logs `fullscreen_exit` (once per exit, re-armed after re-entering) and shows the blocking re-enter-fullscreen gate. Counts toward the violation threshold. Where the browser has no Fullscreen API, the gate is skipped gracefully. |
| Paste | Blocked and logged as a violation — via the `paste` event, and also via `beforeinput` for mobile keyboards (`insertFromPaste`, `insertFromDrop`, `insertFromYank`, `insertFromPasteAsQuotation`), deduplicated within 700 ms. |
| Keyboard suggestions | `insertReplacementText` insertions (autocorrect/suggestions) are cancelled silently (not a violation); answer textareas also set `autocomplete=off autocorrect=off autocapitalize=off spellcheck=false`. |
| Copy / cut / right-click / drop | Blocked in the student exam room only, not counted as violations. Faculty and the rest of the app keep normal copy/paste. |
| Diagram photos | Only for questions with `requires_diagram`; stored per question alongside text; max 4,000,000-character JPEG/PNG/WebP data URL; removed with `DELETE …/diagram`; locked after submit; included in results after release. |
| Violation threshold | Reaching the configured threshold auto-submits the attempt. |
| Result release | Requires closed exam, at least one submission, no in-progress attempt and all answers marked. |
| After release | Grading is locked and release cannot be undone. |
| No attempt | A student who never attempted an exam sees no result and does not block release. |
| Exam visibility | Only non-draft exams for the student's branch and year, restricted to the selected students when an audience is set. |
| Faculty scope | A faculty member creates exams and adds students only for their own branch, in any year. |
| Grading assistant | Proposals never write marks; only the explicit `apply` action (after faculty review) saves marks, and only on the faculty member's own unreleased exam. |

### Validation limits

- Marks: `0` to the question's `max_marks`, rounded to two decimal places; grading assistant applies use the same range.
- Faculty comments: maximum 2,000 characters.
- Answers: maximum 50,000 characters.
- Model answers: maximum 20,000 characters (optional).
- Passwords: 8–128 characters. Faculty passwords are assigned/reset by admin; student passwords are assigned/reset by faculty. Registered administrator passwords cannot be changed in the application.
- Student passwords can be set during creation or reset by any faculty member in the same branch (`POST /api/faculty/students/reset-password`); generated credentials are shown once and passwords are never stored in plaintext.
- Emails: valid format and globally unique, case-insensitively.
- Violation threshold: at least `1`.
- Year: integer `1`–`4` (1st–4th Year). Section: 1–20 characters (letters, digits, dots, dashes, underscores), stored uppercase.
- Faculty assignment subject: 1–80 characters; duplicate subject + year + section for the same faculty is `409 ASSIGNMENT_EXISTS`.
- Diagram photo data URL: maximum 4,000,000 characters (~3 MB image), JPEG/PNG/WebP only.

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
| API/integration | Node test suite using an in-memory PostgreSQL/PGlite instance and an injectable clock. |
| Browser E2E | Playwright walkthrough using Microsoft Edge (fake camera device for diagram capture). |

The API suite covers account registration and authentication, faculty username/email login and password resets, college/branch isolation, branch-wide student access, duplicate roll numbers across colleges, test-specific pass marks and migration behavior, selected-student audiences, report filters and Excel/PDF downloads, question imports, scoring, auto-submit, role protection, exam lifecycle, autosave, violations, grading, release blockers, notifications, assistant restrictions, Vercel request handling and PostgreSQL schema availability.

The browser E2E walkthrough covers the Admin → Faculty → Student journey, including browser-based admin registration, faculty username/password setup and reset, branch-wide student access, login after a server restart, exam/question creation, diagram capture, scoring and auto-submit, grading, result release and role guards.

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
| Provision an administrator | `scripts/create-admin.js` (`npm run admin:create -- --username … --password … --college …`) |
| Administrator password recovery | `scripts/reset-admin.js` (`npm run admin:reset -- [--username …]`) |
| Sample demo college | `scripts/seed-demo.js` (`npm run seed:demo`) |
| SQLite import | `scripts/import-sqlite.js` |
| Render Blueprint | `render.yaml` |
| VPS service | `deploy/examx.service` |
| Reverse proxy / HTTPS | `deploy/Caddyfile` |
| API tests | `tests/api.test.js` |
| Browser E2E | `tests/browser.e2e.mjs` |
| Database data | `data/` (local only; git-ignored) |

Student and question files (Excel, CSV, PDF, Word) can be uploaded for import. Diagram photos are captured in the browser from the device camera and stored as data URLs in PostgreSQL. The `data/` directory and `.env`-style runtime state are excluded from Git.

---

<div align="center">

### 🍃 ExamX

**Secure examinations. Clear workflows. Reliable results.**

© ExamX — built by NIGHT

</div>
