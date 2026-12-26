import * as XLSXNS from 'xlsx';

const XLSX = XLSXNS.default || XLSXNS;

/* ------------------------------------------------------------------ helpers */

function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  return String(v).replace(/\u00a0/g, ' ').trim();
}

function normHeader(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function isBlankRow(row) {
  return !row || row.every((c) => cellText(c) === '');
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
}

function stripHtml(s) {
  return decodeEntities(String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** Parse CSV / TSV / semicolon-delimited text into a 2D array (quotes supported). */
export function parseDelimited(text, delimiter) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  let delim = delimiter;
  if (!delim) {
    const first = src.split(/\r?\n/).find((l) => l.trim() !== '') || '';
    if (first.includes('\t')) delim = '\t';
    else if (first.includes(';') && !first.includes(',')) delim = ';';
    else delim = ',';
  }
  const rows = [];
  let row = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cur += '"'; i += 1; } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cur);
      cur = '';
      rows.push(row);
      row = [];
    } else {
      cur += ch;
    }
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.map((r) => r.map((c) => String(c).trim()));
}

function rowsFromSheet(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  // Use the first worksheet (the data sheet); later sheets are instructions.
  const name = wb.SheetNames[0];
  if (!name) return [];
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: false, blankrows: false });
  return rows.map((r) => (Array.isArray(r) ? r.map(cellText) : [cellText(r)]));
}

/** Extract HTML tables as arrays of rows; falls back to text lines parsed heuristically. */
function rowsFromHtml(html) {
  const tables = String(html || '').match(/<table[\s\S]*?<\/table>/gi) || [];
  const out = [];
  for (const table of tables) {
    const trs = table.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    for (const tr of trs) {
      const cells = tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || [];
      out.push(cells.map(stripHtml));
    }
  }
  return out.filter((r) => !isBlankRow(r));
}

function rowsFromText(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\u00a0/g, ' ').trim()).filter(Boolean);
  const rows = [];
  for (const line of lines) {
    if (line.includes('|')) {
      rows.push(line.split('|').map((c) => c.trim()).filter((c, i, a) => !(c === '' && (i === 0 || i === a.length - 1))));
    } else if (line.includes('\t')) {
      rows.push(line.split('\t').map((c) => c.trim()));
    } else if (/\s{2,}/.test(line)) {
      rows.push(line.split(/\s{2,}/).map((c) => c.trim()));
    } else {
      rows.push([line.trim()]);
    }
  }
  return rows;
}

async function rowsFromPdf(buffer) {
  const mod = await import('pdf-parse/lib/pdf-parse.js');
  const pdfParse = mod.default || mod;
  const result = await pdfParse(buffer);
  return rowsFromText(result.text || '');
}

async function rowsFromDocx(buffer) {
  const mod = await import('mammoth');
  const mammoth = mod.default || mod;
  const html = await mammoth.convertToHtml({ buffer });
  const tableRows = rowsFromHtml(html.value || '');
  if (tableRows.length) return tableRows;
  const raw = await mammoth.extractRawText({ buffer });
  return rowsFromText(raw.value || '');
}

async function readFileRows(filename, buffer) {
  const name = String(filename || '').toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
  if (ext === '.xlsx' || ext === '.xls') return { rows: rowsFromSheet(buffer), format: 'Excel' };
  if (ext === '.csv' || ext === '.tsv' || ext === '.txt') {
    const text = buffer.toString('utf8');
    return { rows: parseDelimited(text, ext === '.tsv' ? '\t' : undefined), format: ext === '.csv' ? 'CSV' : 'text' };
  }
  if (ext === '.pdf') return { rows: await rowsFromPdf(buffer), format: 'PDF' };
  if (ext === '.docx') return { rows: await rowsFromDocx(buffer), format: 'Word' };
  if (ext === '.doc') throw new Error('Legacy .doc files are not supported — save the file as .docx, .xlsx, .csv or .pdf.');
  throw new Error('Unsupported file type. Upload an Excel (.xlsx), CSV, PDF or Word (.docx) file.');
}

/* ----------------------------------------------------------- student rosters */

