/**
 * What goes into the picture of a result, as plain data. The drawing is in `drawPicture.ts`.
 * A picture travels without the page around it, so everything that limits the figure has to be
 * in it: the interval, what was not controlled, what the owner did not say, and in large type
 * when it is no measurement at all.
 */
import { planBlocks, type LevelsResult, type NightSummary, type Recording } from '@u1-hush/acoustics';
import { formatDay, formatDuration, runtimeUtcOffset } from '../lib/format';
import { levelName } from '../lib/levels';
import { statedConditions, unstatedConditions, type Conditions } from './conditions';
import { KINDS, KIND_NAME, momentSoundText } from './kindwords';
import { clockAt, momentLength, nightHeadline, nightSentence, placeText } from './nightwords';
import { changeText, levelsHeadline, levelsSentences } from './levelwords';
import type { Outcome } from './outcome';
import { changeBars, changeCautions, changeHeadline, changeSentences, type ChangeBar, type SpeedChange } from './speedchange';
import { speedBars, speedCautions, speedHeadline, speedSentences, type SpeedBar, type SpeedOutcome } from './speedwords';
import { blockerText, interval, level, meaningSentence, signed, switchedByHand, trustSentence } from './words';

export type Block =
  | { kind: 'banner'; text: string }
  | { kind: 'figure'; label: string; value: string; note: string }
  | { kind: 'axis'; axis: Axis; at: number; ci95: [number, number] }
  | { kind: 'minutes'; values: number[]; peaks: number[]; marks: { at: number; text: string }[]; from: string; to: string }
  | { kind: 'speeds'; bars: SpeedBar[] }
  | { kind: 'pairs'; unit: string; bars: ChangeBar[] }
  | { kind: 'levels'; bars: LevelBar[] }
  | { kind: 'text'; text: string; strong?: boolean }
  | { kind: 'facts'; rows: { label: string; value: string }[] }
  | { kind: 'list'; title: string; items: string[] }
  | { kind: 'code'; text: string };

export interface LevelBar {
  name: string;
  /** Quiet minus normal, dB. */
  db: number;
  ci95: [number, number];
  text: string;
  /** The gentlest level nothing clearly beats. */
  enough: boolean;
}

export interface Picture {
  title: string;
  date: string;
  blocks: Block[];
  /** The whole picture in one sentence, for a reader who cannot see it. */
  alt: string;
}

export interface Axis {
  from: number;
  to: number;
  ticks: number[];
}

/** An axis that shows zero and the whole interval, with room on both sides and four to eight round ticks. */
export function axisFor(ci95: [number, number]): Axis {
  // A tight interval around zero still gets a few whole decibels of context.
  const low = Math.min(-1.5, ci95[0]);
  const high = Math.max(0.5, ci95[1]);
  const step = [1, 2, 5, 10, 20].find((s) => (high - low) / s <= 6) ?? 50;
  const from = Math.floor((low - 0.3 * step) / step) * step;
  const to = Math.ceil((high + 0.3 * step) / step) * step;
  const ticks: number[] = [];
  for (let v = from; v <= to; v += step) ticks.push(v);
  return { from, to, ticks };
}

const SIMULATED = 'SIMULATED. Not a printer, not a measurement.';
const UNCALIBRATED = 'Levels from an uncalibrated phone. Only the difference between two of them means something.';

function dateOf(recording: Pick<Recording, 'startedAt'>): string {
  const at = Date.parse(recording.startedAt);
  return at === at ? `${formatDay(at, runtimeUtcOffset(at))} ${new Date(at).getFullYear()}` : '';
}

/** What the method leaves open, whatever the owner did right. */
export function notControlled(outcome: Outcome): string[] {
  const { result, shared } = outcome;
  const items: string[] = [];
  if (result.kind === 'two-recordings') {
    items.push('Two separate prints: whatever else changed between them counts too.');
  } else if (switchedByHand(outcome)) {
    items.push('Only the minutes that were listened to, not a whole print.');
  } else {
    items.push('One print. Normal and quiet blocks print different layers of it.');
  }
  items.push('One phone in one spot of one room. Elsewhere the difference can be another.');
  // For two prints this is a reservation, and listed as one.
  if (shared.backgroundDb === null && result.kind === 'ab') items.push('The room without the printer was not measured.');
  return items;
}

