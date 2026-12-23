import { encodePlan, planProgress, type PlanTimeline } from '@u1-hush/acoustics';
import { HushError, HushSession, lineEdits, openPrintFile, planTimeline, presetsFor, QUIET_ORDER, restorePrintFile, savePrintFile, sliceAdvice } from '@u1-hush/core';
import type { HushResult, LineEdit, PrintFile, SliceAdvice, WholeRun } from '@u1-hush/core';
import { indexGcode, traceLayers, type GcodeIndex, type MotionTrace } from '@u1-hush/sim';
import { quietFileName, slicedFileName } from '../lib/format';
import { crewFor, type Helper, type QuietJob } from './crew';
import type { DeskEvent, DeskRequest } from './protocol';
import { shapeOf } from './shape';
import { levelsOf, limitsKey, timingKey, timingOptions, type MeasureRequest, type PlateOutcome, type RunRequest } from './types';

const GCODE_TYPE = 'text/x.gcode';
const PACKAGE_TYPE = 'model/3mf';

interface Making extends RunRequest {
  id: number;
  done: Array<{ outcome: PlateOutcome; output: Uint8Array }>;
}

type Request<T extends DeskRequest['type']> = Extract<DeskRequest, { type: T }>;
type Work = () => void | Promise<void>;

const keyOf = (job: QuietJob): string => JSON.stringify([job.plate, limitsKey(job.level), timingKey(job)]);

/**
 * The work on one file, cut into steps of one simulation or less, so that a newer question never
 * waits for more than one of them. What the owner is looking at comes first, then the file they
 * may download, then a layer to replay, then everything they may ask next.
 *
 * Planning the whole print at a level needs nothing but the plate, so that part goes to `crew`
 * while the desk plans the print as sliced. Without a crew the desk does all of it.
 */
export class DeskWork {
  private bytes: Uint8Array = new Uint8Array();
  private file: PrintFile | null = null;
  private readonly sessions = new Map<string, HushSession>();
  /** Plates that passed the check, and plates and jobs whose times the page has. */
  private readonly checked = new Set<string>();
  private readonly told = new Set<string>();
  private readonly shown = new Set<string>();
  private readonly away = new Map<Helper, string>();
  private measuring: MeasureRequest | null = null;
  private making: Making | null = null;
  private tracing: Request<'trace'> | null = null;
  private readonly replays = { before: new Replay(), after: new Replay() };

  /** `wake` is called when a helper comes back, which is when `step` may have something to do again. */
  constructor(
    private readonly post: (event: DeskEvent, transfer?: Transferable[]) => void,
    private readonly crew: Helper[] = [],
    private readonly wake: () => void = () => {},
  ) {}

  async open(file: File): Promise<void> {
    await this.guard(null, async () => {
      this.bytes = new Uint8Array(await file.arrayBuffer());
      this.file = openPrintFile(this.bytes, file.name);
      const restored = restorePrintFile(this.bytes, this.file);
      if (restored) {
        this.bytes = restored.bytes;
        this.file = openPrintFile(restored.bytes, slicedFileName(file.name));
      }
      const keep = crewFor(Math.max(...this.file.plates.map((plate) => plate.gcode.byteLength)));
      for (const helper of this.crew.splice(keep)) helper.dismiss();
      this.post({
        type: 'opened',
        info: {
          kind: this.file.kind,
          fileName: this.file.fileName,
          plates: this.file.plates.map((plate) => ({ name: plate.name, bytes: plate.gcode.byteLength })),
          sliced: restored && new Blob([restored.bytes as Uint8Array<ArrayBuffer>], { type: this.file.kind === 'gcode' ? GCODE_TYPE : PACKAGE_TYPE }),
        },
      });
    });
  }

  /** Take a request. Nothing is worked out here; `step` does that. */
  take(request: Exclude<DeskRequest, { type: 'open' }>): void {
    if (request.type === 'measure') this.measuring = request;
    else if (request.type === 'make') this.making = { id: request.id, plates: request.plates, options: request.options, times: request.times === true, done: [] };
    else this.tracing = request;
  }

