// The live room. Each registered student is a bubble, so a group dropping offline together stands out.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api';
import { useNow } from '../../lib/useNow';
import { clock, timeOf } from '../../lib/time';
import { Button, Card, ErrorBox, Field, Input, Loading, Modal } from '../../components/ui';
import type { AdminExamDetail } from './Exam';
import { Link } from 'react-router-dom';
import { LEVEL_STYLE, type IntegrityLevel, type ProctoringSettings } from '../../lib/proctoring';

type Person = {
  userId: string; name: string; email: string; scholarNo: string | null; attemptId: string | null; startedAt: string | null; endsAt: string | null;
  submittedAt: string | null; submitReason: string | null; lastSeenAt: string | null; deviceNo: number | null; tabSwitches: number | null;
  pastes: number | null; fullscreenExits: number | null; awayMs: number | null; integrityScore: number | null; disqualified: boolean | null;
  integrity: IntegrityLevel | null; answered: number; state: 'NOT_STARTED' | 'ACTIVE' | 'OFFLINE' | 'SUBMITTED';
};
type Live = {
  questionCount: number;
  totals: { flagged: number; registered: number; notStarted: number; active: number; offline: number; submitted: number };
  judge: { queued: number; running: number; judgeLastSeen: string | null };
  assessment: { endsAt: string | null; proctoring: ProctoringSettings };
  people: Person[];
};

const STATE: Record<Person['state'], { label: string; dot: string }> = {
  ACTIVE: { label: 'Writing', dot: 'bg-brand border-brand' },
  OFFLINE: { label: 'Offline', dot: 'bg-amber border-[#B45309]' },
  SUBMITTED: { label: 'Submitted', dot: 'bg-ink border-ink' },
  NOT_STARTED: { label: 'Not started', dot: 'bg-white border-line-strong' },
};

