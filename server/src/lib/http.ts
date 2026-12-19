import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

// One way to report problems. `code` is for the website's code, `message` is safe to show people.
export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

export const badRequest = (message: string, code = 'BAD_REQUEST') => new HttpError(400, code, message);
export const notFound = (what = 'That') => new HttpError(404, 'NOT_FOUND', `${what} was not found.`);
export const forbidden = (message = 'You are not allowed to do that.') => new HttpError(403, 'FORBIDDEN', message);
export const conflict = (code: string, message: string, extra?: Record<string, unknown>) =>
  new HttpError(409, code, message, extra);

// Check the request body against a Zod schema. Unknown fields are rejected.
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) fields[issue.path.join('.') || '_'] = issue.message;
    throw new HttpError(400, 'VALIDATION_FAILED', 'Some fields need fixing.', { fields });
  }
  return result.data;
}

export const uuidParam = z.string().uuid();
export function idParam(req: Request, name = 'id'): string {
  const value = req.params[name];
  if (!uuidParam.safeParse(value).success) throw notFound();
  return value as string;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.extra } });
    return;
  }
  // Body too large or invalid JSON, from express.json()
  const e = err as { type?: string; status?: number };
  if (e?.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'TOO_LARGE', message: 'That is too large to send.' } });
    return;
  }
  if (e?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'BAD_JSON', message: 'The request was not valid JSON.' } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on our side. Please try again.' } });
}
