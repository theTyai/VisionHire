import { z } from 'zod';

// Every setting the backend needs, read once from environment variables (the .env file).
// If something is missing or wrong, the server refuses to start and says which one.
const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().min(1),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SAME_SITE: z.enum(['lax', 'none']).optional(),
  ALLOW_SELF_REGISTRATION: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  JUDGE_TOKEN: z.string().min(16, 'JUDGE_TOKEN must be at least 16 characters'),
  SAVE_GRACE_SECONDS: z.coerce.number().min(0).max(30).default(3),
  SESSION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  // Where webcam photos and screenshots are kept. Back this folder up with the database.
  UPLOAD_DIR: z.string().default('uploads'),
  // Photos are deleted this many days after an exam closes.
  SNAPSHOT_KEEP_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  // Optional: email students their sign-in details. Example: smtps://user:app-password@smtp.gmail.com:465
  SMTP_URL: z.string().default(''),
  SMTP_FROM: z.string().default('Vision Club <no-reply@visionclub.local>'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Settings problem in .env:');
  for (const issue of parsed.error.issues) console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}

export const config = parsed.data;
export const isProduction = config.NODE_ENV === 'production';

export const normalizeOrigin = (value) => value.trim().replace(/\/+$/, '');
const originList = config.WEB_ORIGIN.split(',').map(normalizeOrigin).filter(Boolean);
export const allowedOrigins = new Set(originList);
export const primaryWebOrigin = originList[0] ?? 'http://localhost:5173';
