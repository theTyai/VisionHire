import { beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { attempts, questions, sections } from '../src/db/schema.js';
import { typedMarks } from '../src/attempts/scoring.js';
import { buildPaper, pickQuestions } from '../src/assessments/paper.js';
import { advanceExpiredSections, closeExpiredAttempts } from '../src/attempts/finalize.js';
import { makeExam, makeUser, register, reset } from './helpers.js';

describe('typed answers', () => {
  const q = { type: 'NUMERIC', marks: 4, negative: 1, partial: false };
  it('numbers within the tolerance are right', () => {
    expect(typedMarks(q, '3.50', '3.5', 0)).toBe(4);
    expect(typedMarks(q, '3.6', '3.5', 0.1)).toBe(4);
    expect(typedMarks(q, '3.7', '3.5', 0.1)).toBe(-1);
    expect(typedMarks(q, '', '3.5', 0)).toBe(0);
    expect(typedMarks(q, 'abc', '3.5', 0)).toBe(-1);
  });
  it('text ignores case and spaces and accepts any listed answer', () => {
    const t = { ...q, type: 'TEXT' };
    expect(typedMarks(t, '  Binary   Search ', 'binary search\nbinsearch', 0)).toBe(4);
    expect(typedMarks(t, 'BinSearch.', 'binary search\nbinsearch', 0)).toBe(4);
    expect(typedMarks(t, 'linear search', 'binary search', 0)).toBe(-1);
  });
});

describe('question pools', () => {
  const qs = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `e${i}`, difficulty: 'EASY', sectionId: null, position: i })),
    ...Array.from({ length: 5 }, (_, i) => ({ id: `h${i}`, difficulty: 'HARD', sectionId: null, position: 10 + i })),
  ];
  it('picks the asked number of each difficulty', () => {
    const p = pickQuestions(qs, { EASY: 2, HARD: 1 });
    expect(p.filter((q) => q.difficulty === 'EASY')).toHaveLength(2);
    expect(p.filter((q) => q.difficulty === 'HARD')).toHaveLength(1);
  });
  it('keeps sections in order', () => {
    const secQs = [
      { id: 'a', difficulty: 'EASY', sectionId: 's2', position: 1 },
      { id: 'b', difficulty: 'EASY', sectionId: 's1', position: 2 },
    ];
    const { paper, plan } = buildPaper(
      { shuffleQuestions: true, shuffleOptions: false, pick: null },
      secQs,
      [
        { id: 's2', title: 'Two', durationMinutes: 5, position: 2, pick: null },
        { id: 's1', title: 'One', durationMinutes: 5, position: 1, pick: null },
      ],
      new Map(),
    );
    expect(plan.map((p) => p.title)).toEqual(['One', 'Two']);
    expect(paper.map((p) => [p.questionId, p.section])).toEqual([
      ['b', 0],
      ['a', 1],
    ]);
  });
});