function sharedEnd(conditions: Conditions, items: string[]): Block[] {
  const open = unstatedConditions(conditions);
  const stated = statedConditions(conditions);
  return [
    ...(stated.length > 0 ? [{ kind: 'facts' as const, rows: stated }] : []),
    { kind: 'list', title: 'Not controlled', items: open.length > 0 ? [...items, `Not said: ${open.join(', ')}.`] : items },
  ];
}

function levelBars({ levels, enough }: LevelsResult): LevelBar[] {
  return levels.map((level, i) => ({ name: levelName(level.level), db: level.db, ci95: level.ci95, text: changeText(level), enough: i === enough }));
}

export function pictureOf(outcome: Outcome, conditions: Conditions): Picture {
  const { verdict, shared, summary, result, kinds, plan } = outcome;
  const { figure } = verdict;
  const quietLevel = shared.plan ? levelName(shared.plan.quietLevel) : 'quiet mode';
  const method = result.kind === 'two-recordings' ? 'Two prints compared' : switchedByHand(outcome) ? 'Quick test, switched during one print' : outcome.levels ? 'A/B test print, three levels in turn' : 'A/B test print';
  const blocks: Block[] = [];
  if (outcome.simulated) blocks.push({ kind: 'banner', text: SIMULATED });
  const label = `${shared.plan ? quietLevel : 'Quiet'} minus normal`;
  let alt: string;
  if (figure && outcome.levels) {
    const { levels } = outcome;
    blocks.push({ kind: 'text', text: levelsHeadline(levels), strong: true }, { kind: 'levels', bars: levelBars(levels) });
    blocks.push({ kind: 'text', text: 'Quieter than normal printing, with 95 % intervals.' }, ...levelsSentences(levels).map((text) => ({ kind: 'text' as const, text })));
    if (summary.cautions.length > 0) blocks.push({ kind: 'list', title: 'Reservations', items: summary.cautions });
    alt = `${levelsHeadline(levels)}. ${levelBars(levels).map((bar) => `${bar.name} minus normal: ${bar.text}`).join('. ')}.`;
  } else if (figure) {
    const [low, high] = interval(figure.ci95);
    const value = `${signed(figure.quietMinusNormalDb)} dB`;
    const note = `95 % interval: ${low} to ${high} dB`;
    blocks.push({ kind: 'figure', label, value, note }, { kind: 'axis', axis: axisFor(figure.ci95), at: figure.quietMinusNormalDb, ci95: figure.ci95 });
    blocks.push({ kind: 'text', text: trustSentence(outcome), strong: true }, { kind: 'text', text: meaningSentence(outcome) });
    if (summary.cautions.length > 0) blocks.push({ kind: 'list', title: 'Reservations', items: summary.cautions });
    alt = `${label}: ${value}, ${note}. ${trustSentence(outcome)}`;
  } else {
    blocks.push({ kind: 'figure', label, value: 'Cannot tell', note: 'No figure from this recording' });
    blocks.push({ kind: 'list', title: 'Why', items: verdict.blockers.map((b) => blockerText(b, outcome)) });
    alt = `${label}: this recording cannot tell.`;
  }
  const rows = [{ label: 'Method', value: method }];
  if (figure && shared.kind === 'ab' && shared.normal && shared.quiet) {
    const first = switchedByHand(outcome) && plan ? planBlocks(plan)[0] : undefined;
    rows.push({ label: first ? 'Stretches' : 'Blocks', value: `${shared.normal.blocks} normal, ${shared.quiet.blocks} quiet${first ? `, ${Math.round(first.end - first.start)} s each` : ''}` });
  }
  if (figure && shared.normal && shared.quiet) rows.push({ label: 'Level on this phone', value: `normal ${level(shared.normal.leqDb)}, quiet ${level(shared.quiet.leqDb)} dBFS(A)` });
  rows.push({ label: 'Recording', value: `${formatDuration(shared.durationSeconds)}, ${verdict.missingSeconds > 0 ? `${formatDuration(verdict.missingSeconds)} missing` : 'nothing missing'}` });
  if (kinds) rows.push({ label: 'Left in quiet mode', value: KINDS.map((k) => `${KIND_NAME[k].toLowerCase()} ${Math.round(100 * kinds.quiet.shares[k])} %`).join(', ') });
  blocks.push({ kind: 'facts', rows });
  blocks.push(...sharedEnd(conditions, notControlled(outcome)));
  blocks.push({ kind: 'text', text: UNCALIBRATED }, { kind: 'code', text: outcome.code });
  return { title: 'Noise of a Snapmaker U1', date: dateOf(outcome.recordings[0]!), blocks, alt };
}

