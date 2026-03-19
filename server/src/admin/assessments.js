// Admin: create, schedule, edit, publish and copy exams, and manage their questions.
import { Router } from 'express';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { assessments, attempts, options, questions, registrations, sections, testCases } from '../db/schema.js';
import { logAdmin } from '../lib/audit.js';
import { HttpError, badRequest, conflict, idParam, notFound, parse } from '../lib/http.js';
import { makeCode, money, toNum } from '../lib/util.js';
import { phaseOf } from '../assessments/phase.js';
import { optionsFor, testsFor } from '../questions/load.js';
import { parseQuestionCsv } from '../questions/import.js';
import { PRESETS, proctoringSettings } from '../proctoring/rules.js';
import { badIpLines } from '../access/ip.js';
import { hashPassword } from '../auth/password.js';
import { questionInput, questionProblems } from '../questions/input.js';

export const adminAssessmentsRouter = Router();

const pickInput = z
  .object({
    EASY: z.number().int().min(0).max(500).optional(),
    MEDIUM: z.number().int().min(0).max(500).optional(),
    HARD: z.number().int().min(0).max(500).optional(),
  })
  .strict();

const settings = z
  .object({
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
    pick: pickInput.nullable().default(null),
    allowedIps: z
      .string()
      .max(5000)
      .default('')
      .superRefine((t, ctx) => {
        const bad = badIpLines(t);
        if (bad.length)
          ctx.addIssue({ code: 'custom', message: `Not a valid IP address or range: ${bad.join(', ')}. Write one per line, like 10.1.2.0/24.` });
      }),
    // Leave out to keep the current password, '' to remove it.
    accessPassword: z.string().max(100).optional(),
    practice: z.boolean().default(false),
    certificate: z
      .object({
        minPercent: z.coerce.number().min(0).max(100).nullable().default(null),
        topN: z.coerce.number().int().min(1).max(10000).nullable().default(null),
        signedBy: z.string().trim().max(100).default(''),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict()
  .refine((s) => !s.startsAt || !s.endsAt || s.endsAt > s.startsAt, {
    message: 'The exam must close after it opens.',
    path: ['endsAt'],
  });

async function toRow({ accessPassword, ...s }) {
  return {
    ...s,
    passingMarks: s.passingMarks == null ? null : money(s.passingMarks),
    ...(accessPassword === undefined ? {} : { accessPasswordHash: accessPassword.trim() ? await hashPassword(accessPassword.trim()) : null }),
  };
}

/** The exam as admins see it. The password itself is never sent back, only whether there is one. */
export const publicAssessment = ({ accessPasswordHash, ...a }) => ({
  ...a,
  hasPassword: !!accessPasswordHash,
  phase: phaseOf(a),
});

export async function getAssessment(id) {
  const [a] = await db.select().from(assessments).where(eq(assessments.id, id));
  if (!a) throw notFound('That exam');
  return a;
}
async function attemptCount(id, tx = db) {
  const [{ n }] = await tx
    .select({ n: sql`count(*)::int` })
    .from(attempts)
    .where(eq(attempts.assessmentId, id));
  return n;
}

adminAssessmentsRouter.get('/', async (_req, res) => {
  const rows = await db
    .select({
      a: assessments,
      questions: sql`(SELECT count(*)::int FROM questions q WHERE q.assessment_id = ${assessments.id})`,
      registered: sql`(SELECT count(*)::int FROM registrations r WHERE r.assessment_id = ${assessments.id})`,
      started: sql`(SELECT count(*)::int FROM attempts t WHERE t.assessment_id = ${assessments.id})`,
      submitted: sql`(SELECT count(*)::int FROM attempts t WHERE t.assessment_id = ${assessments.id} AND t.submitted_at IS NOT NULL)`,
    })
    .from(assessments)
    .orderBy(desc(assessments.createdAt));
  res.json({
    serverNow: new Date(),
    assessments: rows.map(({ a, ...counts }) => ({ ...publicAssessment(a), ...counts })),
  });
});

adminAssessmentsRouter.post('/', async (req, res) => {
  const body = parse(settings, req.body);
  const [a] = await db
    .insert(assessments)
    .values({ ...(await toRow(body)), joinCode: makeCode(), createdBy: req.user.id })
    .returning();
  await logAdmin(req.user.id, 'assessment.create', a.id, { title: a.title });
  res.status(201).json({ assessment: publicAssessment(a) });
});

adminAssessmentsRouter.get('/:id', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const qs = await db.select().from(questions).where(eq(questions.assessmentId, a.id)).orderBy(asc(questions.position));
  const ids = qs.map((q) => q.id);
  const [opts, tests] = await Promise.all([optionsFor(ids), testsFor(ids)]);
  const secs = await db.select().from(sections).where(eq(sections.assessmentId, a.id)).orderBy(asc(sections.position));
  res.json({
    serverNow: new Date(),
    assessment: publicAssessment(a),
    sections: secs,
    attempts: await attemptCount(a.id),
    questions: qs.map((q) => ({
      ...q,
      marks: toNum(q.marks),
      negativeMarks: toNum(q.negativeMarks),
      tolerance: toNum(q.tolerance),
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
  const [updated] = await db
    .update(assessments)
    .set(await toRow(body))
    .where(eq(assessments.id, a.id))
    .returning();
  await logAdmin(req.user.id, 'assessment.update', a.id, { title: body.title });
  res.json({ assessment: publicAssessment(updated) });
});

/** The final check before publishing. Each line is something that needs fixing. */
export async function publishProblems(id) {
  const a = await getAssessment(id);
  const problems = [];
  if (!a.startsAt || !a.endsAt) problems.push('Set when the exam opens and closes.');
  else {
    const windowMin = (a.endsAt.getTime() - a.startsAt.getTime()) / 60000;
    if (windowMin < a.durationMinutes) {
      problems.push(
        `The exam is open for ${Math.round(windowMin)} minutes but lasts ${a.durationMinutes}. Students starting on time would be cut short.`,
      );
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
      answerKey: q.answerKey,
      options: (opts.get(q.id) ?? []).map((o) => ({ bodyMd: o.bodyMd, isCorrect: o.isCorrect })),
      tests: (tests.get(q.id) ?? []).map((t) => ({ input: t.input, expected: t.expected, isSample: t.isSample, weight: toNum(t.weight) })),
    });
    for (const x of p) problems.push(`Question ${i + 1} (${q.title}) ${x}.`);
  });
  // Sections: times must fit in the exam, and every question needs a section once sections exist.
  const secs = await db.select().from(sections).where(eq(sections.assessmentId, id)).orderBy(asc(sections.position));
  if (secs.length) {
    const sum = secs.reduce((n, x) => n + x.durationMinutes, 0);
    if (sum > a.durationMinutes)
      problems.push(
        `The section times add up to ${sum} minutes, but the exam lasts ${a.durationMinutes}. Make the exam longer or the sections shorter.`,
      );
    const loose = qs.filter((q) => !q.sectionId).length;
    if (loose) problems.push(`${loose} question(s) are not in any section. Put every question in a section.`);
    for (const sec of secs) {
      const inSec = qs.filter((q) => q.sectionId === sec.id);
      if (!inSec.length) problems.push(`Section "${sec.title}" has no questions.`);
      problems.push(...pickProblems(sec.pick, inSec, `Section "${sec.title}"`));
    }
  } else {
    problems.push(...pickProblems(a.pick, qs, 'The question pool'));
  }
  return problems;
}

function pickProblems(pick, qs, where) {
  if (!pick) return [];
  const out = [];
  for (const d of ['EASY', 'MEDIUM', 'HARD']) {
    const want = pick[d] ?? 0;
    const have = qs.filter((q) => q.difficulty === d).length;
    if (want > have) out.push(`${where} picks ${want} ${d.toLowerCase()} question(s) but has only ${have}.`);
  }
  if (!Object.values(pick).some((n) => (n ?? 0) > 0)) out.push(`${where} picks 0 questions.`);
  return out;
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
  await logAdmin(req.user.id, `assessment.${status.toLowerCase()}`, a.id);
  res.json({ assessment: publicAssessment(updated) });
});

adminAssessmentsRouter.delete('/:id', async (req, res) => {
  const a = await getAssessment(idParam(req));
  if ((await attemptCount(a.id)) > 0) throw conflict('HAS_ATTEMPTS', 'This exam has attempts. Archive it instead of deleting.');
  await db.delete(assessments).where(eq(assessments.id, a.id));
  await logAdmin(req.user.id, 'assessment.delete', a.id, { title: a.title });
  res.status(204).end();
});

/** Copies the exam and all its questions, as a new draft with no schedule. */
adminAssessmentsRouter.post('/:id/copy', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const copy = await db.transaction(async (tx) => {
    const { id: _id, joinCode: _j, createdAt: _c, status: _s, resultsPublished: _r, ...rest } = a;
    const [n] = await tx
      .insert(assessments)
      .values({
        ...rest,
        title: `${a.title} (copy)`,
        joinCode: makeCode(),
        status: 'DRAFT',
        startsAt: null,
        endsAt: null,
        createdBy: req.user.id,
      })
      .returning();
    const secMap = new Map();
    for (const sec of await tx.select().from(sections).where(eq(sections.assessmentId, a.id))) {
      const { id: sid, assessmentId: _sa, ...srest } = sec;
      const [ns] = await tx
        .insert(sections)
        .values({ ...srest, assessmentId: n.id })
        .returning({ id: sections.id });
      secMap.set(sid, ns.id);
    }
    const qs = await tx.select().from(questions).where(eq(questions.assessmentId, a.id));
    const ids = qs.map((q) => q.id);
    const [opts, tests] = await Promise.all([optionsFor(ids), testsFor(ids)]);
    for (const q of qs) {
      const { id: qid, assessmentId: _a, sectionId, ...qrest } = q;
      const [nq] = await tx
        .insert(questions)
        .values({ ...qrest, assessmentId: n.id, sectionId: sectionId ? (secMap.get(sectionId) ?? null) : null })
        .returning({ id: questions.id });
      const o = opts.get(qid) ?? [];
      if (o.length) await tx.insert(options).values(o.map(({ id: _i, questionId: _q, ...r }) => ({ ...r, questionId: nq.id })));
      const t = tests.get(qid) ?? [];
      if (t.length) await tx.insert(testCases).values(t.map(({ id: _i, questionId: _q, ...r }) => ({ ...r, questionId: nq.id })));
    }
    return n;
  });
  await logAdmin(req.user.id, 'assessment.copy', copy.id, { from: a.id });
  res.status(201).json({ assessment: publicAssessment(copy) });
});

// ---------- Questions ----------

async function writeChildren(tx, questionId, q, keepOptionIds) {
  if (keepOptionIds) {
    // Students already have papers that point at these option ids, so change them in place.
    const existing = await tx.select().from(options).where(eq(options.questionId, questionId)).orderBy(asc(options.position));
    if (existing.length !== q.options.length) {
      throw conflict(
        'HAS_ATTEMPTS',
        'Students have started this exam, so options cannot be added or removed. You can still edit their text and the right answer.',
      );
    }
    for (let i = 0; i < existing.length; i++) {
      await tx.update(options).set({ bodyMd: q.options[i].bodyMd, isCorrect: q.options[i].isCorrect }).where(eq(options.id, existing[i].id));
    }
  } else {
    await tx.delete(options).where(eq(options.questionId, questionId));
    if ((q.type === 'SINGLE' || q.type === 'MULTIPLE') && q.options.length) {
      await tx.insert(options).values(q.options.map((o, i) => ({ ...o, questionId, position: i + 1 })));
    }
  }
  await tx.delete(testCases).where(eq(testCases.questionId, questionId));
  if (q.type === 'CODING' && q.tests.length) {
    await tx.insert(testCases).values(q.tests.map((t, i) => ({ ...t, weight: money(t.weight), questionId, position: i + 1 })));
  }
}

const questionRow = (q) => ({
  type: q.type,
  title: q.title,
  bodyMd: q.bodyMd,
  topic: q.topic,
  difficulty: q.difficulty,
  marks: money(q.marks),
  negativeMarks: money(q.negativeMarks),
  partialMarks: q.partialMarks,
  timeLimitMs: q.timeLimitMs,
  memoryLimitMb: q.memoryLimitMb,
  answerKey: q.answerKey,
  tolerance: String(q.tolerance),
  sectionId: q.sectionId,
});

/** A question can only go into a section of its own exam. */
async function checkSection(tx, assessmentId, sectionId) {
  if (!sectionId) return;
  const [sec] = await tx
    .select({ id: sections.id })
    .from(sections)
    .where(and(eq(sections.id, sectionId), eq(sections.assessmentId, assessmentId)));
  if (!sec) throw badRequest('That section is not part of this exam.');
}

export async function addQuestions(assessmentId, list) {
  return db.transaction(async (tx) => {
    for (const id of new Set(list.map((q) => q.sectionId))) await checkSection(tx, assessmentId, id);
    if ((await attemptCount(assessmentId, tx)) > 0) {
      throw conflict('HAS_ATTEMPTS', 'Students have started this exam, so questions cannot be added or removed.');
    }
    const [{ max }] = await tx
      .select({ max: sql`coalesce(max(position), 0)::int` })
      .from(questions)
      .where(eq(questions.assessmentId, assessmentId));
    const ids = [];
    for (const [i, q] of list.entries()) {
      const [row] = await tx
        .insert(questions)
        .values({ ...questionRow(q), assessmentId, position: max + i + 1 })
        .returning({ id: questions.id });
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
  await logAdmin(req.user.id, 'question.create', id, { assessmentId: a.id });
  res.status(201).json({ id });
});

adminAssessmentsRouter.put('/:id/questions/:questionId', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const questionId = idParam(req, 'questionId');
  const q = parse(questionInput, req.body);
  await db.transaction(async (tx) => {
    const [cur] = await tx
      .select()
      .from(questions)
      .where(and(eq(questions.id, questionId), eq(questions.assessmentId, a.id)));
    if (!cur) throw notFound('That question');
    const started = (await attemptCount(a.id, tx)) > 0;
    await checkSection(tx, a.id, q.sectionId);
    if (started && cur.type !== q.type) throw conflict('HAS_ATTEMPTS', 'Students have started this exam, so the question type cannot change.');
    await tx.update(questions).set(questionRow(q)).where(eq(questions.id, questionId));
    await writeChildren(tx, questionId, q, started);
  });
  await logAdmin(req.user.id, 'question.update', questionId, { assessmentId: a.id });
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
  await logAdmin(req.user.id, 'question.delete', questionId, { assessmentId: a.id });
  res.status(204).end();
});

adminAssessmentsRouter.post('/:id/questions/reorder', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).max(500) }).strict(), req.body);
  await db.transaction(async (tx) => {
    const current = await tx.select({ id: questions.id }).from(questions).where(eq(questions.assessmentId, a.id));
    if (current.length !== ids.length || !current.every((c) => ids.includes(c.id))) throw badRequest('The list must contain every question once.');
    // Positions are not unique in the table, so they can be rewritten in any order.
    for (const [i, id] of ids.entries())
      await tx
        .update(questions)
        .set({ position: i + 1 })
        .where(eq(questions.id, id));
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
      count: result.questions.length,
      errors: result.errors,
      preview: result.questions.slice(0, 50).map((q) => ({ type: q.type, title: q.title, options: q.options.length, marks: q.marks })),
    });
  }
  const ids = await addQuestions(a.id, result.questions);
  await logAdmin(req.user.id, 'question.import', a.id, { count: ids.length });
  res.status(201).json({ count: ids.length, errors: [] });
});

