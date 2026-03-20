import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useNow } from '../lib/useNow';
import { dateOf, timeOf, untilText } from '../lib/time';

import { Button, ErrorBox, Input, Loading, PhaseBadge } from '../components/ui';
import { Header, participantLinks } from '../components/Header';

export function DashboardPage() {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ['my-assessments'],
    queryFn: () => get('/assessments'),
    refetchInterval: 30_000,
  });
  const now = useNow();
  const list = q.data?.assessments ?? [];
  const open = list.filter((a) => (a.phase === 'LIVE' || a.phase === 'UPCOMING') && !a.attempt?.submittedAt);
  const next = open[0];
  const later = open.slice(1);
  const finished = list.filter((a) => a.attempt?.submittedAt || a.phase === 'ENDED' || a.phase === 'ARCHIVED');
  const first = user?.name.split(' ')[0];

  return (
    <div className="min-h-screen">
      <Header links={participantLinks} />
      <main className="mx-auto max-w-[1200px] px-8 pt-10 pb-16 max-sm:px-4">
        {q.isPending ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} />
        ) : (
          <>
            {next ? (
              <NextExam a={next} now={now} first={first} />
            ) : (
              <section className="mb-12 rounded-xl bg-brand-dark px-12 py-11 text-white max-sm:px-6">
                <p className="mb-2 text-lg text-on-dark">Hello, {first}</p>
                <h1 className="wide text-4xl leading-tight font-bold">No exams coming up</h1>
                <p className="mt-3 text-on-dark">If an organiser gave you an exam code, enter it below.</p>
              </section>
            )}
            <div className="flex flex-wrap items-start gap-12">
              <section aria-labelledby="up" className="min-w-0 flex-[999_1_560px]">
                <h2 id="up" className="wide mb-2 text-2xl font-bold">
                  Coming up
                </h2>
                {later.length === 0 && <p className="border-b border-[#B7D0C6] py-5 text-muted">Nothing else is scheduled for you yet.</p>}
                {later.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-[#B7D0C6] py-5">
                    <div className="w-16 flex-none">
                      <div className="narrow text-3xl leading-none font-bold">{a.startsAt ? new Date(a.startsAt).getDate() : '—'}</div>
                      <div className="text-[15px] text-muted">
                        {a.startsAt ? new Date(a.startsAt).toLocaleDateString(undefined, { month: 'long' }) : ''}
                      </div>
                    </div>
                    <div className="min-w-0 flex-[1_1_260px]">
                      <div className="text-lg font-bold">{a.title}</div>
                      <div className="text-base text-muted">
                        {a.durationMinutes} minutes, starts {timeOf(a.startsAt)}
                      </div>
                    </div>
                    <Link
                      to={`/exams/${a.id}`}
                      className="inline-flex min-h-11 items-center rounded-md border-[1.5px] border-dot bg-soft px-4 font-semibold text-brand-dark no-underline"
                    >
                      Registered · Details
                    </Link>
                  </div>
                ))}
              </section>
              <JoinBox />
            </div>
            <section className="mt-12" aria-labelledby="fin">
              <h2 id="fin" className="wide mb-4 text-2xl font-bold">
                Finished
              </h2>
              {finished.length === 0 ? (
                <p className="text-muted">Your finished exams and results will appear here.</p>
              ) : (
                <div className="relative overflow-x-auto rounded-xl bg-white">
                  <table className="w-full min-w-[620px] border-separate border-spacing-0">
                    <thead>
                      <tr className="text-left text-[15px] text-muted">
                        <th className="w-2/5 border-b border-line px-6 py-3.5 font-semibold">Exam</th>
                        <th className="border-b border-line px-6 py-3.5 font-semibold">Date</th>
                        <th className="border-b border-line px-6 py-3.5 text-right font-semibold">Score</th>
                        <th className="border-b border-line px-6 py-3.5 text-right font-semibold">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {finished.map((a) => (
                        <tr key={a.id}>
                          <th scope="row" className="border-b border-line px-6 py-4 text-left font-semibold">
                            {a.title}
                          </th>
                          <td className="border-b border-line px-6 py-4">{dateOf(a.startsAt)}</td>
                          <td className="nums border-b border-line px-6 py-4 text-right">
                            {!a.attempt ? (
                              <span className="text-muted">Not attempted</span>
                            ) : a.resultsPublished ? (
                              a.score
                            ) : (
                              <span className="text-muted">Not published yet</span>
                            )}
                          </td>
                          <td className="border-b border-line px-6 py-4 text-right">
                            {a.resultsPublished && (
                              <Link to={`/exams/${a.id}/result`} className="font-semibold">
                                See result
                              </Link>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function NextExam({ a, now, first }) {
  const startsIn = a.startsAt ? (Date.parse(a.startsAt) - now) / 1000 : 0;
  const live = a.phase === 'LIVE' || startsIn <= 0;
  const inProgress = !!a.attempt && !a.attempt.submittedAt;
  return (
    <section aria-labelledby="next" className="mb-12 overflow-hidden rounded-xl bg-brand-dark text-white">
      <div className="flex flex-wrap items-end justify-between gap-x-12 gap-y-8 px-12 pt-11 pb-9 max-sm:px-6">
        <div className="min-w-0 flex-[1_1_440px]">
          <p className="mb-2.5 text-lg text-on-dark">{live ? `Your exam is open, ${first}` : `Your next exam, ${first}`}</p>
          <h1 id="next" className="mb-3.5 text-5xl leading-[1.1] font-bold max-sm:text-4xl" style={{ fontStretch: '114%' }}>
            {a.title}
          </h1>
          <p className="mb-7 text-on-dark">{a.durationMinutes} minutes once you start.</p>
          <Link
            to={inProgress ? `/attempts/${a.attempt.id}` : `/exams/${a.id}`}
            className="inline-flex min-h-[54px] items-center rounded-md bg-amber px-7 font-bold text-ink no-underline hover:text-ink"
          >
            {inProgress ? 'Continue your exam' : live ? 'Go to the exam' : 'Read the instructions'}
          </Link>
        </div>
        {!live && (
          <div>
            <div className="text-lg text-on-dark">Starts in</div>
            <div className="narrow nums text-[112px] leading-none font-bold max-sm:text-7xl">{untilText(startsIn)}</div>
          </div>
        )}
      </div>
      <div className="grid grid-cols-3 border-t border-[#2B5C50] max-sm:grid-cols-1">
        <div className="border-r border-[#2B5C50] py-4 pr-4 pl-12 max-sm:pl-6">
          <div className="text-xl font-bold">
            {dateOf(a.startsAt)}, {timeOf(a.startsAt)}
          </div>
          <div className="text-base text-on-dark">Exam opens</div>
        </div>
        <div className="border-r border-[#2B5C50] px-6 py-4">
          <div className="text-xl font-bold">{a.durationMinutes} minutes</div>
          <div className="text-base text-on-dark">From when you press Start</div>
        </div>
        <div className="px-6 py-4">
          <div className="text-xl font-bold">{timeOf(a.endsAt)}</div>
          <div className="text-base text-on-dark">Exam closes for everyone</div>
        </div>
      </div>
    </section>
  );
}

function JoinBox() {
  const [code, setCode] = useState('');
  const nav = useNavigate();
  const qc = useQueryClient();
  const join = useMutation({
    mutationFn: () => post('/assessments/join', { code: code.trim() }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['my-assessments'] });
      nav(`/exams/${r.id}`);
    },
  });
  const submit = (e) => {
    e.preventDefault();
    join.mutate();
  };
  return (
    <section aria-labelledby="code" className="min-w-0 flex-[1_1_300px] rounded-xl bg-white p-7">
      <h2 id="code" className="wide mb-1.5 text-xl font-bold">
        Have an exam code?
      </h2>
      <form onSubmit={submit}>
        <label htmlFor="join-code" className="mb-3.5 block text-base text-sub">
          Enter the code your organiser gave you.
        </label>
        <div className="flex gap-2.5">
          <Input
            id="join-code"
            placeholder="CRUX27"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            maxLength={12}
            className="font-semibold tracking-[.06em] uppercase"
          />
          <Button type="submit" variant="dark" busy={join.isPending} disabled={code.trim().length < 4}>
            Join
          </Button>
        </div>
        {join.error && (
          <div className="mt-3">
            <ErrorBox error={join.error} />
          </div>
        )}
      </form>
    </section>
  );
}
