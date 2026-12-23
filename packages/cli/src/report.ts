import { LEVELS, bandsText, dayWords } from '@u1-hush/core';
import { joltsOf } from '@u1-hush/core';
import type { HushReport, JoltSource, QuietPolicy, QuietWindow, SliceAdvice } from '@u1-hush/core';
import { clock, duration, height, percent, whole } from './format.js';
import type { Wait } from './job.js';

export interface PlateReport {
  /** Plate member name for a package; the file name for a plain G-code file. */
  name: string;
  report: HushReport;
  /** False when the plate's G-code came back exactly as it went in. */
  changed: boolean;
  /** What was being printed at the jolts of the whole print as sliced, the most first. */
  joltSources: Array<{ id: JoltSource; name: string; count: number }>;
  /** Settings of the slicer that jolt less, for the next time. */
  advice: SliceAdvice[];
}

export interface ReportContext {
  plates: PlateReport[];
  /** Headings per plate are only worth their line when there is more than one. */
  showPlateNames: boolean;
  quietHours: QuietWindow[] | null;
  /** True when no `--start` was given, so the start time is the moment Hush ran. */
  startIsNow: boolean;
  wait: Wait | null;
}

/** More switches than this are counted, not listed: an A/B test has dozens. */
const MAX_SWITCHES_LISTED = 8;

function row(label: string, value: string): string {
  return `  ${label.padEnd(11)}${value}`;
}

export function levelName(report: HushReport, id: string): string {
  return id === 'normal' ? 'as sliced' : (report.policies.find((policy) => policy.id === id)?.label ?? id);
}

/** The limits of one level that this run applied, each in a few words. */
export function limits(report: HushReport, p: QuietPolicy): string[] {
  const parts: string[] = [];
  if (p.travelSpeed !== null) parts.push(`travel ${whole(p.travelSpeed)} mm/s`);
  if (p.printSpeed !== null) parts.push(`printing ${whole(p.printSpeed)} mm/s`);
  if (p.accel !== null) parts.push(`acceleration ${whole(p.accel)} mm/s²`);
  if (p.avoidSpeeds?.length) parts.push(`out of ${bandsText(p.avoidSpeeds)} mm/s`);
  if (p.zAccel !== null) parts.push(`Z acceleration ${whole(p.zAccel)} mm/s²`);
  if (p.dockSpeed !== null) parts.push(`dock moves ${whole(p.dockSpeed)} mm/s`);
  if (p.auxFanMax !== null && report.limitAuxFan) parts.push(p.auxFanMax === 0 ? 'auxiliary fan off' : `auxiliary fan ${Math.round(p.auxFanMax * 100)} %`);
  if (p.coverFanMax !== null && report.edits.coverFanLinesCapped > 0) {
    parts.push(p.coverFanMax === 0 ? 'top cover fan off until the chamber is warm' : `top cover fan ${Math.round(p.coverFanMax * 100)} % until the chamber is warm`);
  }
  if (p.partFanMax !== null) parts.push(`part fan ${Math.round(p.partFanMax * 100)} %`);
  if (report.lightOff) parts.push('chamber light off');
  return parts;
}

/** What was asked for, in one line: "Night for the whole print". */
export function modeText(report: HushReport, quietHours: QuietWindow[] | null): string {
  const { label } = report.policy;
  if (report.abBlocks !== null) {
    const quietBlocks = report.abBlocks.filter((block) => block.quiet).length;
    const levels = report.policies.length > 1 ? `${report.policies.map((policy) => policy.label).join(', ')} in turn` : label;
    return `A/B test: ${report.abBlocks.length} blocks, ${quietBlocks} of them at ${levels}, the rest as sliced`;
  }
  if (quietHours === null) return `${label} for the whole print`;
  const when = (w: QuietWindow): string => `${w.start}-${w.end}${w.days ? ` (${dayWords(w.days)})` : ''}`;
  if (!quietHours.some((w) => w.level !== undefined)) return `${label} during quiet hours ${quietHours.map(when).join(', ')}`;
  const main = report.policies.find((policy) => !quietHours.some((w) => w.level === policy.id)) ?? report.policy;
  return `Quiet hours ${quietHours.map((w) => `${when(w)} at ${w.level === undefined ? main.label : LEVELS[w.level].label}`).join(', ')}`;
}

/** What the owner should know besides the numbers, the outcome of a finish time or time budget first. */
export function notesOf(report: HushReport): string[] {
  const outcome = report.finishBy ?? report.budget;
  return [...(outcome === null ? [] : [outcome.note]), ...report.warnings.map((warning) => warning.message)];
}

export const WAIT_NOTE = 'It begins with nobody there: clear the plate, check the filament and close the door before you go. Every minute you press start later, it begins a minute later.';

export const PREDICTED = "Times are predicted with a model of the firmware's motion planner. Heating and the start routine are estimates.";

/** Where most jolts of the sliced print come from, and what to set in the slicer so that the next one has fewer. */
export function adviceLines({ joltSources: sources, advice }: Pick<PlateReport, 'joltSources' | 'advice'>): string[] {
  const all = sources.reduce((sum, { count }) => sum + count, 0);
  const [most] = sources;
  const of = (kind: SliceAdvice['preset']): string[] => advice.filter(({ preset }) => preset === kind).map(({ where, setting, value, why }) => `    - ${where}: ${setting}, ${value}. ${why}`);
  const [bed, jolts] = [of('printer'), of('process')];
  return [
    ...(bed.length === 0 ? [] : ['  A quieter bed next time, in the slicer:', ...bed]),
    ...(jolts.length === 0 || most === undefined ? [] : [`  Fewer jolts next time: ${percent((100 * most.count) / all)} of them are in "${most.name}". In the slicer's process settings:`, ...jolts]),
  ];
}

