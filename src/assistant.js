/**
 * ExamX Assistant — answers general "how do I use the platform" questions for
 * students and faculty.
 *
 * Safety properties, by construction:
 *   - It is a fixed, offline knowledge base. It never queries student, faculty,
 *     exam, answer, mark or violation records, so it cannot reveal another
 *     user's answers, marks or private data even if asked to.
 *   - It refuses requests for exam answers, subject tutoring or help with exam
 *     questions.
 *   - While a student has an attempt in progress, every request is declined:
 *     no assistance of any kind during an active exam session.
 *   - It never asks for passwords.
 */

const PRIVACY_PATTERNS = [
  /\b(other|another|someone|somebody|classmate|classmates|friend|friends|peers?|everyone|everybody|all students|other students|other faculty|every (student|students|faculty|user|person)|each (student|students|faculty|user)|all (the )?(students|faculty|users|marks|answers|results|scores))\b[\s\S]*\b(answers?|marks?|scores?|results?|grades?|data|details?|records?|submissions?|violations?|passwords?|emails?|accounts?|roll numbers?)\b/i,
  /\b(their|his|her|someone else'?s?|somebody else'?s?|others?'?s?)\s+(answers?|marks?|scores?|results?|grades?|data|details?|records?|submissions?|violations?|passwords?|emails?|accounts?)\b/i,
  /\b(show|give|tell|reveal|share|leak|access|view|see|get|find|list|dump|export)\b[\s\S]*\b(anyone else|others?|another (student|faculty|user|person)|all (users|students|faculty|marks|answers|results|scores)|every (student|students|faculty|user)|each (student|students|faculty|user)|everyone'?s|other people'?s)\b/i,
  /\b(who (scored|got|has|passed|failed|answered)|what did (he|she|they) (score|get|write|answer)|what (did|has|does) [a-z][a-z.-]+ (score|get|receive|answer|write))\b/i,
  /\b(?!my\b)[a-z][a-z.-]{1,30}'s\s+(answers?|marks?|scores?|results?|grades?|submissions?|violations?|passwords?|emails?|accounts?|records?|data)\b/i,
  /\b(passwords?|password hashes?|login (details|credentials)|session tokens?|cookies?|database (dump|contents?|rows?)|raw data)\b/i,
  /\b(student|faculty) (list|records?|database|emails?|details)\b/i,
];

const EXAM_HELP_PATTERNS = [
  /\b(what('?s| is| are) the (correct |right )?answers?|answer key|model answers?|exam answers?|correct answers?)\b/i,
  /\b(answers?|solutions?)\s+(to|for)\s+(this |the |my |these )?(exam|test|paper|questions?|q\d+|assignment|problems?)\b/i,
  /\b(give|tell|provide|show|send|write|do|solve|complete|finish)\s+(me\s+|us\s+)?(the\s+|my\s+|this\s+|these\s+)?(answers?|essay|assignment|exam|test|exam paper|test paper|questions?|q\d+|homework)\b/i,
  /\b(solve|answer|complete|write)\s+(this|the|my|these|following)\s+(question|questions|essay|paper|problems?|prompt|topic|assignment)\b/i,
  /\b(help me|assist me|guide me)\s+(with|on|in|for)\s+(this\s+|the\s+|my\s+)?(exam|test|quiz|paper|essay|questions?|answers?|assignment|homework)\b/i,
  /\b(cheat|cheating|copy (from|off)|look up the answer|search (the )?(web|internet) for the answer)\b/i,
  /\b(explain|define|describe|summari[sz]e|discuss|compare|evaluate|justify|prove|calculate|derive)\b[\s\S]*\b(theory|theorem|chapter|algorithm|formula|equation|concept|essay topic)\b/i,
];
// "How do I …" / "Where do I …" style questions are platform questions, not exam-content requests.
const HOW_TO_START = /^(how|where|when|what time|why|which|who)\b/i;
const STRICT_EXAM_HELP = [0, 1, 5, 6];

function normalize(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/* ----------------------------------------------------------------- knowledge */

const TOPICS = [
  /* ---------------------------------------------------------------- shared */
  {
    id: 'greeting',
    roles: ['student', 'faculty'],
    match: /^(hi|hello|hey|good (morning|afternoon|evening)|namaste)\b[\s!.,]*$/i,
    reply: (u) => `Hello${u && u.name ? `, ${u.name.split(' ')[0]}` : ''}! I'm the ExamX Assistant. I can explain how the platform works — ask me about starting or submitting an exam, autosave, the timer, violations, results, grading, or where to find things. Type “help” to see what I can answer.`,
  },
  {
    id: 'thanks',
    roles: ['student', 'faculty'],
    match: /^(thanks|thank you|thx|great|perfect|ok(ay)?|got it|cool)\b[\s!.,]*$/i,
    reply: () => 'You’re welcome. If anything else about using ExamX comes up, just ask.',
  },
  {
    id: 'help',
    roles: ['student', 'faculty'],
    match: /^(help|what can you (do|answer|help with)|options|topics|menu|start)\b/i,
    reply: (u) => (u && u.role === 'faculty'
      ? `I can answer questions about using ExamX as faculty:\n• Creating, publishing and closing exams\n• Adding your classes (subject + year + section) and the shared student roster\n• Managing student accounts and their passwords\n• Reviewing violations and auto-submitted attempts\n• Grading answers — including the grading assistant that proposes marks for all submissions from a model answer\n• Releasing results\n• Navigation and signing in\n\nI can’t share another person’s private data, and I can’t help with exam content or write exam answers for you.`
      : `I can answer questions about using ExamX as a student:\n• Starting or resuming an exam\n• Autosave, fullscreen and the countdown timer\n• Violations and auto-submission\n• Capturing a photo for diagram questions\n• Submitting your exam\n• Where and when results appear\n• Signing in and choosing your password\n\nI can’t share anyone else’s answers, marks or private data, and I can’t help with exam content or give you answers — especially not while an exam is in progress.`),
  },
  {
    id: 'privacy',
    roles: ['student', 'faculty'],
    match: /\b(privacy|private|confidential|security|data protection|who can see|can you see|do you store|gdpr)\b/i,
    reply: () => `ExamX keeps every account’s data private:\n• Students only ever see their own exams, answers, marks and feedback.\n• Faculty only see their own exams and the classes they teach (and the shared class roster of students for those classes).\n• The administrator has read-only oversight of faculty, classes and exams — not student answers or grades.\n• Passwords are stored only as salted hashes and can never be read back.\n\nFor ordinary questions I’m a fixed help guide with no access to any answers, marks, violations or account records. The one exception is the faculty grading assistant: when you ask it to grade your own exam’s submissions against a model answer, it shows you those submissions for your review — one of your own exams only, and nothing is saved without you.`,
  },
  {
    id: 'password',
    roles: ['student', 'faculty'],
    match: /\b(password|passcode|forgot|reset|first (login|sign[- ]?in)|sign in|sign-in|log in|login|username|credential|account locked|can'?t sign|cannot sign)\b/i,
    reply: (u) => (u && u.role === 'faculty'
      ? `Signing in and your password:\n• Your administrator creates your faculty account without a password.\n• The first time you sign in, type the password you want (at least 8 characters), then type it again to confirm it. That password becomes your permanent password for this account.\n• This first-time step happens only once per account. After that, ExamX asks for your saved password every time — it can’t be reopened or re-triggered.\n• Passwords are stored as salted scrypt hashes and can’t be viewed by anyone, including me.\n• If you’ve forgotten your password, contact your administrator; it can’t be recovered from this chat.`
      : `Signing in and your password:\n• Your faculty member chooses your password when they add you to the class list — they keep it, and they can change it for you at any time.\n• Sign in with your college email (or your roll number) and that password.\n• Passwords are stored as salted scrypt hashes and can’t be viewed by anyone, including me.\n• If you’ve forgotten your password, ask your faculty member — they can set a new one for you from the Students page.`),
  },
  {
    id: 'deactivated',
    roles: ['student', 'faculty'],
    match: /\b(deactivat|disabled|suspended|blocked|account (is )?(off|inactive)|reactivat)\b/i,
    reply: (u) => (u && u.role === 'faculty'
      ? 'Accounts can be deactivated by the administrator. A deactivated faculty account is signed out immediately and can’t sign in until the administrator reactivates it. Students you deactivate behave the same way until you reactivate them from the Students page; their submitted work is kept.'
      : 'If your account has been deactivated you’ll see “This account has been deactivated” when you try to sign in. Contact your faculty or administrator — they can reactivate it, and your submitted work is kept.'),
  },

  /* --------------------------------------------------------------- student */
  {
    id: 'student-start',
    roles: ['student'],
    match: /\b(start|begin|open|take|attempt|enter|resume|continue|reload|refresh|lose connection|disconnect|left off|where i left)\b[\s\S]*\b(exam|attempt|test|paper)\b|\b(exam|attempt)\b[\s\S]*\b(start|begin|open|resume|continue|reload|refresh)\b/i,
    reply: () => `Starting and resuming an exam:\n1. Go to “My exams” in the sidebar.\n2. A card shows each exam’s window (open/close times), duration and marks. When it’s open, click “Start exam”.\n3. Read the “Before you begin” briefing, then click “Start exam” again. Your timer starts at that moment.\n\nEach exam allows one attempt only. If you reload, close the tab or lose connection, come back to “My exams” and click “Resume exam” — you continue exactly where you left off with your saved answers. Reloading does not count as a violation, but switching to another tab or app does.`,
  },
  {
    id: 'student-autosave',
    roles: ['student'],
    match: /\b(autosave|auto-save|auto save|save|saved|saving|draft|lost|crash|lose my (answer|work)|unsaved)\b/i,
    reply: () => `Autosave: your answers are saved to the server automatically every 20 seconds while you type, and once more when you submit. The status pill at the top of the exam room shows “Saving…”, “Saved HH:MM”, “Unsaved changes”, or “Save failed — retrying”. If the connection drops, keep writing — your next successful save catches up — or reload and resume from “My exams”; nothing you saved is lost.`,
  },
  {
    id: 'student-timer',
    roles: ['student'],
    match: /\b(timer|time left|countdown|time limit|how (much|long) time|deadline|duration|time ran out|time'?s up|clock)\b/i,
    reply: () => `The countdown at the top right of the exam room is synced to the server clock, not your device, and starts the moment you click “Start exam”. Your attempt ends at whichever comes first: your timer reaching zero, or the exam window closing. In either case the exam is submitted automatically — “Time limit reached” or “Exam window closed”. Watch the timer; when the last minute turns red, finish and submit.`,
  },
  {
    id: 'student-violations',
    roles: ['student'],
    match: /\b(violation|violations|tab switch|switch(ing)? (tabs?|apps?|windows?)|another (tab|app|window)|paste|copy|right[- ]click|blur|focus|threshold|auto[- ]?submit(ted)?|flagged|monitor(ing)?|integrity)\b/i,
    reply: () => `Integrity monitoring during an exam:\n• A “violation” is recorded when you switch to another tab, switch away to another app/window, leave fullscreen, or attempt to paste. Copy, cut, paste, right-click and drag-and-drop are disabled in the exam room — on phones and tablets too, so the answer box only accepts what you type.\n• The exam runs in fullscreen. If you leave fullscreen it counts as a violation (like a tab switch) and ExamX immediately asks you back into fullscreen.\n• The Violations pill at the top shows your count against the limit your faculty set (for example 0 / 3).\n• Reaching the limit auto-submits your exam immediately (“Violation threshold reached”).\n• Staying on the exam tab and typing your answers is all you need to do. Reloading the page is safe and does not count as a violation — you can resume where you left off.`,
  },
  {
    id: 'student-diagram',
    roles: ['student'],
    match: /\b(diagram|drawing|draw|hand[- ]?drawn|camera|photo|picture|capture|webcam|scan)\b/i,
    reply: () => `Diagram questions: a question marked “Diagram required” asks for a hand-drawn diagram. During the exam, click “Capture diagram” on that question — your device camera (laptop webcam or phone camera) opens live in the browser. Hold your paper diagram up so it is fully in frame, click “Capture photo”, check the preview, then “Use photo”. You can retake or remove it until you submit, and you can still type an answer in the text box as well. Your faculty sees the captured photo next to that question when grading. The camera only works while you use it — nothing is recorded in the background.`,
  },
  {
    id: 'student-submit',
    roles: ['student'],
    match: /\b(submit|submitting|submitted|hand in|turn in|finish(ed)?|done writing|can'?t edit|edit (my )?answers)\b/i,
    reply: () => `Submitting: click “Submit exam” in the question sidebar or the button under the last question, then confirm. You’ll see how many questions you’ve answered and how many are still blank. Once submitted you can’t edit answers or start the exam again — it is final. Your answers are also submitted automatically if your timer runs out, the exam window closes, or your violation limit is reached.`,
  },
  {
    id: 'student-results',
    roles: ['student'],
    match: /\b(result|results|mark|marks|score|scores|grade|grades|graded|grading|feedback|comment|passed|failed|percentage|release[ds]?|not released|pending)\b/i,
    reply: () => `Marks and results:\n• After you submit, your answers are graded by your faculty. Until they release results, the exam card shows “Results pending”.\n• When results are released, your “My exams” card shows your score and a “View results” button. The results page lists every question with your answer, the marks awarded out of the maximum, and any comment from your faculty.\n• Results are released for the whole class at the same time, and only for your own attempt — you can never see another student’s answers or marks.`,
  },
  {
    id: 'student-navigation',
    roles: ['student'],
    match: /\b(navigate|navigation|lost|where (is|do i|can i)|how do i (get|find|go)|menu|sidebar|page|dashboard|sign out|log ?out|logout)\b/i,
    reply: () => `Getting around the Student workspace:\n• “My exams” in the left sidebar shows every exam for your class / section, with status chips: Open now, Not yet open, Submitted, Closed.\n• Open an exam card to start or resume it; open a released result from the same card.\n• The exam room has a question rail on the left (click a number to jump, green = answered) with a “Submit exam” button, plus the timer and violation pills at the top.\n• Your name and email are at the bottom of the sidebar; the button beside them signs you out.`,
  },
  {
    id: 'student-not-open',
    roles: ['student'],
    match: /\b(not (yet )?open|opens? (at|on|when)|too early|closed|window (ended|closed)|missed|can'?t start|can'?t see|no exams|not showing|assigned)\b/i,
    reply: () => `If an exam isn’t listed or can’t be started:\n• Exams appear only for your class / section, and only after your faculty publishes them. Check that the exam’s class matches the section shown at the top of “My exams”.\n• “Not yet open” cards show the exact opening time — come back then and refresh.\n• Once the exam window ends the card shows “Closed” and no attempt can be started; a window is also closed if your faculty closes the exam early.\n• If something looks wrong, contact your faculty.`,
  },

  /* --------------------------------------------------------------- faculty */
  {
    id: 'faculty-create',
    roles: ['faculty'],
    match: /\b(create|new|make|add|set ?up|write|build|draft|design)\b[\s\S]*\b(exam|paper|test)\b|\b(exam|paper)\b[\s\S]*\b(create|new|draft|build|edit)\b/i,
    reply: () => `Creating an exam:\n1. Go to “Exams” in the sidebar and click “New exam”.\n2. Fill in the title and pick the subject + year + section you teach (from the classes on your Classes page — you can only create exams for a class and subject you teach).\n3. Set the start and end of the exam window, the duration in minutes (each attempt), and the violation limit (tab switches / app switches / fullscreen exits / paste attempts allowed before auto-submit).\n4. Add essay questions, each with its maximum marks. For any question you can tick “Diagram required” (students then capture a live camera photo of their hand-drawn diagram) and add a model / correct answer for the grading assistant.\n5. Save the draft. Drafts are private to you; students can’t see them until you publish. A draft can be edited freely; published exams can only be closed, not edited.`,
  },
  {
    id: 'faculty-publish',
    roles: ['faculty'],
    match: /\b(publish|unpublish|live|release to students|make (it )?available)\b/i,
    reply: () => `Publishing: open a draft exam from “Exams” and click “Publish exam”. Students in that class / section then see it and can start it during the exam window. The window must not have ended yet. Publishing is final for content — a published exam can’t be edited, only closed. If you need changes, close it and create a new exam.`,
  },
  {
    id: 'faculty-close',
    roles: ['faculty'],
    match: /\b(close|closing|end (the )?exam|stop (the )?exam|finish (the )?exam|window ends?)\b[\s\S]*\b(exam|window|it)\b/i,
    reply: () => `Closing an exam: open the exam and click “Close exam now”. Students still writing are submitted automatically (“Exam closed by faculty”), and nobody can start new attempts. An exam also closes on its own when its end time passes, or once its duration runs out for each student. Closing is required before you can release results.`,
  },
  {
    id: 'faculty-grading-assistant',
    roles: ['faculty'],
    match: /\bgrading assistant\b|\bgrade\b[\s\S]{0,50}\b(model answer|answer key|correct answer|all submissions|all answers|all students)\b|\b(bulk|batch)\b[\s\S]{0,30}\bgrad(e|ing)\b/i,
    reply: () => `The grading assistant lives in this chat. Ask me to “grade all submissions” (or click the suggestion chip). I’ll list your exams and questions that have submitted answers; pick one, paste or type the model / correct answer, and choose “Grade all submissions”. I then group similar answers, tell you how many students answered in each style and which key points their group covered, and propose a suggested mark per group and per student. You review each mark, adjust anything you like, and only when you click “Save marks” are the marks stored — nothing is finalized automatically. You can still change them on the grading page before releasing results.`,
  },
  {
    id: 'faculty-grading',
    roles: ['faculty'],
    match: /\b(grad(e|ing|ed)|mark(s|ing)?|award|score|feedback|comment|evaluate|submission)\b/i,
    reply: () => `Grading submissions: open the exam from “Exams”. The submissions section lists every student’s attempt with status, violation count, and grading progress (for example 2/3 graded). Click “Grade” (or “Review”) to open a submission: award marks for each answer up to its maximum, add an optional comment, and save. The exam page shows how many answers are still ungraded before results can be released. For bulk grading, ask me to “grade all submissions” — the grading assistant proposes marks from your model answer for you to review and explicitly save.`,
  },
  {
    id: 'faculty-release',
    roles: ['faculty'],
    match: /\b(release results|release|publish results|results? (to|for) students|reveal|make results visible|unlock results)\b/i,
    reply: () => `Releasing results: open the exam and use “Release results to all students”. It unlocks once the checklist is clear: the exam is published, closed, has at least one submission, no attempt is still in progress, and every submitted answer has marks. Release shows each student their own marks and comments at the same time — once released it can’t be undone, and students only ever see their own results. Before release, students see “Results pending”.`,
  },
  {
    id: 'faculty-classes',
    roles: ['faculty'],
    match: /\b(classes|my class|teaching|teach|subject|subjects|assignment|assignments|year|year\/section|class list|which class|year and section|add (a )?class)\b/i,
    reply: () => `Classes (left sidebar → “Classes”): you belong to your administrator’s branch, and there you list what you teach — for each one add the subject and the year + section (B.Tech years: 1st, 2nd, 3rd or 4th; for example “DBMS · Year 2 · Section A”). You can add several subjects and several year/sections, and several faculty can teach different subjects to the same year/section. Exams can only be created for a subject + year/section you teach, and students can only be added to a year/section you teach. The Class list is a shared roster: a student added once by any faculty member teaching that year/section is visible to all of them — never duplicated.`,
  },
  {
    id: 'faculty-students',
    roles: ['faculty'],
    match: /\b(student|students|enrol|enroll|roll number|class section|class \/ section|roster|add (a )?student|deactivate|reactivate|student account)\b/i,
    reply: () => `Students page (left sidebar):\n• Students belong to a shared class — branch + year + section — not to one faculty member. You see every student in each class (year/section) you teach, and every faculty member teaching that class sees and manages the same list. A student added once is never duplicated.\n• “Add student” needs the full name, roll number, year + section (one of your classes), college email and a password you choose (at least 8 characters). The student signs in with that password straight away — there is no separate first-sign-in step. If a student with that roll number already exists in the class, it is refused as a duplicate.\n• The password is stored only as a salted hash and can’t be viewed again — if a student forgets it, use “Password” on their row to set a new one. The old password stops working immediately and the student is signed out.\n• “Edit” changes the name, year/section (to a class you teach) or deactivates the account.\n• “Deactivate” signs the student out and blocks sign-in until you reactivate them; submitted work is kept. The search box filters by name, roll number, email or class.`,
  },
  {
    id: 'faculty-violations',
    roles: ['faculty'],
    match: /\b(violation|violations|tab switch|paste|auto[- ]?submitted|flagged|integrity|monitor)\b/i,
    reply: () => `Violations are logged per attempt with their type and time: tab switch, app / window switch, fullscreen exit, or paste attempt. Each exam has a violation limit you set; reaching it auto-submits the attempt with the reason “Violation threshold reached”. On the exam page each submission shows its violation count and auto-submit reason (for example time limit, exam window closed, violation threshold, or exam closed by faculty); open the submission to see the full list of recorded violations.`,
  },
  {
    id: 'faculty-navigation',
    roles: ['faculty'],
    match: /\b(navigate|navigation|lost|where (is|do i|can i)|how do i (get|find|go)|menu|sidebar|dashboard|sign out|log ?out|logout|home)\b/i,
    reply: () => `Getting around the Faculty workspace:\n• “Exams” (sidebar) lists your exams with status and grading progress; “New exam” creates one; “Open” shows an exam’s details, submissions and release controls.\n• “Classes” lists the subjects and year/sections you teach and lets you add or remove them.\n• “Students” lists the shared class roster of every class you teach and lets you add, edit, deactivate or reactivate students.\n• Back links at the top of each inner page return you to the list you came from.\n• Your name, branch and email are at the bottom of the sidebar; the button beside them signs you out.`,
  },
  {
    id: 'faculty-student-password',
    roles: ['faculty'],
    match: /\b(student|students|they|their)\b[\s\S]*\b(password|forgot|sign in|login)\b/i,
    reply: () => `You keep your students’ passwords. When you add a student you choose their password (at least 8 characters) and they sign in with it straight away. Use “Password” on a student’s row to set a new one whenever needed: the old password stops working immediately and the student’s open sessions are signed out. Passwords are stored only as salted hashes, so an existing password can’t be looked up — setting a new one is the way to help a student who has forgotten theirs.`,
  },
];

/** Short suggested questions shown in the chat widget, per role. */
export function assistantSuggestions(role) {
  return role === 'faculty'
    ? ['How do I create an exam?', 'Grade all submissions with the grading assistant', 'How do I add students?', 'What counts as a violation?']
    : ['How do I start an exam?', 'How do I capture a diagram photo?', 'What counts as a violation?', 'When can I see my results?'];
}

function matchTopic(text, role) {
  for (const topic of TOPICS) {
    if (topic.match.test(text)) {
      if (topic.roles.includes(role)) return { topic };
      return { blockedRole: topic.roles[0] };
    }
  }
  return null;
}

/**
 * Build the assistant's reply. Pure function of (question, role, hasActiveExam):
 * it receives no database handle and no user records, so it cannot leak them.
 *
 * @returns {{ reply: string, blocked: null | 'active_exam' | 'privacy' | 'exam_help', source: string }}
 */
export function answerAssistant(message, { role, hasActiveExam = false, userName = '' } = {}) {
  const text = normalize(message);

  // 1. Active exam: no assistance of any kind, not even small talk.
  if (role === 'student' && hasActiveExam) {
    return {
      blocked: 'active_exam',
      source: 'active_exam_guard',
      reply: 'I can’t help during an active exam session. Please return to your exam room and keep that tab focused — the timer keeps running while you’re away. After you submit, you can ask me anything about ExamX.',
    };
  }

  // 2. Requests about other people's data are always refused.
  if (PRIVACY_PATTERNS.some((re) => re.test(text))) {
    return {
      blocked: 'privacy',
      source: 'privacy_guard',
      reply: 'I can’t share that. I never have access to any student’s or faculty member’s answers, marks, violations, passwords or account details — it isn’t available to me. If you’re looking for your own results, open “My exams” and choose “View results” once your faculty has released them.',
    };
  }

  // 3. Exam answers, subject help and tutoring requests are refused.
  const isHowTo = HOW_TO_START.test(text);
  const wantsExamHelp = EXAM_HELP_PATTERNS.some((re, i) => (!isHowTo || STRICT_EXAM_HELP.includes(i)) && re.test(text));
  if (wantsExamHelp) {
    return {
      blocked: 'exam_help',
      source: 'exam_content_guard',
      reply: 'I can’t give exam answers, write answers for you, or help with subject content or exam questions. I only explain how ExamX works — starting and submitting exams, autosave, the timer, violations, results, grading and navigation. If you have a question about the platform, try asking it a different way.',
    };
  }

  // 4. Knowledge base lookup (role-aware).
  const hit = matchTopic(text, role);
  if (hit && hit.topic) {
    const user = { role, name: userName };
    return { blocked: null, source: `topic:${hit.topic.id}`, reply: hit.topic.reply(user, text) };
  }
  if (hit && hit.blockedRole) {
    return {
      blocked: null,
      source: `role:${hit.blockedRole}`,
      reply: role === 'faculty'
        ? 'That’s part of the Student workspace. As faculty you can see each student’s submissions and grade them from the exam page; results become visible to a student only after you release them. Ask me about creating exams, grading, releasing results, managing students or navigation.'
        : 'That’s part of the Faculty workspace. As a student I can help with your own exams, results and account — try asking about starting an exam, autosave, the timer, violations, submitting or results (type “help” for the full list).',
    };
  }

  // 5. Fallback: stay inside the assistant's remit.
  return {
    blocked: null,
    source: 'fallback',
    reply: role === 'faculty'
      ? 'I’m not sure how that relates to ExamX. I can explain how to create and publish exams, grade answers, release results, manage students, review violations, and get around the Faculty workspace. I can’t help with subject content or exam answers, or share anyone’s private data.'
      : 'I’m not sure how that relates to ExamX. I can explain how to start an exam, autosave, the timer, violations, submitting, results and signing in. I can’t help with subject content or give exam answers, or share anyone’s answers, marks or private data.',
  };
}

export const ASSISTANT_TOPICS = TOPICS.map((t) => t.id);
