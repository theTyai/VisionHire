import request from 'supertest';
import { sql } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db } from '../src/db/client.js';
import { assessments, options, questions, registrations, testCases, users } from '../src/db/schema.js';
import { hashPassword } from '../src/auth/password.js';

export const app = createApp();
export const JUDGE = { authorization: 'Bearer test-judge-token-0123456789' };

export async function reset() {
  await db.execute(sql`TRUNCATE users, sessions, assessments, registrations, questions, options, test_cases,
    attempts, answers, submissions, admin_log, bank_questions RESTART IDENTITY CASCADE`);
}

let n = 0;
export async function makeUser(role = 'PARTICIPANT') {
  n++;
  const email = `${role.toLowerCase()}${n}@test.local`;
  const [u] = await db
    .insert(users)
    .values({ email, name: `User ${n}`, role, passwordHash: await hashPassword('password123') })
    .returning();
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email, password: 'password123' }).expect(200);
  return { user: u, agent };
}

/** A live exam with 2 single-choice, 1 multiple-select (partial) and 1 coding question. */
export async function makeExam(adminId, opts = {}) {
  const now = Date.now();
  const [a] = await db
    .insert(assessments)
    .values({
      joinCode: `T${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
      title: 'Test exam',
      status: 'PUBLISHED',
      startsAt: new Date(now - 60_000),
      endsAt: new Date(now + (opts.endsInMinutes ?? 120) * 60_000),
      durationMinutes: opts.durationMinutes ?? 60,
      createdBy: adminId,
      shuffleQuestions: false,
      shuffleOptions: false,
      proctoring: opts.proctoring ?? {},
    })
    .returning();
  const qs = [];
  const specs = [
    { type: 'SINGLE', right: [1], negative: '1' },
    { type: 'SINGLE', right: [0], negative: '1' },
    { type: 'MULTIPLE', right: [0, 2], negative: '0', partial: true },
  ];
  let pos = 1;
  for (const s of specs) {
    const [q] = await db
      .insert(questions)
      .values({
        assessmentId: a.id,
        type: s.type,
        position: pos++,
        title: `Q${pos}`,
        bodyMd: 'x',
        marks: '4',
        negativeMarks: s.negative,
        partialMarks: !!s.partial,
      })
      .returning();
    const o = await db
      .insert(options)
      .values([0, 1, 2, 3].map((i) => ({ questionId: q.id, position: i + 1, bodyMd: `o${i}`, isCorrect: s.right.includes(i) })))
      .returning();
    qs.push({ ...q, options: o });
  }
  const [c] = await db
    .insert(questions)
    .values({ assessmentId: a.id, type: 'CODING', position: pos++, title: 'Sum', bodyMd: 'x', marks: '20' })
    .returning();
  await db.insert(testCases).values([
    { questionId: c.id, position: 1, isSample: true, input: '1 2', expected: '3' },
    { questionId: c.id, position: 2, isSample: false, input: '2 2', expected: '4', weight: '1' },
    { questionId: c.id, position: 3, isSample: false, input: '5 5', expected: '10', weight: '3' },
  ]);
  return { assessment: a, mcq: qs, coding: c };
}

export async function register(assessmentId, userId) {
  await db.insert(registrations).values({ assessmentId, userId });
}
