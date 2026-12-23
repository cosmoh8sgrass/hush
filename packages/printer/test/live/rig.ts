import { queryObjects, uploadGcode } from '../../src/index.js';

/** What the live tests need from the printers of test/live-rig. */

/** The printers run.sh starts, in its order. Each has one test file to itself, because the order within a file matters. */
const PRINTERS = ['stock', 'locked', 'extended', 'now', 'prints', 'limits', 'trial', 'nights'] as const;

export const printer = (which: (typeof PRINTERS)[number]): string => `http://127.0.0.1:${Number(process.env['HUSH_LIVE_PORT'] ?? 17225) + PRINTERS.indexOf(which)}`;

export const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export async function until<T>(what: string, ask: () => Promise<T | null>): Promise<T> {
  for (let i = 0; i < 120; i++) {
    const got = await ask().catch(() => null);
    if (got !== null) return got;
    await wait(250);
  }
  throw new Error(`Never happened: ${what}`);
}

/** Klipper is ready a moment before Moonraker has taken note of it, and Moonraker starts no print until it has. */
export const ready = (base: string) =>
  until('ready', async () => {
    const { result } = (await (await fetch(`${base}/server/info`)).json()) as { result: { klippy_state: string } };
    return result.klippy_state === 'ready' ? true : null;
  });

export async function limits(base: string): Promise<{ v: number; a: number; state: string }> {
  const got = await queryObjects(base, ['toolhead', 'print_stats']);
  return { v: Number(got['toolhead']?.['max_velocity']), a: Number(got['toolhead']?.['max_accel']), state: String(got['print_stats']?.['state']) };
}

/** Slow enough to look at: layers of a tenth of a second. */
const sliced = (layers: number): string => [
  'M83',
  'G1 X10 Y10 F6000',
  `SET_PRINT_STATS_INFO TOTAL_LAYER=${layers} CURRENT_LAYER=0`,
  'G4 P8000',
  ...Array.from({ length: layers }, (_, i) => [
    `SET_PRINT_STATS_INFO CURRENT_LAYER=${i + 1}`,
    'SET_VELOCITY_LIMIT ACCEL=10000',
    `G1 X${i % 2 ? 10 : 200} E1 F30000`,
    'G4 P100',
  ]).flat(),
].join('\n');

export async function startPrint(base: string, layers = 400): Promise<void> {
  await ready(base);
  await uploadGcode(base, new Blob([sliced(layers)]), 'rig.gcode');
  const answer = await fetch(`${base}/printer/print/start?filename=rig.gcode`, { method: 'POST' });
  // Snapmaker's Moonraker refuses a print with status 200 and the reason in the body.
  const { result } = (await answer.json()) as { result?: unknown };
  if (result !== 'ok') throw new Error(`The print was refused: ${JSON.stringify(result)}`);
  await until('printing', async () => ((await limits(base)).state === 'printing' ? true : null));
}

export async function cancelPrint(base: string): Promise<void> {
  await fetch(`${base}/printer/print/cancel`, { method: 'POST' });
  await until('cancelled', async () => ((await limits(base)).state === 'cancelled' ? true : null));
}
