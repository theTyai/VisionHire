// One exam, for admins: settings, questions, students, the live room and results, as tabs.
import { NavLink, Route, Routes, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../../lib/api';
import type { Phase, QuestionType } from '../../lib/types';
import type { ProctoringSettings } from '../../lib/proctoring';
import { ErrorBox, Loading, PhaseBadge } from '../../components/ui';
import { Header, adminLinks } from '../../components/Header';
import { ExamSettings } from './ExamSettings';
import { ExamQuestions } from './ExamQuestions';
import { ExamStudents } from './ExamStudents';
import { ExamLive } from './ExamLive';
import { ExamResults } from './ExamResults';
import { IntegrityReport } from './IntegrityReport';
import { ExamAnalytics } from './ExamAnalytics';

export type AdminQuestion = {
  id: string; type: QuestionType; position: number; title: string; bodyMd: string; topic: string; difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  marks: number; negativeMarks: number; partialMarks: boolean; timeLimitMs: number; memoryLimitMb: number;
  options: { id?: string; bodyMd: string; isCorrect: boolean }[];
  tests: { id?: string; input: string; expected: string; isSample: boolean; weight: number }[];
  answerKey: string; tolerance: number; sectionId: string | null;
};
export type Certificate = { minPercent: number | null; topN: number | null; signedBy: string };
export type Pick = { EASY?: number; MEDIUM?: number; HARD?: number };
export type AdminSection = { id: string; position: number; title: string; durationMinutes: number; pick: Pick | null };
export type AdminExamDetail = {
  serverNow: string;
  attempts: number;
  assessment: {
    id: string; title: string; joinCode: string; instructionsMd: string; status: string; phase: Phase; startsAt: string | null; endsAt: string | null;
    durationMinutes: number; registrationOpen: boolean; maxParticipants: number | null; passingMarks: string | null;
    shuffleQuestions: boolean; shuffleOptions: boolean; proctoring: Partial<ProctoringSettings>; resultsPublished: boolean; pick: Pick | null;
    allowedIps: string; hasPassword: boolean; practice: boolean; certificate: Certificate | null;
  };
  sections: AdminSection[];
  questions: AdminQuestion[];
};

export const examKey = (id?: string) => ['admin-exam', id];
export const useAdminExam = (id?: string) => useQuery({ queryKey: examKey(id), queryFn: () => get<AdminExamDetail>(`/admin/assessments/${id}`) });

export function AdminExam() {
  const { id } = useParams();
  const q = useAdminExam(id);
  const tabs = [
    { to: '', label: 'Settings', end: true }, { to: 'questions', label: 'Questions' }, { to: 'students', label: 'Students' },
    { to: 'live', label: 'Live room' }, { to: 'results', label: 'Results' }, { to: 'analytics', label: 'Analytics' },
  ];
  return (
    <div className="min-h-screen">
      <Header links={adminLinks} />
      <main className="mx-auto max-w-[1200px] px-8 pt-8 pb-16 max-sm:px-4">
        {q.isPending ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
          <>
            <NavLink to="/admin/exams" className="font-semibold">← All exams</NavLink>
            <div className="mt-3 mb-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <PhaseBadge phase={q.data.assessment.phase} />
                <h1 className="mt-1.5 text-4xl font-bold" style={{ fontStretch: '114%' }}>{q.data.assessment.title}</h1>
              </div>
              <div className="text-right">
                <div className="text-[15px] text-muted">Join code</div>
                <div className="font-mono text-2xl font-bold tracking-[.12em]">{q.data.assessment.joinCode}</div>
              </div>
            </div>
            <nav className="mb-8 flex flex-wrap gap-1 border-b border-line" aria-label="Exam sections">
              {tabs.map((t) => (
                <NavLink key={t.label} to={`/admin/exams/${id}${t.to ? `/${t.to}` : ""}`} end={t.end}
                  className={({ isActive }) => `-mb-px border-b-[3px] px-4 py-2.5 font-semibold no-underline ${isActive ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
                  {t.label}{t.label === 'Questions' ? ` (${q.data.questions.length})` : ''}
                </NavLink>
              ))}
            </nav>
            <Routes>
              <Route index element={<ExamSettings exam={q.data} />} />
              <Route path="questions" element={<ExamQuestions exam={q.data} />} />
              <Route path="students" element={<ExamStudents exam={q.data} />} />
              <Route path="live" element={<ExamLive exam={q.data} />} />
              <Route path="results" element={<ExamResults exam={q.data} />} />
              <Route path="analytics" element={<ExamAnalytics exam={q.data} />} />
              <Route path="attempts/:attemptId" element={<IntegrityReport exam={q.data} />} />
            </Routes>
          </>
        )}
      </main>
    </div>
  );
}
