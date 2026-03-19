// Analytics tab: how scores spread and how each question behaved, from the submitted attempts.
import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get } from '../../lib/api';
import { Card, Empty, ErrorBox, Loading, Markdown } from '../../components/ui';
import type { AdminExamDetail } from './Exam';

type Analytics = {
  summary: { submitted: number; average: number; median: number; highest: number; lowest: number; passed: number | null };
  histogram: { from: number; to: number; count: number }[];
  questions: {
    n: number; id: string; title: string; type: string; difficulty: string; topic: string; marks: number; section: string | null;
    shownTo: number; answered: number; correctPercent: number | null; skipPercent: number | null; avgMarks: number | null; avgSeconds: number | null;
    options: { bodyMd: string; isCorrect: boolean; picked: number }[];
  }[];
  toppers: { title: string; top: { name: string; scholarNo: string | null; marks: number }[] }[];
};

const secs = (s: number | null) => (s == null ? '–' : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);

export function ExamAnalytics({ exam }: { exam: AdminExamDetail }) {
  const q = useQuery({ queryKey: ['analytics', exam.assessment.id], queryFn: () => get<Analytics>(`/admin/assessments/${exam.assessment.id}/analytics`) });
  const [openQ, setOpenQ] = useState<string | null>(null);
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  if (!d.summary.submitted) return <Empty title="No submissions yet">Analytics appear once students finish the exam.</Empty>;
  const maxCount = Math.max(1, ...d.histogram.map((b) => b.count));
  const tiles: [string, string | number][] = [
    ['Finished', d.summary.submitted], ['Average score', d.summary.average], ['Median', d.summary.median],
    ['Highest', d.summary.highest], ['Lowest', d.summary.lowest],
    ...(d.summary.passed != null ? [['Passed', `${d.summary.passed} of ${d.summary.submitted}`] as [string, string]] : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-4">
        {tiles.map(([label, value]) => (
          <Card key={label} className="!p-5">
            <div className="text-[15px] text-muted">{label}</div>
            <div className="narrow nums text-4xl font-bold">{value}</div>
          </Card>
        ))}
      </div>

      <Card>
        <h2 className="wide mb-1 text-xl font-bold">Score spread</h2>
        <p className="mb-5 text-muted">How many students scored in each band, as a percentage of their paper's marks.</p>
        <div className="flex h-56 items-end gap-[2px] border-b border-line-strong" role="img" aria-label="Score spread histogram">
          {d.histogram.map((b) => (
            <div key={b.from} className="group relative flex h-full flex-1 flex-col justify-end">
              {b.count > 0 && <div className="mb-1 text-center text-sm text-sub nums">{b.count}</div>}
              <div className="rounded-t-[4px] bg-brand transition-opacity group-hover:opacity-80" style={{ height: `${(b.count / maxCount) * 85}%`, minHeight: b.count ? 3 : 0 }} />
              <div className="pointer-events-none absolute -top-9 left-1/2 z-10 hidden -translate-x-1/2 rounded-md bg-ink px-2.5 py-1 text-sm whitespace-nowrap text-white group-hover:block">
                {b.from}–{b.to}%: {b.count} student{b.count === 1 ? '' : 's'}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex gap-[2px] text-center text-sm text-muted">
          {d.histogram.map((b) => <div key={b.from} className="flex-1">{b.from}%</div>)}
        </div>
      </Card>

      <Card>
        <h2 className="wide mb-1 text-xl font-bold">Question by question</h2>
        <p className="mb-4 text-muted">A very low right % may mean a hard question, or a wrong answer key. Click a choice question to see which options students picked.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-[15px] text-muted">
              <tr className="border-b border-line">
                <th className="py-2 pr-3">#</th><th className="py-2 pr-3">Question</th><th className="py-2 pr-3">Shown to</th>
                <th className="py-2 pr-3 min-w-44">Got full marks</th><th className="py-2 pr-3">Skipped</th><th className="py-2 pr-3">Avg marks</th><th className="py-2">Avg time</th>
              </tr>
            </thead>
            <tbody>
              {d.questions.map((x) => (
                <Fragment key={x.id}>
                  <tr className={`border-b border-line ${x.options.length ? 'cursor-pointer hover:bg-paper' : ''}`} onClick={() => x.options.length && setOpenQ(openQ === x.id ? null : x.id)}>
                    <td className="py-2.5 pr-3 nums font-bold">{x.n}</td>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold">{x.title}</div>
                      <div className="text-sm text-muted">{x.type.toLowerCase()} · {x.difficulty.toLowerCase()}{x.section ? ` · ${x.section}` : ''}</div>
                    </td>
                    <td className="py-2.5 pr-3 nums">{x.shownTo}</td>
                    <td className="py-2.5 pr-3">
                      {x.correctPercent == null ? '–' : (
                        <div className="flex items-center gap-2">
                          <div className="h-2 w-24 rounded-full bg-soft"><div className="h-2 rounded-full bg-brand" style={{ width: `${x.correctPercent}%` }} /></div>
                          <span className="nums">{x.correctPercent}%</span>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 nums">{x.skipPercent == null ? '–' : `${x.skipPercent}%`}</td>
                    <td className="py-2.5 pr-3 nums">{x.avgMarks ?? '–'} / {x.marks}</td>
                    <td className="py-2.5 nums">{secs(x.avgSeconds)}</td>
                  </tr>
                  {openQ === x.id && (
                    <tr className="border-b border-line bg-paper">
                      <td />
                      <td colSpan={6} className="py-3">
                        <ul className="flex flex-col gap-1.5">
                          {x.options.map((o, i) => (
                            <li key={i} className="flex items-center gap-3">
                              <span className="w-6 font-bold">{'ABCDEFGHIJ'[i]}</span>
                              <div className="h-2 w-32 flex-none rounded-full bg-soft"><div className="h-2 rounded-full bg-brand" style={{ width: `${x.shownTo ? (o.picked / x.shownTo) * 100 : 0}%` }} /></div>
                              <span className="w-10 nums">{o.picked}</span>
                              <Markdown className="min-w-0 flex-1">{o.bodyMd}</Markdown>
                              {o.isCorrect && <span className="text-sm font-semibold text-brand-ink">Right answer</span>}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-4">
        {d.toppers.map((g) => (
          <Card key={g.title}>
            <h2 className="wide mb-3 text-lg font-bold">Top in {g.title}</h2>
            <ol className="flex flex-col gap-1.5">
              {g.top.map((t, i) => (
                <li key={i} className="flex justify-between gap-3"><span>{i + 1}. {t.name}{t.scholarNo ? <span className="text-muted"> · {t.scholarNo}</span> : null}</span><strong className="nums">{t.marks}</strong></li>
              ))}
            </ol>
          </Card>
        ))}
      </div>
    </div>
  );
}
