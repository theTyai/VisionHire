import { asc, inArray } from 'drizzle-orm';
import { db } from '../db/client.js';
import { options, testCases } from '../db/schema.js';

/** All options for these questions, grouped by question, in their written order. */
export async function optionsFor(questionIds) {
  const map = new Map();
  if (!questionIds.length) return map;
  const rows = await db.select().from(options).where(inArray(options.questionId, questionIds)).orderBy(asc(options.position));
  for (const r of rows) map.set(r.questionId, [...(map.get(r.questionId) ?? []), r]);
  return map;
}

export async function testsFor(questionIds) {
  const map = new Map();
  if (!questionIds.length) return map;
  const rows = await db.select().from(testCases).where(inArray(testCases.questionId, questionIds)).orderBy(asc(testCases.position));
  for (const r of rows) map.set(r.questionId, [...(map.get(r.questionId) ?? []), r]);
  return map;
}