function findHeaderMap(rows, keyDefs) {
  for (let i = 0; i < Math.min(rows.length, 12); i += 1) {
    const row = rows[i];
    const map = {};
    const normalized = row.map(normHeader);
    for (const [key, matcher] of Object.entries(keyDefs)) {
      const idx = normalized.findIndex((h) => h && matcher(h));
      if (idx >= 0) map[key] = idx;
    }
    const matched = Object.keys(map).length;
    if (matched >= 2) return { headerIndex: i, map };
  }
  return null;
}

const STUDENT_KEYS = {
  name: (h) => h === 'name' || h === 'full name' || h === 'student name' || h === 'student' || h === 'candidate name' || h === 'name of student' || h === 'name of the student',
  roll: (h) => ['roll', 'roll no', 'roll number', 'rollno', 'roll num', 'regd no', 'regd', 'registration no', 'registration number', 'student id', 'id', 'usn', 'hall ticket number', 'hall ticket', 'username'].includes(h)
    || h.startsWith('roll ') || h.includes('roll number') || h.includes('registration number'),
  email: (h) => ['email', 'email address', 'mail', 'e mail', 'college email', 'student email'].includes(h) || h.includes('email'),
};

function looksLikeStudentHeader(row) {
  const normalized = row.map(normHeader);
  return normalized.some((h) => STUDENT_KEYS.name(h)) && normalized.some((h) => STUDENT_KEYS.roll(h));
}

/**
 * Parse a student roster file into raw rows { row_number, name, roll_number, email }.
 * Supports .xlsx/.xls, .csv/.tsv, .pdf and .docx (tables or text lines).
 */
export async function parseStudentFile(filename, buffer) {
  const { rows, format } = await readFileRows(filename, buffer);
  const cleaned = rows.filter((r) => !isBlankRow(r));
  if (!cleaned.length) return { format, rows: [] };

  const found = findHeaderMap(cleaned, STUDENT_KEYS);
  let map; let start;
  if (found && found.map.name !== undefined && found.map.roll !== undefined) {
    map = found.map;
    start = found.headerIndex + 1;
  } else {
    // Positional fallback: name | roll number | email
    map = { name: 0, roll: 1, email: 2 };
    start = 0;
  }

  const out = [];
  for (let i = start; i < cleaned.length; i += 1) {
    const row = cleaned[i];
    if (isBlankRow(row)) continue;
    if (looksLikeStudentHeader(row)) continue;
    let name = cellText(row[map.name]);
    let roll = cellText(row[map.roll]);
    let email = map.email !== undefined ? cellText(row[map.email]) : '';
    // Text-line fallback: one cell holding "Name RollNumber email" or similar.
    if (!email && !roll && name) {
      const tokens = name.split(/\s+/).filter(Boolean);
      const emailTok = tokens.find((t) => t.includes('@'));
      const rest = tokens.filter((t) => t !== emailTok);
      const rollIdx = [...rest].reverse().findIndex((t) => /\d/.test(t) && /^[A-Za-z0-9._/-]+$/.test(t));
      if (rollIdx >= 0) {
        const idx = rest.length - 1 - rollIdx;
        roll = rest[idx];
        name = rest.filter((_, j) => j !== idx).join(' ');
        email = emailTok || '';
      } else {
        continue; // title / instruction line
      }
    } else if (!email && name && map.email === undefined) {
      // positional with only two columns: name, roll
    }
    if (!name && !roll && !email) continue;
    out.push({ row_number: i + 1, name, roll_number: roll, email });
  }
  return { format, rows: out };
}

/* ---------------------------------------------------------- question sheets */

function optionLetterFromHeader(h) {
  const m = /^(?:option|opt|choice)?\s*([a-f])$/.exec(h);
  if (m) return m[1].toUpperCase();
  const n = /^(?:option|opt|choice)\s*([1-6])$/.exec(h);
  if (n) return 'ABCDEF'[Number(n[1]) - 1];
  return null;
}

