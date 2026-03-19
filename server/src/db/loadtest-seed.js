// Creates 300 test accounts (load1@loadtest.local ...) and a live 30-question exam for the k6 load test.
// Only for a test copy of your servers. Remove afterwards with:  npm run loadtest:clean --workspace server
import { eq, like } from 'drizzle-orm';
import { db, pool } from './client.js';
import { assessments, options, questions, registrations, users } from './schema.js';
import { hashPassword } from '../auth/password.js';

const COUNT = Number(process.env.STUDENTS ?? 300);
if (process.argv.includes('--clean')) {
  const [a] = await db.select().from(assessments).where(eq(assessments.title, 'Load test exam'));
  if (a) {
    await db.execute(`DELETE FROM submissions s USING attempts t WHERE t.id = s.attempt_id AND t.assessment_id = '${a.id}'`);
    await db.execute(`DELETE FROM attempts WHERE assessment_id = '${a.id}'`);
    await db.delete(assessments).where(eq(assessments.id, a.id));
  }
  await db.delete(users).where(like(users.email, '%@loadtest.local'));
  console.log('Load test data removed.');
  await pool.end();
  process.exit(0);
}

const hash = await hashPassword('loadtest-password');
const [admin] = await db
  .insert(users)
  .values({ email: 'loadadmin@loadtest.local', name: 'Load admin', role: 'ADMIN', passwordHash: hash })
  .onConflictDoUpdate({ target: users.email, set: { passwordHash: hash } })
  .returning();
const now = Date.now();
const [a] = await db
  .insert(assessments)
  .values({
    joinCode: 'LOAD01',
    title: 'Load test exam',
    status: 'PUBLISHED',
    durationMinutes: 90,
    createdBy: admin.id,
    startsAt: new Date(now - 60_000),
    endsAt: new Date(now + 4 * 3600_000),
  })
  .onConflictDoUpdate({ target: assessments.joinCode, set: { startsAt: new Date(now - 60_000), endsAt: new Date(now + 4 * 3600_000) } })
  .returning();
const existing = await db.select().from(questions).where(eq(questions.assessmentId, a.id));
if (!existing.length) {
  for (let i = 1; i <= 30; i++) {
    const [q] = await db
      .insert(questions)
      .values({ assessmentId: a.id, type: 'SINGLE', position: i, title: `Q${i}`, bodyMd: 'x'.repeat(400), marks: '4', negativeMarks: '1' })
      .returning();
    await db.insert(options).values([1, 2, 3, 4].map((p) => ({ questionId: q.id, position: p, bodyMd: `Option ${p}`, isCorrect: p === 1 })));
  }
}
for (let n = 1; n <= COUNT; n++) {
  const [u] = await db
    .insert(users)
    .values({ email: `load${n}@loadtest.local`, name: `Load ${n}`, passwordHash: hash })
    .onConflictDoUpdate({ target: users.email, set: { passwordHash: hash } })
    .returning();
  await db.insert(registrations).values({ assessmentId: a.id, userId: u.id }).onConflictDoNothing();
}
console.log(`Ready: ${COUNT} students and "Load test exam" (code LOAD01).`);
await pool.end();
