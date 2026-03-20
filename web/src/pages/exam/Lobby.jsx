// The instructions and waiting room. Students arrive early, read the rules, check their device,
// try a practice question, and the Start button unlocks the moment the exam opens.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { get, post, serverNow } from '../../lib/api';
import { useNow } from '../../lib/useNow';
import { clock, dateOf, timeOf, untilText } from '../../lib/time';

import { Button, Checkbox, ErrorBox, Input, Loading, Markdown, PhaseBadge } from '../../components/ui';
import { Header, participantLinks } from '../../components/Header';
import { SystemCheck } from '../../components/SystemCheck';
import { rulesForStudents } from '../../lib/proctoring';
import { SelfView, enterFullscreen } from './proctor';
import { cameraStream, sharedScreen, startCamera, startScreenShare } from '../../lib/media';

export function ExamLobbyPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['assessment', id], queryFn: () => get(`/assessments/${id}`), refetchInterval: 20_000 });
  const now = useNow();
  const [agreed, setAgreed] = useState(false);
  const [camOn, setCamOn] = useState(() => !!cameraStream());
  const [shareOn, setShareOn] = useState(() => !!sharedScreen());
  const [mediaError, setMediaError] = useState(null);
  const [password, setPassword] = useState('');
  const start = useMutation({
    mutationFn: () => post(`/assessments/${id}/start`, password ? { password } : {}),
    onSuccess: (r) => nav(`/attempts/${r.attemptId}`),
  });
  const resume = async (attemptId) => {
    if (q.data?.assessment.proctoring.trackEvents && q.data.assessment.proctoring.requireFullscreen) await enterFullscreen();
    nav(`/attempts/${attemptId}`);
  };

  if (q.isPending) return <Loading />;
  if (q.error)
    return (
      <div className="p-8">
        <ErrorBox error={q.error} />
      </div>
    );
  const { assessment: a, attempt } = q.data;
  const startsIn = a.startsAt ? (Date.parse(a.startsAt) - now) / 1000 : 0;
  const closesIn = a.endsAt ? (Date.parse(a.endsAt) - now) / 1000 : Infinity;
  const open = a.phase !== 'DRAFT' && startsIn <= 0 && closesIn > 0;
  const lateBy = closesIn < a.durationMinutes * 60 ? closesIn : null;

  const rules = rulesForStudents(a.proctoring);
  const extended = !!screen.isExtended;
  const screenBlocked = a.proctoring.trackEvents && a.proctoring.singleScreen && extended;
  const needCam = a.proctoring.trackEvents && a.proctoring.webcam;
  const needShare = a.proctoring.trackEvents && a.proctoring.screenShare;
  const mediaReady = (!needCam || camOn) && (!needShare || shareOn);
  const begin = async () => {
    // Fullscreen has to be asked for from the click itself, before anything else.
    if (a.proctoring.trackEvents && a.proctoring.requireFullscreen) await enterFullscreen();
    start.mutate();
  };
  const parts = [
    a.single && `${a.single} single-choice`,
    a.multiple && `${a.multiple} multiple-select`,
    a.typed && `${a.typed} typed-answer`,
    a.coding && `${a.coding} coding`,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="min-h-screen">
      <Header links={participantLinks} />
      <main className="mx-auto max-w-[1200px] px-8 pt-10 pb-16 max-sm:px-4">
        <Link to="/" className="font-semibold">
          ← Dashboard
        </Link>
        <div className="mt-4 mb-8 flex flex-wrap items-end justify-between gap-6">
          <div>
            <PhaseBadge phase={a.phase} />
            <h1 className="mt-2 text-[42px] leading-tight font-bold" style={{ fontStretch: '114%' }}>
              {a.title}
            </h1>
            <p className="mt-1 text-sub">
              {a.questionCount} questions{a.randomPick ? ' picked at random for you' : ` (${parts})`}. {a.randomPick ? 'About ' : ''}
              {a.totalMarks} marks. {a.durationMinutes} minutes.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-start gap-10">
          <section className="min-w-0 flex-[999_1_560px]">
            <div className="rounded-xl bg-white p-8 max-sm:p-5">
              <h2 className="wide mb-4 text-xl font-bold">Instructions</h2>
              {a.instructionsMd ? (
                <Markdown className="text-[17px]">{a.instructionsMd}</Markdown>
              ) : (
                <p className="text-muted">No special instructions.</p>
              )}
              <h3 className="wide mt-8 mb-3 text-lg font-bold">How this exam works</h3>
              <ul className="flex list-disc flex-col gap-2 pl-5 text-sub">
                <li>
                  The timer starts when you press <strong>Start</strong>, and runs on our server. Changing your laptop's clock does nothing.
                </li>
                <li>
                  Every answer saves by itself. The top bar says <strong>All answers saved</strong> when everything is safe.
                </li>
                <li>If the internet drops, keep working. Answers wait on this device and are sent when it returns.</li>
                <li>If your laptop dies, sign in on another one. Your exam opens where you left it, with the same time left.</li>
                <li>When time runs out, the exam is submitted for you.</li>
                {a.sections.length > 0 && (
                  <li>
                    The exam has {a.sections.length} timed sections: {a.sections.map((s) => `${s.title} (${s.durationMinutes} min)`).join(', then ')}.
                    You do them in order. When a section's time ends, or you move on, it closes and you cannot go back.
                  </li>
                )}
                {a.typed > 0 && <li>Some questions ask you to type a number or a short answer instead of picking an option.</li>}
                {a.negativeMarking && <li>Some questions take marks away for a wrong answer. The marks are shown on each question.</li>}
                {a.practice && (
                  <li>
                    <strong>Practice mode:</strong> press <strong>Check answer</strong> on any question to see if you're right. Your result appears as
                    soon as you finish.
                  </li>
                )}
                {a.certificate && <li>Students who qualify get a certificate they can print once results are published.</li>}
                {a.coding > 0 && (
                  <li>
                    Coding questions accept C, C++, Java, Python and JavaScript. Use <strong>Run with my input</strong> to try your own test. Your
                    best submission counts, and code you didn't submit is submitted when time ends.
                  </li>
                )}
              </ul>
              {rules.length > 0 && (
                <>
                  <h3 className="wide mt-8 mb-3 text-lg font-bold">Exam rules</h3>
                  <ul className="flex list-disc flex-col gap-2 pl-5 text-sub">
                    {rules.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            {a.phase === 'UPCOMING' && <PracticeQuestion />}
          </section>

          <aside className="min-w-0 flex-[1_1_320px]">
            <div className="rounded-xl bg-brand-dark p-7 text-white">
              {attempt?.submittedAt ? (
                <>
                  <div className="wide text-2xl font-bold">You've finished</div>
                  <p className="mt-2 text-on-dark">
                    Your answers are stored.{' '}
                    {a.resultsPublished || a.practice ? 'Results are out.' : 'Results appear when Vision Club publishes them.'}
                  </p>
                  {(a.resultsPublished || a.practice) && (
                    <Link
                      to={`/exams/${a.id}/result`}
                      className="mt-5 inline-flex min-h-12 items-center rounded-md bg-amber px-6 font-bold text-ink no-underline"
                    >
                      See your result
                    </Link>
                  )}
                </>
              ) : attempt ? (
                <>
                  <div className="wide text-2xl font-bold">Exam in progress</div>
                  <p className="mt-2 text-on-dark">Time keeps running while you're away.</p>
                  <Button variant="amber" size="lg" className="mt-5 w-full" onClick={() => resume(attempt.id)}>
                    Continue the exam
                  </Button>
                </>
              ) : (
                <>
                  <div className="text-lg text-on-dark">{open ? 'The exam is open' : closesIn <= 0 ? 'This exam has closed' : 'Starts in'}</div>
                  {!open && closesIn > 0 && <div className="narrow nums text-[88px] leading-none font-bold">{untilText(startsIn)}</div>}
                  <div className="mt-3 text-on-dark">
                    {dateOf(a.startsAt)}, {timeOf(a.startsAt)} to {timeOf(a.endsAt)}
                  </div>
                  {open && lateBy != null && (
                    <p className="mt-3 rounded-md bg-amber-soft px-3 py-2 text-ink">
                      The exam closes in {clock(lateBy)}, so you'll have that long instead of {a.durationMinutes} minutes.
                    </p>
                  )}
                  {closesIn > 0 && (
                    <div className="mt-6 rounded-lg bg-white/10 p-3">
                      <Checkbox
                        checked={agreed}
                        onChange={setAgreed}
                        label={
                          <span className="text-white">
                            {rules.length ? "I've read the instructions and agree to the exam rules" : "I've read the instructions"}
                          </span>
                        }
                      />
                    </div>
                  )}
                  {closesIn > 0 && (needCam || needShare) && (
                    <div className="mt-4 flex flex-col gap-3 rounded-lg bg-white/10 p-3">
                      {needCam &&
                        (camOn ? (
                          <div>
                            <div className="mb-2 text-on-dark">Camera on. Keep your face in view.</div>
                            <SelfView big />
                          </div>
                        ) : (
                          <Button
                            variant="outline"
                            className="!border-white !bg-transparent text-white hover:!bg-white/10"
                            onClick={async () => {
                              setMediaError(null);
                              try {
                                await startCamera();
                                setCamOn(true);
                              } catch {
                                setMediaError('The camera could not start. Allow it in your browser and make sure no other app is using it.');
                              }
                            }}
                          >
                            Turn on your camera
                          </Button>
                        ))}
                      {needShare &&
                        (shareOn ? (
                          <div className="text-on-dark">Screen shared.</div>
                        ) : (
                          <Button
                            variant="outline"
                            className="!border-white !bg-transparent text-white hover:!bg-white/10"
                            onClick={async () => {
                              setMediaError(null);
                              try {
                                await startScreenShare();
                                setShareOn(true);
                              } catch (e) {
                                setMediaError(e.message || 'Screen sharing was refused.');
                              }
                            }}
                          >
                            Share your entire screen
                          </Button>
                        ))}
                      {mediaError && <p className="rounded-md bg-amber-soft px-3 py-2 text-ink">{mediaError}</p>}
                    </div>
                  )}
                  {closesIn > 0 && a.restrictedNetwork && !a.networkOk && (
                    <p className="mt-4 rounded-md bg-amber-soft px-3 py-2 text-ink">
                      This exam can only be taken from the approved network (for example the college lab). You are on a different one, so Start will
                      not work here.
                    </p>
                  )}
                  {closesIn > 0 && a.needsPassword && (
                    <div className="mt-4 rounded-lg bg-white/10 p-3">
                      <label htmlFor="exam-password" className="mb-1.5 block font-semibold">
                        Exam password
                      </label>
                      <Input
                        id="exam-password"
                        value={password}
                        autoComplete="off"
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="The invigilator will tell you"
                        className="text-ink"
                      />
                    </div>
                  )}
                  {closesIn > 0 && screenBlocked && (
                    <p className="mt-4 rounded-md bg-amber-soft px-3 py-2 text-ink">
                      A second screen is connected. This exam allows one screen only: disconnect it, then reload this page.
                    </p>
                  )}
                  {closesIn > 0 && (
                    <Button
                      variant="amber"
                      size="lg"
                      className="mt-4 w-full"
                      disabled={!open || !agreed || screenBlocked || !mediaReady || (a.needsPassword && !password.trim())}
                      busy={start.isPending}
                      onClick={begin}
                    >
                      {open ? 'Start the exam' : 'Start unlocks when the exam opens'}
                    </Button>
                  )}
                  {start.error && (
                    <div className="mt-3">
                      <ErrorBox error={start.error} />
                    </div>
                  )}
                </>
              )}
            </div>
            {!attempt?.submittedAt && <DeviceCheck camera="hidden" />}
          </aside>
        </div>
      </main>
    </div>
  );
}

function DeviceCheck({ camera }) {
  return (
    <div className="mt-6 rounded-xl bg-white p-6">
      <h2 className="wide mb-3 text-lg font-bold">Device check</h2>
      <SystemCheck camera={camera} />
    </div>
  );
}

/** A practice question that runs only in the browser, so students learn the answer sheet before it counts. */
function PracticeQuestion() {
  const [pick, setPick] = useState(null);
  const options = ['3', '5', '6', '9'];
  return (
    <div className="mt-6 rounded-xl border-2 border-dashed border-line-strong p-8 max-sm:p-5">
      <div className="mb-1 text-sm font-semibold tracking-wide text-muted uppercase">Practice while you wait · not marked</div>
      <p className="mb-4 text-xl">How many sides does a hexagon have?</p>
      <div className="flex flex-col gap-2.5">
        {options.map((o, i) => (
          <button
            key={o}
            onClick={() => setPick(i)}
            aria-pressed={pick === i}
            className={`flex min-h-14 items-center gap-4 rounded-lg border-[1.5px] px-5 text-left text-lg ${pick === i ? 'border-brand bg-mint' : 'border-[#C0D6CD] bg-white hover:border-brand'}`}
          >
            <span
              className={`h-8 w-8 flex-none rounded-full border-2 text-center leading-7 font-bold ${pick === i ? 'border-ink bg-ink text-white' : 'border-dot text-sub'}`}
            >
              {'ABCD'[i]}
            </span>
            {o}
          </button>
        ))}
      </div>
      {pick != null && (
        <p className="mt-4 font-medium">
          {pick === 2
            ? 'Right. In the exam, your choice is saved the moment you click.'
            : 'Not quite, it is 6. In the exam you can change your answer any time before the end.'}
        </p>
      )}
    </div>
  );
}
