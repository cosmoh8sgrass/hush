import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { BREAKS_OFF, breaksOff, DAY_NAMES, HUSH_VERSION, HushError, HushSession, isHushed } from '@u1-hush/core';
import { HUSH_CFG, PrinterError, configFolder, leftLimits, minuteOf, nightStatus, parseSchedule, printerBase, printerInfo, readConfig, samePack, scheduleWords } from '@u1-hush/printer';
import type { NightStatus } from '@u1-hush/printer';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError, reasonFor } from '../errors.js';
import { openInput } from '../files.js';
import { clock } from '../format.js';
import { HOW_OPTIONS, jobFrom } from '../job.js';
import { lastProblem } from '../last-problem.js';
import { lowWords } from './live.js';
import { MACRO_PACK } from '../macro-pack.js';
import { findSlicers, hushPresets, installedPresets, ownPresets } from '../orca.js';
import type { Slicer } from '../orca.js';
import { commandLine, selfCommand, splitLine } from '../self.js';
import { addressOf, allPrinters } from '../printers.js';
import { readSettings, settingsPath } from '../settings.js';
import type { Settings } from '../settings.js';

export const SPEC = { flags: ['json', 'no-printer'], values: ['printer', 'folder'] } as const;

/** Two clocks closer than this are taken as the same: both are read to the minute. */
const CLOCK_TOLERANCE_MIN = 2;

/** "wrong" keeps something from working. "note" is for the owner to know, and may be as they want it. */
type Verdict = 'ok' | 'note' | 'wrong';

interface Finding {
  about: string;
  verdict: Verdict;
  text: string;
  /** What to do, for anything that is not ok. */
  todo?: string;
}

const ok = (about: string, text: string): Finding => ({ about, verdict: 'ok', text });
const note = (about: string, text: string, todo?: string): Finding => ({ about, verdict: 'note', text, ...(todo === undefined ? {} : { todo }) });
const wrong = (about: string, text: string, todo: string): Finding => ({ about, verdict: 'wrong', text, todo });

/** A message whose first sentence says what is wrong and whose others say what to do, as most in Hush do. */
function wrongAs(about: string, message: string, otherwise: string): Finding {
  const cut = /[.:] (?=[A-Z])/.exec(message.replace(/^[^:]+: /, (name) => '_'.repeat(name.length)));
  return cut === null ? wrong(about, message, otherwise) : wrong(about, message.slice(0, cut.index + 1), message.slice(cut.index + 2));
}

function checkSettings(): { finding: Finding; settings: Settings } {
  const path = settingsPath();
  try {
    const settings = readSettings();
    const names = Object.entries(settings).map(([name, value]) => `${name} ${value}`);
    return { settings, finding: ok('Settings', names.length === 0 ? 'none, so Hush uses its own defaults (night, the whole print).' : `${names.join(', ')}.`) };
  } catch (error) {
    if (!(error instanceof RefusedError)) throw error;
    return { settings: {}, finding: wrong('Settings', error.message.replace(/ Correct it, or start again with .*$/, ''), `Correct ${path}, or start again with: hush config clear`) };
  }
}

/** What would stop this line of the slicer from running Hush, or null. */
export function scriptProblem(line: string): { text: string; todo: string } | null {
  const words = splitLine(line);
  const program = words[0] as string;
  const again = 'Get the right line with "hush slicer" and put it in its place.';
  // On Windows the slicer looks for the first word as a file. Elsewhere a shell also finds a bare name.
  if ((process.platform === 'win32' || /[\\/]/.test(program)) && !existsSync(program)) return { text: `it starts ${program}, which is not there.`, todo: again };
  if (process.platform === 'win32' && /\.m?js$/i.test(program)) return { text: `it starts ${basename(program)} without Node, which Windows cannot do.`, todo: again };
  const script = /^(node|bun)(\.exe)?$/i.test(program.split(/[\\/]/).at(-1) as string) ? words[1] : undefined;
  if (script !== undefined && /[\\/]/.test(script) && !existsSync(script)) return { text: `it starts ${script}, which is not there.`, todo: again };
  const options = words.slice(script === undefined ? 1 : 2);
  if (!options.includes('--in-place')) return { text: 'it has no --in-place, so the exported file stays as sliced.', todo: 'Add --in-place to the line.' };
  try {
    jobFrom(parseArgs(options, { flags: [...HOW_OPTIONS.flags, 'in-place', 'to-printer', 'json', 'quiet', 'ab', 'ab-levels'], values: [...HOW_OPTIONS.values, 'plate', 'send'] }), Date.now());
  } catch (error) {
    if (error instanceof UsageError) return { text: `Hush does not understand its options. ${error.message}`, todo: again };
    throw error;
  }
  return null;
}

