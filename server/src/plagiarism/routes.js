// Admin: the plagiarism check. Runs on demand after an exam (seconds for 300 students),
// compares every pair, and lists the pairs that look alike. Admins decide; nothing is automatic.
import { Router } from 'express';
import { and, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { answers, attempts, options, questions, similarityPairs, submissions, users } from '../db/schema.js';
import { logAdmin } from '../lib/audit.js';
import { idParam, notFound, parse } from '../lib/http.js';
import { getAssessment } from '../admin/assessments.js';
import { commonFingerprints, fingerprints, similarity } from './similarity.js';

export const adminPlagiarismRouter = Router();

const CODE_THRESHOLD = 60; // pairs below this are not stored
const MIN_SHARED_WRONG = 4; // same wrong choices on at least this many questions…
const CHOICE_THRESHOLD = 80; // …and on this share of the questions both got wrong

/** The code each student ended with on each coding question: their best final submission, else what they typed. */
async function finalCode(assessmentId) {
  const { rows } = await db.execute(sql`
    SELECT DISTINCT ON (s.attempt_id, s.question_id) s.attempt_id, s.question_id, s.code
    FROM submissions s JOIN attempts t ON t.id = s.attempt_id
    WHERE t.assessment_id = ${assessmentId} AND s.sample_only = false AND t.submitted_at IS NOT NULL
    ORDER BY s.attempt_id, s.question_id, s.marks DESC NULLS LAST, s.created_at DESC`);
  const out = new Map(); // question -> attempt -> code
  for (const r of rows) {
    if (!out.has(r.question_id)) out.set(r.question_id, new Map());
    out.get(r.question_id).set(r.attempt_id, r.code);
  }
  return out;
}

export async function runPlagiarismCheck(assessmentId) {
  const pairs = [];

  // 1. Code
  const byQuestion = await finalCode(assessmentId);
  for (const [questionId, codes] of byQuestion) {
    const ids = [...codes.keys()];
    const prints = ids.map((id) => fingerprints(codes.get(id)));
    const common = commonFingerprints(prints);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const s = similarity(prints[i], prints[j], common);
        if (s >= CODE_THRESHOLD) pairs.push({ assessmentId, questionId, attemptA: ids[i], attemptB: ids[j], kind: 'CODE', similarity: s });
      }
    }
  }

  // 2. Choice questions: the same wrong answers on many questions is rarely luck.
  const done = await db
    .select({ id: attempts.id })
    .from(attempts)
    .where(and(eq(attempts.assessmentId, assessmentId), sql`${attempts.submittedAt} IS NOT NULL`));
  const attemptIds = done.map((d) => d.id);
  if (attemptIds.length > 1) {
    const choiceQs = await db
      .select({ id: questions.id })
      .from(questions)
      .where(and(eq(questions.assessmentId, assessmentId), inArray(questions.type, ['SINGLE', 'MULTIPLE'])));
    const qids = choiceQs.map((q) => q.id);
    if (qids.length) {
      const right = await db
        .select({ questionId: options.questionId, id: options.id })
        .from(options)
        .where(and(inArray(options.questionId, qids), eq(options.isCorrect, true)));
      const rightKey = new Map();
      for (const q of qids)
        rightKey.set(
          q,
          right
            .filter((r) => r.questionId === q)
            .map((r) => r.id)
            .sort()
            .join(','),
        );
      const saved = await db
        .select({ attemptId: answers.attemptId, questionId: answers.questionId, selected: answers.selectedOptions })
        .from(answers)
        .where(and(inArray(answers.attemptId, attemptIds), inArray(answers.questionId, qids)));
      // attempt -> question -> wrong answer key
      const wrong = new Map();
      for (const s of saved) {
        const key = [...(s.selected ?? [])].sort().join(',');
        if (!key || key === rightKey.get(s.questionId)) continue;
        if (!wrong.has(s.attemptId)) wrong.set(s.attemptId, new Map());
        wrong.get(s.attemptId).set(s.questionId, key);
      }
      const ids = [...wrong.keys()].filter((id) => wrong.get(id).size >= MIN_SHARED_WRONG);
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const a = wrong.get(ids[i]);
          const b = wrong.get(ids[j]);
          let bothWrong = 0;
          let same = 0;
          for (const [q, k] of a)
            if (b.has(q)) {
              bothWrong++;
              if (b.get(q) === k) same++;
            }
          const pct = bothWrong ? Math.round((same / bothWrong) * 100) : 0;
          if (same >= MIN_SHARED_WRONG && pct >= CHOICE_THRESHOLD) {
            pairs.push({
              assessmentId,
              questionId: null,
              attemptA: ids[i],
              attemptB: ids[j],
              kind: 'CHOICES',
              similarity: pct,
              detail: { sameWrong: same, bothWrong },
            });
          }
        }
      }
    }
  }

  await db.transaction(async (tx) => {
    await tx.delete(similarityPairs).where(eq(similarityPairs.assessmentId, assessmentId));
    for (let i = 0; i < pairs.length; i += 500) await tx.insert(similarityPairs).values(pairs.slice(i, i + 500));
  });
  return pairs.length;
}

