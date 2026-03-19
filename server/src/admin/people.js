// Admin: student accounts, CSV import, password resets, and who is registered for which exam.
import { Router } from 'express';
import { and, asc, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import { db } from '../db/client.js';
import { adminLog, attempts, registrations, sessions, users } from '../db/schema.js';
import { logAdmin } from '../lib/audit.js';
import { badRequest, conflict, idParam, notFound, parse } from '../lib/http.js';
import { makePassword } from '../lib/util.js';
import { hashPassword } from '../auth/password.js';
import { passwordRule } from '../auth/routes.js';
import { getAssessment } from './assessments.js';
import { loginEmail, mailEnabled, sendInBackground } from '../lib/mail.js';

/** Emails sign-in details if the admin asked and email is set up. Returns how many were queued. */
function emailLogins(adminId, people) {
  if (!mailEnabled() || !people.length) return 0;
  sendInBackground(
    people.map((p) => ({ to: p.email, ...loginEmail(p.name, p.email, p.password) })),
    (sent, failed) => {
      void logAdmin(adminId, 'users.email', null, { sent, failed });
    },
  );
  return people.length;
}

export const adminPeopleRouter = Router();

adminPeopleRouter.get('/mail', (_req, res) => {
  res.json({ enabled: mailEnabled() });
});

const personRow = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().email(),
  scholarNo: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{4,20}$/)
    .optional()
    .or(z.literal('').transform(() => undefined)),
});

const userView = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  scholarNo: u.scholarNo,
  role: u.role,
  disabled: u.disabled,
  mustChangePassword: u.mustChangePassword,
  createdAt: u.createdAt,
});

adminPeopleRouter.get('/users', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const role = req.query.role === 'ADMIN' || req.query.role === 'PARTICIPANT' ? req.query.role : null;
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  const rows = await db
    .select()
    .from(users)
    .where(
      and(
        q ? or(ilike(users.name, like), ilike(users.email, like), ilike(users.scholarNo, like)) : undefined,
        role ? eq(users.role, role) : undefined,
      ),
    )
    .orderBy(asc(users.name))
    .limit(500);
  res.json({ users: rows.map(userView) });
});

/**
 * Creates accounts in bulk. Each new student gets a generated password, shown once here
 * so the admin can hand it out. Existing emails are left alone (and reported as existing).
 */
async function importPeople(rows, adminId) {
  const created = [];
  const existing = [];
  for (const r of rows) {
    const password = makePassword();
    const [u] = await db
      .insert(users)
      .values({
        name: r.name,
        email: r.email,
        scholarNo: r.scholarNo ?? null,
        passwordHash: await hashPassword(password),
        mustChangePassword: true,
      })
      .onConflictDoNothing()
      .returning();
    if (u) created.push({ name: u.name, email: u.email, scholarNo: u.scholarNo, password });
    else existing.push(r.email);
  }
  await logAdmin(adminId, 'users.import', null, { created: created.length, existing: existing.length });
  return { created, existing };
}

