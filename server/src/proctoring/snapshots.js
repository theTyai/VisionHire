// Webcam photos and screenshots. The browser sends a small JPEG; we check it really is a JPEG,
// store it as a file (not in the database, which stays small), and keep a row pointing at it.
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { assessments, attempts, snapshots } from '../db/schema.js';
import { HttpError, conflict, idParam, notFound, parse } from '../lib/http.js';
import { limitPerUser } from '../lib/rate-limit.js';
import { settingsOf } from './rules.js';

export const uploadRoot = () => path.resolve(config.UPLOAD_DIR);
const MAX_BYTES = 400 * 1024;

const body = z
  .object({
    device: z.number().int().positive(),
    kind: z.enum(['WEBCAM', 'SCREEN']),
    image: z.string().max(Math.ceil((MAX_BYTES * 4) / 3) + 100),
    faces: z.number().int().min(0).max(20).nullable().optional(),
  })
  .strict();

export const snapshotRouter = Router();

snapshotRouter.post('/:id/snapshots', limitPerUser(12, 60_000, 'snapshot'), async (req, res) => {
  const attemptId = idParam(req);
  const b = parse(body, req.body);
  const [row] = await db
    .select({ t: attempts, proctoring: assessments.proctoring })
    .from(attempts)
    .innerJoin(assessments, eq(assessments.id, attempts.assessmentId))
    .where(and(eq(attempts.id, attemptId), eq(attempts.userId, req.user.id)));
  if (!row) throw notFound('That attempt');
  if (row.t.submittedAt) throw conflict('ATTEMPT_CLOSED', 'This exam is already submitted.');
  if (row.t.deviceNo !== b.device) throw conflict('SESSION_REPLACED', 'This exam was opened on another device or tab.');
  const s = settingsOf(row.proctoring);
  if ((b.kind === 'WEBCAM' && !s.webcam) || (b.kind === 'SCREEN' && !s.screenShare))
    throw new HttpError(400, 'NOT_ENABLED', 'This exam does not take these pictures.');

  const data = Buffer.from(b.image.replace(/^data:image\/jpeg;base64,/, ''), 'base64');
  // A JPEG always starts with FF D8 FF. Anything else is refused, so nothing but pictures lands on disk.
  if (data.length < 100 || data.length > MAX_BYTES || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) {
    throw new HttpError(400, 'BAD_IMAGE', 'That is not a small JPEG picture.');
  }
  const dir = path.join(uploadRoot(), attemptId);
  await mkdir(dir, { recursive: true });
  const id = randomUUID();
  const file = `${id}.jpg`;
  await writeFile(path.join(dir, file), data);
  await db.insert(snapshots).values({ id, attemptId, kind: b.kind, path: `${attemptId}/${file}`, bytes: data.length, faces: b.faces ?? null });
  res.status(201).json({ id });
});

/** Admins only (mounted under /api/admin). Sends the picture itself. */
export const adminSnapshotRouter = Router();
adminSnapshotRouter.get('/snapshots/:id', async (req, res) => {
  const [s] = await db
    .select()
    .from(snapshots)
    .where(eq(snapshots.id, idParam(req)));
  if (!s) throw notFound('That picture');
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.sendFile(path.join(uploadRoot(), s.path));
});

export async function snapshotsFor(attemptId) {
  const rows = await db.select().from(snapshots).where(eq(snapshots.attemptId, attemptId)).orderBy(snapshots.takenAt);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    takenAt: r.takenAt,
    url: `/api/admin/snapshots/${r.id}`,
    flags: r.faces == null || r.kind === 'SCREEN' ? [] : r.faces === 0 ? ['no face'] : r.faces > 1 ? [`${r.faces} faces`] : [],
  }));
}

/** Deletes pictures of exams that closed more than SNAPSHOT_KEEP_DAYS ago. Runs every hour. */
export async function deleteOldSnapshots() {
  const old = await db
    .select({ id: snapshots.id, path: snapshots.path })
    .from(snapshots)
    .innerJoin(attempts, eq(attempts.id, snapshots.attemptId))
    .innerJoin(assessments, eq(assessments.id, attempts.assessmentId))
    .where(lt(assessments.endsAt, sql`now() - make_interval(days => ${config.SNAPSHOT_KEEP_DAYS})`))
    .limit(5000);
  for (const s of old) await rm(path.join(uploadRoot(), s.path), { force: true });
  if (old.length)
    await db.delete(snapshots).where(
      inArray(
        snapshots.id,
        old.map((s) => s.id),
      ),
    );
  return old.length;
}

export function startSnapshotCleaner() {
  const run = () => deleteOldSnapshots().catch((err) => console.error('Deleting old pictures failed:', err));
  const t = setInterval(run, 3600_000);
  run();
  return () => clearInterval(t);
}