const QUESTION_KEYS = {
  question: (h) => ['question', 'question text', 'question title', 'question statement', 'q', 'question description'].includes(h),
  type: (h) => ['type', 'question type', 'q type'].includes(h) || h.endsWith(' type'),
  correct: (h) => ['correct answer', 'correct option', 'correct', 'answer', 'answer key', 'correct choice'].includes(h) || h.startsWith('correct '),
  marks: (h) => ['marks', 'max marks', 'maximum marks', 'mark', 'score', 'points', 'max score'].includes(h),
  model: (h) => ['model answer', 'explanation', 'answer explanation', 'reason'].includes(h) || h.includes('model answer'),
  diagram: (h) => h.includes('diagram'),
};

function parseQuestionRows(rows) {
  const cleaned = rows.map((r) => r.map(cellText)).filter((r) => !isBlankRow(r));
  if (!cleaned.length) return { questions: [], errors: [{ row_number: 0, message: 'The file has no question rows.' }], total_rows: 0 };

  // Find header row and map columns.
  let headerIndex = -1;
  let map = null;
  const optionCols = {};
  for (let i = 0; i < Math.min(cleaned.length, 12); i += 1) {
    const normalized = cleaned[i].map(normHeader);
    const m = {};
    for (const [key, matcher] of Object.entries(QUESTION_KEYS)) {
      const idx = normalized.findIndex((h) => h && matcher(h));
      if (idx >= 0) m[key] = idx;
    }
    const opts = {};
    normalized.forEach((h, idx) => {
      const letter = optionLetterFromHeader(h);
      if (letter) opts[letter] = idx;
    });
    if (m.question !== undefined && (Object.keys(opts).length >= 2 || m.type !== undefined || m.correct !== undefined)) {
      headerIndex = i;
      map = m;
      Object.assign(optionCols, opts);
      break;
    }
  }
  let effectiveMap = map;
  if (!effectiveMap) {
    // Positional fallback matching the template order:
    // Question | Option A | Option B | Option C | Option D | Correct Answer | Marks | Model Answer
    effectiveMap = { question: 0, marks: 6, model: 7 };
    Object.assign(optionCols, { A: 1, B: 2, C: 3, D: 4 });
    effectiveMap.correct = 5;
    headerIndex = -1;
  }

  const start = headerIndex + 1;
  const questions = [];
  const errors = [];
  const seenQuestionTexts = new Map();
  for (let i = start; i < cleaned.length; i += 1) {
    const row = cleaned[i];
    const rowNo = i + 1;
    if (isBlankRow(row)) continue;
    const questionText = cellText(row[effectiveMap.question]);
    if (!questionText) {
      // If the row only has header-like words, skip; otherwise report missing question.
      const nonEmpty = row.filter((c) => c !== '');
      if (nonEmpty.length) errors.push({ row_number: rowNo, message: `Row ${rowNo}: question text is missing.` });
      continue;
    }
    const rawType = effectiveMap.type !== undefined ? cellText(row[effectiveMap.type]).toLowerCase() : '';
    const optionEntries = Object.keys(optionCols)
      .sort()
      .map((letter) => ({ letter, text: cellText(row[optionCols[letter]]) }))
      .filter((o) => o.text !== '');
    const isEssay = /essay|subjective|long|descriptive/.test(rawType) || (!rawType && optionEntries.length === 0);
    const type = isEssay ? 'essay' : 'mcq';
    const rowErrors = [];

    if (seenQuestionTexts.has(questionText)) {
      rowErrors.push(`duplicates the question on row ${seenQuestionTexts.get(questionText)}`);
    } else {
      seenQuestionTexts.set(questionText, rowNo);
    }

    let marks = null;
    if (effectiveMap.marks !== undefined) {
      const rawMarks = cellText(row[effectiveMap.marks]);
      if (rawMarks !== '') {
        const n = Number(rawMarks);
        if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 1000) {
          rowErrors.push(`marks "${rawMarks}" must be a whole number between 1 and 1000.`);
        } else marks = n;
      }
    }
    if (marks === null) marks = type === 'mcq' ? 1 : 10;

    const modelRaw = effectiveMap.model !== undefined ? cellText(row[effectiveMap.model]) : '';
    const correctRaw = effectiveMap.correct !== undefined ? cellText(row[effectiveMap.correct]) : '';
    const diagramRaw = effectiveMap.diagram !== undefined ? cellText(row[effectiveMap.diagram]).toLowerCase() : '';
    const requires_diagram = ['yes', 'true', '1', 'y', 'required'].includes(diagramRaw);

    if (type === 'essay') {
      if (rowErrors.length) {
        errors.push({ row_number: rowNo, message: `Row ${rowNo}: ${rowErrors.join(' ')}` });
        continue;
      }
      questions.push({
        question_text: questionText,
        question_type: 'essay',
        options: [],
        correct_answer: null,
        max_marks: marks,
        requires_diagram,
        model_answer: (modelRaw || correctRaw || '').trim() || null,
      });
      continue;
    }

    // Multiple-choice question: options must be consecutive letters from A.
    const expectedLetters = 'ABCDEF'.slice(0, Math.max(optionEntries.length, 0)).split('');
    const actualLetters = optionEntries.map((o) => o.letter).join('');
    if (!optionEntries.length) {
      rowErrors.push('multiple-choice questions need options.');
    } else if (optionEntries.length < 2 || optionEntries.length > 6) {
      rowErrors.push(`needs between 2 and 6 options (found ${optionEntries.length}).`);
    } else if (actualLetters !== expectedLetters.join('')) {
      rowErrors.push(`option letters must be consecutive from A (found ${actualLetters}).`);
    }
    const optionTexts = optionEntries.map((o) => o.text);
    const dupOpt = optionTexts.find((t, idx) => optionTexts.findIndex((x) => x.toLowerCase() === t.toLowerCase()) !== idx);
    if (dupOpt) rowErrors.push(`has a duplicate option "${dupOpt}".`);

    let correctLetter = null;
    if (!correctRaw) {
      rowErrors.push('the correct answer is missing.');
    } else if (actualLetters === expectedLetters.join('')) {
      const up = correctRaw.trim().toUpperCase();
      if (/^[A-F]$/.test(up) && actualLetters.includes(up)) {
        correctLetter = up;
      } else if (/^[1-6]$/.test(up) && Number(up) <= optionEntries.length) {
        correctLetter = 'ABCDEF'[Number(up) - 1];
      } else {
        const matchIdx = optionTexts.findIndex((t) => t.toLowerCase() === correctRaw.trim().toLowerCase());
        if (matchIdx >= 0) correctLetter = 'ABCDEF'[matchIdx];
        else rowErrors.push(`the correct answer "${correctRaw}" does not match any option.`);
      }
    }

    if (rowErrors.length) {
      errors.push({ row_number: rowNo, message: `Row ${rowNo}: ${rowErrors.join(' ')}` });
      continue;
    }
    questions.push({
      question_text: questionText,
      question_type: 'mcq',
      options: optionTexts,
      correct_answer: correctLetter,
      max_marks: marks,
      requires_diagram,
      model_answer: modelRaw.trim() || null,
    });
  }
  return { questions, errors, total_rows: Math.max(0, cleaned.length - (headerIndex + 1)) };
}

