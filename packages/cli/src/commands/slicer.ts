import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from '../args.js';
import type { ParsedArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { HOW_OPTIONS, jobFrom } from '../job.js';
import { parseLevel } from '../limits.js';
import { findSlicers, hushPresets, installedPresets } from '../orca.js';
import type { Slicer } from '../orca.js';
import { commandLine, powershellLine, selfCommand } from '../self.js';
import { settingsPath } from '../settings.js';
import { sendAddress } from './quiet.js';

export const SPEC = { flags: [...HOW_OPTIONS.flags, 'to-printer', 'yes'], values: [...HOW_OPTIONS.values, 'send', 'folder'] } as const;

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
  if (process.stdin.isTTY !== true || process.stdout.isTTY !== true) throw new UsageError(`${question} Nobody is here to answer. Add --yes to go ahead.`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await terminal.question(`${question} [y/N] `)).trim());
  } finally {
    terminal.close();
  }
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
  const all = hushPresets(level === undefined ? undefined : parseLevel(level, '--level'));
  const usable = all.filter((preset) => slicer.stock.has(preset.parent));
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
    ...(usable.length < all.length ? [`${all.length - usable.length} were left out: this slicer does not have the presets they build on.`] : []),
    ...(backup === null ? [] : [`Your process presets as they were: ${backup}`]),
    `Close ${slicer.program} and open it again. Then pick one under Process, for example "${usable.find(({ file }) => file.includes('0.20mm Standard'))?.file.replace(/\.json$/, '') ?? usable[0]?.file.replace(/\.json$/, '')}".`,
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

export async function slicerCommand(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, SPEC);
  const [word, ...more] = args.positionals;
  if (more.length > 0 || (word !== undefined && word !== 'install' && word !== 'remove')) {
    throw new UsageError('Use hush slicer, hush slicer install or hush slicer remove.');
  }
  if (word !== undefined) {
    const other = [...args.values.keys(), ...args.flags].find((name) => !['folder', 'yes', ...(word === 'install' ? ['level'] : [])].includes(name));
    if (other !== undefined) throw new UsageError(`--${other} does not go with hush slicer ${word}.`);
  } else if (args.flags.has('yes')) {
    throw new UsageError('--yes goes with hush slicer install and hush slicer remove.');
  }
  const lines = word === 'install' ? await install(args) : word === 'remove' ? await remove(args) : show(args);
  process.stdout.write(`${lines.join('\n')}\n`);
  return EXIT.ok;
}
