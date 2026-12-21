import type { EditCounts, HushReport } from '@u1-hush/core';
import type { MotionStats } from '@u1-hush/sim';
import { formatClock, formatClockWithDay, formatDay, formatDuration, formatDurationWords, formatNumber, formatPercent } from './format';
import { levelName } from './levels';

export function everyLayerQuiet(report: HushReport): boolean {
  return report.layers.length > 0 && report.layers.every((layer) => layer.level !== 'normal');
}

export function quietLevelLabel(report: HushReport): string {
  return levelName(report.policy.id, report.policy);
}

export interface Comparison {
  before: MotionStats;
  after: MotionStats;
  /**
   * What the numbers cover: the quiet layers of a partly quiet print, every layer of a
   * fully quiet one (the start and end blocks are never rewritten, so they are left out),
   * or the whole print when the report has no quiet layers.
   */
  scope: 'quiet' | 'layers' | 'whole';
}

/** The scope of a comparison as the start of a sentence, a chart note and a report heading. */
export const SCOPE_TEXT: Record<Comparison['scope'], { sentence: string; note: string; heading: string }> = {
  quiet: { sentence: 'In the quiet stretches', note: 'Quiet stretches only.', heading: 'In the quiet stretches' },
  layers: { sentence: 'Across all layers', note: 'All layers.', heading: 'All layers' },
  whole: { sentence: 'Across the whole print', note: 'Whole print.', heading: 'Whole print' },
};

/**
 * The pair of stat blocks to compare. With quiet hours most of a print can be untouched,
 * and whole-print peaks would then show no change at all; the quiet stretches on their
 * own are the like-for-like view, so they are used whenever the report has them.
 */
export function comparisonOf(report: HushReport): Comparison {
  if (report.quietStretch) return { ...report.quietStretch, scope: everyLayerQuiet(report) ? 'layers' : 'quiet' };
  return { before: report.before.stats, after: report.after.stats, scope: 'whole' };
}

export interface Headline {
  lead: string;
  follow: string;
}

/** Block lengths are short and exact, so seconds are kept: "90 seconds", "5 minutes". */
export function formatBlockLength(seconds: number): string {
  return seconds % 60 === 0 ? formatDurationWords(seconds) : `${seconds} seconds`;
}

/**
 * The result in two sentences. `abBlockSeconds` is the block length the owner asked for
 * in A/B test mode; the report itself only lists the blocks that came out of it.
 */
export function headline(report: HushReport, abBlockSeconds: number | null): Headline {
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
  if (report.abBlocks !== null) {
    const length = abBlockSeconds === null ? '' : ` of at least ${formatBlockLength(abBlockSeconds)}`;
    lead = `This print will alternate between normal and ${level} mode in ${report.abBlocks.length} blocks${length}, so the two can be measured on one print.`;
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
  abBlockSeconds: number | null;
  sample: boolean;
}

/** The whole result as plain text, for pasting into a forum post or an issue. */
export function reportText(input: ReportTextInput): string {
  const { report } = input;
  const offset = report.utcOffsetMinutes;
  const startAt = report.startAt;
  const level = quietLevelLabel(report);
  const { lead, follow } = headline(report, input.abBlockSeconds);
  const clock = (ms: number): string => formatClockWithDay(ms, startAt, offset);
  const compare = comparisonOf(report);
  const arrow = (a: number, b: number, unit: string): string => `${formatNumber(a)} -> ${formatNumber(b)} ${unit}`;
  const sign = report.timeAddedSeconds < 0 ? '-' : '+';

  const out: string[] = [];
  if (input.sample) out.push('SAMPLE DATA. These numbers are invented to show the layout. They are not from a real print.', '');
  out.push('Hush report (predicted)');
  out.push(`File: ${input.sourceName}${input.plateName ? ` (${input.plateName})` : ''}`);
  out.push(`Quiet file: ${input.outputName}`);
  out.push(`Level: ${level}`);
  out.push('', `${lead} ${follow}`, '');

  out.push(`Print starts: ${formatDay(startAt, offset)} ${formatClock(startAt, offset)}`);
  out.push(`Finish as sliced: ${clock(report.before.finishAt)} (${formatDuration(report.before.time)})`);
  out.push(`Finish with Hush: ${clock(report.after.finishAt)} (${formatDuration(report.after.time)})`);
  out.push(`Time added: ${sign}${formatDuration(report.timeAddedSeconds)} (${sign}${formatPercent(report.timeAddedPercent)})`);
  out.push(`Time in ${level} mode: ${formatDuration(report.quietSeconds)}`);

  out.push('', `${SCOPE_TEXT[compare.scope].heading} (as sliced -> with Hush)`);
  out.push(`Top speed: ${arrow(compare.before.peakVelocity, compare.after.peakVelocity, 'mm/s')}`);
  out.push(`Peak XY acceleration: ${arrow(compare.before.peakAccel, compare.after.peakAccel, 'mm/s^2')}`);
  out.push(`Z acceleration: ${arrow(compare.before.zPeakAccel, compare.after.zPeakAccel, 'mm/s^2')}`);
  out.push(`Tool changes slowed: ${formatNumber(report.edits.toolChangesWrapped)} of ${formatNumber(report.before.stats.toolChanges)}`);

  if (report.finishBy) {
    out.push('', `Finish by ${clock(report.finishBy.requested)}: ${report.finishBy.met ? 'met' : 'not met'}`);
    out.push(report.finishBy.note);
  }

  if (report.switches.length > 0) {
    out.push('', 'Mode switches');
    for (const s of report.switches) {
      out.push(
        `${clock(s.atClock)}  layer ${s.layer + 1} (z ${s.z.toFixed(2)} mm)  ${levelName(s.from, report.policy)} -> ${levelName(s.to, report.policy)}`,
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
