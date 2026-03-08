// Demo data for trying things out locally: an admin, 5 students, and one live exam with
// MCQ, multiple-select and a coding question. Never run this on the real server.
import { eq } from 'drizzle-orm';
import { db, pool } from './client.js';
import { assessments, options, questions, registrations, sections, testCases, users } from './schema.js';
import { hashPassword } from '../auth/password.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to add demo data in production.');
  process.exit(1);
}

const pw = await hashPassword('password123');
const [admin] = await db.insert(users).values({ email: 'admin@visionclub.local', name: 'Vision Club Admin', role: 'ADMIN', passwordHash: pw })
  .onConflictDoUpdate({ target: users.email, set: { passwordHash: pw } }).returning();
const students = [];
for (let i = 1; i <= 5; i++) {
  const [s] = await db.insert(users).values({
    email: `student${i}@visionclub.local`, name: ['Ananya Sharma', 'Rohan Verma', 'Ishita Patel', 'Kabir Singh', 'Meera Iyer'][i - 1],
    scholarNo: `2411201${i}`, passwordHash: pw,
  }).onConflictDoUpdate({ target: users.email, set: { passwordHash: pw } }).returning();
  students.push(s);
}

const existing = await db.select().from(assessments).where(eq(assessments.joinCode, 'DEMO24'));
if (!existing.length) {
  const now = Date.now();
  const [a] = await db.insert(assessments).values({
    joinCode: 'DEMO24', title: 'CodeCrux practice round', status: 'PUBLISHED',
    proctoring: { preset: 'PRACTICE', trackEvents: true },
    instructionsMd: [
      '- The exam lasts **30 minutes** from the moment you press Start.',
      '- Single-choice questions lose 1 mark if wrong. Multiple-select questions have no negative marking.',
      '- Your answers save by themselves. If the internet drops, keep going: they are sent when it returns.',
      '- When time runs out, your exam is submitted automatically.',
    ].join('\n'),
    startsAt: new Date(now - 5 * 60_000), endsAt: new Date(now + 3 * 3600_000), durationMinutes: 30,
    createdBy: admin.id,
  }).returning();

  const mcq: [string, string, string[], number[], 'SINGLE' | 'MULTIPLE'][] = [
    ['typeof null', 'What does this print?\n\n```js\nconsole.log(typeof null);\n```', ['"null"', '"object"', '"undefined"', 'It throws an error'], [1], 'SINGLE'],
    ['Stack order', 'Which data structure gives you the most recently added item first?', ['Queue', 'Stack', 'Binary search tree', 'Hash map'], [1], 'SINGLE'],
    ['Stable sorts', 'Which of these sorting algorithms are **stable**?', ['Merge sort', 'Insertion sort', 'Heap sort', 'Bubble sort'], [0, 1, 3], 'MULTIPLE'],
    ['Loop complexity', 'What is the time complexity of this loop?\n\n```c\nfor (int i = 1; i < n; i = i * 2) {\n    sum += i;\n}\n```', ['O(n)', 'O(log n)', 'O(n log n)', 'O(n²)'], [1], 'SINGLE'],
    ['Tree edges', 'How many edges does a tree with 12 nodes have?', ['10', '11', '12', '24'], [1], 'SINGLE'],
  ];
  let pos = 1;
  for (const [title, body, opts, right, type] of mcq) {
    const [q] = await db.insert(questions).values({
      assessmentId: a.id, type, position: pos++, title, bodyMd: body, marks: '4', negativeMarks: type === 'SINGLE' ? '1' : '0',
      partialMarks: type === 'MULTIPLE',
    }).returning();
    await db.insert(options).values(opts.map((o, i) => ({ questionId: q.id, position: i + 1, bodyMd: o, isCorrect: right.includes(i) })));
  }
  const [c] = await db.insert(questions).values({
    assessmentId: a.id, type: 'CODING', position: pos++, title: 'Sum of two numbers', marks: '20',
    bodyMd: 'Read two integers **a** and **b** from one line and print their sum.\n\n**Constraints:** −10⁹ ≤ a, b ≤ 10⁹',
  }).returning();
  await db.insert(testCases).values([
    { questionId: c.id, position: 1, isSample: true, input: '2 3\n', expected: '5\n' },
    { questionId: c.id, position: 2, isSample: false, input: '-4 10\n', expected: '6\n' },
    { questionId: c.id, position: 3, isSample: false, input: '1000000000 1000000000\n', expected: '2000000000\n', weight: '2' },
  ]);
  await db.insert(registrations).values(students.map((s) => ({ assessmentId: a.id, userId: s.id })));
}