export function pictureOfSpeeds(outcome: SpeedOutcome, conditions: Conditions): Picture {
  const headline = speedHeadline(outcome);
  return {
    title: 'How loud each speed is on a Snapmaker U1',
    date: dateOf(outcome.recording),
    alt: [headline, ...speedSentences(outcome)].join(' '),
    blocks: [
      ...(outcome.simulated ? [{ kind: 'banner' as const, text: SIMULATED }] : []),
      { kind: 'text', text: headline, strong: true },
      ...speedSentences(outcome).map((text) => ({ kind: 'text' as const, text })),
      { kind: 'speeds', bars: speedBars(outcome) },
      { kind: 'text', text: 'Decibels above the printer standing still.' },
      ...sharedEnd(conditions, speedCautions(outcome)),
    ],
  };
}

export function pictureOfChange(change: SpeedChange, changed: string): Picture {
  const headline = changeHeadline(change);
  const accels = changeBars(change, 'accels');
  return {
    title: changed.trim() || 'A Snapmaker U1, before and after',
    date: dateOf(change.second.recording),
    alt: [changed.trim(), headline, ...changeSentences(change)].filter(Boolean).join(' '),
    blocks: [
      ...(change.simulated ? [{ kind: 'banner' as const, text: SIMULATED }] : []),
      { kind: 'text', text: headline, strong: true },
      ...changeSentences(change).map((text) => ({ kind: 'text' as const, text })),
      { kind: 'pairs', unit: 'mm/s', bars: changeBars(change, 'speeds') },
      ...(accels.length > 0 ? [{ kind: 'pairs' as const, unit: 'mm/s²', bars: accels }] : []),
      { kind: 'text', text: 'Upper bar: the first check. Lower bar: the second. The moves of the empty toolhead of a Snapmaker U1, in decibels above the printer at rest.' },
      { kind: 'list', title: 'Not controlled', items: changeCautions(change) },
    ],
  };
}

/** Only as many moments as still read at a glance. */
const SHOWN_MOMENTS = 3;

export function pictureOfNight(summary: NightSummary, recording: Recording, conditions: Conditions): Picture {
  const moments = summary.moments.slice(0, SHOWN_MOMENTS);
  const headline = nightHeadline(summary, recording);
  const hours = summary.listenedSeconds / 3600;
  return {
    title: 'A night with a printer',
    date: dateOf(recording),
    alt: `${headline} ${nightSentence(summary)}`,
    blocks: [
      { kind: 'text', text: headline, strong: true },
      { kind: 'text', text: nightSentence(summary) },
      {
        kind: 'minutes',
        values: summary.minutes.map((m) => m.aboveQuietDb),
        peaks: summary.minutes.map((m) => m.peakAboveQuietDb),
        marks: moments.map((m, i) => ({ at: m.at / 60, text: String(i + 1) })),
        from: clockAt(recording, 0),
        to: clockAt(recording, recording.durationSeconds),
      },
      ...(moments.length > 0
        ? [{ kind: 'list' as const, title: 'What stood out', items: moments.map((m, i) => `${i + 1}. ${clockAt(recording, m.at)}: ${momentLength(m)}${momentSoundText(m.sound)}, ${Math.round(m.aboveQuietDb)} dB above the quiet${m.place ? `, ${placeText(m.place)}` : ''}.`) }]
        : []),
      {
        kind: 'facts',
        rows: [
          { label: 'Listened', value: `${formatDuration(summary.listenedSeconds)}, ${summary.missingSeconds > 1 ? `${formatDuration(summary.missingSeconds)} missing` : 'nothing missing'}` },
          { label: 'Knocks', value: `${summary.knocks.length}, ${hours > 0 ? Math.round(summary.knocks.length / hours) : 0} an hour` },
        ],
      },
      ...sharedEnd(conditions, ['The phone hears the whole room: a car, a door or a voice counts as much as the printer.', 'A night log compares nothing. It does not say what quiet mode changed.']),
      { kind: 'text', text: 'Levels in dB above the quietest part of this night, from an uncalibrated phone. Not a true sound level.' },
    ],
  };
}
