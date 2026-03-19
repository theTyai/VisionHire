// Everything a student does during the exam. Every route checks the attempt belongs to them.
import { Router } from 'express';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { LANGUAGES, answers, assessments, attempts, questions, submissions } from '../db/schema.js';
import { HttpError, conflict, idParam, notFound, parse } from '../lib/http.js';
import { limitPerUser } from '../lib/rate-limit.js';
import { toNum } from '../lib/util.js';
import { optionsFor, testsFor } from '../questions/load.js';
import { advanceSection, finalizeAttempt } from './finalize.js';
import { choiceMarks, typedMarks } from './scoring.js';
import { CLIENT_EVENTS, settingsOf } from '../proctoring/rules.js';
import { noteIp, recordEvents, serverEvent } from '../proctoring/events.js';
import { ipAllowed } from '../access/ip.js';
import { announcementsFor } from '../admin/announcements.js';

export const attemptsRouter = Router();

async function ownAttempt(attemptId, userId) {
  const [t] = await db
    .select()
    .from(attempts)
    .where(and(eq(attempts.id, attemptId), eq(attempts.userId, userId)));
  if (!t) throw notFound('That attempt'); // also for other people's attempts, so ids cannot be probed
  return t;
}

const closedError = () => conflict('ATTEMPT_CLOSED', 'This exam is already submitted.');
const replacedError = () => conflict('SESSION_REPLACED', 'This exam was opened on another device or tab.');

/**
 * Opens the exam on this device. The device number goes up by one, so any older tab
 * or laptop gets "opened elsewhere" on its next save. Returns everything the exam screen needs.
 */
attemptsRouter.post('/:id/open', async (req, res) => {
  const t = await ownAttempt(idParam(req), req.user.id);
  const { clientId } = parse(z.object({ clientId: z.string().max(64).optional() }).strict(), req.body ?? {});
  const [a] = await db.select().from(assessments).where(eq(assessments.id, t.assessmentId));
  let deviceNo = t.deviceNo;
  if (!t.submittedAt && !ipAllowed(a.allowedIps, req.ip)) {
    throw new HttpError(
      403,
      'NETWORK_NOT_ALLOWED',
      'This exam can only be taken from the approved network (for example the college lab). Ask an organiser.',
    );
  }
  if (!t.submittedAt) {
    const [u] = await db
      .update(attempts)
      .set({ deviceNo: sql`${attempts.deviceNo} + 1`, lastSeenAt: new Date(), clientId: clientId ?? t.clientId })
      .where(eq(attempts.id, t.id))
      .returning({ deviceNo: attempts.deviceNo });
    deviceNo = u.deviceNo;
    // A refresh in the same browser keeps its id; a different browser or laptop does not.
    if (clientId && t.clientId && clientId !== t.clientId) await serverEvent(t.id, 'DEVICE_TAKEOVER', { from: t.clientId, to: clientId });
    await noteIp(t, req.ip);
  }
  const qids = t.paper.map((p) => p.questionId);
  const qs = qids.length ? await db.select().from(questions).where(inArray(questions.id, qids)) : [];
  const opts = await optionsFor(qids);
  const tests = await testsFor(qids);
  const saved = await db.select().from(answers).where(eq(answers.attemptId, t.id));

  const paper = t.paper.map((p, i) => {
    const q = qs.find((x) => x.id === p.questionId);
    const byId = new Map((opts.get(q.id) ?? []).map((o) => [o.id, o]));
    return {
      id: q.id,
      n: i + 1,
      type: q.type,
      section: p.section ?? 0,
      title: q.title,
      bodyMd: q.bodyMd,
      topic: q.topic,
      marks: toNum(q.marks),
      negativeMarks: toNum(q.negativeMarks),
      partialMarks: q.partialMarks,
      timeLimitMs: q.timeLimitMs,
      memoryLimitMb: q.memoryLimitMb,
      // Never is_correct, and only sample tests.
      options: p.optionIds.filter((id) => byId.has(id)).map((id) => ({ id, bodyMd: byId.get(id).bodyMd })),
      samples: (tests.get(q.id) ?? []).filter((c) => c.isSample).map((c) => ({ input: c.input, expected: c.expected })),
    };
  });
  res.json({
    serverNow: new Date(),
    graceSeconds: config.SAVE_GRACE_SECONDS,
    attempt: {
      id: t.id,
      deviceNo,
      endsAt: t.endsAt,
      startedAt: t.startedAt,
      submittedAt: t.submittedAt,
      submitReason: t.submitReason,
      sections: t.sections,
      currentSection: t.currentSection,
      sectionEndsAt: t.sectionEndsAt,
    },
    assessment: { id: a.id, title: a.title, durationMinutes: a.durationMinutes, proctoring: settingsOf(a.proctoring), practice: a.practice },
    announcements: await announcementsFor(a.id),
    user: { name: req.user.name, scholarNo: req.user.scholarNo },
    paper,
    answers: saved.map((s) => ({
      questionId: s.questionId,
      selected: s.selectedOptions ?? [],
      code: s.code,
      language: s.language,
      text: s.textAnswer,
      forReview: s.forReview,
      version: s.version,
    })),
  });
});