function checkSlicer(slicer: Slicer): Finding[] {
  const findings: Finding[] = [ok(slicer.program, slicer.data)];
  const { usable } = slicer.presets();
  if (usable.length === 0) {
    findings.push(note(slicer.program, 'the Snapmaker U1 is not set up in it.', 'Add the Snapmaker U1 in the slicer, if this is the one you slice with.'));
  }
  const presets = ownPresets(slicer);
  const lines = presets.flatMap(({ name, scripts }) => scripts.filter((line) => /hush/i.test(line)).map((line) => ({ name, line })));
  if (lines.length === 0) {
    findings.push(note('Script line', `none of your ${presets.length} process presets runs Hush on an export.`, 'Nothing, if you run Hush yourself or with "hush watch". "hush slicer" prints the line for it.'));
  }
  for (const { name, line } of lines) {
    const problem = scriptProblem(line);
    findings.push(problem === null ? ok('Script line', `"${name}" runs Hush on "Export G-code file".`) : wrong('Script line', `in "${name}", ${problem.text}`, problem.todo));
  }

  const names = new Set(installedPresets(slicer));
  if (names.size > 0) {
    const loads = new Set(usable.map(({ file }) => file));
    const orphans = hushPresets().filter(({ file }) => names.has(file) && !loads.has(file)).length;
    if (orphans > 0) findings.push(wrong('Hush presets', `${orphans} of ${names.size} build on a preset this slicer does not have, so it leaves them out.`, 'Take them out with "hush slicer remove", then put in the ones made for this slicer: hush slicer install'));
    else findings.push(ok('Hush presets', `${names.size} in the slicer.`));
  }
  return findings;
}

/** Where the macros may be: next to the main configuration, or in the Extended Firmware's own folder. */
async function packOn(base: string, configFile: string): Promise<string | null> {
  const folder = await configFolder(base);
  const main = configFile.startsWith(`${folder.path}/`) ? configFile.slice(folder.path.length + 1) : '';
  return (await readConfig(base, `${main.slice(0, main.lastIndexOf('/') + 1)}${HUSH_CFG}`)) ?? (await readConfig(base, `extended/klipper/${HUSH_CFG}`));
}

function checkClock(status: NightStatus): Finding {
  const now = new Date();
  const mine = ((now.getDay() + 6) % 7) * 1440 + now.getHours() * 60 + now.getMinutes();
  // "Tue 21:43", or without the day as long as the printer does not know it.
  const [time = '', day] = (status.clock ?? '').split(' ').reverse();
  const minute = minuteOf(time);
  const weekday = DAY_NAMES.findIndex((name) => name === day);
  const theirs = minute === null ? null : minute + (weekday < 0 ? 0 : weekday * 1440);
  const again = 'Give the hours once more, which sets the clock: hush night <hours> --printer <address>';
  if (theirs === null) return (status.hours === null ? note : wrong)('Printer clock', 'the printer does not know the time, so night hours cannot start.', 'Connect the printer to the internet once, or give the hours once more with "hush night".');
  const round = weekday < 0 ? 1440 : 10080;
  const apart = Math.abs(((((theirs - mine + round / 2) % round) + round) % round) - round / 2);
  if (apart <= CLOCK_TOLERANCE_MIN) return ok('Printer clock', `${status.clock} for Hush, the same as here.`);
  const here = `${weekday < 0 ? '' : `${DAY_NAMES[Math.floor(mine / 1440)]} `}${clock(now.getTime(), now.getTime(), -now.getTimezoneOffset())}`;
  return (status.hours === null ? note : wrong)('Printer clock', `Hush goes by ${status.clock} on the printer, and it is ${here} here.`, again);
}

async function checkPrinter(address: string): Promise<Finding[]> {
  const found = printerBase(address);
  if (!found.ok) throw new UsageError(found.error);
  const { base } = found;
  const findings: Finding[] = [];
  try {
    const info = await printerInfo(base);
    if (info.state !== 'ready') {
      return [wrong('Printer', `${base} answers, but its firmware is not ready: ${info.stateMessage || info.state}`, 'Look at the printer\'s screen. If nothing is printing, switch it off and on.')];
    }
    findings.push(ok('Printer', `${base} is ready${info.softwareVersion === '' ? '' : ` (firmware ${info.softwareVersion})`}.`));

    const { low } = await leftLimits(base);
    if (low.length > 0) findings.push(note('Limits', `still slowed down by an earlier quiet print or a line in the console: ${lowWords(low)}.`, "Put the printer's own limits back: hush reset --printer <address>"));

    const { writable } = await configFolder(base);
    const status = await nightStatus(base);
    if (!info.macros && !status.installed) {
      findings.push(
        writable
          ? note('Macros', 'Hush is not on the printer.', 'Only needed for nights with nothing to do per file: hush night 22:00-07:00 --printer <address>')
          : note('Macros', 'Hush is not on the printer, and Advanced Mode is off.', 'Quiet files work as they are. For "hush night", turn on Advanced Mode on the touchscreen first (Settings, Maintenance).'),
      );
      return findings;
    }
    const pack = await packOn(base, info.configFile);
    if (pack === null) findings.push(note('Macros', 'they are loaded, but the file is not where Hush puts it, so its version is not known.'));
    else if (samePack(pack, MACRO_PACK)) findings.push(ok('Macros', 'on the printer, in the version of this Hush.'));
    else findings.push(wrong('Macros', 'on the printer in another version than this Hush brings.', 'Give the hours once more to replace them (this restarts the firmware): hush night <hours> --printer <address>'));
    findings.push(
      status.hours === null
        ? note('Night hours', 'none are set on the printer.', 'Set them with: hush night 22:00-07:00 --printer <address>')
        : ok('Night hours', `${scheduleWords(parseSchedule(status.hours))}${status.skipped ? ', switched off for tonight' : ''}.`),
    );
    findings.push(checkClock(status));
    if (!writable) findings.push(note('Advanced Mode', 'it is off, so "hush night" cannot change the hours.', 'Turn it on on the touchscreen (Settings, Maintenance) when you want to.'));
    if (status.vibration === 'uncalibrated') {
      findings.push(note('Vibration', "Snapmaker's Motor Vibration Compensation is not calibrated, so it is off.", 'Run it once on the touchscreen: Settings, Device Calibration.'));
    }
  } catch (error) {
    if (!(error instanceof PrinterError)) throw error;
    findings.push(wrongAs('Printer', error.message, 'Check that the printer is on, that the address is right, and that this computer is on the same network.'));
  }
  return findings;
}

