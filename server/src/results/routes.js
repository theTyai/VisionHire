// Results: ranking, publishing, CSV export, rescoring, and re-running the judge.
import { Router } from 'express';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { answers, assessments, attempts, options, questions, submissions } from '../db/schema.js';
import { logAdmin } from '../lib/audit.js';
import { HttpError, idParam, parse } from '../lib/http.js';
import { toNum } from '../lib/util.js';
import { registeredAssessment } from '../assessments/routes.js';
import { scoreAssessment } from '../attempts/scoring.js';
import { getAssessment } from '../admin/assessments.js';

/**
 * The ranking. Highest score first; ties go to more coding problems fully solved,
 * then to whoever finished in less time. rank() gives equal ranks to exact ties.
 */
export async function ranking(assessmentId) {
  const { rows } = await db.execute(sql`
    SELECT rank() OVER (ORDER BY t.disqualified, t.score DESC NULLS LAST, t.solved_count DESC, t.submitted_at - t.started_at) :: int AS rank,
           u.id AS user_id, u.name, u.email, u.scholar_no, t.id AS attempt_id, t.score, t.solved_count,
           round(extract(epoch FROM (coalesce(t.submitted_at, now()) - t.started_at)) / 60, 1)::float AS minutes,
           t.submitted_at, t.submit_reason, t.tab_switches,
           t.integrity_score, t.disqualified, t.pastes, t.fullscreen_exits
    FROM attempts t JOIN users u ON u.id = t.user_id
    WHERE t.assessment_id = ${assessmentId} AND t.submitted_at IS NOT NULL
    ORDER BY rank, u.name`);
  // Raw queries return timestamps as text, so turn them back into dates.
  return rows.map((r) => ({ ...r, score: toNum(r.score), submitted_at: r.submitted_at ? new Date(r.submitted_at) : null }));
}

// ---------- Participant side ----------
export const resultsRouter = Router();

resultsRouter.get('/:id/result', async (req, res) => {
  const a = await registeredAssessment(idParam(req), req.user.id);
  // Practice mode: students see their own result as soon as they finish.
  if (!a.resultsPublished && !a.practice) throw new HttpError(403, 'RESULTS_NOT_PUBLISHED', 'Results are not published yet.');
  const [t] = await db
    .select()
    .from(attempts)
    .where(and(eq(attempts.assessmentId, a.id), eq(attempts.userId, req.user.id)));
  if (!t?.submittedAt) return res.json({ attempted: false });
  const qids = t.paper.map((p) => p.questionId);
  const qs = qids.length ? await db.select().from(questions).where(inArray(questions.id, qids)) : [];
  const opts = qids.length ? await db.select().from(options).where(inArray(options.questionId, qids)).orderBy(asc(options.position)) : [];
  const saved = await db.select().from(answers).where(eq(answers.attemptId, t.id));
  const best = await db
    .select({
      questionId: submissions.questionId,
      marks: sql`max(${submissions.marks})`,
      passed: sql`max(${submissions.passed})`,
      total: sql`max(${submissions.total})`,
    })
    .from(submissions)
    .where(and(eq(submissions.attemptId, t.id), eq(submissions.sampleOnly, false)))
    .groupBy(submissions.questionId);
  const rank = (await ranking(a.id)).find((r) => r.attempt_id === t.id);
  const totalMarks = qs.reduce((s, q) => s + toNum(q.marks), 0);
  res.json({
    attempted: true,
    title: a.title,
    score: toNum(t.score),
    totalMarks,
    rank: rank?.rank ?? null,
    outOf: (await ranking(a.id)).length,
    passed: a.passingMarks == null ? null : toNum(t.score) >= toNum(a.passingMarks),
    questions: t.paper.map((p, i) => {
      const q = qs.find((x) => x.id === p.questionId);
      const s = saved.find((x) => x.questionId === q.id);
      const b = best.find((x) => x.questionId === q.id);
      const qo = opts.filter((o) => o.questionId === q.id);
      return {
        n: i + 1,
        title: q.title,
        type: q.type,
        marks: toNum(q.marks),
        awarded: q.type === 'CODING' ? toNum(b?.marks) : toNum(s?.marksAwarded),
        options: p.optionIds
          .map((id) => qo.find((o) => o.id === id))
          .filter(Boolean)
          .map((o) => ({
            bodyMd: o.bodyMd,
            isCorrect: o.isCorrect,
            picked: (s?.selectedOptions ?? []).includes(o.id),
          })),
        tests: q.type === 'CODING' ? { passed: b?.passed ?? 0, total: b?.total ?? 0 } : null,
        typed:
          q.type === 'NUMERIC' || q.type === 'TEXT'
            ? {
                yours: s?.textAnswer ?? '',
                correct:
                  q.type === 'NUMERIC' ? (toNum(q.tolerance) ? `${q.answerKey} (± ${toNum(q.tolerance)})` : q.answerKey) : q.answerKey.split('\n')[0],
              }
            : null,
      };
    }),
  });
});

