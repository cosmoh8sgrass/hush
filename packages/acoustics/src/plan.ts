/**
 * Helpers around the A/B plan: turning segments into alternating blocks,
 * a compact text form for links and QR codes, a built-in test plan, and a
 * check of whether a plan can be lined up unambiguously.
 */

import { base64ToBytes } from './base64.js';
import { seededRandom } from './stats.js';
import type { PlanSegment, PlanStep, PlanTimeline } from './types.js';

/** A run of consecutive segments in the same condition. Times are plan seconds. */
export interface PlanBlock {
  quiet: boolean;
  level: string;
  start: number;
  end: number;
}

/** Segments further apart than this are kept as separate blocks even in the same condition. */
const MERGE_GAP_SECONDS = 1;

/**
 * Sorts the segments and merges neighbours in the same condition, so that a
 * plan exported layer by layer becomes the normal/quiet blocks it describes.
 */
export function planBlocks(plan: PlanTimeline): PlanBlock[] {
  const segments = plan.segments
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .slice()
    .sort((a, b) => a.start - b.start);
  const blocks: PlanBlock[] = [];
  for (const s of segments) {
    const last = blocks[blocks.length - 1];
    if (last && last.quiet === s.quiet && s.start - last.end <= MERGE_GAP_SECONDS) {
      last.end = Math.max(last.end, s.end);
    } else {
      blocks.push({ quiet: s.quiet, level: s.level, start: s.start, end: s.end });
    }
  }
  return blocks;
}

export function validatePlan(value: unknown): PlanTimeline {
  const v = value as Partial<PlanTimeline> | null;
  if (!v || typeof v !== 'object' || !Array.isArray(v.segments) || typeof v.totalSeconds !== 'number') {
    throw new Error('not a plan: expected { totalSeconds, segments }');
  }
  const segments: PlanSegment[] = v.segments.map((s, i) => {
    if (!s || typeof s.start !== 'number' || typeof s.end !== 'number' || typeof s.quiet !== 'boolean') {
      throw new Error(`plan segment ${i} needs quiet, start and end`);
    }
    const level = typeof s.level === 'string' ? s.level : s.quiet ? 'quiet' : 'normal';
    return { quiet: s.quiet, level, start: s.start, end: s.end, ...(typeof s.layer === 'number' ? { layer: s.layer } : {}) };
  });
  const progress = Array.isArray(v.progress)
    ? v.progress.map((p, i): PlanStep => {
        if (!p || typeof p.layer !== 'number' || typeof p.start !== 'number') throw new Error(`plan step ${i} needs layer and start`);
        return { layer: p.layer, start: p.start, toolChanges: typeof p.toolChanges === 'number' ? p.toolChanges : 0 };
      })
    : [];
  return {
    totalSeconds: v.totalSeconds,
    ...(typeof v.firstLayerSeconds === 'number' ? { firstLayerSeconds: v.firstLayerSeconds } : {}),
    ...(v.switchedByHand === true ? { switchedByHand: true } : {}),
    ...(progress.length > 0 ? { progress } : {}),
    segments,
  };
}

const PLAN_PREFIX = 'hp2';

/**
 * Compact, URL-safe text form of a plan, short enough for a QR code:
 *
 *   hp2~<total>~<first layer>~<level>,<level>…~<segment>-<segment>…[~<step>-<step>…]
 *
 * Times are tenths of a second in base 36; the first layer's is empty when unknown.
 * A segment is `<duration>.<n|q><level index>`, preceded by `<gap>_` when it does not
 * start where the previous one ended and followed by `.<layer>` when its layer is known. Tenths of a second are ample: the analysis
 * discards 8 s around every switch. A step of the progress is `<layers>.<seconds>`, both counted
 * from the step before, and `.<tool changes>` when there are any.
 */
