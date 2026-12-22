const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function two(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * A date whose UTC fields read as the wall clock at the given offset. The engine plans with
 * an explicit offset and the report prints with the same one, so the two cannot disagree.
 */
function shifted(epochMs: number, utcOffsetMinutes: number): Date {
  return new Date(epochMs + utcOffsetMinutes * MINUTE_MS);
}

/** "45 s", "37 min", "4 h 12 min". Whole minutes from one minute up. */
export function duration(seconds: number): string {
  const s = Math.abs(seconds);
  if (!Number.isFinite(s)) return 'unknown';
  if (s < 59.5) return `${Math.round(s)} s`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** "07:48", or "07:48 on Tue 22 Dec" when that is a different day from `reference`. */
export function clock(epochMs: number, reference: number, utcOffsetMinutes: number): string {
  const d = shifted(epochMs, utcOffsetMinutes);
  const time = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
  const day = (ms: number): number => Math.floor((ms + utcOffsetMinutes * MINUTE_MS) / DAY_MS);
  if (day(epochMs) === day(reference)) return time;
  return `${time} on ${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Whole number with thousands separators: "10,000". */
export function whole(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

/** "13 %", and one decimal under ten: "3.4 %". */
export function percent(value: number): string {
  const p = Math.abs(value);
  return `${p < 10 ? Number(p.toFixed(1)) : Math.round(p)} %`;
}

/** "812 KB", "184 MB". */
export function bytes(count: number): string {
  if (count < 1024) return `${count} B`;
  if (count < 1024 * 1024) return `${Math.round(count / 1024)} KB`;
  const mb = count / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** Layer height above the bed without trailing zeros: "0.2 mm", "12 mm". */
export function height(z: number): string {
  return `${Number(z.toFixed(2))} mm`;
}

/**
 * Rows as text columns, two spaces apart. The first row is the heading. Columns named in `right`
 * are set flush right, the way numbers are compared.
 */
export function table(rows: ReadonlyArray<readonly string[]>, right: readonly number[] = []): string[] {
  const widths: number[] = [];
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, cell.length)));
  return rows.map((row) => row.map((cell, i) => (right.includes(i) ? cell.padStart(widths[i] as number) : cell.padEnd(widths[i] as number))).join('  ').trimEnd());
}
