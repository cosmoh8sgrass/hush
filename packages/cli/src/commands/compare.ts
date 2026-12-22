import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { HUSH_VERSION, isHushed, unhush } from '@u1-hush/core';
import type { Plate } from '@u1-hush/core';
import { parseArgs } from '../args.js';
import { EXIT, RefusedError, UsageError } from '../errors.js';
import { choosePlates, openInput, plateNumber, quietPath } from '../files.js';
import type { Opened } from '../files.js';
import { duration, percent, table, whole } from '../format.js';
import { HARD_ACCEL, HARD_STEP, profileOf } from '../profile.js';
import type { Profile } from '../profile.js';
import { progressLine } from '../progress.js';

export const SPEC = { flags: ['json'], values: ['plate', 'speeds'] } as const;

const SPEEDS = [100, 200, 300];

interface Side {
  label: string;
  gcode: Uint8Array;
}

function onePlate(input: Opened, plate: string | undefined): Plate {
  const chosen = input.file.kind === 'gcode' ? input.file.plates : choosePlates(input.file, plate);
  if (chosen.length !== 1) {
    throw new UsageError(`${input.file.fileName} has plates ${chosen.map((p) => plateNumber(p)).join(', ')}. Say which one to compare with --plate N.`);
  }
  return chosen[0] as Plate;
}

/** Two files as named. One file alone is compared with what Hush made of it, or with what it was made from. */
function sidesOf(paths: readonly string[], plate: string | undefined): [Side, Side] {
  const inputs = paths.map((path) => openInput(path));
  if (plate !== undefined && inputs.every((input) => input.file.kind === 'gcode')) {
    throw new UsageError('--plate is for .gcode.3mf files with several plates.');
  }
  const [first, second] = inputs as [Opened, Opened | undefined];
  const side = (input: Opened): Side => ({ label: basename(input.path), gcode: onePlate(input, plate).gcode });
  if (second !== undefined) return [side(first), side(second)];

  const { gcode } = onePlate(first, plate);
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

type Row = [label: string, value: (p: Profile) => number, text: (value: number) => string];

/** "+6 min (+25 %)", "-3,412 (-98 %)", or "same". */
function difference([, value, text]: Row, a: Profile, b: Profile): string {
  const before = value(a);
  const after = value(b);
  if (text(before) === text(after)) return 'same';
  const sign = after > before ? '+' : '-';
  const change = `${sign}${text(Math.abs(after - before))}`;
  // A share of a share says nothing, and neither does "+2,979 %" of a few seconds.
  if (text === share) return `${change.replace(' %', '')} points`;
  const part = (100 * Math.abs(after - before)) / before;
  if (part > 999) return change;
  // "-100 %" is kept for what is gone altogether.
  return `${change} (${sign}${part > 99 && part < 100 ? `${Math.min(99.9, part).toFixed(1)} %` : percent(part)})`;
}

const speed = (value: number): string => (value === 0 ? 'none' : `${whole(value)} mm/s`);
const accel = (value: number): string => (value === 0 ? 'none' : `${whole(value)} mm/s²`);
const time = (value: number): string => (value === 0 ? 'none' : duration(value));
const share = (value: number): string => `${Math.round(value * 100)} %`;

function rowsFor(speeds: readonly number[]): Row[] {
  return [
    ['Time', (p) => p.time, time],
    ['  printing', (p) => p.printTime, time],
    ['  travelling', (p) => p.travelTime, time],
    ['  tool changes', (p) => p.toolChangeTime, time],
    ['  waiting', (p) => p.waitTime, time],
    ['Layers', (p) => p.layers, whole],
    ['Tool changes', (p) => p.toolChanges, whole],
    ['Top speed, printing', (p) => p.topPrint, speed],
    ['Top speed, travelling', (p) => p.topTravel, speed],
    ["  printer's own moves", (p) => p.topFirmware, speed],
    ['Highest acceleration', (p) => p.topAccel, accel],
    ["  printer's own moves", (p) => p.topFirmwareAccel, accel],
    ['Highest Z acceleration', (p) => p.topZAccel, accel],
    ['Hard starts and stops', (p) => p.hardStarts, whole],
    ...speeds.map((limit): Row => [`Time above ${whole(limit)} mm/s`, (p) => p.above.find((one) => one.speed === limit)?.seconds ?? 0, time]),
    ['Part fan, on average', (p) => p.partFan, share],
    ['Auxiliary fan, on average', (p) => p.auxFan, share],
  ];
}

export function compareCommand(argv: readonly string[]): number {
  const args = parseArgs(argv, SPEC);
  if (args.positionals.length < 1 || args.positionals.length > 2) throw new UsageError('hush compare takes two files, or one file and finds the other: hush compare <file> [<file>]');
  const speeds = speedsFrom(args.values.get('speeds'));
  const sides = sidesOf(args.positionals, args.values.get('plate'));
  const json = args.flags.has('json');
  const progress = progressLine(!json);
  const profiles = sides.map((side, i) => profileOf(side.gcode, speeds, (fraction) => progress.update((i + fraction) / 2, 'Reading both files'))) as [Profile, Profile];
  progress.clear();

  if (json) {
    const files = sides.map((side, i) => ({ label: side.label, hushed: isHushed(side.gcode), ...profiles[i] }));
    process.stdout.write(`${JSON.stringify({ hush: HUSH_VERSION, command: 'compare', hardAccel: HARD_ACCEL, hardStep: HARD_STEP, files }, null, 2)}\n`);
    return EXIT.ok;
  }
  const [a, b] = profiles;
  const rows = [
    ['', sides[0].label, sides[1].label, 'Difference'],
    ...rowsFor(speeds)
      .filter(([, value]) => value(a) !== 0 || value(b) !== 0)
      .map((row) => [row[0], row[2](row[1](a)), row[2](row[1](b)), difference(row, a, b)]),
  ];
  const lines = table(rows, [1, 2, 3]);
  lines.push('');
  if (a.layers !== b.layers) lines.push('The two have a different number of layers, so this is not the same print sliced two ways.');
  sides.forEach((side, i) => {
    if (profiles[i]?.isU1 === false) lines.push(`${side.label} was not sliced for a Snapmaker U1. Its numbers are what a U1 would make of it.`);
  });
  lines.push(`A hard start or stop changes the speed by ${HARD_STEP} mm/s or more at above ${whole(HARD_ACCEL)} mm/s². Speeds and starts are of the layers and the end of the print;`);
  lines.push("the start routine is in the time only. All of it is predicted with a model of the firmware's motion planner; it is not a measurement of noise.");
  process.stdout.write(`${lines.join('\n')}\n`);
  return EXIT.ok;
}
