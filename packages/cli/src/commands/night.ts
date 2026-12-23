import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HUSH_VERSION } from '@u1-hush/core';
import {
  BUILT_IN_LEVELS,
  LIMIT_RANGES,
  NIGHT_LEVELS,
  NO_SETTINGS,
  PrinterError,
  formatSchedule,
  nightStatus,
  ownProblem,
  ownWords,
  parseSchedule,
  printerBase,
  removeNight,
  scheduleWords,
  setNight,
  usesOwn,
  withSettings,
} from '@u1-hush/printer';
import type { LimitName, NightLevel, NightStatus, OwnLimits, Vibration } from '@u1-hush/printer';
import { parseArgs } from '../args.js';
import type { ParsedArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { MACRO_PACK } from '../macro-pack.js';
import { stepLine } from '../progress.js';
import { printOut } from '../terminal.js';

/** The limits as `hush <file>` names them, and what the macros call each. */
const LIMITS: Readonly<Record<string, LimitName>> = { travel: 'velocity', accel: 'accel', 'aux-fan': 'aux_fan', 'cover-fan': 'cover_fan' };

/** Limits a file can have and a printer cannot, with the reason. */
export const ONLY_IN_FILES: Readonly<Record<string, string>> = {
  'print-speed': 'the printer has one top speed for print moves and travel. Set it with --travel.',
  'part-fan': 'Hush leaves the part fan alone on the printer.',
  avoid: 'the printer has a top speed and no way around single speeds.',
};

export const SPEC = {
  flags: ['json', 'quiet', 'force', 'light-off', 'no-light-off'],
  values: ['printer', 'level', 'output', ...Object.keys(LIMITS), ...Object.keys(ONLY_IN_FILES)],
  short: { o: 'output' },
} as const;

/** Hours are worked out late, because new hours without a level keep the one the printer has. */
type Job = { do: 'show' } | { do: 'off' } | { do: 'remove' } | { do: 'set'; hours?: (usual: NightLevel) => string; own?: OwnLimits; lightOff?: boolean };

function levelOf(text: string | undefined): NightLevel | null {
  if (text === undefined) return null;
  const known = NIGHT_LEVELS.find((level) => level === text);
  if (known === undefined) throw new UsageError(`--level "${text}" is not a level. Use evening, night, silent or own.`);
  return known;
}

/** The owner's own limits, if any are given. The level then says where the other numbers come from. */
function ownOf(args: ParsedArgs): OwnLimits | undefined {
  for (const [option, why] of Object.entries(ONLY_IN_FILES)) if (args.values.has(option)) throw new UsageError(`--${option} works on files only: ${why}`);
  const level = args.values.get('level');
  const own: OwnLimits = { base: BUILT_IN_LEVELS.find((known) => known === level) ?? 'night' };
  let any = false;
  for (const [option, name] of Object.entries(LIMITS)) {
    const text = args.values.get(option);
    if (text === undefined) continue;
    const { max } = LIMIT_RANGES[name];
    // The highest value is what the printer does without Hush.
    own[name] = text === 'sliced' ? max : text.trim() === '' ? Number.NaN : Number(text.replace(/\s*%$/, ''));
    any = true;
    const problem = ownProblem(own);
    if (problem !== null) throw new UsageError(`--${option} "${text}": ${problem}`);
  }
  return any ? own : undefined;
}

function jobOf(args: ParsedArgs): Job {
  const words = args.positionals;
  const [word] = words;
  const own = ownOf(args);
  const lightOff = args.flags.has('light-off') ? true : args.flags.has('no-light-off') ? false : undefined;
  const level = args.values.get('level');
  if (word === 'off' || word === 'remove' || (word === undefined && own === undefined && lightOff === undefined)) {
    if (words.length < 2 && level === undefined && own === undefined && lightOff === undefined) return { do: (word ?? 'show') as 'show' | 'off' | 'remove' };
    if (word === undefined) throw new UsageError('--level goes with the night hours: hush night 22:00-07:00 --level evening');
    throw new UsageError(`hush night ${word} takes no hours and no limits.`);
  }
  if (word === undefined) return { do: 'set', own, lightOff };
  // PowerShell takes an unquoted comma as the end of an argument, so the words are one text again.
  const text = words.join(' ');
  const given = own === undefined ? levelOf(level) : 'own';
  const hours = (usual: NightLevel): string => formatSchedule(parseSchedule(text, given ?? usual));
  let used: boolean;
  try {
    used = usesOwn(parseSchedule(hours('night')));
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(`hush night: ${error.message}`);
    throw error;
  }
  if (own !== undefined && !used) throw new UsageError('None of these hours use your own limits. Write =own behind the ones that should, for example 22:00-07:00=own.');
  return { do: 'set', hours, own, lightOff };
}

/** The level all night hours share, for new hours that name none. */
function usualLevel(hours: string | null): NightLevel {
  const levels = new Set(hours === null ? [] : parseSchedule(hours).flatMap((entry) => entry.spans.map((span) => span.level)));
  const [only] = levels;
  return levels.size === 1 && only !== undefined ? only : 'night';
}

const VIBRATION: Record<Vibration, string> = {
  on: "Snapmaker's Motor Vibration Compensation is calibrated and on.",
  off: "Snapmaker's Motor Vibration Compensation is calibrated but switched off. PHASE_STEPPING_AUTO_ENABLE ENABLE=1 in the printer's console switches it on.",
  uncalibrated: "Snapmaker's Motor Vibration Compensation is not calibrated, so it is off. Run it once on the touchscreen: Settings, Device Calibration.",
};

const DARK = 'The chamber light goes off while a print runs quiet. The camera then sees nothing: a timelapse stays dark, and the check for failed prints is blind.';

/** The status in words, one fact per line. */
export function statusText(status: NightStatus): string[] {
  if (!status.installed) return ['Hush is not on this printer yet. Put it there with: hush night 22:00-07:00 --printer <address>'];
  const lines = [
    status.hours === null
      ? 'Night hours: none. Quiet mode starts and stops only when you say so.'
      : `Night hours: ${scheduleWords(parseSchedule(status.hours))}. Prints run quiet in those hours with nothing to type.`,
    status.mode === 'on'
      ? `Right now: quiet, level ${status.level}.`
      : status.mode === 'armed'
        ? `Right now: waiting for the first layer of a print, then quiet at level ${status.level}.`
        : `Right now: not quiet${status.skipped ? ', because HUSH_OFF was used tonight' : ''}.`,
  ];
  if (status.own !== null) lines.push(`Your own limits: ${ownWords(status.own)}.`);
  if (status.lightOff) lines.push(DARK);
  if (status.next !== null && !status.skipped) lines.push(status.next.level === null ? `The night hours end at ${status.next.at}.` : `Next: level ${status.next.level} at ${status.next.at}.`);
  if (status.clock !== null) lines.push(`The clock Hush goes by on the printer: ${status.clock}.`);
  else if (status.hours !== null && !status.outdated) lines.push("The printer's clock is not set, so the night hours wait. Connect the printer to the internet once, or run this command again with the hours.");
  if (status.outdated) lines.push('The macros on the printer are from an older Hush. Give the hours again to update them: hush night 22:00-07:00 --printer <address>');
  if (status.vibration !== null) lines.push(VIBRATION[status.vibration]);
  return lines;
}

function apart(minutes: number): string {
  const all = Math.abs(minutes);
  const hours = Math.floor(all / 60);
  const rest = all % 60;
  const parts = [hours > 0 ? `${hours} h` : '', rest > 0 ? `${rest} min` : ''].filter((part) => part !== '');
  return `${parts.join(' ')} ${minutes > 0 ? 'behind' : 'ahead of'}`;
}

export async function nightCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  const job = jobOf(args);
  const json = args.flags.has('json');
  const say = (lines: readonly string[], data: Record<string, unknown>): void => {
    if (json) printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'night', ...data }, null, 2)}\n`);
    else if (!args.flags.has('quiet')) printOut(`${lines.join('\n')}\n`);
  };

  const output = args.values.get('output');
  const address = args.values.get('printer');
  if (output !== undefined) {
    if (address !== undefined) throw new UsageError('-o writes the file here and --printer puts it on the printer. Give one of them.');
    if (job.do !== 'set' || job.hours === undefined) throw new UsageError('-o needs the night hours: hush night 22:00-07:00 -o hush.cfg');
    const path = resolve(output);
    if (existsSync(path) && !args.flags.has('force')) throw new RefusedError(`${path} is already there. Give another name, or add --force to replace it.`);
    const hours = job.hours('night');
    const { own = null, lightOff = false } = job;
    if (own === null && usesOwn(parseSchedule(hours))) throw new UsageError('Say what your own limits are, for example --travel 250 --accel 3000.');
    writeFileSync(path, withSettings(MACRO_PACK, { ...NO_SETTINGS, hours, own, lightOff }));
    say(
      [
        `Wrote ${path} with these night hours: ${scheduleWords(parseSchedule(hours))}.`,
        ...(own === null ? [] : [`Your own limits: ${ownWords(own)}.`]),
        ...(lightOff ? [DARK] : []),
        'Copy it to the printer as firmware/README.md describes, then restart its firmware.',
      ],
      { action: 'write', output: path, hours, own, lightOff },
    );
    return EXIT.ok;
  }
  if (args.flags.has('force')) throw new UsageError('--force goes with -o.');
  if (address === undefined) throw new UsageError("hush night needs the printer's address: --printer 192.168.1.50. Look for it once and keep it: hush find");
  const found = printerBase(address);
  if (!found.ok) throw new UsageError(found.error);
  const { base } = found;

  const step = stepLine(!json && !args.flags.has('quiet'));
  try {
    if (job.do === 'show') {
      const status = await nightStatus(base);
      say(statusText(status), { action: 'show', printer: base, status });
    } else if (job.do === 'remove') {
      const { removed } = await removeNight(base, { onStep: step.update });
      step.clear();
      say([removed.length === 0 ? 'Hush is not on this printer. Nothing was changed.' : `Taken off the printer: ${removed.join(', ')}. Its firmware restarted without errors.`], {
        action: 'remove',
        printer: base,
        removed,
      });
    } else {
      const before = await nightStatus(base);
      if (job.do === 'off' && !before.installed) throw new RefusedError('Hush is not on this printer, so there are no night hours to turn off.');
      // New hours without a level keep the level that is set.
      const wish = job.do === 'set' ? { hours: job.hours?.(usualLevel(before.hours)), own: job.own, lightOff: job.lightOff } : { hours: null };
      const change = await setNight(base, MACRO_PACK, wish, { onStep: step.update });
      step.clear();
      const lines = statusText(change.status);
      if (change.clockCorrected !== 0) lines.push(`The printer's own clock is ${apart(change.clockCorrected)} this computer's. Hush allows for that; the printer's clock was not changed.`);
      lines.push(`Changed on the printer: ${change.written.join(', ')}.${change.backup === null ? '' : ` The file as it was is kept there as ${change.backup}.`}${change.old === null ? '' : ` The hush.cfg that was there before is kept as ${change.old}.`}`);
      if (change.status.hours !== null) lines.push('To print loud for one night, type HUSH_OFF in the printer\'s console. To undo all of this: hush night remove --printer <address>');
      say(lines, { action: job.do, printer: base, ...change });
    }
  } catch (error) {
    step.clear();
    if (error instanceof PrinterError) throw new RefusedError(error.message);
    throw error;
  }
  return EXIT.ok;
}
