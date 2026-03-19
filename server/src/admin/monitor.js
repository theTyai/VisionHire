// Admin: the live room during an exam. Who is in, who is offline, extend time, submit for someone.
import { Router } from 'express';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { assessments, attempts, questions, registrations, submissions, users } from '../db/schema.js';
import { logAdmin } from '../lib/audit.js';
import { badRequest, idParam, notFound, parse } from '../lib/http.js';
import { toNum } from '../lib/util.js';
import { phaseOf } from '../assessments/phase.js';
import { finalizeAttempt } from '../attempts/finalize.js';
import { integrityLevel, settingsOf } from '../proctoring/rules.js';
import { publicSubmission } from '../attempts/routes.js';
import { queueStats } from '../submissions/judge-routes.js';
import { getAssessment } from './assessments.js';

export const adminMonitorRouter = Router();

const OFFLINE_AFTER_SECONDS = 45; // the exam screen checks in every 15 seconds

adminMonitorRouter.get('/overview', async (_req, res) => {
  const [counts] = await db
    .select({
      participants: sql`(SELECT count(*)::int FROM users WHERE role = 'PARTICIPANT')`,
      running: sql`(SELECT count(*)::int FROM attempts WHERE submitted_at IS NULL)`,
    })
    .from(sql`(SELECT 1) x`);
  res.json({ serverNow: new Date(), ...counts, judge: await queueStats() });
});

adminMonitorRouter.get('/assessments/:id/live', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      scholarNo: users.scholarNo,
      attemptId: attempts.id,
      startedAt: attempts.startedAt,
      endsAt: attempts.endsAt,
      submittedAt: attempts.submittedAt,
      submitReason: attempts.submitReason,
      lastSeenAt: attempts.lastSeenAt,
      deviceNo: attempts.deviceNo,
      tabSwitches: attempts.tabSwitches,
      score: attempts.score,
      awayMs: attempts.awayMs,
      fullscreenExits: attempts.fullscreenExits,
      pastes: attempts.pastes,
      integrityScore: attempts.integrityScore,
      disqualified: attempts.disqualified,
      ip: attempts.ip,
      answered: sql`(SELECT count(*)::int FROM answers x WHERE x.attempt_id = ${attempts.id}
      AND (cardinality(x.selected_options) > 0 OR length(coalesce(x.code, '')) > 0 OR length(coalesce(x.text_answer, '')) > 0))`,
    })
    .from(registrations)
    .innerJoin(users, eq(users.id, registrations.userId))
    .leftJoin(attempts, and(eq(attempts.assessmentId, a.id), eq(attempts.userId, users.id)))
    .where(eq(registrations.assessmentId, a.id))
    .orderBy(users.name);
  const [{ n: questionCount }] = await db
    .select({ n: sql`count(*)::int` })
    .from(questions)
    .where(eq(questions.assessmentId, a.id));
  const now = Date.now();
  const people = rows.map((r) => {
    let state = 'NOT_STARTED';
    if (r.submittedAt) state = 'SUBMITTED';
    else if (r.attemptId) state = now - r.lastSeenAt.getTime() > OFFLINE_AFTER_SECONDS * 1000 ? 'OFFLINE' : 'ACTIVE';
    const integrity = r.attemptId ? integrityLevel(r.integrityScore ?? 0, r.submitReason, !!r.disqualified) : null;
    return { ...r, state, integrity, score: r.score == null ? null : toNum(r.score) };
  });
  const count = (s) => people.filter((p) => p.state === s).length;
  res.json({
    serverNow: new Date(),
    assessment: {
      id: a.id,
      title: a.title,
      phase: phaseOf(a),
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      durationMinutes: a.durationMinutes,
      proctoring: settingsOf(a.proctoring),
    },
    questionCount,
    totals: {
      flagged: people.filter((p) => p.integrity === 'RED' || p.integrity === 'AMBER').length,
      registered: people.length,
      notStarted: count('NOT_STARTED'),
      active: count('ACTIVE'),
      offline: count('OFFLINE'),
      submitted: count('SUBMITTED'),
    },
    judge: await queueStats(),
    people,
  });
});

/**
 * Adds time, for everyone still writing or for chosen students. The safety net for power cuts and Wi-Fi trouble.
 * If the extra time would run past the exam's closing time, the closing time moves too.
 */