  /** Do one piece of work. False when there is none left, or none until a helper comes back. */
  async step(): Promise<boolean> {
    if (!this.file) return false;
    this.handOut();
    const work = this.next();
    if (!work) return false;
    await work();
    return true;
  }

  private next(): Work | null {
    const { measuring, making, tracing } = this;
    for (const plate of measuring?.plates ?? []) {
      if (!this.checked.has(plate)) return () => this.guard(null, () => this.check(plate, measuring?.force === true));
      if (!this.told.has(plate)) return () => this.guard(null, () => this.planSliced(plate));
      const job = this.crew.length > 0 ? undefined : this.chosen(plate).find((each) => !this.told.has(keyOf(each)));
      if (job) return () => this.guard(null, () => this.planQuiet(job, true));
    }
    if (making) {
      const plate = making.plates[making.done.length];
      if (plate !== undefined && !this.checked.has(plate)) return () => this.guard(making.id, () => this.check(plate, making.options.force === true));
      if (plate !== undefined && !this.told.has(plate)) return () => this.guard(making.id, () => this.planSliced(plate));
      const away = new Set(this.away.values());
      const needs = plate === undefined ? [] : makeNeeds(plate, making.options);
      const untold = making.times ? needs.find((job) => !this.told.has(keyOf(job))) : undefined;
      if (untold && this.crew.length === 0) return () => this.guard(making.id, () => this.planQuiet(untold, false));
      if (!untold && !needs.some((job) => away.has(keyOf(job)))) return () => this.guard(making.id, () => this.makeSome(making, plate));
    }
    if (tracing) return () => this.guard(tracing.id, () => this.traceOne(tracing));
    const plate = measuring?.plates.find((name) => this.told.has(name) && !this.shown.has(name));
    if (plate !== undefined) return () => this.guard(null, () => this.show(plate));
    if (this.crew.length === 0) {
      const [job] = this.wanted();
      if (job) return () => this.guard(null, () => this.planQuiet(job, false));
    }
    return null;
  }

  private chosen(plate: string): QuietJob[] {
    const { measuring } = this;
    return measuring ? measuring.levels.map((level) => ({ ...timingOptions(measuring), plate, level })) : [];
  }

  /** Quiet jobs nobody has done or taken, the most pressing first. */
  private *wanted(): Generator<QuietJob> {
    const { measuring, making } = this;
    const all: QuietJob[] = [];
    if (measuring) for (const plate of measuring.plates) all.push(...this.chosen(plate));
    if (making) for (const plate of making.plates.slice(making.done.length)) all.push(...makeNeeds(plate, making.options));
    if (measuring) {
      const timing = timingOptions(measuring);
      for (const protectSurface of [timing.protectSurface, !timing.protectSurface]) {
        for (const plate of measuring.plates) for (const level of QUIET_ORDER) all.push({ ...timing, plate, level, protectSurface });
      }
    }
    const taken = new Set(this.away.values());
    for (const job of all) if (this.checked.has(job.plate) && !this.told.has(keyOf(job)) && !taken.has(keyOf(job))) yield job;
  }

  private handOut(): void {
    for (const helper of [...this.crew]) {
      if (this.away.has(helper)) continue;
      const [job] = this.wanted();
      if (!job) return;
      this.away.set(helper, keyOf(job));
      const back = (): void => {
        this.away.delete(helper);
        this.wake();
      };
      helper.run(job, () => this.plate(job.plate), this.reporting(job, 0.5)).then(
        (run) => {
          this.takeOver(job, run);
          back();
        },
        () => {
          // A helper that breaks is let go. Its job is still wanted, so someone else does it, the desk itself if need be.
          this.crew.splice(this.crew.indexOf(helper), 1);
          helper.dismiss();
          back();
        },
      );
    }
  }

