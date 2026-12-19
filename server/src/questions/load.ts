import { asc, inArray } from 'drizzle-orm';
import { db } from '../db/client.js';
import { options, testCases } from '../db/schema.js';

/** All options for these questions, grouped by question, in their written order. */
export async function optionsFor(questionIds: string[]) {
  const map = new Map<string, (typeof options.$inferSelect)[]>();
  if (!questionIds.length) return map;
  const rows = await db.select().from(options).where(inArray(options.questionId, questionIds)).orderBy(asc(options.position));
  for (const r of rows) map.set(r.questionId, [...(map.get(r.questionId) ?? []), r]);
  return map;
}

export async function testsFor(questionIds: string[]) {
  const map = new Map<string, (typeof testCases.$inferSelect)[]>();
  if (!questionIds.length) return map;
  const rows = await db.select().from(testCases).where(inArray(testCases.questionId, questionIds)).orderBy(asc(testCases.position));
  for (const r of rows) map.set(r.questionId, [...(map.get(r.questionId) ?? []), r]);
  return map;
}
