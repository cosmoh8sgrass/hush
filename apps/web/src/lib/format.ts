const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/**
 * A date whose UTC fields read as the wall clock at the given offset. The engine plans
 * with an explicit offset, so the page formats with the same one instead of the browser's
 * zone, which can differ from it on the far side of a daylight-saving change.
 */
function shifted(epochMs: number, utcOffsetMinutes: number): Date {
  return new Date(epochMs + utcOffsetMinutes * MINUTE_MS);
}

/** Compact duration: "45 s", "37 min", "4 h 12 min". Whole minutes from one minute up. */
export function formatDuration(seconds: number): string {
  const s = Math.abs(seconds);
  if (!Number.isFinite(s)) return 'unknown';
  if (s < 59.5) return `${Math.round(s)} s`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Duration for running text: "37 minutes", "1 hour 5 minutes", "less than a minute". */
export function formatDurationWords(seconds: number): string {
  const s = Math.abs(seconds);
  if (!Number.isFinite(s)) return 'an unknown time';
  if (s < 30) return 'less than a minute';
  const minutes = Math.round(s / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h === 0 ? '' : h === 1 ? '1 hour' : `${h} hours`;
  const mins = m === 0 ? '' : m === 1 ? '1 minute' : `${m} minutes`;
  return [hours, mins].filter(Boolean).join(' ');
}

/** Elapsed time from print start, for schedules: "0:00", "1:05:30". */
export function formatElapsed(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
}

/** 24-hour wall clock, "07:48": the value of an `<input type="time">`. */
export function clockValue(epochMs: number, utcOffsetMinutes: number): string {
  const d = shifted(epochMs, utcOffsetMinutes);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

let twelveHours = false;

/** Whether times read "7:48 AM". The time fields of a browser go by its language, so the text next to them does too. */
export const usesTwelveHours = (): boolean => twelveHours;
export function setTwelveHours(on = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 === true): void {
  twelveHours = on;
}

/** Wall clock to read: "07:48", or "7:48 AM" where that is the custom. */
export function formatClock(epochMs: number, utcOffsetMinutes: number): string {
  if (!twelveHours) return clockValue(epochMs, utcOffsetMinutes);
  const d = shifted(epochMs, utcOffsetMinutes);
  return `${d.getUTCHours() % 12 || 12}:${pad2(d.getUTCMinutes())}\u00a0${d.getUTCHours() < 12 ? 'AM' : 'PM'}`;
}

/** For an axis, where every sign counts: "07:00", or "7 AM". */
export function formatClockTick(epochMs: number, utcOffsetMinutes: number): string {
  return twelveHours ? formatClock(epochMs, utcOffsetMinutes).replace(':00', '') : clockValue(epochMs, utcOffsetMinutes);
}

/** "Tue 22 Dec". */
export function formatDay(epochMs: number, utcOffsetMinutes: number): string {
  const d = shifted(epochMs, utcOffsetMinutes);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Count of local days since the epoch; equal values mean the same calendar day. */
export function localDayIndex(epochMs: number, utcOffsetMinutes: number): number {
  return Math.floor((epochMs + utcOffsetMinutes * MINUTE_MS) / DAY_MS);
}

/** Epoch milliseconds of local midnight for a local day index. */
export function localDayStart(dayIndex: number, utcOffsetMinutes: number): number {
  return dayIndex * DAY_MS - utcOffsetMinutes * MINUTE_MS;
}

/**
 * Clock time, with the date added only when it falls on a different day from the
 * reference: "07:48" or "07:48 on Tue 22 Dec".
 */
export function formatClockWithDay(epochMs: number, referenceMs: number, utcOffsetMinutes: number): string {
  const clock = formatClock(epochMs, utcOffsetMinutes);
  if (localDayIndex(epochMs, utcOffsetMinutes) === localDayIndex(referenceMs, utcOffsetMinutes)) return clock;
  return `${clock} on ${formatDay(epochMs, utcOffsetMinutes)}`;
}

/** Minutes since local midnight, 0..1439. */
export function clockMinutes(epochMs: number, utcOffsetMinutes: number): number {
  const d = shifted(epochMs, utcOffsetMinutes);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** "HH:MM" to minutes since midnight, or null when the text is not a valid 24-hour time. */
export function parseClock(text: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

/** The runtime's offset from UTC at a given instant, in minutes east (+330 for IST). */
export function runtimeUtcOffset(epochMs: number): number {
  return -new Date(epochMs).getTimezoneOffset();
}

/** Value for `<input type="datetime-local">` in the runtime's zone. */
export function toDateTimeInputValue(epochMs: number): string {
  const d = shifted(epochMs, runtimeUtcOffset(epochMs));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** Epoch milliseconds for a `datetime-local` value read in the runtime's zone, or null. */
export function fromDateTimeInputValue(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** Whole number with thousands separators: "10,000". */
export function formatNumber(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

/** Short axis number: 500, "1k", "7.5k", "20k". */
export function formatCompact(value: number): string {
  if (Math.abs(value) < 1000) return `${Math.round(value)}`;
  const k = value / 1000;
  return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
}

/** "12 %" for small whole numbers, one decimal under ten: "3.4 %". */
export function formatPercent(percent: number): string {
  const p = Math.abs(percent);
  return `${p < 10 ? Number(p.toFixed(1)) : Math.round(p)} %`;
}

/** File size: "812 KB", "184 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

/**
 * Name for the quiet file. `.gcode.3mf` is kept whole because the printer picks the
 * loader from the full extension.
 */
export function quietFileName(original: string): string {
  const { stem, ext } = splitFileName(original);
  return `${stem}_hush${ext || '.gcode'}`;
}

/** Name for the sliced file that was inside a quiet one: the name before Hush, when Hush gave the name. */
export function slicedFileName(quiet: string): string {
  const { stem, ext } = splitFileName(quiet);
  // Browsers number a second download: "benchy_hush (1).gcode".
  const before = stem.replace(/_hush( ?\(\d+\))?$/, '');
  return before !== stem && before !== '' ? `${before}${ext}` : `${stem}_sliced${ext || '.gcode'}`;
}

function splitFileName(name: string): { stem: string; ext: string } {
  const lower = name.toLowerCase();
  const ext = ['.gcode.3mf', '.gcode', '.3mf'].find((known) => lower.endsWith(known)) ?? '';
  const at = name.length - ext.length;
  return { stem: name.slice(0, at), ext: name.slice(at) };
}

/**
 * Name for one plate of a quiet `.gcode.3mf` saved as plain G-code: "<file>.gcode", or
 * "<file>_plate_<n>.gcode" when the package has several plates. The command-line tool
 * names the files it sends to a printer the same way, so both land under one name.
 */
export function plateFileName(quietName: string, plateName: string, plateCount: number): string {
  const lower = quietName.toLowerCase();
  const ext = ['.gcode.3mf', '.3mf', '.gcode'].find((candidate) => lower.endsWith(candidate)) ?? '';
  const stem = quietName.slice(0, quietName.length - ext.length);
  if (plateCount <= 1) return `${stem}.gcode`;
  const plate = (plateName.split('/').pop() ?? plateName).replace(/\.gcode$/i, '');
  return `${stem}_${plate}.gcode`;
}
