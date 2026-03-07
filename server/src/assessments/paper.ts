// Builds one student's paper: which questions they get, in which order, with options in which order.
//
// - Without sections: every question (or a random pick by difficulty), shuffled if the exam says so.
// - With sections: the same inside each section, and sections always come in their set order.
import { shuffle } from '../lib/util.js';
import type { Paper, Pick, SectionPlan } from '../db/schema.js';

type Q = { id: string; difficulty: 'EASY' | 'MEDIUM' | 'HARD'; sectionId: string | null; position: number };
type Sec = { id: string; title: string; durationMinutes: number; position: number; pick: Pick | null };
type Exam = { shuffleQuestions: boolean; shuffleOptions: boolean; pick: Pick | null };

/** Picks the asked number of questions of each difficulty at random, keeping the admin's order for the rest. */
export function pickQuestions<T extends Q>(qs: T[], pick: Pick | null): T[] {
  if (!pick) return qs;
  const chosen = new Set<string>();
  for (const d of ['EASY', 'MEDIUM', 'HARD'] as const) {
    for (const q of shuffle(qs.filter((x) => x.difficulty === d)).slice(0, pick[d] ?? 0)) chosen.add(q.id);
  }
  return qs.filter((q) => chosen.has(q.id));
}

export function buildPaper(exam: Exam, qs: Q[], secs: Sec[], optionIds: Map<string, string[]>): { paper: Paper; plan: SectionPlan } {
  const sorted = [...qs].sort((a, b) => a.position - b.position);
  const entry = (q: Q, section?: number) => {
    const ids = optionIds.get(q.id) ?? [];
    return { questionId: q.id, optionIds: exam.shuffleOptions ? shuffle(ids) : ids, ...(section === undefined ? {} : { section }) };
  };
  if (!secs.length) {
    const picked = pickQuestions(sorted, exam.pick);
    return { paper: (exam.shuffleQuestions ? shuffle(picked) : picked).map((q) => entry(q)), plan: [] };
  }
  const ordered = [...secs].sort((a, b) => a.position - b.position);
  const paper: Paper = [];
  ordered.forEach((s, i) => {
    const picked = pickQuestions(sorted.filter((q) => q.sectionId === s.id), s.pick);
    for (const q of exam.shuffleQuestions ? shuffle(picked) : picked) paper.push(entry(q, i));
  });
  return { paper, plan: ordered.map((s) => ({ id: s.id, title: s.title, durationMinutes: s.durationMinutes })) };
}

/** How many questions each student gets. */
export function questionsPerStudent(qs: Q[], secs: Sec[], examPick: Pick | null): number {
  const count = (list: Q[], pick: Pick | null) => (pick ? (['EASY', 'MEDIUM', 'HARD'] as const).reduce((n, d) => n + Math.min(pick[d] ?? 0, list.filter((q) => q.difficulty === d).length), 0) : list.length);
  if (!secs.length) return count(qs, examPick);
  return secs.reduce((n, s) => n + count(qs.filter((q) => q.sectionId === s.id), s.pick), 0);
}