adminPlagiarismRouter.post('/assessments/:id/plagiarism/run', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const found = await runPlagiarismCheck(a.id);
  await logAdmin(req.user.id, 'plagiarism.run', a.id, { pairs: found });
  res.json({ pairs: found });
});

adminPlagiarismRouter.get('/assessments/:id/plagiarism', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const { min } = parse(z.object({ min: z.coerce.number().int().min(0).max(100).default(70) }), req.query);
  const nameOf = (col) => sql`(SELECT u.name FROM attempts t JOIN users u ON u.id = t.user_id WHERE t.id = ${col})`;
  const rows = await db
    .select({
      p: similarityPairs,
      question: questions.title,
      position: questions.position,
      nameA: nameOf(similarityPairs.attemptA),
      nameB: nameOf(similarityPairs.attemptB),
    })
    .from(similarityPairs)
    .leftJoin(questions, eq(questions.id, similarityPairs.questionId))
    .where(and(eq(similarityPairs.assessmentId, a.id), gte(similarityPairs.similarity, min)))
    .orderBy(desc(similarityPairs.similarity))
    .limit(500);
  const [last] = await db
    .select({ at: sql`max(${similarityPairs.createdAt})` })
    .from(similarityPairs)
    .where(eq(similarityPairs.assessmentId, a.id));
  res.json({
    checkedAt: last?.at ?? null,
    pairs: rows.map((r) => ({
      id: r.p.id,
      kind: r.p.kind,
      similarity: r.p.similarity,
      detail: r.p.detail,
      question: r.question,
      questionNo: r.position,
      a: { attemptId: r.p.attemptA, name: r.nameA },
      b: { attemptId: r.p.attemptB, name: r.nameB },
    })),
  });
});

/** Both programs side by side. */
adminPlagiarismRouter.get('/plagiarism/pairs/:pairId', async (req, res) => {
  const pairId = Number(req.params.pairId);
  const [p] = Number.isInteger(pairId) ? await db.select().from(similarityPairs).where(eq(similarityPairs.id, pairId)) : [];
  if (!p) throw notFound('That pair');
  const codes = p.questionId ? await finalCode(p.assessmentId) : new Map();
  const names = await db
    .select({ id: attempts.id, name: users.name })
    .from(attempts)
    .innerJoin(users, eq(users.id, attempts.userId))
    .where(inArray(attempts.id, [p.attemptA, p.attemptB]));
  const [lang] = p.questionId
    ? await db
        .select({ a: submissions.language })
        .from(submissions)
        .where(and(eq(submissions.attemptId, p.attemptA), eq(submissions.questionId, p.questionId)))
        .limit(1)
    : [];
  res.json({
    kind: p.kind,
    similarity: p.similarity,
    detail: p.detail,
    language: lang?.a ?? null,
    a: { attemptId: p.attemptA, name: names.find((n) => n.id === p.attemptA)?.name, code: codes.get(p.questionId)?.get(p.attemptA) ?? null },
    b: { attemptId: p.attemptB, name: names.find((n) => n.id === p.attemptB)?.name, code: codes.get(p.questionId)?.get(p.attemptB) ?? null },
  });
});

/** For one student's integrity report: who they look like. */
export async function similarFor(attemptId) {
  const rows = await db
    .select({ p: similarityPairs, title: questions.title, position: questions.position })
    .from(similarityPairs)
    .leftJoin(questions, eq(questions.id, similarityPairs.questionId))
    .where(and(or(eq(similarityPairs.attemptA, attemptId), eq(similarityPairs.attemptB, attemptId)), gte(similarityPairs.similarity, 70)))
    .orderBy(desc(similarityPairs.similarity))
    .limit(20);
  const others = rows.map((r) => (r.p.attemptA === attemptId ? r.p.attemptB : r.p.attemptA));
  const names = others.length
    ? await db
        .select({ id: attempts.id, name: users.name })
        .from(attempts)
        .innerJoin(users, eq(users.id, attempts.userId))
        .where(inArray(attempts.id, others))
    : [];
  return rows.map((r, i) => ({
    otherAttemptId: others[i],
    otherName: names.find((n) => n.id === others[i])?.name ?? '',
    kind: r.p.kind,
    question: r.position,
    questionTitle: r.title ?? 'choice questions',
    similarity: r.p.similarity,
  }));
}