function checkFile(path: string): Finding[] {
  let input;
  try {
    input = openInput(path);
  } catch (error) {
    return [wrongAs('File', reasonFor(error), 'Export the plate from your slicer again.')];
  }
  return input.file.plates.map((plate) => {
    const name = input.file.kind === 'gcode' ? basename(path) : `${basename(path)}, ${plate.name}`;
    try {
      new HushSession(plate.gcode).check(false);
      if (breaksOff(plate.gcode)) return wrongAs('File', `${name}: ${BREAKS_OFF}`, '');
      return isHushed(plate.gcode)
        ? ok('File', `${name} is for the U1 and is already quiet.`)
        : note('File', `${name} is for the U1 and is as the slicer wrote it.`, `Make it quiet with: hush ${commandLine([path]).replace(/^"([^\s"]+)"$/, '$1')}`);
    } catch (error) {
      if (!(error instanceof HushError)) throw error;
      const todo = 'Pick the Snapmaker U1 in the slicer and export again.';
      return error.code === 'not-u1' ? wrong('File', `${name}: ${error.message}`, todo) : wrongAs('File', `${name}: ${error.message}`, todo);
    }
  });
}

/** `hush doctor`: look at everything that usually goes wrong, and say what to do about each. It reads, and changes nothing. */
export async function doctorCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  const findings: Finding[] = [ok('Hush', `${HUSH_VERSION}, ${selfCommand().at(-1)}`)];
  const { finding, settings } = checkSettings();
  findings.push(finding);

  const slicers = findSlicers(args.values.get('folder'));
  if (slicers.length === 0) findings.push(note('Slicer', 'no Snapmaker Orca or OrcaSlicer was found for this account.', 'For a portable copy, name its data folder: hush doctor --folder <folder>'));
  for (const slicer of slicers) findings.push(...checkSlicer(slicer));
  const problem = lastProblem();
  if (problem !== null) {
    const at = clock(problem.at, Date.now(), -new Date().getTimezoneOffset());
    findings.push(wrong('Last export', `at ${at} Hush refused the file the slicer gave it: ${problem.message}`, 'Correct that and export again. This note goes away with the next export that works.'));
  }

  const typed = args.values.get('printer');
  const printers = typed === undefined ? allPrinters(settings) : [{ name: null, address: addressOf(typed, () => settings) }];
  if (args.flags.has('no-printer')) {
    if (args.values.has('printer')) throw new UsageError('Use either --printer or --no-printer, not both.');
  } else if (printers.length === 0) {
    findings.push(note('Printer', 'no address is set, so it was not looked at.', 'Set it once with: hush config printer <address>'));
  } else {
    const looked = await Promise.all(printers.map(({ address }) => checkPrinter(address)));
    // With several, each line says which one it is about.
    findings.push(...printers.flatMap(({ name, address }, i) => (looked[i] as Finding[]).map((one) => (printers.length > 1 ? { ...one, about: `${name ?? address}: ${one.about}` } : one))));
  }
  for (const path of args.positionals) findings.push(...checkFile(path));

  const count = findings.filter(({ verdict }) => verdict === 'wrong').length;
  const code = count > 0 ? EXIT.refused : EXIT.ok;
  if (args.flags.has('json')) {
    process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command: 'doctor', wrong: count, findings }, null, 2)}\n`);
    return code;
  }
  const width = Math.max(...findings.map(({ about }) => about.length));
  const lines = findings.flatMap(({ about, verdict, text, todo }) => [
    `${verdict.padEnd(5)}  ${about.padEnd(width)}  ${text}`,
    ...(todo === undefined ? [] : [`${' '.repeat(width + 9)}${verdict === 'wrong' ? 'Do this: ' : ''}${todo}`]),
  ]);
  lines.push('', count === 0 ? 'Nothing is wrong. Nothing was changed.' : `${count === 1 ? '1 thing is' : `${count} things are`} wrong. Nothing was changed.`);
  process.stdout.write(`${lines.join('\n')}\n`);
  return code;
}
