// One student's integrity report: counts, a timeline of everything recorded, and the organiser's decision.
// It prints cleanly (Ctrl+P → Save as PDF) for disputes.
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api';
import { dateTimeOf, timeOf } from '../../lib/time';
import { LEVEL_STYLE, type IntegrityLevel } from '../../lib/proctoring';
import { Button, Card, ErrorBox, Field, Loading, Notice, Textarea } from '../../components/ui';
import type { AdminExamDetail } from './Exam';

type Report = {
  assessment: { id: string; title: string };
  user: { name: string; email: string; scholarNo: string | null };
  attempt: {
    id: string; startedAt: string; endsAt: string; submittedAt: string | null; submitReason: string | null; score: number | null;
    tabSwitches: number; awayMs: number; fullscreenExits: number; pastes: number; integrityScore: number; ip: string | null;
    disqualified: boolean; reviewNote: string | null; adminMessage: string | null; level: IntegrityLevel;
  };
  byType: Record<string, number>;
  events: { id: number; type: string; text: string; weight: number; at: string; question: number | null; detail: Record<string, unknown> }[];
  snapshots?: { id: string; kind: string; takenAt: string; url: string; flags: string[] }[];
  similar?: { otherAttemptId: string; otherName: string; question: number | null; questionTitle: string; similarity: number }[];
};

const REASON: Record<string, string> = { STUDENT: 'by the student', TIME_UP: 'when time ran out', ADMIN: 'by an admin', VIOLATIONS: 'automatically for breaking the rules' };

