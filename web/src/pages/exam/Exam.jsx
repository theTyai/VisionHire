// The exam screen. 300 people spend most of their time here, so it is calm, large and clear:
// the answer sheet on the left (filled bubbles show every answer at a glance), the question in the middle,
// and in the top bar only what matters: is everything saved, and how much time is left.
import { lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { get, post } from '../../lib/api';
import { useNow } from '../../lib/useNow';
import { clock, minutesWords } from '../../lib/time';

import { Button, ErrorBox, Loading, Logo, Markdown, Modal } from '../../components/ui';
import { ExamProvider, isAnswered, useExam } from './engine';
import { Proctor, clientId, setCurrentQuestion } from './proctor';
import { getCurrentQuestion } from './current';

const CodingPage = lazy(() => import('./Coding').then((m) => ({ default: m.CodingPage })));
const LETTERS = 'ABCDEFGHIJ';

export function ExamPage() {
  const { id } = useParams();
  const q = useQuery({
    queryKey: ['open-attempt', id],
    queryFn: () => post(`/attempts/${id}/open`, { clientId: clientId() }),
    staleTime: Infinity,
    gcTime: 0,
    retry: 3,
  });
  if (q.isPending) return <Loading text="Opening your exam" />;
  if (q.error)
    return (
      <div className="mx-auto max-w-xl p-10">
        <ErrorBox error={q.error} />
        <Link to="/" className="mt-4 inline-block font-semibold">
          Back to dashboard
        </Link>
      </div>
    );
  return (
    <ExamProvider data={q.data} onReopen={() => post(`/attempts/${id}/open`, { clientId: clientId() })}>
      <Routes>
        <Route index element={<ExamScreen />} />
        <Route path="code/:questionId" element={<CodingPage />} />
      </Routes>
      <Proctor />
      <Overlays />
    </ExamProvider>
  );
}

/** Top bar shared by the exam and coding screens. */
export function ExamBar({ onFinish }) {
  const { data, status, pendingCount, endsAt, section } = useExam();
  const now = useNow(250);
  const examLeft = Math.max(0, (endsAt - now) / 1000);
  const left = section ? Math.max(0, (Math.min(section.endsAt, endsAt) - now) / 1000) : examLeft;
  const plan = data.attempt.sections;
  const lastSection = !section || section.current >= plan.length - 1;
  const late = left <= 300;
  const total = data.assessment.durationMinutes * 60;
  const startedAt = Date.parse(data.attempt.startedAt);
  const span = Math.max(total, (endsAt - startedAt) / 1000);
  const used = Math.min(100, Math.max(0, ((now - startedAt) / 1000 / span) * 100));
  const save =
    status === 'offline'
      ? { text: `Offline. ${pendingCount} kept on this device`, color: 'text-danger', icon: 'M9 5v5M9 12.6v.1' }
      : status === 'saving'
        ? { text: 'Saving', color: 'text-muted', icon: 'M9 5v4l2.5 2' }
        : { text: 'All answers saved', color: 'text-brand-ink', icon: 'M5.8 9.2l2.3 2.3 4.2-4.6' };
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 bg-white px-7 py-3 max-sm:px-4">
        <div className="flex items-center gap-3.5">
          <Logo label={false} />
          <div>
            <div className="wide text-[17px] leading-tight font-bold">{data.assessment.title}</div>
            <div className="text-sm text-muted">
              {data.user.name}
              {data.user.scholarNo ? `, ${data.user.scholarNo}` : ''}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div aria-live="polite" className={`flex items-center gap-2 text-[15px] font-semibold ${save.color}`}>
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <circle cx="9" cy="9" r="7.5" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d={save.icon} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{save.text}</span>
          </div>
          <div
            className={`flex items-baseline gap-2.5 rounded-md px-3.5 py-1 ${late ? 'bg-amber' : 'bg-paper'}`}
            role="timer"
            aria-label={`${minutesWords(left)} left${section ? ' in this section' : ''}`}
          >
            <span className="text-sm font-medium">{section ? `${plan[section.current]?.title ?? 'Section'} left` : 'Time left'}</span>
            <span className="narrow nums text-[30px] leading-tight font-bold">{clock(left)}</span>
          </div>
          <ReportProblem />
          <Button variant="dark" onClick={onFinish}>
            {lastSection ? 'Finish exam' : 'Next section'}
          </Button>
        </div>
      </header>
      <div aria-hidden="true" className="relative h-2.5 overflow-hidden border-b border-line bg-white">
        <div className="absolute inset-y-0 left-0 bg-[#CFE1DA]" style={{ width: `${used}%` }} />
        <div className={`absolute inset-y-0 w-[3px] ${late ? 'bg-[#B45309]' : 'bg-brand'}`} style={{ left: `${used}%` }} />
        <div
          className="absolute inset-0"
          style={{
            background:
              'repeating-linear-gradient(90deg, transparent 0, transparent calc(5.5556% - 1px), #A9C6BB calc(5.5556% - 1px), #A9C6BB 5.5556%)',
          }}
        />
      </div>
      <Banner left={left} />
      <AnnouncementBar />
    </>
  );
}

