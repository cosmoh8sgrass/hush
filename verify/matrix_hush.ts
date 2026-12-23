/**
 * The Hush side of verify/matrix.py: run Hush on one print file in every way the matrix
 * checks, and write what it did. The firmware side lives in matrix.py.
 *
 *   bun verify/matrix_hush.ts <file.gcode | file.gcode.3mf> <out dir>
 *   bun verify/matrix_hush.ts --unhush <file.gcode> <original.gcode>
 *
 * For each level (evening, night, silent) and plan (whole print, quiet hours over the middle
 * of the print, A/B test, every option together) it writes <out dir>/<level>-<plan>/ with the
 * saved file and hush.json: the plan per plate, the caps it was given, the edit counts, and
 * whether `unhush` gives back the input byte for byte.
 *
 * It calls `@u1-hush/core` through its source, because verify/ is not a workspace package.
 * The first three plans pass only `level`, `quietHours`, `startAt`, `abTest`, `marginMinutes` and
 * `utcOffsetMinutes`, so changes to the other options do not touch them.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { LEVELS, hush, openPrintFile, ownLimits, readHushHeader, savePrintFile, unhush } from '../packages/core/src/index.ts';
import type { HushOptions } from '../packages/core/src/index.ts';
import { simulate } from '../packages/sim/src/index.ts';

type Level = 'evening' | 'night' | 'silent';
const LEVEL_IDS: Level[] = ['evening', 'night', 'silent'];
const PLANS = ['whole', 'hours', 'ab', 'every'] as const;
type PlanId = (typeof PLANS)[number];

// A fixed start in UTC with a zero offset, so the plan and the bytes written are the same on
// every machine whatever its time zone.
const START_AT = Date.UTC(2026, 11, 21, 22, 0, 0);
// The default 10-minute margin widens a window by 20 minutes, which covers the whole of a
// 20-minute fixture. The quiet-hours runs exist to put normal layers on both sides of a quiet
// stretch, so they ask for no margin.
const MARGIN_MINUTES = 0;

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// `--unhush <file> <original>` exists for matrix.py --prove-checks, which edits an output by
// hand and needs the same verdict the matrix gives Hush's own output.
if (process.argv[2] === '--unhush') {
  const [edited, original] = process.argv.slice(3);
  if (!edited || !original) {
    console.error('usage: bun verify/matrix_hush.ts --unhush <file.gcode> <original.gcode>');
    process.exit(64);
  }
  try {
    const restored = unhush(new Uint8Array(readFileSync(edited)));
    console.log(sameBytes(restored, new Uint8Array(readFileSync(original))) ? 'identical' : 'different');
  } catch (e) {
    console.log(`unhush threw: ${(e as Error).message}`);
  }
  process.exit(0);
}

const [input, outDir] = process.argv.slice(2);
if (!input || !outDir) {
  console.error('usage: bun verify/matrix_hush.ts <file.gcode | file.gcode.3mf> <out dir>');
  process.exit(64);
}

const source = new Uint8Array(readFileSync(input));
const fileName = basename(input);
const file = openPrintFile(source, fileName);
const extension = file.kind === 'gcode3mf' ? '.gcode.3mf' : '.gcode';

function clock(ms: number): string {
  const d = new Date(ms);
  const two = (n: number): string => (n < 10 ? `0${n}` : String(n));
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

/**
 * A window over the middle of the print as sliced: from 40 % to 55 % of the time spent in
 * layers unless told otherwise, on whole minutes, and never before the second layer: the first
 * one of a print with few large layers can take a quarter of its time. The quiet layers advance the clock more slowly, so the stretch
 * ends a little earlier in layers than in time; the check in matrix.py says whether normal
 * layers are left on both sides.
 */
function middleWindow(gcode: Uint8Array, begin = 0.4, finish = 0.55): { start: string; end: string } {
  const sim = simulate(gcode);
  const layers = sim.layers;
  if (layers.length < 3) throw new Error(`${fileName}: ${layers.length} layers, too few for a quiet stretch in the middle`);
  const first = (layers[0] as (typeof layers)[number]).startTime;
  const second = (layers[1] as (typeof layers)[number]).startTime;
  const last = layers[layers.length - 1] as (typeof layers)[number];
  const span = last.startTime + last.stats.time - first;
  const minute = 60_000;
  const from = Math.ceil((START_AT + Math.max(first + begin * span, second) * 1000) / minute) * minute;
  let to = Math.floor((START_AT + (first + finish * span) * 1000) / minute) * minute;
  if (to <= from) to = from + minute;
  return { start: clock(from), end: clock(to) };
}

const windows =new Map(file.plates.map((p) => [p.name, middleWindow(p.gcode)]));

/**
 * Everything an owner can ask for, in one file: own limits with speeds to avoid, a second window
 * with another level right after the first, the light off, the two extra fans as sliced, the outer
 * walls the other way than usual, and at `silent` half the time the plan would add.
 */
