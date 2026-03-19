// Talking during an exam: admins post announcements to everyone; students report problems
// ("question 4 has no right option") and admins reply. No live connection is needed: the exam
// screen already checks in every 15 seconds, and announcements ride along with that check.
import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { announcements, attempts, issues, questions, users } from '../db/schema.js';
import { logAdmin } from '../lib/audit.js';
import { idParam, notFound, parse } from '../lib/http.js';
import { limitPerUser } from '../lib/rate-limit.js';

export async function announcementsFor(assessmentId) {
  return db
    .select({ id: announcements.id, body: announcements.body, createdAt: announcements.createdAt })
    .from(announcements)
    .where(eq(announcements.assessmentId, assessmentId))
    .orderBy(asc(announcements.createdAt))
    .limit(50);
}

const numId = (req) => {
  const n = Number(req.params.issueId ?? req.params.announcementId);
  if (!Number.isInteger(n) || n < 1) throw notFound('That item');
  return n;
};

// ---------- Admin ----------
export const adminAnnouncementsRouter = Router();

adminAnnouncementsRouter.get('/assessments/:id/announcements', async (req, res) => {
  res.json({ announcements: await announcementsFor(idParam(req)) });
});

adminAnnouncementsRouter.post('/assessments/:id/announcements', async (req, res) => {
  const assessmentId = idParam(req);
  const { body } = parse(z.object({ body: z.string().trim().min(1, 'Write the announcement.').max(1000) }).strict(), req.body);
  const [row] = await db.insert(announcements).values({ assessmentId, body }).returning();
  await logAdmin(req.user.id, 'announcement.create', assessmentId, { body });
  res.status(201).json({ announcement: row });
});

adminAnnouncementsRouter.delete('/announcements/:announcementId', async (req, res) => {
  await db.delete(announcements).where(eq(announcements.id, numId(req)));
  res.status(204).end();
});

adminAnnouncementsRouter.get('/assessments/:id/issues', async (req, res) => {
  const rows = await db
    .select({
      id: issues.id,
      body: issues.body,
      reply: issues.reply,
      resolved: issues.resolved,
      createdAt: issues.createdAt,
      attemptId: issues.attemptId,
      name: users.name,
      scholarNo: users.scholarNo,
      questionTitle: questions.title,
    })
    .from(issues)
    .innerJoin(attempts, eq(attempts.id, issues.attemptId))
    .innerJoin(users, eq(users.id, attempts.userId))
    .leftJoin(questions, eq(questions.id, issues.questionId))
    .where(eq(attempts.assessmentId, idParam(req)))
    .orderBy(asc(issues.resolved), desc(issues.createdAt));
  res.json({ issues: rows });
});

adminAnnouncementsRouter.post('/issues/:issueId', async (req, res) => {
  const body = parse(z.object({ reply: z.string().trim().max(1000).optional(), resolved: z.boolean().optional() }).strict(), req.body);
  const [row] = await db
    .update(issues)
    .set(body)
    .where(eq(issues.id, numId(req)))
    .returning();
  if (!row) throw notFound('That report');
  res.json({ issue: row });
});

// ---------- Student ----------
export const issuesRouter = Router();

async function ownAttemptId(attemptId, userId) {
  const [t] = await db
    .select({ id: attempts.id, paper: attempts.paper })
    .from(attempts)
    .where(and(eq(attempts.id, attemptId), eq(attempts.userId, userId)));
  if (!t) throw notFound('That attempt');
  return t;
}

issuesRouter.get('/:id/issues', async (req, res) => {
  const t = await ownAttemptId(idParam(req), req.user.id);
  const rows = await db.select().from(issues).where(eq(issues.attemptId, t.id)).orderBy(desc(issues.createdAt));
  res.json({ issues: rows.map(({ attemptId: _a, ...r }) => r) });
});

issuesRouter.post('/:id/issues', limitPerUser(10, 10 * 60_000, 'issues'), async (req, res) => {
  const t = await ownAttemptId(idParam(req), req.user.id);
  const body = parse(
    z
      .object({
        questionId: z.string().uuid().nullable().default(null),
        body: z.string().trim().min(5, 'Describe the problem in a few words.').max(1000),
      })
      .strict(),
    req.body,
  );
  const questionId = body.questionId && t.paper.some((p) => p.questionId === body.questionId) ? body.questionId : null;
  const [row] = await db.insert(issues).values({ attemptId: t.id, questionId, body: body.body }).returning({ id: issues.id });
  res.status(201).json({ id: row.id });
});
