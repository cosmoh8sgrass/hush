import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HUSH_VERSION } from '@u1-hush/core';
import { NIGHT_LEVELS, PrinterError, formatSchedule, nightStatus, parseSchedule, printerBase, removeNight, scheduleWords, setNight, withSettings } from '@u1-hush/printer';
import type { NightLevel, NightStatus, Vibration } from '@u1-hush/printer';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { MACRO_PACK } from '../macro-pack.js';
import { stepLine } from '../progress.js';

const SPEC = { flags: ['json', 'quiet', 'force'], values: ['printer', 'level', 'output'], short: { o: 'output' } } as const;

type Job = { do: 'show' } | { do: 'off' } | { do: 'remove' } | { do: 'set'; hours: (usual: NightLevel) => string };

function levelOf(text: string | undefined): NightLevel | null {
  if (text === undefined) return null;
  const known = NIGHT_LEVELS.find((level) => level === text);
  if (known === undefined) throw new UsageError(`--level "${text}" is not a level. Use evening, night or silent.`);
  return known;
}

function jobOf(words: readonly string[], level: string | undefined): Job {
  const [word] = words;
  if (word === undefined || (words.length === 1 && (word === 'off' || word === 'remove'))) {
    if (level !== undefined) throw new UsageError('--level goes with the night hours: hush night 22:00-07:00 --level evening');
    return { do: (word ?? 'show') as 'show' | 'off' | 'remove' };
  }
  // PowerShell takes an unquoted comma as the end of an argument, so the words are one text again.
  const text = words.join(' ');
  const given = levelOf(level);
  const hours = (usual: NightLevel): string => formatSchedule(parseSchedule(text, given ?? usual));
  try {
    hours('night');
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(`hush night: ${error.message}`);
    throw error;
  }
  return { do: 'set', hours };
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
  const job = jobOf(args.positionals, args.values.get('level'));
  const json = args.flags.has('json');
  const say = (lines: readonly string[], data: Record<string, unknown>): void => {
    if (json) process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command: 'night', ...data }, null, 2)}\n`);
    else if (!args.flags.has('quiet')) process.stdout.write(`${lines.join('\n')}\n`);
  };

  const output = args.values.get('output');
  const address = args.values.get('printer');
  if (output !== undefined) {
    if (address !== undefined) throw new UsageError('-o writes the file here and --printer puts it on the printer. Give one of them.');
    if (job.do !== 'set') throw new UsageError('-o needs the night hours: hush night 22:00-07:00 -o hush.cfg');
    const path = resolve(output);
    if (existsSync(path) && !args.flags.has('force')) throw new RefusedError(`${path} is already there. Give another name, or add --force to replace it.`);
    const hours = job.hours('night');
    writeFileSync(path, withSettings(MACRO_PACK, { hours, clockOffset: 0 }));
    say(
      [
        `Wrote ${path} with these night hours: ${scheduleWords(parseSchedule(hours))}.`,
        'Copy it to the printer as firmware/README.md describes, then restart its firmware.',
      ],
      { action: 'write', output: path, hours },
    );
    return EXIT.ok;
  }
  if (args.flags.has('force')) throw new UsageError('--force goes with -o.');
  if (address === undefined) throw new UsageError("hush night needs the printer's address: --printer 192.168.1.50");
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
      const hours = job.do === 'set' ? job.hours(usualLevel(before.hours)) : null;
      const change = await setNight(base, MACRO_PACK, hours, { onStep: step.update });
      step.clear();
      const lines = statusText(change.status);
      if (change.clockCorrected !== 0) lines.push(`The printer's own clock is ${apart(change.clockCorrected)} this computer's. Hush allows for that; the printer's clock was not changed.`);
      lines.push(`Changed on the printer: ${change.written.join(', ')}.${change.backup === null ? '' : ` The file as it was is kept there as ${change.backup}.`}`);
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
