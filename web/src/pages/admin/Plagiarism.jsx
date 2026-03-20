// The plagiarism check: pairs of students whose code (or wrong answers) look alike, with both programs side by side.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api';
import { dateTimeOf } from '../../lib/time';
import { Button, Card, ErrorBox, Loading, Modal } from '../../components/ui';

export function PlagiarismPanel({ examId }) {
  const qc = useQueryClient();
  const [min, setMin] = useState(70);
  const [open, setOpen] = useState(null);
  const q = useQuery({ queryKey: ['plagiarism', examId, min], queryFn: () => get(`/admin/assessments/${examId}/plagiarism?min=${min}`) });
  const run = useMutation({
    mutationFn: () => post(`/admin/assessments/${examId}/plagiarism/run`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['plagiarism', examId] }),
  });
  return (
    <Card className="mt-8">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="wide text-xl font-bold">Plagiarism check</h2>
          <p className="max-w-[70ch] text-[15px] text-muted">
            Compares every pair of students. Code is matched even if variables are renamed or it is reformatted; starter code everyone shares is
            ignored. Choice answers are flagged when two students picked the same wrong answers on many questions. It shows evidence; you decide.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-[15px]">
            Show from
            <select
              value={min}
              onChange={(e) => setMin(Number(e.target.value))}
              className="rounded-md border border-line-strong bg-white px-2 py-1.5"
            >
              {[60, 70, 80, 90].map((n) => (
                <option key={n} value={n}>
                  {n}%
                </option>
              ))}
            </select>
          </label>
          <Button busy={run.isPending} onClick={() => run.mutate()}>
            {q.data?.checkedAt ? 'Check again' : 'Run the check'}
          </Button>
        </div>
      </div>
      <ErrorBox error={run.error ?? q.error} />
      {q.isPending ? (
        <Loading />
      ) : !q.data?.checkedAt ? (
        <p className="text-muted">Not run yet. Run it after the exam, once the judge has finished.</p>
      ) : q.data.pairs.length === 0 ? (
        <p className="font-semibold text-brand-ink">
          No pairs above {min}%. Checked {dateTimeOf(q.data.checkedAt)}.
        </p>
      ) : (
        <>
          <p className="mb-2 text-[15px] text-muted">
            Checked {dateTimeOf(q.data.checkedAt)}. {q.data.pairs.length} pair(s).
          </p>
          <ul className="flex flex-col divide-y divide-line">
            {q.data.pairs.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-4 py-2.5">
                <span className={`nums w-16 text-xl font-bold ${p.similarity >= 90 ? 'text-danger' : 'text-[#7A5300]'}`}>{p.similarity}%</span>
                <span className="min-w-0 flex-1">
                  <Link to={`/admin/exams/${examId}/attempts/${p.a.attemptId}`}>{p.a.name}</Link> and{' '}
                  <Link to={`/admin/exams/${examId}/attempts/${p.b.attemptId}`}>{p.b.name}</Link>
                  <span className="text-muted">
                    {' '}
                    ·{' '}
                    {p.kind === 'CODE'
                      ? `code, question ${p.questionNo}: ${p.question}`
                      : `same wrong answer on ${p.detail.sameWrong} of ${p.detail.bothWrong} questions both got wrong`}
                  </span>
                </span>
                {p.kind === 'CODE' && (
                  <Button size="sm" variant="outline" onClick={() => setOpen(p.id)}>
                    Compare
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {open != null && <CompareDialog pairId={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function CompareDialog({ pairId, onClose }) {
  const q = useQuery({ queryKey: ['pair', pairId], queryFn: () => get(`/admin/plagiarism/pairs/${pairId}`) });
  return (
    <Modal title={q.data ? `${q.data.similarity}% alike` : 'Compare'} onClose={onClose} wide>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorBox error={q.error} />
      ) : (
        <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
          {[q.data.a, q.data.b].map((s, i) => (
            <div key={i} className="min-w-0">
              <div className="mb-1 font-semibold">{s.name}</div>
              <pre className="max-h-[60vh] overflow-auto rounded-md bg-[#1E1E1E] p-3 font-mono text-[13px] text-[#F3F3F3]">
                {s.code ?? '(no code)'}
              </pre>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
