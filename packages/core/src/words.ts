/** Figures as people read them, the same on the page and in the terminal. */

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

/** Whole number with thousands separators: "10,000". */
export function whole(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

/** "13 %", and one decimal under ten: "3.4 %". */
export function percent(value: number): string {
  const p = Math.abs(value);
  return `${p < 10 ? Number(p.toFixed(1)) : Math.round(p)} %`;
}
