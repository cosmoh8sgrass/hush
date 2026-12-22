/**
 * Which slicer settings make a print quieter before Hush touches it?
 *
 *   bun tools/slice/try-settings.ts            slice, measure, write docs/SLICE-QUIETER.md
 *   bun tools/slice/try-settings.ts --measure  only measure what is sliced already
 *
 * Seven test prints are sliced with Snapmaker Orca, each with one setting changed at a time, and
 * planned with the U1's motion planner. Slices go to corpus/settings (git-ignored).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hush } from '../../packages/core/src';

const repo = join(import.meta.dir, '../..').replaceAll('\\', '/');
const out = `${repo}/corpus/settings`;

const PRINTS = ['box-1t-pla', 'plate-1t-pla', 'tower-1t-pla', 'mini-1t-pla', 'pair-1t-pla-byobject', 'duo-2t-pla', 'quad-4t-pla'];

interface Setting {
  id: string;
  name: string;
  process: Record<string, string>;
}

const pattern = (id: string, name: string): Setting => ({ id, name: `Sparse infill pattern: ${name}`, process: { sparse_infill_pattern: id } });
const CONCENTRIC = { internal_solid_infill_pattern: 'concentric' };
const COMBINED = { infill_combination: '1' };

const SETTINGS: Setting[] = [
  { id: 'both', name: '**Both of the next two**', process: { ...CONCENTRIC, ...COMBINED } },
  { id: 'solid', name: '**Internal solid infill pattern: Concentric**', process: CONCENTRIC },
  { id: 'combined', name: '**Infill combination: on**', process: COMBINED },
  pattern('gyroid', 'Gyroid'),
  pattern('cubic', 'Cubic'),
  pattern('adaptivecubic', 'Adaptive Cubic'),
  pattern('rectilinear', 'Rectilinear'),
  pattern('crosshatch', 'Cross Hatch'),
  pattern('lightning', 'Lightning'),
  pattern('3dhoneycomb', '3D Honeycomb'),
  pattern('honeycomb', 'Honeycomb'),
  { id: 'arachne', name: 'Wall generator: Arachne', process: { wall_generator: 'arachne' } },
  { id: 'gaps', name: 'Apply gap fill: Nowhere', process: { gap_fill_target: 'nowhere' } },
  { id: 'crossing', name: 'Avoid crossing walls: on', process: { reduce_crossing_wall: '1' } },
  { id: 'walls', name: 'Three walls instead of two', process: { wall_loops: '3' } },
];

const nameOf = (print: string, setting: string): string => `${print}__${setting}`;

function slice(): void {
  const all = JSON.parse(readFileSync(`${repo}/tools/slice/jobs.json`, 'utf8'));
  const jobs = PRINTS.flatMap((print) => {
    const job = all.jobs.find(({ name }: { name: string }) => name === print);
    if (!job) throw new Error(`jobs.json has no ${print}`);
    return [{ id: 'default', process: {} }, ...SETTINGS].map(({ id, process }) => ({
      ...job,
      name: nameOf(print, id),
      export_3mf: false,
      overrides: { ...job.overrides, process: { ...job.overrides?.process, ...process } },
    }));
  });
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/jobs.json`, JSON.stringify({ ...all, jobs }));
  const args = ['run', '--rm', '-v', `${repo}:/work`, 'u1-hush-slice', '--jobs', '/work/corpus/settings/jobs.json', '--out', '/work/corpus/settings'];
  if (spawnSync('docker', args, { stdio: 'inherit' }).status !== 0) throw new Error('A print was not sliced.');
}

interface Measured {
  jolts: number;
  /** Seconds with Night all the way. */
  night: number;
}

function measure(name: string): Measured {
  const path = `${out}/${name}.gcode`;
  if (!existsSync(path)) throw new Error(`${path} is missing. Run this without --measure first.`);
  const { report } = hush(new Uint8Array(readFileSync(path)), { level: 'night', startAt: 0, utcOffsetMinutes: 0 });
  return { jolts: report.before.stats.hardStarts, night: report.after.time };
}

const percent = (share: number): string => {
  const rounded = Math.round(share * 100);
  return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded)} %`;
};
const changes = (values: number[]): string => {
  const sorted = [...values].sort((a, b) => a - b);
  return `${percent(sorted[sorted.length >> 1]!)} | ${percent(sorted[0]!)} to ${percent(sorted[sorted.length - 1]!)}`;
};

if (!process.argv.includes('--measure')) slice();

const base = PRINTS.map((print) => measure(nameOf(print, 'default')));
const rows = SETTINGS.map(({ id, name }) => {
  const found = PRINTS.map((print) => measure(nameOf(print, id)));
  const share = (what: keyof Measured): number[] => found.map((one, i) => one[what] / base[i]![what] - 1);
  return `| ${name} | ${changes(share('jolts'))} | ${changes(share('night'))} |`;
});

const path = `${repo}/docs/SLICE-QUIETER.md`;
const START = '<!-- table: tools/slice/try-settings.ts -->';
const END = '<!-- /table -->';
const table = [
  START,
  '| Setting changed | Jolts, middle print | Jolts, all prints | Time at Night, middle print | Time at Night, all prints |',
  '|---|---|---|---|---|',
  ...rows,
  END,
].join('\n');
const page = existsSync(path) ? readFileSync(path, 'utf8') : `${START}\n${END}\n`;
writeFileSync(path, page.slice(0, page.indexOf(START)) + table + page.slice(page.indexOf(END) + END.length));
console.log(table);
