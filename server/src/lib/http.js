import { z } from 'zod';

// One way to report problems. `code` is for the website's code, `message` is safe to show people.
export class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const badRequest = (message, code = 'BAD_REQUEST') => new HttpError(400, code, message);
export const notFound = (what = 'That') => new HttpError(404, 'NOT_FOUND', `${what} was not found.`);
export const forbidden = (message = 'You are not allowed to do that.') => new HttpError(403, 'FORBIDDEN', message);
export const conflict = (code, message, extra) => new HttpError(409, code, message, extra);

// Check the request body against a Zod schema. Unknown fields are rejected.
export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    const fields = {};
    for (const issue of result.error.issues) fields[issue.path.join('.') || '_'] = issue.message;
    throw new HttpError(400, 'VALIDATION_FAILED', 'Some fields need fixing.', { fields });
  }
  return result.data;
}

export const uuidParam = z.string().uuid();
export function idParam(req, name = 'id') {
  const value = req.params[name];
  if (!uuidParam.safeParse(value).success) throw notFound();
  return value;
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.extra } });
    return;
  }
  // Body too large or invalid JSON, from express.json()
  const e = err;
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
