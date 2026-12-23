/** Measurements from before: what the list says about each, and what two of them say together. Pure, so the sentences are tested. */
import { contrastFigures, contrastLevels, type MeasuredContrast, type Recording } from '@u1-hush/acoustics';
import { formatClock, formatDay, runtimeUtcOffset } from '../lib/format';
import { levelName } from '../lib/levels';
import { conditionRows, sameWords, type Conditions } from './conditions';
import { abOutcome, compareOutcome, type Outcome } from './outcome';
import type { Measurement, MeasurementKind } from './store';
import { headline } from './words';

export const KIND_TITLE: Record<MeasurementKind, string> = {
  ab: 'A/B test print',
  quick: 'Quick test',
  two: 'Two prints compared',
  night: 'Night log',
  speeds: 'Speed check',
};

/** What two measurements must share to be held against each other: both compare normal and quiet, or both are speed checks. */
export const comparedAs = (kind: MeasurementKind): 'quiet' | 'speeds' | null => (kind === 'night' ? null : kind === 'speeds' ? 'speeds' : 'quiet');

export function whenText(at: number): string {
  const offset = runtimeUtcOffset(at);
  return `${formatDay(at, offset)} ${new Date(at).getFullYear()}, ${formatClock(at, offset)}`;
}

/** The result of a kept measurement, worked out again from its recordings. Only for one that compares. */
export function outcomeOf(measurement: Measurement, recordings: Recording[]): Outcome {
  const [first, second] = recordings;
  if (measurement.kind === 'two' && first && second) return compareOutcome(first, second, measurement.roomDb);
  if (!first?.plan) throw new Error('The recording of this measurement has lost its plan.');
  return abOutcome(first, first.plan);
}

export interface Past {
  measurement: Measurement;
  outcome: Outcome;
}

export interface Row {
  label: string;
  first: string;
  second: string;
  /** Something the owner may have changed on purpose, and that did change. */
  differs: boolean;
}

export interface SideBySide {
  /** What the two figures say together. */
  figures: string;
  /** What the levels say, or why they say nothing. */
  levels: string[];
  /** What a reader must not conclude. */
  caution: string | null;
  rows: Row[];
}

const abs = (value: number): string => Math.abs(value).toFixed(1);

/** An interval on one side of zero, without its sign, which the sentence before it has said in words. */
const sizes = ([low, high]: [number, number]): string => `95 % interval: ${low < 0 ? abs(high) : abs(low)} to ${low < 0 ? abs(low) : abs(high)} dB.`;

function figuresText({ outcome: a }: Past, { outcome: b }: Past): string {
  const first = a.verdict.figure;
  const second = b.verdict.figure;
  if (!first || !second) {
    const without = first ? 'The second measurement has' : second ? 'The first measurement has' : 'Both measurements have';
    return `${without} no figure, so there is nothing to compare.`;
  }
  const { db, ci95, apart } = contrastFigures(first, second);
  if (!apart) {
    return `These two cannot be told apart. In the second, quiet mode took away anything from ${abs(ci95[1])} dB less to ${abs(ci95[0])} dB more.`;
  }
  return `Quiet mode took away ${abs(db)} dB ${db < 0 ? 'more' : 'less'} in the second. ${sizes(ci95)}`;
}

function levelText(side: string, contrast: MeasuredContrast): string {
  const { db, ci95, apart } = contrast;
  if (!apart) return `${side} was about as loud in both: the change is somewhere from ${abs(ci95[0])} dB quieter to ${abs(ci95[1])} dB louder.`;
  return `${side} was ${abs(db)} dB ${db < 0 ? 'quieter' : 'louder'} in the second. ${sizes(ci95)}`;
}

/** Everything that decides what number a level gets on a phone. */
export function sameMicrophone(a: Recording, b: Recording): boolean {
  return (
    a.sampleRate === b.sampleRate &&
    a.agcActive === b.agcActive &&
    a.noiseSuppressionActive === b.noiseSuppressionActive &&
    a.echoCancellationActive === b.echoCancellationActive &&
    a.userAgent === b.userAgent
  );
}

/** Why how loud the two were cannot be compared, or null. */
export function whyNotLevels(a: Recording, saidA: Conditions, b: Recording, saidB: Conditions): string | null {
  if (!sameMicrophone(a, b)) return 'The two were not recorded with the same phone, browser and microphone settings, so how loud they were cannot be compared.';
  const [spotA, spotB] = [saidA.placement, saidB.placement];
  return spotA.trim() && spotB.trim() && !sameWords(spotA, spotB) ? 'The phone was not in the same spot, so how loud they were cannot be compared.' : null;
}

function levelsText({ outcome: a, measurement: ma }: Past, { outcome: b, measurement: mb }: Past): string[] {
  if (a.result.kind !== 'ab' || b.result.kind !== 'ab' || !a.verdict.figure || !b.verdict.figure) return [];
  const refused = whyNotLevels(a.recordings[0]!, ma.conditions, b.recordings[0]!, mb.conditions);
  if (refused) return [refused];
  const normal = contrastLevels(a.result, b.result, false);
  const quiet = contrastLevels(a.result, b.result, true);
  if (!normal || !quiet) return [];
  return [
    levelText('Normal printing', normal),
    levelText('Quiet printing', quiet),
    `This holds only if the phone lay in exactly the same spot${ma.conditions.placement.trim() && mb.conditions.placement.trim() ? '' : ', which you did not say'}. It contains everything that changed between the two, a different print too.`,
  ];
}

function facts({ outcome, measurement }: Past): Record<'Method' | 'Began' | 'Quiet level' | 'Quiet minus normal' | 'Knocks a minute, quiet', string> {
  return {
    Method: KIND_TITLE[measurement.kind],
    Began: whenText(measurement.startedAt),
    'Quiet level': outcome.shared.plan ? levelName(outcome.shared.plan.quietLevel) : 'not known',
    'Quiet minus normal': headline(outcome),
    'Knocks a minute, quiet': outcome.knocks ? outcome.knocks.quiet.perMinute.toFixed(1) : 'not counted',
  };
}

export function sideBySide(first: Past, second: Past): SideBySide {
  const a = facts(first);
  const b = facts(second);
  const mayDiffer: readonly string[] = ['Method', 'Quiet level'];
  const rows: Row[] = (Object.keys(a) as (keyof typeof a)[]).map((label) => ({ label, first: a[label], second: b[label], differs: mayDiffer.includes(label) && a[label] !== b[label] }));
  rows.push(...conditionsApart(first.measurement.conditions, second.measurement.conditions));
  return { figures: figuresText(first, second), levels: levelsText(first, second), caution: severalChanged(rows), rows };
}

/** What the owner said about the two, side by side, without what was said about neither. */
export function conditionsApart(a: Conditions, b: Conditions): Row[] {
  const saidB = conditionRows(b);
  return conditionRows(a).flatMap(({ label, value }, i) => {
    const other = saidB[i]!.value;
    return value || other ? [{ label, first: value || 'not said', second: other || 'not said', differs: Boolean(value && other) && !sameWords(value, other) }] : [];
  });
}

export function severalChanged(rows: readonly Row[]): string | null {
  const changed = rows.filter((row) => row.differs).map((row) => row.label.toLowerCase());
  return changed.length > 1 ? `More than one thing was different (${changed.join(', ')}), so this cannot say which of them made a change.` : null;
}
