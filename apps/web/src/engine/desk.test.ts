/**
 * The desk on real prints with the real engine. The helpers here run in this thread but, like
 * the workers, only see structured clones and answer later.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hush, HushSession, openPrintFile, ownLimits, type Plate } from '@u1-hush/core';
import { indexGcode, traceLayer } from '@u1-hush/sim';
import { describe, expect, it } from 'vitest';
import type { Helper } from './crew';
import { DeskWork } from './desk';
import type { DeskEvent, DeskRequest } from './protocol';
import type { EngineOptions, FileInfo, HushRun, Level, MeasureRequest } from './types';

const read = (name: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../../../fixtures/corpus/${name}`, import.meta.url))));
const NAME = 'box-1t-pla.gcode';
const BOX = read(NAME);
const NOON = Date.UTC(2026, 11, 22, 12, 0);

const measure: MeasureRequest = { plates: [NAME], levels: ['night'], protectSurface: false, limitAuxFan: true, limitCoverFan: true, force: false };
const whole: EngineOptions = { level: 'night', startAt: NOON, utcOffsetMinutes: 0, protectSurface: false };
const hours: EngineOptions = { ...whole, protectSurface: true, marginMinutes: 0, quietHours: [{ start: '12:10', end: '12:40' }] };

const nameOf = (level: Level): string => (typeof level === 'string' ? level : level.id);

function helper(log: string[]): Helper {
  let session: HushSession | null = null;
  return {
    run: async (job, gcode, onProgress) => {
      log.push(`${nameOf(job.level)} ${job.protectSurface}`);
      session ??= new HushSession(structuredClone(gcode()));
      await new Promise((resolve) => setTimeout(resolve, 1));
      return structuredClone(session.handOver(job.level, job, onProgress));
    },
    dismiss: () => log.push('dismissed'),
  };
}

const broken = (log: string[]): Helper => ({ run: () => Promise.reject(new Error('out of memory')), dismiss: () => log.push('dismissed') });

class Bench {
  readonly events: DeskEvent[] = [];
  private woken = (): void => {};
  private readonly desk: DeskWork;

  constructor(crew: Helper[] = []) {
    this.desk = new DeskWork((event) => this.events.push(event), crew, () => this.woken());
  }

  open(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<void> {
    return this.desk.open(new File([bytes], name));
  }

  take(...requests: Array<Exclude<DeskRequest, { type: 'open' }>>): void {
    for (const request of requests) this.desk.take(request);
  }

  step = (): Promise<boolean> => this.desk.step();

  /** Work until `done` holds, waiting for helpers when the desk has nothing to do. */
  async until(done: (events: DeskEvent[]) => boolean): Promise<void> {
    while (!done(this.events)) {
      const back = new Promise<void>((resolve) => (this.woken = resolve));
      if (!(await this.desk.step())) await back;
    }
  }

  /** What was measured, in order: `sliced`, or the level and whether outer walls are protected. */
  get measured(): string[] {
    return this.events.flatMap((e) => (e.type === 'measured' ? ['sliced' in e.measured ? 'sliced' : `${nameOf(e.measured.level)} ${e.measured.protectSurface}`] : []));
  }

  get info(): FileInfo {
    const event = this.events.find((e) => e.type === 'opened');
    if (event?.type !== 'opened') throw new Error('The file was not opened.');
    return event.info;
  }

  made(id: number): HushRun {
    const event = this.events.find((e) => e.type === 'made' && e.run.id === id);
    if (event?.type !== 'made') throw new Error(`Run ${id} was not made.`);
    return event.run;
  }
}

const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());
const allMeasured = (events: DeskEvent[]): boolean => events.filter((e) => e.type === 'measured').length === 7;