export function ExamLive({ exam }: { exam: AdminExamDetail }) {
  const id = exam.assessment.id;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['live', id], queryFn: () => get<Live>(`/admin/assessments/${id}/live`), refetchInterval: 5000 });
  const [filter, setFilter] = useState<Person['state'] | 'ALL' | 'FLAGGED'>('ALL');
  const [selected, setSelected] = useState<Person | null>(null);
  const [extending, setExtending] = useState<null | { userIds?: string[]; label: string }>(null);
  const now = useNow();
  const refresh = () => qc.invalidateQueries({ queryKey: ['live', id] });
  const people = useMemo(() => (q.data?.people ?? []).filter((p) => filter === 'ALL' || (filter === 'FLAGGED' ? p.integrity === 'RED' || p.integrity === 'AMBER' : p.state === filter)), [q.data, filter]);

  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const t = q.data.totals;
  const tracking = q.data.assessment.proctoring.trackEvents;
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter">
          {([['ALL', `Everyone ${t.registered}`], ['ACTIVE', `Writing ${t.active}`], ['OFFLINE', `Offline ${t.offline}`], ['SUBMITTED', `Submitted ${t.submitted}`], ['NOT_STARTED', `Not started ${t.notStarted}`], ...(q.data.assessment.proctoring.trackEvents ? [['FLAGGED', `Flagged ${t.flagged}`] as const] : [])] as const).map(([k, label]) => (
            <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k}
              className={`flex items-center gap-2 rounded-full border-[1.5px] px-3.5 py-1.5 font-semibold ${filter === k ? 'border-brand bg-mint' : 'border-line bg-white'}`}>
              {k !== 'ALL' && k !== 'FLAGGED' && <span className={`h-3 w-3 rounded-full border-2 ${STATE[k].dot}`} />}{k === 'FLAGGED' && <span className="h-3 w-3 rounded-full bg-danger" />}{label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4">
          <span className="text-[15px] text-muted">Closes {timeOf(q.data.assessment.endsAt)} · Judge queue {q.data.judge.queued + q.data.judge.running}</span>
          <Button variant="amber" onClick={() => setExtending({ label: 'everyone still writing' })}>Add time for everyone</Button>
        </div>
      </div>
      <Card className="mb-6">
        <div className="flex flex-wrap gap-2" aria-label="Students">
          {people.map((p) => (
            <button key={p.userId} title={`${p.name} · ${STATE[p.state].label}`} aria-label={`${p.name}, ${STATE[p.state].label}`} onClick={() => setSelected(p)}
              className={`h-7 w-7 rounded-full border-2 ${STATE[p.state].dot} ${selected?.userId === p.userId ? 'ring-3 ring-amber ring-offset-1' : ''}`} />
          ))}
          {people.length === 0 && <p className="text-muted">Nobody in this group.</p>}
        </div>
      </Card>
      <div className="relative overflow-x-auto rounded-xl bg-white">
        <table className="w-full min-w-[820px] border-separate border-spacing-0 text-left">
          <thead><tr className="text-[15px] text-muted">{['Name', 'State', 'Answered', 'Time left', 'Last seen', tracking ? 'Integrity' : '', ''].map((h, i) => <th key={i} className="border-b border-line px-4 py-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.userId} className={selected?.userId === p.userId ? 'bg-amber-soft' : ''}>
                <td className="border-b border-line px-4 py-3"><div className="font-semibold">{p.name}</div><div className="text-sm text-muted">{p.scholarNo ?? p.email}</div></td>
                <td className="border-b border-line px-4 py-3"><span className="flex items-center gap-2"><span className={`h-3 w-3 rounded-full border-2 ${STATE[p.state].dot}`} />{STATE[p.state].label}{p.submitReason === 'TIME_UP' ? ' (time)' : p.submitReason === 'ADMIN' ? ' (by admin)' : p.submitReason === 'VIOLATIONS' ? ' (rules)' : ''}</span></td>
                <td className="nums border-b border-line px-4 py-3">{p.attemptId ? `${p.answered} / ${q.data.questionCount}` : '—'}</td>
                <td className="nums border-b border-line px-4 py-3">{p.endsAt && !p.submittedAt ? clock((Date.parse(p.endsAt) - now) / 1000) : '—'}</td>
                <td className="border-b border-line px-4 py-3">{p.lastSeenAt && !p.submittedAt ? timeOf(p.lastSeenAt) : '—'}</td>
                <td className="border-b border-line px-4 py-3">{tracking && p.integrity ? (
                  <Link to={`/admin/exams/${id}/attempts/${p.attemptId}`} className="flex flex-col no-underline" title="Open the integrity report">
                    <span className={`w-fit rounded-full px-2.5 py-0.5 text-sm font-bold ${LEVEL_STYLE[p.integrity].cls}`}>{p.disqualified ? 'Disqualified' : LEVEL_STYLE[p.integrity].text}</span>
                    <span className="nums mt-0.5 text-sm text-muted">{p.tabSwitches} tab · {p.pastes} paste · {p.fullscreenExits} fullscreen</span>
                  </Link>
                ) : p.attemptId ? <Link to={`/admin/exams/${id}/attempts/${p.attemptId}`} className="text-sm">Report</Link> : ''}</td>
                <td className="border-b border-line px-4 py-3 text-right"><StudentActions p={p} onExtend={() => setExtending({ userIds: [p.userId], label: p.name })} onDone={refresh} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {extending && <ExtendDialog examId={id} target={extending} onClose={() => setExtending(null)} onDone={() => { setExtending(null); refresh(); }} />}
    </div>
  );
}

function StudentActions({ p, onExtend, onDone }: { p: Person; onExtend: () => void; onDone: () => void }) {
  const submit = useMutation({ mutationFn: () => post(`/admin/attempts/${p.attemptId}/submit`), onSuccess: onDone });
  const warn = useMutation({ mutationFn: (text: string) => post(`/admin/attempts/${p.attemptId}/message`, { text }), onSuccess: onDone });
  const reopen = useMutation({ mutationFn: (minutes: number) => post(`/admin/attempts/${p.attemptId}/reopen`, { minutes }), onSuccess: onDone });
  if (!p.attemptId) return null;
  if (p.submittedAt) {
    return <Button size="sm" variant="ghost" busy={reopen.isPending} onClick={() => {
      const m = Number(prompt(`Reopen ${p.name}'s exam. How many minutes should they get?`, '10'));
      if (m > 0) reopen.mutate(Math.min(240, Math.round(m)));
    }}>Reopen</Button>;
  }
  return (
    <span className="flex justify-end gap-1">
      <Button size="sm" variant="outline" onClick={onExtend}>Add time</Button>
      <Button size="sm" variant="ghost" busy={warn.isPending} onClick={() => { const m = prompt(`Message to ${p.name}. It appears on their screen within 15 seconds.`, 'Please keep your eyes on your own screen.'); if (m?.trim()) warn.mutate(m.trim()); }}>Message</Button>
      <Button size="sm" variant="ghost" busy={submit.isPending} onClick={() => { if (confirm(`Submit ${p.name}'s exam now?`)) submit.mutate(); }}>Submit</Button>
    </span>
  );
}

function ExtendDialog({ examId, target, onClose, onDone }: { examId: string; target: { userIds?: string[]; label: string }; onClose: () => void; onDone: () => void }) {
  const [minutes, setMinutes] = useState(10);
  const extend = useMutation({ mutationFn: () => post<{ changed: number }>(`/admin/assessments/${examId}/extend`, { minutes, userIds: target.userIds }), onSuccess: onDone });
  return (
    <Modal title={`Add time for ${target.label}`} onClose={onClose}>
      <p className="mb-4 text-sub">Their clock updates within 15 seconds and they see a notice. If this runs past the closing time, the closing time moves too.</p>
      <ErrorBox error={extend.error} />
      <Field label="Minutes to add">{(id) => <Input id={id} type="number" min={1} max={240} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />}</Field>
      <div className="mt-5 flex gap-3"><Button busy={extend.isPending} onClick={() => extend.mutate()}>Add {minutes} minutes</Button><Button variant="ghost" onClick={onClose}>Cancel</Button></div>
    </Modal>
  );
}
