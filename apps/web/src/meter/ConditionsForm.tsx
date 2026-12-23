import { Choice } from './Choice';
import type { Calibrated, Conditions, Cover } from './conditions';

const COVERS: readonly { value: Cover; label: string }[] = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
  { value: '', label: 'Not said' },
];
const CALIBRATIONS: readonly { value: Calibrated; label: string }[] = [
  { value: 'yes', label: 'Calibrated' },
  { value: 'no', label: 'No' },
  { value: '', label: 'Not said' },
];

/** What the phone cannot hear. Goes into the picture, the text and the saved files. */
export function ConditionsForm({ value, onChange }: { value: Conditions; onChange: (value: Conditions) => void }) {
  const set = <K extends keyof Conditions>(key: K, next: Conditions[K]): void => onChange({ ...value, [key]: next });
  const text = (key: 'placement' | 'under' | 'firmware' | 'phone' | 'notes', label: string, placeholder: string) => (
    <label>
      {label}
      <input type="text" value={value[key]} placeholder={placeholder} maxLength={120} autoComplete="off" onChange={(e) => set(key, e.currentTarget.value)} />
    </label>
  );
  return (
    <div className="hm-conditions">
      <h3>About this measurement</h3>
      <p className="small muted">Optional. It goes into the picture, the text and the saved files, and stays on this phone until you share one of them.</p>
      {text('placement', 'Where was the phone?', '1 m in front, on a shelf')}
      <Choice question="Top cover" options={COVERS} value={value.cover} onChange={(v) => set('cover', v)} />
      {text('under', 'What does the printer stand on?', 'Desk, paver on a rubber mat')}
      <Choice question="Motor Vibration Compensation" options={CALIBRATIONS} value={value.compensation} onChange={(v) => set('compensation', v)} />
      {text('firmware', 'Printer firmware', '2.2.0')}
      {text('phone', 'Phone and browser', 'Pixel 8, Chrome')}
      {text('notes', 'Print, filament, anything else', 'Benchy, PLA, window closed')}
    </div>
  );
}