adminMonitorRouter.post('/assessments/:id/extend', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const body = parse(
    z
      .object({
        minutes: z.number().int().min(1).max(240),
        userIds: z.array(z.string().uuid()).max(2000).optional(),
      })
      .strict(),
    req.body,
  );
  const changed = await db.transaction(async (tx) => {
    const rows = await tx
      .update(attempts)
      .set({
        endsAt: sql`${attempts.endsAt} + make_interval(mins => ${body.minutes})`,
        sectionEndsAt: sql`${attempts.sectionEndsAt} + make_interval(mins => ${body.minutes})`,
      })
      .where(
        and(
          eq(attempts.assessmentId, a.id),
          sql`${attempts.submittedAt} IS NULL`,
          body.userIds?.length ? inArray(attempts.userId, body.userIds) : undefined,
        ),
      )
      .returning({ endsAt: attempts.endsAt });
    const latest = rows.reduce((m, r) => (!m || r.endsAt > m ? r.endsAt : m), null);
    if (latest && a.endsAt && latest > a.endsAt) {
      await tx.update(assessments).set({ endsAt: latest }).where(eq(assessments.id, a.id));
    }
    // Extending for everyone also gives students who have not started yet the same extra time to start.
    if (!body.userIds?.length && a.endsAt) {
      await tx
        .update(assessments)
        .set({ endsAt: sql`greatest(${assessments.endsAt}, ${a.endsAt}::timestamptz + make_interval(mins => ${body.minutes}))` })
        .where(eq(assessments.id, a.id));
    }
    return rows.length;
  });
  await logAdmin(req.user.id, 'attempts.extend', a.id, { minutes: body.minutes, students: changed, userIds: body.userIds ?? 'all' });
  res.json({ changed });
});

adminMonitorRouter.post('/attempts/:id/submit', async (req, res) => {
  const id = idParam(req);
  const [t] = await db.select({ id: attempts.id }).from(attempts).where(eq(attempts.id, id));
  if (!t) throw notFound('That attempt');
  const closed = await finalizeAttempt(id, 'ADMIN');
  await logAdmin(req.user.id, 'attempt.force_submit', id);
  res.json({ closed });
});

/** Gives a student their exam back after an accidental submit, with the minutes they choose. */
adminMonitorRouter.post('/attempts/:id/reopen', async (req, res) => {
  const id = idParam(req);
  const { minutes } = parse(z.object({ minutes: z.number().int().min(1).max(240) }).strict(), req.body);
  const [t] = await db.select().from(attempts).where(eq(attempts.id, id));
  if (!t) throw notFound('That attempt');
  if (!t.submittedAt) throw badRequest('This attempt is still open.');
  await db.transaction(async (tx) => {
    await tx
      .update(attempts)
      .set({
        submittedAt: null,
        submitReason: null,
        score: null,
        scoredAt: null,
        endsAt: sql`greatest(clock_timestamp(), ${attempts.startedAt} + interval '1 second') + make_interval(mins => ${minutes})`,
        // With sections, the reopened student continues in the section they were in, with the same minutes.
        sectionEndsAt: sql`CASE WHEN ${attempts.sectionEndsAt} IS NULL THEN NULL ELSE clock_timestamp() + make_interval(mins => ${minutes}) END`,
      })
      .where(eq(attempts.id, id));
    await tx
      .update(assessments)
      .set({ endsAt: sql`greatest(${assessments.endsAt}, clock_timestamp() + make_interval(mins => ${minutes}))` })
      .where(eq(assessments.id, t.assessmentId));
  });
  await logAdmin(req.user.id, 'attempt.reopen', id, { minutes });
  res.json({ reopened: true });
});

/** Every code submission for an exam, newest first. Admins see the code too. */
adminMonitorRouter.get('/assessments/:id/submissions', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const rows = await db
    .select({ s: submissions, name: users.name, scholarNo: users.scholarNo, question: questions.title })
    .from(submissions)
    .innerJoin(attempts, eq(attempts.id, submissions.attemptId))
    .innerJoin(users, eq(users.id, attempts.userId))
    .innerJoin(questions, eq(questions.id, submissions.questionId))
    .where(and(eq(attempts.assessmentId, a.id), eq(submissions.sampleOnly, false)))
    .orderBy(desc(submissions.createdAt))
    .limit(500);
  res.json({
    submissions: rows.map((r) => ({ ...publicSubmission(r.s), code: r.s.code, name: r.name, scholarNo: r.scholarNo, question: r.question })),
  });
});
