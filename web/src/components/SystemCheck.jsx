// Checks a laptop before exam day: browser, internet, screen, fullscreen, camera.
// Used on the public /system-check page and in each exam's waiting room.
import { useEffect, useState } from 'react';
import { get, serverNow } from '../lib/api';
import { cameraStream, startCamera } from '../lib/media';
import { SelfView } from '../pages/exam/proctor';
import { Button } from './ui';

function browserInfo() {
  const ua = navigator.userAgent;
  const m = ua.match(/(Edg|Chrome|Firefox|Version)\/(\d+)/g) ?? [];
  const get = (k) => Number(m.find((x) => x.startsWith(k))?.split('/')[1] ?? 0);
  if (get('Edg')) return { ok: get('Edg') >= 110, text: `Microsoft Edge ${get('Edg')}` };
  if (get('Chrome')) return { ok: get('Chrome') >= 110, text: `Google Chrome ${get('Chrome')}` };
  if (get('Firefox'))
    return { ok: get('Firefox') >= 110, text: `Firefox ${get('Firefox')}. Works; Chrome or Edge can also check for a second screen.` };
  if (/Safari/.test(ua)) return { ok: true, text: 'Safari. Works; Chrome or Edge is recommended.' };
  return { ok: false, text: 'Unknown browser. Use a recent Chrome, Edge or Firefox.' };
}

export function SystemCheck({ camera = 'optional' }) {
  const [online, setOnline] = useState(navigator.onLine);
  const [ping, setPing] = useState(null);
  const [cam, setCam] = useState(() => (cameraStream() ? 'on' : 'idle'));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    const t0 = performance.now();
    get('/health')
      .then(() => setPing(Math.round(performance.now() - t0)))
      .catch(() => setPing(-1));
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  const skew = Math.round(Math.abs(serverNow() - Date.now()) / 1000);
  const b = browserInfo();
  const extended = screen.isExtended;
  let storage = true;
  try {
    localStorage.setItem('vc-check', '1');
    localStorage.removeItem('vc-check');
  } catch {
    storage = false;
  }
  const rows = [
    { name: 'Browser', ok: b.ok, text: b.text },
    {
      name: 'Internet',
      ok: ping == null ? null : online && ping !== -1,
      text: ping == null ? 'Checking…' : ping === -1 ? 'Cannot reach the exam server' : `Connected (${ping} ms)`,
    },
    {
      name: 'Saving offline',
      ok: storage,
      text: storage ? 'Answers can wait on this laptop if the internet drops' : 'Blocked. Turn off private browsing.',
    },
    {
      name: 'Laptop clock',
      ok: true,
      text: skew > 60 ? `Off by ${Math.round(skew / 60)} min. That's fine, the exam uses the server's clock.` : 'In step with the server',
    },
    {
      name: 'Screen size',
      ok: window.innerWidth >= 1000,
      text: window.innerWidth >= 1000 ? 'Large enough' : 'Small. Use a laptop, especially for coding.',
    },
    {
      name: 'Fullscreen',
      ok: 'requestFullscreen' in document.documentElement,
      text: 'requestFullscreen' in document.documentElement ? 'Supported' : 'Not supported in this browser',
    },
    {
      name: 'Screens',
      ok: extended === undefined ? null : !extended,
      text:
        extended === undefined
          ? 'This browser cannot tell. Disconnect extra monitors before strict exams.'
          : extended
            ? 'A second screen is connected. Strict exams will not start.'
            : 'One screen',
    },
  ];
  return (
    <div>
      <ul className="flex flex-col gap-2.5">
        {rows.map((r) => (
          <li key={r.name} className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className={`mt-1 h-4 w-4 flex-none rounded-full ${r.ok == null ? 'bg-line-strong' : r.ok ? 'bg-brand' : 'bg-amber'}`}
            />
            <span>
              <strong className="font-semibold">{r.name}:</strong> <span className="text-sub">{r.text}</span>
            </span>
          </li>
        ))}
        {camera !== 'hidden' && (
          <li className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className={`mt-1 h-4 w-4 flex-none rounded-full ${cam === 'on' ? 'bg-brand' : cam === 'error' ? 'bg-danger' : 'bg-line-strong'}`}
            />
            <span className="flex-1">
              <strong className="font-semibold">Camera:</strong>{' '}
              <span className="text-sub">
                {cam === 'on'
                  ? 'Working.'
                  : cam === 'error'
                    ? 'Could not start. Allow the camera in the browser, and close other apps using it.'
                    : camera === 'required'
                      ? 'Needed for this exam.'
                      : 'Needed only for exams with webcam proctoring.'}
              </span>
              {cam !== 'on' && (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2 block"
                  onClick={async () => {
                    try {
                      await startCamera();
                      setCam('on');
                    } catch {
                      setCam('error');
                    }
                  }}
                >
                  Test my camera
                </Button>
              )}
              {cam === 'on' && (
                <div className="mt-2 max-w-[240px]">
                  <SelfView big />
                </div>
              )}
            </span>
          </li>
        )}
      </ul>
    </div>
  );
}