/** The newest notice from the organisers, until the student dismisses it. */
function AnnouncementBar() {
  const { announcements, data } = useExam();
  const key = `vc-ann-seen-${data.attempt.id}`;
  const [seen, setSeen] = useState(() => Number(sessionStorage.getItem(key) ?? 0));
  const latest = announcements[announcements.length - 1];
  if (!latest || latest.id <= seen) return null;
  const dismiss = () => {
    setSeen(latest.id);
    sessionStorage.setItem(key, String(latest.id));
  };
  return (
    <div role="alert" className="flex items-center justify-between gap-3 bg-ink px-7 py-3 text-white">
      <span>
        <strong className="text-amber">Announcement:</strong> {latest.body}
      </span>
      <button className="font-semibold underline" onClick={dismiss}>
        Got it
      </button>
    </div>
  );
}

/** "Report a problem": tells the organisers about a broken question without leaving the exam. */
function ReportProblem() {
  const { data, paper } = useExam();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [sentNote, setSentNote] = useState(false);
  const mine = useQuery({
    queryKey: ['my-issues', data.attempt.id],
    queryFn: () => get(`/attempts/${data.attempt.id}/issues`),
    enabled: open,
    refetchInterval: open ? 15000 : false,
  });
  const qid = getCurrentQuestion();
  const qn = paper.find((x) => x.id === qid)?.n;
  const send = useMutation({
    mutationFn: () => post(`/attempts/${data.attempt.id}/issues`, { questionId: qid, body: text }),
    onSuccess: () => {
      setText('');
      setSentNote(true);
      mine.refetch();
    },
  });
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          setOpen(true);
          setSentNote(false);
        }}
      >
        Report a problem
      </Button>
      {open && (
        <Modal title="Report a problem" onClose={() => setOpen(false)}>
          <p className="mb-3 text-sub">
            Something wrong with a question, or the screen? The organisers see this straight away. Your timer keeps running.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send.mutate();
            }}
            className="flex flex-col gap-3"
          >
            {qn && <div className="text-[15px] text-muted">About question {qn}</div>}
            <textarea
              rows={4}
              value={text}
              maxLength={1000}
              onChange={(e) => setText(e.target.value)}
              aria-label="Describe the problem"
              placeholder="For example: none of the options is right."
              className="w-full rounded-md border-[1.5px] border-line-strong p-3 focus:border-brand"
            />
            <ErrorBox error={send.error} />
            {sentNote && <p className="font-semibold text-brand-ink">Sent. A reply will show below.</p>}
            <div className="flex gap-3">
              <Button type="submit" busy={send.isPending} disabled={text.trim().length < 5}>
                Send
              </Button>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Close
              </Button>
            </div>
          </form>
          {!!mine.data?.issues.length && (
            <ul className="mt-5 flex flex-col gap-2 border-t border-line pt-4">
              {mine.data.issues.map((i) => (
                <li key={i.id} className="rounded-md bg-paper px-3 py-2">
                  <div>{i.body}</div>
                  <div className="text-[15px] text-sub">
                    {i.reply ? (
                      <>
                        Reply: <strong>{i.reply}</strong>
                      </>
                    ) : i.resolved ? (
                      'Resolved.'
                    ) : (
                      'Waiting for a reply.'
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </>
  );
}

/** Practice mode only: checks the current answer and shows the right one. */
function PracticeCheck({ q, a, onResult }) {
  const { data } = useExam();
  const check = useMutation({
    mutationFn: () => post(`/attempts/${data.attempt.id}/questions/${q.id}/check`, { selected: a?.selected ?? [], text: a?.text ?? '' }),
    onSuccess: onResult,
  });
  return (
    <Button variant="amber" size="lg" busy={check.isPending} disabled={!isAnswered(q, a)} onClick={() => check.mutate()}>
      Check answer
    </Button>
  );
}

function Banner({ left }) {
  const { status, extendedBy, section, data } = useExam();
  const [hideExtended, setHideExtended] = useState(false);
  useEffect(() => setHideExtended(false), [extendedBy]);
  const [movedTo, setMovedTo] = useState(null);
  const first = useRef(section?.current);
  useEffect(() => {
    if (section && section.current !== first.current) {
      setMovedTo(section.current);
      first.current = section.current;
    }
  }, [section]);
  let b = null;
  if (movedTo != null && section?.current === movedTo && left > 300)
    b = {
      bg: 'bg-soft',
      title: `Now in ${data.attempt.sections[movedTo]?.title}.`,
      text: "The previous section is closed. The clock shows this section's time.",
    };
  else if (status === 'offline')
    b = {
      bg: 'bg-danger-soft',
      title: 'You are offline.',
      text: 'Keep going. Your answers are kept on this device and will be sent when the connection returns. The timer is still running.',
    };
  else if (left <= 300 && left > 0)
    b = {
      bg: 'bg-amber-soft',
      title: 'Less than 5 minutes left.',
      text: 'Your exam is submitted by itself when time runs out. You do not need to press anything.',
    };
  else if (extendedBy > 0 && !hideExtended) b = { bg: 'bg-soft', title: `${extendedBy} minutes added.`, text: 'The clock above is already updated.' };
  if (!b) return null;
  return (
    <div role="status" className={`flex items-center justify-between gap-3 px-7 py-3 font-medium ${b.bg}`}>
      <span>
        <strong>{b.title}</strong> {b.text}
      </span>
      {b.title.endsWith('added.') && (
        <button className="font-semibold underline" onClick={() => setHideExtended(true)}>
          Dismiss
        </button>
      )}
      {b.title.startsWith('Now in') && (
        <button className="font-semibold underline" onClick={() => setMovedTo(null)}>
          Dismiss
        </button>
      )}
    </div>
  );
}

function ExamScreen() {
  const { paper: fullPaper, answers, setAnswer, section, data } = useExam();
  const nav = useNavigate();
  // With sections, only the open section's questions are shown.
  const paper = useMemo(() => (section ? fullPaper.filter((x) => x.section === section.current) : fullPaper), [fullPaper, section]);
  const qKey = `vc-q-${section?.current ?? 0}`;
  const [i, setI] = useState(() => Number(sessionStorage.getItem(qKey) ?? 0) || 0);
  const [reviewing, setReviewing] = useState(false);
  useEffect(() => {
    setI(Number(sessionStorage.getItem(qKey) ?? 0) || 0);
  }, [qKey]);
  useEffect(() => sessionStorage.setItem(qKey, String(i)), [i, qKey]);
  const q = paper[Math.min(i, paper.length - 1)];
  useEffect(() => setCurrentQuestion(q?.id ?? null), [q?.id]);
  const [checks, setChecks] = useState({});
  if (!q) return <div className="p-10">This exam has no questions.</div>;
  const a = answers[q.id];
  const picked = a?.selected ?? [];
  const multi = q.type === 'MULTIPLE';
  const marked = !!a?.forReview;
  const practice = data.assessment.practice;
  const checked = checks[q.id];

  const pick = (optionId) => {
    const on = picked.includes(optionId);
    setAnswer(q.id, { selected: multi ? (on ? picked.filter((x) => x !== optionId) : [...picked, optionId]) : [optionId] });
    if (checked) setChecks({ ...checks, [q.id]: null });
  };
  const marksText =
    q.type === 'CODING'
      ? `${q.marks} marks, partial marks per test`
      : `${q.marks} marks, ${q.negativeMarks ? `${q.negativeMarks} lost if wrong` : 'no negative marking'}${multi && q.partialMarks ? ', partial marks' : ''}`;

  return (
    <div className="flex min-h-screen flex-col">
      <ExamBar onFinish={() => setReviewing(true)} />
      <div className="flex flex-1 flex-wrap items-stretch">
        <AnswerSheet paper={paper} current={i} go={setI} />
        <main className="flex min-w-0 flex-[999_1_560px] flex-col">
          <div className="mx-auto w-full max-w-[820px] flex-1 px-8 pt-11 pb-8 max-sm:px-4 max-sm:pt-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-baseline gap-3.5">
                <h1 className="wide text-[22px] font-bold">Question {q.n}</h1>
                <span className="text-[15px] text-muted">{marksText}</span>
              </div>
              <button
                onClick={() => setAnswer(q.id, { forReview: !marked })}
                aria-pressed={marked}
                className={`flex min-h-11 items-center gap-2.5 rounded-md border-[1.5px] px-4 text-[15px] font-semibold ${marked ? 'border-[#D49400] bg-amber-soft' : 'border-[#8FB3A7] bg-white'}`}
              >
                <svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true">
                  <path d="M1.2 1h9.6v12.8L6 10.2l-4.8 3.6z" fill={marked ? '#F2A900' : '#FFFFFF'} stroke="#8A6000" strokeWidth="1.4" />
                </svg>
                {marked ? 'Marked to review' : 'Mark to review'}
              </button>
            </div>
            <Markdown className="mb-6 text-[21px] leading-normal">{q.bodyMd}</Markdown>
            {q.type === 'CODING' ? (
              <div>
                <p className="mb-5 max-w-[56ch] text-lg text-sub">
                  Write a program in C, C++, Java, Python or JavaScript. Your code saves as you type, and you can come back to it at any time.
                </p>
                <Button size="lg" onClick={() => nav(`code/${q.id}`)}>
                  {isAnswered(q, a) ? 'Continue in the code editor' : 'Open the code editor'}
                </Button>
              </div>
            ) : q.type === 'NUMERIC' || q.type === 'TEXT' ? (
              <TypedAnswer
                key={q.id}
                q={q}
                value={a?.text ?? ''}
                onChange={(text) => {
                  setAnswer(q.id, { text }, { debounceMs: 600 });
                  if (checked) setChecks({ ...checks, [q.id]: null });
                }}
              />
            ) : (
              <div className="flex flex-col gap-2.5">
                <div className="text-[15px] text-muted">{multi ? 'Pick all that apply' : 'Pick one'}</div>
                {q.options.map((o, j) => {
                  const on = picked.includes(o.id);
                  const right = checked?.correctOptionIds?.includes(o.id);
                  return (
                    <button
                      key={o.id}
                      onClick={() => pick(o.id)}
                      aria-pressed={on}
                      className={`flex min-h-16 items-center gap-4.5 rounded-lg border-[1.5px] px-5 py-3 text-left text-lg leading-snug transition-colors ${checked && right ? 'border-brand bg-mint ring-2 ring-brand' : checked && on ? 'border-danger bg-danger-soft' : on ? 'border-brand bg-mint' : 'border-[#C0D6CD] bg-white hover:border-brand'}`}
                    >
                      <span
                        className={`h-[34px] w-[34px] flex-none border-2 text-center text-base leading-[30px] font-bold ${multi ? 'rounded-[9px]' : 'rounded-full'} ${on ? 'border-ink bg-ink text-white' : 'border-dot text-sub'}`}
                      >
                        {LETTERS[j]}
                      </span>
                      <Markdown className="min-w-0 flex-1">{o.bodyMd}</Markdown>
                      {checked && right && <span className="text-[15px] font-semibold text-brand-ink">Right answer</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {practice && checked && (
            <div className="mx-auto mb-4 w-full max-w-[820px] px-8 max-sm:px-4">
              <div
                role="status"
                className={`rounded-md border-l-4 px-4 py-3 text-lg ${checked.correct ? 'border-brand bg-mint' : 'border-danger bg-danger-soft'}`}
              >
                <strong>{checked.correct ? 'Right!' : 'Not quite.'}</strong>
                {!checked.correct && checked.answer ? (
                  <>
                    {' '}
                    The right answer is <strong>{checked.answer}</strong>.
                  </>
                ) : !checked.correct ? (
                  ' The right option is highlighted.'
                ) : (
                  ''
                )}
              </div>
            </div>
          )}
          <div className="border-t border-line bg-white">
            <div className="mx-auto flex max-w-[820px] flex-wrap justify-between gap-3 px-8 py-3.5 max-sm:px-4">
              <div className="flex gap-3">
                <Button variant="outline" size="lg" disabled={i === 0} onClick={() => setI(i - 1)}>
                  Previous
                </Button>
                {(q.type === 'SINGLE' || q.type === 'MULTIPLE') && (
                  <Button
                    variant="ghost"
                    size="lg"
                    disabled={!picked.length}
                    onClick={() => {
                      setAnswer(q.id, { selected: [] });
                      setChecks({ ...checks, [q.id]: null });
                    }}
                  >
                    Clear answer
                  </Button>
                )}
                {practice && q.type !== 'CODING' && <PracticeCheck q={q} a={a} onResult={(c) => setChecks({ ...checks, [q.id]: c })} />}
              </div>
              <Button size="lg" className="min-w-[180px] max-sm:flex-1" disabled={i === paper.length - 1} onClick={() => setI(i + 1)}>
                Next question
              </Button>
            </div>
          </div>
        </main>
      </div>
      {reviewing && (
        <ReviewDialog
          onClose={() => setReviewing(false)}
          go={(n) => {
            setI(n);
            setReviewing(false);
          }}
        />
      )}
    </div>
  );
}

/** A box for a number or a short text answer. Saves a moment after typing stops. */
function TypedAnswer({ q, value, onChange }) {
  const [v, setV] = useState(value);
  const numeric = q.type === 'NUMERIC';
  const bad = numeric && v.trim() !== '' && !Number.isFinite(Number(v.replace(/,/g, '')));
  return (
    <div className="max-w-[420px]">
      <label htmlFor={`ans-${q.id}`} className="mb-2 block text-[15px] text-muted">
        {numeric ? 'Type a number' : 'Type your answer'}
      </label>
      <input
        id={`ans-${q.id}`}
        value={v}
        maxLength={numeric ? 40 : 300}
        inputMode={numeric ? 'decimal' : 'text'}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          setV(e.target.value);
          onChange(e.target.value);
        }}
        className={`min-h-16 w-full rounded-lg border-[1.5px] bg-white px-5 text-xl outline-none focus:border-brand ${bad ? 'border-danger' : 'border-[#C0D6CD]'}`}
      />
      {bad && <p className="mt-2 text-danger">That doesn't look like a number. Use digits and a dot, like 3.5.</p>}
      {!numeric && <p className="mt-2 text-[15px] text-muted">Upper or lower case doesn't matter.</p>}
    </div>
  );
}

function AnswerSheet({ paper, current, go }) {
  const { answers, section, data } = useExam();
  const filled = paper.filter((q) => isAnswered(q, answers[q.id])).length;
  const rows = Math.ceil(paper.length / 2);
  const plan = data.attempt.sections;
  return (
    <nav
      aria-label="Answer sheet"
      className="flex min-w-[300px] flex-[0_1_336px] flex-col gap-4 border-r border-line bg-white px-5 py-5.5 max-[700px]:order-2 max-[700px]:basis-full max-[700px]:border-t max-[700px]:border-r-0"
    >
      {section && (
        <ol className="flex flex-col gap-1 border-b border-line pb-3.5" aria-label="Sections">
          {plan.map((p, k) => (
            <li
              key={p.id}
              className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[15px] ${k === section.current ? 'bg-mint font-bold' : 'text-muted'}`}
            >
              <span>
                {k + 1}. {p.title}
              </span>
              <span>{k < section.current ? 'Closed' : k === section.current ? 'Open now' : `${p.durationMinutes} min`}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="flex items-baseline justify-between">
        <h2 className="wide text-lg font-bold">Answer sheet</h2>
        <span className="text-[15px] text-muted">
          {filled} of {paper.length} filled
        </span>
      </div>
      <div className="grid grid-flow-col grid-cols-2 gap-x-2" style={{ gridTemplateRows: `repeat(${rows}, 44px)` }}>
        {paper.map((q, idx) => (
          <SheetRow key={q.id} q={q} a={answers[q.id]} current={idx === current} onClick={() => go(idx)} />
        ))}
      </div>
      <div className="flex flex-col gap-2 border-t border-line pt-3.5 text-sm text-sub">
        <div className="flex items-center gap-2.5">
          <span className="h-4 w-4 rounded-full bg-ink" />
          Your saved choice
        </div>
        <div className="flex items-center gap-2.5">
          <svg width="16" height="16" viewBox="0 0 12 16" aria-hidden="true">
            <path d="M1 0h10v15l-5-4-5 4z" fill="#F2A900" />
          </svg>
          Marked to review. Still counts
        </div>
        <div className="flex items-center gap-2.5">
          <span className="h-4 w-4 rounded border-[1.5px] border-dot" />
          Square means pick all that apply
        </div>
      </div>
    </nav>
  );
}

function SheetRow({ q, a, current, onClick }) {
  const sel = a?.selected ?? [];
  const label = `Question ${q.n}${isAnswered(q, a) ? ', answered' : ', not answered'}${a?.forReview ? ', marked to review' : ''}`;
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-current={current ? 'true' : undefined}
      className={`relative flex items-center gap-1 rounded-[5px] pr-1 pl-1.5 text-left ${current ? 'bg-soft shadow-[inset_0_0_0_2px_#0D6F56]' : 'hover:bg-[#E2EEE9]'}`}
    >
      <span className="nums w-5 flex-none text-[15px] font-semibold">{q.n}</span>
      {q.type === 'NUMERIC' || q.type === 'TEXT' ? (
        <span
          className={`h-[22px] w-[92px] flex-none rounded-[5px] border-[1.5px] text-center text-xs leading-[19px] font-semibold ${isAnswered(q, a) ? 'border-ink bg-ink text-white' : 'border-dot bg-white'}`}
        >
          {q.type === 'NUMERIC' ? 'Number' : 'Text'}
        </span>
      ) : q.type === 'CODING' ? (
        <span
          className={`h-[22px] w-[92px] flex-none rounded-[5px] border-[1.5px] text-center text-xs leading-[19px] font-semibold ${isAnswered(q, a) ? 'border-ink bg-ink text-white' : 'border-dot bg-white'}`}
        >
          Code
        </span>
      ) : (
        q.options.slice(0, 5).map((o, j) => {
          const on = sel.includes(o.id);
          return (
            <span
              key={o.id}
              className={`h-5 w-5 flex-none border-[1.5px] text-center text-[11px] leading-[17px] font-semibold ${q.type === 'MULTIPLE' ? 'rounded-[5px]' : 'rounded-full'} ${on ? 'border-ink bg-ink text-white' : 'border-line-strong bg-white text-muted'}`}
            >
              {LETTERS[j]}
            </span>
          );
        })
      )}
      {a?.forReview && (
        <svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true" className="flex-none">
          <path d="M1 0h10v15l-5-4-5 4z" fill="#F2A900" />
        </svg>
      )}
    </button>
  );
}

export function ReviewDialog({ onClose, go }) {
  const { paper: fullPaper, answers, endsAt: examEnd, finish: finishExam, pendingCount, section, nextSection, data } = useExam();
  const plan = data.attempt.sections;
  const paper = section ? fullPaper.filter((q) => q.section === section.current) : fullPaper;
  const lastSection = !section || section.current >= plan.length - 1;
  const endsAt = section ? Math.min(section.endsAt, examEnd) : examEnd;
  const finish = lastSection ? finishExam : nextSection;
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const answered = paper.filter((q) => isAnswered(q, answers[q.id])).length;
  const blank = paper.findIndex((q) => !isAnswered(q, answers[q.id]));
  const markedIdx = paper.map((q, i) => (answers[q.id]?.forReview ? i : -1)).filter((i) => i >= 0);
  const rows = [
    { n: answered, t: answered === 1 ? 'question answered' : 'questions answered', to: -1 },
    { n: paper.length - answered, t: 'left blank', to: blank },
    { n: markedIdx.length, t: 'marked to review', to: markedIdx[0] ?? -1 },
  ];
  return (
    <Modal title={lastSection ? 'Finish your exam?' : `Finish ${plan[section.current]?.title ?? 'this section'}?`} onClose={onClose}>
      <p className="mb-5 text-sub">
        {lastSection
          ? `You still have ${minutesWords((endsAt - now) / 1000)}. Once you finish, you cannot come back to change answers.`
          : `You still have ${minutesWords((endsAt - now) / 1000)} in this section. Once you move on, this section closes and you cannot come back to it. Next: ${plan[section.current + 1]?.title} (${plan[section.current + 1]?.durationMinutes} minutes).`}
      </p>
      <div className="mb-6 flex flex-col border-t border-line">
        {rows.map((r) => (
          <div key={r.t} className="flex min-h-[52px] items-center justify-between gap-3 border-b border-line">
            <span>
              <strong className="nums">{r.n}</strong> {r.t}
            </span>
            {go && r.to >= 0 && r.n > 0 && (
              <button onClick={() => go(r.to)} className="min-h-11 px-1 font-semibold text-brand-ink underline underline-offset-[3px]">
                Go to first
              </button>
            )}
          </div>
        ))}
      </div>
      {pendingCount > 0 && (
        <p className="mb-4 rounded-md bg-amber-soft px-3 py-2">{pendingCount} answer(s) are still being sent. Finishing will send them first.</p>
      )}
      <ErrorBox error={error} />
      <div className="mt-2 flex flex-wrap gap-3">
        <Button size="lg" className="flex-[1_1_200px]" onClick={onClose}>
          Keep working
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="flex-[1_1_200px] border-ink"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await finish();
              onClose();
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          {lastSection ? 'Finish exam' : 'Close section and move on'}
        </Button>
      </div>
    </Modal>
  );
}

/** Full-screen states: finished, time up, or opened on another device. */
function Overlays() {
  const { ended, replaced, takeOver, paper, answers, pendingCount, status, data } = useExam();
  const [busy, setBusy] = useState(false);
  const answered = useMemo(() => paper.filter((q) => isAnswered(q, answers[q.id])).length, [paper, answers]);
  if (ended) {
    const title =
      ended.reason === 'TIME_UP'
        ? 'Time is up. Your exam was submitted.'
        : ended.reason === 'ADMIN'
          ? 'An organiser submitted your exam.'
          : ended.reason === 'VIOLATIONS'
            ? 'Your exam was submitted automatically.'
            : 'Your exam is submitted.';
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-dark p-6 text-white">
        <div className="max-w-[520px]">
          <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true">
            <circle cx="36" cy="36" r="34" fill="#F2A900" />
            <path d="M22 37l10 10 19-22" fill="none" stroke="#10231E" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h2 className="wide mt-6 mb-2.5 text-[40px] leading-tight font-bold">{title}</h2>
          {ended.reason === 'VIOLATIONS' && (
            <p className="mb-3 rounded-md bg-white/10 px-4 py-3 text-lg">
              {ended.why ?? 'The exam rules were broken too many times.'} The organisers will review it.
            </p>
          )}
          <p className="mb-6 text-lg text-on-dark">
            {pendingCount > 0 && status === 'offline'
              ? `${pendingCount} answer(s) could not be sent before the end because you were offline. Tell an organiser now.`
              : `${answered === 0 ? 'No answers were given.' : answered === 1 ? 'Your 1 answer is stored.' : `All ${answered} answers are stored.`} ${data.assessment.practice ? 'This was a practice test, so your result is ready now.' : 'Results appear on your dashboard when Vision Club publishes them.'}`}
          </p>
          {data.assessment.practice && (
            <Link
              to={`/exams/${data.assessment.id}/result`}
              className="mr-3 inline-flex min-h-[50px] items-center rounded-md bg-amber px-6 font-bold text-ink no-underline"
            >
              See your result
            </Link>
          )}
          <Link to="/" className="inline-flex min-h-[50px] items-center rounded-md bg-white px-6 font-bold text-brand-dark no-underline">
            Go to dashboard
          </Link>
        </div>
      </div>
    );
  }
  if (replaced) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(7,53,43,.75)] p-6">
        <div role="alertdialog" aria-modal="true" className="max-w-[520px] rounded-xl bg-white p-8">
          <h2 className="wide mb-2 text-2xl font-bold">This exam is open somewhere else</h2>
          <p className="mb-6 text-sub">
            You opened it on another device or tab, so this one stopped saving. Your time keeps running. If you want to continue here, take over. The
            other one will stop.
          </p>
          <Button
            size="lg"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await takeOver();
              } finally {
                setBusy(false);
              }
            }}
          >
            Continue on this device
          </Button>
        </div>
      </div>
    );
  }
  return null;
}
