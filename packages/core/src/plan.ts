/**
 * The plan as a timeline, and a compact text form of it for a QR code or a link, so the
 * noise meter on a phone knows when the print is meant to be quiet.
 *
 * Text form: `H1-<levels>-<segments>`, using only `0-9 A-Z . -`. Those are URL-safe
 * without escaping and all sit in the QR "alphanumeric" set, which packs 5.5 bits per
 * character instead of 8.
 *   levels    the distinct levels in order of first use, joined by "."
 *             0 normal, 1 evening, 2 night, 3 silent, X<hex of the id> for a custom policy
 *   segments  joined by ".": one base-36 digit (position in the level list), then the
 *             length of the segment in whole seconds, base 36
 * Segments follow each other from second 0, so start times are not stored.
 */
import type { HushReport, PlanSegment, PlanTimeline } from './types.js';

const PLAN_PREFIX = 'H1';
const BUILT_IN = ['normal', 'evening', 'night', 'silent'];
/** One base-36 digit names the level of a segment. */
const MAX_LEVELS = 36;

/** Round to whole seconds, drop what rounds to nothing, merge neighbours at the same level, fill gaps as normal. */
function tidy(timeline: PlanTimeline): PlanTimeline {
  const segments: PlanSegment[] = [];
  const add = (level: string, start: number, end: number): void => {
    if (end <= start) return;
    const last = segments[segments.length - 1];
    if (last && last.level === level) last.end = end;
    else segments.push({ quiet: level !== 'normal', level, start, end });
  };
  let clock = 0;
  for (const s of timeline.segments) {
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end < s.start) {
      throw new RangeError('Plan: a segment has no valid start and end.');
    }
    if (s.quiet !== (s.level !== 'normal')) {
      throw new RangeError(`Plan: a segment at level "${s.level}" is marked ${s.quiet ? 'quiet' : 'not quiet'}.`);
    }
    const start = Math.round(s.start);
    const end = Math.round(s.end);
    if (start < clock) throw new RangeError('Plan: segments overlap or are out of order.');
    add('normal', clock, start);
    add(s.level, start, end);
    clock = end;
  }
  const total = Math.max(clock, Number.isFinite(timeline.totalSeconds) ? Math.round(timeline.totalSeconds) : 0);
  add('normal', clock, total);
  return { totalSeconds: total, segments };
}

/** When the print is quiet, in seconds from print start, taken from the final simulation in the report. */
export function planTimeline(report: HushReport): PlanTimeline {
  const segments: PlanSegment[] = report.layers.map((layer) => ({
    quiet: layer.level !== 'normal',
    level: layer.level,
    start: layer.startTime,
    end: layer.endTime,
  }));
  // The start and end blocks are never rewritten; `tidy` fills them in as normal.
  return tidy({ totalSeconds: report.after.time, segments });
}

function levelCode(level: string): string {
  const builtIn = BUILT_IN.indexOf(level);
  if (builtIn >= 0) return String(builtIn);
  let hex = '';
  for (let i = 0; i < level.length; i++) {
    const c = level.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) throw new RangeError(`Plan: level id "${level}" has a character outside printable ASCII.`);
    hex += c.toString(16).toUpperCase().padStart(2, '0');
  }
  if (hex === '') throw new RangeError('Plan: a level id is empty.');
  return `X${hex}`;
}

function levelFromCode(code: string): string {
  if (/^[0-3]$/.test(code)) return BUILT_IN[Number(code)] as string;
  if (!/^X(?:[0-9A-F]{2})+$/.test(code)) throw new RangeError(`Plan code: "${code}" is not a level.`);
  let id = '';
  for (let i = 1; i < code.length; i += 2) {
    const c = parseInt(code.slice(i, i + 2), 16);
    if (c < 0x20 || c > 0x7e) throw new RangeError(`Plan code: "${code}" is not a level.`);
    id += String.fromCharCode(c);
  }
  if (BUILT_IN.includes(id)) throw new RangeError(`Plan code: "${code}" spells a built-in level the long way.`);
  return id;
}

/** The timeline as a short text for a QR code or a URL. Times are rounded to whole seconds. */
export function encodePlan(timeline: PlanTimeline): string {
  const tidied = tidy(timeline);
  const levels: string[] = [];
  const parts: string[] = [];
  for (const s of tidied.segments) {
    let at = levels.indexOf(s.level);
    if (at < 0) {
      at = levels.length;
      levels.push(s.level);
      if (levels.length > MAX_LEVELS) throw new RangeError(`Plan: more than ${MAX_LEVELS} different levels.`);
    }
    parts.push(at.toString(36).toUpperCase() + (s.end - s.start).toString(36).toUpperCase());
  }
  return `${PLAN_PREFIX}-${levels.map(levelCode).join('.')}-${parts.join('.')}`;
}

/** Read a text made by `encodePlan`. Throws a RangeError that says what is wrong with it. */
export function decodePlan(text: string): PlanTimeline {
  const fields = text.trim().toUpperCase().split('-');
  if (fields[0] !== PLAN_PREFIX) throw new RangeError('Plan code: it does not start with "H1-", so it is not a Hush plan this version can read.');
  if (fields.length !== 3) throw new RangeError('Plan code: expected three parts separated by "-".');
  const levelField = fields[1] as string;
  const segmentField = fields[2] as string;
  const levels = levelField === '' ? [] : levelField.split('.').map(levelFromCode);
  if (new Set(levels).size !== levels.length) throw new RangeError('Plan code: a level is listed twice.');
  const segments: PlanSegment[] = [];
  let clock = 0;
  if (segmentField !== '') {
    for (const part of segmentField.split('.')) {
      if (!/^[0-9A-Z]{2,}$/.test(part)) throw new RangeError(`Plan code: "${part}" is not a segment.`);
      const level = levels[parseInt(part.charAt(0), 36)];
      const seconds = parseInt(part.slice(1), 36);
      if (level === undefined) throw new RangeError(`Plan code: segment "${part}" names a level that is not in the list.`);
      if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new RangeError(`Plan code: segment "${part}" has no valid length.`);
      const previous = segments[segments.length - 1];
      if (previous && previous.level === level) throw new RangeError('Plan code: two segments in a row have the same level.');
      segments.push({ quiet: level !== 'normal', level, start: clock, end: clock + seconds });
      clock += seconds;
    }
  }
  if (levels.length > 0 && segments.length === 0) throw new RangeError('Plan code: levels are listed but there are no segments.');
  return { totalSeconds: clock, segments };
}
