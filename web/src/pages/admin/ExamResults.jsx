import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiUrl, get, post } from '../../lib/api';
import { dateTimeOf } from '../../lib/time';
import { LANGUAGE_NAMES, VERDICT_TEXT } from '../../lib/types';
import { Button, Card, Empty, ErrorBox, Loading, Modal, Notice } from '../../components/ui';

import { Link } from 'react-router-dom';
import { PlagiarismPanel } from './Plagiarism';

export function ExamResults({ exam }) {
  const id = exam.assessment.id;
  const qc = useQueryClient();
  const r = useQuery({ queryKey: ['results', id], queryFn: () => get(`/admin/assessments/${id}/results`), refetchInterval: 10_000 });
  const hasCoding = exam.questions.some((q) => q.type === 'CODING');
  const [showSubs, setShowSubs] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['results', id] });
  const publish = useMutation({
    mutationFn: (published) => post(`/admin/assessments/${id}/publish-results`, { published }),
    onSuccess: () => {
      refresh();
      qc.invalidateQueries({ queryKey: ['admin-exam', id] });
    },
  });
  const rescore = useMutation({ mutationFn: () => post(`/admin/assessments/${id}/rescore`), onSuccess: refresh });
  const rejudge = useMutation({ mutationFn: () => post(`/admin/assessments/${id}/rejudge`, {}), onSuccess: refresh });

  if (r.isPending) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const s = r.data.stats;
  const tracking = !!exam.assessment.proctoring?.trackEvents;
  return (
    <div>
      <div className="mb-6 grid grid-cols-5 gap-4 max-md:grid-cols-2">
        {[
          ['Submitted', s.count],
          ['Average', s.average],
          ['Highest', s.highest],
          ['Lowest', s.lowest],
          ['Passed', s.passed ?? '—'],
        ].map(([k, v]) => (
          <Card key={k} className="!p-5">
            <div className="text-[15px] text-muted">{k}</div>
            <div className="narrow nums text-4xl font-bold">{v}</div>
          </Card>
        ))}
      </div>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Button variant={r.data.published ? 'outline' : 'primary'} busy={publish.isPending} onClick={() => publish.mutate(!r.data.published)}>
          {r.data.published ? 'Hide results from students' : 'Publish results'}
        </Button>
        <a
          href={apiUrl(`/admin/assessments/${id}/results.csv`)}
          className="inline-flex min-h-11 items-center rounded-md border-[1.5px] border-[#8FB3A7] bg-white px-5 font-semibold text-ink no-underline"
        >
          Download CSV
        </a>
        <Button variant="ghost" busy={rescore.isPending} onClick={() => rescore.mutate()}>
          Rescore
        </Button>
        {hasCoding && (
          <Button
            variant="ghost"
            busy={rejudge.isPending}
            onClick={() => {
              if (confirm('Send every final code submission back to the judge? Scores update as verdicts come in.')) rejudge.mutate();
            }}
          >
            Re-run the judge
          </Button>
        )}
        {hasCoding && (
          <Button variant="ghost" onClick={() => setShowSubs(true)}>
            Code submissions
          </Button>
        )}
      </div>
      {r.data.pendingJudging > 0 && (
        <div className="mb-4">
          <Notice tone="warn">
            {r.data.pendingJudging} code submissions are still waiting for the judge. Scores will change when they finish; publish after that.
          </Notice>
        </div>
      )}
      {rescore.data && (
        <div className="mb-4">
          <Notice tone="ok">Rescored {rescore.data.rescored} attempts.</Notice>
        </div>
      )}
      {rejudge.data && (
        <div className="mb-4">
          <Notice tone="ok">{rejudge.data.queued} submissions sent back to the judge.</Notice>
        </div>
      )}
      <ErrorBox error={publish.error ?? rescore.error ?? rejudge.error} />
      {r.data.rows.length === 0 ? (
        <Empty title="No submissions yet">Scores appear as students finish.</Empty>
      ) : (
        <div className="relative overflow-x-auto rounded-xl bg-white">
          <table className="w-full min-w-[760px] border-separate border-spacing-0 text-left">
            <thead>
              <tr className="text-[15px] text-muted">
                {['Rank', 'Name', 'Scholar no.', 'Score', hasCoding ? 'Solved' : '', 'Minutes', 'Finished by', tracking ? 'Integrity' : ''].map(
                  (h, i) => (
                    <th key={i} className="border-b border-line px-4 py-3 font-semibold">
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {r.data.rows.map((row) => (
                <tr key={row.user_id}>
                  <td className="narrow nums border-b border-line px-4 py-3 text-xl font-bold">{row.rank}</td>
                  <td className="border-b border-line px-4 py-3">
                    <div className="font-semibold">{row.name}</div>
                    <div className="text-sm text-muted">{row.email}</div>
                  </td>
                  <td className="nums border-b border-line px-4 py-3">{row.scholar_no ?? '—'}</td>
                  <td className="nums border-b border-line px-4 py-3 font-bold">{row.score}</td>
                  <td className="nums border-b border-line px-4 py-3">{hasCoding ? row.solved_count : ''}</td>
                  <td className="nums border-b border-line px-4 py-3">{row.minutes}</td>
                  <td className="border-b border-line px-4 py-3">
                    {row.submit_reason === 'TIME_UP'
                      ? 'Time ran out'
                      : row.submit_reason === 'ADMIN'
                        ? 'Admin'
                        : row.submit_reason === 'VIOLATIONS'
                          ? 'Rules (auto)'
                          : 'Student'}
                  </td>
                  <td className="border-b border-line px-4 py-3">
                    <Link to={`/admin/exams/${id}/attempts/${row.attempt_id}`} className="flex flex-col no-underline">
                      {row.disqualified ? (
                        <span className="w-fit rounded-full bg-danger-soft px-2.5 py-0.5 text-sm font-bold text-danger">Disqualified</span>
                      ) : tracking ? (
                        <span className="nums text-sm">Score {row.integrity_score}</span>
                      ) : (
                        <span className="text-sm">Report</span>
                      )}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PlagiarismPanel examId={id} />
      {showSubs && <SubmissionsDialog examId={id} onClose={() => setShowSubs(false)} />}
    </div>
  );
}

function SubmissionsDialog({ examId, onClose }) {
  const q = useQuery({ queryKey: ['subs-admin', examId], queryFn: () => get(`/admin/assessments/${examId}/submissions`), refetchInterval: 5000 });
  const [open, setOpen] = useState(null);
  return (
    <Modal title="Code submissions" onClose={onClose} wide>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorBox error={q.error} />
      ) : q.data.submissions.length === 0 ? (
        <p className="text-muted">No code submitted yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {q.data.submissions.map((s) => (
            <li key={s.id} className="rounded-lg border border-line">
              <button
                className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left"
                onClick={() => setOpen(open === s.id ? null : s.id)}
                aria-expanded={open === s.id}
              >
                <span className="font-semibold">{s.name}</span>
                <span className="text-muted">
                  {s.question} · {LANGUAGE_NAMES[s.language]} · {dateTimeOf(s.createdAt)}
                </span>
                <span className="flex-1" />
                <span className={s.status === 'ACCEPTED' ? 'font-semibold text-brand-ink' : 'text-sub'}>
                  {VERDICT_TEXT[s.status] ?? s.status}
                  {s.total != null ? ` ${s.passed}/${s.total}` : ''}
                </span>
                <span className="nums w-16 text-right font-bold">{s.marks ?? '—'}</span>
              </button>
              {open === s.id && (
                <pre className="max-h-80 overflow-auto border-t border-line bg-[#1E1E1E] p-4 font-mono text-[13px] text-[#F3F3F3]">{s.code}</pre>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
