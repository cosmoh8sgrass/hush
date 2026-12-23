import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from '../args.js';
import { canAsk, confirm } from '../ask.js';
import type { ParsedArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { onePlate, openInput } from '../files.js';
import { HOW_OPTIONS, jobFrom, quiet } from '../job.js';
import type { PlateOutcome } from '../job.js';
import { LIMIT_OPTIONS, parseLevel } from '../limits.js';
import { findSlicers, installedPresets } from '../orca.js';
import type { Slicer } from '../orca.js';
import { commandLine, powershellLine, selfCommand } from '../self.js';
import { settingsPath } from '../settings.js';
import { sendAddress } from './quiet.js';
import { printOut } from '../terminal.js';

export const SPEC = { flags: [...HOW_OPTIONS.flags, 'to-printer', 'yes', 'install'], values: [...HOW_OPTIONS.values, 'send', 'folder', 'plate', 'output'], short: { o: 'output' } } as const;

/** The line for the slicer's script field, with the owner's options in it. */
function scriptLine(args: ParsedArgs): string[] {
  // Checked as an export would check them, so that a mistake shows here and not as a failed export.
  jobFrom(args, Date.now());
  sendAddress(args.values.get('send'), args.flags.has('to-printer'));
  const flags = [...args.flags].map((name) => `--${name}`);
  const values = [...args.values].flatMap(([name, value]) => (name === 'folder' ? [] : [`--${name}`, value]));
  return [...selfCommand(), '--in-place', ...values, ...flags];
}

function show(args: ParsedArgs): string[] {
  const words = scriptLine(args);
  const lines = [
    'For the slicer: Process settings, Others, Post-processing Scripts. Add this line:',
    `  ${commandLine(words)}`,
    '',
    'The slicer then runs Hush on "Export G-code file". It does not on "Print", and not on an exported .gcode.3mf:',
    'for those use "hush watch <folder>", or hush <file>. Quiet hours count from the moment of the export.',
    '',
    'To try it here on a copy of a print:',
    ...(process.platform === 'win32'
      ? [`  PowerShell  ${powershellLine([...words, 'copy.gcode'])}`, `  cmd         ${commandLine([...words, 'copy.gcode'])}`]
      : [`  ${commandLine([...words, 'copy.gcode'])}`]),
    '',
  ];
  const slicers = findSlicers(args.values.get('folder'));
  if (slicers.length === 0) lines.push('No Snapmaker Orca or OrcaSlicer was found for this account. If you have a portable copy, name its data folder with --folder.');
  for (const slicer of slicers) {
    const there = installedPresets(slicer).length;
    lines.push(`${slicer.program}: ${slicer.data}`);
    lines.push(`  Your process presets: ${slicer.processes}`);
    lines.push(there === 0 ? '  Hush presets: none. "hush slicer install" puts them there.' : `  Hush presets: ${there}. "hush slicer remove" takes them out.`);
  }
  return lines;
}

/** Asks on a terminal. Without one there is nobody to ask, so `--yes` has to say it. */
async function agreed(question: string, args: ParsedArgs): Promise<boolean> {
  if (args.flags.has('yes')) return true;
  if (!canAsk()) throw new UsageError(`${question} Nobody is here to answer. Add --yes to go ahead.`);
  return confirm(question);
}

/** A copy of all of the owner's process presets, kept with Hush's settings and not where the slicer looks. Null when there are none. */
function backUp(slicer: Slicer): string | null {
  if (!existsSync(slicer.processes) || readdirSync(slicer.processes).length === 0) return null;
  const now = new Date();
  const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '');
  const first = join(dirname(settingsPath()), 'backups', `${slicer.program.toLowerCase().replaceAll(' ', '-')}-${stamp}`);
  // Two changes in one second each keep a copy.
  let folder = first;
  for (let n = 2; existsSync(folder); n++) folder = `${first}-${n}`;
  try {
    cpSync(slicer.processes, folder, { recursive: true, errorOnExist: true, force: false });
  } catch (error) {
    throw new RefusedError(`Your presets could not be copied to ${folder}, so nothing was changed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return folder;
}

function theSlicer(args: ParsedArgs): Slicer {
  const slicer = findSlicers(args.values.get('folder'))[0];
  if (slicer === undefined) throw new RefusedError('No Snapmaker Orca or OrcaSlicer was found for this account. Name its data folder with --folder; Help, Show Configuration Folder in the slicer opens it.');
  return slicer;
}

async function install(args: ParsedArgs): Promise<string[]> {
  const slicer = theSlicer(args);
  const level = args.values.get('level');
  const { usable, without } = slicer.presets(level === undefined ? undefined : parseLevel(level, '--level'));
  if (usable.length === 0) {
    throw new RefusedError(`${slicer.program} has no process presets for the Snapmaker U1 that Hush's could build on (${slicer.data}). Open the slicer, add the U1 as a printer, close it, and try again.`);
  }
  const changed = usable.filter(({ file, text }) => {
    const path = join(slicer.processes, file);
    return !existsSync(path) || readFileSync(path, 'utf8') !== text;
  });
  if (changed.length === 0) return [`All ${usable.length} Hush presets are in ${slicer.program} already, in this version.`];
  if (!(await agreed(`Put ${changed.length} Hush presets into ${slicer.processes}?`, args))) return ['Nothing was changed.'];
  const backup = backUp(slicer);
  try {
    mkdirSync(slicer.processes, { recursive: true });
    for (const { file, text } of changed) writeFileSync(join(slicer.processes, file), text);
  } catch (error) {
    throw new RefusedError(`The presets could not be written to ${slicer.processes}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return [
    `Put ${changed.length} Hush presets into ${slicer.program}.`,
    ...(without > 0 ? [`${without} were left out: this slicer does not have the presets they build on.`] : []),
    ...(backup === null ? [] : [`Your process presets as they were: ${backup}`]),
    `Close ${slicer.program} and open it again. Then pick one under Process, for example "${usable.find(({ file }) => /0\.20(mm)? Standard/.test(file))?.file.replace(/\.json$/, '') ?? usable[0]?.file.replace(/\.json$/, '')}".`,
    'To take them out again: hush slicer remove',
  ];
}

async function remove(args: ParsedArgs): Promise<string[]> {
  const slicer = theSlicer(args);
  const names = installedPresets(slicer);
  if (names.length === 0) return [`There are no Hush presets in ${slicer.program}.`];
  if (!(await agreed(`Take ${names.length} Hush presets out of ${slicer.processes}?`, args))) return ['Nothing was changed.'];
  const backup = backUp(slicer);
  for (const name of names) {
    rmSync(join(slicer.processes, name));
    // The slicer's own note about a preset, which it leaves next to one it has saved.
    rmSync(join(slicer.processes, name.replace(/\.json$/, '.info')), { force: true });
  }
  return [`Took ${names.length} Hush presets out of ${slicer.program}. Your other presets were not touched.`, `A copy of all of them as they were: ${backup}`, `Close ${slicer.program} and open it again.`];
}

/** The owner's own profile, read from a file it sliced, with the settings that jolt less and, when a level is asked for, its limits on top. */
async function preset(args: ParsedArgs, path: string): Promise<string[]> {
  if (args.values.has('avoid')) throw new UsageError('A slicer has no setting that keeps out of a range of speeds, so --avoid works on files only.');
  const limited = args.values.has('level') || Object.keys(LIMIT_OPTIONS).some((name) => args.values.has(name));
  const input = openInput(path);
  const plate = onePlate(input.file, args.values.get('plate'), 'take the profile of');
  // Quiet hours and the like are of one print, so the owner's settings stay out of it.
  const job = jobFrom({ ...args, flags: new Set([...args.flags, 'no-settings']) }, Date.now());
  const outcome = quiet({ ...input, file: { ...input.file, plates: [plate] } }, undefined, job, true).outcomes[0] as PlateOutcome;
  const { advised, quiet: quieter } = outcome.presets;
  const made = limited ? quieter : advised;
  const inPreset = outcome.advice.filter(({ preset: kind }) => kind === 'process');
  const byHand = outcome.advice.filter(({ preset: kind }) => kind === 'printer').flatMap(({ where, setting, value, why }) => [`One more, by hand, for a quieter bed. ${where}: ${setting}, ${value}. ${why}`]);
  if (made === null) {
    if (inPreset.length === 0 && !limited) throw new RefusedError(`${basename(path)} was sliced with the settings that jolt least already. "--level night" makes a preset with that level's limits.`);
    throw new RefusedError(`${basename(path)} does not say which profile it was sliced with, so there is none to change.`);
  }
  const file = `${made.name.replace(/[<>:"/\\|?*]/g, '-')}.json`;
  const use = [
    `It is your profile${advised === null ? '' : ' with the settings that jolt less'}${limited ? `${advised === null ? ' with' : ', and'} the limits on top` : ''}:`,
    ...inPreset.map(({ where, setting, value }) => `  ${where}: ${setting}, ${value}`),
  ];
  if (!args.flags.has('install')) {
    const target = resolve(args.values.get('output') ?? '.', file);
    try {
      writeFileSync(target, made.json);
    } catch (error) {
      throw new RefusedError(`${target} cannot be written: ${error instanceof Error ? error.message : String(error)}`);
    }
    return [`Wrote ${target}`, ...use, 'In the slicer: File, Import, Import Configs. Or let Hush put it there: the same command with --install.', ...byHand];
  }
  const slicer = theSlicer(args);
  const there = join(slicer.processes, file);
  if (existsSync(there) && readFileSync(there, 'utf8') === made.json) return [`"${made.name}" is in ${slicer.program} already.`];
  if (!(await agreed(`Put "${made.name}" into ${slicer.processes}?`, args))) return ['Nothing was changed.'];
  const backup = backUp(slicer);
  mkdirSync(slicer.processes, { recursive: true });
  writeFileSync(there, made.json);
  return [`Put "${made.name}" into ${slicer.program}.`, ...use, ...(backup === null ? [] : [`Your process presets as they were: ${backup}`]), `Close ${slicer.program} and open it again. Then pick it under Process.`, ...byHand];
}

export async function slicerCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  const [word, ...more] = args.positionals;
  if (word === 'preset') {
    const [path, ...rest] = more;
    if (path === undefined || rest.length > 0) throw new UsageError('hush slicer preset takes one print: hush slicer preset <file> [--level night]');
    for (const name of ['send', 'quiet-hours', 'start', 'wait-until', 'finish-by', 'add-at-most']) if (args.values.has(name)) throw new UsageError(`--${name} does not go with hush slicer preset.`);
    if (args.flags.has('install') && args.values.has('output')) throw new UsageError('Use either --install or --output, not both.');
    printOut(`${(await preset(args, path)).join('\n')}\n`);
    return EXIT.ok;
  }
  if (more.length > 0 || (word !== undefined && word !== 'install' && word !== 'remove')) {
    throw new UsageError('Use hush slicer, hush slicer install, hush slicer remove or hush slicer preset <file>.');
  }
  for (const name of ['plate', 'output']) if (args.values.has(name)) throw new UsageError(`--${name} goes with hush slicer preset.`);
  if (args.flags.has('install')) throw new UsageError('--install goes with hush slicer preset. For the presets of Hush: hush slicer install');
  if (word !== undefined) {
    const other = [...args.values.keys(), ...args.flags].find((name) => !['folder', 'yes', ...(word === 'install' ? ['level'] : [])].includes(name));
    if (other !== undefined) throw new UsageError(`--${other} does not go with hush slicer ${word}.`);
  } else if (args.flags.has('yes')) {
    throw new UsageError('--yes goes with hush slicer install and hush slicer remove.');
  }
  const lines = word === 'install' ? await install(args) : word === 'remove' ? await remove(args) : show(args);
  printOut(`${lines.join('\n')}\n`);
  return EXIT.ok;
}
