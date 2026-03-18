// The exam engine: keeps answers, saves them reliably, and keeps time with the server.
//
// How saving works:
// - Every change gets a version number that only goes up. The server ignores an older version
//   arriving after a newer one, so answers can never go backwards.
// - Changes wait in a "pending" list (also copied to localStorage) until the server confirms them.
//   If the internet drops, they stay there and are retried; a page refresh does not lose them either.
// - "All answers saved" is shown only when the pending list is empty.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, get, post, put, serverNow } from '../../lib/api';
import type { Announcement, Language, OpenAttempt, PaperQuestion } from '../../lib/types';
import { getCurrentQuestion } from './current';
import { isStarter } from './starters';

export type Answer = { selected: string[]; code: string | null; text: string | null; language: Language | null; forReview: boolean; version: number };
export type SaveStatus = 'saved' | 'saving' | 'offline';
export type Ending = null | { reason: 'STUDENT' | 'TIME_UP' | 'ADMIN' | 'CLOSED' | 'VIOLATIONS'; why?: string };
export type AdminMessage = { text: string; at: string } | null;

type Engine = {
  data: OpenAttempt;
  paper: PaperQuestion[];
  answers: Record<string, Answer>;
  status: SaveStatus;
  pendingCount: number;
  endsAt: number;
  replaced: boolean;
  ended: Ending;
  extendedBy: number;
  setAnswer: (questionId: string, change: Partial<Omit<Answer, 'version'>>, opts?: { debounceMs?: number }) => void;
  flush: () => Promise<boolean>;
  finish: () => Promise<void>;
  takeOver: () => Promise<void>;
  /** The device number this tab holds; sent with every change so a second tab is noticed. */
  device: () => number;
  /** The server closed the exam (for example for breaking the rules). */
  endNow: (reason: NonNullable<Ending>['reason'], why?: string) => void;
  adminMessage: AdminMessage;
  /** Sections: which one is open (0-based), and when it closes (ms). null = no sections. */
  section: { current: number; endsAt: number } | null;
  /** Closes the open section and moves to the next one (or submits after the last). */
  nextSection: () => Promise<void>;
  /** Notices from the organisers, oldest first. */
  announcements: Announcement[];
};

const Ctx = createContext<Engine | null>(null);
export const useExam = () => {
  const e = useContext(Ctx);
  if (!e) throw new Error('useExam outside ExamProvider');
  return e;
};

const storeKey = (attemptId: string) => `vc-pending-${attemptId}`;
let lastVersion = 0;
/** Versions are based on the clock so a second device always continues above the first. */
const nextVersion = () => (lastVersion = Math.max(lastVersion + 1, Date.now()));

