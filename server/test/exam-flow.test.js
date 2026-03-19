import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq, sql } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { attempts, submissions } from '../src/db/schema.js';
import { closeExpiredAttempts, finalizeAttempt } from '../src/attempts/finalize.js';
import { JUDGE, app, makeExam, makeUser, register, reset } from './helpers.js';

beforeEach(reset);

async function setup() {
  const admin = await makeUser('ADMIN');
  const student = await makeUser();
  const exam = await makeExam(admin.user.id);
  await register(exam.assessment.id, student.user.id);
  const start = await student.agent.post(`/api/assessments/${exam.assessment.id}/start`).send({}).expect(201);
  const attemptId = start.body.attemptId;
  const open = await student.agent.post(`/api/attempts/${attemptId}/open`).send({}).expect(200);
  return { admin, student, exam, attemptId, device: open.body.attempt.deviceNo, open: open.body };
}

describe('sign-in and permissions', () => {
  it('rejects a wrong password and does not reveal which part was wrong', async () => {
    const r = await request(app).post('/api/auth/login').send({ email: 'nobody@test.local', password: 'x' }).expect(401);
    expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
  });
  it('participants cannot use admin routes', async () => {
    const s = await makeUser();
    await s.agent.get('/api/admin/assessments').expect(403);
  });
  it('changes must be JSON (blocks cross-site form posts)', async () => {
    const s = await makeUser();
    await s.agent.post('/api/assessments/join').set('content-type', 'application/x-www-form-urlencoded').send('code=ABCDEF').expect(415);
  });
  it('rejects requests from another website', async () => {
    const s = await makeUser();
    await s.agent.post('/api/assessments/join').set('origin', 'https://evil.example').send({ code: 'ABCDEF' }).expect(403);
  });
});

describe('taking an exam', () => {
  it('never sends right answers or hidden tests to the student', async () => {
    const { open } = await setup();
    const text = JSON.stringify(open);
    expect(text).not.toContain('isCorrect');
    expect(text).not.toContain('"10"'); // hidden test output
    expect(open.paper.find((q) => q.type === 'CODING').samples).toHaveLength(1);
  });

  it('double-clicking Start gives the same attempt', async () => {
    const admin = await makeUser('ADMIN');
    const s = await makeUser();
    const exam = await makeExam(admin.user.id);
    await register(exam.assessment.id, s.user.id);
    const results = await Promise.all(Array.from({ length: 10 }, () => s.agent.post(`/api/assessments/${exam.assessment.id}/start`).send({})));
    const ids = new Set(results.map((r) => r.body.attemptId));
    expect(ids.size).toBe(1);
  });

  it('an older save arriving late never replaces a newer one', async () => {
    const { student, attemptId, device, exam } = await setup();
    const q = exam.mcq[0];
    const url = `/api/attempts/${attemptId}/answers/${q.id}`;
    await student.agent
      .put(url)
      .send({ device, version: 10, selected: [q.options[1].id] })
      .expect(200);
    const late = await student.agent
      .put(url)
      .send({ device, version: 5, selected: [q.options[0].id] })
      .expect(200);
    expect(late.body.stale).toBe(true);
    const again = await student.agent.post(`/api/attempts/${attemptId}/open`).send({}).expect(200);
    expect(again.body.answers[0].selected).toEqual([q.options[1].id]);
  });

  it('another student cannot touch my attempt', async () => {
    const { attemptId, exam } = await setup();
    const other = await makeUser();
    await other.agent.post(`/api/attempts/${attemptId}/open`).send({}).expect(404);
    await other.agent.put(`/api/attempts/${attemptId}/answers/${exam.mcq[0].id}`).send({ device: 1, version: 1, selected: [] }).expect(404);
  });

  it('an old tab is told the exam opened elsewhere', async () => {
    const { student, attemptId, device, exam } = await setup();
    await student.agent.post(`/api/attempts/${attemptId}/open`).send({}).expect(200); // second device
    const r = await student.agent.put(`/api/attempts/${attemptId}/answers/${exam.mcq[0].id}`).send({ device, version: 1, selected: [] }).expect(409);
    expect(r.body.error.code).toBe('SESSION_REPLACED');
  });

  it('refuses options from another question', async () => {
    const { student, attemptId, device, exam } = await setup();
    await student.agent
      .put(`/api/attempts/${attemptId}/answers/${exam.mcq[0].id}`)
      .send({ device, version: 1, selected: [exam.mcq[1].options[0].id] })
      .expect(400);
  });

  it('refuses saves after the deadline, and auto-submit closes the attempt', async () => {
    const { student, attemptId, device, exam } = await setup();
    await db
      .update(attempts)
      .set({ startedAt: sql`now() - interval '2 hours'`, endsAt: sql`now() - interval '1 second'` })
      .where(eq(attempts.id, attemptId));
    const r = await student.agent.put(`/api/attempts/${attemptId}/answers/${exam.mcq[0].id}`).send({ device, version: 1, selected: [] }).expect(409);
    expect(r.body.error.code).toBe('DEADLINE_PASSED');
    expect(await closeExpiredAttempts()).toBe(1);
    const [t] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
    expect(t.submitReason).toBe('TIME_UP');
    expect(t.score).toBe('0.00');
  });

  it('scores on submit, and submitting twice is harmless', async () => {
    const { student, attemptId, device, exam } = await setup();
    const [q1, q2, q3] = exam.mcq;
    const save = (qid, selected, v) =>
      student.agent.put(`/api/attempts/${attemptId}/answers/${qid}`).send({ device, version: v, selected }).expect(200);
    await save(q1.id, [q1.options[1].id], 1); // right: +4
    await save(q2.id, [q2.options[3].id], 2); // wrong: -1
    await save(q3.id, [q3.options[0].id], 3); // half right: +2
    await student.agent.post(`/api/attempts/${attemptId}/submit`).send({ device }).expect(200);
    await student.agent.post(`/api/attempts/${attemptId}/submit`).send({ device }).expect(200);
    const [t] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
    expect(t.score).toBe('5.00');
    await student.agent.put(`/api/attempts/${attemptId}/answers/${q1.id}`).send({ device, version: 9, selected: [] }).expect(409);
  });

  it('no confirmed answer is lost when time runs out during saves', async () => {
    const { student, attemptId, device, exam } = await setup();
    const q = exam.mcq[0];
    let v = 0;
    const confirmed = [];
    const saves = Array.from({ length: 40 }, async () => {
      const version = ++v;
      const r = await student.agent
        .put(`/api/attempts/${attemptId}/answers/${q.id}`)
        .send({ device, version, selected: [q.options[version % 4].id] });
      if (r.status === 200 && !r.body.stale) confirmed.push(version);
    });
    const close = (async () => {
      await new Promise((r) => setTimeout(r, 15));
      await finalizeAttempt(attemptId, 'TIME_UP');
    })();
    await Promise.all([...saves, close]);
    const { rows } = await db.execute(sql`
      SELECT a.version, a.saved_at, t.submitted_at FROM answers a JOIN attempts t ON t.id = a.attempt_id WHERE a.attempt_id = ${attemptId}`);
    if (confirmed.length) {
      expect(Number(rows[0].version)).toBe(Math.max(...confirmed));
      expect(rows[0].saved_at.getTime()).toBeLessThanOrEqual(rows[0].submitted_at.getTime());
    }
  });
});

