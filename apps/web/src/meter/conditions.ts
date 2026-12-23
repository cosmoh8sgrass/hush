/** What the owner knows about a measurement and the phone cannot hear. Nothing here is asked for twice, and nothing is required. */

export type Cover = 'on' | 'off' | '';
export type Calibrated = 'yes' | 'no' | '';

export interface Conditions {
  /** Where the phone was, in the owner's words: "1 m in front, on a shelf". */
  placement: string;
  cover: Cover;
  /** What the printer stands on: a desk, a paver, a mat, other feet. */
  under: string;
  firmware: string;
  /** Motor Vibration Compensation, new in firmware 2.2.0. */
  compensation: Calibrated;
  phone: string;
  /** Print, filament, what else was running. */
  notes: string;
}

export const NO_CONDITIONS: Conditions = { placement: '', cover: '', under: '', firmware: '', compensation: '', phone: '', notes: '' };

const COVER: Record<Exclude<Cover, ''>, string> = { on: 'on', off: 'off' };
const CALIBRATED: Record<Exclude<Calibrated, ''>, string> = { yes: 'calibrated', no: 'not calibrated' };

const FIELDS: { label: string; read: (c: Conditions) => string }[] = [
  { label: 'Phone was', read: (c) => c.placement.trim() },
  { label: 'Top cover', read: (c) => (c.cover ? COVER[c.cover] : '') },
  { label: 'Printer stood on', read: (c) => c.under.trim() },
  { label: 'Firmware', read: (c) => c.firmware.trim() },
  { label: 'Vibration compensation', read: (c) => (c.compensation ? CALIBRATED[c.compensation] : '') },
  { label: 'Phone', read: (c) => c.phone.trim() },
  { label: 'Notes', read: (c) => c.notes.trim() },
];

/** Every condition, always in the same order; the value is empty where the owner said nothing. */
export const conditionRows = (conditions: Conditions): { label: string; value: string }[] => FIELDS.map(({ label, read }) => ({ label, value: read(conditions) }));

/** What the owner said, as rows. */
export const statedConditions = (conditions: Conditions): { label: string; value: string }[] => conditionRows(conditions).filter((row) => row.value !== '');

/** Two answers typed on two evenings: capitals and spaces mean nothing. */
export function sameWords(a: string, b: string): boolean {
  const plain = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, ' ');
  return plain(a) === plain(b);
}

/** What was left open, so that a reader does not take silence for "as usual". Notes are extra. */
export function unstatedConditions(conditions: Conditions): string[] {
  return FIELDS.filter(({ label, read }) => label !== 'Notes' && read(conditions) === '').map(({ label }) => (label === 'Phone was' ? 'where the phone was' : label === 'Printer stood on' ? 'what the printer stood on' : label.toLowerCase()));
}

/** For the note in a recording's file. */
export const conditionsNote = (conditions: Conditions): string => statedConditions(conditions).map((row) => `${row.label}: ${row.value}`).join('; ');
