import { bandsText, joltsOf } from '@u1-hush/core';
import type { EditCounts, HushReport } from '@u1-hush/core';
import type { MotionStats } from '@u1-hush/sim';
import { formatClock, formatClockWithDay, formatDay, formatDuration, formatDurationWords, formatNumber, formatPercent } from './format';
import { levelName, limitsLine } from './levels';

export function everyLayerQuiet(report: HushReport): boolean {
  return report.layers.length > 0 && report.layers.every((layer) => layer.level !== 'normal');
}

/** The levels a report is about, the quietest first: "Night", or "Silent, Night and Evening". */
export function quietLevelLabel(report: HushReport): string {
  const names = report.policies.map(({ id }) => levelName(id));
  return [names.slice(0, -1).join(', '), ...names.slice(-1)].filter((part) => part !== '').join(' and ');
}

/** The numbers each level used, loosened ones included. */
export function limitLines(report: HushReport): Array<{ id: string; name: string; text: string }> {
  const loosened = report.finishBy?.loosened === true || report.budget?.loosened === true;
  return report.policies.map((policy) => ({ id: policy.id, name: `${levelName(policy.id)}${loosened ? ', loosened' : ''}`, text: limitsLine(policy) }));
}

export interface Comparison {
  before: MotionStats;
  after: MotionStats;
  /**
   * What the numbers cover: the quiet layers of a partly quiet print, every layer of a
   * fully quiet one, or the whole print when the report has no quiet layers.
   */
  scope: 'quiet' | 'layers' | 'whole';
}

/** The scope of a comparison as a chart note. */
export const SCOPE_NOTE: Record<Comparison['scope'], string> = {
  quiet: 'Quiet stretches only.',
  layers: 'All layers.',
  whole: 'Whole print.',
};

/**
 * Every move of the quiet stretches, before and after, for the charts of time spent at
 * each speed and acceleration. With quiet hours most of a print can be untouched, so the
 * quiet stretches on their own are the like-for-like view.
 */
export function comparisonOf(report: HushReport): Comparison {
  if (report.quietStretch) return { ...report.quietStretch, scope: everyLayerQuiet(report) ? 'layers' : 'quiet' };
  return { before: report.before.stats, after: report.after.stats, scope: 'whole' };
}

export interface PeakChange {
  from: number;
  to: number;
  /**
   * The highest value among the moves Hush could not change, when that is above `to`.
   * Shown next to the change so the lower number is never read as the whole print's peak.
   */
  stillReached: number | null;
}

export interface ControlledPeaks {
  /** Start of a sentence that says which moves the peaks are taken over. */
  scope: string;
  speed: PeakChange;
  accel: PeakChange;
  zAccel: PeakChange;
  zReversals: number;
}

/**
 * Peaks before and after, over the moves Hush controls. A whole-print peak would be set
 * by the few moves a file cannot reach (the firmware's own tool-change moves, protected
 * outer walls) and would read as if nothing had changed. Null when no layer is quiet.
 */
export function controlledPeaks(report: HushReport): ControlledPeaks | null {
  const controlled = report.quietControlled;
  if (!controlled) return null;
  const { before, after } = controlled;
  const above = (to: number, peaks: number[]): number | null => {
    const highest = Math.max(0, ...peaks);
    return Math.round(highest) > Math.round(to) ? highest : null;
  };
  return {
    scope: everyLayerQuiet(report) ? 'Highest on the moves Hush controls' : 'Highest on the moves Hush controls, in the quiet stretches',
    speed: {
      from: before.peakVelocity,
      to: after.peakVelocity,
      stillReached: above(after.peakVelocity, report.aboveCaps.map((entry) => entry.peakVelocity)),
    },
    accel: {
      from: before.peakAccel,
      to: after.peakAccel,
      stillReached: above(after.peakAccel, report.aboveCaps.map((entry) => entry.peakAccel)),
    },
    zAccel: { from: before.zPeakAccel, to: after.zPeakAccel, stillReached: null },
    zReversals: after.zReversals,
  };
}

export interface AboveCapLine {
  key: string;
  /** The engine's own sentence for why these moves are out of reach. */
  note: string;
  /** How much of the quiet stretches that is, and how hard those moves run. */
  detail: string;
}

