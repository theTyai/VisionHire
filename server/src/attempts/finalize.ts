import { sql } from 'drizzle-orm';
import { db, pool } from '../db/client.js';
import { config } from '../config.js';
import { scoreAttempt } from './scoring.js';

export type SubmitReason = 'STUDENT' | 'TIME_UP' | 'ADMIN' | 'VIOLATIONS';

/**
 * Closes an attempt. Repeating it does nothing (the WHERE submitted_at IS NULL check).
 * The UPDATE takes a row lock, so it waits for any save that is holding the attempt "FOR SHARE".
 * That is what makes the moment time runs out clear: a save either finished first and counts,
 * or it runs after and is refused.
 */
export async function finalizeAttempt(attemptId: string, reason: SubmitReason): Promise<boolean> {
  const closed = await db.transaction(async (tx) => {
    const res = await tx.execute(sql`
      UPDATE attempts SET submitted_at = clock_timestamp(), submit_reason = ${reason}
      WHERE id = ${attemptId} AND submitted_at IS NULL RETURNING id`);
    if (!res.rowCount) return false;
    // Decision D4: code that was written but never submitted is submitted now.
    // Only where no final submission already has exactly this code.
    await tx.execute(sql`
      INSERT INTO submissions (request_id, attempt_id, question_id, sample_only, language, code)
      SELECT gen_random_uuid(), a.attempt_id, a.question_id, false, a.language, a.code
      FROM answers a JOIN questions q ON q.id = a.question_id AND q.type = 'CODING'
      WHERE a.attempt_id = ${attemptId} AND a.language IS NOT NULL AND length(btrim(coalesce(a.code, ''))) > 0
        AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.attempt_id = a.attempt_id
          AND s.question_id = a.question_id AND s.sample_only = false AND s.code = a.code)`);
    return true;
  });
  if (closed) await scoreAttempt(attemptId);
  return closed;
}

/**
 * Runs once a second inside the backend: closes every running attempt whose time is up.
 * The end time is in the database, so if the backend restarts, the next check catches up.
 */
export async function closeExpiredAttempts(): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM attempts
     WHERE submitted_at IS NULL AND ends_at + make_interval(secs => $1) <= clock_timestamp()
     ORDER BY ends_at LIMIT 200`,
    [config.SAVE_GRACE_SECONDS],
  );
  let n = 0;
  for (const r of rows) if (await finalizeAttempt(r.id, 'TIME_UP')) n++;
  return n;
}

export function startAutoSubmitter() {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return; // never run two checks at once
    busy = true;
    try {
      await closeExpiredAttempts();
    } catch (err) {
      console.error('Auto-submit check failed (will retry in a second):', err);
    } finally {
      busy = false;
    }
  }, 1000);
  return () => clearInterval(timer);
}
