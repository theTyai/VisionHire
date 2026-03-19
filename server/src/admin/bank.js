// The question bank: questions kept outside any exam, to reuse in many exams.
// A bank question stores the same JSON an admin sends to create a question, so adding it
// to an exam goes through exactly the same checks as typing it in.
import { Router } from 'express';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { QUESTION_TYPES, bankQuestions, questions } from '../db/schema.js';
import { logAdmin } from '../lib/audit.js';
import { badRequest, idParam, notFound, parse } from '../lib/http.js';
import { toNum } from '../lib/util.js';
import { optionsFor, testsFor } from '../questions/load.js';
import { questionInput } from '../questions/input.js';
import { addQuestions, getAssessment } from './assessments.js';

export const adminBankRouter = Router();

const tagsInput = z.array(z.string().trim().toLowerCase().min(1).max(30)).max(10).default([]);
const bankBody = z.object({ question: questionInput, tags: tagsInput }).strict();

const rowOf = (q, tags) => ({
  type: q.type,
  title: q.title,
  topic: q.topic,
  difficulty: q.difficulty,
  tags: [...new Set(tags)],
  data: { ...q, sectionId: null }, // a section belongs to one exam, so the bank never keeps it
});

/** An exam question turned back into the shape an admin would send to create it. */
export async function examQuestionsAsInput(ids) {
  if (!ids.length) return [];
  const qs = await db.select().from(questions).where(inArray(questions.id, ids)).orderBy(asc(questions.position));
  const [opts, tests] = await Promise.all([optionsFor(ids), testsFor(ids)]);
  return qs.map((q) => ({
    type: q.type,
    title: q.title,
    bodyMd: q.bodyMd,
    topic: q.topic,
    difficulty: q.difficulty,
    marks: toNum(q.marks),
    negativeMarks: toNum(q.negativeMarks),
    partialMarks: q.partialMarks,
    timeLimitMs: q.timeLimitMs,
    memoryLimitMb: q.memoryLimitMb,
    answerKey: q.answerKey,
    tolerance: toNum(q.tolerance),
    sectionId: null,
    options: (opts.get(q.id) ?? []).map((o) => ({ bodyMd: o.bodyMd, isCorrect: o.isCorrect })),
    tests: (tests.get(q.id) ?? []).map((t) => ({ input: t.input, expected: t.expected, isSample: t.isSample, weight: toNum(t.weight) })),
  }));
}

adminBankRouter.get('/bank', async (req, res) => {
  const f = parse(
    z.object({
      q: z.string().trim().max(100).optional(),
      type: z.enum(QUESTION_TYPES).optional(),
      difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
      tag: z.string().trim().toLowerCase().max(30).optional(),
    }),
    req.query,
  );
  const where = [];
  if (f.q) where.push(or(ilike(bankQuestions.title, `%${f.q}%`), ilike(bankQuestions.topic, `%${f.q}%`)));
  if (f.type) where.push(eq(bankQuestions.type, f.type));
  if (f.difficulty) where.push(eq(bankQuestions.difficulty, f.difficulty));
  if (f.tag) where.push(sql`${f.tag} = ANY(${bankQuestions.tags})`);
  const rows = await db
    .select({
      id: bankQuestions.id,
      type: bankQuestions.type,
      title: bankQuestions.title,
      topic: bankQuestions.topic,
      difficulty: bankQuestions.difficulty,
      tags: bankQuestions.tags,
      updatedAt: bankQuestions.updatedAt,
      marks: sql`(${bankQuestions.data}->>'marks')::float`,
    })
    .from(bankQuestions)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(bankQuestions.updatedAt))
    .limit(500);
  const { rows: tags } = await db.execute(sql`
    SELECT tag, count(*)::int AS n FROM bank_questions, unnest(tags) AS tag GROUP BY tag ORDER BY n DESC, tag LIMIT 100`);
  res.json({ questions: rows, tags });
});

adminBankRouter.get('/bank/:id', async (req, res) => {
  const [row] = await db
    .select()
    .from(bankQuestions)
    .where(eq(bankQuestions.id, idParam(req)));
  if (!row) throw notFound('That bank question');
  res.json({ question: row });
});

adminBankRouter.post('/bank', async (req, res) => {
  const body = parse(bankBody, req.body);
  const [row] = await db
    .insert(bankQuestions)
    .values({ ...rowOf(body.question, body.tags), createdBy: req.user.id })
    .returning({ id: bankQuestions.id });
  await logAdmin(req.user.id, 'bank.create', row.id);
  res.status(201).json({ id: row.id });
});

adminBankRouter.put('/bank/:id', async (req, res) => {
  const body = parse(bankBody, req.body);
  const [row] = await db
    .update(bankQuestions)
    .set({ ...rowOf(body.question, body.tags), updatedAt: new Date() })
    .where(eq(bankQuestions.id, idParam(req)))
    .returning({ id: bankQuestions.id });
  if (!row) throw notFound('That bank question');
  res.json({ id: row.id });
});

adminBankRouter.delete('/bank/:id', async (req, res) => {
  await db.delete(bankQuestions).where(eq(bankQuestions.id, idParam(req)));
  res.status(204).end();
});

/** Saves copies of exam questions into the bank. The exam keeps its own. */
adminBankRouter.post('/bank/from-exam', async (req, res) => {
  const { questionIds, tags } = parse(z.object({ questionIds: z.array(z.string().uuid()).min(1).max(500), tags: tagsInput }).strict(), req.body);
  const list = await examQuestionsAsInput(questionIds);
  if (!list.length) throw badRequest('None of those questions exist.');
  await db
    .insert(bankQuestions)
    .values(list.map((q) => ({ ...rowOf(q, [...tags, ...(q.topic ? [q.topic.toLowerCase()] : [])]), createdBy: req.user.id })));
  await logAdmin(req.user.id, 'bank.save', null, { count: list.length });
  res.status(201).json({ count: list.length });
});

/** Copies bank questions into an exam (optionally into one of its sections). */
adminBankRouter.post('/assessments/:id/questions/from-bank', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const { ids, sectionId } = parse(
    z.object({ ids: z.array(z.string().uuid()).min(1).max(500), sectionId: z.string().uuid().nullable().default(null) }).strict(),
    req.body,
  );
  const rows = await db.select().from(bankQuestions).where(inArray(bankQuestions.id, ids));
  if (!rows.length) throw badRequest('None of those bank questions exist.');
  // Keep the order the admin picked them in.
  rows.sort((x, y) => ids.indexOf(x.id) - ids.indexOf(y.id));
  const list = rows.map((r) => ({ ...questionInput.parse(r.data), sectionId }));
  const added = await addQuestions(a.id, list);
  await logAdmin(req.user.id, 'bank.use', a.id, { count: added.length });
  res.status(201).json({ count: added.length });
});