export function IntegrityReport({ exam }: { exam: AdminExamDetail }) {
  const { attemptId } = useParams();
  const qc = useQueryClient();
  const key = ['integrity', attemptId];
  const q = useQuery({ queryKey: key, queryFn: () => get<Report>(`/admin/attempts/${attemptId}/integrity`), refetchInterval: 10_000 });
  const [note, setNote] = useState<string | null>(null);
  const [onlyFlags, setOnlyFlags] = useState(true);
  const review = useMutation({
    mutationFn: (disqualified: boolean) => post(`/admin/attempts/${attemptId}/review`, { disqualified, note: note ?? q.data?.attempt.reviewNote ?? '' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const { user, attempt: t, events } = q.data;
  const shown = onlyFlags ? events.filter((e) => e.weight > 0 || e.type === 'AUTO_SUBMITTED') : events;
  const level = LEVEL_STYLE[t.level];
  const stats: [string, string | number][] = [
    ['Integrity score', t.integrityScore], ['Tab switches', t.tabSwitches], ['Time away', `${Math.round(t.awayMs / 1000)} s`],
    ['Fullscreen exits', t.fullscreenExits], ['Pastes', t.pastes], ['Marks', t.score ?? '—'],
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <Link to={`/admin/exams/${exam.assessment.id}/live`} className="font-semibold">← Live room</Link>
        <Button variant="outline" onClick={() => window.print()}>Print or save as PDF</Button>
      </div>
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-[15px] text-muted">Integrity report · {exam.assessment.title}</div>
            <h2 className="wide text-3xl font-bold">{user.name}</h2>
            <div className="text-sub">{user.scholarNo ? `${user.scholarNo} · ` : ''}{user.email}{t.ip ? ` · IP ${t.ip}` : ''}</div>
            <div className="mt-1 text-[15px] text-muted">
              Started {dateTimeOf(t.startedAt)}. {t.submittedAt ? `Submitted ${timeOf(t.submittedAt)}, ${REASON[t.submitReason ?? ''] ?? ''}.` : 'Still writing.'}
            </div>
          </div>
          <span className={`rounded-full px-4 py-1.5 text-lg font-bold ${t.disqualified ? 'bg-danger-soft text-danger' : level.cls}`}>{t.disqualified ? 'Disqualified' : level.text}</span>
        </div>
        <div className="mt-6 grid grid-cols-6 gap-3 max-md:grid-cols-3">
          {stats.map(([k, v]) => (
            <div key={k} className="rounded-lg bg-paper px-4 py-3"><div className="text-sm text-muted">{k}</div><div className="nums text-2xl font-bold">{v}</div></div>
          ))}
        </div>
        <p className="mt-4 text-[15px] text-muted">The score adds up what was recorded (a tab switch or a paste adds 3, a fullscreen exit 2, a right click 1). It is a hint for you; it never changes marks.</p>
      </Card>

      {!!q.data.snapshots?.length && (
        <Card>
          <h3 className="wide mb-3 text-xl font-bold">Camera and screen ({q.data.snapshots.length})</h3>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {q.data.snapshots.map((s) => (
              <a key={s.id} href={s.url} target="_blank" rel="noreferrer" className="flex-none no-underline">
                <img src={s.url} alt={`${s.kind === 'SCREEN' ? 'Screenshot' : 'Webcam photo'} at ${timeOf(s.takenAt)}`} loading="lazy"
                  className={`h-28 rounded-md border-2 object-cover ${s.flags.length ? 'border-danger' : 'border-line'} ${s.kind === 'SCREEN' ? 'w-48' : 'w-36'}`} />
                <div className="mt-1 text-sm text-muted">{timeOf(s.takenAt)}{s.flags.length ? <span className="text-danger"> · {s.flags.join(', ')}</span> : ''}</div>
              </a>
            ))}
          </div>
        </Card>
      )}

      {!!q.data.similar?.length && (
        <Card>
          <h3 className="wide mb-3 text-xl font-bold">Similar code</h3>
          <ul className="flex flex-col gap-2">
            {q.data.similar.map((s) => (
              <li key={`${s.otherAttemptId}-${s.question}`}>
                <strong className="nums">{s.similarity}%</strong> like <Link to={`/admin/exams/${exam.assessment.id}/attempts/${s.otherAttemptId}`}>{s.otherName}</Link> on question {s.question} ({s.questionTitle})
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="wide text-xl font-bold">Timeline ({shown.length})</h3>
          <label className="flex items-center gap-2 print:hidden"><input type="checkbox" checked={onlyFlags} onChange={(e) => setOnlyFlags(e.target.checked)} className="h-5 w-5 accent-brand" />Only things that add to the score</label>
        </div>
        {shown.length === 0 ? <p className="text-muted">Nothing recorded.</p> : (
          <ol className="flex flex-col">
            {shown.map((e) => (
              <li key={e.id} className="flex gap-4 border-b border-line py-2.5 last:border-0">
                <span className="nums w-20 flex-none text-muted">{timeOf(e.at)}</span>
                <span className={`mt-1.5 h-3 w-3 flex-none rounded-full ${e.weight >= 3 ? 'bg-danger' : e.weight > 0 ? 'bg-amber' : 'bg-line-strong'}`} />
                <span className="min-w-0">
                  <span className="font-semibold">{e.text}</span>
                  {e.question != null && <span className="text-muted"> · question {e.question}</span>}
                  <Detail e={e} />
                </span>
              </li>
            ))}
          </ol>
        )}
      </Card>

      <Card className="print:hidden">
        <h3 className="wide mb-3 text-xl font-bold">Your decision</h3>
        {t.disqualified && <Notice tone="warn">Disqualified. They are ranked last and left off the leaderboard.</Notice>}
        <Field label="Note for the record" hint="Why you disqualified or cleared them. Saved in the admin log.">
          {(id) => <Textarea id={id} rows={3} value={note ?? t.reviewNote ?? ''} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <ErrorBox error={review.error} />
        <div className="mt-4 flex flex-wrap gap-3">
          {!t.disqualified
            ? <Button variant="danger" busy={review.isPending} onClick={() => { if (confirm(`Disqualify ${user.name}?`)) review.mutate(true); }}>Disqualify</Button>
            : <Button variant="outline" busy={review.isPending} onClick={() => review.mutate(false)}>Remove disqualification</Button>}
          {!t.disqualified && <Button variant="outline" busy={review.isPending} onClick={() => review.mutate(false)}>Save note, no action</Button>}
        </div>
      </Card>
    </div>
  );
}

function Detail({ e }: { e: Report['events'][number] }) {
  const d = e.detail ?? {};
  const bits: string[] = [];
  if (typeof d.awayMs === 'number') bits.push(`away ${Math.round(d.awayMs / 1000)} s`);
  if (typeof d.length === 'number') bits.push(`${d.length} characters`);
  if (typeof d.chars === 'number') bits.push(`${d.chars} characters`);
  if (typeof d.key === 'string') bits.push(d.key);
  if (typeof d.why === 'string') bits.push(d.why);
  if (typeof d.from === 'string' && typeof d.to === 'string' && e.type === 'IP_CHANGE') bits.push(`${d.from} → ${d.to}`);
  return (
    <>
      {bits.length > 0 && <span className="text-muted"> · {bits.join(', ')}</span>}
      {typeof d.preview === 'string' && d.preview && <pre className="mt-1 max-h-32 max-w-[70ch] overflow-auto rounded bg-paper p-2 font-mono text-[13px] whitespace-pre-wrap">{d.preview}</pre>}
    </>
  );
}
