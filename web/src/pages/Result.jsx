import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api';
import { Card, ErrorBox, Loading, Markdown } from '../components/ui';
import { Header, participantLinks } from '../components/Header';

export function ResultPage() {
  const { id } = useParams();
  const r = useQuery({ queryKey: ['result', id], queryFn: () => get(`/assessments/${id}/result`) });
  const b = useQuery({ queryKey: ['board', id], queryFn: () => get(`/assessments/${id}/leaderboard`) });
  // Only succeeds when this exam gives certificates and this student earned one.
  const cert = useQuery({ queryKey: ['certificate', id], queryFn: () => get(`/assessments/${id}/certificate`), retry: false });
  return (
    <div className="min-h-screen">
      <Header links={participantLinks} />
      <main className="mx-auto max-w-[1100px] px-8 pt-10 pb-16 max-sm:px-4">
        <Link to="/" className="font-semibold">
          ← Dashboard
        </Link>
        {r.isPending ? (
          <Loading />
        ) : r.error ? (
          <div className="mt-6">
            <ErrorBox error={r.error} />
          </div>
        ) : !r.data.attempted ? (
          <p className="mt-6">You did not take this exam.</p>
        ) : (
          <>
            <section className="mt-4 mb-10 flex flex-wrap items-end gap-x-14 gap-y-6 rounded-xl bg-brand-dark px-12 py-10 text-white max-sm:px-6">
              <div className="flex-[1_1_320px]">
                <p className="text-lg text-on-dark">Your result</p>
                <h1 className="text-4xl leading-tight font-bold" style={{ fontStretch: '114%' }}>
                  {r.data.title}
                </h1>
                {r.data.passed != null && (
                  <p className="mt-3 inline-block rounded-md bg-white/10 px-3 py-1">{r.data.passed ? 'Passed' : 'Below the passing mark'}</p>
                )}
                {cert.isSuccess && (
                  <div>
                    <Link
                      to={`/exams/${id}/certificate`}
                      className="mt-4 inline-flex min-h-12 items-center rounded-md bg-amber px-6 font-bold text-ink no-underline"
                    >
                      Open your certificate
                    </Link>
                  </div>
                )}
              </div>
              <div>
                <div className="text-on-dark">Score</div>
                <div className="narrow nums text-7xl font-bold">
                  {r.data.score}
                  <span className="text-3xl text-on-dark"> / {r.data.totalMarks}</span>
                </div>
              </div>
              {r.data.rank && (
                <div>
                  <div className="text-on-dark">Rank</div>
                  <div className="narrow nums text-7xl font-bold">
                    {r.data.rank}
                    <span className="text-3xl text-on-dark"> of {r.data.outOf}</span>
                  </div>
                </div>
              )}
            </section>
            <div className="flex flex-wrap items-start gap-10">
              <section className="min-w-0 flex-[999_1_520px]">
                <h2 className="wide mb-4 text-2xl font-bold">Question by question</h2>
                <div className="flex flex-col gap-3">
                  {r.data.questions.map((q) => (
                    <Card key={q.n} className="!p-5">
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="font-bold">
                          {q.n}. {q.title}
                        </div>
                        <div className={`nums font-bold ${q.awarded > 0 ? 'text-brand-ink' : q.awarded < 0 ? 'text-danger' : 'text-muted'}`}>
                          {q.awarded > 0 ? '+' : ''}
                          {q.awarded} / {q.marks}
                        </div>
                      </div>
                      {q.tests && (
                        <div className="mt-1 text-sub">
                          {q.tests.passed} of {q.tests.total} tests passed in your best submission
                        </div>
                      )}
                      {q.typed && (
                        <div className="mt-1 text-sub">
                          Your answer: <strong className="text-ink">{q.typed.yours || '(blank)'}</strong> · Right answer:{' '}
                          <strong className="text-ink">{q.typed.correct}</strong>
                        </div>
                      )}
                      {q.options.length > 0 && (
                        <ul className="mt-3 flex flex-col gap-1.5">
                          {q.options.map((o, i) => (
                            <li
                              key={i}
                              className={`flex items-center gap-3 rounded-md px-3 py-1.5 ${o.isCorrect ? 'bg-mint' : o.picked ? 'bg-danger-soft' : ''}`}
                            >
                              <span
                                className={`h-5 w-5 flex-none rounded-full border-2 ${o.picked ? 'border-ink bg-ink' : 'border-dot'}`}
                                aria-hidden="true"
                              />
                              <Markdown className="min-w-0 flex-1">{o.bodyMd}</Markdown>
                              <span className="text-sm text-muted">{o.isCorrect ? 'Right answer' : o.picked ? 'Your choice' : ''}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Card>
                  ))}
                </div>
              </section>
              <section className="min-w-0 flex-[1_1_320px]">
                <h2 className="wide mb-4 text-2xl font-bold">Leaderboard</h2>
                {b.data && (
                  <ol className="overflow-hidden rounded-xl bg-white">
                    {b.data.rows.map((row, i) => (
                      <li
                        key={i}
                        className={`flex items-center gap-3 border-b border-line px-5 py-3 last:border-0 ${row.me ? 'bg-amber-soft font-bold' : ''}`}
                      >
                        <span className="narrow nums w-8 text-xl font-bold">{row.rank}</span>
                        <span className="min-w-0 flex-1 truncate">
                          {row.name}
                          {row.me ? ' (you)' : ''}
                        </span>
                        <span className="nums">{row.score}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
