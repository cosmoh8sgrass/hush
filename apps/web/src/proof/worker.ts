import { checkInvariants, hush, LEVELS, openPrintFile, restorePrintFile, unhush } from '@u1-hush/core';
import type { QuietLevelId } from '../engine/types';
import { countMoves, sameBytes, spoil, type Count } from './audit';

declare const self: DedicatedWorkerGlobalScope;

export type CheckRequest = { type: 'check'; file: File; level: QuietLevelId } | { type: 'spoil' };

/** The answers of one check, in the order they come. */
export type CheckEvent =
  | { type: 'opened'; name: string; bytes: number; plates: number }
  | { type: 'sliced'; count: Count }
  | { type: 'quiet'; count: Count; spoiled: { line: number; was: string; now: string } | null }
  /** Every line of the quiet file held against its line in the sliced one, by code that shares nothing with the part that wrote it. */
  | { type: 'compared'; lines: number; changed: number; added: number; broken: string[]; brokenCount: number }
  | { type: 'undone'; bytes: number; same: number }
  | { type: 'done'; ms: number }
  | { type: 'failed'; message: string };

const post = (event: CheckEvent, transfer: Transferable[] = []): void => self.postMessage(event, transfer);

let last: { gcode: Uint8Array; output: Uint8Array; level: QuietLevelId; index: Parameters<typeof checkInvariants>[2]; travels: number[] } | null = null;

function judgeOutput(output: Uint8Array, spoiled: { line: number; was: string; now: string } | null): void {
  const { gcode, level, index } = last!;
  const count = countMoves(output, LEVELS[level]);
  if (!spoiled) last!.travels = count.longTravels;
  post({ type: 'quiet', count, spoiled }, [count.speeds.buffer, count.marks.buffer]);
  const { checked, violations } = checkInvariants(gcode, output, index);
  post({
    type: 'compared',
    lines: checked.lines,
    changed: checked.changedLines,
    added: checked.insertedLines,
    broken: violations.slice(0, 3).map((v) => (v.line === undefined ? v.message : `Line ${v.line}: ${v.message}`)),
    brokenCount: violations.length,
  });
  const undone = unhush(output);
  const same = sameBytes(undone, gcode);
  post({ type: 'undone', bytes: gcode.length, same: undone.length === gcode.length ? same : Math.min(same, gcode.length - 1) });
}

async function check(file: File, level: QuietLevelId): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let opened = openPrintFile(bytes, file.name);
  const restored = restorePrintFile(bytes, opened);
  if (restored) opened = openPrintFile(restored.bytes, file.name);
  const gcode = opened.plates[0]!.gcode;
  post({ type: 'opened', name: file.name, bytes: gcode.length, plates: opened.plates.length });
  const sliced = countMoves(gcode, LEVELS[level]);
  post({ type: 'sliced', count: sliced }, [sliced.speeds.buffer, sliced.marks.buffer]);
  const { output, report, before } = hush(gcode, { level, startAt: Date.now(), utcOffsetMinutes: 0 });
  last = { gcode, output, level, index: { index: before.index, quietLayers: report.layers.map((layer) => layer.level !== 'normal') }, travels: [] };
  judgeOutput(output, null);
}

self.onmessage = async ({ data }: MessageEvent<CheckRequest>) => {
  const began = performance.now();
  try {
    if (data.type === 'check') await check(data.file, data.level);
    else if (last) {
      const spoiled = spoil(last.output, last.travels);
      if (!spoiled) throw new Error('This file has no long travel that Hush slowed, so there is no good line to break.');
      judgeOutput(spoiled.output, { line: spoiled.line, was: spoiled.was, now: spoiled.now });
    }
    post({ type: 'done', ms: performance.now() - began });
  } catch (error) {
    post({ type: 'failed', message: error instanceof Error ? error.message : String(error) });
  }
};
