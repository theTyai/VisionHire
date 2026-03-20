// The coding screen: the problem on the left, the editor on the right, and one mark per test below.
import '../../lib/monaco';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Editor from '@monaco-editor/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../../lib/api';
import { LANGUAGE_NAMES, VERDICT_TEXT } from '../../lib/types';
import { Button, ErrorBox, Markdown, Select } from '../../components/ui';
import { useExam } from './engine';
import { STARTERS, isStarter } from './starters';
import { ExamBar, ReviewDialog } from './Exam';
import { pastedJustNow, reportEvent, setCurrentQuestion } from './proctor';

const MONACO_LANG = { C: 'c', CPP: 'cpp', JAVA: 'java', PYTHON: 'python', JAVASCRIPT: 'javascript' };

/** Editor look, remembered on this computer. */

const PREFS_KEY = 'vc-editor-prefs';
function loadPrefs() {
  try {
    return { theme: 'light', fontSize: 15, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') };
  } catch {
    return { theme: 'light', fontSize: 15 };
  }
}

export function CodingPage() {
  const { questionId } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { paper, answers, setAnswer, data, flush, section } = useExam();
  const q = paper.find((x) => x.id === questionId);
  const saved = q ? answers[q.id] : undefined;
  const [language, setLanguage] = useState(saved?.language ?? 'CPP');
  const [reviewing, setReviewing] = useState(false);
  const [sending, setSending] = useState(null);
  const [error, setError] = useState(null);
  const [prefs, setPrefsState] = useState(loadPrefs);
  const setPrefs = (p) => {
    setPrefsState(p);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    } catch {
      /* ignore */
    }
  };
  const [customOpen, setCustomOpen] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const code = saved?.code ?? STARTERS[language];

  const subs = useQuery({
    queryKey: ['subs', data.attempt.id, questionId],
    queryFn: () => get(`/attempts/${data.attempt.id}/questions/${questionId}/submissions`),
    refetchInterval: (query) => (query.state.data?.submissions.some((s) => s.status === 'QUEUED' || s.status === 'RUNNING') ? 2000 : false),
    enabled: !!q,
  });
  const list = subs.data?.submissions ?? [];
  const latest = list[0];
  const busy = list.some((s) => s.status === 'QUEUED' || s.status === 'RUNNING');
  const bestFinal = useMemo(
    () => list.filter((s) => !s.sampleOnly && s.marks != null).reduce((b, s) => (!b || (s.marks ?? 0) > (b.marks ?? 0) ? s : b), null),
    [list],
  );

  useEffect(() => setCurrentQuestion(questionId ?? null), [questionId]);
  useEffect(() => {
    if (saved?.language && saved.language !== language) setLanguage(saved.language);
  }, [saved?.language]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!q || q.type !== 'CODING') return <div className="p-10">That question is not a coding question.</div>;
  if (section && q.section !== section.current) {
    return (
      <div className="mx-auto max-w-xl p-10">
        <p className="mb-4 text-lg">This question is in a section that is not open.</p>
        <Button onClick={() => nav(`/attempts/${data.attempt.id}`)}>Back to the exam</Button>
      </div>
    );
  }

  function changeLanguage(l) {
    // Swap the starter code only if the student has not written anything yet.
    setLanguage(l);
    setAnswer(q.id, { language: l, code: isStarter(code) ? STARTERS[l] : code });
  }

  async function send(kind, custom = false) {
    setSending(kind);
    setError(null);
    try {
      setAnswer(q.id, { code, language });
      await flush();
      await post(`/attempts/${data.attempt.id}/questions/${q.id}/${kind}`, {
        device: data.attempt.deviceNo,
        requestId: crypto.randomUUID(),
        language,
        code,
        ...(custom ? { customInput } : {}),
      });
      await qc.invalidateQueries({ queryKey: ['subs', data.attempt.id, questionId] });
    } catch (e) {
      setError(e);
    } finally {
      setSending(null);
    }
  }

  return (
    <div className="flex h-screen flex-col">
      <ExamBar onFinish={() => setReviewing(true)} />
      <div className="flex min-h-0 flex-1 max-lg:flex-col max-lg:overflow-y-auto">
        <section className="min-h-0 overflow-y-auto border-r border-line bg-white px-7 py-6 lg:w-[42%]">
          <button onClick={() => nav(`/attempts/${data.attempt.id}`)} className="mb-4 font-semibold text-brand-ink">
            ← Back to all questions
          </button>
          <div className="mb-1 text-[15px] text-muted">
            Question {q.n} · {q.marks} marks · {q.timeLimitMs / 1000} s · {q.memoryLimitMb} MB
          </div>
          <h1 className="wide mb-4 text-2xl font-bold">{q.title}</h1>
          <Markdown className="text-[17px]">{q.bodyMd}</Markdown>
          {q.samples.map((s, i) => (
            <div key={i} className="mt-5 grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              <div>
                <div className="mb-1 text-sm font-semibold text-muted">Sample input {i + 1}</div>
                <pre className="overflow-x-auto rounded-md border border-line bg-paper p-3 font-mono text-sm">{s.input}</pre>
              </div>
              <div>
                <div className="mb-1 text-sm font-semibold text-muted">Expected output</div>
                <pre className="overflow-x-auto rounded-md border border-line bg-paper p-3 font-mono text-sm">{s.expected}</pre>
              </div>
            </div>
          ))}
          <p className="mt-6 text-[15px] text-muted">
            Your best submission counts. Code you didn't submit is submitted for you when time ends. Java, Python and JavaScript get more time than C
            and C++.
          </p>
        </section>
        <section className="flex min-h-[520px] min-w-0 flex-1 flex-col bg-paper">
          <div className="flex flex-wrap items-center gap-3 border-b border-line bg-white px-4 py-2.5">
            <label htmlFor="lang" className="sr-only">
              Language
            </label>
            <Select id="lang" value={language} onChange={(e) => changeLanguage(e.target.value)} className="!min-h-10 !w-auto">
              {Object.keys(LANGUAGE_NAMES).map((l) => (
                <option key={l} value={l}>
                  {LANGUAGE_NAMES[l]}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Editor font size"
              value={prefs.fontSize}
              onChange={(e) => setPrefs({ ...prefs, fontSize: Number(e.target.value) })}
              className="!min-h-10 !w-auto"
            >
              {[13, 15, 17, 20].map((n) => (
                <option key={n} value={n}>
                  {n}px
                </option>
              ))}
            </Select>
            <Button
              size="sm"
              variant="ghost"
              aria-label={prefs.theme === 'dark' ? 'Light editor' : 'Dark editor'}
              onClick={() => setPrefs({ ...prefs, theme: prefs.theme === 'dark' ? 'light' : 'dark' })}
            >
              {prefs.theme === 'dark' ? 'Light' : 'Dark'}
            </Button>
            <div className="flex-1" />
            <Button variant="ghost" size="sm" aria-expanded={customOpen} onClick={() => setCustomOpen(!customOpen)}>
              My input
            </Button>
            <Button variant="outline" busy={sending === 'run'} disabled={busy || !!sending} onClick={() => send('run')}>
              Run samples
            </Button>
            <Button busy={sending === 'submit'} disabled={busy || !!sending} onClick={() => send('submit')}>
              Submit
            </Button>
          </div>
          <div className="min-h-[300px] flex-1">
            <Editor
              language={MONACO_LANG[language]}
              value={code}
              onChange={(v) => setAnswer(q.id, { code: v ?? '', language }, { debounceMs: 1200 })}
              onMount={(editor) => {
                // A big block of code appearing at once, without a paste we already saw, is worth a look.
                editor.onDidChangeModelContent((e) => {
                  if (e.isFlush || pastedJustNow() || isStarter(editor.getValue())) return;
                  const chars = Math.max(0, ...e.changes.map((c) => c.text.length));
                  if (chars >= 200) reportEvent('LARGE_INSERT', { chars });
                });
              }}
              theme={prefs.theme === 'dark' ? 'vs-dark' : 'vs'}
              options={{
                fontSize: prefs.fontSize,
                fontFamily: '"IBM Plex Mono", monospace',
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                tabSize: 4,
                automaticLayout: true,
              }}
            />
          </div>
          {customOpen && (
            <div className="flex flex-wrap items-end gap-3 border-t border-line bg-white px-4 py-3">
              <label className="min-w-0 flex-1">
                <span className="mb-1 block text-sm font-semibold text-muted">Your own input (nothing is checked, you just see the output)</span>
                <textarea
                  rows={3}
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  spellCheck={false}
                  className="w-full rounded-md border-[1.5px] border-line-strong p-2 font-mono text-sm focus:border-brand"
                />
              </label>
              <Button variant="outline" busy={sending === 'run' && customOpen} disabled={busy || !!sending} onClick={() => send('run', true)}>
                Run with my input
              </Button>
            </div>
          )}
          <Results latest={latest} best={bestFinal} queue={subs.data?.queueLength ?? 0} error={error} />
        </section>
      </div>
      {reviewing && <ReviewDialog onClose={() => setReviewing(false)} />}
    </div>
  );
}

function Results({ latest, best, queue, error }) {
  return (
    <div className="max-h-[38vh] overflow-y-auto border-t border-line bg-white px-5 py-4">
      <ErrorBox error={error} />
      {!latest ? (
        <p className="text-muted">Run your code on the samples, then submit. Results appear here.</p>
      ) : (
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div className="text-lg font-bold">
              {latest.custom ? 'Run with your input: ' : latest.sampleOnly ? 'Sample run: ' : 'Submission: '}
              <span
                className={
                  latest.status === 'ACCEPTED'
                    ? 'text-brand-ink'
                    : latest.status === 'QUEUED' || latest.status === 'RUNNING'
                      ? 'text-muted'
                      : 'text-danger'
                }
              >
                {latest.custom && latest.status === 'ACCEPTED' ? 'Finished' : (VERDICT_TEXT[latest.status] ?? latest.status)}
              </span>
              {latest.status === 'QUEUED' && queue > 1 && <span className="ml-2 text-[15px] font-normal text-muted">{queue} in the queue</span>}
            </div>
            {best && (
              <div className="text-[15px] text-sub">
                Best so far: <strong className="nums">{best.marks}</strong> marks ({best.passed}/{best.total} tests)
              </div>
            )}
          </div>
          {latest.custom && latest.tests[0] && (
            <div className="mt-3">
              <div className="mb-1 text-sm font-semibold text-muted">
                Output{latest.tests[0].timeMs != null ? ` (${latest.tests[0].timeMs} ms)` : ''}
              </div>
              <pre className="max-h-48 overflow-auto rounded-md border border-line bg-paper p-3 font-mono text-[13px]">
                {latest.tests[0].output || '(nothing printed)'}
              </pre>
            </div>
          )}
          {latest.tests.length > 0 && !latest.custom && (
            <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Tests">
              {latest.tests.map((t, i) => (
                <span
                  key={i}
                  title={`Test ${i + 1}: ${VERDICT_TEXT[t.verdict] ?? t.verdict}${t.timeMs != null ? `, ${t.timeMs} ms` : ''}`}
                  className={`flex h-8 w-8 items-center justify-center rounded-full border-2 text-sm font-bold ${t.verdict === 'ACCEPTED' ? 'border-ink bg-ink text-white' : 'border-danger text-danger'}`}
                >
                  {t.verdict === 'ACCEPTED' ? '✓' : '✕'}
                </span>
              ))}
            </div>
          )}
          {latest.compileOutput && (
            <pre className="mt-3 max-h-48 overflow-auto rounded-md bg-[#1E1E1E] p-3 font-mono text-[13px] text-[#F3F3F3]">{latest.compileOutput}</pre>
          )}
          {!latest.custom &&
            latest.tests
              .filter((t) => t.sample && t.output != null && t.verdict !== 'ACCEPTED')
              .slice(0, 2)
              .map((t, i) => (
                <div key={i} className="mt-3">
                  <div className="mb-1 text-sm font-semibold text-muted">Your output on sample {i + 1}</div>
                  <pre className="max-h-40 overflow-auto rounded-md border border-line bg-paper p-3 font-mono text-[13px]">
                    {t.output || '(nothing printed)'}
                  </pre>
                </div>
              ))}
        </div>
      )}
    </div>
  );
}
