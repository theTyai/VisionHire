import { createHash, randomBytes } from 'node:crypto';

import { and, eq, gt } from 'drizzle-orm';
import { allowedOrigins, config, isProduction, normalizeOrigin } from '../config.js';
import { db } from '../db/client.js';
import { sessions, users } from '../db/schema.js';
import { HttpError } from '../lib/http.js';

// How signing in works, in short:
// 1. On sign-in we create a long random token and give it to the browser in a cookie.
// 2. We store only a hash (a fingerprint) of the token, so a stolen database copy cannot be used to sign in.
// 3. On every request we hash the cookie again and look it up.
// The cookie is HttpOnly, so JavaScript on the page (and any injected script) cannot read it.

export const COOKIE = 'vc_session';

const hash = (token) => createHash('sha256').update(token).digest();

function cookieOptions(req) {
  const origin = req?.headers?.origin ? normalizeOrigin(req.headers.origin) : '';
  const proto = req?.headers?.['x-forwarded-proto']?.split(',')[0]?.trim() || req?.protocol;
  const host = req?.get?.('host');
  const selfOrigin = host && proto ? `${proto}://${host}` : '';
  const crossOrigin = Boolean(origin && allowedOrigins.has(origin) && origin !== selfOrigin);
  const https = isProduction || proto === 'https';
  const sameSite = config.COOKIE_SAME_SITE ?? (crossOrigin && https ? 'none' : 'lax');
  return {
    httpOnly: true,
    sameSite,
    secure: sameSite === 'none' ? true : isProduction,
    path: '/',
  };
}

export async function createSession(res, userId, req = null) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + config.SESSION_DAYS * 86_400_000);
  await db.insert(sessions).values({ tokenHash: hash(token), userId, expiresAt });
  res.cookie(COOKIE, token, {
    ...cookieOptions(req),
    expires: expiresAt,
  });
}

export async function destroySession(req, res) {
  const token = req.cookies?.[COOKIE];
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, hash(token)));
  res.clearCookie(COOKIE, cookieOptions(req));
}

/** Reads the cookie and puts the signed-in user on req.user (or leaves it empty). */
export async function loadUser(req, _res, next) {
  const token = req.cookies?.[COOKIE];
  if (typeof token !== 'string' || token.length > 100) return next();
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      scholarNo: users.scholarNo,
      mustChangePassword: users.mustChangePassword,
      disabled: users.disabled,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hash(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (row && !row.disabled) {
    const { disabled: _d, ...user } = row;
    req.user = user;
  }
  next();
}

export function requireUser(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'NOT_AUTHENTICATED', 'Please sign in.'));
  next();
}

export function requireAdmin(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'NOT_AUTHENTICATED', 'Please sign in.'));
  if (req.user.role !== 'ADMIN') return next(new HttpError(403, 'FORBIDDEN', 'Admins only.'));
  next();
}