// ---------- Sections ----------

const sectionInput = z
  .object({
    title: z.string().trim().min(1, 'Give the section a name.').max(100),
    durationMinutes: z.coerce.number().int().min(1).max(600),
    pick: pickInput.nullable().default(null),
  })
  .strict();

async function noAttempts(id) {
  if ((await attemptCount(id)) > 0) throw conflict('HAS_ATTEMPTS', 'Students have started this exam, so its sections cannot change.');
}

adminAssessmentsRouter.post('/:id/sections', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const body = parse(sectionInput, req.body);
  await noAttempts(a.id);
  const [{ max }] = await db
    .select({ max: sql`coalesce(max(position), 0)::int` })
    .from(sections)
    .where(eq(sections.assessmentId, a.id));
  const [row] = await db
    .insert(sections)
    .values({ ...body, assessmentId: a.id, position: max + 1 })
    .returning();
  await logAdmin(req.user.id, 'section.create', row.id, { assessmentId: a.id });
  res.status(201).json({ section: row });
});

adminAssessmentsRouter.put('/:id/sections/:sectionId', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const body = parse(sectionInput, req.body);
  await noAttempts(a.id);
  const [row] = await db
    .update(sections)
    .set(body)
    .where(and(eq(sections.id, idParam(req, 'sectionId')), eq(sections.assessmentId, a.id)))
    .returning();
  if (!row) throw notFound('That section');
  res.json({ section: row });
});

adminAssessmentsRouter.delete('/:id/sections/:sectionId', async (req, res) => {
  const a = await getAssessment(idParam(req));
  await noAttempts(a.id);
  await db.delete(sections).where(and(eq(sections.id, idParam(req, 'sectionId')), eq(sections.assessmentId, a.id)));
  res.status(204).end();
});

/** Moves questions into a section (or out of all sections with sectionId null). */
adminAssessmentsRouter.post('/:id/sections/assign', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const body = parse(
    z.object({ questionIds: z.array(z.string().uuid()).min(1).max(500), sectionId: z.string().uuid().nullable() }).strict(),
    req.body,
  );
  await noAttempts(a.id);
  if (body.sectionId) {
    const [sec] = await db
      .select()
      .from(sections)
      .where(and(eq(sections.id, body.sectionId), eq(sections.assessmentId, a.id)));
    if (!sec) throw notFound('That section');
  }
  await db
    .update(questions)
    .set({ sectionId: body.sectionId })
    .where(
      and(
        eq(questions.assessmentId, a.id),
        sql`${questions.id} IN (${sql.join(
          body.questionIds.map((q) => sql`${q}::uuid`),
          sql`, `,
        )})`,
      ),
    );
  res.status(204).end();
});