function readPeopleCsv(csv) {
  let raw;
  try {
    raw = parseCsv(csv, {
      columns: (h) => h.map((x) => x.trim().toLowerCase().replace(/[\s_]/g, '')),
      skip_empty_lines: true,
      trim: true,
      bom: true,
    });
  } catch (err) {
    throw badRequest(`The file could not be read as CSV: ${err.message}`);
  }
  const rows = [];
  const errors = [];
  raw.forEach((r, i) => {
    const p = personRow.safeParse({ name: r.name, email: r.email, scholarNo: r.scholarno ?? r.scholarnumber ?? r.rollno ?? '' });
    if (p.success) rows.push(p.data);
    else errors.push({ row: i + 2, message: p.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') });
  });
  const seen = new Set();
  rows.forEach((r, i) => {
    if (seen.has(r.email)) errors.push({ row: i + 2, message: `${r.email} appears twice` });
    seen.add(r.email);
  });
  if (errors.length) throw Object.assign(badRequest('Some rows need fixing. Nothing was imported.'), { extra: { errors } });
  if (rows.length > 2000) throw badRequest('Import at most 2,000 people at a time.');
  return rows;
}

adminPeopleRouter.post('/users', async (req, res) => {
  const body = parse(
    personRow.extend({ role: z.enum(['ADMIN', 'PARTICIPANT']).default('PARTICIPANT'), sendEmail: z.boolean().default(false) }).strict(),
    req.body,
  );
  const password = makePassword();
  const [u] = await db
    .insert(users)
    .values({
      name: body.name,
      email: body.email,
      scholarNo: body.scholarNo ?? null,
      role: body.role,
      passwordHash: await hashPassword(password),
      mustChangePassword: true,
    })
    .onConflictDoNothing()
    .returning();
  if (!u) throw conflict('EMAIL_TAKEN', 'That email or scholar number already has an account.');
  await logAdmin(req.user.id, 'user.create', u.id, { role: u.role });
  const emailed = body.sendEmail ? emailLogins(req.user.id, [{ name: u.name, email: u.email, password }]) : 0;
  res.status(201).json({ user: userView(u), password, emailed });
});

adminPeopleRouter.post('/users/import', async (req, res) => {
  const { csv, sendEmail } = parse(z.object({ csv: z.string().max(2_000_000), sendEmail: z.boolean().default(false) }).strict(), req.body);
  const result = await importPeople(readPeopleCsv(csv), req.user.id);
  const emailed = sendEmail ? emailLogins(req.user.id, result.created) : 0;
  res.status(201).json({ ...result, emailed });
});

adminPeopleRouter.patch('/users/:id', async (req, res) => {
  const id = idParam(req);
  const body = parse(
    z
      .object({
        name: z.string().trim().min(2).max(100).optional(),
        disabled: z.boolean().optional(),
        role: z.enum(['ADMIN', 'PARTICIPANT']).optional(),
      })
      .strict(),
    req.body,
  );
  if (id === req.user.id && (body.disabled || body.role === 'PARTICIPANT')) {
    throw badRequest('You cannot switch off or demote your own account.');
  }
  const [u] = await db.update(users).set(body).where(eq(users.id, id)).returning();
  if (!u) throw notFound('That person');
  if (body.disabled) await db.delete(sessions).where(eq(sessions.userId, id)); // sign them out everywhere
  await logAdmin(req.user.id, 'user.update', id, body);
  res.json({ user: userView(u) });
});

/** An admin resets passwords (and can email the new one, if email is set up). The student must change it after signing in. */
adminPeopleRouter.post('/users/:id/reset-password', async (req, res) => {
  const id = idParam(req);
  const body = parse(z.object({ password: passwordRule.optional(), sendEmail: z.boolean().default(false) }).strict(), req.body ?? {});
  const password = body.password ?? makePassword();
  const [u] = await db
    .update(users)
    .set({ passwordHash: await hashPassword(password), mustChangePassword: true })
    .where(eq(users.id, id))
    .returning({ id: users.id, name: users.name, email: users.email });
  if (!u) throw notFound('That person');
  await db.delete(sessions).where(eq(sessions.userId, id));
  await logAdmin(req.user.id, 'user.reset_password', id);
  const emailed = body.sendEmail ? emailLogins(req.user.id, [{ name: u.name, email: u.email, password }]) : 0;
  res.json({ password, emailed });
});

// ---------- Registrations for one exam ----------

adminPeopleRouter.get('/assessments/:id/registrations', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const rows = await db
    .select({ u: users, registeredAt: registrations.createdAt, attemptId: attempts.id, submittedAt: attempts.submittedAt })
    .from(registrations)
    .innerJoin(users, eq(users.id, registrations.userId))
    .leftJoin(attempts, and(eq(attempts.assessmentId, a.id), eq(attempts.userId, users.id)))
    .where(eq(registrations.assessmentId, a.id))
    .orderBy(asc(users.name));
  res.json({
    registrations: rows.map((r) => ({ ...userView(r.u), registeredAt: r.registeredAt, started: !!r.attemptId, submitted: !!r.submittedAt })),
  });
});

/** Registers people by email; with a CSV, creates any missing accounts first. */
adminPeopleRouter.post('/assessments/:id/registrations', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const body = parse(
    z
      .object({
        emails: z.array(z.string().trim().toLowerCase().email()).max(2000).optional(),
        csv: z.string().max(2_000_000).optional(),
      })
      .strict(),
    req.body,
  );
  let created = [];
  let emails = body.emails ?? [];
  if (body.csv) {
    const rows = readPeopleCsv(body.csv);
    created = (await importPeople(rows, req.user.id)).created;
    emails = [...emails, ...rows.map((r) => r.email)];
  }
  if (!emails.length) throw badRequest('Add at least one email.');
  const found = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, emails));
  const missing = emails.filter((e) => !found.some((f) => f.email.toLowerCase() === e));
  if (found.length) {
    await db
      .insert(registrations)
      .values(found.map((f) => ({ assessmentId: a.id, userId: f.id })))
      .onConflictDoNothing();
  }
  await logAdmin(req.user.id, 'registrations.add', a.id, { count: found.length });
  res.status(201).json({ registered: found.length, missing, created });
});

adminPeopleRouter.delete('/assessments/:id/registrations/:userId', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const userId = idParam(req, 'userId');
  const [t] = await db
    .select({ id: attempts.id })
    .from(attempts)
    .where(and(eq(attempts.assessmentId, a.id), eq(attempts.userId, userId)));
  if (t) throw conflict('HAS_ATTEMPT', 'This student has already started the exam.');
  await db.delete(registrations).where(and(eq(registrations.assessmentId, a.id), eq(registrations.userId, userId)));
  await logAdmin(req.user.id, 'registrations.remove', a.id, { userId });
  res.status(204).end();
});

adminPeopleRouter.get('/log', async (_req, res) => {
  const rows = await db
    .select({ l: adminLog, adminName: users.name })
    .from(adminLog)
    .leftJoin(users, eq(users.id, adminLog.adminId))
    .orderBy(desc(adminLog.id))
    .limit(300);
  res.json({ log: rows.map((r) => ({ ...r.l, adminName: r.adminName })) });
});
