/**
 * Pauses the owner put into a print: a change of filament, a nut to lay in. At night nobody
 * answers them, and what Hush planned for the clock after one holds only if somebody does at once.
 */
export interface PrintPause {
  /** 0-based layer it is at the beginning of. */
  layer: number;
  /** Seconds from print start. */
  at: number;
  /** In a quiet stretch. */
  quiet: boolean;
}

const MOST_NAMED = 3;

function listed(items: readonly string[]): string {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] as string}`;
}

/** What to know about the pauses of a print, or null when it has none. `timed` when the plan follows the clock. */
export function pauseNote(pauses: readonly PrintPause[], clock: (seconds: number) => string, timed: boolean): string | null {
  if (pauses.length === 0) return null;
  const quiet = timed ? pauses.filter((pause) => pause.quiet) : [];
  // Those at night are the ones to know about.
  const told = quiet.length > 0 ? quiet : pauses;
  const named = told.slice(0, MOST_NAMED).map(({ layer, at }) => `at layer ${layer + 1}, about ${clock(at)}`);
  if (told.length > MOST_NAMED) named.push(`${told.length - MOST_NAMED} more times`);
  const hours = quiet.length === 0 ? '' : quiet.length === 1 ? ', in your quiet hours,' : ', all in your quiet hours,';
  const after = timed ? ' The quiet hours after it are placed as if that happens at once.' : '';
  return `This print pauses ${listed(named)}${hours} and stands still until someone presses Resume.${after}`;
}
