import { encodePlan } from '@u1-hush/acoustics';
import { HushError, HushSession, openPrintFile, planTimeline, QUIET_ORDER, savePrintFile } from '@u1-hush/core';
import type { HushResult, PrintFile } from '@u1-hush/core';
import { traceLayer } from '@u1-hush/sim';
import { quietFileName } from '../lib/format';
import type { DeskEvent, DeskRequest } from './protocol';
import type { MeasureRequest, PlateOutcome, QuietLevelId, RunRequest } from './types';

const GCODE_TYPE = 'text/x.gcode';

interface Making extends RunRequest {
  id: number;
  done: Array<{ outcome: PlateOutcome; output: Uint8Array }>;
}

type Request<T extends DeskRequest['type']> = Extract<DeskRequest, { type: T }>;

/**
 * The work on one file, cut into steps of one simulation or less, so that a newer question never
 * waits for more than one of them. What the owner is looking at comes first, then the file they
 * may download, then a layer to replay, then everything they may ask next.
 */
export class DeskWork {
  private bytes = new Uint8Array();
  private file: PrintFile | null = null;
  private readonly sessions = new Map<string, HushSession>();
  private readonly told = new Set<string>();
  private measuring: MeasureRequest | null = null;
  private making: Making | null = null;
  private tracing: Request<'trace'> | null = null;
  /** The quiet plate read last, because a dragged layer slider asks for the same one many times. */
  private replayed: { run: number; plate: string; bytes: Uint8Array } | null = null;

  constructor(private readonly post: (event: DeskEvent, transfer?: Transferable[]) => void) {}

  async open(file: File): Promise<void> {
    await this.guard(null, async () => {
      this.bytes = new Uint8Array(await file.arrayBuffer());
      this.file = openPrintFile(this.bytes, file.name);
      this.post({
        type: 'opened',
        info: {
          kind: this.file.kind,
          fileName: this.file.fileName,
          plates: this.file.plates.map((plate) => ({ name: plate.name, bytes: plate.gcode.byteLength })),
        },
      });
    });
  }

  /** Take a request. Nothing is worked out here; `step` does that. */
  take(request: Exclude<DeskRequest, { type: 'open' }>): void {
    if (request.type === 'measure') this.measuring = request;
    else if (request.type === 'make') this.making = { id: request.id, plates: request.plates, options: request.options, done: [] };
    else this.tracing = request;
  }

  /** Do one piece of work. False when there is none left. */
  async step(): Promise<boolean> {
    if (!this.file) return false;
    const work = this.next();
    if (!work) return false;
    await work();
    return true;
  }

  private next(): (() => Promise<void>) | null {
    const { measuring, making, tracing } = this;
    if (measuring) {
      const first = this.unmeasured(measuring, [measuring.level], [measuring.protectSurface], true);
      if (first) return first;
    }
    if (making) return () => this.guard(making.id, () => this.makeSome(making));
    if (tracing) return () => this.guard(tracing.id, () => this.traceOne(tracing));
    if (measuring) return this.unmeasured(measuring, QUIET_ORDER, [measuring.protectSurface, !measuring.protectSurface], false);
    return null;
  }

  /** The first simulation of `measuring` that has not been told to the page. */
  private unmeasured(measuring: MeasureRequest, levels: readonly QuietLevelId[], protects: readonly boolean[], awaited: boolean): (() => Promise<void>) | null {
    const { limitAuxFan, force } = measuring;
    const report = (base: number, stage: string) => (awaited ? (f: number) => this.post({ type: 'progress', fraction: base + f / 2, stage }) : undefined);
    for (const plate of measuring.plates) {
      if (!this.told.has(plate)) {
        return () =>
          this.guard(null, () => {
            if (awaited) this.post({ type: 'progress', fraction: 0, stage: 'Planning the print as sliced' });
            const session = this.session(plate);
            session.check(force);
            const sliced = session.slicedTimes(report(0, 'Planning the print as sliced'));
            this.told.add(plate);
            this.post({ type: 'measured', measured: { plate, sliced } });
          });
      }
      for (const protectSurface of protects) {
        for (const level of levels) {
          const key = JSON.stringify([plate, level, protectSurface, limitAuxFan]);
          if (this.told.has(key)) continue;
          return () =>
            this.guard(null, () => {
              const quiet = this.session(plate).quietTimes(level, { protectSurface, limitAuxFan }, report(0.5, 'Planning it again, quiet'));
              this.told.add(key);
              this.post({ type: 'measured', measured: { plate, level, protectSurface, limitAuxFan, quiet } });
            });
        }
      }
    }
    return null;
  }

  private async makeSome(making: Making): Promise<void> {
    const file = this.file as PrintFile;
    const name = making.plates[making.done.length];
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
    const output = plain ?? new Blob([savePrintFile(this.bytes, file, outputs, { predictedSeconds }) as Uint8Array<ArrayBuffer>], { type: 'model/3mf' });
    this.post({
      type: 'made',
      run: { id: making.id, output, fileName: quietFileName(file.fileName), kind: file.kind, plates: making.done.map(({ outcome }) => outcome) },
    });
  }

  private async traceOne({ id, run, plate, quiet, layer }: Request<'trace'>): Promise<void> {
    this.tracing = null;
    if (this.replayed?.run !== run || this.replayed.plate !== plate) this.replayed = { run, plate, bytes: new Uint8Array(await quiet.arrayBuffer()) };
    const before = traceLayer(this.plate(plate), layer);
    const after = traceLayer(this.replayed.bytes, layer);
    this.post({ type: 'traced', id, pair: { before, after } }, [before.moves.buffer, after.moves.buffer]);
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

function summarise(run: number, name: string, result: HushResult): PlateOutcome {
  return {
    run,
    name,
    gcode: new Blob([result.output as Uint8Array<ArrayBuffer>], { type: GCODE_TYPE }),
    report: result.report,
    bins: result.before.bins,
    firmware: result.before.machine.firmware,
    slicerEstimateSec: result.before.index.meta.slicerEstimateSec,
    simWarnings: result.after.warnings.slice(0, 50),
    meterPlan: encodePlan(planTimeline(result.report)),
  };
}
