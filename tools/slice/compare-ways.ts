/**
 * Hush next to the other ways to print quietly, on the two sample prints.
 *
 *   bun tools/slice/compare-ways.ts            slice, plan, write apps/web/src/pages/compare/ways.json
 *   bun tools/slice/compare-ways.ts --measure  only plan what is sliced already
 *
 * Every way is a file the printer could be given, and every file is planned move by move the way the
 * firmware does. Slices go to corpus/ways (git-ignored).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hush, LEVELS, QUIET_ORDER, type QuietLevelId } from '../../packages/core/src/index';
import { MIN_DOCK_SPEED } from '../../packages/core/src/levels';
import { indexGcode, simulate, type PlannedMove } from '../../packages/sim/src/index';

const repo = join(import.meta.dir, '../..').replaceAll('\\', '/');
const out = `${repo}/corpus/ways`;
const PRINTS = { one: 'box-1t-pla', four: 'quad-4t-pla' } as const;

/** The slicer's speeds lowered to Night's, its accelerations left alone: what an owner does who looks for "speed". */
function speedsOnly(): Record<string, unknown> {
  const preset = JSON.parse(readFileSync(`${repo}/presets/snapmaker-orca/night/Hush Night 0.20mm Standard @Snapmaker U1 (0.4 nozzle).json`, 'utf8')) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(preset).filter(([key]) => /_speed(_z)?$/.test(key)));
}

function slice(): void {
  const all = JSON.parse(readFileSync(`${repo}/tools/slice/jobs.json`, 'utf8'));
  const jobs = Object.values(PRINTS).flatMap((print) => {
    const job = { ...all.jobs.find(({ name }: { name: string }) => name === print), export_3mf: false };
    return [
      { ...job, name: `${print}-speeds`, overrides: { ...job.overrides, process: { ...job.overrides?.process, ...speedsOnly() } } },
      ...QUIET_ORDER.map((quiet) => ({ ...job, name: `${print}-${quiet}`, quiet })),
    ];
  });
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/jobs.json`, JSON.stringify({ ...all, jobs }));
  const args = ['run', '--rm', '-v', `${repo}:/work`, 'u1-hush-slice', '--jobs', '/work/corpus/ways/jobs.json', '--out', '/work/corpus/ways'];
  if (spawnSync('docker', args, { stdio: 'inherit' }).status !== 0) throw new Error('A print was not sliced.');
}

/** Lines put in where the first layer starts, as an owner would who changes a running print. */
function atFirstLayer(file: Uint8Array, lines: string): Uint8Array {
  const { byteStart } = indexGcode(file).layers[0]!;
  return Buffer.concat([file.subarray(0, byteStart), Buffer.from(`${lines}\n`), file.subarray(byteStart)]);
}

/** What firmware/hush.cfg holds a running print to: ceilings from the first layer on, over every line that sets a limit. */
function onPrinter(file: Uint8Array, level: QuietLevelId): Uint8Array {
  const { travelSpeed, accel, squareCornerVelocity, zAccel, zVelocity } = LEVELS[level];
  const ceilings = `SET_VELOCITY_LIMIT VELOCITY=${Math.max(travelSpeed!, MIN_DOCK_SPEED)} ACCEL=${accel} SQUARE_CORNER_VELOCITY=${squareCornerVelocity}\nSET_MAX_Z_ACCEL A=${zAccel}\nSET_MAX_Z_VELOCITY V=${zVelocity}`;
  const { byteStart } = indexGcode(file).layers[0]!;
  const print = Buffer.from(file.subarray(byteStart))
    .toString('latin1')
    .replace(/^(SET_VELOCITY_LIMIT .*?\bACCEL=)([\d.]+)( ACCEL_TO_DECEL=)([\d.]+)/gm, (_, set, a, half, b) => `${set}${Math.min(+a, accel!)}${half}${Math.min(+b, accel!)}`)
    .replace(/^(M204 S)([\d.]+)/gm, (_, set, a) => `${set}${Math.min(+a, accel!)}`);
  return Buffer.concat([file.subarray(0, byteStart), Buffer.from(`${ceilings}\n`), Buffer.from(print, 'latin1')]);
}

export interface Planned {
  /** Seconds for the whole print, heating included. */
  time: number;
  /** Starts and stops that change the head's speed by more than 100 mm/s at more than 5,000 mm/s². */
  jolts: number;
  /** Fastest move and hardest start or stop of the lines in the file, mm/s and mm/s². */
  speed: number;
  accel: number;
  /** Hardest start or stop of the bed, mm/s². */
  bed: number;
  /** Fastest move of a tool change, mm/s, or 0 without one. */
  dock: number;
}

function plan(file: Uint8Array): Planned {
  let speed = 0;
  let accel = 0;
  let bed = 0;
  let dock = 0;
  const { total } = simulate(file, {
    onMove({ origin, layer, distance, delta: [x, y, z], cruiseV, accel: a, accelT, decelT }: PlannedMove) {
      const xy = Math.hypot(x, y) / distance;
      if (origin === 'tool-change') dock = Math.max(dock, cruiseV * xy);
      if (origin !== 'file' || layer < 0 || !(distance > 0)) return;
      speed = Math.max(speed, cruiseV * xy);
      if (accelT + decelT > 0) {
        accel = Math.max(accel, a * xy);
        bed = Math.max(bed, (a * Math.abs(z)) / distance);
      }
    },
  });
  const whole = (value: number): number => Math.round(value);
  return { time: whole(total.time), jolts: total.hardStarts, speed: whole(speed), accel: whole(accel), bed: whole(bed), dock: whole(dock) };
}

if (!process.argv.includes('--measure')) slice();

const SLIDER = [90, 80, 70, 60, 50, 40, 30];
const ways = Object.fromEntries(
  Object.entries(PRINTS).map(([id, print]) => {
    const sliced = readFileSync(`${repo}/fixtures/corpus/${print}.gcode`);
    const made = (name: string): Planned => plan(readFileSync(`${out}/${print}-${name}.gcode`));
    const levels = (way: (level: QuietLevelId) => Planned) => Object.fromEntries(QUIET_ORDER.map((level) => [level, way(level)]));
    return [
      id,
      {
        stock: plan(sliced),
        slider: Object.fromEntries(SLIDER.map((percent) => [percent, plan(atFirstLayer(sliced, `M220 S${percent}`))])),
        speeds: made('speeds'),
        preset: levels(made),
        printer: levels((level) => plan(onPrinter(sliced, level))),
        file: levels((level) => plan(hush(sliced, { level }).output)),
      },
    ];
  }),
);
mkdirSync(`${repo}/apps/web/src/pages/compare`, { recursive: true });
writeFileSync(`${repo}/apps/web/src/pages/compare/ways.json`, `${JSON.stringify(ways, null, 1)}\n`);
for (const [id, print] of Object.entries(ways)) {
  const { stock } = print;
  const row = (name: string, p: Planned): string => `${id} ${name.padEnd(16)} time +${((p.time / stock.time - 1) * 100).toFixed(1)} %  jolts ${p.jolts} (${((100 * p.jolts) / stock.jolts).toFixed(1)} %)  speed ${p.speed}  accel ${p.accel}  bed ${p.bed}  dock ${p.dock}`;
  console.log(row('stock', stock));
  for (const [percent, p] of Object.entries(print.slider)) console.log(row(`slider ${percent}`, p));
  console.log(row('speeds only', print.speeds));
  for (const way of ['preset', 'printer', 'file'] as const) for (const [level, p] of Object.entries(print[way])) console.log(row(`${way} ${level}`, p));
}