/** Parse a questions file (.xlsx/.xls/.csv/.tsv/.pdf/.docx) into questions + row errors. */
export async function parseQuestionFile(filename, buffer) {
  const { rows, format } = await readFileRows(filename, buffer);
  return { format, ...parseQuestionRows(rows) };
}

/* ----------------------------------------------------------- xlsx builders */

function workbookBuffer(sheets) {
  const wb = XLSX.utils.book_new();
  for (const { name, rows, cols } of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    if (cols) ws['!cols'] = cols.map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

export function buildStudentTemplateXlsx() {
  return workbookBuffer([
    {
      name: 'Students',
      rows: [
        ['Name', 'Roll Number', 'Email'],
        ['Aarav Sharma', '22IT0101', 'aarav.sharma@college.edu'],
        ['Sita Reddy', '22IT0102', ''],
      ],
      cols: [28, 18, 32],
    },
    {
      name: 'Instructions',
      rows: [
        ['Student bulk upload template'],
        ['1. Select the year in ExamX before uploading this file.'],
        ['2. Fill one student per row under Name, Roll Number and Email.'],
        ['3. Email is optional — leave it blank and ExamX generates one from the roll number using your college domain.'],
        ['4. Delete the example rows before uploading your own list.'],
        ['5. Roll numbers must be unique; blanks and duplicates are highlighted in the preview so you can correct them before saving.'],
      ],
      cols: [100],
    },
  ]);
}

export function buildQuestionsTemplateXlsx() {
  return workbookBuffer([
    {
      name: 'Questions',
      rows: [
        ['Question', 'Type', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Marks', 'Model Answer'],
        ['Which protocol provides reliable, ordered delivery?', 'MCQ', 'UDP', 'TCP', 'ICMP', 'ARP', 'B', 2, ''],
        ['Explain the CAP theorem with an example.', 'Essay', '', '', '', '', '', 10, 'A distributed store can guarantee only two of consistency, availability and partition tolerance.'],
      ],
      cols: [50, 10, 22, 22, 22, 22, 16, 8, 50],
    },
    {
      name: 'Instructions',
      rows: [
        ['Questions upload template'],
        ['1. Question: the question text. Type: MCQ or Essay (blank means MCQ when options are present, otherwise Essay).'],
        ['2. MCQ: fill Option A–D (up to F) with consecutive letters and put the correct option letter (A, B, C…) or the exact option text in Correct Answer.'],
        ['3. Marks: whole number between 1 and 1000 (defaults to 1 for MCQ and 10 for Essay).'],
        ['4. Model Answer is optional for MCQ and used for Essay feedback / the grading assistant.'],
        ['5. Add a Requires Diagram column (Yes/No) if a question needs a diagram photo.'],
      ],
      cols: [110],
    },
  ]);
}

export function buildCredentialsXlsx(rows) {
  const aoa = [['Name', 'Roll Number', 'Branch', 'Year', 'Email', 'Username', 'Password']];
  for (const r of rows) {
    aoa.push([
      r.name || '', r.roll_number || '', r.branch || '', r.year || '',
      r.email || '', r.username || r.roll_number || '', r.password || '',
    ]);
  }
  return workbookBuffer([{ name: 'Credentials', rows: aoa, cols: [26, 16, 12, 8, 32, 16, 22] }]);
}

export function buildResultsXlsx({ exam, questions, rows }) {
  const header = [
    'Student', 'Roll Number', 'Branch', 'Year', 'Status', 'Auto-submitted', 'Auto-submit reason', 'Violations',
    ...questions.map((q) => `Q${q.position} (${q.max_marks} marks)`),
    'Total obtained', 'Total maximum', 'Pass mark', 'Percentage', 'Result',
  ];
  const aoa = [header];
  for (const r of rows) {
    aoa.push([
      r.student.name, r.student.roll_number, r.student.branch || '', r.student.year ?? '',
      r.status === 'in_progress' ? 'In progress' : (r.status === 'auto_submitted' ? 'Auto-submitted' : 'Submitted'),
      r.auto_submitted ? 'Yes' : 'No', r.auto_submit_reason || '', r.violation_count,
      ...questions.map((q) => {
        const mark = r.marks_by_question[q.id];
        return mark === null || mark === undefined ? '' : mark;
      }),
      r.total_obtained, r.total_maximum,
      exam.pass_mark,
      r.total_maximum > 0 ? `${Math.round((r.total_obtained / r.total_maximum) * 10000) / 100}%` : '',
      r.total_obtained >= Number(exam.pass_mark) ? 'Passed' : 'Failed',
    ]);
  }
  const info = [
    ['Exam', exam.title], ['Subject', exam.subject], ['Branch', exam.branch || ''], ['Year', exam.year],
    ['Class', exam.class_section], ['Status', exam.status],
    ['Pass mark', exam.pass_mark],
    ['Results released', exam.results_released_at || 'Not released'],
    ['Exported at', new Date().toISOString()],
  ];
  return workbookBuffer([
    { name: 'Results', rows: aoa, cols: [26, 16, 12, 8, 14, 14, 24, 10, ...questions.map(() => 14), 16, 16, 12, 12, 12, 12] },
    { name: 'Exam', rows: info, cols: [20, 40] },
  ]);
}
