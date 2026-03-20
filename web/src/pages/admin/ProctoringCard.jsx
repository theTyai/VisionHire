// The anti-cheat settings for one exam: pick a preset, then change any single setting.
import { PRESETS, PRESET_TEXT } from '../../lib/proctoring';
import { Card, Checkbox, Field, Input } from '../../components/ui';

export function ProctoringCard({ value: p, onChange }) {
  const set = (k, v) => onChange({ ...p, [k]: v, preset: 'CUSTOM' });
  const limit = (k, label, hint, min) => (
    <Field label={label} hint={hint}>
      {(id) => (
        <Input
          id={id}
          type="number"
          min={min}
          placeholder="Never"
          value={p[k] ?? ''}
          disabled={!p.trackEvents}
          onChange={(e) => set(k, e.target.value === '' ? null : Math.max(min, Number(e.target.value)))}
        />
      )}
    </Field>
  );
  return (
    <Card className="flex flex-col gap-5">
      <div>
        <h2 className="wide text-xl font-bold">Proctoring</h2>
        <p className="text-[15px] text-muted">What the exam watches for, and what happens when a student breaks a rule.</p>
      </div>
      <div className="grid grid-cols-4 gap-2 max-sm:grid-cols-2" role="radiogroup" aria-label="Preset">
        {['OFF', 'PRACTICE', 'STRICT', 'CUSTOM'].map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={p.preset === k}
            onClick={() => k !== 'CUSTOM' && onChange(PRESETS[k])}
            className={`rounded-lg border-[1.5px] px-3 py-2.5 text-left ${p.preset === k ? 'border-brand bg-mint' : 'border-line bg-white'} ${k === 'CUSTOM' ? 'cursor-default' : ''}`}
          >
            <div className="font-bold">{k === 'OFF' ? 'Off' : k[0] + k.slice(1).toLowerCase()}</div>
          </button>
        ))}
      </div>
      <p className="-mt-2 text-[15px] text-sub">{PRESET_TEXT[p.preset]}</p>

      <div className="grid grid-cols-2 gap-x-6 max-sm:grid-cols-1">
        <Checkbox
          label="Record integrity events"
          hint="Tab switches, pastes, shortcuts, fullscreen exits. Needed for everything below."
          checked={p.trackEvents}
          onChange={(v) => set('trackEvents', v)}
        />
        <Checkbox
          label="Show warnings to students"
          hint="A banner each time something is recorded."
          checked={p.showWarnings}
          onChange={(v) => set('showWarnings', v)}
        />
        <Checkbox
          label="Require fullscreen"
          hint="Questions are hidden outside fullscreen."
          checked={p.requireFullscreen}
          onChange={(v) => set('requireFullscreen', v)}
        />
        <Checkbox
          label="Block copy and paste from outside"
          hint="Copying inside the student's own code still works."
          checked={p.blockCopyPaste}
          onChange={(v) => set('blockCopyPaste', v)}
        />
        <Checkbox label="Block right click" checked={p.blockRightClick} onChange={(v) => set('blockRightClick', v)} />
        <Checkbox
          label="One screen only"
          hint="Chrome and Edge can tell when a second monitor is connected."
          checked={p.singleScreen}
          onChange={(v) => set('singleScreen', v)}
        />
      </div>

      <div>
        <h3 className="mb-1 font-bold">Auto-submit</h3>
        <p className="mb-3 text-[15px] text-muted">
          Leave empty to never submit automatically. Admins can reopen an exam that was submitted by mistake.
        </p>
        <div className="grid grid-cols-3 gap-4 max-sm:grid-cols-1">
          {limit('maxTabSwitches', 'After this many tab switches', 'Strict uses 3.', 1)}
          {limit('maxAwaySeconds', 'After this many seconds away', 'In total. Strict uses 60.', 5)}
          {limit('maxFullscreenExits', 'After this many fullscreen exits', 'Strict uses 5.', 1)}
        </div>
      </div>

      <div>
        <h3 className="mb-1 font-bold">Camera and screen</h3>
        <div className="grid grid-cols-2 gap-x-6 max-sm:grid-cols-1">
          <Checkbox
            label="Webcam snapshots"
            hint="A small photo at random moments. Deleted 30 days after the exam closes."
            checked={p.webcam}
            onChange={(v) => set('webcam', v)}
          />
          <Checkbox
            label="Face checks"
            hint="Flags no face or two faces. Runs in the student's browser."
            checked={p.faceDetection}
            onChange={(v) => set('faceDetection', v)}
          />
          <Checkbox
            label="Screen sharing"
            hint="A screenshot about once a minute. For strict exams on laptops."
            checked={p.screenShare}
            onChange={(v) => set('screenShare', v)}
          />
        </div>
        {p.webcam && (
          <div className="mt-3 max-w-[260px]">
            <Field label="Seconds between snapshots (about)">
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  min={15}
                  max={600}
                  value={p.webcamIntervalSeconds}
                  onChange={(e) => set('webcamIntervalSeconds', Math.min(600, Math.max(15, Number(e.target.value))))}
                />
              )}
            </Field>
          </div>
        )}
      </div>
    </Card>
  );
}