/** Who gets a certificate: every rule the admin set must be met (for example "60 % or more" and "top 10"). */
export function earnsCertificate(rule, percent, rank) {
  if (rule.minPercent == null && rule.topN == null) return true; // a certificate for everyone who finished
  if (rule.minPercent != null && percent < rule.minPercent) return false;
  if (rule.topN != null && rank > rule.topN) return false;
  return true;
}

resultsRouter.get('/:id/certificate', async (req, res) => {
  const a = await registeredAssessment(idParam(req), req.user.id);
  if (!a.certificate) throw new HttpError(404, 'NO_CERTIFICATE', 'This exam does not give certificates.');
  if (!a.resultsPublished) throw new HttpError(403, 'RESULTS_NOT_PUBLISHED', 'Certificates appear when results are published.');
  const [t] = await db
    .select()
    .from(attempts)
    .where(and(eq(attempts.assessmentId, a.id), eq(attempts.userId, req.user.id)));
  if (!t?.submittedAt || t.disqualified) throw new HttpError(403, 'NOT_ELIGIBLE', 'No certificate for this exam.');
  const qids = t.paper.map((p) => p.questionId);
  const qs = qids.length ? await db.select({ marks: questions.marks }).from(questions).where(inArray(questions.id, qids)) : [];
  const totalMarks = qs.reduce((s, q) => s + toNum(q.marks), 0);
  const ranks = await ranking(a.id);
  const rank = ranks.find((r) => r.attempt_id === t.id)?.rank ?? ranks.length;
  const percent = totalMarks ? (toNum(t.score) / totalMarks) * 100 : 0;
  if (!earnsCertificate(a.certificate, percent, rank))
    throw new HttpError(403, 'NOT_ELIGIBLE', 'Your score did not reach the certificate mark this time.');
  res.json({
    name: req.user.name,
    scholarNo: req.user.scholarNo,
    title: a.title,
    score: toNum(t.score),
    totalMarks,
    percent: Math.round(percent * 10) / 10,
    rank,
    outOf: ranks.length,
    date: a.endsAt ?? t.submittedAt,
    signedBy: a.certificate.signedBy ?? '',
    certificateNo: t.id.slice(0, 8).toUpperCase(),
  });
});

resultsRouter.get('/:id/leaderboard', async (req, res) => {
  const a = await registeredAssessment(idParam(req), req.user.id);
  if (!a.resultsPublished && !a.practice) throw new HttpError(403, 'RESULTS_NOT_PUBLISHED', 'The leaderboard appears when results are published.');
  const rows = await ranking(a.id);
  res.json({
    title: a.title,
    rows: rows
      .filter((r) => !r.disqualified)
      .slice(0, 100)
      .map((r) => ({ rank: r.rank, name: r.name, score: r.score, solved: r.solved_count, minutes: r.minutes, me: r.user_id === req.user.id })),
    me: rows.find((r) => r.user_id === req.user.id)?.rank ?? null,
    total: rows.length,
  });
});

