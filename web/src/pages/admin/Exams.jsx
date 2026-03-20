import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { get, post } from '../../lib/api';
import { dateTimeOf } from '../../lib/time';

import { Button, Empty, ErrorBox, Field, Input, Loading, Modal, PhaseBadge } from '../../components/ui';
import { Header, adminLinks } from '../../components/Header';

export function AdminExams() {
  const q = useQuery({ queryKey: ['admin-exams'], queryFn: () => get('/admin/assessments') });
  const [creating, setCreating] = useState(false);
  return (
    <div className="min-h-screen">
      <Header links={adminLinks} />
      <main className="mx-auto max-w-[1200px] px-8 pt-10 pb-16">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-4xl font-bold" style={{ fontStretch: '114%' }}>
            Exams
          </h1>
          <Button size="lg" onClick={() => setCreating(true)}>
            Create an exam
          </Button>
        </div>
        {q.isPending ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} />
        ) : q.data.assessments.length === 0 ? (
          <Empty title="No exams yet">Create your first exam to add questions and students.</Empty>
        ) : (
          <div className="relative overflow-x-auto rounded-xl bg-white">
            <table className="w-full min-w-[860px] border-separate border-spacing-0">
              <thead>
                <tr className="text-left text-[15px] text-muted">
                  {['Exam', 'Status', 'Opens', 'Questions', 'Registered', 'Submitted', 'Code'].map((h) => (
                    <th key={h} className="border-b border-line px-5 py-3.5 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {q.data.assessments.map((a) => (
                  <tr key={a.id} className="hover:bg-paper">
                    <td className="border-b border-line px-5 py-4">
                      <Link to={`/admin/exams/${a.id}`} className="font-bold">
                        {a.title}
                      </Link>
                    </td>
                    <td className="border-b border-line px-5 py-4">
                      <PhaseBadge phase={a.phase} />
                    </td>
                    <td className="border-b border-line px-5 py-4">{dateTimeOf(a.startsAt)}</td>
                    <td className="nums border-b border-line px-5 py-4">{a.questions}</td>
                    <td className="nums border-b border-line px-5 py-4">{a.registered}</td>
                    <td className="nums border-b border-line px-5 py-4">{a.submitted}</td>
                    <td className="border-b border-line px-5 py-4 font-mono font-semibold tracking-wider">{a.joinCode}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
      {creating && <CreateExamDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function CreateExamDialog({ onClose }) {
  const nav = useNavigate();
  const [title, setTitle] = useState('');
  const [duration, setDuration] = useState(60);
  const create = useMutation({
    mutationFn: () => post('/admin/assessments', { title, durationMinutes: duration }),
    onSuccess: (r) => nav(`/admin/exams/${r.assessment.id}/questions`),
  });
  return (
    <Modal title="Create an exam" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <ErrorBox error={create.error} />
        <Field label="Title">
          {(id) => (
            <Input id={id} required minLength={3} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="CodeCrux online round" />
          )}
        </Field>
        <Field label="Duration in minutes" hint="How long each student gets once they press Start. You can set the schedule later.">
          {(id) => <Input id={id} type="number" min={1} max={600} required value={duration} onChange={(e) => setDuration(Number(e.target.value))} />}
        </Field>
        <div className="flex gap-3">
          <Button type="submit" busy={create.isPending}>
            Create and add questions
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}