export function encodePlan(plan: PlanTimeline): string {
  const tenths = (seconds: number) => Math.max(0, Math.round(seconds * 10)).toString(36);
  const levels: string[] = [];
  const parts: string[] = [];
  let cursor = 0;
  for (const s of plan.segments.slice().sort((a, b) => a.start - b.start)) {
    let index = levels.indexOf(s.level);
    if (index < 0) index = levels.push(s.level) - 1;
    const start = Math.round(s.start * 10);
    const end = Math.round(s.end * 10);
    const gap = start - cursor;
    const head = gap > 0 ? `${gap.toString(36)}_` : '';
    const layer = s.layer === undefined ? '' : `.${s.layer.toString(36)}`;
    parts.push(`${head}${Math.max(0, end - start).toString(36)}.${s.quiet ? 'q' : 'n'}${index.toString(36)}${layer}`);
    cursor = end;
  }
  return [
    PLAN_PREFIX,
    tenths(plan.totalSeconds),
    plan.firstLayerSeconds === undefined ? '' : tenths(plan.firstLayerSeconds),
    levels.map((l) => encodeURIComponent(l).replace(/~/g, '%7E')).join(','),
    parts.join('-'),
    ...(plan.progress && plan.progress.length > 0 ? [encodeProgress(plan.progress)] : []),
  ].join('~');
}

function encodeProgress(steps: readonly PlanStep[]): string {
  let layer = 0;
  let second = 0;
  return steps
    .map((s) => {
      const start = Math.round(s.start);
      const text = `${(s.layer - layer).toString(36)}.${(start - second).toString(36)}${s.toolChanges > 0 ? `.${s.toolChanges.toString(36)}` : ''}`;
      layer = s.layer;
      second = start;
      return text;
    })
    .join('-');
}

function decodeProgress(text: string): PlanStep[] {
  let layer = 0;
  let start = 0;
  return text.split('-').map((part) => {
    const m = /^([0-9a-z]+)\.([0-9a-z]+)(?:\.([0-9a-z]+))?$/.exec(part);
    if (!m) throw new Error(`malformed plan step "${part}"`);
    layer += parseInt(m[1]!, 36);
    start += parseInt(m[2]!, 36);
    return { layer, start, toolChanges: m[3] ? parseInt(m[3], 36) : 0 };
  });
}

function decodeCompactPlan(text: string): PlanTimeline {
  const fields = text.split('~');
  if (fields.length !== 5 && fields.length !== 6) throw new Error('malformed plan text');
  const totalSeconds = parseInt(fields[1]!, 36) / 10;
  const firstLayerSeconds = fields[2] === '' ? undefined : parseInt(fields[2]!, 36) / 10;
  if (firstLayerSeconds !== undefined && !Number.isFinite(firstLayerSeconds)) throw new Error('malformed first layer time');
  const levels = fields[3] === '' ? [] : fields[3]!.split(',').map(decodeURIComponent);
  const segments: PlanSegment[] = [];
  let cursor = 0;
  for (const part of fields[4] === '' ? [] : fields[4]!.split('-')) {
    const m = /^(?:([0-9a-z]+)_)?([0-9a-z]+)\.([nq])([0-9a-z]+)(?:\.([0-9a-z]+))?$/.exec(part);
    if (!m) throw new Error(`malformed plan segment "${part}"`);
    const gap = m[1] ? parseInt(m[1], 36) : 0;
    const duration = parseInt(m[2]!, 36);
    const quiet = m[3] === 'q';
    const start = cursor + gap;
    const end = start + duration;
    segments.push({
      quiet,
      level: levels[parseInt(m[4]!, 36)] ?? (quiet ? 'quiet' : 'normal'),
      start: start / 10,
      end: end / 10,
      ...(m[5] ? { layer: parseInt(m[5], 36) } : {}),
    });
    cursor = end;
  }
  if (!Number.isFinite(totalSeconds)) throw new Error('malformed plan total');
  return {
    totalSeconds,
    ...(firstLayerSeconds === undefined ? {} : { firstLayerSeconds }),
    ...(fields[5] ? { progress: decodeProgress(fields[5]) } : {}),
    segments,
  };
}

/**
 * Reads a plan from text: the compact form from `encodePlan`, plain JSON, or
 * base64 / base64url of JSON. A URL is accepted too; the plan is then taken
 * from its `plan` query or fragment parameter.
 */
