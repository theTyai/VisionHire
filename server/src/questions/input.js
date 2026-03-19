import { z } from 'zod';
import { LANGUAGES, QUESTION_TYPES } from '../db/schema.js';

const marks = z.coerce.number().min(0).max(1000);

// What an admin sends to create or change a question.
export const questionInput = z
  .object({
    type: z.enum(QUESTION_TYPES),
    title: z.string().trim().min(1, 'Give the question a short title.').max(200),
    bodyMd: z.string().trim().min(1, 'Write the question.').max(20000),
    topic: z.string().trim().max(60).default(''),
    difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).default('MEDIUM'),
    marks: marks.refine((n) => n > 0, 'Marks must be more than 0.'),
    negativeMarks: marks.default(0),
    partialMarks: z.boolean().default(false),
    timeLimitMs: z.coerce.number().int().min(100).max(10000).default(2000),
    memoryLimitMb: z.coerce.number().int().min(16).max(1024).default(256),
    answerKey: z.string().trim().max(2000).default(''),
    tolerance: z.coerce.number().min(0).max(1e6).default(0),
    sectionId: z.string().uuid().nullable().default(null),
    options: z
      .array(
        z
          .object({
            bodyMd: z.string().trim().min(1, 'An option is empty.').max(2000),
            isCorrect: z.boolean(),
          })
          .strict(),
      )
      .max(10)
      .default([]),
    tests: z
      .array(
        z
          .object({
            input: z.string().max(1_000_000),
            expected: z.string().max(1_000_000),
            isSample: z.boolean().default(false),
            weight: z.coerce.number().min(0).max(100).default(1),
          })
          .strict(),
      )
      .max(100)
      .default([]),
  })
  .strict();

export { LANGUAGES };

/** Problems that would make a question unfair or broken. Empty list = fine. */
export function questionProblems(q) {
  const p = [];
  if (q.type === 'NUMERIC') {
    if (!q.answerKey || !Number.isFinite(Number(q.answerKey))) p.push('needs the right number as its answer');
  } else if (q.type === 'TEXT') {
    if (!acceptedAnswers(q.answerKey ?? '').length) p.push('needs at least one accepted answer');
  } else if (q.type === 'CODING') {
    if (!q.tests.some((t) => t.isSample)) p.push('needs at least one sample test');
    if (!q.tests.some((t) => !t.isSample)) p.push('needs at least one hidden test');
    if (q.tests.length && q.tests.every((t) => t.weight === 0)) p.push('all tests have weight 0');
  } else {
    if (q.options.length < 2) p.push('needs at least two options');
    const right = q.options.filter((o) => o.isCorrect).length;
    if (q.type === 'SINGLE' && right !== 1) p.push('single choice needs exactly one right answer');
    if (q.type === 'MULTIPLE' && right < 1) p.push('needs at least one right answer');
  }
  return p;
}

/** Short-text answers are compared without caring about case, extra spaces or a final full stop. */
export const normalizeText = (s) => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.]+$/, '');
export const acceptedAnswers = (key) => key.split('\n').map(normalizeText).filter(Boolean);
