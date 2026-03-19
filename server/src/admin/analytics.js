// Analytics for one exam: how scores spread, and how each question behaved.
// Everything is worked out from the stored answers when the page is opened; nothing extra is kept.
import { Router } from 'express';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { answers, attempts, options, questions, sections, submissions, users } from '../db/schema.js';
import { idParam } from '../lib/http.js';
import { toNum } from '../lib/util.js';
import { getAssessment } from './assessments.js';

export const adminAnalyticsRouter = Router();

const round1 = (n) => Math.round(n * 10) / 10;
export function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Ten buckets: 0–9 %, 10–19 %, … 90–100 %. */
export function histogram(percents) {
  const buckets = Array.from({ length: 10 }, (_, i) => ({ from: i * 10, to: i === 9 ? 100 : i * 10 + 9, count: 0 }));
  for (const p of percents) buckets[Math.min(9, Math.max(0, Math.floor(p / 10)))].count++;
  return buckets;
}

adminAnalyticsRouter.get('/assessments/:id/analytics', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const ts = await db
    .select({
      id: attempts.id,
      paper: attempts.paper,
      score: attempts.score,
      times: attempts.questionTimes,
      name: users.name,
      scholarNo: users.scholarNo,
      disqualified: attempts.disqualified,
    })
    .from(attempts)
    .innerJoin(users, eq(users.id, attempts.userId))
    .where(and(eq(attempts.assessmentId, a.id), isNotNull(attempts.submittedAt)));
  const qs = await db.select().from(questions).where(eq(questions.assessmentId, a.id)).orderBy(asc(questions.position));
  const secs = await db.select().from(sections).where(eq(sections.assessmentId, a.id)).orderBy(asc(sections.position));
  const ids = ts.map((t) => t.id);
  const ans = ids.length ? await db.select().from(answers).where(inArray(answers.attemptId, ids)) : [];
  const best = ids.length
    ? await db
        .select({
          attemptId: submissions.attemptId,
          questionId: submissions.questionId,
          marks: sql`max(${submissions.marks})`,
        })
        .from(submissions)
        .where(and(inArray(submissions.attemptId, ids), eq(submissions.sampleOnly, false)))
        .groupBy(submissions.attemptId, submissions.questionId)
    : [];
  const opts = qs.length
    ? await db
        .select()
        .from(options)
        .where(
          inArray(
            options.questionId,
            qs.map((q) => q.id),
          ),
        )
        .orderBy(asc(options.position))
    : [];

  const qMarks = new Map(qs.map((q) => [q.id, toNum(q.marks)]));
  const ansBy = new Map(ans.map((x) => [`${x.attemptId}:${x.questionId}`, x]));
  const bestBy = new Map(best.map((x) => [`${x.attemptId}:${x.questionId}`, toNum(x.marks)]));
  /** Marks this attempt got on this question, or null if it was left blank. */
  const got = (attemptId, q) => {
    const key = `${attemptId}:${q.id}`;
    if (q.type === 'CODING') return bestBy.has(key) ? bestBy.get(key) : null;
    const x = ansBy.get(key);
    const blank = !x || (!x.selectedOptions?.length && !(x.textAnswer ?? '').trim());
    return blank ? null : toNum(x.marksAwarded);
  };

  const percents = ts.map((t) => {
    const total = t.paper.reduce((s, p) => s + (qMarks.get(p.questionId) ?? 0), 0);
    return total ? (toNum(t.score) / total) * 100 : 0;
  });
  const scores = ts.map((t) => toNum(t.score));

  const perQuestion = qs.map((q, i) => {
    const shown = ts.filter((t) => t.paper.some((p) => p.questionId === q.id));
    const marks = shown.map((t) => got(t.id, q));
    const answered = marks.filter((m) => m !== null);
    const full = answered.filter((m) => m >= toNum(q.marks) - 1e-9).length;
    const timeList = shown.map((t) => t.times[q.id] ?? 0).filter((s) => s > 0);
    const qo = opts.filter((o) => o.questionId === q.id);
    return {
      n: i + 1,
      id: q.id,
      title: q.title,
      type: q.type,
      difficulty: q.difficulty,
      topic: q.topic,
      marks: toNum(q.marks),
      section: secs.find((s) => s.id === q.sectionId)?.title ?? null,
      shownTo: shown.length,
      answered: answered.length,
      correctPercent: shown.length ? round1((full / shown.length) * 100) : null,
      skipPercent: shown.length ? round1(((shown.length - answered.length) / shown.length) * 100) : null,
      avgMarks: shown.length ? round1(answered.reduce((s, m) => s + m, 0) / shown.length) : null,
      avgSeconds: timeList.length ? Math.round(timeList.reduce((s, x) => s + x, 0) / timeList.length) : null,
      options: qo.map((o) => ({
        bodyMd: o.bodyMd.slice(0, 120),
        isCorrect: o.isCorrect,
        picked: shown.filter((t) => ansBy.get(`${t.id}:${q.id}`)?.selectedOptions?.includes(o.id)).length,
      })),
    };
  });

  // Toppers of each section (or of the whole exam when there are no sections).
  const groups = secs.length
    ? secs.map((s) => ({ title: s.title, qids: qs.filter((q) => q.sectionId === s.id).map((q) => q.id) }))
    : [{ title: 'Whole exam', qids: qs.map((q) => q.id) }];
  const toppers = groups.map((g) => ({
    title: g.title,
    top: ts
      .filter((t) => !t.disqualified)
      .map((t) => ({
        name: t.name,
        scholarNo: t.scholarNo,
        marks: round1(
          g.qids.reduce(
            (s, qid) =>
              s +
              (got(
                t.id,
                qs.find((q) => q.id === qid),
              ) ?? 0),
            0,
          ),
        ),
      }))
      .sort((x, y) => y.marks - x.marks)
      .slice(0, 5),
  }));

  res.json({
    summary: {
      submitted: ts.length,
      average: round1(scores.reduce((s, x) => s + x, 0) / (scores.length || 1)),
      median: round1(median(scores)),
      highest: scores.length ? Math.max(...scores) : 0,
      lowest: scores.length ? Math.min(...scores) : 0,
      passed: a.passingMarks == null ? null : scores.filter((s) => s >= toNum(a.passingMarks)).length,
    },
    histogram: histogram(percents),
    questions: perQuestion,
    toppers,
  });
});
