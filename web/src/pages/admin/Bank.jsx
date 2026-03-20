// The question bank: questions kept outside any exam so they can be reused.
// Admins add them here (or with "Save all to bank" on an exam), then "Add from bank" copies them into an exam.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put } from '../../lib/api';

import { Button, Checkbox, Empty, ErrorBox, Field, Input, Loading, Modal, Select } from '../../components/ui';
import { Header, adminLinks } from '../../components/Header';
import { QuestionEditor } from './ExamQuestions';

const TYPE_NAME = { SINGLE: 'Single choice', MULTIPLE: 'Multiple select', NUMERIC: 'Number answer', TEXT: 'Short text', CODING: 'Coding' };

function useBank(f) {
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  return useQuery({ queryKey: ['bank', qs], queryFn: () => get(`/admin/bank${qs ? `?${qs}` : ''}`) });
}

function FilterBar({ f, setF, tags }) {
  return (
    <div className="mb-4 grid grid-cols-[2fr_1fr_1fr_1fr] gap-3 max-md:grid-cols-2">
      <Input aria-label="Search" placeholder="Search title or topic" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      <Select aria-label="Type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
        <option value="">All types</option>
        {Object.entries(TYPE_NAME).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </Select>
      <Select aria-label="Difficulty" value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: e.target.value })}>
        <option value="">Any difficulty</option>
        <option value="EASY">Easy</option>
        <option value="MEDIUM">Medium</option>
        <option value="HARD">Hard</option>
      </Select>
      <Select aria-label="Tag" value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value })}>
        <option value="">Any tag</option>
        {tags.map((t) => (
          <option key={t.tag} value={t.tag}>
            {t.tag} ({t.n})
          </option>
        ))}
      </Select>
    </div>
  );
}

const blankFilters = { q: '', type: '', difficulty: '', tag: '' };
const meta = (r) => `${TYPE_NAME[r.type]} · ${r.marks} marks · ${r.difficulty.toLowerCase()}${r.topic ? ` · ${r.topic}` : ''}`;

export function AdminBank() {
  const qc = useQueryClient();
  const [f, setF] = useState(blankFilters);
  const list = useBank(f);
  const [editing, setEditing] = useState(null);
  const remove = useMutation({ mutationFn: (id) => del(`/admin/bank/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['bank'] }) });
  const open = async (id) => {
    const r = await get(`/admin/bank/${id}`);
    setEditing({ id, question: r.question.data, tags: r.question.tags.join(', ') });
  };

  return (
    <div className="min-h-screen">
      <Header links={adminLinks} />
      <main className="mx-auto max-w-[1200px] px-8 pt-8 pb-16 max-sm:px-4">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-4xl font-bold" style={{ fontStretch: '114%' }}>
              Question bank
            </h1>
            <p className="mt-1 text-sub">
              Questions you can reuse. Open an exam's Questions tab and press <strong>Add from bank</strong> to copy them in.
            </p>
          </div>
          <Button onClick={() => setEditing({ question: null, tags: '' })}>Add a question</Button>
        </div>
        <FilterBar f={f} setF={setF} tags={list.data?.tags ?? []} />
        <ErrorBox error={list.error ?? remove.error} />
        {list.isPending ? (
          <Loading />
        ) : !list.data?.questions.length ? (
          <Empty title="No questions here">
            Add one, or use <strong>Save all to bank</strong> on any exam's Questions tab.
          </Empty>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {list.data.questions.map((r) => (
              <li key={r.id} className="flex items-center gap-4 rounded-xl bg-white px-5 py-4">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{r.title}</div>
                  <div className="text-[15px] text-muted">{meta(r)}</div>
                </div>
                <div className="flex flex-wrap gap-1.5 max-md:hidden">
                  {r.tags.map((t) => (
                    <span key={t} className="rounded-full bg-soft px-2.5 py-0.5 text-sm">
                      {t}
                    </span>
                  ))}
                </div>
                <Button size="sm" variant="outline" onClick={() => open(r.id)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    if (confirm(`Delete "${r.title}" from the bank? Exams that already use it keep their copy.`)) remove.mutate(r.id);
                  }}
                >
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        )}
        {editing && (
          <QuestionEditor
            title={editing.id ? 'Edit bank question' : 'Add a bank question'}
            sections={[]}
            locked={false}
            question={editing.question ? { ...editing.question, sectionId: null } : null}
            onClose={() => setEditing(null)}
            onSaved={() => {
              qc.invalidateQueries({ queryKey: ['bank'] });
              setEditing(null);
            }}
            onSubmit={(question) => {
              const body = {
                question,
                tags: editing.tags
                  .split(',')
                  .map((t) => t.trim())
                  .filter(Boolean),
              };
              return editing.id ? put(`/admin/bank/${editing.id}`, body) : post('/admin/bank', body);
            }}
            extra={
              <Field label="Tags" hint="Separate with commas, like: dsa, arrays, placement">
                {(id) => <Input id={id} value={editing.tags} onChange={(e) => setEditing({ ...editing, tags: e.target.value })} />}
              </Field>
            }
          />
        )}
      </main>
    </div>
  );
}

/** "Add from bank" on an exam: tick questions, pick a section (if any), add. */
export function BankPicker({ examId, sections, onClose, onDone }) {
  const [f, setF] = useState(blankFilters);
  const list = useBank(f);
  const [picked, setPicked] = useState([]);
  const [sectionId, setSectionId] = useState('');
  const add = useMutation({
    mutationFn: () => post(`/admin/assessments/${examId}/questions/from-bank`, { ids: picked, sectionId: sectionId || null }),
    onSuccess: onDone,
  });
  const toggle = (id) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  return (
    <Modal title="Add from the question bank" onClose={onClose} wide>
      <FilterBar f={f} setF={setF} tags={list.data?.tags ?? []} />
      {list.isPending ? (
        <Loading />
      ) : !list.data?.questions.length ? (
        <Empty title="Nothing matches" />
      ) : (
        <ul className="max-h-[45vh] overflow-y-auto rounded-md border border-line">
          {list.data.questions.map((r) => (
            <li key={r.id} className="border-b border-line px-4 last:border-0">
              <Checkbox checked={picked.includes(r.id)} onChange={() => toggle(r.id)} label={r.title} hint={meta(r)} />
            </li>
          ))}
        </ul>
      )}
      {sections.length > 0 && (
        <div className="mt-4">
          <Field label="Put them in section">
            {(id) => (
              <Select id={id} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                <option value="">No section (choose later)</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      )}
      <div className="mt-4">
        <ErrorBox error={add.error} />
      </div>
      <div className="mt-5 flex gap-3 border-t border-line pt-5">
        <Button disabled={!picked.length} busy={add.isPending} onClick={() => add.mutate()}>
          Add {picked.length || ''} question{picked.length === 1 ? '' : 's'}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Modal>
  );
}
