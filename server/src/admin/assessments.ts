// Admin: create, schedule, edit, publish and copy exams, and manage their questions.
import { Router } from 'express';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type Tx } from '../db/client.js';
import { assessments, attempts, options, questions, registrations, testCases } from '../db/schema.js';
import { logAdmin } from '../lib/audit.js';
import { HttpError, badRequest, conflict, idParam, notFound, parse } from '../lib/http.js';
import { makeCode, money, toNum } from '../lib/util.js';
import { phaseOf } from '../assessments/phase.js';
import { optionsFor, testsFor } from '../questions/load.js';
import { parseQuestionCsv } from '../questions/import.js';
import { PRESETS, proctoringSettings } from '../proctoring/rules.js';
import { questionInput, questionProblems, type QuestionInput } from '../questions/input.js';

export const adminAssessmentsRouter = Router();

const settings = z.object({
  title: z.string().trim().min(3, 'Give the exam a title.').max(150),
  instructionsMd: z.string().max(20000).default(''),
  startsAt: z.coerce.date().nullable().default(null),
  endsAt: z.coerce.date().nullable().default(null),
  durationMinutes: z.coerce.number().int().min(1).max(600),
  registrationOpen: z.boolean().default(true),
  maxParticipants: z.coerce.number().int().positive().nullable().default(null),
  passingMarks: z.coerce.number().min(0).nullable().default(null),
  shuffleQuestions: z.boolean().default(true),
  shuffleOptions: z.boolean().default(true),
  proctoring: proctoringSettings.default(PRESETS.OFF),
}).strict().refine((s) => !s.startsAt || !s.endsAt || s.endsAt > s.startsAt, {
  message: 'The exam must close after it opens.', path: ['endsAt'],
});

const toRow = (s: z.infer<typeof settings>) => ({
  ...s, passingMarks: s.passingMarks == null ? null : money(s.passingMarks),
});

export async function getAssessment(id: string) {
  const [a] = await db.select().from(assessments).where(eq(assessments.id, id));
  if (!a) throw notFound('That exam');
  return a;
}
async function attemptCount(id: string, tx: Tx | typeof db = db) {
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(attempts).where(eq(attempts.assessmentId, id));
  return n;
}

adminAssessmentsRouter.get('/', async (_req, res) => {
  const rows = await db.select({
    a: assessments,
    questions: sql<number>`(SELECT count(*)::int FROM questions q WHERE q.assessment_id = ${assessments.id})`,
    registered: sql<number>`(SELECT count(*)::int FROM registrations r WHERE r.assessment_id = ${assessments.id})`,
    started: sql<number>`(SELECT count(*)::int FROM attempts t WHERE t.assessment_id = ${assessments.id})`,
    submitted: sql<number>`(SELECT count(*)::int FROM attempts t WHERE t.assessment_id = ${assessments.id} AND t.submitted_at IS NOT NULL)`,
  }).from(assessments).orderBy(desc(assessments.createdAt));
  res.json({
    serverNow: new Date(),
    assessments: rows.map(({ a, ...counts }) => ({ ...a, phase: phaseOf(a), ...counts })),
  });
});

adminAssessmentsRouter.post('/', async (req, res) => {
  const body = parse(settings, req.body);
  const [a] = await db.insert(assessments).values({ ...toRow(body), joinCode: makeCode(), createdBy: req.user!.id }).returning();
  await logAdmin(req.user!.id, 'assessment.create', a.id, { title: a.title });
  res.status(201).json({ assessment: a });
});

adminAssessmentsRouter.get('/:id', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const qs = await db.select().from(questions).where(eq(questions.assessmentId, a.id)).orderBy(asc(questions.position));
  const ids = qs.map((q) => q.id);
  const [opts, tests] = await Promise.all([optionsFor(ids), testsFor(ids)]);
  res.json({
    serverNow: new Date(),
    assessment: { ...a, phase: phaseOf(a) },
    attempts: await attemptCount(a.id),
    questions: qs.map((q) => ({
      ...q, marks: toNum(q.marks), negativeMarks: toNum(q.negativeMarks),
      options: (opts.get(q.id) ?? []).map((o) => ({ id: o.id, bodyMd: o.bodyMd, isCorrect: o.isCorrect })),
      tests: (tests.get(q.id) ?? []).map((t) => ({ id: t.id, input: t.input, expected: t.expected, isSample: t.isSample, weight: toNum(t.weight) })),
    })),
  });
});

adminAssessmentsRouter.patch('/:id', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const body = parse(settings, req.body);
  if (a.status === 'PUBLISHED' && (!body.startsAt || !body.endsAt)) {
    throw badRequest('A published exam needs an opening and closing time.');
  }
  const [updated] = await db.update(assessments).set(toRow(body)).where(eq(assessments.id, a.id)).returning();
  await logAdmin(req.user!.id, 'assessment.update', a.id, { title: body.title });
  res.json({ assessment: updated });
});