export function ExamProvider({ data: initial, children, onReopen }: { data: OpenAttempt; children: ReactNode; onReopen: () => Promise<OpenAttempt> }) {
  const [data, setData] = useState(initial);
  const attemptId = data.attempt.id;
  const device = useRef(data.attempt.deviceNo);
  const [answers, setAnswersState] = useState<Record<string, Answer>>(() => buildAnswers(initial));
  const answersRef = useRef(answers);
  const setAnswers = useCallback((a: Record<string, Answer>) => { answersRef.current = a; setAnswersState(a); }, []);
  const pending = useRef<Record<string, Answer>>(loadPending(initial));
  const [pendingCount, setPendingCount] = useState(Object.keys(pending.current).length);
  const [status, setStatus] = useState<SaveStatus>(pendingCount ? 'saving' : 'saved');
  const [endsAt, setEndsAt] = useState(Date.parse(initial.attempt.endsAt));
  const [extendedBy, setExtendedBy] = useState(0);
  const [replaced, setReplaced] = useState(false);
  const [ended, setEnded] = useState<Ending>(initial.attempt.submittedAt ? { reason: (initial.attempt.submitReason as 'STUDENT') ?? 'CLOSED' } : null);
  const sending = useRef(false);
  const timers = useRef<Record<string, number>>({});
  const stopped = useRef(!!initial.attempt.submittedAt);
  const checkRef = useRef<(() => Promise<void>) | null>(null);
  const [adminMessage, setAdminMessage] = useState<AdminMessage>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>(initial.announcements ?? []);
  const hasSections = initial.attempt.sections.length > 0;
  const [section, setSection] = useState(() => hasSections ? { current: initial.attempt.currentSection, endsAt: Date.parse(initial.attempt.sectionEndsAt ?? initial.attempt.endsAt) } : null);
  const sectionRef = useRef(section);
  sectionRef.current = section;

  const persist = useCallback(() => {
    const n = Object.keys(pending.current).length;
    setPendingCount(n);
    try {
      if (n) localStorage.setItem(storeKey(attemptId), JSON.stringify(pending.current));
      else localStorage.removeItem(storeKey(attemptId));
    } catch { /* storage full or blocked; the in-memory copy still retries */ }
  }, [attemptId]);

  const handleError = useCallback((e: unknown): 'retry' | 'stop' | 'drop' => {
    if (!(e instanceof ApiError)) return 'retry';
    if (e.code === 'SESSION_REPLACED') { setReplaced(true); return 'stop'; }
    if (e.code === 'ATTEMPT_CLOSED' || e.code === 'DEADLINE_PASSED') {
      stopped.current = true;
      setEnded((x) => x ?? { reason: e.code === 'DEADLINE_PASSED' ? 'TIME_UP' : 'CLOSED' });
      return 'stop';
    }
    if (e.status === 0 || e.status >= 500 || e.status === 429) return 'retry';
    if (e.code === 'SECTION_CLOSED') return 'drop'; // the heartbeat brings the new section
    return 'drop'; // a request the server will never accept; keep going with the rest
  }, []);

  /** Sends pending answers one by one until none are left (or we go offline). */
  const pump = useCallback(async () => {
    if (sending.current || stopped.current) return;
    sending.current = true;
    let delay = 1000;
    try {
      while (Object.keys(pending.current).length && !stopped.current) {
        const [qid, ans] = Object.entries(pending.current)[0];
        setStatus('saving');
        try {
          const r = await put<{ version: number; stale: boolean }>(`/attempts/${attemptId}/answers/${qid}`, {
            device: device.current, version: ans.version, selected: ans.selected,
            code: ans.code ?? undefined, text: ans.text ?? undefined, language: ans.language ?? undefined, forReview: ans.forReview,
          });
          // Only remove it if nothing newer was typed while this one was on its way.
          if (pending.current[qid]?.version === ans.version || r.stale) delete pending.current[qid];
          persist();
          delay = 1000;
        } catch (e) {
          const what = handleError(e);
          if (what === 'drop') { delete pending.current[qid]; persist(); continue; }
          if (what === 'stop') break;
          setStatus('offline');
          await new Promise((r) => setTimeout(r, delay));
          delay = Math.min(delay * 2, 10_000);
        }
      }
    } finally {
      sending.current = false;
      if (!Object.keys(pending.current).length) setStatus('saved');
    }
  }, [attemptId, handleError, persist]);

  const setAnswer = useCallback<Engine['setAnswer']>((qid, change, opts) => {
    if (stopped.current) return;
    const base = answersRef.current[qid] ?? { selected: [], code: null, text: null, language: null, forReview: false, version: 0 };
    const next = { ...base, ...change, version: nextVersion() };
    pending.current[qid] = next;
    answersRef.current = { ...answersRef.current, [qid]: next };
    setAnswers(answersRef.current);
    window.clearTimeout(timers.current[qid]);
    setStatus('saving');
    // Typing code: wait for a short pause before sending. Clicking an option: send now.
    timers.current[qid] = window.setTimeout(() => { persist(); pump(); }, opts?.debounceMs ?? 0);
  }, [persist, pump, setAnswers]);

  const flush = useCallback(async () => {
    Object.values(timers.current).forEach((t) => window.clearTimeout(t));
    persist();
    await pump();
    return Object.keys(pending.current).length === 0;
  }, [persist, pump]);

  // Retry when the browser says the connection is back, and every few seconds anyway.
  useEffect(() => {
    const kick = () => pump();
    window.addEventListener('online', kick);
    const t = setInterval(kick, 5000);
    if (Object.keys(pending.current).length) pump();
    return () => { window.removeEventListener('online', kick); clearInterval(t); };
  }, [pump]);

  // Heartbeat: picks up extra time, admin submission, or the exam opening on another device.
  useEffect(() => {
    if (ended) return;
    const check = async () => {
      try {
        const s = await get<{ endsAt: string; submittedAt: string | null; deviceNo: number; submitReason: string | null; adminMessage: string | null; adminMessageAt: string | null; currentSection: number; sectionEndsAt: string | null; announcements: Announcement[] }>(`/attempts/${attemptId}/state`);
        if (s.announcements) setAnnouncements((old) => (old.length === s.announcements.length && old.every((a, i) => a.id === s.announcements[i].id) ? old : s.announcements));
        if (s.sectionEndsAt) setSection({ current: s.currentSection, endsAt: Date.parse(s.sectionEndsAt) });
        if (s.adminMessage && s.adminMessageAt) setAdminMessage((m) => (m?.at === s.adminMessageAt ? m : { text: s.adminMessage!, at: s.adminMessageAt! }));
        const newEnd = Date.parse(s.endsAt);
        setEndsAt((old) => {
          if (newEnd > old + 1000) setExtendedBy(Math.round((newEnd - old) / 60000));
          return newEnd;
        });
        if (s.deviceNo !== device.current && !s.submittedAt) setReplaced(true);
        if (s.submittedAt) { stopped.current = true; setEnded({ reason: (s.submitReason as 'ADMIN') ?? 'CLOSED' }); }
      } catch { /* offline: the save indicator already says so */ }
    };
    checkRef.current = check;
    const t = setInterval(check, 15_000);
    return () => clearInterval(t);
  }, [attemptId, ended]);

  const nextSection = useCallback(async () => {
    const cur = sectionRef.current;
    if (!cur) return;
    await flush();
    try {
      const r = await post<{ currentSection: number; sectionEndsAt: string | null; submittedAt: string | null; submitReason: string | null }>(
        `/attempts/${attemptId}/next-section`, { device: device.current, from: cur.current });
      if (r.submittedAt) {
        stopped.current = true;
        localStorage.removeItem(storeKey(attemptId));
        setEnded({ reason: (r.submitReason as 'STUDENT') ?? 'STUDENT' });
      } else if (r.sectionEndsAt) {
        setSection({ current: r.currentSection, endsAt: Date.parse(r.sectionEndsAt) });
      }
    } catch (e) {
      if (handleError(e) === 'retry') throw e;
    }
  }, [attemptId, flush, handleError]);

  // A section's time ran out: send what is left, then move on (the server does the same by itself).
  useEffect(() => {
    if (ended || !section) return;
    const isLast = section.current >= data.attempt.sections.length - 1;
    if (isLast) return; // the last section ends with the exam timer below
    const t = setInterval(() => {
      if (serverNow() < section.endsAt) return;
      clearInterval(t);
      nextSection().catch(() => checkRef.current?.());
    }, 500);
    return () => clearInterval(t);
  }, [section, ended, nextSection, data.attempt.sections.length]);

  // When time is up: send what is left (the server allows a few seconds of grace), then wait for the server to close it.
  useEffect(() => {
    if (ended) return;
    const lastSectionEnd = section && section.current >= data.attempt.sections.length - 1 ? section.endsAt : Infinity;
    const t = setInterval(async () => {
      if (serverNow() < Math.min(endsAt, lastSectionEnd)) return;
      clearInterval(t);
      await flush();
      stopped.current = true;
      setEnded({ reason: 'TIME_UP' });
    }, 500);
    return () => clearInterval(t);
  }, [endsAt, ended, flush, section, data.attempt.sections.length]);

  // Time on each question, for the organisers' analytics. Counted only while this tab is visible,
  // and sent every 30 seconds as "seconds since last time". Losing a few seconds is fine.
  const times = useRef<Record<string, number>>({});
  const sendTimes = useCallback(async () => {
    const batch = times.current;
    if (!Object.keys(batch).length) return;
    times.current = {};
    try { await post(`/attempts/${attemptId}/times`, { times: batch }); } catch { /* analytics only */ }
  }, [attemptId]);
  useEffect(() => {
    if (ended) return;
    const tick = setInterval(() => {
      const q = getCurrentQuestion();
      if (q && document.visibilityState === 'visible') times.current[q] = Math.min(600, (times.current[q] ?? 0) + 1);
    }, 1000);
    const send = setInterval(sendTimes, 30_000);
    return () => { clearInterval(tick); clearInterval(send); };
  }, [ended, sendTimes]);

  // Warn before closing the tab while answers are still unsent.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (Object.keys(pending.current).length) { e.preventDefault(); } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const finish = useCallback(async () => {
    await flush();
    await sendTimes();
    try {
      await post(`/attempts/${attemptId}/submit`, { device: device.current });
      stopped.current = true;
      localStorage.removeItem(storeKey(attemptId));
      setEnded({ reason: 'STUDENT' });
    } catch (e) {
      if (handleError(e) === 'retry') throw e;
    }
  }, [attemptId, flush, handleError, sendTimes]);

  const takeOver = useCallback(async () => {
    const fresh = await onReopen();
    device.current = fresh.attempt.deviceNo;
    setData(fresh);
    setEndsAt(Date.parse(fresh.attempt.endsAt));
    if (fresh.attempt.sectionEndsAt) setSection({ current: fresh.attempt.currentSection, endsAt: Date.parse(fresh.attempt.sectionEndsAt) });
    // Keep anything typed here that the server has not seen; it outranks the server's copy by version.
    setAnswers({ ...buildAnswers(fresh), ...pending.current });
    setReplaced(false);
    pump();
  }, [onReopen, pump, setAnswers]);

  const getDevice = useCallback(() => device.current, []);
  const endNow = useCallback<Engine['endNow']>((reason, why) => {
    stopped.current = true;
    setEnded((x) => x ?? { reason, why });
  }, []);

  const value = useMemo<Engine>(() => ({
    data, paper: data.paper, answers, status, pendingCount, endsAt, replaced, ended, extendedBy,
    setAnswer, flush, finish, takeOver, device: getDevice, endNow, adminMessage, section, nextSection, announcements,
  }), [data, answers, status, pendingCount, endsAt, replaced, ended, extendedBy, setAnswer, flush, finish, takeOver, getDevice, endNow, adminMessage, section, nextSection, announcements]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function buildAnswers(d: OpenAttempt): Record<string, Answer> {
  const out: Record<string, Answer> = {};
  for (const a of d.answers) {
    out[a.questionId] = { selected: a.selected, code: a.code, text: a.text ?? null, language: a.language, forReview: a.forReview, version: a.version };
    lastVersion = Math.max(lastVersion, a.version);
  }
  // Unsent answers from before a refresh win if they are newer.
  for (const [qid, p] of Object.entries(loadPending(d))) {
    if (!out[qid] || p.version > out[qid].version) out[qid] = p;
  }
  return out;
}

function loadPending(d: OpenAttempt): Record<string, Answer> {
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey(d.attempt.id)) ?? '{}') as Record<string, Answer>;
    const server = new Map(d.answers.map((a) => [a.questionId, a.version]));
    const keep: Record<string, Answer> = {};
    for (const [qid, a] of Object.entries(raw)) {
      if (a.version > (server.get(qid) ?? 0) && d.paper.some((q) => q.id === qid)) {
        keep[qid] = a;
        lastVersion = Math.max(lastVersion, a.version);
      }
    }
    return keep;
  } catch {
    return {};
  }
}

export const isAnswered = (q: PaperQuestion, a?: Answer) =>
  !!a && (q.type === 'CODING' ? !isStarter(a.code) : q.type === 'NUMERIC' || q.type === 'TEXT' ? !!a.text?.trim() : a.selected.length > 0);
