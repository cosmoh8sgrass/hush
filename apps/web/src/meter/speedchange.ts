/** What the page says about two speed checks, before and after something was changed. Pure, so the sentences are tested. */
import { AUDIBLE_DIFFERENCE_DB, contrastSpeedChecks, HUSH_VERSION, type Recording, type SpeedContrast, type StepChange } from '@u1-hush/acoustics';
import { formatNumber } from '../lib/format';
import { statedConditions, type Conditions } from './conditions';
import { whyNotLevels } from './history';
import { loudText, speedOutcome, type SpeedOutcome } from './speedwords';

export interface SpeedChange {
  first: SpeedOutcome;
  second: SpeedOutcome;
  /** Null when there is nothing to say, and then `refused` says why. */
  contrast: SpeedContrast | null;
  refused: string | null;
  simulated: boolean;
}

const WHICH = ['first', 'second'] as const;

function whyNot(first: SpeedOutcome, second: SpeedOutcome, saidFirst: Conditions, saidSecond: Conditions): string | null {
  for (const [i, { result, spoiled }] of [first, second].entries()) {
    if (!result) return `The check was not heard in the ${WHICH[i]} recording.`;
    if (spoiled === 'gain') return `The browser kept automatic gain control on in the ${WHICH[i]}, which evens out loud and quiet.`;
    if (spoiled === 'moved') return `The phone was moved while the ${WHICH[i]} check ran.`;
  }
  return whyNotLevels(first.recording, saidFirst, second.recording, saidSecond);
}

export function speedChange(first: Recording, saidFirst: Conditions, second: Recording, saidSecond: Conditions): SpeedChange {
  const [a, b] = [speedOutcome(first, first.plan!), speedOutcome(second, second.plan!)];
  const refused = whyNot(a, b, saidFirst, saidSecond);
  const contrast = refused || !a.result || !b.result ? null : contrastSpeedChecks(a.result, b.result);
  return {
    first: a,
    second: b,
    contrast,
    refused: refused ?? (contrast ? null : 'Too few speeds stood out from the room in both checks. In a quieter room, or with the phone closer, the check tells more.'),
    simulated: a.simulated || b.simulated,
  };
}

const size = (db: number): string => `${Math.abs(db).toFixed(1)} dB`;
const way = (db: number): string => (db < 0 ? 'quieter' : 'louder');
const oneSided = ([low, high]: [number, number]): boolean => low > 0 || high < 0;

export function changeHeadline({ contrast }: SpeedChange): string {
  if (!contrast) return 'These two cannot be compared.';
  return oneSided(contrast.ci95) ? `The moves were ${size(contrast.db)} ${way(contrast.db)} in the second check.` : 'No clear difference between the two checks.';
}

const joined = (words: readonly string[]): string => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : (words[0] ?? ''));
const nameOf = ({ value }: { value: number }, unit: string): string => `${formatNumber(value)} ${unit}`;

/** The steps that changed by more than chance the other way than the whole, or at all when the whole did not. */
function standingOut({ speeds, accels, db, ci95 }: SpeedContrast): string[] {
  const steps = [...speeds.map((s) => ({ ...s, name: nameOf(s, 'mm/s') })), ...accels.map((s) => ({ ...s, name: nameOf(s, 'mm/s²') }))].filter((s) => s.clear);
  const clear = oneSided(ci95);
  return [-1, 1].flatMap((sign) => {
    const those = steps.filter((s) => Math.sign(s.db) === sign).sort((a, b) => Math.abs(b.db) - Math.abs(a.db));
    if (those.length === 0) return [];
    const most = those[0]!;
    if (clear && Math.sign(db) === sign) return [`Most at ${most.name}: ${size(most.db)} ${way(most.db)}.`];
    return [`${clear ? `But ${way(sign)}` : `Clearly ${way(sign)}`} at ${joined(those.slice(0, 3).map((s) => `${s.name} (${size(s.db)})`))}${those.length > 3 ? ` and ${those.length - 3} more` : ''}.`];
  });
}

function ringing({ first, second }: SpeedChange): string[] {
  const [was, is] = [loudText(first.result!), loudText(second.result!)];
  if (!was && !is) return [];
  const loud = `Loud for ${Math.max(first.result!.loud.length, second.result!.loud.length) > 1 ? 'their' : 'its'} speed`;
  if (was === is) return [`${loud} in both: ${was} mm/s.`];
  if (!is) return [`${loud} before: ${was} mm/s. In the second check no speed was.`];
  return [was ? `${loud}: ${was} mm/s in the first check, ${is} in the second.` : `${loud} only in the second check: ${is} mm/s.`];
}

