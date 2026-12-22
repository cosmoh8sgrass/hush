/** All times are minutes on one running clock, so a print that passes midnight needs no wrapping. */
export interface NightPlan {
  finish: number;
  /** The stretch that prints quietly, or null when the print misses the quiet hours. */
  quiet: { from: number; to: number } | null;
}

/**
 * Where a print of `length` minutes ends when everything inside the quiet window takes
 * `slowdown` longer. The start page's sketch; a real file is planned move by move instead.
 */
export function planNight(start: number, length: number, window: { from: number; to: number }, slowdown: number): NightPlan {
  const from = Math.max(start, window.from);
  const left = start + length - from;
  if (left <= 0 || from >= window.to) return { finish: start + length, quiet: null };
  const slowed = left * (1 + slowdown);
  if (from + slowed <= window.to) return { finish: from + slowed, quiet: { from, to: from + slowed } };
  const done = (window.to - from) / (1 + slowdown);
  return { finish: window.to + left - done, quiet: { from, to: window.to } };
}
