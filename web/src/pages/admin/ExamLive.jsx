// The live room. Each registered student is a bubble, so a group dropping offline together stands out.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post } from '../../lib/api';
import { useNow } from '../../lib/useNow';
import { clock, timeOf } from '../../lib/time';
import { Button, Card, ErrorBox, Field, Input, Loading, Modal } from '../../components/ui';

import { Link } from 'react-router-dom';
import { LEVEL_STYLE } from '../../lib/proctoring';

const STATE = {
  ACTIVE: { label: 'Writing', dot: 'bg-brand border-brand' },
  OFFLINE: { label: 'Offline', dot: 'bg-amber border-[#B45309]' },
  SUBMITTED: { label: 'Submitted', dot: 'bg-ink border-ink' },
  NOT_STARTED: { label: 'Not started', dot: 'bg-white border-line-strong' },
};

export function ExamLive({ exam }) {
  const id = exam.assessment.id;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['live', id], queryFn: () => get(`/admin/assessments/${id}/live`), refetchInterval: 5000 });
  const [filter, setFilter] = useState('ALL');
  const [selected, setSelected] = useState(null);
  const [extending, setExtending] = useState(null);
  const now = useNow();
  const refresh = () => qc.invalidateQueries({ queryKey: ['live', id] });
  const people = useMemo(
    () =>
      (q.data?.people ?? []).filter(
        (p) => filter === 'ALL' || (filter === 'FLAGGED' ? p.integrity === 'RED' || p.integrity === 'AMBER' : p.state === filter),
      ),
    [q.data, filter],
  );

  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const t = q.data.totals;
  const tracking = q.data.assessment.proctoring.trackEvents;
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter">
          {[
            ['ALL', `Everyone ${t.registered}`],
            ['ACTIVE', `Writing ${t.active}`],
            ['OFFLINE', `Offline ${t.offline}`],
            ['SUBMITTED', `Submitted ${t.submitted}`],
            ['NOT_STARTED', `Not started ${t.notStarted}`],
            ...(q.data.assessment.proctoring.trackEvents ? [['FLAGGED', `Flagged ${t.flagged}`]] : []),
          ].map(([k, label]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              aria-pressed={filter === k}
              className={`flex items-center gap-2 rounded-full border-[1.5px] px-3.5 py-1.5 font-semibold ${filter === k ? 'border-brand bg-mint' : 'border-line bg-white'}`}
            >
              {k !== 'ALL' && k !== 'FLAGGED' && <span className={`h-3 w-3 rounded-full border-2 ${STATE[k].dot}`} />}
              {k === 'FLAGGED' && <span className="h-3 w-3 rounded-full bg-danger" />}
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4">
          <span className="text-[15px] text-muted">
            Closes {timeOf(q.data.assessment.endsAt)} · Judge queue {q.data.judge.queued + q.data.judge.running}
          </span>
          <Button variant="amber" onClick={() => setExtending({ label: 'everyone still writing' })}>
            Add time for everyone
          </Button>
        </div>
      </div>
      <Card className="mb-6">
        <div className="flex flex-wrap gap-2" aria-label="Students">
          {people.map((p) => (
            <button
              key={p.userId}
              title={`${p.name} · ${STATE[p.state].label}`}
              aria-label={`${p.name}, ${STATE[p.state].label}`}
              onClick={() => setSelected(p)}
              className={`h-7 w-7 rounded-full border-2 ${STATE[p.state].dot} ${selected?.userId === p.userId ? 'ring-3 ring-amber ring-offset-1' : ''}`}
            />
          ))}
          {people.length === 0 && <p className="text-muted">Nobody in this group.</p>}
        </div>
      </Card>
      <div className="relative overflow-x-auto rounded-xl bg-white">
        <table className="w-full min-w-[820px] border-separate border-spacing-0 text-left">
          <thead>
            <tr className="text-[15px] text-muted">
              {['Name', 'State', 'Answered', 'Time left', 'Last seen', tracking ? 'Integrity' : '', ''].map((h, i) => (
                <th key={i} className="border-b border-line px-4 py-3 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.userId} className={selected?.userId === p.userId ? 'bg-amber-soft' : ''}>
                <td className="border-b border-line px-4 py-3">
                  <div className="font-semibold">{p.name}</div>
                  <div className="text-sm text-muted">{p.scholarNo ?? p.email}</div>
                </td>
                <td className="border-b border-line px-4 py-3">
                  <span className="flex items-center gap-2">
                    <span className={`h-3 w-3 rounded-full border-2 ${STATE[p.state].dot}`} />
                    {STATE[p.state].label}
                    {p.submitReason === 'TIME_UP'
                      ? ' (time)'
                      : p.submitReason === 'ADMIN'
                        ? ' (by admin)'
                        : p.submitReason === 'VIOLATIONS'
                          ? ' (rules)'
                          : ''}
                  </span>
                </td>
                <td className="nums border-b border-line px-4 py-3">{p.attemptId ? `${p.answered} / ${q.data.questionCount}` : '—'}</td>
                <td className="nums border-b border-line px-4 py-3">
                  {p.endsAt && !p.submittedAt ? clock((Date.parse(p.endsAt) - now) / 1000) : '—'}
                </td>
                <td className="border-b border-line px-4 py-3">{p.lastSeenAt && !p.submittedAt ? timeOf(p.lastSeenAt) : '—'}</td>
                <td className="border-b border-line px-4 py-3">
                  {tracking && p.integrity ? (
                    <Link to={`/admin/exams/${id}/attempts/${p.attemptId}`} className="flex flex-col no-underline" title="Open the integrity report">
                      <span className={`w-fit rounded-full px-2.5 py-0.5 text-sm font-bold ${LEVEL_STYLE[p.integrity].cls}`}>
                        {p.disqualified ? 'Disqualified' : LEVEL_STYLE[p.integrity].text}
                      </span>
                      <span className="nums mt-0.5 text-sm text-muted">
                        {p.tabSwitches} tab · {p.pastes} paste · {p.fullscreenExits} fullscreen
                      </span>
                    </Link>
                  ) : p.attemptId ? (
                    <Link to={`/admin/exams/${id}/attempts/${p.attemptId}`} className="text-sm">
                      Report
                    </Link>
                  ) : (
                    ''
                  )}
                </td>
                <td className="border-b border-line px-4 py-3 text-right">
                  <StudentActions p={p} onExtend={() => setExtending({ userIds: [p.userId], label: p.name })} onDone={refresh} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <CommsPanel examId={id} />
      {extending && (
        <ExtendDialog
          examId={id}
          target={extending}
          onClose={() => setExtending(null)}
          onDone={() => {
            setExtending(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function StudentActions({ p, onExtend, onDone }) {
  const submit = useMutation({ mutationFn: () => post(`/admin/attempts/${p.attemptId}/submit`), onSuccess: onDone });
  const warn = useMutation({ mutationFn: (text) => post(`/admin/attempts/${p.attemptId}/message`, { text }), onSuccess: onDone });
  const reopen = useMutation({ mutationFn: (minutes) => post(`/admin/attempts/${p.attemptId}/reopen`, { minutes }), onSuccess: onDone });
  if (!p.attemptId) return null;
  if (p.submittedAt) {
    return (
      <Button
        size="sm"
        variant="ghost"
        busy={reopen.isPending}
        onClick={() => {
          const m = Number(prompt(`Reopen ${p.name}'s exam. How many minutes should they get?`, '10'));
          if (m > 0) reopen.mutate(Math.min(240, Math.round(m)));
        }}
      >
        Reopen
      </Button>
    );
  }
  return (
    <span className="flex justify-end gap-1">
      <Button size="sm" variant="outline" onClick={onExtend}>
        Add time
      </Button>
      <Button
        size="sm"
        variant="ghost"
        busy={warn.isPending}
        onClick={() => {
          const m = prompt(`Message to ${p.name}. It appears on their screen within 15 seconds.`, 'Please keep your eyes on your own screen.');
          if (m?.trim()) warn.mutate(m.trim());
        }}
      >
        Message
      </Button>
      <Button
        size="sm"
        variant="ghost"
        busy={submit.isPending}
        onClick={() => {
          if (confirm(`Submit ${p.name}'s exam now?`)) submit.mutate();
        }}
      >
        Submit
      </Button>
    </span>
  );
}

function ExtendDialog({ examId, target, onClose, onDone }) {
  const [minutes, setMinutes] = useState(10);
  const extend = useMutation({
    mutationFn: () => post(`/admin/assessments/${examId}/extend`, { minutes, userIds: target.userIds }),
    onSuccess: onDone,
  });
  return (
    <Modal title={`Add time for ${target.label}`} onClose={onClose}>
      <p className="mb-4 text-sub">
        Their clock updates within 15 seconds and they see a notice. If this runs past the closing time, the closing time moves too.
      </p>
      <ErrorBox error={extend.error} />
      <Field label="Minutes to add">
        {(id) => <Input id={id} type="number" min={1} max={240} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />}
      </Field>
      <div className="mt-5 flex gap-3">
        <Button busy={extend.isPending} onClick={() => extend.mutate()}>
          Add {minutes} minutes
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Modal>
  );
}

/** Announcements to everyone, and problems students reported, side by side under the live room. */
function CommsPanel({ examId }) {
  const qc = useQueryClient();
  const ann = useQuery({
    queryKey: ['announcements', examId],
    queryFn: () => get(`/admin/assessments/${examId}/announcements`),
    refetchInterval: 15000,
  });
  const iss = useQuery({ queryKey: ['issues', examId], queryFn: () => get(`/admin/assessments/${examId}/issues`), refetchInterval: 10000 });
  const [text, setText] = useState('');
  const [replies, setReplies] = useState({});
  const send = useMutation({
    mutationFn: () => post(`/admin/assessments/${examId}/announcements`, { body: text }),
    onSuccess: () => {
      setText('');
      qc.invalidateQueries({ queryKey: ['announcements', examId] });
    },
  });
  const remove = useMutation({
    mutationFn: (aid) => del(`/admin/announcements/${aid}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['announcements', examId] }),
  });
  const answer = useMutation({
    mutationFn: (b) => post(`/admin/issues/${b.id}`, { reply: b.reply, resolved: b.resolved }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['issues', examId] }),
  });
  const open = (iss.data?.issues ?? []).filter((i) => !i.resolved).length;
  return (
    <div className="mt-8 grid grid-cols-2 gap-6 max-lg:grid-cols-1">
      <Card>
        <h2 className="wide mb-1 text-xl font-bold">Announcements</h2>
        <p className="mb-4 text-muted">Every student in the exam sees this as a banner within about 15 seconds.</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) send.mutate();
          }}
        >
          <Input
            aria-label="Announcement"
            placeholder="For example: In question 4, read 10 as 12."
            value={text}
            maxLength={1000}
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" busy={send.isPending} disabled={!text.trim()}>
            Send
          </Button>
        </form>
        <ErrorBox error={send.error ?? remove.error} />
        <ul className="mt-4 flex flex-col gap-2">
          {(ann.data?.announcements ?? [])
            .slice()
            .reverse()
            .map((a) => (
              <li key={a.id} className="flex items-start gap-3 rounded-md bg-paper px-3 py-2">
                <span className="text-sm whitespace-nowrap text-muted">{timeOf(a.createdAt)}</span>
                <span className="flex-1">{a.body}</span>
                <Button size="sm" variant="ghost" onClick={() => remove.mutate(a.id)}>
                  Remove
                </Button>
              </li>
            ))}
        </ul>
      </Card>
      <Card>
        <h2 className="wide mb-1 text-xl font-bold">
          Reported problems {open > 0 && <span className="ml-1 rounded-full bg-danger px-2 py-0.5 text-sm text-white">{open} open</span>}
        </h2>
        <p className="mb-4 text-muted">
          Students press <strong>Report a problem</strong> during the exam. Your reply shows on their screen.
        </p>
        <ErrorBox error={iss.error ?? answer.error} />
        {!iss.data?.issues.length ? (
          <p className="text-muted">Nothing reported.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {iss.data.issues.map((i) => (
              <li key={i.id} className={`rounded-md border px-3 py-2.5 ${i.resolved ? 'border-line opacity-70' : 'border-amber bg-amber-soft/40'}`}>
                <div className="text-sm text-muted">
                  {timeOf(i.createdAt)} · {i.name}
                  {i.scholarNo ? ` (${i.scholarNo})` : ''}
                  {i.questionTitle ? ` · on "${i.questionTitle}"` : ''}
                </div>
                <p className="my-1">{i.body}</p>
                {i.reply && <p className="text-sub">Your reply: {i.reply}</p>}
                {!i.resolved && (
                  <div className="mt-2 flex gap-2">
                    <Input
                      aria-label="Reply"
                      className="!min-h-9"
                      placeholder="Reply (optional)"
                      value={replies[i.id] ?? ''}
                      onChange={(e) => setReplies({ ...replies, [i.id]: e.target.value })}
                    />
                    <Button size="sm" onClick={() => answer.mutate({ id: i.id, reply: replies[i.id]?.trim() || undefined, resolved: true })}>
                      Mark resolved
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
