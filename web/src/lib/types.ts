import type { ProctoringSettings } from './proctoring';
export type Role = 'ADMIN' | 'PARTICIPANT';
export type User = { id: string; email: string; name: string; role: Role; scholarNo: string | null; mustChangePassword: boolean };
export type Phase = 'DRAFT' | 'CANCELLED' | 'ARCHIVED' | 'UPCOMING' | 'LIVE' | 'ENDED';
export type QuestionType = 'SINGLE' | 'MULTIPLE' | 'NUMERIC' | 'TEXT' | 'CODING';
export type Language = 'C' | 'CPP' | 'JAVA' | 'PYTHON' | 'JAVASCRIPT';
export const LANGUAGE_NAMES: Record<Language, string> = { C: 'C', CPP: 'C++', JAVA: 'Java', PYTHON: 'Python', JAVASCRIPT: 'JavaScript' };

export type AttemptSummary = { id: string; endsAt: string; submittedAt: string | null; submitReason: string | null } | null;

export type ParticipantAssessment = {
  id: string; title: string; startsAt: string | null; endsAt: string | null; durationMinutes: number;
  phase: Phase; resultsPublished: boolean; attempt: AttemptSummary; score: number | null;
};

export type PaperQuestion = {
  id: string; n: number; type: QuestionType; section: number; title: string; bodyMd: string; topic: string;
  marks: number; negativeMarks: number; partialMarks: boolean; timeLimitMs: number; memoryLimitMb: number;
  options: { id: string; bodyMd: string }[];
  samples: { input: string; expected: string }[];
};

export type SavedAnswer = {
  questionId: string; selected: string[]; code: string | null; text: string | null; language: Language | null; forReview: boolean; version: number;
};
export type Announcement = { id: number; body: string; createdAt: string };
export type SectionPlan = { id: string; title: string; durationMinutes: number }[];

export type OpenAttempt = {
  serverNow: string; graceSeconds: number;
  attempt: {
    id: string; deviceNo: number; endsAt: string; startedAt: string; submittedAt: string | null; submitReason: string | null;
    sections: SectionPlan; currentSection: number; sectionEndsAt: string | null;
  };
  assessment: { id: string; title: string; durationMinutes: number; proctoring: ProctoringSettings; practice: boolean };
  announcements: Announcement[];
  user: { name: string; scholarNo: string | null };
  paper: PaperQuestion[];
  answers: SavedAnswer[];
};

export type Submission = {
  id: string; sampleOnly: boolean; custom: boolean; language: Language; status: string; passed: number | null; total: number | null;
  marks: number | null; createdAt: string; judgedAt: string | null; compileOutput: string | null;
  tests: { verdict: string; timeMs: number | null; memoryKb: number | null; output: string | null; sample: boolean }[];
};

export const VERDICT_TEXT: Record<string, string> = {
  QUEUED: 'Waiting for the judge', RUNNING: 'Running', ACCEPTED: 'Accepted', WRONG_ANSWER: 'Wrong answer',
  COMPILATION_ERROR: 'Compilation error', RUNTIME_ERROR: 'Runtime error', TIME_LIMIT: 'Time limit exceeded',
  MEMORY_LIMIT: 'Memory limit exceeded', JUDGE_ERROR: 'Judge error',
};
