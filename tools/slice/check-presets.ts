/**
 * Holds the quiet presets to the caps of their level, in the files the real slicer makes with them.
 *
 *   docker run --rm -v "$PWD:/work" u1-hush-slice --jobs /work/tools/slice/preset-jobs.json --out /work/corpus/presets
 *   bun tools/slice/check-presets.ts snapmaker-orca [--write]
 *
 * For `orcaslicer` the same with the image of orcaslicer.Dockerfile, orcaslicer-jobs.json and corpus/orcaslicer.
 *
 * Every move the file itself asks for is planned the way the firmware does. One above a cap for speed
 * or acceleration in X and Y fails the check. Out of a preset's reach, so only counted: Z (the slicer has
 * no setting for its acceleration, and runs a sloped Z-hop at the travel speed), the prime tower's purge
 * lines (the slicer works out their speed from the filament) and the dock. OrcaSlicer's printer profile
 * also keeps outer walls out of a range of speeds where they ring, by raising them to the top of it: those
 * are counted too. `--write` puts the table into presets/README.md.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hush, LEVELS, type LevelId } from '../../packages/core/src/index';
import { indexGcode, simulate, type PlannedMove } from '../../packages/sim/src/index';

const root = join(import.meta.dir, '../..');
/** What was sliced with each slicer's presets, where the files are, and the same prints sliced with the stock ones. */
const SETS = {
  'snapmaker-orca': { jobs: 'preset-jobs.json', sliced: 'corpus/presets', stock: 'fixtures/corpus' },
  orcaslicer: { jobs: 'orcaslicer-jobs.json', sliced: 'corpus/orcaslicer', stock: 'fixtures/orcaslicer' },
};
const slicer = process.argv[2] as keyof typeof SETS;
if (!(slicer in SETS)) throw new Error('bun tools/slice/check-presets.ts snapmaker-orca|orcaslicer [--write]');
const set = SETS[slicer];
const { jobs } = JSON.parse(readFileSync(join(import.meta.dir, set.jobs), 'utf8')) as { jobs: Array<{ name: string; quiet?: Exclude<LevelId, 'normal'>; process?: string }> };
const over = (value: number, cap: number | null): boolean => cap !== null && value > cap * 1.0001;
const minutes = (seconds: number): string => `${Math.floor(seconds / 60)} min ${String(Math.round(seconds % 60)).padStart(2, '0')} s`;
const share = (after: number, before: number): string => `+${(((after - before) / before) * 100).toFixed(1)} %`;

function plan(gcode: Uint8Array, level: Exclude<LevelId, 'normal'>) {
  const caps = LEVELS[level];
  const { config } = indexGcode(gcode).meta;
  const ringing = config['resonance_avoidance'] === '1' ? Number(config['max_resonance_avoidance_speed']) : caps.printSpeed;
  let moves = 0;
  let aboveXy = 0;
  let aboveZ = 0;
  let aboveTower = 0;
  let raised = 0;
  let worst = '';
  const onMove = (m: PlannedMove): void => {
    if (m.origin !== 'file' || m.layer < 0 || !(m.distance > 0)) return;
    const [dx, dy, dz, de] = m.delta;
    const xy = Math.hypot(dx, dy) / m.distance;
    if (xy === 0 && dz === 0) return;
    moves++;
    const ramps = m.accelT + m.decelT > 0;
    if (over(m.cruiseV * xy, xy > 0 && de > 0 ? caps.printSpeed : caps.travelSpeed) || (ramps && over(m.accel * xy, caps.accel))) {
      if (m.feature === 'prime-tower') aboveTower++;
      else if (m.feature === 'outer-wall' && !over(m.cruiseV * xy, ringing) && !over(m.accel * xy, caps.accel)) raised++;
      else {
        aboveXy++;
        worst ||= `line ${m.line}: ${m.feature}, ${(m.cruiseV * xy).toFixed(1)} mm/s, ${(m.accel * xy).toFixed(0)} mm/s²`;
      }
    }
    if (over((m.cruiseV * Math.abs(dz)) / m.distance, caps.zVelocity) || (ramps && over((m.accel * Math.abs(dz)) / m.distance, caps.zAccel))) aboveZ++;
  };
  const sim = simulate(gcode, { onMove });
  return { moves, aboveXy, aboveTower, raised, aboveZ, worst, seconds: sim.total.time, dock: sim.total.toolChanges };
}

const PRINTS: Record<string, string> = { box: 'One colour, 130 layers', qua: 'Four colours, 120 tool changes', duo: 'Two colours, 60 tool changes' };
const rows: string[] = [];
let failed = 0;
for (const job of jobs) {
  if (job.quiet === undefined) continue;
  const file = join(root, set.sliced, `${job.name}.gcode`);
  if (!existsSync(file)) throw new Error(`${file} is missing. Slice the preset jobs first.`);
  const made = plan(readFileSync(file), job.quiet);
  if (made.aboveXy > 0) failed++;
  console.log(`${made.aboveXy > 0 ? 'FAIL' : 'ok  '} ${job.name}: ${made.aboveXy} of ${made.moves} moves above ${job.quiet}'s speed or acceleration${made.worst ? ` (first: ${made.worst})` : ''}; out of reach: ${made.aboveTower} on the prime tower, ${made.raised} outer walls the slicer raised, ${made.aboveZ} in Z`);
  const source = join(root, set.stock, `${job.name.replace(/-(evening|night|silent)$/, '')}.gcode`);
  if (!existsSync(source)) continue;
  const sliced = readFileSync(source);
  const stock = plan(sliced, job.quiet);
  if (stock.aboveXy === 0) throw new Error('The stock file has no move above the caps, so this check shows nothing.');
  const whole = hush(sliced, { level: job.quiet });
  rows.push(
    `| ${PRINTS[job.name.slice(0, 3)]} | ${LEVELS[job.quiet].label} | ${((100 * (stock.aboveXy + stock.aboveTower + stock.raised)) / stock.moves).toFixed(0)} % | ${(made.aboveXy + made.aboveTower + made.raised).toLocaleString('en')} | ${made.aboveZ.toLocaleString('en')} | ${minutes(stock.seconds)} | ${share(made.seconds, stock.seconds)} | ${share(whole.report.after.time, stock.seconds)} |`,
  );
}
if (failed > 0) process.exit(1);
if (process.argv.includes('--write')) {
  const path = join(root, 'presets/README.md');
  const table = ['| Print | Preset | Moves above the caps, stock preset | Hush preset | Above the Z caps still | Time, stock | Hush preset | Hush file |', '|---|---|---:|---:|---:|---:|---:|---:|', ...rows].join('\n');
  writeFileSync(path, readFileSync(path, 'utf8').replace(new RegExp(`(<!-- table ${slicer} -->\\n)[\\s\\S]*?(<!-- /table -->)`), `$1${table}\n$2`));
}
console.log(rows.join('\n'));