  private takeOver(job: QuietJob, run: WholeRun | null): void {
    if (run) this.session(job.plate).learn(job.level, job, run);
    this.planQuiet(job, false);
  }

  /** Progress of a job counts only while the page waits for it. */
  private reporting(job: QuietJob, base: number): (fraction: number) => void {
    return (fraction) => {
      if (this.chosen(job.plate).some((each) => keyOf(each) === keyOf(job))) this.post({ type: 'progress', fraction: base + fraction / 2, stage: 'Planning it again, quiet' });
    };
  }

  private check(plate: string, force: boolean): void {
    this.post({ type: 'progress', fraction: 0, stage: 'Planning the print as sliced' });
    this.session(plate).check(force);
    this.checked.add(plate);
  }

  private planSliced(plate: string): void {
    const sliced = this.session(plate).slicedTimes((f) => this.post({ type: 'progress', fraction: f / 2, stage: 'Planning the print as sliced' }));
    this.told.add(plate);
    this.post({ type: 'measured', measured: { plate, sliced } });
  }

  private planQuiet(job: QuietJob, awaited: boolean): void {
    const quiet = this.session(job.plate).quietTimes(job.level, job, awaited ? this.reporting(job, 0.5) : undefined);
    this.told.add(keyOf(job));
    this.post({ type: 'measured', measured: { ...job, quiet } });
  }

  /** One plate, or the finished file when there is no plate left. */
  private async makeSome(making: Making, name: string | undefined): Promise<void> {
    const file = this.file as PrintFile;
    if (name !== undefined) {
      const result = this.session(name).run(making.options);
      making.done.push({ outcome: summarise(making.id, name, result), output: result.output });
      return;
    }
    this.making = null;
    const outputs = new Map(making.done.map(({ outcome, output }) => [outcome.name, output]));
    // Written into a 3MF's slice info so the printer's screen shows the new time, not the slicer's.
    const predictedSeconds = new Map(making.done.map(({ outcome }) => [outcome.name, outcome.report.after.time]));
    const plain = file.kind === 'gcode' ? making.done[0]?.outcome.gcode : undefined;
    const output = plain ?? new Blob([savePrintFile(this.bytes, file, outputs, { predictedSeconds }) as Uint8Array<ArrayBuffer>], { type: PACKAGE_TYPE });
    this.post({
      type: 'made',
      run: { id: making.id, output, fileName: quietFileName(file.fileName), kind: file.kind, plates: making.done.map(({ outcome }) => outcome) },
    });
  }

  private show(plate: string): void {
    this.shown.add(plate);
    const gcode = this.plate(plate);
    const shape = shapeOf(gcode, indexGcode(gcode));
    this.post({ type: 'shape', plate, shape }, [shape.lines.buffer, shape.tools.buffer, shape.starts.buffer, shape.tops.buffer]);
  }

  private async traceOne({ id, run, plate, quiet, layer }: Request<'trace'>): Promise<void> {
    this.tracing = null;
    const { before, after } = this.replays;
    const pair = {
      before: await before.layer(plate, () => this.plate(plate), layer),
      after: await after.layer(`${run} ${plate}`, async () => new Uint8Array(await quiet.arrayBuffer()), layer),
    };
    this.post({ type: 'traced', id, trace: { pair, ...after.lines(layer) } }, [pair.before.moves.buffer, pair.after.moves.buffer]);
  }

  private plate(name: string): Uint8Array {
    const plate = this.file?.plates.find((p) => p.name === name);
    if (!plate) throw new Error(`This file has no plate named "${name}".`);
    return plate.gcode;
  }

  private session(name: string): HushSession {
    let session = this.sessions.get(name);
    if (!session) this.sessions.set(name, (session = new HushSession(this.plate(name))));
    return session;
  }

