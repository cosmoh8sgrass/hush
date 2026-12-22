import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HUSH_VERSION } from '@u1-hush/core';
import { NIGHT_LEVELS, PrinterError, minuteOf, clockOf, nightStatus, printerBase, removeNight, setNight, withSettings } from '@u1-hush/printer';
import type { NightHours, NightLevel, NightStatus, Vibration } from '@u1-hush/printer';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { MACRO_PACK } from '../macro-pack.js';
import { stepLine } from '../progress.js';
import { parseQuietHours } from '../time.js';
import type { QuietWindow } from '@u1-hush/core';

const SPEC = { flags: ['json', 'quiet', 'force'], values: ['printer', 'level', 'output'], short: { o: 'output' } } as const;

type Job = { do: 'show' } | { do: 'off' } | { do: 'remove' } | { do: 'set'; start: string; end: string; level: NightLevel | null };

function levelOf(text: string | undefined): NightLevel | null {
  if (text === undefined) return null;
  const known = NIGHT_LEVELS.find((level) => level === text);
  if (known === undefined) throw new UsageError(`--level "${text}" is not a level. Use evening, night or silent.`);
  return known;
}

function jobOf(words: readonly string[], level: string | undefined): Job {
  if (words.length > 1) throw new UsageError('hush night takes one pair of times: hush night 22:00-07:00 --printer <address>');
  const word = words[0];
  if (word === undefined || word === 'off' || word === 'remove') {
    if (level !== undefined) throw new UsageError('--level goes with the night hours: hush night 22:00-07:00 --level evening');
    return { do: word ?? 'show' };
  }
  const windows = parseQuietHours(word, 'hush night');
  if (windows.length !== 1) throw new UsageError('The printer keeps one pair of night hours. Give one, like 22:00-07:00.');
  const { start, end, level: own } = windows[0] as QuietWindow;
  // "24:00" is how a day ends here; the printer's clock calls it 00:00.
  return { do: 'set', start, end: clockOf(minuteOf(end) ?? 0), level: levelOf(level ?? own) };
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
    status.night
      ? `Night hours: ${status.night.start} to ${status.night.end}, level ${status.night.level}. Prints run quiet in those hours with nothing to type.`
      : 'Night hours: none. Quiet mode starts and stops only when you say so.',
    status.mode === 'on'
      ? `Right now: quiet, level ${status.level}.`
      : status.mode === 'armed'
        ? `Right now: waiting for the first layer of a print, then quiet at level ${status.level}.`
        : `Right now: not quiet${status.skipped ? ', because HUSH_OFF was used tonight' : ''}.`,
  ];
  if (status.clock !== null) lines.push(`The clock Hush goes by on the printer: ${status.clock}.`);
  else if (status.night) lines.push("The printer's clock is not set, so the night hours wait. Connect the printer to the internet once, or run this command again with the hours.");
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
    const night: NightHours = { start: job.start, end: job.end, level: job.level ?? 'night' };
    writeFileSync(path, withSettings(MACRO_PACK, { night, clockOffset: 0 }));
    say(
      [
        `Wrote ${path} with night hours ${night.start} to ${night.end}, level ${night.level}.`,
        'Copy it to the printer as firmware/README.md describes, then restart its firmware.',
      ],
      { action: 'write', output: path, night },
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
      const night = job.do === 'set' ? { start: job.start, end: job.end, level: job.level ?? before.night?.level ?? 'night' } : null;
      const change = await setNight(base, MACRO_PACK, night, { onStep: step.update });
      step.clear();
      const lines = statusText(change.status);
      if (change.clockCorrected !== 0) lines.push(`The printer's own clock is ${apart(change.clockCorrected)} this computer's. Hush allows for that; the printer's clock was not changed.`);
      lines.push(`Changed on the printer: ${change.written.join(', ')}.${change.backup === null ? '' : ` The file as it was is kept there as ${change.backup}.`}`);
      if (change.status.night) lines.push('To print loud for one night, type HUSH_OFF in the printer\'s console. To undo all of this: hush night remove --printer <address>');
      say(lines, { action: job.do, printer: base, ...change });
    }
  } catch (error) {
    step.clear();
    if (error instanceof PrinterError) throw new RefusedError(error.message);
    throw error;
  }
  return EXIT.ok;
}
