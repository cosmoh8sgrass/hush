import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { calmerPrint, comparedNotes, comparedRows, HUSH_VERSION, isHushed, JOLT_NOTE, profileOf, unhush } from '@u1-hush/core';
import type { Profile } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { onePlate, openInput, quietPath } from '../files.js';
import type { Opened } from '../files.js';
import { table } from '../format.js';
import { progressLine } from '../progress.js';
import { printOut } from '../terminal.js';

export const SPEC = { flags: ['json'], values: ['plate', 'speeds'] } as const;

const SPEEDS = [100, 200, 300];

interface Side {
  label: string;
  gcode: Uint8Array;
}

/** Two files as named. One file alone is compared with what Hush made of it, or with what it was made from. */
function sidesOf(paths: readonly string[], plate: string | undefined): [Side, Side] {
  const inputs = paths.map((path) => openInput(path));
  if (plate !== undefined && inputs.every((input) => input.file.kind === 'gcode')) {
    throw new UsageError('--plate is for .gcode.3mf files with several plates.');
  }
  const [first, second] = inputs as [Opened, Opened | undefined];
  // The plate number is for the packages among them.
  const gcodeOf = ({ file }: Opened): Uint8Array => onePlate(file, file.kind === 'gcode' ? undefined : plate, 'compare').gcode;
  const alike = second !== undefined && basename(first.path) === basename(second.path);
  const side = (input: Opened): Side => ({ label: alike ? input.path : basename(input.path), gcode: gcodeOf(input) });
  if (second !== undefined) return [side(first), side(second)];

  const gcode = gcodeOf(first);
  if (isHushed(gcode)) {
    try {
      return [{ label: 'As sliced', gcode: unhush(gcode) }, { label: 'With Hush', gcode }];
    } catch (error) {
      throw new RefusedError(error instanceof Error ? error.message : String(error));
    }
  }
  const twin = quietPath(first.path, first.file.kind);
  if (!existsSync(twin)) {
    throw new UsageError(`${basename(first.path)} is as the slicer wrote it, and there is no ${basename(twin)} next to it. Name a second file, or make the quiet one first: hush ${first.path}`);
  }
  return [side(first), side(openInput(twin))];
}

function speedsFrom(text: string | undefined): number[] {
  if (text === undefined) return SPEEDS;
  const speeds = text.split(',').map((part) => Number(part.trim()));
  if (text.trim() === '' || speeds.some((speed) => !Number.isFinite(speed) || speed <= 0 || speed > 1000)) {
    throw new UsageError(`--speeds "${text}" is not a list of speeds in mm/s. Use for example --speeds "150,250".`);
  }
  return [...new Set(speeds)].sort((a, b) => a - b);
}

export function compareCommand(argv: readonly string[]): number {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length < 1 || args.positionals.length > 2) throw new UsageError('hush compare takes two files, or one file and finds the other: hush compare <file> [<file>]');
  const speeds = speedsFrom(args.values.get('speeds'));
  const sides = sidesOf(args.positionals, args.values.get('plate'));
  const json = args.flags.has('json');
  const progress = progressLine(!json);
  const profiles = sides.map((side, i) => profileOf(side.gcode, speeds, { onProgress: (fraction) => progress.update((i + fraction) / 2, 'Reading both files') })) as [Profile, Profile];
  progress.clear();
  const names = [sides[0].label, sides[1].label] as const;
  const calmer = calmerPrint(names, profiles);

  if (json) {
    const files = sides.map((side, i) => ({ label: side.label, hushed: isHushed(side.gcode), ...profiles[i] }));
    printOut(`${JSON.stringify({ hush: HUSH_VERSION, command: 'compare', files, calmer }, null, 2)}\n`);
    return EXIT.ok;
  }
  const rows = [
    ['', ...names, 'Difference'],
    ...comparedRows(profiles).map(({ label, part, texts, difference }) => [part ? `  ${label}` : label, ...texts, difference]),
  ];
  const lines = table(rows, [1, 2, 3]);
  lines.push('');
  if (calmer !== null) lines.push(calmer.words);
  lines.push(...comparedNotes(names, profiles));
  lines.push(JOLT_NOTE);
  lines.push("Speeds are of the layers and the end of the print; the start routine is in the time only. All of it is predicted with a model of the firmware's motion planner; it is not a measurement of noise.");
  printOut(`${lines.join('\n')}\n`);
  return EXIT.ok;
}