  /** Run a job and pass on what went wrong with it. A failed job is dropped, not tried again. */
  private async guard(id: number | null, job: () => void | Promise<void>): Promise<void> {
    try {
      await job();
    } catch (error) {
      if (id === null) this.measuring = this.making = null;
      else if (this.making?.id === id) this.making = null;
      this.post({
        type: 'failed',
        id,
        message: error instanceof Error && error.message !== '' ? error.message : String(error),
        code: error instanceof HushError ? error.code : null,
      });
    }
  }
}

/** The whole-print runs a file with these options is made from. */
function makeNeeds(plate: string, options: RunRequest['options']): QuietJob[] {
  const protectSurface = options.protectSurface ?? (options.quietHours !== undefined && !options.abTest);
  return levelsOf(options).map((level) => ({ ...timingOptions({ ...options, protectSurface }), plate, level }));
}

/** G-code whose moves are kept at once: all of an ordinary print, some layers of a very large one. */
const REPLAY_BYTES = 24 * 1024 * 1024;

/**
 * The moves of one plate, layer by layer. One simulation gives them for every layer near the one
 * asked for, so dragging through a print does not simulate it again at each layer.
 */
class Replay {
  private of: string | null = null;
  private gcode: Uint8Array = new Uint8Array();
  private index: GcodeIndex | null = null;
  private first = 0;
  private traces: MotionTrace[] = [];

  /** `of` names the plate; `read` is called when it is another one than last time. */
  async layer(of: string, read: () => Uint8Array | Promise<Uint8Array>, layer: number): Promise<MotionTrace> {
    if (this.of !== of || !this.index) {
      this.of = null;
      this.traces = [];
      this.gcode = await read();
      this.index = indexGcode(this.gcode);
      this.of = of;
    }
    if (!this.traces[layer - this.first]) this.plan(this.index, layer);
    const { moves, duration } = this.traces[layer - this.first] as MotionTrace;
    return { moves: moves.slice(), duration };
  }

  /** What Hush changed in a layer of the plate last asked for. */
  lines(layer: number): { edits: LineEdit[]; lines: number } {
    const span = this.index?.layers[layer];
    if (!span) return { edits: [], lines: 0 };
    return { edits: lineEdits(this.gcode, span.byteStart, span.byteEnd, span.lineStart), lines: span.lineEnd - span.lineStart };
  }

  private plan(index: GcodeIndex, layer: number): void {
    const { layers } = index;
    const bytes = (from: number, to: number): number => (layers[to]?.byteEnd ?? 0) - (layers[from]?.byteStart ?? 0);
    let first = layer;
    let last = layer;
    for (let grown = true; grown; ) {
      grown = false;
      if (first > 0 && bytes(first - 1, last) <= REPLAY_BYTES) (first--, (grown = true));
      if (last < layers.length - 1 && bytes(first, last + 1) <= REPLAY_BYTES) (last++, (grown = true));
    }
    this.traces = traceLayers(this.gcode, first, last, { index });
    this.first = first;
  }
}

/**
 * The schedule for the meter. A night log also wants to know which layer printed when; an A/B
 * test does not, and its code stays easier to scan without.
 */
function meterPlan({ report, after }: HushResult): PlanTimeline {
  const plan = planTimeline(report);
  const last = report.layers[report.layers.length - 1];
  if (report.abBlocks || !last) return plan;
  return { ...plan, progress: planProgress(report.layers.map((l) => l.startTime), last.endTime, after.toolChanges.map((c) => c.startTime)) };
}

function summarise(run: number, name: string, result: HushResult): PlateOutcome {
  const advice = sliceAdvice(result.before.index.meta, result.before.total);
  return {
    run,
    name,
    gcode: new Blob([result.output as Uint8Array<ArrayBuffer>], { type: GCODE_TYPE }),
    report: result.report,
    bins: result.before.bins,
    firmware: result.before.machine.firmware,
    slicerEstimateSec: result.before.index.meta.slicerEstimateSec,
    advice,
    presets: presetsFor(result, advice),
    simWarnings: result.after.warnings.slice(0, 50),
    meterPlan: encodePlan(meterPlan(result)),
  };
}
