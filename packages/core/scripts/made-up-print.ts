/**
 * A recording of a print that never happened: what a phone might hear of a Hush test print, with
 * the difference between the levels known. The real plan decides when each block is heard; only
 * the sound is made up.
 *
 * Every layer sits at its own level (1.5 dB standard deviation, because layers print different
 * things), with noise that wanders inside a layer (2 dB, 8 s) and from second to second (0.7 dB).
 * Heating takes 0.6 to 1.5 times what the plan predicts, and the owner taps up to 6 s late. None
 * of these figures was measured on a printer.
 */
import type { LevelTrace, SyncPoint } from '@u1-hush/acoustics';
import { planTimeline, type HushReport } from '../src/index.js';

const LAYER_DB = 1.5;
const WANDER_DB = 2;
const WANDER_SECONDS = 8;
const FRAME_DB = 0.7;
const NORMAL_DB = -40;

function uniformFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MadeUp {
  /** How much quieter than normal a level is, dB. */
  quieterBy: (level: string) => number;
  /** 0: none. 1: at the first layer. 2: at a late block too. */
  taps: number;
  /** How far the printer's real pace may be from the plan's, as a share. */
  paceError: number;
  seed: number;
}

export function madeUpRecording(report: HushReport, { quieterBy, taps, paceError, seed }: MadeUp): LevelTrace {
  const plan = planTimeline(report);
  const { layers } = report;
  const lead = layers[0]!.startTime;
  const end = layers[layers.length - 1]!.endTime;
  const lateBlock = plan.segments[plan.segments.length - 2]!;
  const u = uniformFrom(seed * 7919 + 13);
  const g = (): number => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const pace = 1 + paceError * (2 * u() - 1);
  const printStart = 30 + 120 * u();
  const firstLayerAt = printStart + lead * (0.6 + 0.9 * u());
  const when = (planSeconds: number): number => firstLayerAt + (planSeconds - lead) * pace;
  const sync: SyncPoint[] = [];
  if (taps > 0) sync.push({ planSeconds: lead, recordingSeconds: when(lead) + 6 * u() });
  if (taps > 1) sync.push({ planSeconds: lateBlock.start, recordingSeconds: when(lateBlock.start) + 6 * u() });
  const offsets = layers.map(() => LAYER_DB * g());
  const levels = new Float32Array(Math.floor(when(end) + 60));
  const keep = Math.exp(-1 / WANDER_SECONDS);
  let wander = g();
  let layer = 0;
  for (let i = 0; i < levels.length; i++) {
    const planSeconds = lead + (i + 0.5 - firstLayerAt) / pace;
    wander = keep * wander + Math.sqrt(1 - keep * keep) * g();
    let db = NORMAL_DB - 20;
    if (i > printStart && planSeconds < lead) db = NORMAL_DB - 5;
    if (planSeconds >= lead && planSeconds < end) {
      while (layers[layer + 1] && layers[layer + 1]!.startTime <= planSeconds) layer++;
      const { level } = layers[layer]!;
      db = NORMAL_DB - (level === 'normal' ? 0 : quieterBy(level)) + offsets[layer]!;
    }
    levels[i] = db + WANDER_DB * wander + FRAME_DB * g();
  }
  return { frameSeconds: 1, levels, agcActive: false, ...(sync.length > 0 ? { sync } : {}) };
}
