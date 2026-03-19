// What participants can see and do with exams: list, join by code, read instructions, start.
import { Router } from 'express';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { assessments, attempts, questions, registrations, sections } from '../db/schema.js';
import { buildPaper, questionsPerStudent } from './paper.js';
import { HttpError, conflict, idParam, notFound, parse } from '../lib/http.js';
import { settingsOf } from '../proctoring/rules.js';
import { toNum } from '../lib/util.js';
import { phaseOf } from './phase.js';
import { limitPerUser } from '../lib/rate-limit.js';
import { ipAllowed } from '../access/ip.js';
import { checkPassword } from '../auth/password.js';
import { optionsFor } from '../questions/load.js';

export const assessmentsRouter = Router();

/** The exam, if this user is registered for it and it is published. Otherwise "not found". */
export async function registeredAssessment(assessmentId, userId) {
  const [row] = await db
    .select({ a: assessments })
    .from(assessments)
    .innerJoin(registrations, and(eq(registrations.assessmentId, assessments.id), eq(registrations.userId, userId)))
    .where(and(eq(assessments.id, assessmentId), sql`${assessments.status} IN ('PUBLISHED','ARCHIVED')`));
  if (!row) throw notFound('That exam');
  return row.a;
}

/** The exam's door rules: the right network, and the exam password if there is one. */
export async function checkAccess(a, ip, password) {
  if (!ipAllowed(a.allowedIps, ip)) {
    throw new HttpError(
      403,
      'NETWORK_NOT_ALLOWED',
      'This exam can only be taken from the approved network (for example the college lab). Ask an organiser.',
    );
  }
  if (a.accessPasswordHash) {
    if (!password) throw new HttpError(403, 'PASSWORD_REQUIRED', 'Enter the exam password. The invigilator will tell you.');
    if (!(await checkPassword(password.trim(), a.accessPasswordHash))) throw new HttpError(403, 'PASSWORD_WRONG', 'That exam password is not right.');
  }
}

const attemptSummary = (t) =>
  t && {
    id: t.id,
    endsAt: t.endsAt,
    submittedAt: t.submittedAt,
    submitReason: t.submitReason,
  };

assessmentsRouter.get('/', async (req, res) => {
  const rows = await db
    .select({ a: assessments, t: attempts })
    .from(registrations)
    .innerJoin(assessments, eq(assessments.id, registrations.assessmentId))
    .leftJoin(attempts, and(eq(attempts.assessmentId, assessments.id), eq(attempts.userId, req.user.id)))
    .where(and(eq(registrations.userId, req.user.id), sql`${assessments.status} IN ('PUBLISHED','ARCHIVED')`))
    .orderBy(asc(assessments.startsAt));
  const now = new Date();
  res.json({
    serverNow: now,
    assessments: rows.map(({ a, t }) => ({
      id: a.id,
      title: a.title,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      durationMinutes: a.durationMinutes,
      phase: phaseOf(a, now),
      resultsPublished: a.resultsPublished || (a.practice && !!t?.submittedAt),
      attempt: attemptSummary(t),
      score: (a.resultsPublished || a.practice) && t?.score != null ? toNum(t.score) : null,
    })),
  });
});

assessmentsRouter.post('/join', async (req, res) => {
  const { code } = parse(z.object({ code: z.string().trim().min(4).max(12) }).strict(), req.body);
  const userId = req.user.id;
  const id = await db.transaction(async (tx) => {
    // FOR UPDATE: two people taking the last seat at the same moment wait for each other.
    const [a] = await tx
      .select()
      .from(assessments)
      .where(and(eq(assessments.joinCode, code), eq(assessments.status, 'PUBLISHED')))
      .for('update');
    if (!a) throw new HttpError(404, 'CODE_INVALID', 'No exam has that code. Check it with an organiser.');
    const [already] = await tx
      .select()
      .from(registrations)
      .where(and(eq(registrations.assessmentId, a.id), eq(registrations.userId, userId)));
    if (already) return a.id;
    if (phaseOf(a) === 'ENDED') throw conflict('ASSESSMENT_CLOSED', 'This exam has already ended.');
    if (!a.registrationOpen) throw conflict('REGISTRATION_CLOSED', 'Registration for this exam is closed.');
    if (a.maxParticipants) {
      const [{ n }] = await tx
        .select({ n: sql`count(*)::int` })
        .from(registrations)
        .where(eq(registrations.assessmentId, a.id));
      if (n >= a.maxParticipants) throw conflict('ASSESSMENT_FULL', 'This exam is full.');
    }
    await tx.insert(registrations).values({ assessmentId: a.id, userId });
    return a.id;
  });
  res.json({ id });
});

