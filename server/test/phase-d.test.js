import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { db } from '../src/db/client.js';
import { assessments, attempts } from '../src/db/schema.js';
import { hashPassword } from '../src/auth/password.js';
import { ipAllowed, badIpLines } from '../src/access/ip.js';
import { earnsCertificate } from '../src/results/routes.js';
import { histogram, median } from '../src/admin/analytics.js';
import { JUDGE, app, makeExam, makeUser, register, reset } from './helpers.js';

describe('allowed networks', () => {
  it('matches single addresses and ranges, IPv4 and IPv6', () => {
    expect(ipAllowed('', '8.8.8.8')).toBe(true);
    expect(ipAllowed('10.1.0.0/16', '10.1.200.3')).toBe(true);
    expect(ipAllowed('10.1.0.0/16', '::ffff:10.1.2.3')).toBe(true);
    expect(ipAllowed('10.1.0.0/16\n192.168.1.7', '192.168.1.8')).toBe(false);
    expect(ipAllowed('::1', '::1')).toBe(true);
    expect(badIpLines('10.0.0.0/8\nlab\n1.2.3.4/40')).toEqual(['lab', '1.2.3.4/40']);
  });
});

describe('small helpers', () => {
  it('certificate rules', () => {
    expect(earnsCertificate({}, 10, 99)).toBe(true);
    expect(earnsCertificate({ minPercent: 60 }, 59.9, 1)).toBe(false);
    expect(earnsCertificate({ minPercent: 60, topN: 3 }, 80, 4)).toBe(false);
    expect(earnsCertificate({ topN: 3 }, 5, 3)).toBe(true);
  });
  it('median and histogram', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    const h = histogram([0, 9.9, 10, 100, 55]);
    expect(h[0].count).toBe(2);
    expect(h[1].count).toBe(1);
    expect(h[5].count).toBe(1);
    expect(h[9].count).toBe(1);
  });
});

