// Anti-cheat rules. The browser reports what it sees; this file decides what it means.
//
// Every exam has a set of proctoring settings (stored as JSON on the exam). Admins usually pick
// a preset (Off, Practice or Strict) and can then change any single setting.
import { z } from 'zod';

export const proctoringSettings = z.object({
  preset: z.enum(['OFF', 'PRACTICE', 'STRICT', 'CUSTOM']).default('OFF'),
  /** Record events at all. Off = the exam behaves like a plain online form. */
  trackEvents: z.boolean().default(false),
  /** The exam asks for fullscreen, and covers the questions until the student goes back into it. */
  requireFullscreen: z.boolean().default(false),
  /** Copy, cut and paste from outside the exam are blocked. Copying inside the code editor still works. */
  blockCopyPaste: z.boolean().default(false),
  blockRightClick: z.boolean().default(false),
  /** The exam will not open while a second monitor is connected (Chrome and Edge can tell). */
  singleScreen: z.boolean().default(false),
  /** Submit the exam automatically after this many times leaving the window. null = never. */
  maxTabSwitches: z.number().int().min(1).max(100).nullable().default(null),
  /** Submit automatically after this many seconds away from the exam in total. null = never. */
  maxAwaySeconds: z.number().int().min(5).max(3600).nullable().default(null),
  /** Submit automatically after leaving fullscreen this many times. null = never. */
  maxFullscreenExits: z.number().int().min(1).max(100).nullable().default(null),
  /** Webcam snapshots at random moments, roughly this often. */
  webcam: z.boolean().default(false),
  webcamIntervalSeconds: z.number().int().min(15).max(600).default(45),
  /** Flag "no face" and "more than one face" using face detection in the student's browser. */
  faceDetection: z.boolean().default(false),
  /** Ask the student to share their whole screen; a screenshot is taken every minute. */
  screenShare: z.boolean().default(false),
  /** Show the student a warning banner each time something is recorded. */
  showWarnings: z.boolean().default(true),
}).strict();

export type ProctoringSettings = z.infer<typeof proctoringSettings>;

const OFF: ProctoringSettings = proctoringSettings.parse({});

export const PRESETS: Record<'OFF' | 'PRACTICE' | 'STRICT', ProctoringSettings> = {
  OFF,
  PRACTICE: { ...OFF, preset: 'PRACTICE', trackEvents: true },
  STRICT: {
    ...OFF, preset: 'STRICT', trackEvents: true, requireFullscreen: true, blockCopyPaste: true, blockRightClick: true,
    singleScreen: true, maxTabSwitches: 3, maxAwaySeconds: 60, maxFullscreenExits: 5,
    webcam: true, faceDetection: true,
  },
};

/** Fills in anything missing (older exams store an empty object). */
export function settingsOf(stored: unknown): ProctoringSettings {
  const r = proctoringSettings.safeParse(stored ?? {});
  return r.success ? r.data : OFF;
}

/**
 * Everything the exam screen can report. The number is how much it adds to the integrity score.
 * The score is a hint for admins; it never changes marks.
 */
export const EVENT_WEIGHTS = {
  LEFT_WINDOW: 3,        // switched tab, switched app, or minimised
  RETURNED: 0,           // came back; detail.awayMs says how long they were gone
  FULLSCREEN_EXIT: 2,
  COPY: 1,
  PASTE: 3,              // detail.length, detail.preview (first 200 characters)
  PASTE_BLOCKED: 2,
  LARGE_INSERT: 3,       // code grew by a lot in one go (pasted, or typed by a tool)
  RIGHT_CLICK: 1,
  DEVTOOLS_KEY: 1,       // F12, Ctrl+Shift+I and friends
  DEVTOOLS_OPEN: 1,      // a guess from the window size; can be wrong
  MULTI_SCREEN: 2,
  PRINT: 1,
  IDLE: 0,
  NO_FACE: 2,
  MULTI_FACE: 3,
  CAMERA_OFF: 3,
  SCREEN_SHARE_STOPPED: 3,
  // Noticed by the server, never accepted from the browser:
  IP_CHANGE: 2,
  DEVICE_TAKEOVER: 2,
  AUTO_SUBMITTED: 0,
} as const;

