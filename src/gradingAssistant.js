/**
 * Faculty grading assistant — deterministic, offline bulk suggestions.
 *
 * Given a question's model / correct answer and every submitted answer to that
 * question, it:
 *   1. scores how closely each answer covers the model answer (content-word
 *      overlap: coverage of the model's key points, weighted with precision),
 *   2. groups students whose answers are similar to one another (Jaccard
 *      similarity of content words),
 *   3. proposes a suggested mark per student and per group.
 *
 * Nothing here writes marks: suggestions are only shown to the faculty member,
 * who reviews and adjusts them and explicitly saves before any mark is stored.
 */

const STOPWORDS = new Set((
  'a an the and or but if then else of to in on at by for with from as is are was were be been being it its this that '
  + 'these those i you he she we they them his her our your their not no do does did have has had will would can could '
  + 'should may might about into over under again more most some such only own same so than too very just also there '
  + 'here what which who whom when where why how all any both each few other used using use also because while during '
  + 'between through against upon per via etc eg ie'
).split(' '));

function stem(word) {
  let w = word;
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 5 && w.endsWith('ing')) {
    w = w.slice(0, -3);
    if (w.length > 2 && w[w.length - 1] === w[w.length - 2]) w = w.slice(0, -1);
    return w;
  }
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Content words of a text, lower-cased, punctuation removed, lightly stemmed. */
export function tokenize(text) {
  const words = String(text || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/);
  const out = [];
  for (const raw of words) {
    if (!raw || raw.length < 2 || STOPWORDS.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
}

const round2 = (n) => Math.round(n * 100) / 100;
const roundHalf = (n) => Math.round(n * 2) / 2;

/**
 * Compare one answer with the model answer.
 * score = 0.8 × coverage (how many of the model's key points the answer
 * covers) + 0.2 × precision (how much of the answer is on-key).
 */
export function compareToModel(answerText, modelText) {
  const model = [...new Set(tokenize(modelText))];
  const answer = new Set(tokenize(answerText));
  if (!model.length || !answer.size) {
    return { score: 0, coverage: 0, precision: 0, matched: [] };
  }
  const modelSet = new Set(model);
  const matched = [...answer].filter((t) => modelSet.has(t));
  const coverage = matched.length / model.length;
  const precision = matched.length / answer.size;
  const score = Math.min(1, 0.8 * coverage + 0.2 * precision);
  return { score, coverage, precision, matched: matched.sort() };
}

function approachLabel(avgScore) {
  if (avgScore >= 0.75) return 'Strong match with the model answer';
  if (avgScore >= 0.45) return 'Covers part of the model answer';
  if (avgScore >= 0.15) return 'Weak match — misses key points';
  return 'Off-topic answer';
}

function previewOf(text, max = 240) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

/**
 * Group similar answers and propose marks.
 *
 * @param {{ answers: Array<{submission_id:number, student_name:string, roll_number:string, answer_text:string, current_marks?:number|null}>,
 *           modelAnswer: string, maxMarks: number }} input
 * @returns {{ max_marks:number, model_key_points:string[], student_count:number, group_count:number, groups:object[] }}
 */
export function suggestGrades({ answers, modelAnswer, maxMarks }) {
  const modelKeyPoints = [...new Set(tokenize(modelAnswer))];
  const modelSet = new Set(modelKeyPoints);

  const rows = answers.map((a) => {
    const tokens = tokenize(a.answer_text);
    const tokenSet = new Set(tokens);
    const cmp = compareToModel(a.answer_text, modelAnswer);
    const suggested = cmp.score <= 0 ? 0 : Math.min(maxMarks, roundHalf(cmp.score * maxMarks));
    return {
      submission_id: a.submission_id,
      student_name: a.student_name,
      roll_number: a.roll_number,
      answer_text: a.answer_text || '',
      current_marks: a.current_marks === undefined ? null : a.current_marks,
      tokenSet,
      cmp,
      suggested_marks: suggested,
    };
  });

  const blank = rows.filter((r) => r.tokenSet.size === 0);
  const answered = rows.filter((r) => r.tokenSet.size > 0);

  // Greedy clustering: an answer joins the first group whose members it is
  // similar to (Jaccard ≥ 0.45), otherwise it starts a new group.
  const clusters = [];
  for (const row of answered) {
    let placed = false;
    for (const cluster of clusters) {
      if (cluster.members.some((m) => jaccard(row.tokenSet, m.tokenSet) >= 0.45)) {
        cluster.members.push(row);
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push({ members: [row] });
  }

  const toGroup = (members, isBlank) => {
    const count = members.length;
    const avgScore = count ? members.reduce((n, m) => n + m.cmp.score, 0) / count : 0;
    // Key points from the model answer covered by at least half of the group.
    const threshold = Math.max(1, Math.ceil(count / 2));
    const shared = modelKeyPoints.filter((kp) => members.filter((m) => m.tokenSet.has(kp)).length >= threshold).slice(0, 10);
    const suggestedValues = members.map((m) => m.suggested_marks);
    const groupSuggested = isBlank ? 0 : roundHalf(suggestedValues.reduce((n, v) => n + v, 0) / (count || 1));
    return {
      id: 0,
      student_count: count,
      approach: isBlank ? 'No answer / blank' : approachLabel(avgScore),
      shared_key_points: isBlank ? [] : shared,
      suggested_marks: Math.min(maxMarks, groupSuggested),
      suggested_range: isBlank ? [0, 0] : [Math.min(...suggestedValues), Math.max(...suggestedValues)],
      average_similarity: round2(avgScore),
      students: members.map((m) => ({
        submission_id: m.submission_id,
        student_name: m.student_name,
        roll_number: m.roll_number,
        answer_length: (m.answer_text || '').trim().length,
        preview: isBlank ? '' : previewOf(m.answer_text),
        similarity: round2(m.cmp.score),
        matched_key_points: m.cmp.matched.slice(0, 10),
        suggested_marks: m.suggested_marks,
        current_marks: m.current_marks,
      })),
    };
  };

  const groups = clusters.map((c) => toGroup(c.members, false));
  groups.sort((a, b) => b.average_similarity - a.average_similarity || b.student_count - a.student_count);
  if (blank.length) groups.push(toGroup(blank, true));
  groups.forEach((g, i) => { g.id = i + 1; });

  return {
    max_marks: maxMarks,
    model_key_points: modelKeyPoints.slice(0, 30),
    student_count: rows.length,
    group_count: groups.length,
    groups,
  };
}
