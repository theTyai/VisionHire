// Works out marks. Pure functions first (easy to test), then the database part.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { answers, attempts, options, questions, submissions } from '../db/schema.js';
import { money, toNum } from '../lib/util.js';
import { acceptedAnswers, normalizeText } from '../questions/input.js';

type Q = { type: 'SINGLE' | 'MULTIPLE' | 'NUMERIC' | 'TEXT' | 'CODING'; marks: number; negative: number; partial: boolean };

/**
 * Marks for one choice question.
 * - Blank: 0.
 * - Single choice: full marks if right, minus the negative marks if wrong.
 * - Multiple choice: full marks only for exactly the right set.
 *   With partial marks on: picking only right options earns a share (2 of 3 right = 2/3 of the marks);
 *   picking any wrong option counts as wrong.
 */
export function choiceMarks(q: Q, selected: string[], correct: string[]): number {
  if (!selected.length) return 0;
  const right = new Set(correct);
  const wrongPicked = selected.some((id) => !right.has(id));
  if (q.type === 'SINGLE') return selected.length === 1 && !wrongPicked ? q.marks : -q.negative;
  if (wrongPicked) return -q.negative;
  if (selected.length === right.size) return q.marks;
  return q.partial ? (q.marks * selected.length) / right.size : -q.negative;
}

/**
 * Marks for a typed answer.
 * - NUMERIC: right if within the tolerance (|answer - key| <= tolerance). "3.50" and "3.5" are the same.
 * - TEXT: right if it matches one of the accepted answers, ignoring case and extra spaces.
 * Blank is 0; wrong loses the negative marks.
 */
export function typedMarks(q: Q, answer: string | null | undefined, key: string, tolerance: number): number {
  const a = (answer ?? '').trim();
  if (!a) return 0;
  if (q.type === 'NUMERIC') {
    const n = Number(a.replace(/,/g, ''));
    const k = Number(key);
    if (!Number.isFinite(n) || !Number.isFinite(k)) return -q.negative;
    return Math.abs(n - k) <= tolerance + 1e-9 ? q.marks : -q.negative;
  }
  return acceptedAnswers(key).includes(normalizeText(a)) ? q.marks : -q.negative;
}

/** Marks for a coding question: share of test weight passed. Decision D2: the best submission counts. */
export function codingMarks(marks: number, passedWeight: number, totalWeight: number) {
  return totalWeight > 0 ? (marks * passedWeight) / totalWeight : 0;
}

/** Recalculates one attempt's score from its saved answers and judged submissions. Safe to repeat. */
export async function scoreAttempt(attemptId: string) {
  const [attempt] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
  if (!attempt || !attempt.submittedAt) return;
  const qids = attempt.paper.map((p) => p.questionId);
  if (!qids.length) {
    await db.update(attempts).set({ score: '0', solvedCount: 0, scoredAt: new Date() }).where(eq(attempts.id, attemptId));
    return;
  }
  const qs = await db.select().from(questions).where(inArray(questions.id, qids));
  const correct = await db.select({ questionId: options.questionId, id: options.id }).from(options)
    .where(and(inArray(options.questionId, qids), eq(options.isCorrect, true)));
  const saved = await db.select().from(answers).where(eq(answers.attemptId, attemptId));
  // Best final submission per question (judged ones only).
  const best = await db.select({
    questionId: submissions.questionId,
    marks: sql<string>`max(${submissions.marks})`,
    solved: sql<boolean>`bool_or(${submissions.status} = 'ACCEPTED')`,
  }).from(submissions)
    .where(and(eq(submissions.attemptId, attemptId), eq(submissions.sampleOnly, false), sql`${submissions.marks} IS NOT NULL`))
    .groupBy(submissions.questionId);

  let total = 0;
  let solved = 0;
  for (const q of qs) {
    const info: Q = { type: q.type, marks: toNum(q.marks), negative: toNum(q.negativeMarks), partial: q.partialMarks };
    let m = 0;
    if (q.type === 'CODING') {
      const b = best.find((x) => x.questionId === q.id);
      m = toNum(b?.marks);
      if (b?.solved) solved++;
    } else if (q.type === 'NUMERIC' || q.type === 'TEXT') {
      const a = saved.find((x) => x.questionId === q.id);
      m = typedMarks(info, a?.textAnswer, q.answerKey, toNum(q.tolerance));
    } else {
      const a = saved.find((x) => x.questionId === q.id);
      m = choiceMarks(info, a?.selectedOptions ?? [], correct.filter((c) => c.questionId === q.id).map((c) => c.id));
    }
    total += m;
    if (saved.some((x) => x.questionId === q.id)) {
      await db.update(answers).set({ marksAwarded: money(m) })
        .where(and(eq(answers.attemptId, attemptId), eq(answers.questionId, q.id)));
    }
  }
  await db.update(attempts).set({ score: money(total), solvedCount: solved, scoredAt: new Date() }).where(eq(attempts.id, attemptId));
}

export async function scoreAssessment(assessmentId: string) {
  const rows = await db.select({ id: attempts.id }).from(attempts)
    .where(and(eq(attempts.assessmentId, assessmentId), sql`${attempts.submittedAt} IS NOT NULL`));
  for (const r of rows) await scoreAttempt(r.id);
  return rows.length;
}