/** Checked every 15 seconds by the exam screen: new end time (if extended), still open, still this device. */
attemptsRouter.get('/:id/state', async (req, res) => {
  const id = idParam(req);
  const [t] = await db
    .update(attempts)
    .set({ lastSeenAt: new Date() })
    .where(and(eq(attempts.id, id), eq(attempts.userId, req.user.id)))
    .returning();
  if (!t) throw notFound('That attempt');
  await noteIp(t, req.ip);
  res.json({
    announcements: await announcementsFor(t.assessmentId),
    serverNow: new Date(),
    endsAt: t.endsAt,
    submittedAt: t.submittedAt,
    deviceNo: t.deviceNo,
    submitReason: t.submitReason,
    currentSection: t.currentSection,
    sectionEndsAt: t.sectionEndsAt,
    adminMessage: t.adminMessage,
    adminMessageAt: t.adminMessageAt,
  });
});

const saveLimit = limitPerUser(240, 60_000, 'save');
const saveBody = z
  .object({
    device: z.number().int().positive(),
    version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    selected: z.array(z.string().uuid()).max(10).optional(),
    code: z.string().max(65536).optional(),
    text: z.string().max(2000).optional(),
    language: z.enum(LANGUAGES).optional(),
    forReview: z.boolean().default(false),
  })
  .strict();

/**
 * Saves one answer. The heart of the exam.
 * 1. Lock the attempt row FOR SHARE (many saves can share it; closing the exam has to wait).
 * 2. Check it is still open, still this device, and time is not up (the server's clock, not the laptop's).
 * 3. Store it only if its version is newer than what is stored, so a late, older save can never win.
 */