/** The moves that still run above the level's caps in the quiet stretches, most time first. */
export function aboveCapLines(report: HushReport): AboveCapLine[] {
  return [...report.aboveCaps]
    .sort((a, b) => b.seconds - a.seconds)
    .map((entry, i) => ({
      key: `${entry.reason}-${i}`,
      note: entry.note,
      detail: `${plural(entry.moves, 'move', 'moves')}, ${formatDuration(entry.seconds)} in total, up to ${formatNumber(entry.peakVelocity)} mm/s and ${formatNumber(entry.peakAccel)} mm/s²`,
    }));
}

export interface Headline {
  lead: string;
  follow: string;
}

/** The result in two sentences. */
export function headline(report: HushReport): Headline {
  const level = quietLevelLabel(report);
  const finish = formatClockWithDay(report.after.finishAt, report.startAt, report.utcOffsetMinutes);
  const added = report.timeAddedSeconds;

  if (report.quietSeconds <= 0) {
    return {
      lead: 'No part of this print falls inside your quiet hours, so the file is unchanged.',
      follow: `It will finish at ${finish}.`,
    };
  }

  let lead: string;
  if (report.abBlocks !== null && report.policies.length > 1) {
    lead = `This print will alternate between normal and a quiet level, ${level} in turn, in ${report.abBlocks.length} blocks, so one print shows which level is enough.`;
  } else if (report.abBlocks !== null) {
    lead = `This print will alternate between normal and ${level} mode in ${report.abBlocks.length} blocks, so the two can be measured on one print.`;
  } else if (everyLayerQuiet(report)) {
    lead = `All of this print will run in ${level} mode.`;
  } else {
    lead = `${formatDuration(report.quietSeconds)} of this print will run in ${level} mode.`;
  }

  let follow: string;
  if (Math.abs(added) < 30) follow = `It will finish at ${finish}, about the same time as normal.`;
  else if (added > 0) follow = `It will finish at ${finish}, ${formatDurationWords(added)} later than normal.`;
  else follow = `It will finish at ${finish}, ${formatDurationWords(added)} earlier than normal.`;
  return { lead, follow };
}

export interface EditLine {
  key: keyof EditCounts;
  count: number;
  text: string;
}

function plural(count: number, one: string, many: string): string {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
}

/** What the rewriter did, in plain words. Zero counts are left out. */
export function editLines(edits: EditCounts): EditLine[] {
  const lines: EditLine[] = [
    { key: 'feedRatesCapped', count: edits.feedRatesCapped, text: `${plural(edits.feedRatesCapped, 'move', 'moves')} given a lower speed` },
    { key: 'accelLinesCapped', count: edits.accelLinesCapped, text: `${plural(edits.accelLinesCapped, 'acceleration setting', 'acceleration settings')} lowered` },
    { key: 'toolChangesWrapped', count: edits.toolChangesWrapped, text: `${plural(edits.toolChangesWrapped, 'tool change', 'tool changes')} given a slower dock speed` },
    { key: 'fanLinesCapped', count: edits.fanLinesCapped, text: `${plural(edits.fanLinesCapped, 'fan setting', 'fan settings')} capped` },
    { key: 'coverFanLinesCapped', count: edits.coverFanLinesCapped, text: 'top cover fan slowed, if the printer has the cover' },
    { key: 'lightLinesAdded', count: edits.lightLinesAdded, text: `chamber light switched off${edits.lightLinesAdded > 1 ? ', and on again after the quiet hours' : ''}` },
    { key: 'linesInserted', count: edits.linesInserted, text: `${plural(edits.linesInserted, 'line', 'lines')} added` },
    { key: 'linesChanged', count: edits.linesChanged, text: `${plural(edits.linesChanged, 'line', 'lines')} changed in total` },
  ];
  return lines.filter((line) => line.count > 0);
}

export interface ReportTextInput {
  report: HushReport;
  sourceName: string;
  outputName: string;
  plateName: string | null;
  firmware: string;
}

