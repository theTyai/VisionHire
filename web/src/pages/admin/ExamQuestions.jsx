import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, del, post, put } from '../../lib/api';

import { Button, Checkbox, Empty, ErrorBox, Field, Input, Markdown, Modal, Notice, Select, Textarea } from '../../components/ui';
import { examKey } from './Exam';
import { SectionsPanel } from './Sections';
import { BankPicker } from './Bank';

const TYPE_NAME = { SINGLE: 'Single choice', MULTIPLE: 'Multiple select', NUMERIC: 'Number answer', TEXT: 'Short text', CODING: 'Coding' };
const isChoice = (t) => t === 'SINGLE' || t === 'MULTIPLE';
const LETTERS = 'ABCDEFGHIJ';

export function ExamQuestions({ exam }) {
  const qc = useQueryClient();
  const id = exam.assessment.id;
  const [editing, setEditing] = useState(null);
  const [importing, setImporting] = useState(false);
  const [fromBank, setFromBank] = useState(false);
  const [bankNote, setBankNote] = useState(null);
  const toBank = useMutation({
    mutationFn: () => post('/admin/bank/from-exam', { questionIds: exam.questions.map((q) => q.id), tags: [] }),
    onSuccess: (r) => setBankNote(`Saved ${r.count} question(s) to the question bank.`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: examKey(id) });
  const locked = exam.attempts > 0;
  const reorder = useMutation({ mutationFn: (ids) => post(`/admin/assessments/${id}/questions/reorder`, { ids }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (qid) => del(`/admin/assessments/${id}/questions/${qid}`), onSuccess: refresh });
  const assign = useMutation({ mutationFn: (b) => post(`/admin/assessments/${id}/sections/assign`, b), onSuccess: refresh });
  const total = exam.questions.reduce((s, q) => s + q.marks, 0);

  const move = (i, d) => {
    const ids = exam.questions.map((q) => q.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    reorder.mutate(ids);
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sub">
          {exam.questions.length} questions, {total} marks in total.
        </p>
        <div className="flex flex-wrap gap-3">
          {exam.questions.length > 0 && (
            <Button variant="ghost" busy={toBank.isPending} onClick={() => toBank.mutate()}>
              Save all to bank
            </Button>
          )}
          <Button variant="outline" disabled={locked} onClick={() => setFromBank(true)}>
            Add from bank
          </Button>
          <Button variant="outline" disabled={locked} onClick={() => setImporting(true)}>
            Upload CSV
          </Button>
          <Button disabled={locked} onClick={() => setEditing('new')}>
            Add a question
          </Button>
        </div>
      </div>
      <SectionsPanel exam={exam} onChange={refresh} />
      {locked && (
        <div className="mb-5">
          <Notice tone="warn">
            Students have started, so questions can't be added, removed or reordered. You can still fix text, marks and right answers; then use{' '}
            <strong>Rescore</strong> on the Results tab.
          </Notice>
        </div>
      )}
      {bankNote && (
        <div className="mb-4">
          <Notice tone="ok">{bankNote}</Notice>
        </div>
      )}
      <ErrorBox error={reorder.error ?? remove.error ?? assign.error ?? toBank.error} />
      {exam.questions.length === 0 ? (
        <Empty title="No questions yet">Add them one by one, or upload a CSV file with many at once.</Empty>
      ) : (
        <ol className="flex flex-col gap-2.5">
          {exam.questions.map((q, i) => (
            <li key={q.id} className="flex items-center gap-4 rounded-xl bg-white px-5 py-4">
              <span className="narrow nums w-8 text-2xl font-bold">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-bold">{q.title}</div>
                <div className="text-[15px] text-muted">
                  {TYPE_NAME[q.type]} · {q.marks} marks{q.negativeMarks ? `, −${q.negativeMarks}` : ''}
                  {q.type === 'CODING'
                    ? ` · ${q.tests.filter((t) => t.isSample).length} sample, ${q.tests.filter((t) => !t.isSample).length} hidden tests`
                    : isChoice(q.type)
                      ? ` · ${q.options.length} options`
                      : ` · answer: ${q.answerKey.split('\n')[0]}`}
                  {` · ${q.difficulty.toLowerCase()}`}
                  {q.topic && ` · ${q.topic}`}
                  {exam.sections.length > 0 && (
                    <>
                      {' '}
                      ·{' '}
                      <strong className={q.sectionId ? 'text-sub' : 'text-danger'}>
                        {exam.sections.find((x) => x.id === q.sectionId)?.title ?? 'No section'}
                      </strong>
                    </>
                  )}
                </div>
              </div>
              {exam.sections.length > 0 && !locked && (
                <Select
                  aria-label={`Section for question ${i + 1}`}
                  value={q.sectionId ?? ''}
                  className="!min-h-9 !w-40 max-md:hidden"
                  onChange={(e) => assign.mutate({ questionIds: [q.id], sectionId: e.target.value || null })}
                >
                  <option value="">No section</option>
                  {exam.sections.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                    </option>
                  ))}
                </Select>
              )}
              {isChoice(q.type) && (
                <div className="flex gap-1 max-md:hidden" aria-label="Right answers">
                  {q.options.map((o, j) => (
                    <span
                      key={j}
                      className={`h-6 w-6 border-[1.5px] text-center text-xs leading-[21px] font-semibold ${q.type === 'MULTIPLE' ? 'rounded-[5px]' : 'rounded-full'} ${o.isCorrect ? 'border-ink bg-ink text-white' : 'border-line-strong text-muted'}`}
                    >
                      {LETTERS[j]}
                    </span>
                  ))}
                </div>
              )}
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" disabled={locked || i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                  ↑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={locked || i === exam.questions.length - 1}
                  onClick={() => move(i, 1)}
                  aria-label="Move down"
                >
                  ↓
                </Button>
                <Button size="sm" variant="outline" onClick={() => setEditing(q)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={locked}
                  onClick={() => {
                    if (confirm(`Delete question ${i + 1}?`)) remove.mutate(q.id);
                  }}
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {editing && (
        <QuestionEditor
          examId={id}
          sections={exam.sections}
          question={editing === 'new' ? null : editing}
          locked={locked}
          onClose={() => setEditing(null)}
          onSaved={() => {
            refresh();
            setEditing(null);
          }}
        />
      )}
      {fromBank && (
        <BankPicker
          examId={id}
          sections={exam.sections}
          onClose={() => setFromBank(false)}
          onDone={() => {
            refresh();
            setFromBank(false);
          }}
        />
      )}
      {importing && (
        <ImportDialog
          examId={id}
          onClose={() => setImporting(false)}
          onDone={() => {
            refresh();
            setImporting(false);
          }}
        />
      )}
    </div>
  );
}

const blank = (type) => ({
  type,
  title: '',
  bodyMd: '',
  topic: '',
  difficulty: 'MEDIUM',
  marks: type === 'CODING' ? 20 : 4,
  negativeMarks: type === 'SINGLE' ? 1 : 0,
  partialMarks: false,
  timeLimitMs: 2000,
  memoryLimitMb: 256,
  options: isChoice(type) ? [0, 1, 2, 3].map(() => ({ bodyMd: '', isCorrect: false })) : [],
  answerKey: '',
  tolerance: 0,
  sectionId: null,
  tests:
    type === 'CODING'
      ? [
          { input: '', expected: '', isSample: true, weight: 1 },
          { input: '', expected: '', isSample: false, weight: 1 },
        ]
      : [],
});

/**
 * The add/edit question form. Used for exam questions, and for the question bank
 * (which passes its own `onSubmit` and a tags field as `extra`).
 */
export function QuestionEditor({ examId, sections, question, locked, onClose, onSaved, onSubmit, extra, title }) {
  const [q, setQ] = useState(() => question ?? blank('SINGLE'));
  const [preview, setPreview] = useState(false);
  const set = (k, v) => setQ({ ...q, [k]: v });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        type: q.type,
        title: q.title,
        bodyMd: q.bodyMd,
        topic: q.topic,
        difficulty: q.difficulty,
        marks: q.marks,
        negativeMarks: q.negativeMarks,
        partialMarks: q.partialMarks,
        timeLimitMs: q.timeLimitMs,
        memoryLimitMb: q.memoryLimitMb,
        options: isChoice(q.type) ? q.options.map((o) => ({ bodyMd: o.bodyMd, isCorrect: o.isCorrect })) : [],
        answerKey: q.answerKey,
        tolerance: q.tolerance,
        sectionId: q.sectionId ?? null,
        tests: q.type === 'CODING' ? q.tests.map((t) => ({ input: t.input, expected: t.expected, isSample: t.isSample, weight: t.weight })) : [],
      };
      if (onSubmit) return onSubmit(body);
      return question?.id ? put(`/admin/assessments/${examId}/questions/${question.id}`, body) : post(`/admin/assessments/${examId}/questions`, body);
    },
    onSuccess: onSaved,
  });
  const fields = save.error instanceof ApiError ? (save.error.data.fields ?? {}) : {};

  const toggleRight = (j) =>
    set(
      'options',
      q.options.map((o, k) => ({
        ...o,
        isCorrect: q.type === 'SINGLE' ? k === j : k === j ? !o.isCorrect : o.isCorrect,
      })),
    );

  return (
    <Modal title={title ?? (question ? 'Edit question' : 'Add a question')} onClose={onClose} wide>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <ErrorBox error={save.error} />
        {!question && (
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Question type">
            {['SINGLE', 'MULTIPLE', 'NUMERIC', 'TEXT', 'CODING'].map((t) => (
              <button
                type="button"
                key={t}
                role="radio"
                aria-checked={q.type === t}
                onClick={() => setQ({ ...blank(t), title: q.title, bodyMd: q.bodyMd, sectionId: q.sectionId })}
                className={`rounded-md border-[1.5px] px-4 py-2 font-semibold ${q.type === t ? 'border-brand bg-mint' : 'border-line-strong bg-white'}`}
              >
                {TYPE_NAME[t]}
              </button>
            ))}
          </div>
        )}
        <Field label="Short title" hint="Shown in lists and results." error={fields.title}>
          {(id) => <Input id={id} value={q.title} onChange={(e) => set('title', e.target.value)} />}
        </Field>
        <Field
          label="Question"
          hint={
            <span>
              Markdown: **bold**, `code`, ```code blocks```, ![image](https://…).{' '}
              <button type="button" className="font-semibold text-brand-ink underline" onClick={() => setPreview(!preview)}>
                {preview ? 'Edit' : 'Preview'}
              </button>
            </span>
          }
          error={fields.bodyMd}
        >
          {(id) =>
            preview ? (
              <div className="rounded-md border border-line bg-paper p-4">
                <Markdown>{q.bodyMd || '*Nothing yet*'}</Markdown>
              </div>
            ) : (
              <Textarea
                id={id}
                rows={q.type === 'CODING' ? 9 : 4}
                value={q.bodyMd}
                onChange={(e) => set('bodyMd', e.target.value)}
                className="font-mono text-[15px]"
              />
            )
          }
        </Field>
        {sections.length > 0 && (
          <Field label="Section">
            {(id) => (
              <Select id={id} value={q.sectionId ?? ''} onChange={(e) => set('sectionId', e.target.value || null)}>
                <option value="">No section</option>
                {sections.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title} ({x.durationMinutes} min)
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <div className="grid grid-cols-4 gap-4 max-sm:grid-cols-2">
          <Field label="Marks" error={fields.marks}>
            {(id) => <Input id={id} type="number" min={0.5} step="0.5" value={q.marks} onChange={(e) => set('marks', Number(e.target.value))} />}
          </Field>
          {q.type !== 'CODING' && (
            <Field label="Lost if wrong">
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  min={0}
                  step="0.25"
                  value={q.negativeMarks}
                  onChange={(e) => set('negativeMarks', Number(e.target.value))}
                />
              )}
            </Field>
          )}
          <Field label="Topic">{(id) => <Input id={id} value={q.topic} onChange={(e) => set('topic', e.target.value)} placeholder="DSA" />}</Field>
          <Field label="Difficulty">
            {(id) => (
              <Select id={id} value={q.difficulty} onChange={(e) => set('difficulty', e.target.value)}>
                <option value="EASY">Easy</option>
                <option value="MEDIUM">Medium</option>
                <option value="HARD">Hard</option>
              </Select>
            )}
          </Field>
        </div>

        {q.type === 'NUMERIC' ? (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Right answer" hint="A number, like 42 or 3.14." error={fields.answerKey}>
              {(id) => <Input id={id} inputMode="decimal" value={q.answerKey} onChange={(e) => set('answerKey', e.target.value)} />}
            </Field>
            <Field label="Allowed difference" hint="0 means exact. 0.01 accepts 3.13 to 3.15.">
              {(id) => (
                <Input id={id} type="number" min={0} step="any" value={q.tolerance} onChange={(e) => set('tolerance', Number(e.target.value))} />
              )}
            </Field>
          </div>
        ) : q.type === 'TEXT' ? (
          <Field
            label="Accepted answers"
            hint="One per line. Upper and lower case, extra spaces and a final full stop are ignored."
            error={fields.answerKey}
          >
            {(id) => (
              <Textarea
                id={id}
                rows={4}
                value={q.answerKey}
                onChange={(e) => set('answerKey', e.target.value)}
                placeholder={'binary search\nbinsearch'}
              />
            )}
          </Field>
        ) : isChoice(q.type) ? (
          <div>
            <div className="mb-1 font-semibold">Options</div>
            <p className="mb-3 text-[15px] text-muted">Click a bubble to mark the right answer{q.type === 'MULTIPLE' ? 's' : ''}.</p>
            <div className="flex flex-col gap-2">
              {q.options.map((o, j) => (
                <div key={j} className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => toggleRight(j)}
                    aria-pressed={o.isCorrect}
                    aria-label={`Option ${LETTERS[j]} is ${o.isCorrect ? 'right' : 'not right'}`}
                    className={`h-9 w-9 flex-none border-2 font-bold ${q.type === 'MULTIPLE' ? 'rounded-[9px]' : 'rounded-full'} ${o.isCorrect ? 'border-ink bg-ink text-white' : 'border-dot text-sub hover:border-brand'}`}
                  >
                    {LETTERS[j]}
                  </button>
                  <Input
                    value={o.bodyMd}
                    onChange={(e) =>
                      set(
                        'options',
                        q.options.map((x, k) => (k === j ? { ...x, bodyMd: e.target.value } : x)),
                      )
                    }
                    aria-label={`Option ${LETTERS[j]}`}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={locked || q.options.length <= 2}
                    onClick={() =>
                      set(
                        'options',
                        q.options.filter((_, k) => k !== j),
                      )
                    }
                    aria-label={`Remove option ${LETTERS[j]}`}
                  >
                    ✕
                  </Button>
                </div>
              ))}
            </div>
            {!locked && q.options.length < 10 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-3"
                onClick={() => set('options', [...q.options, { bodyMd: '', isCorrect: false }])}
              >
                Add option
              </Button>
            )}
            {q.type === 'MULTIPLE' && (
              <div className="mt-3">
                <Checkbox
                  label="Partial marks"
                  hint="Picking only right options earns a share of the marks. Any wrong pick counts as wrong."
                  checked={q.partialMarks}
                  onChange={(v) => set('partialMarks', v)}
                />
              </div>
            )}
          </div>
        ) : (
          <div>
            <div className="mb-4 grid grid-cols-2 gap-4">
              <Field label="Time limit (ms)" hint="For C and C++. Java gets 2× + 1 s, Python 3×.">
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    min={100}
                    max={10000}
                    step={100}
                    value={q.timeLimitMs}
                    onChange={(e) => set('timeLimitMs', Number(e.target.value))}
                  />
                )}
              </Field>
              <Field label="Memory limit (MB)">
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    min={16}
                    max={1024}
                    value={q.memoryLimitMb}
                    onChange={(e) => set('memoryLimitMb', Number(e.target.value))}
                  />
                )}
              </Field>
            </div>
            <div className="mb-1 font-semibold">Test cases</div>
            <p className="mb-3 text-[15px] text-muted">
              Samples are shown to students. Hidden tests decide the marks; weight sets how much each is worth. Put small tests first.
            </p>
            <div className="flex flex-col gap-3">
              {q.tests.map((t, j) => (
                <div key={j} className="rounded-lg border border-line p-3">
                  <div className="mb-2 flex flex-wrap items-center gap-4">
                    <strong>Test {j + 1}</strong>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-brand"
                        checked={t.isSample}
                        onChange={(e) =>
                          set(
                            'tests',
                            q.tests.map((x, k) => (k === j ? { ...x, isSample: e.target.checked } : x)),
                          )
                        }
                      />{' '}
                      Sample (visible)
                    </label>
                    <label className="flex items-center gap-2">
                      Weight{' '}
                      <Input
                        type="number"
                        min={0}
                        step="0.5"
                        value={t.weight}
                        className="!min-h-9 !w-20"
                        onChange={(e) =>
                          set(
                            'tests',
                            q.tests.map((x, k) => (k === j ? { ...x, weight: Number(e.target.value) } : x)),
                          )
                        }
                      />
                    </label>
                    <div className="flex-1" />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        set(
                          'tests',
                          q.tests.filter((_, k) => k !== j),
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Textarea
                      rows={3}
                      placeholder="Input"
                      aria-label={`Test ${j + 1} input`}
                      value={t.input}
                      className="font-mono text-sm"
                      onChange={(e) =>
                        set(
                          'tests',
                          q.tests.map((x, k) => (k === j ? { ...x, input: e.target.value } : x)),
                        )
                      }
                    />
                    <Textarea
                      rows={3}
                      placeholder="Expected output"
                      aria-label={`Test ${j + 1} expected output`}
                      value={t.expected}
                      className="font-mono text-sm"
                      onChange={(e) =>
                        set(
                          'tests',
                          q.tests.map((x, k) => (k === j ? { ...x, expected: e.target.value } : x)),
                        )
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() => set('tests', [...q.tests, { input: '', expected: '', isSample: false, weight: 1 }])}
            >
              Add test
            </Button>
            {question && locked && (
              <p className="mt-3 text-[15px] text-muted">
                After changing tests, use <strong>Re-run the judge</strong> on the Results tab.
              </p>
            )}
          </div>
        )}
        {extra}
        <div className="flex gap-3 border-t border-line pt-5">
          <Button type="submit" busy={save.isPending}>
            Save question
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const SAMPLE_CSV =
  'type,title,question,topic,difficulty,marks,negative,option_a,option_b,option_c,option_d,correct\nSINGLE,Stack order,Which structure is last in first out?,DSA,EASY,4,1,Queue,Stack,Heap,Tree,B\nMULTIPLE,Stable sorts,Which sorts are stable?,DSA,MEDIUM,4,0,Merge sort,Heap sort,Insertion sort,Quick sort,A;C\n';
// Typed answers use extra columns: answer and tolerance.
const SAMPLE_TYPED =
  'type,title,question,topic,difficulty,marks,negative,answer,tolerance\nNUMERIC,Edges in a tree,How many edges does a tree with 12 nodes have?,DSA,EASY,4,1,11,0\nTEXT,LIFO structure,Name the structure that is last in first out.,DSA,EASY,4,0,stack|a stack,\n';

function ImportDialog({ examId, onClose, onDone }) {
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState(null);
  const check = useMutation({
    mutationFn: async (dryRun) => {
      try {
        return await post(`/admin/assessments/${examId}/questions/import`, { csv, dryRun });
      } catch (e) {
        if (e instanceof ApiError && Array.isArray(e.data.errors)) return { count: 0, errors: e.data.errors };
        throw e;
      }
    },
    onSuccess: (r, dryRun) => {
      if (!dryRun && !r.errors.length) onDone();
      else setPreview(r);
    },
  });
  return (
    <Modal title="Upload questions from CSV" onClose={onClose} wide>
      <p className="mb-3 text-sub">
        One row per question. Columns:{' '}
        <code className="font-mono text-sm">
          type, title, question, topic, difficulty, marks, negative, option_a … option_f, correct, answer, tolerance
        </code>
        . In <em>correct</em>, list letters like <code>B</code> or <code>A;C</code>. NUMERIC and TEXT rows use <em>answer</em> (TEXT: several answers
        separated by |). Coding questions are added in the editor.
      </p>
      <p className="mb-4">
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_CSV)}`} download="questions-template.csv" className="font-semibold">
          Download a template
        </a>{' '}
        ·{' '}
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_TYPED)}`} download="typed-answers-template.csv" className="font-semibold">
          Template for number and text answers
        </a>
      </p>
      <input
        type="file"
        accept=".csv,text/csv"
        className="mb-3 block"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            setCsv(await f.text());
            setPreview(null);
          }
        }}
      />
      <Textarea
        rows={8}
        value={csv}
        onChange={(e) => {
          setCsv(e.target.value);
          setPreview(null);
        }}
        placeholder="…or paste the CSV here"
        className="font-mono text-sm"
        aria-label="CSV text"
      />
      <div className="mt-4">
        <ErrorBox error={check.error} />
      </div>
      {preview &&
        (preview.errors.length ? (
          <div className="mt-3 rounded-md bg-danger-soft p-4">
            <strong>Nothing was added. Fix these rows:</strong>
            <ul className="mt-2 list-disc pl-5">
              {preview.errors.slice(0, 30).map((e) => (
                <li key={e.row + e.message}>
                  Row {e.row}: {e.message}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="mt-3">
            <Notice tone="ok">{preview.count} questions look good.</Notice>
          </div>
        ))}
      <div className="mt-5 flex gap-3">
        {preview && !preview.errors.length ? (
          <Button busy={check.isPending} onClick={() => check.mutate(false)}>
            Add {preview.count} questions
          </Button>
        ) : (
          <Button busy={check.isPending} disabled={!csv.trim()} onClick={() => check.mutate(true)}>
            Check the file
          </Button>
        )}
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Modal>
  );
}
