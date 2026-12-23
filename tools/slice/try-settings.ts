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
  process?: Record<string, string>;
  /** Settings of the printer, for all toolheads. */
  machine?: Record<string, string>;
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

/** What the bed does between two lines is a setting of the printer, not of the process. */
const TOP_ONLY = { retract_lift_enforce: 'Top Only' };
const BED: Setting[] = [
  { id: 'hoptop', name: '**Z-Hop, On surfaces: Top Only**', machine: TOP_ONLY },
  { id: 'calm', name: '**The same, with Concentric and Infill combination**', process: { ...CONCENTRIC, ...COMBINED }, machine: TOP_ONLY },
  { id: 'hopnone', name: 'Z-hop height: 0', machine: { z_hop: '0' } },
  { id: 'mintravel5', name: 'Travel distance threshold: 5 mm instead of 1', machine: { retraction_minimum_travel: '5' } },
  { id: 'hopslope', name: 'Z-hop type: Slope Lift', machine: { z_hop_types: 'Slope Lift' } },
  { id: 'hopspiral', name: 'Z-hop type: Spiral Lift', machine: { z_hop_types: 'Spiral Lift' } },
];

const nameOf = (print: string, setting: string): string => `${print}__${setting}`;

function slice(): void {
  const all = JSON.parse(readFileSync(`${repo}/tools/slice/jobs.json`, 'utf8'));
  const jobs = PRINTS.flatMap((print) => {
    const job = all.jobs.find(({ name }: { name: string }) => name === print);
    if (!job) throw new Error(`jobs.json has no ${print}`);
    return ([{ id: 'default', name: '' }, ...SETTINGS, ...BED] as Setting[]).map(({ id, process, machine }) => ({
      ...job,
      name: nameOf(print, id),
      export_3mf: false,
      overrides: { ...job.overrides, process: { ...job.overrides?.process, ...process }, ...(machine ? { machine } : {}) },
    }));
  });
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/jobs.json`, JSON.stringify({ ...all, jobs }));
  const args = ['run', '--rm', '-v', `${repo}:/work`, 'u1-hush-slice', '--jobs', '/work/corpus/settings/jobs.json', '--out', '/work/corpus/settings'];
  if (spawnSync('docker', args, { stdio: 'inherit' }).status !== 0) throw new Error('A print was not sliced.');
}

interface Measured {
  jolts: number;
  /** How often the bed changes direction. */
  bed: number;
  /** Seconds with Night all the way. */
  night: number;
}

function measure(name: string): Measured {
  const path = `${out}/${name}.gcode`;
  if (!existsSync(path)) throw new Error(`${path} is missing. Run this without --measure first.`);
  const { report } = hush(new Uint8Array(readFileSync(path)), { level: 'night', startAt: 0, utcOffsetMinutes: 0 });
  return { jolts: report.before.stats.hardStarts, bed: report.before.stats.zReversals, night: report.after.time };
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
const rowsOf = (settings: Setting[], ...columns: (keyof Measured)[]): string[] =>
  settings.map(({ id, name }) => {
    const found = PRINTS.map((print) => measure(nameOf(print, id)));
    return `| ${name} | ${columns.map((what) => changes(found.map((one, i) => one[what] / base[i]![what] - 1))).join(' | ')} |`;
  });

const path = `${repo}/docs/SLICE-QUIETER.md`;
const TABLES = {
  'try-settings.ts': [
    '| Setting changed | Jolts, middle print | Jolts, all prints | Time at Night, middle print | Time at Night, all prints |',
    '|---|---|---|---|---|',
    ...rowsOf(SETTINGS, 'jolts', 'night'),
  ],
  'try-settings.ts, bed': [
    '| Setting changed | Bed moves, middle print | Bed moves, all prints | Jolts, middle print | Jolts, all prints | Time at Night, middle print | Time at Night, all prints |',
    '|---|---|---|---|---|---|---|',
    ...rowsOf(BED, 'bed', 'jolts', 'night'),
  ],
};
let page = readFileSync(path, 'utf8');
for (const [name, table] of Object.entries(TABLES)) {
  const start = page.indexOf(`<!-- table: tools/slice/${name} -->`);
  const end = page.indexOf('<!-- /table -->', start);
  if (start < 0 || end < 0) throw new Error(`${path} has no place for the table "${name}".`);
  page = `${page.slice(0, start)}<!-- table: tools/slice/${name} -->\n${table.join('\n')}\n${page.slice(end)}`;
  console.log(table.join('\n'));
}
writeFileSync(path, page);