// A second demo: a strict, two-section placement test with typed answers and a random question pool.
const existing2 = await db.select().from(assessments).where(eq(assessments.joinCode, 'PLACE1'));
if (!existing2.length) {
  const now = Date.now();
  const [a] = await db.insert(assessments).values({
    joinCode: 'PLACE1', title: 'Placement test (sections demo)', status: 'PUBLISHED',
    instructionsMd: 'Two timed sections: **Aptitude** first, then **Coding**. You cannot go back to a closed section.',
    startsAt: new Date(now - 5 * 60_000), endsAt: new Date(now + 3 * 3600_000), durationMinutes: 40, createdBy: admin.id,
    proctoring: { preset: 'STRICT', trackEvents: true, requireFullscreen: true, blockCopyPaste: true, blockRightClick: true,
      singleScreen: true, maxTabSwitches: 3, maxAwaySeconds: 60, maxFullscreenExits: 5, webcam: true, faceDetection: true },
  }).returning();
  const [apt] = await db.insert(sections).values({ assessmentId: a.id, position: 1, title: 'Aptitude', durationMinutes: 10, pick: { EASY: 2, MEDIUM: 1 } }).returning();
  const [code] = await db.insert(sections).values({ assessmentId: a.id, position: 2, title: 'Coding', durationMinutes: 30 }).returning();
  let pos = 1;
  const typed: [string, string, 'NUMERIC' | 'TEXT', string, 'EASY' | 'MEDIUM', string?][] = [
    ['Percent', 'A shirt costs ₹800 and is sold at 25% off. What is the price after the discount (in ₹)?', 'NUMERIC', '600', 'EASY'],
    ['Average speed', 'A car goes 60 km at 30 km/h, then 60 km at 60 km/h. What is its average speed in km/h?', 'NUMERIC', '40', 'MEDIUM'],
    ['LIFO', 'Name the data structure that is *last in, first out*.', 'TEXT', 'stack\na stack', 'EASY'],
    ['Binary', 'What is 13 written in binary?', 'TEXT', '1101', 'EASY'],
    ['Series', 'Next number: 2, 6, 12, 20, 30, ?', 'NUMERIC', '42', 'MEDIUM'],
  ];
  for (const [title, body, type, key, difficulty] of typed) {
    await db.insert(questions).values({ assessmentId: a.id, sectionId: apt.id, type, position: pos++, title, bodyMd: body, marks: '4', negativeMarks: '1', answerKey: key, difficulty });
  }
  const [c] = await db.insert(questions).values({
    assessmentId: a.id, sectionId: code.id, type: 'CODING', position: pos++, title: 'Reverse a string', marks: '20',
    bodyMd: 'Read one line and print it reversed.',
  }).returning();
  await db.insert(testCases).values([
    { questionId: c.id, position: 1, isSample: true, input: 'abc\n', expected: 'cba\n' },
    { questionId: c.id, position: 2, isSample: false, input: 'vision club\n', expected: 'bulc noisiv\n' },
  ]);
  await db.insert(registrations).values(students.map((s) => ({ assessmentId: a.id, userId: s.id })));
}

console.log('Demo data ready.');
console.log('  Admin:    admin@visionclub.local / password123');
console.log('  Students: student1@visionclub.local ... student5@visionclub.local / password123');
console.log('  Exam join codes: DEMO24 (practice round), PLACE1 (strict, with sections)');
await pool.end();
