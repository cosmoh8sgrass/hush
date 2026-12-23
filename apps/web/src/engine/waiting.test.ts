import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openPrintFile, restorePrintFile, waitOf } from '@u1-hush/core';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { DeskWork } from './desk';
import type { DeskEvent } from './protocol';
import type { HushRun } from './types';
import { addWait } from './waiting';

const NOON = Date.UTC(2026, 11, 22, 12, 0);
const bytes = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());

/** The quiet file of a real slice, made the way the page makes it. */
async function made(name: string): Promise<{ sliced: Uint8Array; run: HushRun }> {
  const sliced = new Uint8Array(readFileSync(fileURLToPath(new URL(`../../../../fixtures/corpus/${name}`, import.meta.url))));
  const events: DeskEvent[] = [];
  const desk = new DeskWork((event) => events.push(event));
  await desk.open(new File([sliced], name));
  const plates = openPrintFile(sliced, name).plates.map((plate) => plate.name);
  desk.take({ type: 'make', id: 1, plates, options: { level: 'night', startAt: NOON, utcOffsetMinutes: 0 } });
  while (await desk.step());
  const last = events.find((event) => event.type === 'made');
  if (last?.type !== 'made') throw new Error(JSON.stringify(events));
  return { sliced, run: last.run };
}

describe('a quiet file for a printer that waits', () => {
  it('makes every plate of a 3MF wait, tells the printer the longer time, and gives the slice back when undone', async () => {
    const { sliced, run } = await made('box-1t-pla.gcode.3mf');
    const waiting = await addWait(run, 8 * 3600);
    const output = await bytes(waiting.output);
    const file = openPrintFile(output, run.fileName);
    expect(file.plates.map((plate) => waitOf(plate.gcode))).toEqual([8 * 3600]);
    expect(await bytes(waiting.plates[0]!.gcode)).toEqual(file.plates[0]!.gcode);

    const seconds = (packed: Uint8Array): number => Number(/key="prediction"\s+value="(\d+)"/.exec(strFromU8(unzipSync(packed)['Metadata/slice_info.config']!))?.[1]);
    expect(seconds(output) - seconds(await bytes(run.output))).toBe(8 * 3600);
    const restored = restorePrintFile(output, file)!;
    expect(openPrintFile(restored.bytes, run.fileName).plates[0]!.gcode).toEqual(openPrintFile(sliced, run.fileName).plates[0]!.gcode);
  }, 60_000);

  it('makes plain G-code wait, also when nothing in it was slowed', async () => {
    const { sliced, run } = await made('box-1t-pla.gcode');
    const asSliced: HushRun = { ...run, output: new Blob([sliced as Uint8Array<ArrayBuffer>]), plates: run.plates.map((plate) => ({ ...plate, gcode: new Blob([sliced as Uint8Array<ArrayBuffer>]) })) };
    for (const before of [run, asSliced]) {
      const after = await addWait(before, 600);
      expect(waitOf(await bytes(after.output))).toBe(600);
      expect(after.output).toBe(after.plates[0]!.gcode);
    }
  }, 60_000);
});