describe('phase D features', () => {
  beforeEach(reset);

  async function setup(extra = {}) {
    const admin = await makeUser('ADMIN');
    const student = await makeUser();
    const exam = await makeExam(admin.user.id);
    if (Object.keys(extra).length) await db.update(assessments).set(extra).where(eq(assessments.id, exam.assessment.id));
    await register(exam.assessment.id, student.user.id);
    return { admin, student, exam, id: exam.assessment.id };
  }
  async function startAndOpen(s, body = {}) {
    const start = await s.student.agent.post(`/api/assessments/${s.id}/start`).send(body).expect(201);
    const open = await s.student.agent.post(`/api/attempts/${start.body.attemptId}/open`).send({}).expect(200);
    return { attemptId: start.body.attemptId, device: open.body.attempt.deviceNo, open: open.body };
  }

  it('exam password and allowed network are checked at start', async () => {
    const s = await setup({ accessPasswordHash: await hashPassword('lab-42'), allowedIps: '203.0.113.0/24' });
    const lobby = await s.student.agent.get(`/api/assessments/${s.id}`).expect(200);
    expect(lobby.body.assessment.needsPassword).toBe(true);
    expect(lobby.body.assessment.networkOk).toBe(false);
    const r1 = await s.student.agent.post(`/api/assessments/${s.id}/start`).send({ password: 'lab-42' }).expect(403);
    expect(r1.body.error.code).toBe('NETWORK_NOT_ALLOWED');
    await db.update(assessments).set({ allowedIps: '127.0.0.1\n::1' }).where(eq(assessments.id, s.id));
    expect((await s.student.agent.post(`/api/assessments/${s.id}/start`).send({}).expect(403)).body.error.code).toBe('PASSWORD_REQUIRED');
    expect((await s.student.agent.post(`/api/assessments/${s.id}/start`).send({ password: 'nope' }).expect(403)).body.error.code).toBe(
      'PASSWORD_WRONG',
    );
    await s.student.agent.post(`/api/assessments/${s.id}/start`).send({ password: 'lab-42' }).expect(201);
  });

  it('admin settings hide the password and reject bad IP lines', async () => {
    const s = await setup();
    const base = { title: 'Test exam', durationMinutes: 60, startsAt: s.exam.assessment.startsAt, endsAt: s.exam.assessment.endsAt };
    const bad = await s.admin.agent
      .patch(`/api/admin/assessments/${s.id}`)
      .send({ ...base, allowedIps: 'lab pcs' })
      .expect(400);
    expect(JSON.stringify(bad.body)).toContain('lab pcs');
    const ok = await s.admin.agent
      .patch(`/api/admin/assessments/${s.id}`)
      .send({ ...base, accessPassword: 'secret1', practice: true, certificate: { minPercent: 50 } })
      .expect(200);
    expect(ok.body.assessment.hasPassword).toBe(true);
    expect(ok.body.assessment.accessPasswordHash).toBeUndefined();
    // Saving again without the field keeps the password; '' removes it.
    expect((await s.admin.agent.patch(`/api/admin/assessments/${s.id}`).send(base).expect(200)).body.assessment.hasPassword).toBe(true);
    expect(
      (
        await s.admin.agent
          .patch(`/api/admin/assessments/${s.id}`)
          .send({ ...base, accessPassword: '' })
          .expect(200)
      ).body.assessment.hasPassword,
    ).toBe(false);
  });

  it('announcements reach students and students can report problems', async () => {
    const s = await setup();
    const { attemptId } = await startAndOpen(s);
    await s.admin.agent.post(`/api/admin/assessments/${s.id}/announcements`).send({ body: 'Question 2 has a typo: read 5 as 6.' }).expect(201);
    const state = await s.student.agent.get(`/api/attempts/${attemptId}/state`).expect(200);
    expect(state.body.announcements.map((a) => a.body)).toEqual(['Question 2 has a typo: read 5 as 6.']);
    await s.student.agent
      .post(`/api/attempts/${attemptId}/issues`)
      .send({ questionId: s.exam.mcq[0].id, body: 'No option is right here.' })
      .expect(201);
    const list = await s.admin.agent.get(`/api/admin/assessments/${s.id}/issues`).expect(200);
    expect(list.body.issues[0]).toMatchObject({ body: 'No option is right here.', questionTitle: s.exam.mcq[0].title, resolved: false });
    await s.admin.agent.post(`/api/admin/issues/${list.body.issues[0].id}`).send({ reply: 'Fixed, thanks.', resolved: true }).expect(200);
    const mine = await s.student.agent.get(`/api/attempts/${attemptId}/issues`).expect(200);
    expect(mine.body.issues[0]).toMatchObject({ reply: 'Fixed, thanks.', resolved: true });
    // Someone else cannot read or post on this attempt.
    const other = await makeUser();
    await other.agent.get(`/api/attempts/${attemptId}/issues`).expect(404);
  });

  it('practice mode checks answers and shows the result at once; normal exams refuse', async () => {
    const s = await setup();
    const { attemptId, device } = await startAndOpen(s);
    const q = s.exam.mcq[0];
    await s.student.agent
      .post(`/api/attempts/${attemptId}/questions/${q.id}/check`)
      .send({ selected: [q.options[1].id] })
      .expect(409);
    await db.update(assessments).set({ practice: true }).where(eq(assessments.id, s.id));
    const wrong = await s.student.agent
      .post(`/api/attempts/${attemptId}/questions/${q.id}/check`)
      .send({ selected: [q.options[0].id] })
      .expect(200);
    expect(wrong.body).toEqual({ correct: false, correctOptionIds: [q.options[1].id] });
    const right = await s.student.agent
      .post(`/api/attempts/${attemptId}/questions/${q.id}/check`)
      .send({ selected: [q.options[1].id] })
      .expect(200);
    expect(right.body.correct).toBe(true);
    await s.student.agent
      .put(`/api/attempts/${attemptId}/answers/${q.id}`)
      .send({ device, version: 1, selected: [q.options[1].id] })
      .expect(200);
    await s.student.agent.post(`/api/attempts/${attemptId}/submit`).send({ device }).expect(200);
    const result = await s.student.agent.get(`/api/assessments/${s.id}/result`).expect(200);
    expect(result.body.score).toBe(4);
  });

  it('question times feed the analytics page', async () => {
    const s = await setup();
    const { attemptId, device } = await startAndOpen(s);
    const [q1, q2] = s.exam.mcq;
    await s.student.agent
      .post(`/api/attempts/${attemptId}/times`)
      .send({ times: { [q1.id]: 30, [q2.id]: 12.4 } })
      .expect(204);
    await s.student.agent
      .post(`/api/attempts/${attemptId}/times`)
      .send({ times: { [q1.id]: 15, [randomUUID()]: 99 } })
      .expect(204);
    const [t] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
    expect(t.questionTimes).toEqual({ [q1.id]: 45, [q2.id]: 12 });
    await s.student.agent
      .put(`/api/attempts/${attemptId}/answers/${q1.id}`)
      .send({ device, version: 1, selected: [q1.options[1].id] })
      .expect(200);
    await s.student.agent
      .put(`/api/attempts/${attemptId}/answers/${q2.id}`)
      .send({ device, version: 1, selected: [q2.options[3].id] })
      .expect(200);
    await s.student.agent.post(`/api/attempts/${attemptId}/submit`).send({ device }).expect(200);
    const r = await s.admin.agent.get(`/api/admin/assessments/${s.id}/analytics`).expect(200);
    expect(r.body.summary).toMatchObject({ submitted: 1, average: 3, highest: 3 });
    const [a1, a2, a3] = r.body.questions;
    expect(a1).toMatchObject({ correctPercent: 100, skipPercent: 0, avgSeconds: 45 });
    expect(a2).toMatchObject({ correctPercent: 0, avgMarks: -1 });
    expect(a2.options[3].picked).toBe(1);
    expect(a3.skipPercent).toBe(100);
    expect(r.body.toppers[0].top[0].marks).toBe(3);
  });

  it('certificates follow the rule and need published results', async () => {
    const s = await setup({ certificate: { minPercent: 10, signedBy: 'Club President' } });
    const { attemptId, device } = await startAndOpen(s);
    const q = s.exam.mcq[0];
    await s.student.agent
      .put(`/api/attempts/${attemptId}/answers/${q.id}`)
      .send({ device, version: 1, selected: [q.options[1].id] })
      .expect(200);
    await s.student.agent.post(`/api/attempts/${attemptId}/submit`).send({ device }).expect(200);
    await s.student.agent.get(`/api/assessments/${s.id}/certificate`).expect(403);
    await db.update(assessments).set({ resultsPublished: true }).where(eq(assessments.id, s.id));
    const c = await s.student.agent.get(`/api/assessments/${s.id}/certificate`).expect(200);
    expect(c.body).toMatchObject({ title: 'Test exam', score: 4, rank: 1, signedBy: 'Club President' });
    await db
      .update(assessments)
      .set({ certificate: { minPercent: 50 } })
      .where(eq(assessments.id, s.id));
    expect((await s.student.agent.get(`/api/assessments/${s.id}/certificate`).expect(403)).body.error.code).toBe('NOT_ELIGIBLE');
  });

  it('question bank: save from an exam, search, and copy into another exam', async () => {
    const s = await setup();
    await s.admin.agent
      .post('/api/admin/bank/from-exam')
      .send({ questionIds: [s.exam.mcq[0].id, s.exam.coding.id], tags: ['DSA'] })
      .expect(201);
    const list = await s.admin.agent.get('/api/admin/bank').expect(200);
    expect(list.body.questions).toHaveLength(2);
    expect(list.body.tags.find((t) => t.tag === 'dsa').n).toBe(2);
    expect((await s.admin.agent.get('/api/admin/bank?type=CODING').expect(200)).body.questions).toHaveLength(1);
    const coding = list.body.questions.find((q) => q.type === 'CODING');
    const full = await s.admin.agent.get(`/api/admin/bank/${coding.id}`).expect(200);
    expect(full.body.question.data.tests).toHaveLength(3);
    const draft = await s.admin.agent.post('/api/admin/assessments').send({ title: 'Second exam', durationMinutes: 30 }).expect(201);
    await s.admin.agent
      .post(`/api/admin/assessments/${draft.body.assessment.id}/questions/from-bank`)
      .send({ ids: [coding.id] })
      .expect(201);
    const detail = await s.admin.agent.get(`/api/admin/assessments/${draft.body.assessment.id}`).expect(200);
    expect(detail.body.questions).toHaveLength(1);
    expect(detail.body.questions[0].tests).toHaveLength(3);
    // Another exam's section cannot be used.
    const draft2 = await s.admin.agent.post('/api/admin/assessments').send({ title: 'Third exam', durationMinutes: 30 }).expect(201);
    const other = await s.admin.agent
      .post(`/api/admin/assessments/${draft2.body.assessment.id}/sections`)
      .send({ title: 'X', durationMinutes: 5 })
      .expect(201);
    await s.admin.agent
      .post(`/api/admin/assessments/${draft.body.assessment.id}/questions/from-bank`)
      .send({ ids: [coding.id], sectionId: other.body.section.id })
      .expect(400);
  });

  it('custom input runs are judged without expected output', async () => {
    const s = await setup();
    const { attemptId, device } = await startAndOpen(s);
    const run = await s.student.agent
      .post(`/api/attempts/${attemptId}/questions/${s.exam.coding.id}/run`)
      .send({ device, requestId: randomUUID(), language: 'JAVASCRIPT', code: 'console.log(1)', customInput: '7 8\n' })
      .expect(202);
    const claim = await request(app).post('/api/judge/claim').set(JUDGE).expect(200);
    expect(claim.body.language).toBe('JAVASCRIPT');
    expect(claim.body.tests).toEqual([{ input: '7 8\n', expected: null, sample: true }]);
    await request(app)
      .post(`/api/judge/result/${run.body.id}`)
      .set(JUDGE)
      .send({ claimId: claim.body.claimId, tests: [{ verdict: 'ACCEPTED', output: '15\n', timeMs: 30 }] })
      .expect(204);
    const subs = await s.student.agent.get(`/api/attempts/${attemptId}/questions/${s.exam.coding.id}/submissions`).expect(200);
    expect(subs.body.submissions[0]).toMatchObject({ custom: true, status: 'ACCEPTED' });
    expect(subs.body.submissions[0].tests[0].output).toBe('15\n');
  });
});