describe('the desk', () => {
  it('works out what is on the screen first, then the file, then the rest', async () => {
    const bench = new Bench();
    await bench.open(BOX, NAME);
    bench.take({ type: 'measure', ...measure }, { type: 'make', id: 1, plates: [NAME], options: whole });
    await bench.until((events) => events.some((e) => e.type === 'made'));
    expect(bench.measured).toEqual(['sliced', 'night false']);
    await bench.until(allMeasured);
    expect(bench.measured.slice(2)).toEqual(['silent false', 'evening false', 'silent true', 'night true', 'evening true']);
    expect(await bench.step()).toBe(false);
  });

  it.each([
    ['alone', () => []],
    ['with helpers', (log: string[]) => [helper(log), helper(log)]],
    ['with a helper that breaks', (log: string[]) => [broken(log), helper(log)]],
    ['with only helpers that break', (log: string[]) => [broken(log), broken(log)]],
  ])('gives the same times and the same files %s', async (_, crew) => {
    const log: string[] = [];
    const bench = new Bench(crew(log));
    await bench.open(BOX, NAME);
    bench.take({ type: 'measure', ...measure }, { type: 'make', id: 1, plates: [NAME], options: whole });
    await bench.until((events) => events.some((e) => e.type === 'made'));
    bench.take({ type: 'make', id: 2, plates: [NAME], options: hours });
    await bench.until((events) => allMeasured(events) && events.some((e) => e.type === 'made' && e.run.id === 2));

    const session = new HushSession(BOX);
    for (const event of bench.events) {
      expect(event.type).not.toBe('failed');
      if (event.type !== 'measured') continue;
      const { measured } = event;
      expect('sliced' in measured ? measured.sliced : measured.quiet).toEqual('sliced' in measured ? session.slicedTimes() : session.quietTimes(measured.level, measured));
    }
    for (const [id, options] of [
      [1, whole],
      [2, hours],
    ] as const) {
      const run = bench.made(id);
      const fresh = hush(BOX, options);
      expect(Buffer.compare(await bytesOf(run.output), fresh.output)).toBe(0);
      expect(run.plates[0]?.report).toEqual(fresh.report);
    }
    const worked = log.filter((entry) => entry !== 'dismissed');
    expect(new Set(worked).size).toBe(worked.length);
  });

  it.each([['alone', () => []], ['with helpers', (log: string[]) => [helper(log), helper(log)]]])('works with the levels a night names, own limits included, %s', async (_, crew) => {
    const own = ownLimits('night', { accel: 3000, travelSpeed: 170 });
    const options: EngineOptions = { ...hours, level: own, quietHours: [{ start: '12:10', end: '12:25', level: 'evening' }, { start: '12:25', end: '12:40' }] };
    const bench = new Bench(crew([]));
    await bench.open(BOX, NAME);
    bench.take({ type: 'measure', ...measure, protectSurface: true, levels: ['evening', own] }, { type: 'make', id: 1, plates: [NAME], options });
    await bench.until((events) => events.some((e) => e.type === 'made'));
    expect(bench.measured.slice(0, 3).sort()).toEqual(['evening true', 'own true', 'sliced']);
    const fresh = hush(BOX, options);
    expect(fresh.report.policies.map(({ id }) => id)).toEqual(['own', 'evening']);
    expect(Buffer.compare(await bytesOf(bench.made(1).output), fresh.output)).toBe(0);
  });

  it.each([
    ['alone', () => []],
    ['with a helper', (log: string[]) => [helper(log)]],
    ['with a helper that breaks', (log: string[]) => [broken(log)]],
  ])('tells the quiet times of a print that needs none of them when asked, before the file, %s', async (_, crew) => {
    const evening: EngineOptions = { ...hours, quietHours: [{ start: '22:00', end: '07:00' }] };
    const told = async (times: boolean): Promise<string[]> => {
      const bench = new Bench(crew([]));
      await bench.open(BOX, NAME);
      bench.take({ type: 'make', id: 1, plates: [NAME], options: evening, times });
      await bench.until((events) => events.some((e) => e.type === 'made'));
      expect(bench.made(1).plates[0]?.report.quietSeconds).toBe(0);
      return bench.measured;
    };
    expect(await told(true)).toEqual(['sliced', 'night true']);
    if (crew([]).length === 0) expect(await told(false)).toEqual(['sliced']);
  });

  it('makes the last file asked for and forgets the ones before', async () => {
    const bench = new Bench();
    await bench.open(BOX, NAME);
    bench.take({ type: 'make', id: 1, plates: [NAME], options: whole });
    await bench.step();
    bench.take({ type: 'make', id: 2, plates: [NAME], options: { ...whole, level: 'evening' } });
    while (await bench.step());
    expect(bench.events.flatMap((e) => (e.type === 'made' ? [e.run.id] : []))).toEqual([2]);
    expect(bench.made(2).plates[0]?.report.policy.id).toBe('evening');
  });

  it.each([NAME, 'box-1t-pla.gcode.3mf'])('opens a quiet file as the sliced one that is inside it: %s', async (name) => {
    const original = read(name);
    const first = new Bench();
    await first.open(original, name);
    const plates = first.info.plates.map((plate) => plate.name);
    expect(first.info).toMatchObject({ fileName: name, sliced: null });
    first.take({ type: 'measure', ...measure, plates }, { type: 'make', id: 1, plates, options: { ...whole, level: 'silent' } });
    await first.until((events) => events.some((e) => e.type === 'made'));

    const quiet = await bytesOf(first.made(1).output);
    const second = new Bench();
    await second.open(new Uint8Array(quiet), name.replace('.gcode', '_hush.gcode'));
    expect(second.info.fileName).toBe(name);
    const back = openPrintFile(await bytesOf(second.info.sliced as Blob), name);
    const sliced = openPrintFile(original, name);
    expect(Buffer.compare((back.plates[0] as Plate).gcode, (sliced.plates[0] as Plate).gcode)).toBe(0);
    expect(quiet.byteLength).not.toBe(original.byteLength);

    // Another level is made from the sliced print, not from the quiet one.
    second.take({ type: 'measure', ...measure, plates }, { type: 'make', id: 1, plates, options: whole });
    await second.until((events) => events.some((e) => e.type === 'made'));
    const report = hush((sliced.plates[0] as Plate).gcode, whole).report;
    expect(second.made(1).plates[0]?.report).toEqual(report);
    expect(second.made(1).fileName).toBe(name.replace('.gcode', '_hush.gcode'));
  });

  it('stops at a file for another printer until it is told to go on', async () => {
    const other = new TextEncoder().encode(new TextDecoder().decode(BOX).replaceAll('Snapmaker U1', 'Other Printer'));
    const log: string[] = [];
    const bench = new Bench([helper(log)]);
    await bench.open(other, NAME);
    bench.take({ type: 'measure', ...measure });
    while (await bench.step());
    expect(bench.events[bench.events.length - 1]).toMatchObject({ type: 'failed', id: null, code: 'not-u1' });
    expect(log).toEqual([]);
    bench.take({ type: 'measure', ...measure, force: true });
    await bench.until(allMeasured);
  });

  it('replays any layer as the simulator plans it, before and after', async () => {
    const bench = new Bench();
    await bench.open(BOX, NAME);
    bench.take({ type: 'make', id: 1, plates: [NAME], options: whole });
    while (await bench.step());
    const { gcode: quiet } = bench.made(1).plates[0]!;
    const after = await bytesOf(quiet);
    for (const layer of [0, 64, 129]) {
      bench.take({ type: 'trace', id: 10 + layer, run: 1, plate: NAME, quiet, layer });
      await bench.step();
      const event = bench.events[bench.events.length - 1];
      expect(event).toMatchObject({ type: 'traced', id: 10 + layer, trace: { pair: { before: traceLayer(BOX, layer), after: traceLayer(after, layer) } } });
      const { byteStart, byteEnd } = indexGcode(after).layers[layer]!;
      const text = new TextDecoder().decode(after.subarray(byteStart, byteEnd)).split('\n').slice(0, -1);
      expect(event).toMatchObject({ trace: { lines: text.length } });
      expect(event?.type === 'traced' && event.trace.edits).toHaveLength(text.filter((line) => line.includes(' ; hush')).length);
    }
  });
});