describe('coding and the judge', () => {
  it('queues a submission once per request id, judges it, and scores by test weight', async () => {
    const { student, attemptId, device, exam } = await setup();
    const requestId = crypto.randomUUID();
    const body = { device, requestId, language: 'PYTHON', code: 'print(sum(map(int, input().split())))' };
    const url = `/api/attempts/${attemptId}/questions/${exam.coding.id}/submit`;
    const [a, b] = await Promise.all([student.agent.post(url).send(body), student.agent.post(url).send(body)]);
    expect(a.body.id).toBe(b.body.id);

    await request(app).post('/api/judge/claim').send({}).expect(401);
    const job = await request(app).post('/api/judge/claim').set(JUDGE).send({}).expect(200);
    expect(job.body.tests).toHaveLength(3);
    await request(app).post('/api/judge/claim').set(JUDGE).send({}).expect(204); // nothing else waiting
    await request(app)
      .post(`/api/judge/result/${job.body.id}`)
      .set(JUDGE)
      .send({ claimId: job.body.claimId, tests: [{ verdict: 'ACCEPTED' }, { verdict: 'WRONG_ANSWER' }, { verdict: 'ACCEPTED' }] })
      .expect(204);
    const [s] = await db.select().from(submissions).where(eq(submissions.id, job.body.id));
    expect(s.status).toBe('WRONG_ANSWER');
    expect(s.marks).toBe('16.00'); // weights passed: sample 1 + hidden 3 = 4 of 5 -> 4/5 of 20
  });

  it('student never sees hidden test output', async () => {
    const { student, attemptId, device, exam } = await setup();
    await student.agent
      .post(`/api/attempts/${attemptId}/questions/${exam.coding.id}/submit`)
      .send({ device, requestId: crypto.randomUUID(), language: 'C', code: 'int main(){}' })
      .expect(202);
    const job = await request(app).post('/api/judge/claim').set(JUDGE).send({}).expect(200);
    await request(app)
      .post(`/api/judge/result/${job.body.id}`)
      .set(JUDGE)
      .send({
        claimId: job.body.claimId,
        tests: [
          { verdict: 'WRONG_ANSWER', output: 'sample-out' },
          { verdict: 'WRONG_ANSWER', output: 'SECRET' },
          { verdict: 'WRONG_ANSWER', output: 'SECRET' },
        ],
      })
      .expect(204);
    const r = await student.agent.get(`/api/attempts/${attemptId}/questions/${exam.coding.id}/submissions`).expect(200);
    expect(JSON.stringify(r.body)).not.toContain('SECRET');
    expect(JSON.stringify(r.body)).toContain('sample-out');
  });

  it('unsubmitted code is submitted when time ends (D4) and counts once judged', async () => {
    const { student, attemptId, device, exam } = await setup();
    await student.agent
      .put(`/api/attempts/${attemptId}/answers/${exam.coding.id}`)
      .send({ device, version: 1, code: 'print(4)', language: 'PYTHON' })
      .expect(200);
    await finalizeAttempt(attemptId, 'TIME_UP');
    const job = await request(app).post('/api/judge/claim').set(JUDGE).send({}).expect(200);
    expect(job.body.code).toBe('print(4)');
    await request(app)
      .post(`/api/judge/result/${job.body.id}`)
      .set(JUDGE)
      .send({ claimId: job.body.claimId, tests: [{ verdict: 'ACCEPTED' }, { verdict: 'ACCEPTED' }, { verdict: 'ACCEPTED' }] })
      .expect(204);
    const [t] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
    expect(t.score).toBe('20.00');
    expect(t.solvedCount).toBe(1);
  });
});