export function decodePlan(text: string): PlanTimeline {
  let t = text.trim();
  const param = /[?#&]plan=([^&#\s]+)/.exec(t);
  if (param) t = decodeURIComponent(param[1]!);
  if (t.startsWith(`${PLAN_PREFIX}~`)) return decodeCompactPlan(t);
  if (t.startsWith('{')) return validatePlan(JSON.parse(t));
  return validatePlan(JSON.parse(new TextDecoder().decode(base64ToBytes(t))));
}

export interface TestPlanOptions {
  /** Number of blocks, default 16. */
  blocks?: number;
  /** Shortest block in seconds, default 90. */
  minSeconds?: number;
  /** Longest block in seconds, default 240. */
  maxSeconds?: number;
  /** Seconds before the first layer, where the first block starts. Default 0. */
  leadSeconds?: number;
  /** Default 1. */
  seed?: number;
  /** Level name of the quiet blocks, default "night". */
  quietLevel?: string;
  /** Whether the first block is quiet, default false. */
  startQuiet?: boolean;
}

/**
 * An alternating plan with strongly uneven block lengths. Uneven on purpose:
 * a plan whose blocks are all about the same length fits a recording nearly
 * as well when shifted by one block, which swaps normal and quiet. A spread
 * of 90 to 150 s is not enough; 90 to 240 s is.
 */
export function makeTestPlan(options: TestPlanOptions = {}): PlanTimeline {
  const count = options.blocks ?? 16;
  const min = options.minSeconds ?? 90;
  const max = options.maxSeconds ?? 240;
  const random = seededRandom(options.seed ?? 1);
  const segments: PlanSegment[] = [];
  let t = options.leadSeconds ?? 0;
  for (let i = 0; i < count; i++) {
    const quiet = (i % 2 === 1) !== (options.startQuiet ?? false);
    const duration = Math.round(min + (max - min) * random());
    segments.push({ quiet, level: quiet ? (options.quietLevel ?? 'night') : 'normal', start: t, end: t + duration });
    t += duration;
  }
  return { totalSeconds: t, firstLayerSeconds: options.leadSeconds ?? 0, segments };
}

/**
 * Below this, the swapped fit typically scores within the margin the A/B
 * analysis needs to call the block order confirmed (measured on synthetic
 * plans of 10 and 22 blocks; see scripts/accuracy.ts).
 */
const REGULAR_SWAP_RISK = -0.6;

export interface PlanAmbiguity {
  /**
   * Most negative agreement between the plan and a shifted copy of itself,
   * −1..0. Near −1 the plan fits almost as well one block late with normal
   * and quiet swapped, so the sound alone cannot tell which blocks were quiet.
   */
  swapRisk: number;
  /** Shift in seconds at which `swapRisk` occurs. */
  swapShiftSeconds: number;
  /** True when `swapRisk` is below −0.6: block lengths should be made more uneven. */
  regular: boolean;
  blocks: number;
}

/**
 * How easily a plan can be mistaken for itself shifted in time. The agreement
 * at a shift is (seconds where labels match − seconds where they differ) over
 * the plan's total labelled time, so shifts with little overlap score near zero.
 */
export function planAmbiguity(plan: PlanTimeline): PlanAmbiguity {
  const blocks = planBlocks(plan);
  if (blocks.length < 2) return { swapRisk: 0, swapShiftSeconds: 0, regular: false, blocks: blocks.length };
  const t0 = blocks[0]!.start;
  const t1 = blocks[blocks.length - 1]!.end;
  // The comparison is quadratic in the number of samples, so long plans are sampled more coarsely.
  const step = Math.max(1, Math.ceil((t1 - t0) / 4000));
  const n = Math.max(1, Math.ceil((t1 - t0) / step));
  const label = new Int8Array(n);
  let labelled = 0;
  for (const b of blocks) {
    const from = Math.max(0, Math.floor((b.start - t0) / step));
    const to = Math.min(n, Math.ceil((b.end - t0) / step));
    for (let i = from; i < to; i++) label[i] = b.quiet ? -1 : 1;
  }
  for (let i = 0; i < n; i++) if (label[i] !== 0) labelled++;
  let shortest = Infinity;
  for (const b of blocks) shortest = Math.min(shortest, b.end - b.start);
  let swapRisk = 0;
  let swapShiftSeconds = 0;
  // Shifts under half the shortest block are the main peak itself, not an alternative.
  for (let shift = Math.max(1, Math.floor(shortest / 2 / step)); shift < n; shift++) {
    let sum = 0;
    for (let i = 0; i + shift < n; i++) sum += label[i]! * label[i + shift]!;
    const agreement = sum / labelled;
    if (agreement < swapRisk) {
      swapRisk = agreement;
      swapShiftSeconds = shift * step;
    }
  }
  return { swapRisk, swapShiftSeconds, regular: swapRisk < REGULAR_SWAP_RISK, blocks: blocks.length };
}
