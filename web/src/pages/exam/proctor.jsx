// The exam screen's anti-cheat layer.
//
// It watches for things like leaving the window, pasting from outside, leaving fullscreen or a second
// monitor, and reports each one to the server. The server keeps the count and decides what happens
// (a warning, or submitting the exam), so changing this code in the browser cannot reset anything.
// What it can block (copy, paste, right click, shortcuts), it blocks only if the exam's rules say so.
import { useCallback, useEffect, useRef, useState } from 'react';
import { post } from '../../lib/api';
import { Button } from '../../components/ui';
import { useExam } from './engine';
import { cameraStream, countFaces, grabFrame, sharedScreen, startCamera, startScreenShare, stopAll } from '../../lib/media';

// Small shared state the exam and coding screens update, so events say which question they happened on.
import { getCurrentQuestion } from './current';
export { setCurrentQuestion } from './current';
let reporter = null;
/** Lets other parts of the exam (the code editor) report an event. Does nothing if proctoring is off. */
export const reportEvent = (type, detail) => reporter?.(type, detail);
let lastPasteAt = 0;
/** True for a moment after a paste, so the editor does not report the same text twice. */
export const pastedJustNow = () => Date.now() - lastPasteAt < 800;

const isEditable = (el) => {
  const e = el;
  return !!e && (!!e.closest?.('.monaco-editor') || e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.isContentEditable);
};

