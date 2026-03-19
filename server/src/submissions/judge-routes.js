// The judge's door. Only the judge program, holding JUDGE_TOKEN, can use these.
// The judge has no database password: it asks here for work and reports results here.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '../config.js';
import { db, pool } from '../db/client.js';
import { VERDICTS, attempts, questions, submissions } from '../db/schema.js';
import { HttpError, idParam, parse } from '../lib/http.js';
import { money, toNum } from '../lib/util.js';
import { testsFor } from '../questions/load.js';
import { codingMarks, scoreAttempt } from '../attempts/scoring.js';

export const judgeRouter = Router();
export const judgeStatus = { lastSeen: null, judges: new Map() };

const digest = (s) => createHash('sha256').update(s).digest();
function requireJudge(req, _res, next) {
  const given = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  // timingSafeEqual: comparing in constant time so the token cannot be guessed letter by letter.
  if (!given || !timingSafeEqual(digest(given), digest(config.JUDGE_TOKEN))) {
    return next(new HttpError(401, 'NOT_AUTHENTICATED', 'Judge token missing or wrong.'));
  }
  const name = String(req.headers['x-judge-name'] ?? 'judge').slice(0, 60);
  judgeStatus.lastSeen = new Date();
  judgeStatus.judges.set(name, judgeStatus.lastSeen);
  next();
}
judgeRouter.use(requireJudge);

const MAX_TRIES = 3;
const LEASE = '3 minutes';

/**
 * Hands out the oldest waiting submission ("Run" before "Submit", so quick checks stay quick).
 * FOR UPDATE SKIP LOCKED lets several judge workers ask at once without getting the same one.
 * If a judge dies mid-way, its lease runs out and the submission is handed out again (at most 3 tries).
 */
judgeRouter.post('/claim', async (_req, res) => {
  const claimId = randomUUID();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE submissions SET status = 'JUDGE_ERROR', judged_at = now(),
        details = '{"compileOutput":"The judge failed on this submission three times."}'
      WHERE status = 'RUNNING' AND claimed_until < now() AND tries >= $1`,
      [MAX_TRIES],
    );
    const { rows } = await client.query(
      `
      UPDATE submissions SET status = 'RUNNING', claim_id = $1, claimed_until = now() + interval '${LEASE}', tries = tries + 1
      WHERE id = (
        SELECT id FROM submissions
        WHERE status = 'QUEUED' OR (status = 'RUNNING' AND claimed_until < now())
        ORDER BY sample_only DESC, created_at
        LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, question_id, sample_only, language, code, custom_input`,
      [claimId],
    );
    await client.query('COMMIT');
    const s = rows[0];
    if (!s) return res.status(204).end();
    const [q] = await db.select().from(questions).where(eq(questions.id, s.question_id));
    const tests = (await testsFor([s.question_id])).get(s.question_id) ?? [];
    const chosen = s.sample_only ? tests.filter((t) => t.isSample) : tests;
    res.json({
      id: s.id,
      claimId,
      language: s.language,
      code: s.code,
      sampleOnly: s.sample_only,
      timeLimitMs: q.timeLimitMs,
      memoryLimitMb: q.memoryLimitMb,
      // "Run with my input" is one test with no expected output.
      tests:
        s.custom_input != null
          ? [{ input: s.custom_input, expected: null, sample: true }]
          : chosen.map((t) => ({ input: t.input, expected: t.expected, sample: t.isSample })),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
});

const resultBody = z
  .object({
    claimId: z.string().uuid(),
    compileOutput: z.string().max(20000).optional(),
    compileError: z.boolean().default(false),
    tests: z
      .array(
        z.object({
          verdict: z.enum(VERDICTS),
          timeMs: z.number().min(0).optional(),
          memoryKb: z.number().min(0).optional(),
          output: z.string().max(4000).optional(),
        }),
      )
      .max(200),
  })
  .strict();

/** Overall verdict: the first test that did not pass decides it, like most contest judges. */
export function overallVerdict(compileError, verdicts) {
  if (compileError) return 'COMPILATION_ERROR';
  return verdicts.find((v) => v !== 'ACCEPTED') ?? 'ACCEPTED';
}

judgeRouter.post('/result/:id', async (req, res) => {
  const id = idParam(req);
  const body = parse(resultBody, req.body);
  const [s] = await db
    .select()
    .from(submissions)
    .where(and(eq(submissions.id, id), eq(submissions.claimId, body.claimId)));
  if (!s || s.status !== 'RUNNING') return res.status(409).json({ error: { code: 'NOT_YOURS', message: 'This claim is no longer valid.' } });

  const [q] = await db.select().from(questions).where(eq(questions.id, s.questionId));
  const all = (await testsFor([s.questionId])).get(s.questionId) ?? [];
  const tests = s.customInput != null ? [{ isSample: true, weight: '0' }] : s.sampleOnly ? all.filter((t) => t.isSample) : all;
  if (!body.compileError && body.tests.length !== tests.length) {
    throw new HttpError(400, 'WRONG_COUNT', 'Result count does not match the tests.');
  }
  const verdicts = body.compileError ? tests.map(() => 'COMPILATION_ERROR') : body.tests.map((t) => t.verdict);
  const passedWeight = tests.reduce((sum, t, i) => sum + (verdicts[i] === 'ACCEPTED' ? toNum(t.weight) : 0), 0);
  const totalWeight = tests.reduce((sum, t) => sum + toNum(t.weight), 0);
  const passed = verdicts.filter((v) => v === 'ACCEPTED').length;

  const updated = await db
    .update(submissions)
    .set({
      status: overallVerdict(body.compileError, verdicts),
      passed,
      total: tests.length,
      judgedAt: new Date(),
      claimedUntil: null,
      marks: s.sampleOnly ? null : money(codingMarks(toNum(q.marks), passedWeight, totalWeight)),
      details: {
        compileOutput: body.compileOutput,
        tests: body.tests.map((t, i) => ({ ...t, sample: tests[i]?.isSample ?? false })),
      },
    })
    .where(and(eq(submissions.id, id), eq(submissions.claimId, body.claimId), eq(submissions.status, 'RUNNING')))
    .returning({ id: submissions.id });

  // If the exam is already over, its score changes with this verdict.
  if (updated.length && !s.sampleOnly) {
    const [t] = await db.select({ submittedAt: attempts.submittedAt }).from(attempts).where(eq(attempts.id, s.attemptId));
    if (t?.submittedAt) await scoreAttempt(s.attemptId);
  }
  res.status(204).end();
});

/** How many are waiting, for the admin dashboard. */
export async function queueStats() {
  const [r] = await db
    .select({
      queued: sql`count(*) FILTER (WHERE status = 'QUEUED')::int`,
      running: sql`count(*) FILTER (WHERE status = 'RUNNING')::int`,
    })
    .from(submissions)
    .where(sql`${submissions.status} IN ('QUEUED','RUNNING')`);
  return { ...r, judgeLastSeen: judgeStatus.lastSeen, judges: [...judgeStatus.judges].map(([name, seen]) => ({ name, seen })) };
}