/** From this change on, the printer standing still is worth a word, dB. */
const STILL_CHANGED_DB = 2;

export function changeSentences(change: SpeedChange): string[] {
  const { contrast, refused } = change;
  if (!contrast) return [refused!];
  const { ci95, speeds, accels, stillDb } = contrast;
  const [low, high] = ci95;
  const over = `over ${joined([...(speeds.length ? [`${speeds.length} speeds`] : []), ...(accels.length ? [`${accels.length} accelerations`] : [])])}`;
  const lines = oneSided(ci95)
    ? [`95 % interval: ${Math.min(Math.abs(low), Math.abs(high)).toFixed(1)} to ${size(Math.max(Math.abs(low), Math.abs(high)))}, ${over}.`]
    : [`If there is one, it lies between ${size(low)} quieter and ${size(high)} louder, ${over}.`];
  if (oneSided(ci95)) {
    lines.push(Math.max(Math.abs(low), Math.abs(high)) < AUDIBLE_DIFFERENCE_DB ? 'Nobody hears a difference that small.' : '3 dB less is half the sound power; about 10 dB less sounds roughly half as loud.');
  }
  lines.push(...standingOut(contrast), ...ringing(change));
  if (Math.abs(stillDb) >= STILL_CHANGED_DB) lines.push(`With the toolhead at rest it was ${size(stillDb)} ${way(stillDb)} in the second. That is the fans and the room; it is taken off and does not count.`);
  return lines;
}

export function changeCautions({ contrast, first, second }: SpeedChange): string[] {
  if (!contrast) return [];
  const left = first.result!.speeds.filter(({ value }) => !contrast.speeds.some((s) => s.value === value)).map(({ value }) => String(value));
  return [
    ...(first.result!.clipped || second.result!.clipped ? ['The microphone was overloaded, so the loudest speeds were louder than shown. Move the phone further away and run both again.'] : []),
    ...(left.length > 0 ? [`Left out, because the room or something else covered them: ${joined(left)} mm/s.`] : []),
    'This holds only if one thing was changed and the phone lay in exactly the same spot both times: a few centimetres can change how loud a tone is there.',
    'A mat, a paver or other feet also change what goes through the table and the floor. To know what the next room hears, let the phone lie there for both checks.',
    'The toolhead moved in the air. In a print the extruder and the fans add their own noise.',
  ];
}

export interface ChangeBar extends StepChange {
  /** Above the quieter of the two standing still, dB. */
  before: number;
  after: number;
}

export function changeBars({ contrast, first, second }: SpeedChange, of: 'speeds' | 'accels'): ChangeBar[] {
  if (!contrast) return [];
  const floor = Math.min(first.result!.stillDb, second.result!.stillDb);
  return contrast[of].map((step) => ({ ...step, before: Math.max(0, step.first - floor), after: Math.max(0, step.second - floor) }));
}

/** What the owner said was different, for the line that names the change. */
export function whatChanged(before: Conditions, after: Conditions): string {
  const was = statedConditions(before);
  return statedConditions(after)
    .filter(({ label, value }) => label !== 'Phone was' && label !== 'Phone' && !was.some((row) => row.label === label && row.value === value))
    .map(({ label, value }) => (label === 'Notes' || label === 'Printer stood on' ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : `${label}: ${value}`))
    .join('. ');
}

export function changeText(change: SpeedChange, changed: string): string {
  const steps = (of: 'speeds' | 'accels', unit: string): string[] => changeBars(change, of).map((s) => `${nameOf(s, unit)}: ${s.db < 0 ? '−' : '+'}${size(s.db)}${s.clear ? '' : ' (can be chance)'}`);
  return [
    'Hush noise meter, two speed checks of a Snapmaker U1',
    ...(change.simulated ? ['SIMULATED. Not a printer, not a measurement.'] : []),
    ...(changed.trim() ? [`Changed in between: ${changed.trim()}`] : []),
    changeHeadline(change),
    ...changeSentences(change),
    ...steps('speeds', 'mm/s'),
    ...steps('accels', 'mm/s²'),
    ...changeCautions(change),
    `Hush ${HUSH_VERSION}`,
  ].join('\n');
}