export function Proctor() {
  const { data, ended, replaced, device, endNow, adminMessage } = useExam();
  const s = data.assessment.proctoring;
  const active = s.trackEvents && !ended;
  const attemptId = data.attempt.id;

  const queue = useRef([]);
  const sending = useRef(false);
  const lastOfType = useRef({});
  const [warning, setWarning] = useState(null);
  const [toast, setToast] = useState(null);
  const [fullscreen, setFullscreen] = useState(() => !!document.fullscreenElement);
  const [extended, setExtended] = useState(false);
  const internalClip = useRef('');

  const flush = useCallback(async () => {
    if (sending.current || !queue.current.length) return;
    sending.current = true;
    const batch = queue.current.splice(0, 50);
    try {
      const r = await post(`/attempts/${attemptId}/events`, { device: device(), events: batch });
      if (r.submitted) endNow('VIOLATIONS', r.warning ?? undefined);
      else if (r.warning) setWarning(r.warning);
    } catch {
      queue.current.unshift(...batch); // offline: try again shortly
    } finally {
      sending.current = false;
    }
  }, [attemptId, device, endNow]);

  const report = useCallback(
    (type, detail) => {
      if (!active) return;
      const now = Date.now();
      // The same small event many times a second is one event.
      if (type !== 'LEFT_WINDOW' && type !== 'RETURNED' && now - (lastOfType.current[type] ?? 0) < 2000) return;
      lastOfType.current[type] = now;
      queue.current.push({ type, at: new Date(now).toISOString(), questionId: getCurrentQuestion(), detail });
      window.setTimeout(flush, 250);
    },
    [active, flush],
  );

  useEffect(() => {
    reporter = report;
    return () => {
      if (reporter === report) reporter = null;
    };
  }, [report]);

  useEffect(() => {
    if (!active) return;
    const t = setInterval(flush, 5000);
    return () => clearInterval(t);
  }, [active, flush]);

  const say = (text) => {
    setToast(text);
    window.setTimeout(() => setToast((x) => (x === text ? null : x)), 3500);
  };

  // Leaving and coming back: tab switch, another app, minimising.
  useEffect(() => {
    if (!active) return;
    let leftAt = null;
    const leave = () => {
      if (leftAt != null) return;
      leftAt = Date.now();
      report('LEFT_WINDOW', { how: document.visibilityState === 'hidden' ? 'tab' : 'window' });
    };
    const back = () => {
      if (leftAt == null || document.visibilityState === 'hidden' || !document.hasFocus()) return;
      report('RETURNED', { awayMs: Date.now() - leftAt });
      leftAt = null;
    };
    const onVis = () => (document.visibilityState === 'hidden' ? leave() : back());
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', leave);
    window.addEventListener('focus', back);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', leave);
      window.removeEventListener('focus', back);
    };
  }, [active, report]);

  // Copy, cut, paste and drag-and-drop.
  useEffect(() => {
    if (!active) return;
    const onCopy = (e) => {
      if (isEditable(e.target)) {
        // Copying your own code is fine; remember it so pasting it back is not flagged.
        window.setTimeout(() => {
          const t = e.clipboardData?.getData('text/plain') || window.getSelection()?.toString() || '';
          if (t) internalClip.current = t;
        });
        return;
      }
      if (s.blockCopyPaste) {
        e.preventDefault();
        say('Copying questions is turned off in this exam.');
      }
      report('COPY', { blocked: s.blockCopyPaste });
    };
    const onPaste = (e) => {
      lastPasteAt = Date.now();
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!text || text === internalClip.current) return;
      if (s.blockCopyPaste) {
        e.preventDefault();
        e.stopImmediatePropagation();
        say('Pasting from outside the exam is turned off.');
        report('PASTE_BLOCKED', { length: text.length });
        return;
      }
      report('PASTE', { length: text.length, preview: text.slice(0, 200) });
    };
    const onDrop = (e) => {
      if (!s.blockCopyPaste) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      report('PASTE_BLOCKED', { how: 'drop' });
    };
    // Bubble phase for copy, so the editor has already put the text on the clipboard.
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    window.addEventListener('paste', onPaste, true);
    window.addEventListener('drop', onDrop, true);
    return () => {
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCopy);
      window.removeEventListener('paste', onPaste, true);
      window.removeEventListener('drop', onDrop, true);
    };
  }, [active, report, s.blockCopyPaste]);

  // Right click, developer tools shortcuts, printing.
  useEffect(() => {
    if (!active) return;
    const onMenu = (e) => {
      report('RIGHT_CLICK');
      if (s.blockRightClick) e.preventDefault();
    };
    const onKey = (e) => {
      const k = e.key.toUpperCase();
      const ctrl = e.ctrlKey || e.metaKey;
      if (k === 'F12' || (ctrl && e.shiftKey && ['I', 'J', 'C'].includes(k)) || (ctrl && e.altKey && ['I', 'J'].includes(k)) || (ctrl && k === 'U')) {
        e.preventDefault();
        report('DEVTOOLS_KEY', { key: `${ctrl ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${k}` });
      } else if (ctrl && k === 'P') {
        e.preventDefault();
        report('PRINT');
      }
    };
    const onKeyUp = (e) => {
      if (e.key === 'PrintScreen') report('PRINT', { key: 'PrintScreen' });
    };
    const onPrint = () => report('PRINT');
    window.addEventListener('contextmenu', onMenu, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('beforeprint', onPrint);
    return () => {
      window.removeEventListener('contextmenu', onMenu, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('beforeprint', onPrint);
    };
  }, [active, report, s.blockRightClick]);

  // Fullscreen.
  useEffect(() => {
    if (!active) return;
    const onChange = () => {
      const on = !!document.fullscreenElement;
      setFullscreen((was) => {
        if (was && !on) report('FULLSCREEN_EXIT');
        return on;
      });
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [active, report]);

  // A second monitor (Chrome and Edge only; other browsers cannot tell).
  useEffect(() => {
    if (!active || !('isExtended' in screen)) return;
    let was = false;
    const check = () => {
      const now = !!screen.isExtended;
      if (now && !was) report('MULTI_SCREEN');
      was = now;
      setExtended(now);
    };
    check();
    const t = setInterval(check, 5000);
    const sc = screen;
    sc.addEventListener?.('change', check);
    return () => {
      clearInterval(t);
      sc.removeEventListener?.('change', check);
    };
  }, [active, report]);

  // No keyboard or mouse for 5 minutes.
  useEffect(() => {
    if (!active) return;
    let last = Date.now();
    let reported = false;
    const touch = () => {
      last = Date.now();
      reported = false;
    };
    const t = setInterval(() => {
      if (!reported && Date.now() - last > 5 * 60_000) {
        reported = true;
        report('IDLE');
      }
    }, 30_000);
    ['keydown', 'mousemove', 'mousedown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, touch, { passive: true }));
    return () => {
      clearInterval(t);
      ['keydown', 'mousemove', 'mousedown', 'wheel', 'touchstart'].forEach((ev) => window.removeEventListener(ev, touch));
    };
  }, [active, report]);

  // Question text cannot be selected when copying is blocked.
  useEffect(() => {
    if (!active || !s.blockCopyPaste) return;
    document.body.classList.add('vc-noselect');
    return () => document.body.classList.remove('vc-noselect');
  }, [active, s.blockCopyPaste]);

  // Leave fullscreen and turn the camera off once the exam is over.
  useEffect(() => {
    if (!ended) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    stopAll();
  }, [ended]);

  // Webcam: is it on? If it stops (unplugged, permission taken away), that is recorded and the exam is covered.
  const [camOn, setCamOn] = useState(() => !!cameraStream());
  const [screenOn, setScreenOn] = useState(() => !!sharedScreen());
  useEffect(() => {
    if (!active || !s.webcam) return;
    if (!cameraStream())
      startCamera()
        .then(() => setCamOn(true))
        .catch(() => setCamOn(false));
    const t = setInterval(() => {
      const on = !!cameraStream();
      setCamOn((was) => {
        if (was && !on) report('CAMERA_OFF');
        return on;
      });
    }, 2000);
    return () => clearInterval(t);
  }, [active, s.webcam, report]);
  useEffect(() => {
    if (!active || !s.screenShare) return;
    const t = setInterval(() => {
      const on = !!sharedScreen();
      setScreenOn((was) => {
        if (was && !on) report('SCREEN_SHARE_STOPPED');
        return on;
      });
    }, 2000);
    return () => clearInterval(t);
  }, [active, s.screenShare, report]);

  // Snapshots at random moments (so nobody can time them), plus a face check on each webcam photo.
  useEffect(() => {
    if (!active || (!s.webcam && !s.screenShare)) return;
    let stop = false;
    let timer = 0;
    const upload = (kind, image, faces) =>
      post(`/attempts/${attemptId}/snapshots`, { device: device(), kind, image, faces: faces ?? null }).catch(() => {});
    const webcamTick = async () => {
      const cam = cameraStream();
      if (cam) {
        const shot = await grabFrame(cam, 320, 0.6);
        if (shot) {
          const faces = s.faceDetection ? await countFaces(shot.canvas) : null;
          if (faces === 0) report('NO_FACE');
          if (faces != null && faces > 1) report('MULTI_FACE', { faces });
          await upload('WEBCAM', shot.dataUrl, faces);
        }
      }
    };
    const screenTick = async () => {
      const scr = sharedScreen();
      if (scr) {
        const shot = await grabFrame(scr, 1280, 0.5);
        if (shot) await upload('SCREEN', shot.dataUrl);
      }
    };
    let lastScreen = 0;
    const loop = async () => {
      if (stop) return;
      if (s.webcam) await webcamTick();
      if (s.screenShare && Date.now() - lastScreen > 60_000) {
        lastScreen = Date.now();
        await screenTick();
      }
      const base = (s.webcam ? s.webcamIntervalSeconds : 60) * 1000;
      timer = window.setTimeout(loop, base * (0.5 + Math.random())); // between half and 1.5 times the interval
    };
    timer = window.setTimeout(loop, 4000 + Math.random() * 6000);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [active, s.webcam, s.screenShare, s.faceDetection, s.webcamIntervalSeconds, attemptId, device, report]);

  const [dismissedMsg, setDismissedMsg] = useState(() => localStorage.getItem(`vc-msg-${attemptId}`));
  const showMsg = adminMessage && adminMessage.at !== dismissedMsg && !ended;

  if (ended || replaced) return null;
  const blockFull = active && s.requireFullscreen && !fullscreen;
  const blockScreen = active && s.singleScreen && extended;
  const blockCam = active && s.webcam && !camOn;
  const blockShare = active && s.screenShare && !screenOn;

  return (
    <>
      {(warning || toast || showMsg) && (
        <div className="pointer-events-none fixed inset-x-0 top-3 z-40 flex flex-col items-center gap-2 px-4">
          {showMsg && (
            <div role="alert" className="pointer-events-auto flex max-w-[680px] items-start gap-4 rounded-lg bg-ink px-5 py-3.5 text-white shadow-lg">
              <span>
                <strong>Message from the organisers:</strong> {adminMessage.text}
              </span>
              <button
                className="font-semibold text-amber underline"
                onClick={() => {
                  localStorage.setItem(`vc-msg-${attemptId}`, adminMessage.at);
                  setDismissedMsg(adminMessage.at);
                }}
              >
                OK
              </button>
            </div>
          )}
          {warning && (
            <div
              role="alert"
              className="pointer-events-auto flex max-w-[680px] items-start gap-4 rounded-lg border-2 border-[#B45309] bg-amber-soft px-5 py-3.5 shadow-lg"
            >
              <span className="font-medium">{warning}</span>
              <button className="font-semibold underline" onClick={() => setWarning(null)}>
                OK
              </button>
            </div>
          )}
          {toast && (
            <div role="status" className="rounded-lg bg-white px-5 py-3 font-medium shadow-lg">
              {toast}
            </div>
          )}
        </div>
      )}
      {active && s.webcam && camOn && <SelfView />}
      {(blockCam || blockShare) && !blockScreen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-brand-dark p-6 text-white">
          <div className="max-w-[520px]">
            <h2 className="wide mb-3 text-3xl font-bold">{blockCam ? 'Turn your camera back on' : 'Share your screen again'}</h2>
            <p className="mb-6 text-lg text-on-dark">
              {blockCam
                ? 'This exam needs your webcam. Allow the camera in your browser (the icon in the address bar), then press the button. Your timer is still running.'
                : 'This exam needs your whole screen shared. Press the button and choose "Entire screen". Your timer is still running.'}
            </p>
            <Button
              variant="amber"
              size="lg"
              onClick={async () => {
                try {
                  if (blockCam) {
                    await startCamera();
                    setCamOn(true);
                  } else {
                    await startScreenShare();
                    setScreenOn(true);
                  }
                } catch (e) {
                  say(e.message || 'Permission was refused.');
                }
              }}
            >
              {blockCam ? 'Turn on the camera' : 'Share my entire screen'}
            </Button>
          </div>
        </div>
      )}
      {(blockFull || blockScreen) && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-brand-dark p-6 text-white">
          <div className="max-w-[520px]">
            <h2 className="wide mb-3 text-3xl font-bold">{blockScreen ? 'Disconnect your second screen' : 'Go back to fullscreen'}</h2>
            <p className="mb-6 text-lg text-on-dark">
              {blockScreen
                ? 'This exam allows one screen only. Unplug the other monitor, or set your display to show on one screen. The questions come back by themselves.'
                : 'This exam runs in fullscreen. The questions are hidden until you return. Your timer is still running.'}
            </p>
            {!blockScreen && (
              <Button
                variant="amber"
                size="lg"
                onClick={() => document.documentElement.requestFullscreen().catch(() => say('Your browser refused fullscreen. Try pressing F11.'))}
              >
                Return to fullscreen
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/** Asks for fullscreen. Must be called from a click. */
export async function enterFullscreen() {
  try {
    await document.documentElement.requestFullscreen();
    return true;
  } catch {
    return false;
  }
}

/** A random id this browser keeps, so a refresh is not mistaken for a second device. */
export function clientId() {
  let id = localStorage.getItem('vc-client-id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('vc-client-id', id);
  }
  return id;
}

/** A small picture of yourself in the corner, so you know the camera is on. */
export function SelfView({ big = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const v = ref.current;
    const cam = cameraStream();
    if (v && cam) {
      v.srcObject = cam;
      v.play().catch(() => {});
    }
  });
  return (
    <video
      ref={ref}
      muted
      playsInline
      aria-label="Your camera"
      className={
        big
          ? 'aspect-[4/3] w-full rounded-lg bg-ink object-cover'
          : 'fixed right-4 bottom-4 z-30 h-[90px] w-[120px] rounded-lg border-2 border-white bg-ink object-cover shadow-lg print:hidden'
      }
    />
  );
}