/** The final check before publishing. Each line is something that needs fixing. */
export async function publishProblems(id: string): Promise<string[]> {
  const a = await getAssessment(id);
  const problems: string[] = [];
  if (!a.startsAt || !a.endsAt) problems.push('Set when the exam opens and closes.');
  else {
    const windowMin = (a.endsAt.getTime() - a.startsAt.getTime()) / 60000;
    if (windowMin < a.durationMinutes) {
      problems.push(`The exam is open for ${Math.round(windowMin)} minutes but lasts ${a.durationMinutes}. Students starting on time would be cut short.`);
    }
    if (a.endsAt <= new Date()) problems.push('The closing time is in the past.');
  }
  const qs = await db.select().from(questions).where(eq(questions.assessmentId, id)).orderBy(asc(questions.position));
  if (!qs.length) problems.push('Add at least one question.');
  const ids = qs.map((q) => q.id);
  const [opts, tests] = await Promise.all([optionsFor(ids), testsFor(ids)]);
  qs.forEach((q, i) => {
    const p = questionProblems({
      type: q.type,
      options: (opts.get(q.id) ?? []).map((o) => ({ bodyMd: o.bodyMd, isCorrect: o.isCorrect })),
      tests: (tests.get(q.id) ?? []).map((t) => ({ input: t.input, expected: t.expected, isSample: t.isSample, weight: toNum(t.weight) })),
    });
    for (const x of p) problems.push(`Question ${i + 1} (${q.title}) ${x}.`);
  });
  return problems;
}

adminAssessmentsRouter.get('/:id/checks', async (req, res) => {
  res.json({ problems: await publishProblems(idParam(req)) });
});

adminAssessmentsRouter.post('/:id/status', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const { status } = parse(z.object({ status: z.enum(['DRAFT', 'PUBLISHED', 'CANCELLED', 'ARCHIVED']) }).strict(), req.body);
  if (status === 'PUBLISHED' && a.status !== 'ARCHIVED') {
    const problems = await publishProblems(a.id);
    if (problems.length) throw new HttpError(400, 'NOT_READY', 'Fix these before publishing.', { problems });
  }
  if (status === 'DRAFT' && (await attemptCount(a.id)) > 0) {
    throw conflict('HAS_ATTEMPTS', 'Students have already started this exam, so it cannot go back to draft.');
  }
  const [updated] = await db.update(assessments).set({ status }).where(eq(assessments.id, a.id)).returning();
  await logAdmin(req.user!.id, `assessment.${status.toLowerCase()}`, a.id);
  res.json({ assessment: updated });
});

adminAssessmentsRouter.delete('/:id', async (req, res) => {
  const a = await getAssessment(idParam(req));
  if ((await attemptCount(a.id)) > 0) throw conflict('HAS_ATTEMPTS', 'This exam has attempts. Archive it instead of deleting.');
  await db.delete(assessments).where(eq(assessments.id, a.id));
  await logAdmin(req.user!.id, 'assessment.delete', a.id, { title: a.title });
  res.status(204).end();
});

/** Copies the exam and all its questions, as a new draft with no schedule. */
adminAssessmentsRouter.post('/:id/copy', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const copy = await db.transaction(async (tx) => {
    const { id: _id, joinCode: _j, createdAt: _c, status: _s, resultsPublished: _r, ...rest } = a;
    const [n] = await tx.insert(assessments).values({
      ...rest, title: `${a.title} (copy)`, joinCode: makeCode(), status: 'DRAFT', startsAt: null, endsAt: null,
      createdBy: req.user!.id,
    }).returning();
    const qs = await tx.select().from(questions).where(eq(questions.assessmentId, a.id));
    const ids = qs.map((q) => q.id);
    const [opts, tests] = await Promise.all([optionsFor(ids), testsFor(ids)]);
    for (const q of qs) {
      const { id: qid, assessmentId: _a, ...qrest } = q;
      const [nq] = await tx.insert(questions).values({ ...qrest, assessmentId: n.id }).returning({ id: questions.id });
      const o = opts.get(qid) ?? [];
      if (o.length) await tx.insert(options).values(o.map(({ id: _i, questionId: _q, ...r }) => ({ ...r, questionId: nq.id })));
      const t = tests.get(qid) ?? [];
      if (t.length) await tx.insert(testCases).values(t.map(({ id: _i, questionId: _q, ...r }) => ({ ...r, questionId: nq.id })));
    }
    return n;
  });
  await logAdmin(req.user!.id, 'assessment.copy', copy.id, { from: a.id });
  res.status(201).json({ assessment: copy });
});

// ---------- Questions ----------

async function writeChildren(tx: Tx, questionId: string, q: QuestionInput, keepOptionIds: boolean) {
  if (keepOptionIds) {
    // Students already have papers that point at these option ids, so change them in place.
    const existing = await tx.select().from(options).where(eq(options.questionId, questionId)).orderBy(asc(options.position));
    if (existing.length !== q.options.length) {
      throw conflict('HAS_ATTEMPTS', 'Students have started this exam, so options cannot be added or removed. You can still edit their text and the right answer.');
    }
    for (let i = 0; i < existing.length; i++) {
      await tx.update(options).set({ bodyMd: q.options[i].bodyMd, isCorrect: q.options[i].isCorrect }).where(eq(options.id, existing[i].id));
    }
  } else {
    await tx.delete(options).where(eq(options.questionId, questionId));
    if (q.type !== 'CODING' && q.options.length) {
      await tx.insert(options).values(q.options.map((o, i) => ({ ...o, questionId, position: i + 1 })));
    }
  }
  await tx.delete(testCases).where(eq(testCases.questionId, questionId));
  if (q.type === 'CODING' && q.tests.length) {
    await tx.insert(testCases).values(q.tests.map((t, i) => ({ ...t, weight: money(t.weight), questionId, position: i + 1 })));
  }
}