attemptsRouter.put('/:id/answers/:questionId', saveLimit, async (req, res) => {
  const attemptId = idParam(req);
  const questionId = idParam(req, 'questionId');
  const body = parse(saveBody, req.body);
  if (Buffer.byteLength(body.code ?? '') > 65536) throw new HttpError(413, 'TOO_LARGE', 'Code is limited to 64 KB.');

  const result = await db.transaction(async (tx) => {
    const { rows } = await tx.execute(sql`
      SELECT paper, submitted_at, device_no, current_section,
             clock_timestamp() < ends_at + make_interval(secs => ${config.SAVE_GRACE_SECONDS}) AS open,
             (section_ends_at IS NULL OR clock_timestamp() < section_ends_at + make_interval(secs => ${config.SAVE_GRACE_SECONDS})) AS section_open
      FROM attempts WHERE id = ${attemptId} AND user_id = ${req.user.id} FOR SHARE`);
    const t = rows[0];
    if (!t) throw notFound('That attempt');
    if (t.submitted_at) throw closedError();
    if (!t.open) throw conflict('DEADLINE_PASSED', 'Time is up for this exam.');
    if (t.device_no !== body.device) throw replacedError();
    const entry = t.paper.find((p) => p.questionId === questionId);
    if (!entry) throw notFound('That question');
    // Sections: only the open section's questions can be answered, and only while its time lasts.
    if ((entry.section ?? 0) !== t.current_section || !t.section_open) throw conflict('SECTION_CLOSED', 'This section is closed.');
    const selected = body.selected ?? [];
    if (selected.some((o) => !entry.optionIds.includes(o))) throw new HttpError(400, 'BAD_OPTION', 'That choice is not part of this question.');

    const saved = await tx.execute(sql`
      INSERT INTO answers (attempt_id, question_id, selected_options, code, text_answer, language, for_review, version, saved_at)
      VALUES (${attemptId}, ${questionId}, ${
        selected.length
          ? sql`ARRAY[${sql.join(
              selected.map((o) => sql`${o}`),
              sql`, `,
            )}]::uuid[]`
          : sql`NULL`
      },
              ${body.code ?? null}, ${body.text ?? null}, ${body.language ?? null}, ${body.forReview}, ${body.version}, clock_timestamp())
      ON CONFLICT (attempt_id, question_id) DO UPDATE SET
        selected_options = excluded.selected_options, code = excluded.code, text_answer = excluded.text_answer, language = excluded.language,
        for_review = excluded.for_review, version = excluded.version, saved_at = excluded.saved_at
      WHERE answers.version < excluded.version
      RETURNING version`);
    await tx.update(attempts).set({ lastSeenAt: new Date() }).where(eq(attempts.id, attemptId));
    if (saved.rowCount) return { version: body.version, stale: false };
    const [cur] = await tx
      .select({ version: answers.version })
      .from(answers)
      .where(and(eq(answers.attemptId, attemptId), eq(answers.questionId, questionId)));
    // Same version sent twice (a retry) counts as success.
    return { version: cur.version, stale: cur.version !== body.version };
  });
  res.json({ ...result, serverNow: new Date() });
});