describe('sections', () => {
  beforeEach(reset);
  async function setup() {
    const admin = await makeUser('ADMIN');
    const student = await makeUser();
    const exam = await makeExam(admin.user.id);
    const [s1] = await db
      .insert(sections)
      .values({ assessmentId: exam.assessment.id, position: 1, title: 'Aptitude', durationMinutes: 10 })
      .returning();
    const [s2] = await db
      .insert(sections)
      .values({ assessmentId: exam.assessment.id, position: 2, title: 'Coding', durationMinutes: 40 })
      .returning();
    await db.update(questions).set({ sectionId: s1.id }).where(eq(questions.type, 'SINGLE'));
    await db
      .update(questions)
      .set({ sectionId: s2.id })
      .where(sql`${questions.type} <> 'SINGLE'`);
    await register(exam.assessment.id, student.user.id);
    const start = await student.agent.post(`/api/assessments/${exam.assessment.id}/start`).send({}).expect(201);
    const attemptId = start.body.attemptId;
    const open = await student.agent.post(`/api/attempts/${attemptId}/open`).send({}).expect(200);
    return { student, exam, attemptId, device: open.body.attempt.deviceNo, open: open.body };
  }

  it('only the open section can be answered, and moving on locks it', async () => {
    const { student, exam, attemptId, device, open } = await setup();
    expect(open.attempt.sections.map((s) => s.title)).toEqual(['Aptitude', 'Coding']);
    const single = exam.mcq[0];
    const multi = exam.mcq[2];
    await student.agent
      .put(`/api/attempts/${attemptId}/answers/${multi.id}`)
      .send({ device, version: 1, selected: [multi.options[0].id] })
      .expect(409);
    await student.agent
      .put(`/api/attempts/${attemptId}/answers/${single.id}`)
      .send({ device, version: 2, selected: [single.options[1].id] })
      .expect(200);
    const next = await student.agent.post(`/api/attempts/${attemptId}/next-section`).send({ device, from: 0 }).expect(200);
    expect(next.body.currentSection).toBe(1);
    // A retry of the same click does not skip a section.
    const again = await student.agent.post(`/api/attempts/${attemptId}/next-section`).send({ device, from: 0 }).expect(200);
    expect(again.body.currentSection).toBe(1);
    await student.agent.put(`/api/attempts/${attemptId}/answers/${single.id}`).send({ device, version: 3, selected: [] }).expect(409);
    await student.agent
      .put(`/api/attempts/${attemptId}/answers/${multi.id}`)
      .send({ device, version: 4, selected: [multi.options[0].id] })
      .expect(200);
    // Leaving the last section submits.
    const done = await student.agent.post(`/api/attempts/${attemptId}/next-section`).send({ device, from: 1 }).expect(200);
    expect(done.body.submittedAt).not.toBeNull();
  });

  it('a section whose time ran out moves on by itself; the last one submits', async () => {
    const { attemptId } = await setup();
    await db
      .update(attempts)
      .set({ sectionEndsAt: sql`now() - interval '1 minute'` })
      .where(eq(attempts.id, attemptId));
    expect(await advanceExpiredSections()).toBe(1);
    let [t] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
    expect(t.currentSection).toBe(1);
    expect(t.sectionEndsAt.getTime()).toBeGreaterThan(Date.now());
    await db
      .update(attempts)
      .set({ sectionEndsAt: sql`now() - interval '1 minute'` })
      .where(eq(attempts.id, attemptId));
    await closeExpiredAttempts();
    [t] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
    expect(t.submitReason).toBe('TIME_UP');
  });
});

import { fingerprints, similarity, commonFingerprints } from '../src/plagiarism/similarity.js';
describe('code similarity', () => {
  const a = `#include <bits/stdc++.h>
using namespace std;
int main() { long long a, b; cin >> a >> b; // read
  long long total = 0; for (int i = 0; i < 3; i++) total += a * i; cout << a + b + total << endl; return 0; }`;
  const renamed = `#include <iostream>
using namespace std;
/* my own work */ int main() {
    long long x, y;
    cin >> x >> y;
    long long s = 0;
    for (int k = 0; k < 3; k++) s += x * k;
    cout << x + y + s << endl;
    return 0;
}`;
  const different = `n = int(input())
nums = list(map(int, input().split()))
best = max(nums)
seen = {}
for v in nums:
    seen[v] = seen.get(v, 0) + 1
print(best, len(seen))`;
  it('renaming variables and reformatting does not hide a copy', () => {
    expect(similarity(fingerprints(a), fingerprints(renamed))).toBeGreaterThanOrEqual(90);
  });
  it('different programs score low', () => {
    expect(similarity(fingerprints(a), fingerprints(different))).toBeLessThan(30);
  });
  it('boilerplate everyone shares is ignored', () => {
    const all = [a, renamed, a, renamed].map(fingerprints);
    const common = commonFingerprints(all);
    expect(common.size).toBeGreaterThan(0);
  });
});
