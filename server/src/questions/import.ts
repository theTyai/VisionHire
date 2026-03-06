// Bulk upload: turns a CSV file into questions. One row = one choice question.
// Columns: type,title,question,topic,difficulty,marks,negative,option_a,option_b,option_c,option_d,option_e,option_f,correct
// "correct" lists letters, for example "B" or "A;C".
// NUMERIC and TEXT rows put the answer in an "answer" column (TEXT: several accepted answers separated by |),
// and NUMERIC can have a "tolerance" column.
import { parse as parseCsv } from 'csv-parse/sync';
import { questionInput, questionProblems, type QuestionInput } from './input.js';

export type ImportResult = { questions: QuestionInput[]; errors: { row: number; message: string }[] };

const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];

export function parseQuestionCsv(text: string): ImportResult {
  let rows: Record<string, string>[];
  try {
    rows = parseCsv(text, { columns: (h: string[]) => h.map((x) => x.trim().toLowerCase()), skip_empty_lines: true, trim: true, bom: true });
  } catch (err) {
    return { questions: [], errors: [{ row: 0, message: `The file could not be read as CSV: ${(err as Error).message}` }] };
  }
  const out: ImportResult = { questions: [], errors: [] };
  rows.forEach((r, i) => {
    const row = i + 2; // +1 for the header, +1 because people count from 1
    const type = (r.type || 'SINGLE').toUpperCase();
    const correct = (r.correct || '').toLowerCase().split(/[;,\s]+/).filter(Boolean);
    const options = LETTERS.map((l) => ({ l, body: r[`option_${l}`] }))
      .filter((o) => o.body)
      .map((o) => ({ bodyMd: o.body, isCorrect: correct.includes(o.l) }));
    const parsed = questionInput.safeParse({
      type, title: r.title || (r.question ?? '').slice(0, 80), bodyMd: r.question, topic: r.topic || '',
      difficulty: (r.difficulty || 'MEDIUM').toUpperCase(), marks: r.marks || 4, negativeMarks: r.negative || 0,
      partialMarks: false, options: ['NUMERIC', 'TEXT'].includes(type) ? [] : options,
      answerKey: (r.answer ?? '').split('|').map((x) => x.trim()).filter(Boolean).join('\n'),
      tolerance: r.tolerance || 0,
    });
    if (!parsed.success) {
      out.errors.push({ row, message: parsed.error.issues.map((x) => `${x.path.join('.') || 'row'}: ${x.message}`).join('; ') });
      return;
    }
    if (parsed.data.type === 'CODING') {
      out.errors.push({ row, message: 'Coding questions cannot be uploaded by CSV. Add them in the editor.' });
      return;
    }
    const problems = questionProblems(parsed.data);
    if (problems.length) out.errors.push({ row, message: problems.join('; ') });
    else out.questions.push(parsed.data);
  });
  return out;
}