// ---------- Admin side ----------
export const adminResultsRouter = Router();

adminResultsRouter.get('/assessments/:id/results', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const rows = await ranking(a.id);
  const pending = await db
    .select({ n: sql`count(*)::int` })
    .from(submissions)
    .innerJoin(attempts, eq(attempts.id, submissions.attemptId))
    .where(and(eq(attempts.assessmentId, a.id), sql`${submissions.status} IN ('QUEUED','RUNNING')`, eq(submissions.sampleOnly, false)));
  const scores = rows.map((r) => r.score);
  const avg = scores.length ? scores.reduce((s, x) => s + x, 0) / scores.length : 0;
  res.json({
    published: a.resultsPublished,
    pendingJudging: pending[0].n,
    stats: {
      count: rows.length,
      average: Math.round(avg * 100) / 100,
      highest: scores.length ? Math.max(...scores) : 0,
      lowest: scores.length ? Math.min(...scores) : 0,
      passed: a.passingMarks == null ? null : rows.filter((r) => r.score >= toNum(a.passingMarks)).length,
    },
    rows,
  });
});

const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  // Stop spreadsheet programs from running a cell as a formula ("CSV injection").
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

adminResultsRouter.get('/assessments/:id/results.csv', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const rows = await ranking(a.id);
  const header = [
    'Rank',
    'Name',
    'Email',
    'Scholar number',
    'Score',
    'Coding solved',
    'Minutes',
    'Submitted',
    'How',
    'Tab switches',
    'Pastes',
    'Fullscreen exits',
    'Integrity score',
    'Disqualified',
  ];
  const lines = [
    header,
    ...rows.map((r) => [
      r.rank,
      r.name,
      r.email,
      r.scholar_no,
      r.score,
      r.solved_count,
      r.minutes,
      r.submitted_at?.toISOString(),
      r.submit_reason,
      r.tab_switches,
      r.pastes,
      r.fullscreen_exits,
      r.integrity_score,
      r.disqualified ? 'yes' : '',
    ]),
  ].map((l) => l.map(csvCell).join(','));
  const safeName =
    a.title
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'results';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}-results.csv"`);
  res.send('\uFEFF' + lines.join('\r\n'));
});

adminResultsRouter.post('/assessments/:id/publish-results', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const { published } = parse(z.object({ published: z.boolean() }).strict(), req.body);
  await db.update(assessments).set({ resultsPublished: published }).where(eq(assessments.id, a.id));
  await logAdmin(req.user.id, published ? 'results.publish' : 'results.unpublish', a.id);
  res.json({ published });
});

/** After fixing a wrong answer key: recalculates every score. */
adminResultsRouter.post('/assessments/:id/rescore', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const n = await scoreAssessment(a.id);
  await logAdmin(req.user.id, 'results.rescore', a.id, { attempts: n });
  res.json({ rescored: n });
});

/** After fixing a wrong test case: sends every final submission back to the judge. */
adminResultsRouter.post('/assessments/:id/rejudge', async (req, res) => {
  const a = await getAssessment(idParam(req));
  const { questionId } = parse(z.object({ questionId: z.string().uuid().optional() }).strict(), req.body ?? {});
  const result = await db.execute(sql`
    UPDATE submissions s SET status = 'QUEUED', claim_id = NULL, claimed_until = NULL, tries = 0,
      passed = NULL, total = NULL, marks = NULL, details = NULL, judged_at = NULL
    FROM attempts t
    WHERE t.id = s.attempt_id AND t.assessment_id = ${a.id} AND s.sample_only = false
      ${questionId ? sql`AND s.question_id = ${questionId}` : sql``}`);
  await logAdmin(req.user.id, 'submissions.rejudge', a.id, { questionId: questionId ?? 'all', count: result.rowCount });
  res.json({ queued: result.rowCount });
});
