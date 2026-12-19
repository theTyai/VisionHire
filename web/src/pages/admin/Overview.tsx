import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../../lib/api';
import { dateTimeOf, timeOf } from '../../lib/time';
import { Card, ErrorBox, Loading, PhaseBadge } from '../../components/ui';
import { Header, adminLinks } from '../../components/Header';
import type { AdminExamRow } from './Exams';

type Overview = { participants: number; running: number; judge: { queued: number; running: number; judgeLastSeen: string | null; judges: { name: string; seen: string }[] } };

export function AdminOverview() {
  const o = useQuery({ queryKey: ['admin-overview'], queryFn: () => get<Overview>('/admin/overview'), refetchInterval: 10_000 });
  const ex = useQuery({ queryKey: ['admin-exams'], queryFn: () => get<{ assessments: AdminExamRow[] }>('/admin/assessments'), refetchInterval: 30_000 });
  const live = ex.data?.assessments.filter((a) => a.phase === 'LIVE') ?? [];
  const upcoming = ex.data?.assessments.filter((a) => a.phase === 'UPCOMING') ?? [];
  const judgeOk = o.data?.judge.judgeLastSeen && Date.now() - Date.parse(o.data.judge.judgeLastSeen) < 30_000;
  return (
    <div className="min-h-screen">
      <Header links={adminLinks} />
      <main className="mx-auto max-w-[1200px] px-8 pt-10 pb-16">
        <h1 className="mb-8 text-4xl font-bold" style={{ fontStretch: '114%' }}>Overview</h1>
        {o.error && <ErrorBox error={o.error} />}
        <div className="mb-10 grid grid-cols-4 gap-4 max-md:grid-cols-2">
          <Stat label="Participants" value={o.data?.participants} />
          <Stat label="Writing an exam now" value={o.data?.running} />
          <Stat label="Code waiting for the judge" value={o.data ? o.data.judge.queued + o.data.judge.running : undefined} />
          <Card className="!p-5">
            <div className="text-[15px] text-muted">Judge</div>
            <div className={`mt-1 text-xl font-bold ${judgeOk ? 'text-brand-ink' : 'text-danger'}`}>{judgeOk ? 'Connected' : 'Not connected'}</div>
            <div className="text-sm text-muted">{o.data?.judge.judgeLastSeen ? `Last seen ${timeOf(o.data.judge.judgeLastSeen)}` : 'Only needed for coding questions'}</div>
          </Card>
        </div>
        {ex.isPending ? <Loading /> : (
          <div className="grid grid-cols-2 gap-8 max-md:grid-cols-1">
            <section>
              <h2 className="wide mb-3 text-2xl font-bold">Live now</h2>
              {live.length === 0 ? <p className="text-muted">No exam is running.</p> : live.map((a) => <ExamLine key={a.id} a={a} to={`/admin/exams/${a.id}/live`} />)}
            </section>
            <section>
              <h2 className="wide mb-3 text-2xl font-bold">Coming up</h2>
              {upcoming.length === 0 ? <p className="text-muted">Nothing scheduled. <Link to="/admin/exams">Create an exam</Link>.</p> : upcoming.map((a) => <ExamLine key={a.id} a={a} to={`/admin/exams/${a.id}`} />)}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

function Stat({ label, value }: { label: string; value?: number }) {
  return (
    <Card className="!p-5">
      <div className="text-[15px] text-muted">{label}</div>
      <div className="narrow nums text-5xl font-bold">{value ?? '—'}</div>
    </Card>
  );
}

function ExamLine({ a, to }: { a: AdminExamRow; to: string }) {
  return (
    <Link to={to} className="mb-3 flex items-center justify-between gap-4 rounded-xl bg-white px-5 py-4 text-ink no-underline hover:shadow-[inset_0_0_0_2px_#0D6F56]">
      <div>
        <div className="font-bold">{a.title}</div>
        <div className="text-[15px] text-muted">{dateTimeOf(a.startsAt)} · {a.registered} registered · {a.submitted} submitted</div>
      </div>
      <PhaseBadge phase={a.phase} />
    </Link>
  );
}