const questionRow = (q: QuestionInput) => ({
  type: q.type, title: q.title, bodyMd: q.bodyMd, topic: q.topic, difficulty: q.difficulty,
  marks: money(q.marks), negativeMarks: money(q.negativeMarks), partialMarks: q.partialMarks,
  timeLimitMs: q.timeLimitMs, memoryLimitMb: q.memoryLimitMb,
});

async function addQuestions(assessmentId: string, list: QuestionInput[]) {
  return db.transaction(async (tx) => {
    if ((await attemptCount(assessmentId, tx)) > 0) {
      throw conflict('HAS_ATTEMPTS', 'Students have started this exam, so questions cannot be added or removed.');
    }
    const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(position), 0)::int` }).from(questions)
      .where(eq(questions.assessmentId, assessmentId));
    const ids: string[] = [];
    for (const [i, q] of list.entries()) {
      const [row] = await tx.insert(questions).values({ ...questionRow(q), assessmentId, position: max + i + 1 }).returning({ id: questions.id });
      await writeChildren(tx, row.id, q, false);
      ids.push(row.id);
    }
    return ids;
  });
}

adminAssessmentsRouter.post('/:id/questions', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const q = parse(questionInput, req.body);
  const [id] = await addQuestions(a.id, [q]);
  await logAdmin(req.user!.id, 'question.create', id, { assessmentId: a.id });
  res.status(201).json({ id });
});

adminAssessmentsRouter.put('/:id/questions/:questionId', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const questionId = idParam(req, 'questionId');
  const q = parse(questionInput, req.body);
  await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(questions).where(and(eq(questions.id, questionId), eq(questions.assessmentId, a.id)));
    if (!cur) throw notFound('That question');
    const started = (await attemptCount(a.id, tx)) > 0;
    if (started && cur.type !== q.type) throw conflict('HAS_ATTEMPTS', 'Students have started this exam, so the question type cannot change.');
    await tx.update(questions).set(questionRow(q)).where(eq(questions.id, questionId));
    await writeChildren(tx, questionId, q, started);
  });
  await logAdmin(req.user!.id, 'question.update', questionId, { assessmentId: a.id });
  res.json({ id: questionId });
});

adminAssessmentsRouter.delete('/:id/questions/:questionId', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const questionId = idParam(req, 'questionId');
  await db.transaction(async (tx) => {
    if ((await attemptCount(a.id, tx)) > 0) throw conflict('HAS_ATTEMPTS', 'Students have started this exam, so questions cannot be removed.');
    await tx.delete(questions).where(and(eq(questions.id, questionId), eq(questions.assessmentId, a.id)));
    // Close the gap in numbering.
    await tx.execute(sql`UPDATE questions q SET position = r.n FROM
      (SELECT id, row_number() OVER (ORDER BY position) AS n FROM questions WHERE assessment_id = ${a.id}) r
      WHERE q.id = r.id`);
  });
  await logAdmin(req.user!.id, 'question.delete', questionId, { assessmentId: a.id });
  res.status(204).end();
});

adminAssessmentsRouter.post('/:id/questions/reorder', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).max(500) }).strict(), req.body);
  await db.transaction(async (tx) => {
    const current = await tx.select({ id: questions.id }).from(questions).where(eq(questions.assessmentId, a.id));
    if (current.length !== ids.length || !current.every((c) => ids.includes(c.id))) throw badRequest('The list must contain every question once.');
    // Positions are not unique in the table, so they can be rewritten in any order.
    for (const [i, id] of ids.entries()) await tx.update(questions).set({ position: i + 1 }).where(eq(questions.id, id));
  });
  res.status(204).end();
});

/** Bulk upload. Nothing is added unless every row is fine, so a half-imported exam never happens. */
adminAssessmentsRouter.post('/:id/questions/import', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const { csv, dryRun } = parse(z.object({ csv: z.string().max(2_000_000), dryRun: z.boolean().default(false) }).strict(), req.body);
  const result = parseQuestionCsv(csv);
  if (result.errors.length || dryRun) {
    return res.status(result.errors.length ? 400 : 200).json({
      count: result.questions.length, errors: result.errors,
      preview: result.questions.slice(0, 50).map((q) => ({ type: q.type, title: q.title, options: q.options.length, marks: q.marks })),
    });
  }
  const ids = await addQuestions(a.id, result.questions);
  await logAdmin(req.user!.id, 'question.import', a.id, { count: ids.length });
  res.status(201).json({ count: ids.length, errors: [] });
});

