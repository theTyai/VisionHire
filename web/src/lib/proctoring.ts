// Anti-cheat settings, the same shape as server/src/proctoring/rules.ts.
export type ProctoringSettings = {
  preset: 'OFF' | 'PRACTICE' | 'STRICT' | 'CUSTOM';
  trackEvents: boolean;
  requireFullscreen: boolean;
  blockCopyPaste: boolean;
  blockRightClick: boolean;
  singleScreen: boolean;
  maxTabSwitches: number | null;
  maxAwaySeconds: number | null;
  maxFullscreenExits: number | null;
  webcam: boolean;
  webcamIntervalSeconds: number;
  faceDetection: boolean;
  screenShare: boolean;
  showWarnings: boolean;
};

const OFF: ProctoringSettings = {
  preset: 'OFF', trackEvents: false, requireFullscreen: false, blockCopyPaste: false, blockRightClick: false,
  singleScreen: false, maxTabSwitches: null, maxAwaySeconds: null, maxFullscreenExits: null,
  webcam: false, webcamIntervalSeconds: 45, faceDetection: false, screenShare: false, showWarnings: true,
};

export const PRESETS: Record<'OFF' | 'PRACTICE' | 'STRICT', ProctoringSettings> = {
  OFF,
  PRACTICE: { ...OFF, preset: 'PRACTICE', trackEvents: true },
  STRICT: {
    ...OFF, preset: 'STRICT', trackEvents: true, requireFullscreen: true, blockCopyPaste: true, blockRightClick: true,
    singleScreen: true, maxTabSwitches: 3, maxAwaySeconds: 60, maxFullscreenExits: 5, webcam: true, faceDetection: true,
  },
};

export const PRESET_TEXT: Record<'OFF' | 'PRACTICE' | 'STRICT' | 'CUSTOM', string> = {
  OFF: 'Nothing is recorded. For quizzes and casual rounds.',
  PRACTICE: 'Everything is recorded and shown to you. Nothing is blocked and no exam ends early.',
  STRICT: 'Fullscreen, no copy and paste, one screen, webcam snapshots, and auto-submit after 3 tab switches.',
  CUSTOM: 'Your own mix of the settings below.',
};

export type IntegrityLevel = 'GREEN' | 'AMBER' | 'RED';
export const LEVEL_STYLE: Record<IntegrityLevel, { text: string; cls: string }> = {
  GREEN: { text: 'Clean', cls: 'bg-mint text-brand-ink' },
  AMBER: { text: 'Check', cls: 'bg-amber-soft text-[#7A5300]' },
  RED: { text: 'Flagged', cls: 'bg-danger-soft text-danger' },
};

/** Plain-language list of the rules, shown to students in the lobby. */
export function rulesForStudents(s: ProctoringSettings): string[] {
  if (!s.trackEvents) return [];
  const out: string[] = ['This exam records when you leave the exam window, paste text, or use shortcuts like F12. Organisers see a report.'];
  if (s.requireFullscreen) out.push('The exam runs in fullscreen. Leaving fullscreen hides the questions until you return, and is recorded.');
  if (s.blockCopyPaste) out.push('Copying questions and pasting from outside the exam are turned off. Copy and paste inside your own code still works.');
  if (s.singleScreen) out.push('Only one screen is allowed. Disconnect any second monitor before you start.');
  if (s.maxTabSwitches != null) out.push(`Leaving the exam window ${s.maxTabSwitches} times submits your exam automatically.`);
  if (s.maxAwaySeconds != null) out.push(`Being away from the exam for more than ${s.maxAwaySeconds} seconds in total submits it automatically.`);
  if (s.maxFullscreenExits != null) out.push(`Leaving fullscreen ${s.maxFullscreenExits} times submits your exam automatically.`);
  if (s.webcam) out.push(`Your webcam takes a photo at random moments, about every ${s.webcamIntervalSeconds} seconds. Photos are deleted 30 days after the exam closes.`);
  if (s.faceDetection) out.push('The camera checks that exactly one face is visible. This check runs on your laptop; no video is sent.');
  if (s.screenShare) out.push('You will share your whole screen. A screenshot is taken about once a minute.');
  return out;
}