function plateLines(plate: PlateReport, context: ReportContext): string[] {
  const { report } = plate;
  const offset = report.utcOffsetMinutes;
  const quietLayers = report.layers.filter((layer) => layer.level !== 'normal').length;
  const lines: string[] = [];
  const mode = modeText(report, context.quietHours);
  lines.push(context.showPlateNames ? `${plate.name}: ${mode}` : mode);

  const now = context.startIsNow ? ' (now)' : '';
  if (context.wait !== null) {
    const { seconds, pressedAt } = context.wait;
    lines.push(row('Waits', `${duration(seconds)} after you press start, cold and still. Press it at ${clock(pressedAt, pressedAt, offset)}${now} and the print begins at ${clock(report.startAt, pressedAt, offset)}`));
  }
  if (quietLayers === 0) {
    lines.push(row('Changed', 'nothing; every layer prints as sliced'));
    lines.push(row('Time', `${duration(report.before.time)}, finishing at ${clock(report.before.finishAt, report.startAt, offset)}`));
  } else {
    const added = report.timeAddedSeconds;
    const cost = Math.abs(added) < 0.5 ? 'no longer' : `${duration(added)} ${added > 0 ? 'longer' : 'shorter'} (${added > 0 ? '+' : '-'}${percent(report.timeAddedPercent)})`;
    lines.push(row('Time', `${duration(report.after.time)} with Hush, ${duration(report.before.time)} as sliced: ${cost}`));
    const start = `${clock(report.startAt, report.startAt, offset)}${context.wait === null ? now : ''}`;
    lines.push(
      row('Finish', `${clock(report.after.finishAt, report.startAt, offset)} if it starts at ${start}; as sliced ${clock(report.before.finishAt, report.startAt, offset)}`),
    );

    if (report.abBlocks === null) {
      if (report.switches.length === 0) {
        lines.push(row('Switches', 'none, every layer is quiet'));
      } else {
        report.switches.slice(0, MAX_SWITCHES_LISTED).forEach((s, i) => {
          const text = `${clock(s.atClock, report.startAt, offset)}, layer ${s.layer + 1} at ${height(s.z)}: ${levelName(report, s.from)} to ${levelName(report, s.to)}`;
          lines.push(row(i === 0 ? 'Switches' : '', text));
        });
        if (report.switches.length > MAX_SWITCHES_LISTED) lines.push(row('', `and ${report.switches.length - MAX_SWITCHES_LISTED} more`));
        lines.push(row('Quiet for', `${duration(report.quietSeconds)}, ${quietLayers} of ${report.layers.length} layers`));
      }
    }
    for (const policy of report.policies) {
      lines.push(row(policy === report.policies[0] ? 'Limits' : '', `${report.policies.length > 1 ? `${policy.label}: ` : ''}${limits(report, policy).join(', ')}`));
    }
    if (report.quietControlled !== null) {
      const { before, after } = report.quietControlled;
      const was = (now: number, then: number, unit: string): string => `${whole(now)} ${unit}${Math.round(now) === Math.round(then) ? '' : ` (was ${whole(then)})`}`;
      lines.push(
        row(
          'Peaks',
          `speed ${was(after.peakVelocity, before.peakVelocity, 'mm/s')}, acceleration ${was(after.peakAccel, before.peakAccel, 'mm/s²')}, ` +
            `Z acceleration ${was(after.zPeakAccel, before.zPeakAccel, 'mm/s²')}: quiet layers, moves Hush controls`,
        ),
      );
    }
    if (report.avoided !== null) {
      const { bands, before, after } = report.avoided;
      lines.push(row('Avoids', `${bandsText(bands)} mm/s: ${duration(after)} there in the quiet layers (was ${duration(before)})`));
    }
    const jolts = joltsOf(report);
    if (jolts.before > 0) lines.push(row('Jolts', `${jolts.after === 0 ? 'none' : whole(jolts.after)} (was ${whole(jolts.before)}): hard starts and stops in the quiet layers`));
    lines.push(row('Walls', report.protectSurface ? 'outer walls keep their sliced speed and acceleration' : 'outer walls are slowed too'));
  }

  if (report.aboveCaps.length > 0) {
    lines.push('  Still above these limits in quiet layers:');
    for (const item of report.aboveCaps) {
      lines.push(`    - ${item.note} ${whole(item.moves)} moves, ${duration(item.seconds)} in all, up to ${whole(item.peakVelocity)} mm/s and ${whole(item.peakAccel)} mm/s².`);
    }
  }

  for (const note of notesOf(report)) lines.push(`  Note: ${note}`);
  lines.push(...adviceLines(plate));
  return lines;
}

/** The report a person reads after a run: what it costs, when it switches, what was left alone. */
export function reportText(context: ReportContext): string[] {
  const lines: string[] = [];
  for (const plate of context.plates) lines.push(...plateLines(plate, context));
  if (context.wait !== null) lines.push(WAIT_NOTE);
  lines.push(PREDICTED);
  return lines;
}
