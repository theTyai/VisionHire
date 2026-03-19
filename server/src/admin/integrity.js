// Admin: one student's integrity report, plus the actions an organiser can take on it.
import { Router } from 'express';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { assessments, attempts, integrityEvents, users } from '../db/schema.js';
import { logAdmin } from '../lib/audit.js';
import { idParam, notFound, parse } from '../lib/http.js';
import { toNum } from '../lib/util.js';
import { snapshotsFor } from '../proctoring/snapshots.js';
import { similarFor } from '../plagiarism/routes.js';
import { EVENT_TEXT, EVENT_WEIGHTS, integrityLevel, settingsOf } from '../proctoring/rules.js';

export const adminIntegrityRouter = Router();

async function attemptWithUser(id) {
  const [r] = await db
    .select({ t: attempts, user: { id: users.id, name: users.name, email: users.email, scholarNo: users.scholarNo }, a: assessments })
    .from(attempts)
    .innerJoin(users, eq(users.id, attempts.userId))
    .innerJoin(assessments, eq(assessments.id, attempts.assessmentId))
    .where(eq(attempts.id, id));
  if (!r) throw notFound('That attempt');
  return r;
}

adminIntegrityRouter.get('/attempts/:id/integrity', async (req, res) => {
  const { t, user, a } = await attemptWithUser(idParam(req));
  const events = await db
    .select()
    .from(integrityEvents)
    .where(eq(integrityEvents.attemptId, t.id))
    .orderBy(asc(integrityEvents.createdAt), asc(integrityEvents.id))
    .limit(5000);
  const questionNo = new Map(t.paper.map((p, i) => [p.questionId, i + 1]));
  const byType = {};
  for (const e of events) byType[e.type] = (byType[e.type] ?? 0) + 1;
  res.json({
    serverNow: new Date(),
    snapshots: await snapshotsFor(t.id),
    similar: await similarFor(t.id),
    assessment: { id: a.id, title: a.title, proctoring: settingsOf(a.proctoring) },
    user,
    attempt: {
      id: t.id,
      startedAt: t.startedAt,
      endsAt: t.endsAt,
      submittedAt: t.submittedAt,
      submitReason: t.submitReason,
      score: t.score == null ? null : toNum(t.score),
      tabSwitches: t.tabSwitches,
      awayMs: t.awayMs,
      fullscreenExits: t.fullscreenExits,
      pastes: t.pastes,
      integrityScore: t.integrityScore,
      ip: t.ip,
      disqualified: t.disqualified,
      reviewNote: t.reviewNote,
      adminMessage: t.adminMessage,
      level: integrityLevel(t.integrityScore, t.submitReason, t.disqualified),
    },
    byType,
    events: events.map((e) => ({
      id: e.id,
      type: e.type,
      text: EVENT_TEXT[e.type] ?? e.type,
      weight: EVENT_WEIGHTS[e.type] ?? 0,
      at: e.createdAt,
      clientAt: e.clientAt,
      question: e.questionId ? (questionNo.get(e.questionId) ?? null) : null,
      detail: e.detail,
    })),
  });
});

/** Shows a message on the student's exam screen at their next check-in (within 15 seconds). */
adminIntegrityRouter.post('/attempts/:id/message', async (req, res) => {
  const { t } = await attemptWithUser(idParam(req));
  const { text } = parse(z.object({ text: z.string().trim().min(1).max(300) }).strict(), req.body);
  await db.update(attempts).set({ adminMessage: text, adminMessageAt: new Date() }).where(eq(attempts.id, t.id));
  await logAdmin(req.user.id, 'attempt.message', t.id, { text });
  res.json({ sent: true });
});

/** Disqualify, or clear the flag after looking at the evidence. Always with a note for the record. */
adminIntegrityRouter.post('/attempts/:id/review', async (req, res) => {
  const { t } = await attemptWithUser(idParam(req));
  const body = parse(z.object({ disqualified: z.boolean(), note: z.string().trim().max(1000).default('') }).strict(), req.body);
  await db
    .update(attempts)
    .set({ disqualified: body.disqualified, reviewNote: body.note || null })
    .where(eq(attempts.id, t.id));
  await logAdmin(req.user.id, body.disqualified ? 'attempt.disqualify' : 'attempt.clear', t.id, { note: body.note });
  res.json({ disqualified: body.disqualified });
});
