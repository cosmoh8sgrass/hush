import { encodePlan } from '@u1-hush/acoustics';
import { hush, HushError, LEVELS, openPrintFile, planTimeline, savePrintFile } from '@u1-hush/core';
import type { HushOptions, HushResult } from '@u1-hush/core';
import { traceLayer } from '@u1-hush/sim';
import { quietFileName } from '../lib/format';
import type { TransferredBytes, WorkerRequest, WorkerResponse } from './protocol';
import type { EngineOptions, PlateOutcome } from './types';

declare const self: DedicatedWorkerGlobalScope;

function post(message: WorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(message, transfer);
}

function describe(error: unknown): string {
  if (error instanceof Error && error.message !== '') return error.message;
  return String(error);
}

function summarise(name: string, result: HushResult): PlateOutcome {
  return {
    name,
    report: result.report,
    bins: result.before.bins,
    firmware: result.before.machine.firmware,
    slicerEstimateSec: result.before.index.meta.slicerEstimateSec,
    simWarnings: result.after.warnings.slice(0, 50),
    meterPlan: encodePlan(planTimeline(result.report)),
  };
}

async function readFile(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

/** A view over a SharedArrayBuffer cannot be transferred; copy in that unlikely case. */
function transferable(bytes: Uint8Array): TransferredBytes {
  const out = bytes.buffer instanceof ArrayBuffer ? bytes : new Uint8Array(bytes);
  return { buffer: out.buffer as ArrayBuffer, byteOffset: out.byteOffset, byteLength: out.byteLength };
}

async function inspect(file: File): Promise<void> {
  const printFile = openPrintFile(await readFile(file), file.name);
  post({
    type: 'inspected',
    info: {
      kind: printFile.kind,
      fileName: printFile.fileName,
      plates: printFile.plates.map((plate) => ({ name: plate.name, bytes: plate.gcode.byteLength })),
    },
  });
}

async function run(file: File, plates: string[] | 'all', options: EngineOptions): Promise<void> {
  post({ type: 'progress', fraction: 0, stage: 'Reading the file' });
  const original = await readFile(file);

  post({ type: 'progress', fraction: 0.03, stage: 'Opening the file' });
  const printFile = openPrintFile(original, file.name);
  const chosen = plates === 'all' ? printFile.plates : printFile.plates.filter((p) => plates.includes(p.name));
  if (chosen.length === 0) throw new Error('None of the chosen plates are in this file.');

  const replaced = new Map<string, Uint8Array>();
  // Written into a 3MF's slice info so the printer's screen shows the new time, not the slicer's.
  const predictedSeconds = new Map<string, number>();
  const outcomes: PlateOutcome[] = [];
  chosen.forEach((plate, i) => {
    // 5 % to 95 % of the bar is shared evenly between the plates.
    const span = 0.9 / chosen.length;
    const base = 0.05 + span * i;
    const suffix = chosen.length > 1 ? ` (${plate.name})` : '';
    const hushOptions: HushOptions = {
      ...options,
      onProgress: (fraction, stage) =>
        post({ type: 'progress', fraction: base + span * Math.min(1, Math.max(0, fraction)), stage: stage + suffix }),
    };
    const result = hush(plate.gcode, hushOptions);
    replaced.set(plate.name, result.output);
    predictedSeconds.set(plate.name, result.report.after.time);
    outcomes.push(summarise(plate.name, result));
  });

  post({ type: 'progress', fraction: 0.96, stage: 'Writing the quiet file' });
  const saved = transferable(savePrintFile(original, printFile, replaced, { predictedSeconds }));
  post(
    { type: 'done', ...saved, fileName: quietFileName(printFile.fileName), kind: printFile.kind, plates: outcomes },
    [saved.buffer],
  );
}

async function readPlate(file: Blob, fileName: string, plateName: string): Promise<Uint8Array> {
  const printFile = openPrintFile(await readFile(file), fileName);
  // Bare G-code has one plate, named after the file, and the quiet file has another name than the sliced one.
  const plate = printFile.kind === 'gcode' ? printFile.plates[0] : printFile.plates.find((p) => p.name === plateName);
  if (!plate) throw new Error(`${fileName} has no plate named "${plateName}".`);
  return plate.gcode;
}

async function plateGcode(file: Blob, fileName: string, plateName: string): Promise<void> {
  const bytes = transferable(await readPlate(file, fileName, plateName));
  post({ type: 'plate', ...bytes }, [bytes.buffer]);
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  const job = async (): Promise<void> => {
    switch (request.type) {
      case 'levels':
        post({ type: 'levels', levels: LEVELS });
        return;
      case 'inspect':
        return inspect(request.file);
      case 'run':
        return run(request.file, request.plates, request.options);
      case 'plate':
        return plateGcode(request.file, request.fileName, request.plate);
      case 'trace': {
        const before = traceLayer(await readPlate(request.sliced, request.slicedName, request.plate), request.layer);
        const after = traceLayer(await readPlate(request.quiet, request.quietName, request.plate), request.layer);
        post({ type: 'traced', pair: { before, after } }, [before.moves.buffer, after.moves.buffer]);
        return;
      }
    }
  };
  job().catch((error: unknown) =>
    post({ type: 'error', message: describe(error), code: error instanceof HushError ? error.code : null }),
  );
};
