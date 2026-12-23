import { madeByHush } from './files.js';
import { PrinterError, queryObjects, runCommand } from './moonraker.js';
import { printerNow, type PrinterNow } from './now.js';
import type { NightLevel } from './schedule.js';

/**
 * Switching quiet mode back and forth for a measurement, on a print that runs. The printer must
 * come back to how it was even if whoever switches it goes away: every quiet stretch is a
 * `HUSH_IN MINUTES=0 FOR=<n>`, so the printer's own timer ends it.
 */

const STATE = 'gcode_macro _HUSH';

/** How long quiet mode may take to come on. It waits for the end of a tool change or another routine. */
const TAKES_MS = 60_000;
const LOOK_MS = 500;

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Time left on the printer's own end of a stretch when the measuring is done with it. */
const SPARE_SECONDS = 30;

/** Minutes the printer holds a stretch by itself: the stretch, the wait before it, and some to spare. */
export const holdMinutes = (stretchSeconds: number): number => Math.ceil((stretchSeconds + TAKES_MS / 1000 + SPARE_SECONDS) / 60);

const minutesUntil = (now: PrinterNow): number => {
  const at = /(\d\d):(\d\d)$/.exec(now.quiet.next?.at ?? '');
  const clock = /(\d\d):(\d\d)$/.exec(now.quiet.clock ?? '');
  // "Tue 22:00" is a day away or more.
  if (at === null || clock === null || (now.quiet.next?.at ?? '').includes(' ')) return Number.POSITIVE_INFINITY;
  return (Number(at[1]) * 60 + Number(at[2]) - Number(clock[1]) * 60 - Number(clock[2]) + 1440) % 1440;
};

/**
 * Why this printer cannot be switched back and forth for that long, in words for its owner, or
 * null when it can. It has to be plainly off now: only then is "off" how it was.
 */
export async function trialProblem(base: string, seconds: number): Promise<string | null> {
  const now = await printerNow(base);
  const { quiet, print } = now;
  if (!quiet.installed) return 'Hush is not on this printer yet. Set your night hours on the printer page once, and it goes there.';
  if (quiet.outdated) return 'The macros on this printer are from an older Hush. Set the night hours once more to update them.';
  if (print.state !== 'printing') return 'Nothing is printing. Start a normal print and wait until it is past its first layers.';
  if ((print.layer ?? 0) < 2) return 'The print is still at its start. Wait until it is past its first layers.';
  const file = String((await queryObjects(base, ['print_stats']))['print_stats']?.['filename'] ?? '');
  if (file !== '' && (await madeByHush(base, file).catch(() => false))) return 'This print is quiet already: Hush made its file. The test needs a print as it was sliced.';
  if (quiet.mode !== 'off') return `Quiet mode is on already. ${now.reason} Switch it off first, or do the test another time.`;
  const state = (await queryObjects(base, [STATE]))[STATE] ?? {};
  const pending = ['timer_start', 'timer_stop', 'loud_until', 'until'].some((name) => Number(state[name] ?? -1) >= 0);
  if (pending || quiet.skipped) return `Quiet mode has something planned already. ${now.reason} The test would lose that, so do it another time.`;
  if (minutesUntil(now) * 60 < seconds) return `The night hours start at ${quiet.next?.at}, which is before the test would be done.`;
  if (print.secondsLeft !== null && print.secondsLeft < seconds) return `The print is done in about ${Math.max(1, Math.round(print.secondsLeft / 60))} min, and the test takes ${Math.round(seconds / 60)}.`;
  return null;
}

/** Whether the printer still is as the last switch left it, and still prints. */
export async function trialHolds(base: string, level: NightLevel | null): Promise<boolean> {
  const { quiet, print } = await printerNow(base);
  return print.state === 'printing' && (level === null ? quiet.mode === 'off' : quiet.mode === 'on' && quiet.level === level);
}

/**
 * Switch, and come back when it is in force. Level null is loud, which is how the printer was. A
 * quiet stretch ends by itself after `minutes`.
 */
export async function trialSwitch(base: string, level: NightLevel | null, minutes: number, signal?: AbortSignal): Promise<void> {
  const answer = await runCommand(base, level === null ? 'HUSH_OFF' : `HUSH_IN MINUTES=0 FOR=${minutes} LEVEL=${level}`);
  const refused = answer.find((line) => /Nothing was changed|No timer was set/.test(line));
  if (refused !== undefined) throw new PrinterError(refused.replace(/^Hush: /, ''));
  for (const end = Date.now() + TAKES_MS; ; await wait(LOOK_MS)) {
    if (signal?.aborted) return;
    if (await trialHolds(base, level)) return;
    if (Date.now() > end) break;
  }
  await endTrial(base);
  const { print } = await printerNow(base);
  throw new PrinterError(print.state === 'printing' ? 'The printer did not switch within a minute. It may be busy with a routine of its own. Try again.' : 'The print is not running any more, so there is nothing left to compare.');
}

/** As it was: quiet mode off, and nothing planned. */
export async function endTrial(base: string): Promise<void> {
  await runCommand(base, 'HUSH_OFF');
}

/**
 * The same while the page is closing, when nobody can wait for an answer. A browser still sends
 * such a request. When even that fails, the printer's own timer ends the stretch.
 */
export function endTrialOnLeave(base: string): void {
  void fetch(`${base}/printer/gcode/script?script=HUSH_OFF`, { method: 'POST', keepalive: true }).catch(() => undefined);
}