function everyOption(level: Level, gcode: Uint8Array): HushOptions {
  const { travelSpeed, printSpeed } = LEVELS[level] as { travelSpeed: number; printSpeed: number };
  // One band inside the print limit and one around the travel limit, so both kinds of move meet one.
  const avoidSpeeds = [
    { from: Math.round(printSpeed * 0.6), to: Math.round(printSpeed * 0.9) },
    { from: Math.round(travelSpeed * 0.85), to: Math.round(travelSpeed * 1.3) },
  ];
  // Most of the print, so that each of the two levels gets many layers.
  const { start, end } = middleWindow(gcode, 0.15, 0.7);
  const minutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const length = (minutes(end) - minutes(start) + 1440) % 1440;
  const middle = clock(Date.UTC(2026, 0, 1, 0, minutes(start) + Math.ceil(length / 2)));
  const other = { evening: 'night', night: 'silent', silent: 'evening' } as const;
  const options: HushOptions = {
    level: ownLimits(level, { avoidSpeeds }),
    startAt: START_AT,
    utcOffsetMinutes: 0,
    marginMinutes: MARGIN_MINUTES,
    quietHours: length < 2 ? [{ start, end }] : [{ start, end: middle }, { start: middle, end, level: other[level] }],
    lightOff: true,
    limitAuxFan: false,
    limitCoverFan: false,
    protectSurface: level === 'night',
  };
  if (level !== 'silent') return options;
  const { before, after } = hush(gcode, options).report;
  return { ...options, addAtMost: (after.time - before.time) / 2 };
}

function optionsFor(level: Level, plan: PlanId, plateName: string, gcode: Uint8Array): HushOptions {
  if (plan === 'every') return everyOption(level, gcode);
  const base = { level, startAt: START_AT, utcOffsetMinutes: 0 };
  if (plan === 'whole') return base;
  if (plan === 'ab') return { ...base, abTest: true };
  return { ...base, quietHours: [windows.get(plateName) as { start: string; end: string }], marginMinutes: MARGIN_MINUTES };
}

const runs: unknown[] = [];
for (const level of LEVEL_IDS) {
  for (const plan of PLANS) {
    const id = `${level}-${plan}`;
    const dir = join(outDir, id);
    mkdirSync(dir, { recursive: true });
    const replaced = new Map<string, Uint8Array>();
    const predicted = new Map<string, number>();
    const plates: unknown[] = [];
    let error: string | null = null;
    try {
      for (const plate of file.plates) {
        const options = optionsFor(level, plan, plate.name, plate.gcode);
        const result = hush(plate.gcode, options);
        const report = result.report;
        replaced.set(plate.name, result.output);
        predicted.set(plate.name, report.after.time);
        let restored: string;
        try {
          restored = sameBytes(unhush(result.output), plate.gcode) ? 'identical' : 'different';
        } catch (e) {
          restored = `unhush threw: ${(e as Error).message}`;
        }
        plates.push({
          plate: plate.name,
          options,
          quiet: report.layers.map((l) => l.level !== 'normal'),
          levels: report.layers.map((l) => l.level),
          policy: report.policy,
          policies: report.policies,
          protectSurface: report.protectSurface,
          edits: report.edits,
          warnings: report.warnings,
          budget: report.budget,
          abBlocks: report.abBlocks,
          predicted: { before: report.before.time, after: report.after.time },
          header: readHushHeader(result.output)?.lines ?? null,
          unhush: restored,
          outputBytes: result.output.length,
          changed: !sameBytes(result.output, plate.gcode),
        });
      }
    } catch (e) {
      error = `${(e as Error).name}: ${(e as Error).message}`;
    }
    const outputName = `output${extension}`;
    if (error === null) {
      const saved = savePrintFile(source, file, replaced, { predictedSeconds: predicted });
      writeFileSync(join(dir, outputName), saved);
      // Read back through the same code a user's file goes through, so a container the
      // engine cannot open again fails here.
      const reopened = openPrintFile(saved, fileName);
      for (const p of plates as Array<{ plate: string; reopened?: string }>) {
        const back = reopened.plates.find((q) => q.name === p.plate);
        p.reopened = back && sameBytes(back.gcode, replaced.get(p.plate) as Uint8Array) ? 'identical' : 'different';
      }
    }
    const record = { id, level, plan, input: fileName, kind: file.kind, output: error === null ? outputName : null, error, plates };
    writeFileSync(join(dir, 'hush.json'), JSON.stringify(record, null, 2) + '\n');
    runs.push({ id, error });
    console.log(`${fileName} ${id}: ${error ?? 'written'}`);
  }
}

writeFileSync(
  join(outDir, 'levels.json'),
  JSON.stringify({ levels: Object.fromEntries(LEVEL_IDS.map((l) => [l, LEVELS[l]])), windows: Object.fromEntries(windows) }, null, 2) + '\n',
);