assessmentsRouter.get('/:id', async (req, res) => {
  const a = await registeredAssessment(idParam(req), req.user.id);
  const qs = await db
    .select({
      type: questions.type,
      marks: questions.marks,
      negative: questions.negativeMarks,
      id: questions.id,
      difficulty: questions.difficulty,
      sectionId: questions.sectionId,
      position: questions.position,
    })
    .from(questions)
    .where(eq(questions.assessmentId, a.id));
  const secs = await db.select().from(sections).where(eq(sections.assessmentId, a.id)).orderBy(asc(sections.position));
  const perStudent = questionsPerStudent(qs, secs, a.pick);
  const avgMarks = qs.length ? qs.reduce((s, q) => s + toNum(q.marks), 0) / qs.length : 0;
  const [t] = await db
    .select()
    .from(attempts)
    .where(and(eq(attempts.assessmentId, a.id), eq(attempts.userId, req.user.id)));
  const count = (type) => qs.filter((q) => q.type === type).length;
  res.json({
    serverNow: new Date(),
    assessment: {
      id: a.id,
      title: a.title,
      instructionsMd: a.instructionsMd,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      durationMinutes: a.durationMinutes,
      phase: phaseOf(a),
      resultsPublished: a.resultsPublished,
      proctoring: settingsOf(a.proctoring),
      questionCount: perStudent,
      single: count('SINGLE'),
      multiple: count('MULTIPLE'),
      coding: count('CODING'),
      typed: count('NUMERIC') + count('TEXT'),
      randomPick: perStudent < qs.length,
      totalMarks: perStudent < qs.length ? Math.round(avgMarks * perStudent) : qs.reduce((s, q) => s + toNum(q.marks), 0),
      sections: secs.map((s) => ({ title: s.title, durationMinutes: s.durationMinutes })),
      negativeMarking: qs.some((q) => toNum(q.negative) > 0),
      needsPassword: !!a.accessPasswordHash,
      practice: a.practice,
      certificate: !!a.certificate,
      networkOk: ipAllowed(a.allowedIps, req.ip),
      restrictedNetwork: !!a.allowedIps.trim(),
    },
    attempt: attemptSummary(t ?? null),
  });
});

// Rate limited so the exam password cannot be guessed by trying many.
assessmentsRouter.post('/:id/start', limitPerUser(10, 60_000, 'start'), async (req, res) => {
  const a = await registeredAssessment(idParam(req), req.user.id);
  const userId = req.user.id;

  const { password } = parse(z.object({ password: z.string().max(100).optional() }).strict(), req.body ?? {});
  const [existing] = await db
    .select()
    .from(attempts)
    .where(and(eq(attempts.assessmentId, a.id), eq(attempts.userId, userId)));
  if (existing) return res.json({ attemptId: existing.id });
  await checkAccess(a, req.ip, password);

  const phase = phaseOf(a);
  if (phase === 'UPCOMING') throw conflict('NOT_STARTED_YET', 'This exam has not started yet.');
  if (phase !== 'LIVE') throw conflict('ASSESSMENT_CLOSED', 'This exam is closed.');

  // Build this student's paper: which questions (a random pick, if set), their order, and option order.
  const qs = await db
    .select({ id: questions.id, difficulty: questions.difficulty, sectionId: questions.sectionId, position: questions.position })
    .from(questions)
    .where(eq(questions.assessmentId, a.id))
    .orderBy(asc(questions.position));
  const secs = await db.select().from(sections).where(eq(sections.assessmentId, a.id));
  const opts = await optionsFor(qs.map((q) => q.id));
  const { paper, plan } = buildPaper(a, qs, secs, new Map([...opts].map(([k, v]) => [k, v.map((o) => o.id)])));

  // The database clock decides the end: start + duration, but never after the exam closes (decision D3).
  // ON CONFLICT DO NOTHING: if Start is double-clicked, the second click finds the first attempt.
  const [created] = await db
    .insert(attempts)
    .values({
      assessmentId: a.id,
      userId,
      paper,
      sections: plan,
      endsAt: sql`least(now() + make_interval(mins => ${a.durationMinutes}), ${a.endsAt})`,
      // The first section closes after its own time (never after the exam itself).
      sectionEndsAt: plan.length
        ? sql`least(now() + make_interval(mins => ${plan[0].durationMinutes}), now() + make_interval(mins => ${a.durationMinutes}), ${a.endsAt})`
        : null,
    })
    .onConflictDoNothing()
    .returning({ id: attempts.id });
  if (created) return res.status(201).json({ attemptId: created.id });
  const [again] = await db
    .select({ id: attempts.id })
    .from(attempts)
    .where(and(eq(attempts.assessmentId, a.id), eq(attempts.userId, userId)));
  res.json({ attemptId: again.id });
});
