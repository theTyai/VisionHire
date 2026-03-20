// Sections: timed parts of an exam, plus random question pools.
// Students do sections in order; when a section's time ends (or they press Next section) it closes for good.
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { del, post, put } from '../../lib/api';
import { Button, Card, ErrorBox, Field, Input, Modal } from '../../components/ui';

export function SectionsPanel({ exam, onChange }) {
  const id = exam.assessment.id;
  const locked = exam.attempts > 0;
  const [editing, setEditing] = useState(null);
  const remove = useMutation({ mutationFn: (sid) => del(`/admin/assessments/${id}/sections/${sid}`), onSuccess: onChange });
  const total = exam.sections.reduce((n, s) => n + s.durationMinutes, 0);
  return (
    <Card className="mb-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="wide text-xl font-bold">Sections</h2>
          <p className="max-w-[62ch] text-[15px] text-muted">
            {exam.sections.length
              ? `Students do these in order, each with its own timer. ${total} of ${exam.assessment.durationMinutes} minutes used.`
              : 'Optional. Split the exam into timed parts, like Aptitude 20 minutes, then Coding 60 minutes. Each part closes when its time ends.'}
          </p>
        </div>
        <Button variant="outline" disabled={locked} onClick={() => setEditing('new')}>
          Add a section
        </Button>
      </div>
      {exam.sections.length > 0 && (
        <ol className="mt-4 flex flex-col gap-2">
          {exam.sections.map((s, i) => {
            const n = exam.questions.filter((q) => q.sectionId === s.id).length;
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-4 rounded-lg bg-paper px-4 py-3">
                <span className="narrow nums text-xl font-bold">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-bold">{s.title}</div>
                  <div className="text-[15px] text-muted">
                    {s.durationMinutes} min · {n} question{n === 1 ? '' : 's'}
                    {s.pick ? ` · each student gets ${pickText(s.pick)}` : ''}
                  </div>
                </div>
                <Button size="sm" variant="outline" disabled={locked} onClick={() => setEditing(s)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={locked}
                  onClick={() => {
                    if (confirm(`Delete section "${s.title}"? Its questions stay, without a section.`)) remove.mutate(s.id);
                  }}
                >
                  Delete
                </Button>
              </li>
            );
          })}
        </ol>
      )}
      <ErrorBox error={remove.error} />
      {editing && (
        <SectionDialog
          examId={id}
          section={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChange();
          }}
        />
      )}
    </Card>
  );
}

export const pickText = (p) =>
  ['EASY', 'MEDIUM', 'HARD']
    .filter((d) => p[d])
    .map((d) => `${p[d]} ${d.toLowerCase()}`)
    .join(', ') + ' at random';

function SectionDialog({ examId, section, onClose, onSaved }) {
  const [title, setTitle] = useState(section?.title ?? '');
  const [minutes, setMinutes] = useState(section?.durationMinutes ?? 20);
  const [pick, setPick] = useState(section?.pick ?? null);
  const save = useMutation({
    mutationFn: () => {
      const body = { title, durationMinutes: minutes, pick };
      return section ? put(`/admin/assessments/${examId}/sections/${section.id}`, body) : post(`/admin/assessments/${examId}/sections`, body);
    },
    onSuccess: onSaved,
  });
  return (
    <Modal title={section ? 'Edit section' : 'Add a section'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <ErrorBox error={save.error} />
        <Field label="Name">{(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Aptitude" />}</Field>
        <Field label="Minutes">
          {(id) => <Input id={id} type="number" min={1} max={600} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />}
        </Field>
        <PickEditor value={pick} onChange={setPick} />
        <div className="flex gap-3">
          <Button type="submit" busy={save.isPending}>
            Save section
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** "Each student gets N easy, N medium, N hard questions at random." Off = everyone gets every question. */
export function PickEditor({ value, onChange }) {
  return (
    <div>
      <label className="flex items-center gap-3 font-medium">
        <input
          type="checkbox"
          className="h-5 w-5 flex-none accent-brand"
          checked={!!value}
          onChange={(e) => onChange(e.target.checked ? { EASY: 0, MEDIUM: 0, HARD: 0 } : null)}
        />
        Give each student a random selection
      </label>
      <p className="mb-2 ml-8 text-[15px] text-muted">
        Add more questions than you need; each student gets a different set of the same difficulty mix. Copying a neighbour stops working.
      </p>
      {value && (
        <div className="ml-8 grid grid-cols-3 gap-3">
          {['EASY', 'MEDIUM', 'HARD'].map((d) => (
            <Field key={d} label={`${d[0]}${d.slice(1).toLowerCase()}`}>
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  min={0}
                  value={value[d] ?? 0}
                  onChange={(e) => onChange({ ...value, [d]: Math.max(0, Number(e.target.value)) })}
                />
              )}
            </Field>
          ))}
        </div>
      )}
    </div>
  );
}