describe('admin tools', () => {
  it('extends time for students still writing', async () => {
    const { admin, attemptId, exam } = await setup();
    const [before] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
    await admin.agent.post(`/api/admin/assessments/${exam.assessment.id}/extend`).send({ minutes: 10 }).expect(200);
    const [after] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
    expect(after.endsAt.getTime() - before.endsAt.getTime()).toBe(10 * 60_000);
  });

  it('will not publish an exam with problems', async () => {
    const admin = await makeUser('ADMIN');
    const created = await admin.agent.post('/api/admin/assessments').send({ title: 'Empty exam', durationMinutes: 30 }).expect(201);
    const r = await admin.agent.post(`/api/admin/assessments/${created.body.assessment.id}/status`).send({ status: 'PUBLISHED' }).expect(400);
    expect(r.body.error.problems.length).toBeGreaterThan(0);
  });

  it('imports questions from CSV, all or nothing', async () => {
    const admin = await makeUser('ADMIN');
    const { body } = await admin.agent.post('/api/admin/assessments').send({ title: 'CSV exam', durationMinutes: 30 }).expect(201);
    const header = 'type,title,question,marks,negative,option_a,option_b,option_c,correct\n';
    const bad = await admin.agent
      .post(`/api/admin/assessments/${body.assessment.id}/questions/import`)
      .send({ csv: header + 'SINGLE,One,What?,4,1,a,b,c,B\nSINGLE,Two,What?,4,1,a,b,c,\n' })
      .expect(400);
    expect(bad.body.errors[0].row).toBe(3);
    await admin.agent
      .post(`/api/admin/assessments/${body.assessment.id}/questions/import`)
      .send({ csv: header + 'SINGLE,One,What?,4,1,a,b,c,B\nMULTIPLE,Two,"Pick, all",4,0,a,b,c,A;C\n' })
      .expect(201);
    const detail = await admin.agent.get(`/api/admin/assessments/${body.assessment.id}`).expect(200);
    expect(detail.body.questions).toHaveLength(2);
    expect(detail.body.questions[1].options.filter((o) => o.isCorrect)).toHaveLength(2);
  });

  it('imports students, registers them and returns first passwords once', async () => {
    const admin = await makeUser('ADMIN');
    const exam = await makeExam(admin.user.id);
    const r = await admin.agent
      .post(`/api/admin/assessments/${exam.assessment.id}/registrations`)
      .send({ csv: 'name,email,scholar_no\nAnanya Sharma,ananya@college.edu,24112011\nRohan Verma,rohan@college.edu,\n' })
      .expect(201);
    expect(r.body.registered).toBe(2);
    expect(r.body.created).toHaveLength(2);
    const login = await request(app).post('/api/auth/login').send({ email: 'ananya@college.edu', password: r.body.created[0].password }).expect(200);
    expect(login.body.user.mustChangePassword).toBe(true);
  });

  it('CSV export neutralises formulas', async () => {
    const { admin, student, attemptId, device, exam } = await setup();
    const { users } = await import('../src/db/schema.js');
    await db.update(users).set({ name: '=HYPERLINK("x")' }).where(eq(users.id, student.user.id));
    await student.agent.post(`/api/attempts/${attemptId}/submit`).send({ device }).expect(200);
    const r = await admin.agent.get(`/api/admin/assessments/${exam.assessment.id}/results.csv`).expect(200);
    expect(r.text).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
