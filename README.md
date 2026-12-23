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
| 🟥 **Admin** | One administrator per branch (e.g. CSE, IT) at a college — creates and manages that branch's faculty accounts and keeps read-only oversight of their classes and exams. |
| 🟩 **Faculty** | Lists the subjects and year/sections they teach (**Classes**), manages the shared student roster for those classes (including setting and changing each student's password), creates exams for their subject/class, reviews submissions (typed answers and captured diagram photos), grades answers — manually or in bulk with the grading assistant — and releases results. |
| 🟨 **Student** | Signs in with the password their faculty member gave them, takes exams for their branch/year/section, writes answers, captures hand-drawn diagrams with the device camera when a question requires one, submits and views results after release. |

### Core platform principles

- **Secure account setup:** no public registration and no preset/default passwords.
- **One-time password creation for administrators and faculty:** each administrator/faculty account chooses its password on its first sign-in; the step cannot be reopened. Students receive a password from their faculty member, who can change it at any time.
- **Branch → year/section → students hierarchy:** administrators are branch-specific; faculty teach one or more subjects to one or more year/section classes; students belong to a branch + year + section **shared roster** (never duplicated) that every faculty member teaching that class can see and manage.
- **Separate colleges and branches:** every administrator is independent, and a branch belongs to only one administrator — an administrator only sees and manages the faculty they created and those faculty's classes and exams.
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

    F --> F0["List classes taught — subject + year/section"]
    F --> F1["Shared class rosters and student passwords"]
    F --> F2["Create and publish exams for your subject + class"]
    F --> F3["Review answers, diagram photos and grade (or use the grading assistant)"]
    F --> F4["Release class results"]

    S --> S1["View exams for your branch + year + section"]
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

ExamX follows a **branch → faculty → year/section → students** hierarchy:

```
College
 └── Branch (e.g. CSE, IT) ── one administrator per branch
      ├── Faculty (fixed to their branch)
      │    └── Classes taught: subject + year (1st–4th) + section
      ├── Year / Section classes
      │    └── Students (one shared roster per branch + year + section)
      └── Exams (created by a faculty member for a subject + year/section they teach)
```

- **One administrator per branch, fully separate.** Each administrator signs in at `/admin/login` with their own username (`admin`, `admin1`, `admin2` …) and their own password.
- The bootstrap `admin` account is created at boot without a branch. Additional administrators are added from the operator terminal with `npm run admin:create -- --username admin1 --name "Sunita Rao" --college "Sunrise Institute of Technology" --branch CSE` (see [Multiple administrators](#-multiple-administrators-one-per-branch)). A new administrator starts with no password and chooses it at first sign-in.
- A **branch-scoped administrator** (e.g. branch `CSE`) creates faculty only in `CSE` — any other branch in the request is rejected (`400`). Faculty they create are fixed to that branch.
- The branch-less bootstrap `admin` must choose a branch for every faculty account it creates; a branch already owned by another administrator is rejected (`409 BRANCH_TAKEN`).
- An administrator only sees and manages the faculty **they created** — dashboards, stats, faculty list and oversight are scoped to that administrator's branch. Another administrator's faculty cannot be viewed, edited or deactivated (`404`).
- Set the administrator password during the first sign-in.
- Create faculty accounts using name, email and (for the bootstrap admin) branch; no password is assigned by Admin.
- View each faculty member's branch, the **classes they teach** (subject + year/section), and live counts of enrolled students (shared-class students counted once) and created exams.
- Deactivate or reactivate faculty accounts.
- Deactivation immediately revokes the faculty member's active sessions and prevents first sign-in until reactivation.
- View branch-wide classes, exams, exam windows, question counts, submissions and result-release status — read-only for the administrator's own branch.
- Admin oversight is **read-only** for exams: Admin cannot create, edit, close or grade exams.

### 🟩 Faculty workspace

**Classes (subjects + year/sections you teach)**
- The **Classes** page lists what you teach: a subject, a year (`1st`–`4th`) and a section. Add as many subjects and year/sections as you need, and remove ones you no longer teach.
- You are fixed to your branch (set by your administrator). The class label shown throughout the app is computed from it, e.g. `CSE · 2nd Year · A`.
- Other faculty can teach different subjects to the same year/section — the class is shared, but each faculty member's exams are independent and belong only to their creator.
- **Students can only be added to a year/section you teach**, and **exams can only be created for a subject you teach to that year/section**. Both routes return a clear field error telling you to add the class first.

**Student management (shared class roster)**
- Students belong to a **branch + year + section**, not to one faculty member. Every faculty member teaching that year/section sees and manages the **same roster** — students are never duplicated across faculty.
- Create students with name, roll number, year/section (one of your classes), email and a **password the faculty member sets** (8–128 characters, required).
- The roll number must be unique within the class (case-insensitive, checked against the shared roster) — a duplicate returns `409 ROLL_TAKEN`.
- Add an email address; if omitted, it is auto-derived from the roll number.
- Edit, deactivate and reactivate student accounts; editing can move a student to another year/section you teach.
- **Faculty keep each student's password**: it is stored hashed and can never be viewed, but any faculty member teaching the student's class can change it any time with the **Password** action on the Students page. Changing it signs the student out and the old password stops working immediately.
- Students never go through first sign-in: they sign in directly with the password their faculty member gave them.
- Deactivation revokes active student sessions.

**Exam creation and management**
- Set exam title, subject, year/section (chosen from the classes you teach), start time, end time and duration.
- Configure a violation threshold (default: `3`).
- Add any number of essay questions and define maximum marks for each.
- Flag any question as **“Requires a diagram photo”** — the student must capture a hand-drawn diagram with their device camera and attach it to that answer.
- Optionally write a **model / correct answer** per question. It is private to faculty (never included in any student response) and is used by the grading assistant.
- Students in the same branch + year + section see all published exams for that class from any faculty member; each faculty member's exams have their own window, duration and violation threshold.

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
- Inspect complete answers and timestamped violation logs (tab switches, app switches, paste attempts and fullscreen exits).
- For questions that require a diagram, the student's captured photo is shown **next to the question** when grading (click to open full size); a missing photo is flagged.
- Your optional model / correct answer is available as a collapsible reference on the grading page (never shown to students).
- Award marks per question, within the configured maximum, rounded to two decimal places.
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

### 🟨 Student workspace

- View only non-draft, published exams for the student's own **branch + year + section** — including exams created by any faculty member who teaches that class.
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
- Students from other sections do not receive the alert.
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

There is **no public sign-up** and **no preset or default password** anywhere in the application or database.

| Account | Created by | First sign-in identifier | Password |
|---|---|---|---|
| Admin | Bootstrap `admin` created at boot; `admin1`, `admin2` … added by the operator with `npm run admin:create -- --username <name> --branch <branch>` | Their own username | Chosen at first sign-in (one-time setup) |
| Faculty | Admin (branch-scoped admins create only their own branch's faculty) | Email | Chosen at first sign-in (one-time setup) |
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

## 🏫 Multiple administrators (one per branch)

ExamX supports **any number of completely separate administrators, one per branch** (for example CSE and IT at the same college):

| Administrator | Username | College (optional) | Branch | Password |
|---|---|---|---|---|
| Bootstrap | `admin` | — | — (chooses a branch when creating faculty) | Chosen at first sign-in |
| CSE administrator | `admin1` | e.g. `Sunrise Institute of Technology` | `CSE` | Chosen at first sign-in |
| IT administrator | `admin2` | e.g. `Greenwood College` | `IT` | Chosen at first sign-in |

Create an administrator from the operator terminal (the machine with database access):

```bash
# Local database (data/pgdata)
npm run admin:create -- --username admin1 --name "Sunita Rao" --college "Sunrise Institute of Technology" --branch CSE

# Managed PostgreSQL (any deployment — local shell or Vercel CLI)
DATABASE_URL='postgres://…' npm run admin:create -- --username admin1 --name "Sunita Rao" --college "Sunrise Institute of Technology" --branch CSE
```

The command prints the new administrator's username and branch and tells you the password is not set yet — the first sign-in at `/admin/login` chooses it (exactly like the bootstrap `admin`).

How separation works:
- Each administrator has an optional `branch`. **A branch can belong to only one administrator** (unique, case-insensitive); creating another administrator or faculty account for an owned branch is refused (`409 BRANCH_TAKEN`).
- A branch-scoped administrator only creates faculty in their own branch (a different `branch` in the request is rejected with `400`), and those faculty are fixed to that branch.
- The branch-less bootstrap `admin` must name a branch for every faculty account it creates.
- Each faculty account records the administrator who created it (`faculty.created_by_admin_id`). An administrator's dashboard, stats, faculty list, oversight page and `PATCH /api/admin/faculty/:id` only ever touch faculty with `created_by_admin_id = <that administrator>`. Another administrator's faculty returns `404` and is never counted or listed.
- The admin workspace header shows the branch (and college when set), e.g. `Administration · CSE branch · Sunrise Institute of Technology`, and `@admin1 · CSE branch · Sunrise Institute of Technology` in the sidebar.
- There is no in-app screen for creating administrators — administrators never see or manage each other. Adding an administrator is an operator action.
- Login emails stay globally unique across all branches/faculty/students so sign-in is unambiguous.
- Teaching assignments (`faculty_assignments`) record what each faculty member teaches: branch, year (1–4), section and subject. Faculty manage these themselves on their **Classes** page; administrators see them read-only in the faculty list and oversight.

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
| `npm run admin:create -- --username admin1 --branch CSE [--name …] [--college …]` | Adds a separate administrator for a branch (one administrator per branch); `--branch` is required; first sign-in sets the password. |
| `npm run admin:reset [-- --username admin1]` | Rotates the password of an administrator (default `admin`) and signs that administrator's sessions out. |
| `npm run seed:demo` | Seeds one sample college (admin1, two faculty, shared class CSE · 2nd Year · A, two students, live exam with diagram Q1 and model answer) — idempotent; upgrades legacy demo rows. |
| `npm run db:import` | Imports an older ExamX 1.0 SQLite database into PostgreSQL. |
| `npm test` | Runs the API/integration test suite (50 tests). |
| `npm run test:e2e` | Runs the Playwright + Microsoft Edge browser walkthrough (43 steps). |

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
| `admins` | Administrator `username` (unique), name, optional email, optional `college`, optional `branch` (one administrator per branch), password hash and password-set timestamp. |
| `faculty` | Faculty identity, email, **branch** (fixed at creation), password state, active status and creating admin (`created_by_admin_id`). |
| `faculty_assignments` | The classes a faculty member teaches: `(faculty_id, branch, year 1–4, section, subject)`. |
| `students` | Shared class roster: `branch`, `year`, `section`, display label `class_section`, name, roll number, email, password hash set by faculty, active status and the faculty member who added them (`faculty_id`, creator only — not an owner). |
| `exams` | Exam details, `subject`, `branch`, `year`, `section`, display label `class_section`, schedule, duration, violation threshold, lifecycle status, owning faculty (`faculty_id`) and release timestamps. |
| `exam_questions` | Question text, order, maximum marks, `requires_diagram` flag and optional `model_answer` (faculty-only). |
| `exam_submissions` | One attempt per student/exam, deadline, status, submission details and violation count. |
| `submission_answers` | Student answer text, captured `diagram_image` (data URL) + timestamp, awarded marks, faculty comments and update time. |
| `violation_log` | Timestamped `tab_switch`, `window_blur`, `paste_attempt` and `fullscreen_exit` records. |
| `student_notifications` | Exam-started and ending-soon alerts, unique per student/exam/type. |
| `sessions` | Hashed session token, user type, user ID, creation and expiry timestamps. |

Additional database rules:
- Students are identified by their class: **branch + year + section**. Roll numbers are unique within a class (case-insensitive, enforced by the API against the shared roster). Moving a student to another class checks uniqueness there.
- Students are never duplicated per faculty member — every faculty member teaching that branch/year/section reads and manages the same rows.
- Faculty and student emails are globally unique, case-insensitively.
- A branch belongs to at most one administrator (partial unique index on `lower(branch)` where non-empty).
- Administrators are separate: an administrator's faculty is everything with `faculty.created_by_admin_id = admins.id`.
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
│   ├── create-admin.js          # Add a branch administrator (one per branch, --branch required)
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
│   ├── api.test.js              # 50 API/integration tests
│   ├── browser.e2e.mjs          # 43-step browser walkthrough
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
| Faculty ownership | Faculty routes verify ownership of the exam being accessed; a student can be managed by any faculty member who teaches that student's branch + year + section (shared roster). |
| College & branch separation | Admin routes are scoped to the signed-in administrator (`faculty.created_by_admin_id = ctx.user.id`); another administrator's faculty is `404`. Branch-scoped administrators can only create faculty in their own branch, and a branch belongs to only one administrator (`409 BRANCH_TAKEN`). |
| Student passwords | Set by faculty who teach the student's class (8–128 chars, salted scrypt hash, never returned); changing one revokes the student's sessions. |
| Shared roster integrity | Roll numbers are unique per branch + year + section (`409 ROLL_TAKEN`); students are never duplicated per faculty member. |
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
| Exam visibility | Only non-draft exams matching the student's branch + year + section are visible — from any faculty member teaching that class. |
| Faculty scope | A faculty member creates exams only for a subject they teach to that year/section, and adds students only to a year/section they teach. |
| Grading assistant | Proposals never write marks; only the explicit `apply` action (after faculty review) saves marks, and only on the faculty member's own unreleased exam. |

### Validation limits

- Marks: `0` to the question's `max_marks`, rounded to two decimal places; grading assistant applies use the same range.
- Faculty comments: maximum 2,000 characters.
- Answers: maximum 50,000 characters.
- Model answers: maximum 20,000 characters (optional).
- Passwords (first sign-in and student passwords): 8–128 characters. A student's password is required when the faculty member creates the student.
- Student passwords can be set/reset by any faculty member teaching the student's class (`PUT /api/faculty/students/:id/password`); they can never be viewed.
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
| API/integration | 50 tests using an in-memory PostgreSQL/PGlite instance and an injectable clock. |
| Browser E2E | 43-step walkthrough using Playwright and Microsoft Edge (fake camera device for diagram capture). |

The API suite covers authentication, first-sign-in rules for administrators and faculty, separate administrators one per branch (branch-scoped faculty creation, `BRANCH_TAKEN`, scoped dashboards/stats/oversight, 404 across administrators, `scripts/create-admin.js --branch` CLI), the branch → year/section → student hierarchy (faculty Classes CRUD, assignment gating for students and exams, shared cross-faculty roster with `ROLL_TAKEN`, independent exams for the same class), faculty-managed student passwords, diagram upload/session/faculty-detail/result flow and `model_answer` privacy, `fullscreen_exit` violations, the grading assistant (intent → select → propose → review groups → explicit apply; nothing saved before apply; student 403; other faculty 404; released 409), the demo seed (`scripts/seed-demo.js` with two faculty, shared class, diagram Q1 and model answer, legacy upgrade), role protection, exam lifecycle, one-attempt behaviour, autosave, violations, auto-submission, grading, release blockers, notifications, assistant restrictions, Vercel request handling and PostgreSQL schema availability.

The browser E2E walkthrough covers the complete Admin → Faculty → Student journey, including branch-aware account setup, the Classes page, shared-roster student creation, faculty setting and changing student passwords, exam creation with a diagram/model-answer question, enforced fullscreen and fullscreen-exit violations, diagram camera capture, mobile paste/suggestion input blocking, diagram photo display during grading, the grading assistant review/save flow, student attempts, integrity events, manual grading, result release, a second branch administrator, assistant privacy checks, role guards, footer credit and fresh-deployment behaviour.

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
| Add a branch administrator | `scripts/create-admin.js` (`npm run admin:create -- --username … --branch …`) |
| Administrator password recovery | `scripts/reset-admin.js` (`npm run admin:reset -- [--username …]`) |
| Sample demo college | `scripts/seed-demo.js` (`npm run seed:demo`) |
| SQLite import | `scripts/import-sqlite.js` |
| Render Blueprint | `render.yaml` |
| VPS service | `deploy/examx.service` |
| Reverse proxy / HTTPS | `deploy/Caddyfile` |
| API tests | `tests/api.test.js` |
| Browser E2E | `tests/browser.e2e.mjs` |
| Database data | `data/` (local only; git-ignored) |

There are no multipart file uploads or external services in the application: diagram photos are captured in-browser from the device camera and stored as data URLs in PostgreSQL. The `data/` directory and `.env`-style runtime state are excluded from Git.

---

<div align="center">

### 🍃 ExamX

**Secure examinations. Clear workflows. Reliable results.**

© ExamX — built by NIGHT

</div>
