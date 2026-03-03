// Stores integrity events and keeps the counters on the attempt up to date.
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { assessments, attempts, integrityEvents } from '../db/schema.js';
import { finalizeAttempt } from '../attempts/finalize.js';
import { EVENT_WEIGHTS, judgeCounters, settingsOf, type EventType } from './rules.js';

export type IncomingEvent = { type: EventType; at?: Date; questionId?: string | null; detail?: Record<string, unknown> };

/**
 * Saves a batch of events for one attempt, updates its counters, then applies the exam's rules.
 * Returns what the student should see: a warning, or that the exam was submitted.
 */
export async function recordEvents(attemptId: string, events: IncomingEvent[]) {
  const [row] = await db.select({ t: attempts, proctoring: assessments.proctoring })
    .from(attempts).innerJoin(assessments, eq(assessments.id, attempts.assessmentId))
    .where(eq(attempts.id, attemptId));
  if (!row) return null;
  const s = settingsOf(row.proctoring);
  if (row.t.submittedAt || !events.length) {
    return { warning: null, submitted: !!row.t.submittedAt, counters: counters(row.t) };
  }

  let tab = 0; let away = 0; let fs = 0; let pastes = 0; let score = 0;
  for (const e of events) {
    score += EVENT_WEIGHTS[e.type] ?? 0;
    if (e.type === 'LEFT_WINDOW') tab++;
    if (e.type === 'RETURNED') away += Math.max(0, Math.min(Number(e.detail?.awayMs ?? 0) || 0, 3_600_000));
    if (e.type === 'FULLSCREEN_EXIT') fs++;
    if (e.type === 'PASTE' || e.type === 'PASTE_BLOCKED') pastes++;
  }
  const updated = await db.transaction(async (tx) => {
    await tx.insert(integrityEvents).values(events.map((e) => ({
      attemptId, type: e.type, questionId: e.questionId ?? null, detail: e.detail ?? {}, clientAt: e.at ?? null,
    })));
    const [u] = await tx.update(attempts).set({
      tabSwitches: sql`${attempts.tabSwitches} + ${tab}`,
      awayMs: sql`${attempts.awayMs} + ${away}`,
      fullscreenExits: sql`${attempts.fullscreenExits} + ${fs}`,
      pastes: sql`${attempts.pastes} + ${pastes}`,
      integrityScore: sql`${attempts.integrityScore} + ${score}`,
    }).where(eq(attempts.id, attemptId)).returning();
    return u;
  });

  const c = counters(updated);
  const verdict = judgeCounters(s, c, new Set(events.map((e) => e.type)));
  if (verdict.submit) {
    const closed = await finalizeAttempt(attemptId, 'VIOLATIONS');
    if (closed) {
      await db.insert(integrityEvents).values({ attemptId, type: 'AUTO_SUBMITTED', detail: { why: verdict.submit } });
    }
    return { warning: verdict.submit, submitted: true, counters: c };
  }
  return { warning: verdict.warning, submitted: false, counters: c };
}

/** An event only the server can notice (a new IP address, a second device). */
export async function serverEvent(attemptId: string, type: EventType, detail: Record<string, unknown> = {}) {
  await db.transaction(async (tx) => {
    await tx.insert(integrityEvents).values({ attemptId, type, detail });
    await tx.update(attempts).set({ integrityScore: sql`${attempts.integrityScore} + ${EVENT_WEIGHTS[type]}` })
      .where(eq(attempts.id, attemptId));
  });
}

const counters = (t: typeof attempts.$inferSelect) => ({ tabSwitches: t.tabSwitches, awayMs: t.awayMs, fullscreenExits: t.fullscreenExits });

/** Checks the student's internet address on each check-in and records a change once. */
export async function noteIp(t: typeof attempts.$inferSelect, ip: string | undefined) {
  if (!ip || t.submittedAt) return;
  if (!t.ip) {
    await db.update(attempts).set({ ip }).where(eq(attempts.id, t.id));
  } else if (t.ip !== ip) {
    await db.update(attempts).set({ ip }).where(eq(attempts.id, t.id));
    await serverEvent(t.id, 'IP_CHANGE', { from: t.ip, to: ip });
  }
}
