// Builds one student's paper: which questions they get, in which order, with options in which order.
//
// - Without sections: every question (or a random pick by difficulty), shuffled if the exam says so.
// - With sections: the same inside each section, and sections always come in their set order.
import { shuffle } from '../lib/util.js';

/** Picks the asked number of questions of each difficulty at random, keeping the admin's order for the rest. */
export function pickQuestions(qs, pick) {
  if (!pick) return qs;
  const chosen = new Set();
  for (const d of ['EASY', 'MEDIUM', 'HARD']) {
    for (const q of shuffle(qs.filter((x) => x.difficulty === d)).slice(0, pick[d] ?? 0)) chosen.add(q.id);
  }
  return qs.filter((q) => chosen.has(q.id));
}

export function buildPaper(exam, qs, secs, optionIds) {
  const sorted = [...qs].sort((a, b) => a.position - b.position);
  const entry = (q, section) => {
    const ids = optionIds.get(q.id) ?? [];
    return { questionId: q.id, optionIds: exam.shuffleOptions ? shuffle(ids) : ids, ...(section === undefined ? {} : { section }) };
  };
  if (!secs.length) {
    const picked = pickQuestions(sorted, exam.pick);
    return { paper: (exam.shuffleQuestions ? shuffle(picked) : picked).map((q) => entry(q)), plan: [] };
  }
  const ordered = [...secs].sort((a, b) => a.position - b.position);
  const paper = [];
  ordered.forEach((s, i) => {
    const picked = pickQuestions(
      sorted.filter((q) => q.sectionId === s.id),
      s.pick,
    );
    for (const q of exam.shuffleQuestions ? shuffle(picked) : picked) paper.push(entry(q, i));
  });
  return { paper, plan: ordered.map((s) => ({ id: s.id, title: s.title, durationMinutes: s.durationMinutes })) };
}

/** How many questions each student gets. */
export function questionsPerStudent(qs, secs, examPick) {
  const count = (list, pick) =>
    pick ? ['EASY', 'MEDIUM', 'HARD'].reduce((n, d) => n + Math.min(pick[d] ?? 0, list.filter((q) => q.difficulty === d).length), 0) : list.length;
  if (!secs.length) return count(qs, examPick);
  return secs.reduce(
    (n, s) =>
      n +
      count(
        qs.filter((q) => q.sectionId === s.id),
        s.pick,
      ),
    0,
  );
}