export type EventType = keyof typeof EVENT_WEIGHTS;
export const SERVER_ONLY_EVENTS: EventType[] = ['IP_CHANGE', 'DEVICE_TAKEOVER', 'AUTO_SUBMITTED'];
export const CLIENT_EVENTS = (Object.keys(EVENT_WEIGHTS) as EventType[]).filter((t) => !SERVER_ONLY_EVENTS.includes(t));

export const EVENT_TEXT: Record<EventType, string> = {
  LEFT_WINDOW: 'Left the exam window',
  RETURNED: 'Came back to the exam',
  FULLSCREEN_EXIT: 'Left fullscreen',
  COPY: 'Copied text',
  PASTE: 'Pasted text',
  PASTE_BLOCKED: 'Tried to paste (blocked)',
  LARGE_INSERT: 'Large block of code appeared at once',
  RIGHT_CLICK: 'Right-clicked',
  DEVTOOLS_KEY: 'Pressed a developer tools shortcut',
  DEVTOOLS_OPEN: 'Developer tools may be open',
  MULTI_SCREEN: 'Second screen connected',
  PRINT: 'Tried to print or take a screenshot',
  IDLE: 'No activity for 5 minutes',
  NO_FACE: 'No face in the webcam',
  MULTI_FACE: 'More than one face in the webcam',
  CAMERA_OFF: 'Webcam stopped',
  SCREEN_SHARE_STOPPED: 'Stopped sharing the screen',
  IP_CHANGE: 'Internet address changed',
  DEVICE_TAKEOVER: 'Exam opened on another device or tab',
  AUTO_SUBMITTED: 'Exam submitted automatically for breaking the rules',
};

export type Counters = { tabSwitches: number; awayMs: number; fullscreenExits: number };

/**
 * Looks at the counters after new events arrived and decides:
 * - a warning for the student (or null), and
 * - whether the exam must now be submitted.
 */
export function judgeCounters(s: ProctoringSettings, c: Counters, newTypes: Set<string>) {
  let submit: string | null = null;
  if (s.maxTabSwitches != null && c.tabSwitches >= s.maxTabSwitches) submit = `You left the exam window ${c.tabSwitches} times.`;
  else if (s.maxAwaySeconds != null && c.awayMs >= s.maxAwaySeconds * 1000) submit = `You were away from the exam for more than ${s.maxAwaySeconds} seconds.`;
  else if (s.maxFullscreenExits != null && c.fullscreenExits >= s.maxFullscreenExits) submit = `You left fullscreen ${c.fullscreenExits} times.`;

  let warning: string | null = null;
  if (!submit && s.showWarnings) {
    if (newTypes.has('LEFT_WINDOW')) {
      warning = s.maxTabSwitches != null
        ? `Warning ${c.tabSwitches} of ${s.maxTabSwitches}: you left the exam window. At ${s.maxTabSwitches} your exam is submitted automatically.`
        : 'You left the exam window. This is recorded and shown to the organisers.';
    } else if (newTypes.has('FULLSCREEN_EXIT')) {
      warning = s.maxFullscreenExits != null
        ? `Warning ${c.fullscreenExits} of ${s.maxFullscreenExits}: you left fullscreen.`
        : 'You left fullscreen. This is recorded.';
    } else if (newTypes.has('MULTI_SCREEN')) warning = 'A second screen is connected. Disconnect it to continue.';
    else if (newTypes.has('NO_FACE')) warning = 'We cannot see your face. Stay in front of the camera.';
    else if (newTypes.has('MULTI_FACE')) warning = 'More than one person is visible in your camera.';
    else if (newTypes.has('PASTE')) warning = 'Pasting from outside the exam is recorded.';
  }
  return { warning, submit };
}

/** Colour for admins: green, amber or red. */
export function integrityLevel(score: number, submitReason: string | null, disqualified: boolean) {
  if (disqualified || submitReason === 'VIOLATIONS' || score >= 15) return 'RED';
  if (score >= 5) return 'AMBER';
  return 'GREEN';
}