const eventsBody = z
  .object({
    device: z.number().int().positive(),
    events: z
      .array(
        z
          .object({
            type: z.enum(CLIENT_EVENTS),
            at: z.coerce.date().optional(),
            questionId: z.string().uuid().nullable().optional(),
            detail: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean()])).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();

/**
 * Integrity events from the exam screen (left the window, pasted, left fullscreen…), sent in small batches.
 * The server counts them, so a student cannot change the count in the browser, and applies the exam's rules.
 */
attemptsRouter.post('/:id/events', limitPerUser(120, 60_000, 'events'), async (req, res) => {
  const attemptId = idParam(req);
  const body = parse(eventsBody, req.body);
  const t = await ownAttempt(attemptId, req.user.id);
  if (!t.submittedAt && t.deviceNo !== body.device) throw replacedError();
  const [a] = await db.select({ proctoring: assessments.proctoring }).from(assessments).where(eq(assessments.id, t.assessmentId));
  if (!settingsOf(a.proctoring).trackEvents) return res.json({ warning: null, submitted: !!t.submittedAt });
  const r = await recordEvents(attemptId, body.events);
  res.json({ warning: r?.warning ?? null, submitted: r?.submitted ?? false });
});

/**
 * Moves to the next section (the student pressed "Next section", or the section's time ran out).
 * `from` is the section the screen thinks is open, so a double click or a retry moves only once.
 */
attemptsRouter.post('/:id/next-section', async (req, res) => {
  const t = await ownAttempt(idParam(req), req.user.id);
  const body = parse(z.object({ device: z.number().int().positive(), from: z.number().int().min(0) }).strict(), req.body);
  if (t.submittedAt) throw closedError();
  if (t.deviceNo !== body.device) throw replacedError();
  if (!t.sections.length) throw conflict('NO_SECTIONS', 'This exam has no sections.');
  if (body.from === t.currentSection) await advanceSection(t.id, t.currentSection);
  const [after] = await db.select().from(attempts).where(eq(attempts.id, t.id));
  res.json({
    currentSection: after.currentSection,
    sectionEndsAt: after.sectionEndsAt,
    submittedAt: after.submittedAt,
    submitReason: after.submitReason,
  });
});

/**
 * Time spent on each question, sent by the exam screen every 30 seconds as "seconds since last time".
 * Only used for the analytics page, so it is kept simple: add the numbers up.
 */
attemptsRouter.post('/:id/times', limitPerUser(30, 60_000, 'times'), async (req, res) => {
  const t = await ownAttempt(idParam(req), req.user.id);
  const { times } = parse(z.object({ times: z.record(z.string().uuid(), z.number().min(0).max(600)) }).strict(), req.body);
  if (t.submittedAt) return res.status(204).end();
  const merged = { ...t.questionTimes };
  for (const [qid, sec] of Object.entries(times)) {
    if (t.paper.some((p) => p.questionId === qid)) merged[qid] = Math.round((merged[qid] ?? 0) + sec);
  }
  await db.update(attempts).set({ questionTimes: merged }).where(eq(attempts.id, t.id));
  res.status(204).end();
});

/**
 * Practice mode only: "Check answer". Says whether the answer is right and shows the right one.
 * Never available in a normal exam (it would give the answers away).
 */
attemptsRouter.post('/:id/questions/:questionId/check', limitPerUser(60, 60_000, 'check'), async (req, res) => {
  const t = await ownAttempt(idParam(req), req.user.id);
  const questionId = idParam(req, 'questionId');
  const body = parse(
    z.object({ selected: z.array(z.string().uuid()).max(10).default([]), text: z.string().max(2000).default('') }).strict(),
    req.body,
  );
  const [a] = await db.select({ practice: assessments.practice }).from(assessments).where(eq(assessments.id, t.assessmentId));
  if (!a.practice) throw conflict('NOT_PRACTICE', 'Answers can only be checked in practice mode.');
  if (!t.paper.some((p) => p.questionId === questionId)) throw notFound('That question');
  const [q] = await db.select().from(questions).where(eq(questions.id, questionId));
  if (q.type === 'CODING') throw conflict('USE_RUN', 'Use Run and Submit for coding questions.');
  const shape = { type: q.type, marks: 1, negative: 0, partial: false };
  if (q.type === 'SINGLE' || q.type === 'MULTIPLE') {
    const correct = ((await optionsFor([q.id])).get(q.id) ?? []).filter((o) => o.isCorrect).map((o) => o.id);
    return res.json({ correct: choiceMarks(shape, body.selected, correct) === 1, correctOptionIds: correct });
  }
  const right = typedMarks(shape, body.text, q.answerKey, toNum(q.tolerance)) === 1;
  const shown = q.type === 'NUMERIC' ? (toNum(q.tolerance) ? `${q.answerKey} (± ${toNum(q.tolerance)})` : q.answerKey) : q.answerKey.split('\n')[0];
  res.json({ correct: right, answer: shown });
});

attemptsRouter.post('/:id/submit', async (req, res) => {
  const t = await ownAttempt(idParam(req), req.user.id);
  const { device } = parse(z.object({ device: z.number().int().positive() }).strict(), req.body);
  if (!t.submittedAt && t.deviceNo !== device) throw replacedError();
  await finalizeAttempt(t.id, 'STUDENT');
  const [after] = await db
    .select({ submittedAt: attempts.submittedAt, submitReason: attempts.submitReason })
    .from(attempts)
    .where(eq(attempts.id, t.id));
  res.json(after); // repeating it returns the same state
});

// ---------- Coding: run samples, submit, see verdicts ----------

const codeBody = z
  .object({
    device: z.number().int().positive(),
    requestId: z.string().uuid(),
    language: z.enum(LANGUAGES),
    code: z.string().min(1, 'Write some code first.').max(65536),
    // Only for Run: the student's own input. Nothing is compared; they just see what the program prints.
    customInput: z.string().max(65536).optional(),
  })
  .strict();

function codeRoute(sampleOnly) {
  return async (req, res) => {
    const attemptId = idParam(req);
    const questionId = idParam(req, 'questionId');
    const body = parse(codeBody, req.body);
    const t = await ownAttempt(attemptId, req.user.id);
    if (t.submittedAt) throw closedError();
    if (t.deviceNo !== body.device) throw replacedError();
    if (Date.now() > t.endsAt.getTime() + config.SAVE_GRACE_SECONDS * 1000) {
      throw conflict('DEADLINE_PASSED', 'Time is up for this exam.');
    }
    const entry = t.paper.find((p) => p.questionId === questionId);
    if (!entry) throw notFound('That question');
    if ((entry.section ?? 0) !== t.currentSection || (t.sectionEndsAt && Date.now() > t.sectionEndsAt.getTime() + config.SAVE_GRACE_SECONDS * 1000)) {
      throw conflict('SECTION_CLOSED', 'This section is closed.');
    }
    const [q] = await db.select({ type: questions.type }).from(questions).where(eq(questions.id, questionId));
    if (q?.type !== 'CODING') throw notFound('That question');

    // One run or submission waiting at a time per student keeps the queue fair.
    const [pending] = await db
      .select({ id: submissions.id })
      .from(submissions)
      .where(
        and(
          eq(submissions.attemptId, attemptId),
          eq(submissions.sampleOnly, sampleOnly),
          sql`${submissions.status} IN ('QUEUED','RUNNING')`,
          sql`${submissions.requestId} <> ${body.requestId}`,
        ),
      )
      .limit(1);
    if (pending) throw new HttpError(429, 'JUDGE_BUSY', 'Your previous one is still being checked. Wait for its result.');

    // Same requestId twice (double click, retry) is stored once.
    await db
      .insert(submissions)
      .values({
        requestId: body.requestId,
        attemptId,
        questionId,
        sampleOnly,
        language: body.language,
        code: body.code,
        customInput: sampleOnly ? (body.customInput ?? null) : null,
      })
      .onConflictDoNothing();
    const [s] = await db
      .select({ id: submissions.id })
      .from(submissions)
      .where(and(eq(submissions.attemptId, attemptId), eq(submissions.requestId, body.requestId)));
    res.status(202).json({ id: s.id });
  };
}
attemptsRouter.post('/:id/questions/:questionId/run', limitPerUser(10, 60_000, 'run'), codeRoute(true));
attemptsRouter.post('/:id/questions/:questionId/submit', limitPerUser(6, 60_000, 'submit'), codeRoute(false));

/** This student's runs and submissions for one question, newest first. */
attemptsRouter.get('/:id/questions/:questionId/submissions', async (req, res) => {
  const attemptId = idParam(req);
  const questionId = idParam(req, 'questionId');
  await ownAttempt(attemptId, req.user.id);
  const rows = await db
    .select()
    .from(submissions)
    .where(and(eq(submissions.attemptId, attemptId), eq(submissions.questionId, questionId)))
    .orderBy(desc(submissions.createdAt))
    .limit(30);
  const queued = await db
    .select({ n: sql`count(*)::int` })
    .from(submissions)
    .where(sql`${submissions.status} = 'QUEUED'`);
  res.json({
    queueLength: queued[0].n,
    submissions: rows.map((s) => publicSubmission(s)),
  });
});

/** Hidden test inputs and outputs never leave the server; only the verdict for each. */
export function publicSubmission(s) {
  const d = s.details ?? {};
  return {
    id: s.id,
    sampleOnly: s.sampleOnly,
    custom: s.customInput != null,
    language: s.language,
    status: s.status,
    passed: s.passed,
    total: s.total,
    marks: s.marks == null ? null : toNum(s.marks),
    createdAt: s.createdAt,
    judgedAt: s.judgedAt,
    compileOutput: d.compileOutput?.slice(0, 4000) ?? null,
    tests: (d.tests ?? []).map((x) => ({
      verdict: x.verdict,
      timeMs: x.timeMs ?? null,
      memoryKb: x.memoryKb ?? null,
      output: x.sample ? (x.output?.slice(0, 2000) ?? null) : null,
      sample: !!x.sample,
    })),
  };
}
