import { Router } from 'express';
import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { sessions, users } from '../db/schema.js';
import { HttpError, conflict, parse } from '../lib/http.js';
import { Limiter, limitPerUser, tooMany } from '../lib/rate-limit.js';
import { burnTime, checkPassword, hashPassword } from './password.js';
import { COOKIE, createSession, destroySession, requireUser } from './session.js';

export const authRouter = Router();

export const passwordRule = z.string().min(8, 'Use at least 8 characters.').max(128);
const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(200);

// 5 wrong passwords per account per 15 minutes, then wait. Counted per account, not per network.
const failures = new Limiter(5, 15 * 60_000);
// A generous per-network limit, high enough for a whole lab behind one address.
const loginBurst = limitPerUser(600, 60_000, 'login-ip');

const publicUser = (u) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  scholarNo: u.scholarNo,
  mustChangePassword: u.mustChangePassword,
});

authRouter.get('/config', (_req, res) => {
  res.json({ selfRegistration: config.ALLOW_SELF_REGISTRATION });
});

authRouter.post('/register', loginBurst, async (req, res) => {
  if (!config.ALLOW_SELF_REGISTRATION) {
    throw new HttpError(403, 'REGISTRATION_DISABLED', 'Accounts are created by Vision Club for this event. Ask an organiser.');
  }
  const body = parse(
    z
      .object({
        name: z.string().trim().min(2, 'Enter your full name.').max(100),
        email,
        scholarNo: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9-]{4,20}$/, 'Use 4 to 20 letters or digits.')
          .optional(),
        password: passwordRule,
      })
      .strict(),
    req.body,
  );

  const [user] = await db
    .insert(users)
    .values({
      name: body.name,
      email: body.email,
      scholarNo: body.scholarNo || null,
      passwordHash: await hashPassword(body.password),
    })
    .onConflictDoNothing()
    .returning();
  if (!user) {
    const [taken] = await db.select({ email: users.email }).from(users).where(eq(users.email, body.email));
    throw taken
      ? conflict('EMAIL_TAKEN', 'An account with this email already exists. Try signing in.')
      : conflict('SCHOLAR_TAKEN', 'This scholar number is already registered.');
  }
  await createSession(res, user.id, req);
  res.status(201).json({ user: publicUser(user) });
});

authRouter.post('/login', loginBurst, async (req, res) => {
  const body = parse(z.object({ email, password: z.string().min(1).max(128) }).strict(), req.body);
  const wait = failures.isBlocked(body.email);
  if (wait) throw tooMany(wait);

  const [user] = await db.select().from(users).where(eq(users.email, body.email));
  const ok = user ? await checkPassword(body.password, user.passwordHash) : await burnTime(body.password);
  if (!user || !ok) {
    failures.hit(body.email);
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'That email and password do not match.');
  }
  if (user.disabled) throw new HttpError(403, 'ACCOUNT_DISABLED', 'This account is switched off. Ask an organiser.');
  failures.reset(body.email);
  await createSession(res, user.id, req);
  res.json({ user: publicUser(user) });
});

authRouter.post('/logout', async (req, res) => {
  await destroySession(req, res);
  res.status(204).end();
});

authRouter.get('/me', requireUser, (req, res) => {
  res.json({ user: req.user });
});

authRouter.post('/change-password', requireUser, async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordRule }).strict(), req.body);
  const [user] = await db.select().from(users).where(eq(users.id, req.user.id));
  if (!(await checkPassword(body.currentPassword, user.passwordHash))) {
    throw new HttpError(400, 'INVALID_CREDENTIALS', 'Your current password is not right.');
  }
  await db
    .update(users)
    .set({ passwordHash: await hashPassword(body.newPassword), mustChangePassword: false })
    .where(eq(users.id, user.id));
  // Sign out every other browser, keep this one.
  const keep = (await import('node:crypto')).createHash('sha256').update(req.cookies[COOKIE]).digest();
  await db.delete(sessions).where(and(eq(sessions.userId, user.id), ne(sessions.tokenHash, keep)));
  res.status(204).end();
});
