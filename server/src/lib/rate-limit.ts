import type { NextFunction, Request, Response } from 'express';
import { HttpError } from './http.js';

// A simple counter kept in memory: "at most N requests per window for each key".
// Keys are per signed-in account, not per network, because 300 students may share one campus IP.
// One backend process means one memory, so this is exact. (Several processes would need Redis.)
type Bucket = { count: number; resetAt: number };

export class Limiter {
  private buckets = new Map<string, Bucket>();
  constructor(private limit: number, private windowMs: number) {
    setInterval(() => this.sweep(), 60_000).unref();
  }

  /** Counts one hit. Returns seconds to wait if over the limit, otherwise 0. */
  hit(key: string): number {
    const now = Date.now();
    let b = this.buckets.get(key);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, b);
    }
    b.count++;
    return b.count > this.limit ? Math.ceil((b.resetAt - now) / 1000) : 0;
  }

  isBlocked(key: string): number {
    const b = this.buckets.get(key);
    if (!b || b.resetAt <= Date.now() || b.count < this.limit) return 0;
    return Math.ceil((b.resetAt - Date.now()) / 1000);
  }

  reset(key: string) {
    this.buckets.delete(key);
  }

  private sweep() {
    const now = Date.now();
    for (const [k, b] of this.buckets) if (b.resetAt <= now) this.buckets.delete(k);
  }
}

export function tooMany(retryAfter: number) {
  return new HttpError(429, 'RATE_LIMITED', `Too many requests. Please wait ${retryAfter} seconds.`, { retryAfter });
}

/** Express middleware: limit per signed-in user (or per IP before sign-in). */
export function limitPerUser(limit: number, windowMs: number, name: string) {
  const limiter = new Limiter(limit, windowMs);
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${name}:${req.user?.id ?? req.ip}`;
    const wait = limiter.hit(key);
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      return next(tooMany(wait));
    }
    next();
  };
}