/** The whole result as plain text, for pasting into a forum post or an issue. */
export function reportText(input: ReportTextInput): string {
  const { report } = input;
  const offset = report.utcOffsetMinutes;
  const startAt = report.startAt;
  const level = quietLevelLabel(report);
  const { lead, follow } = headline(report);
  const clock = (ms: number): string => formatClockWithDay(ms, startAt, offset);
  const peaks = controlledPeaks(report);
  const arrow = (change: PeakChange, unit: string): string =>
    `${formatNumber(change.from)} -> ${formatNumber(change.to)} ${unit}${
      change.stillReached === null ? '' : ` (moves Hush could not change reach ${formatNumber(change.stillReached)})`
    }`;
  const sign = report.timeAddedSeconds < 0 ? '-' : '+';

  const out: string[] = [];
  out.push('Hush report (predicted)');
  out.push(`File: ${input.sourceName}${input.plateName ? ` (${input.plateName})` : ''}`);
  out.push(`Quiet file: ${input.outputName}`);
  for (const line of limitLines(report)) out.push(`${line.name}: ${line.text.replace('mm/s²', 'mm/s^2')}`);
  out.push('', `${lead} ${follow}`, '');

  out.push(`Print starts: ${formatDay(startAt, offset)} ${formatClock(startAt, offset)}`);
  out.push(`Finish as sliced: ${clock(report.before.finishAt)} (${formatDuration(report.before.time)})`);
  out.push(`Finish with Hush: ${clock(report.after.finishAt)} (${formatDuration(report.after.time)})`);
  out.push(`Time added: ${sign}${formatDuration(report.timeAddedSeconds)} (${sign}${formatPercent(report.timeAddedPercent)})`);
  out.push(`Time in ${level} mode: ${formatDuration(report.quietSeconds)}`);

  if (report.quietSeconds > 0) {
    const jolts = joltsOf(report);
    out.push(`Jolts in the quiet layers: ${formatNumber(jolts.before)} -> ${formatNumber(jolts.after)} (starts and stops of over 100 mm/s at over 5,000 mm/s^2)`);
  }
  if (report.avoided) {
    const { bands, before, after } = report.avoided;
    out.push(`Time at ${bandsText(bands)} mm/s in the quiet layers: ${formatDuration(before)} -> ${formatDuration(after)} (speeds this printer is loud at)`);
  }

  if (peaks) {
    out.push('', `${peaks.scope} (as sliced -> with Hush)`);
    out.push(`Top speed: ${arrow(peaks.speed, 'mm/s')}`);
    out.push(`XY acceleration: ${arrow(peaks.accel, 'mm/s^2')}`);
    out.push(`Z acceleration: ${arrow(peaks.zAccel, 'mm/s^2')}`);
  }
  out.push(`Tool changes slowed: ${formatNumber(report.edits.toolChangesWrapped)} of ${formatNumber(report.before.stats.toolChanges)}`);

  const above = aboveCapLines(report);
  if (above.length > 0) {
    out.push('', 'What Hush could not change');
    for (const line of above) out.push(`- ${line.note} (${line.detail.replace('mm/s²', 'mm/s^2')})`);
  }

  if (report.finishBy) {
    out.push('', `Finish by ${clock(report.finishBy.requested)}: ${report.finishBy.met ? 'met' : 'not met'}`);
    out.push(report.finishBy.note);
  }
  if (report.budget) out.push('', report.budget.note);

  if (report.switches.length > 0) {
    out.push('', 'Mode switches');
    for (const s of report.switches) {
      out.push(
        `${clock(s.atClock)}  layer ${s.layer + 1} (z ${s.z.toFixed(2)} mm)  ${levelName(s.from)} -> ${levelName(s.to)}`,
      );
    }
  }

  const edits = editLines(report.edits);
  out.push('', 'What was changed');
  if (edits.length === 0) out.push('Nothing.');
  for (const line of edits) out.push(`- ${line.text}`);

  if (report.warnings.length > 0) {
    out.push('', 'Warnings');
    for (const warning of report.warnings) out.push(`- ${warning.message}`);
  }

  out.push(
    '',
    `Times are predictions, simulated with the motion planner from firmware ${input.firmware}. Heating and settling waits are estimates. Hush does not predict sound levels.`,
  );
  return out.join('\n');
}
