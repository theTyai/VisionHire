import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, del, get, patch, post } from '../../lib/api';
import { fromLocalInput, toLocalInput } from '../../lib/time';
import { Button, Card, Checkbox, ErrorBox, Field, Input, Notice, Textarea } from '../../components/ui';
import { examKey } from './Exam';
import { PickEditor } from './Sections';
import { ProctoringCard } from './ProctoringCard';
import { PRESETS } from '../../lib/proctoring';

export function ExamSettings({ exam }) {
  const a = exam.assessment;
  const qc = useQueryClient();
  const nav = useNavigate();
  const [f, setF] = useState({
    title: a.title,
    instructionsMd: a.instructionsMd,
    startsAt: toLocalInput(a.startsAt),
    endsAt: toLocalInput(a.endsAt),
    durationMinutes: a.durationMinutes,
    registrationOpen: a.registrationOpen,
    maxParticipants: a.maxParticipants ?? '',
    passingMarks: a.passingMarks ?? '',
    shuffleQuestions: a.shuffleQuestions,
    shuffleOptions: a.shuffleOptions,
  });
  const [pick, setPick] = useState(a.pick ?? null);
  const [proctoring, setProctoring] = useState({ ...PRESETS.OFF, ...a.proctoring });
  const [access, setAccess] = useState({ allowedIps: a.allowedIps ?? '', password: '', removePassword: false, practice: a.practice });
  const [cert, setCert] = useState({
    on: !!a.certificate,
    minPercent: a.certificate?.minPercent?.toString() ?? '',
    topN: a.certificate?.topN?.toString() ?? '',
    signedBy: a.certificate?.signedBy ?? '',
  });
  const [saved, setSaved] = useState(false);
  const set = (k) => (v) => {
    setF({ ...f, [k]: v });
    setSaved(false);
  };
  const refresh = () => {
    qc.invalidateQueries({ queryKey: examKey(a.id) });
    qc.invalidateQueries({ queryKey: ['admin-exams'] });
  };

  const save = useMutation({
    mutationFn: () =>
      patch(`/admin/assessments/${a.id}`, {
        ...f,
        proctoring,
        pick: exam.sections.length ? null : pick,
        startsAt: fromLocalInput(f.startsAt),
        endsAt: fromLocalInput(f.endsAt),
        maxParticipants: f.maxParticipants === '' ? null : Number(f.maxParticipants),
        passingMarks: f.passingMarks === '' ? null : Number(f.passingMarks),
        allowedIps: access.allowedIps,
        practice: access.practice,
        // Only send the password when it changes: the server never sends the old one back.
        ...(access.removePassword ? { accessPassword: '' } : access.password.trim() ? { accessPassword: access.password } : {}),
        certificate: cert.on
          ? {
              minPercent: cert.minPercent === '' ? null : Number(cert.minPercent),
              topN: cert.topN === '' ? null : Number(cert.topN),
              signedBy: cert.signedBy,
            }
          : null,
      }),
    onSuccess: () => {
      setSaved(true);
      setAccess((x) => ({ ...x, password: '', removePassword: false }));
      refresh();
    },
  });
  const checks = useQuery({
    queryKey: ['checks', a.id, exam.questions.length, a.startsAt, a.endsAt],
    queryFn: () => get(`/admin/assessments/${a.id}/checks`),
  });
  const status = useMutation({ mutationFn: (s) => post(`/admin/assessments/${a.id}/status`, { status: s }), onSuccess: refresh });
  const copy = useMutation({ mutationFn: () => post(`/admin/assessments/${a.id}/copy`), onSuccess: (r) => nav(`/admin/exams/${r.assessment.id}`) });
  const remove = useMutation({ mutationFn: () => del(`/admin/assessments/${a.id}`), onSuccess: () => nav('/admin/exams') });
  const fields = save.error instanceof ApiError ? (save.error.data.fields ?? {}) : {};
  const statusProblems = status.error instanceof ApiError ? status.error.data.problems : undefined;

  return (
    <div className="flex flex-wrap items-start gap-8">
      <form
        className="min-w-0 flex-[999_1_560px]"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Card className="flex flex-col gap-5">
          <Field label="Title" error={fields.title}>
            {(id) => <Input id={id} value={f.title} onChange={(e) => set('title')(e.target.value)} />}
          </Field>
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <Field label="Opens" hint="Students can start from this time." error={fields.startsAt}>
              {(id) => <Input id={id} type="datetime-local" value={f.startsAt} onChange={(e) => set('startsAt')(e.target.value)} />}
            </Field>
            <Field label="Closes for everyone" hint="Nobody can work after this, even if they started late." error={fields.endsAt}>
              {(id) => <Input id={id} type="datetime-local" value={f.endsAt} onChange={(e) => set('endsAt')(e.target.value)} />}
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-4 max-sm:grid-cols-1">
            <Field label="Duration (minutes)" error={fields.durationMinutes}>
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={600}
                  value={f.durationMinutes}
                  onChange={(e) => set('durationMinutes')(Number(e.target.value))}
                />
              )}
            </Field>
            <Field label="Seat limit" hint="Empty for no limit.">
              {(id) => <Input id={id} type="number" min={1} value={f.maxParticipants} onChange={(e) => set('maxParticipants')(e.target.value)} />}
            </Field>
            <Field label="Passing marks" hint="Optional.">
              {(id) => (
                <Input id={id} type="number" min={0} step="0.5" value={f.passingMarks} onChange={(e) => set('passingMarks')(e.target.value)} />
              )}
            </Field>
          </div>
          <Field label="Instructions" hint="Markdown works: **bold**, - lists, `code`.">
            {(id) => <Textarea id={id} rows={7} value={f.instructionsMd} onChange={(e) => set('instructionsMd')(e.target.value)} />}
          </Field>
          <div className="grid grid-cols-2 gap-x-6 max-sm:grid-cols-1">
            <Checkbox
              label="Anyone with the code can join"
              hint="Turn off to allow only students you add."
              checked={f.registrationOpen}
              onChange={set('registrationOpen')}
            />
            <Checkbox
              label="Shuffle question order"
              hint="Each student gets their own order."
              checked={f.shuffleQuestions}
              onChange={set('shuffleQuestions')}
            />
            <Checkbox label="Shuffle option order" checked={f.shuffleOptions} onChange={set('shuffleOptions')} />
          </div>
          {exam.sections.length === 0 && (
            <PickEditor
              value={pick}
              onChange={(v) => {
                setPick(v);
                setSaved(false);
              }}
            />
          )}
        </Card>
        <div className="mt-6">
          <ProctoringCard
            value={proctoring}
            onChange={(v) => {
              setProctoring(v);
              setSaved(false);
            }}
          />
        </div>
        <Card className="mt-6 flex flex-col gap-5">
          <div>
            <h2 className="wide text-xl font-bold">Who can start, and extras</h2>
            <p className="text-muted">Lock the exam to the college network or give it a password the invigilator reads out on the day.</p>
          </div>
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <Field
              label="Allowed networks"
              error={fields.allowedIps}
              hint={
                <>
                  One IP address or range per line, like <code>10.1.2.0/24</code>. Leave empty to allow anywhere.
                </>
              }
            >
              {(id) => (
                <Textarea
                  id={id}
                  rows={4}
                  className="font-mono text-[15px]"
                  placeholder="10.1.2.0/24"
                  value={access.allowedIps}
                  onChange={(e) => {
                    setAccess({ ...access, allowedIps: e.target.value });
                    setSaved(false);
                  }}
                />
              )}
            </Field>
            <Field
              label="Exam password"
              hint={
                a.hasPassword && !access.removePassword
                  ? 'A password is set. Type a new one to change it.'
                  : 'Optional. Students type it when they press Start.'
              }
            >
              {(id) => (
                <div className="flex flex-col gap-2">
                  <Input
                    id={id}
                    value={access.password}
                    autoComplete="off"
                    placeholder={a.hasPassword && !access.removePassword ? '••••••' : ''}
                    onChange={(e) => {
                      setAccess({ ...access, password: e.target.value, removePassword: false });
                      setSaved(false);
                    }}
                  />
                  {a.hasPassword && (
                    <Checkbox
                      label="Remove the password"
                      checked={access.removePassword}
                      onChange={(v) => {
                        setAccess({ ...access, removePassword: v, password: '' });
                        setSaved(false);
                      }}
                    />
                  )}
                </div>
              )}
            </Field>
          </div>
          <Checkbox
            label="Practice mode"
            checked={access.practice}
            onChange={(v) => {
              setAccess({ ...access, practice: v });
              setSaved(false);
            }}
            hint="Students can press Check answer on each question and see their result as soon as they finish. Use it for mock tests, never for a real exam."
          />
          <div>
            <Checkbox
              label="Give certificates"
              checked={cert.on}
              onChange={(v) => {
                setCert({ ...cert, on: v });
                setSaved(false);
              }}
              hint="Students who qualify can open and print a certificate once you publish results."
            />
            {cert.on && (
              <div className="mt-3 grid grid-cols-3 gap-4 pl-8 max-sm:grid-cols-1">
                <Field label="Minimum score (%)" hint="Empty = any score.">
                  {(id) => (
                    <Input
                      id={id}
                      type="number"
                      min={0}
                      max={100}
                      value={cert.minPercent}
                      onChange={(e) => {
                        setCert({ ...cert, minPercent: e.target.value });
                        setSaved(false);
                      }}
                    />
                  )}
                </Field>
                <Field label="Only the top" hint="Empty = no rank limit.">
                  {(id) => (
                    <Input
                      id={id}
                      type="number"
                      min={1}
                      value={cert.topN}
                      onChange={(e) => {
                        setCert({ ...cert, topN: e.target.value });
                        setSaved(false);
                      }}
                    />
                  )}
                </Field>
                <Field label="Signed by" hint="Printed at the bottom.">
                  {(id) => (
                    <Input
                      id={id}
                      value={cert.signedBy}
                      placeholder="Vision Club"
                      onChange={(e) => {
                        setCert({ ...cert, signedBy: e.target.value });
                        setSaved(false);
                      }}
                    />
                  )}
                </Field>
              </div>
            )}
          </div>
        </Card>
        <div className="sticky bottom-0 mt-6 flex items-center gap-4 rounded-xl bg-white/95 p-4 backdrop-blur">
          <Button type="submit" busy={save.isPending}>
            Save settings
          </Button>
          {saved && <span className="font-semibold text-brand-ink">Saved.</span>}
          <ErrorBox error={save.error} />
        </div>
      </form>
      <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-6">
        <Card>
          <h2 className="wide mb-3 text-xl font-bold">Final check</h2>
          {a.status === 'DRAFT' &&
            (checks.data?.problems.length ? (
              <ul className="mb-4 flex flex-col gap-2">
                {checks.data.problems.map((p) => (
                  <li key={p} className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-1.5 h-3 w-3 flex-none rounded-full border-2 border-danger" />
                    {p}
                  </li>
                ))}
              </ul>
            ) : (
              checks.data && (
                <p className="mb-4 flex items-center gap-2 font-semibold text-brand-ink">
                  <span aria-hidden="true" className="h-3 w-3 rounded-full bg-brand" />
                  Ready to publish.
                </p>
              )
            ))}
          {statusProblems && (
            <ul className="mb-3 list-disc pl-5 text-danger">
              {statusProblems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {!statusProblems && <ErrorBox error={status.error} />}
          {a.status === 'DRAFT' && (
            <Button className="w-full" busy={status.isPending} disabled={!!checks.data?.problems.length} onClick={() => status.mutate('PUBLISHED')}>
              Publish
            </Button>
          )}
          {a.status === 'PUBLISHED' && (
            <>
              <p className="mb-3 text-sub">
                Published. Registered students see it on their dashboard. Share the join code <strong className="font-mono">{a.joinCode}</strong>.
              </p>
              {exam.attempts === 0 && (
                <Button variant="outline" className="mb-2 w-full" onClick={() => status.mutate('DRAFT')}>
                  Back to draft
                </Button>
              )}
              <Button variant="outline" className="w-full" onClick={() => status.mutate('ARCHIVED')}>
                Archive
              </Button>
            </>
          )}
          {a.status === 'ARCHIVED' && (
            <Button variant="outline" className="w-full" onClick={() => status.mutate('PUBLISHED')}>
              Restore
            </Button>
          )}
        </Card>
        <Card>
          <h2 className="wide mb-3 text-xl font-bold">More</h2>
          <div className="flex flex-col gap-2">
            <Button variant="outline" busy={copy.isPending} onClick={() => copy.mutate()}>
              Copy this exam
            </Button>
            {exam.attempts === 0 && (
              <Button
                variant="danger"
                busy={remove.isPending}
                onClick={() => {
                  if (confirm(`Delete "${a.title}" and all its questions? This cannot be undone.`)) remove.mutate();
                }}
              >
                Delete exam
              </Button>
            )}
          </div>
          <ErrorBox error={copy.error ?? remove.error} />
        </Card>
      </aside>
    </div>
  );
}
