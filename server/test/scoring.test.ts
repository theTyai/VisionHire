import { describe, expect, it } from 'vitest';
import { choiceMarks, codingMarks } from '../src/attempts/scoring.js';
import { overallVerdict } from '../src/submissions/judge-routes.js';

const single = { type: 'SINGLE' as const, marks: 4, negative: 1, partial: false };
const multi = { type: 'MULTIPLE' as const, marks: 4, negative: 1, partial: true };

describe('choice marks', () => {
  it('single choice: right, wrong, blank', () => {
    expect(choiceMarks(single, ['a'], ['a'])).toBe(4);
    expect(choiceMarks(single, ['b'], ['a'])).toBe(-1);
    expect(choiceMarks(single, [], ['a'])).toBe(0);
  });
  it('multiple select with partial marks', () => {
    expect(choiceMarks(multi, ['a', 'c'], ['a', 'c'])).toBe(4);
    expect(choiceMarks(multi, ['a'], ['a', 'c'])).toBe(2);
    expect(choiceMarks(multi, ['a', 'b'], ['a', 'c'])).toBe(-1);
  });
  it('multiple select without partial marks needs the exact set', () => {
    expect(choiceMarks({ ...multi, partial: false }, ['a'], ['a', 'c'])).toBe(-1);
  });
});

describe('coding marks and verdicts', () => {
  it('shares marks by test weight', () => {
    expect(codingMarks(20, 3, 4)).toBe(15);
    expect(codingMarks(20, 0, 0)).toBe(0);
  });
  it('first failing test decides the verdict', () => {
    expect(overallVerdict(false, ['ACCEPTED', 'TIME_LIMIT', 'WRONG_ANSWER'])).toBe('TIME_LIMIT');
    expect(overallVerdict(false, ['ACCEPTED'])).toBe('ACCEPTED');
    expect(overallVerdict(true, [])).toBe('COMPILATION_ERROR');
  });
});
