/**
 * Sample-data engine for building and reviewing the UI before the real engine exists.
 * It is loaded only when the page URL carries `?mock=1`, and the UI shows a "sample data"
 * banner for as long as it is in use. Every number below is invented. Nothing here reads
 * the dropped file.
 */
import { encodePlan } from '@u1-hush/acoustics';
import { planAbTest, planTimeline } from '@u1-hush/core';
import type {
  AbBlock,
  EditCounts,
  FinishByOutcome,
  HushReport,
  HushWarning,
  LayerPlan,
  QuietPolicy,
  QuietWindow,
  SwitchPoint,
} from '@u1-hush/core';
import type { ExposureBins, FeatureKind, MotionStats } from '@u1-hush/sim';
import { clockMinutes, formatClockWithDay, formatDurationWords, parseClock, quietFileName, runtimeUtcOffset } from '../lib/format';
import {
  CancelledError,
  type Engine,
  type EngineOptions,
  type FileInfo,
  type HushRun,
  type LevelTable,
  type PlateOutcome,
  type QuietLevelId,
} from './types';

const NORMAL: QuietPolicy = {
  id: 'normal',
  label: 'Normal',
  travelSpeed: null,
  printSpeed: null,
  accel: null,
  squareCornerVelocity: null,
  zAccel: null,
  zVelocity: null,
  dockSpeed: null,
  auxFanMax: null,
  partFanMax: null,
};

/** Mirrors the level table in docs/ARCHITECTURE.md so the sample looks like the real thing. */
const LEVELS: LevelTable = {
  normal: NORMAL,
  evening: {
    ...NORMAL,
    id: 'evening',
    label: 'Evening',
    description: 'A light touch. Slower travel and gentler tool changes while people are still up.',
    travelSpeed: 300,
    printSpeed: 200,
    accel: 5000,
    squareCornerVelocity: 8,
    zAccel: 300,
    zVelocity: 20,
    dockSpeed: 300,
  },
  night: {
    ...NORMAL,
    id: 'night',
    label: 'Night',
    description: 'For while the house sleeps. Uses the Z acceleration Snapmaker recommends against the thump.',
    travelSpeed: 200,
    printSpeed: 140,
    accel: 2500,
    squareCornerVelocity: 6,
    zAccel: 200,
    zVelocity: 15,
    dockSpeed: 200,
    auxFanMax: 0.5,
  },
  silent: {
    ...NORMAL,
    id: 'silent',
    label: 'Silent',
    description: 'The most careful setting, and the slowest. For a printer near where you sleep.',
    travelSpeed: 120,
    printSpeed: 80,
    accel: 1200,
    squareCornerVelocity: 5,
    zAccel: 150,
    zVelocity: 10,
    dockSpeed: 170,
    auxFanMax: 0,
  },
};

const QUIET_ORDER: QuietLevelId[] = ['silent', 'night', 'evening'];

const BINS: ExposureBins = {
  velocity: Array.from({ length: 20 }, (_, i) => (i + 1) * 25),
  accel: [500, 1000, 2000, 3000, 5000, 7500, 10000, 15000, 20000],
};

const STOCK = { travel: 500, accel: 10000, zAccel: 500, zVelocity: 30, dockSpeed: 400, auxFan: 0.7, partFan: 0.86 };
const START_BLOCK_S = 420;
const END_BLOCK_S = 25;
const TOOL_CHANGE_S = 21;
const FIRMWARE = '2.2.0 (u1-klipper ec74215)';

interface Feature {
  kind: FeatureKind;
  /** Share of as-sliced motion time. */
  share: number;
  group: 'outer' | 'print' | 'travel';
  /** Upper bin edge in mm/s and relative weight of time spent there. */
  speeds: Array<[edge: number, weight: number]>;
  accel: number;
}

const FEATURES: Feature[] = [
  { kind: 'outer-wall', share: 0.22, group: 'outer', speeds: [[75, 1], [100, 2], [125, 2], [150, 3], [175, 4], [200, 10]], accel: 5000 },
  { kind: 'inner-wall', share: 0.2, group: 'print', speeds: [[100, 1], [150, 2], [200, 3], [250, 4], [275, 3], [300, 8]], accel: 10000 },
  { kind: 'infill', share: 0.22, group: 'print', speeds: [[150, 1], [200, 2], [250, 4], [275, 6], [300, 3]], accel: 10000 },
  { kind: 'solid-infill', share: 0.1, group: 'print', speeds: [[150, 2], [200, 4], [250, 8]], accel: 10000 },
  { kind: 'top-surface', share: 0.06, group: 'print', speeds: [[100, 2], [150, 3], [200, 8]], accel: 2000 },
  { kind: 'prime-tower', share: 0.07, group: 'print', speeds: [[25, 2], [50, 6], [100, 4], [150, 3]], accel: 5000 },
  { kind: 'bottom-surface', share: 0.05, group: 'print', speeds: [[25, 4], [50, 8], [75, 3]], accel: 500 },
  { kind: 'travel', share: 0.08, group: 'travel', speeds: [[150, 1], [200, 2], [250, 2], [300, 3], [350, 3], [400, 3], [450, 2], [500, 6]], accel: 10000 },
];

/** How one second of as-sliced motion is spent once a policy is applied. */
interface Profile {
  velocity: number[];
  accel: number[];
  /** Seconds of motion per as-sliced second. 1 for the untouched file. */
  factor: number;
  travelSeconds: number;
  byFeature: Partial<Record<FeatureKind, number>>;
  peakVelocity: number;
  peakAccel: number;
  /** Share of feed-rate lines that a cap would rewrite. */
  cappedShare: number;
}

function binIndex(edges: readonly number[], value: number): number {
  const i = edges.findIndex((edge) => value <= edge);
  return i === -1 ? edges.length - 1 : i;
}

function profileFor(policy: QuietPolicy, protectSurface: boolean): Profile {
  const velocity = BINS.velocity.map(() => 0);
  const accel = BINS.accel.map(() => 0);
  const byFeature: Partial<Record<FeatureKind, number>> = {};
  let travelSeconds = 0;
  let peakVelocity = 0;
  let peakAccel = 0;
  let cappedShare = 0;
  let extraAccelSeconds = 0;

  for (const feature of FEATURES) {
    const untouched = feature.group === 'outer' && protectSurface;
    const speedCap = untouched ? null : feature.group === 'travel' ? policy.travelSpeed : policy.printSpeed;
    const accelCap = untouched ? null : policy.accel;
    const weightSum = feature.speeds.reduce((sum, [, w]) => sum + w, 0);
    let featureSeconds = 0;

    for (const [edge, weight] of feature.speeds) {
      const seconds = (feature.share * weight) / weightSum;
      const speed = edge - 12.5;
      if (speedCap !== null && speed > speedCap) {
        // Short moves never reach cruise speed, so a cap costs less than the plain ratio of speeds.
        const slowed = seconds * (1 + 0.45 * (speed / speedCap - 1));
        const bin = binIndex(BINS.velocity, speedCap);
        velocity[bin] = (velocity[bin] ?? 0) + slowed;
        featureSeconds += slowed;
        cappedShare += seconds;
        peakVelocity = Math.max(peakVelocity, speedCap);
      } else {
        const bin = binIndex(BINS.velocity, edge);
        velocity[bin] = (velocity[bin] ?? 0) + seconds;
        featureSeconds += seconds;
        peakVelocity = Math.max(peakVelocity, edge);
      }
    }

    const accelSeconds = feature.share * 0.34;
    if (accelCap !== null && feature.accel > accelCap) {
      const longer = accelSeconds * Math.sqrt(feature.accel / accelCap);
      const bin = binIndex(BINS.accel, accelCap);
      accel[bin] = (accel[bin] ?? 0) + longer;
      extraAccelSeconds += longer - accelSeconds;
      peakAccel = Math.max(peakAccel, accelCap);
    } else {
      const bin = binIndex(BINS.accel, feature.accel);
      accel[bin] = (accel[bin] ?? 0) + accelSeconds;
      peakAccel = Math.max(peakAccel, feature.accel);
    }

    byFeature[feature.kind] = featureSeconds;
    if (feature.group === 'travel') travelSeconds = featureSeconds;
  }

  const cruise = velocity.reduce((sum, v) => sum + v, 0);
  const factor = cruise + extraAccelSeconds * 0.15;
  // Every motion second sits in exactly one speed bin, so the bins must add up to the factor.
  const scale = factor / cruise;
  return {
    velocity: velocity.map((v) => v * scale),
    accel,
    factor,
    travelSeconds: travelSeconds * scale,
    byFeature,
    peakVelocity,
    peakAccel,
    cappedShare,
  };
}

interface SamplePrint {
  layers: number;
  toolChanges: number;
  targetSeconds: number;
  seed: number;
}

const SAMPLE_PRINTS: SamplePrint[] = [
  { layers: 300, toolChanges: 180, targetSeconds: 6 * 3600, seed: 7 },
  { layers: 140, toolChanges: 46, targetSeconds: 2.2 * 3600, seed: 19 },
];

interface BaseLayer {
  z: number;
  motion: number;
  toolChanges: number;
}

function baseLayers(print: SamplePrint): BaseLayer[] {
  let state = print.seed;
  const noise = (): number => {
    // Fixed-seed generator: the sample must look the same on every visit.
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const bandStart = Math.floor(print.layers * 0.1);
  const bandEnd = Math.floor(print.layers * 0.7);
  const perLayer = print.toolChanges / Math.max(1, bandEnd - bandStart);
  let owed = 0;
  let given = 0;
  const raw = Array.from({ length: print.layers }, (_, i) => {
    const u = i / print.layers;
    const shape = 1.3 - 0.75 * u + 0.25 * Math.sin(u * Math.PI * 3);
    let toolChanges = 0;
    if (i >= bandStart && i < bandEnd) {
      owed += perLayer;
      toolChanges = Math.min(print.toolChanges - given, Math.floor(owed + 1e-9) - given);
      given += toolChanges;
    }
    return { weight: shape * (0.8 + 0.4 * noise()), toolChanges };
  });
  const motionTotal = print.targetSeconds - START_BLOCK_S - END_BLOCK_S - given * TOOL_CHANGE_S;
  const weightTotal = raw.reduce((sum, r) => sum + r.weight, 0);
  return raw.map((r, i) => ({
    z: Number(((i + 1) * 0.2).toFixed(2)),
    motion: (motionTotal * r.weight) / weightTotal,
    toolChanges: r.toolChanges,
  }));
}

function insideWindow(minuteOfDay: number, window: QuietWindow, margin: number): boolean {
  const start = parseClock(window.start);
  const end = parseClock(window.end);
  if (start === null || end === null) return false;
  const length = (end > start ? end - start : end + 1440 - start) + 2 * margin;
  if (length >= 1440) return true;
  const from = (((start - margin) % 1440) + 1440) % 1440;
  return (((minuteOfDay - from) % 1440) + 1440) % 1440 < length;
}

interface Schedule {
  layers: LayerPlan[];
  quietMotion: number;
  normalMotion: number;
  quietToolChanges: number;
  quietSeconds: number;
  quietSecondsBefore: number;
  total: number;
  abBlocks: AbBlock[] | null;
}

function schedule(
  base: BaseLayer[],
  policy: QuietPolicy,
  profile: Profile,
  options: EngineOptions,
  startAt: number,
  offset: number,
): Schedule {
  const margin = options.marginMinutes ?? 10;
  const windows = options.quietHours ?? [];
  const dockExtra = policy.dockSpeed === null ? 0 : 14 * (STOCK.dockSpeed / policy.dockSpeed - 1) * 0.2;
  const normalTimes = base.map((layer) => layer.motion + layer.toolChanges * TOOL_CHANGE_S);
  const quietTimes = base.map((layer) => layer.motion * profile.factor + layer.toolChanges * (TOOL_CHANGE_S + dockExtra));

  const spans = options.abTest ? planAbTest({ lead: 0, normal: normalTimes, quiet: quietTimes, tail: 0 }).blocks : null;
  const abQuiet = new Set<number>();
  for (const span of spans ?? []) {
    if (span.quiet) for (let i = span.firstLayer; i <= span.lastLayer; i++) abQuiet.add(i);
  }

  const layers: LayerPlan[] = [];
  let t = START_BLOCK_S;
  let quietMotion = 0;
  let normalMotion = 0;
  let quietToolChanges = 0;
  let quietSeconds = 0;
  let quietSecondsBefore = 0;

  base.forEach((layer, index) => {
    const normalDuration = normalTimes[index] ?? 0;
    let quiet: boolean;
    if (spans) {
      quiet = abQuiet.has(index);
    } else if (windows.length === 0) {
      quiet = true;
    } else {
      // Sampled each minute across the layer: any minute inside a window makes the layer quiet.
      quiet = false;
      for (let s = t; s <= t + normalDuration + 59 && !quiet; s += 60) {
        const at = startAt + Math.min(s, t + normalDuration) * 1000;
        quiet = windows.some((w) => insideWindow(clockMinutes(at, offset), w, margin));
      }
    }
    const duration = quiet ? (quietTimes[index] ?? 0) : normalDuration;
    if (quiet) {
      quietMotion += layer.motion;
      quietToolChanges += layer.toolChanges;
      quietSeconds += duration;
      quietSecondsBefore += normalDuration;
    } else {
      normalMotion += layer.motion;
    }
    layers.push({ index, z: layer.z, level: quiet ? policy.id : 'normal', startTime: t, endTime: t + duration });
    t += duration;
  });

  const abBlocks: AbBlock[] | null = spans
    ? spans.map((span, index) => ({
        index,
        quiet: span.quiet,
        level: span.quiet ? policy.id : 'normal',
        firstLayer: span.firstLayer,
        lastLayer: span.lastLayer,
        start: layers[span.firstLayer]?.startTime ?? 0,
        end: layers[span.lastLayer]?.endTime ?? 0,
      }))
    : null;

  return { layers, quietMotion, normalMotion, quietToolChanges, quietSeconds, quietSecondsBefore, total: t + END_BLOCK_S, abBlocks };
}

interface StretchPart {
  motion: number;
  profile: Profile;
  policy: QuietPolicy;
}

function motionStats(parts: StretchPart[], toolChanges: number, toolChangeTime: number, waitTime: number, tailMotion: number): MotionStats {
  const used = parts.filter((p) => p.motion > 0);
  const add = (pick: (p: Profile) => number[], length: number): number[] =>
    Array.from({ length }, (_, i) => used.reduce((sum, p) => sum + p.motion * (pick(p.profile)[i] ?? 0), 0));
  const secondsAtVelocity = add((p) => p.velocity, BINS.velocity.length);
  const secondsAtAccel = add((p) => p.accel, BINS.accel.length);
  const motionTime = used.reduce((sum, p) => sum + p.motion * p.profile.factor, 0) + tailMotion;
  const travelTime = used.reduce((sum, p) => sum + p.motion * p.profile.travelSeconds, 0);
  const asSliced = used.reduce((sum, p) => sum + p.motion, 0);
  // Distance does not change with speed, so it is worked out from the as-sliced profile.
  const distance = asSliced * 148;
  const secondsByFeature: Partial<Record<FeatureKind, number>> = {};
  for (const feature of FEATURES) {
    secondsByFeature[feature.kind] = used.reduce((sum, p) => sum + p.motion * (p.profile.byFeature[feature.kind] ?? 0), 0);
  }
  const weighted = (pick: (p: StretchPart) => number): number =>
    asSliced > 0 ? used.reduce((sum, p) => sum + p.motion * pick(p), 0) / asSliced : 0;

  return {
    time: motionTime + toolChangeTime + waitTime,
    motionTime,
    printTime: motionTime - travelTime,
    travelTime,
    toolChangeTime,
    waitTime,
    toolChanges,
    distance,
    travelDistance: asSliced * 31,
    peakVelocity: Math.max(0, ...used.map((p) => p.profile.peakVelocity)),
    peakAccel: Math.max(0, ...used.map((p) => p.profile.peakAccel)),
    secondsAtVelocity,
    secondsAtAccel,
    accelPhases: Math.round(asSliced * 9.4),
    zReversals: Math.round(asSliced * 2.3),
    zPeakAccel: Math.max(0, ...used.map((p) => p.policy.zAccel ?? STOCK.zAccel)),
    zPeakVelocity: Math.max(0, ...used.map((p) => p.policy.zVelocity ?? STOCK.zVelocity)),
    partFanDuty: weighted((p) => Math.min(STOCK.partFan, p.policy.partFanMax ?? 1)),
    auxFanDuty: weighted((p) => Math.min(STOCK.auxFan, p.policy.auxFanMax ?? 1)),
    secondsByFeature,
  };
}

function resolvePolicy(level: EngineOptions['level']): QuietPolicy {
  return typeof level === 'string' ? LEVELS[level] : level;
}

function buildReport(print: SamplePrint, options: EngineOptions): HushReport {
  const startAt = options.startAt ?? Date.now();
  const offset = options.utcOffsetMinutes ?? runtimeUtcOffset(startAt);
  // The engine's default: outer walls are only left alone when other layers stay as sliced.
  const protectSurface = options.protectSurface ?? ((options.quietHours?.length ?? 0) > 0 && !options.abTest);
  const limitAuxFan = options.limitAuxFan ?? true;
  const base = baseLayers(print);
  const normalProfile = profileFor(NORMAL, protectSurface);
  const level = resolvePolicy(options.level);
  const asked = limitAuxFan ? level : { ...level, auxFanMax: null };

  const plan = (policy: QuietPolicy): { policy: QuietPolicy; profile: Profile; result: Schedule } => {
    const profile = profileFor(policy, protectSurface);
    return { policy, profile, result: schedule(base, policy, profile, options, startAt, offset) };
  };

  let chosen = plan(asked);
  let finishBy: FinishByOutcome | null = null;
  // A/B test mode ignores finish-by, as the engine does.
  if (options.finishBy !== undefined && !options.abTest) {
    const requested = options.finishBy;
    const finishOf = (p: typeof chosen): number => startAt + p.result.total * 1000;
    const clock = (ms: number): string => formatClockWithDay(ms, startAt, offset);
    // A custom policy has no louder neighbours to fall back to, so only built-in levels step down.
    const askedIndex = typeof options.level === 'string' ? QUIET_ORDER.indexOf(options.level) : -1;
    const candidates =
      askedIndex === -1 ? [chosen] : QUIET_ORDER.slice(askedIndex).map((id) => (id === asked.id ? chosen : plan(LEVELS[id])));
    const fitting = candidates.find((c) => finishOf(c) <= requested);
    const last = candidates[candidates.length - 1] ?? chosen;
    chosen = fitting ?? last;
    const met = fitting !== undefined;
    const late = formatDurationWords((finishOf(chosen) - requested) / 1000);
    finishBy = {
      requested,
      met,
      levelUsed: chosen.policy.id,
      note: !met
        ? `No level finishes by ${clock(requested)}. ${chosen.policy.label} is the fastest quiet level and it finishes at ${clock(finishOf(chosen))}, ${late} late.`
        : chosen.policy.id === asked.id
          ? `${asked.label} finishes by ${clock(requested)} with ${formatDurationWords((requested - finishOf(chosen)) / 1000)} to spare.`
          : `${asked.label} would finish after ${clock(requested)}, so the quiet stretch uses ${chosen.policy.label} instead.`,
    };
  }

  const { policy, profile, result } = chosen;
  const totalToolChanges = base.reduce((sum, l) => sum + l.toolChanges, 0);
  const totalMotion = base.reduce((sum, l) => sum + l.motion, 0);
  const quietTcTime = result.quietSeconds - result.quietMotion * profile.factor;
  const normalTcTime = (totalToolChanges - result.quietToolChanges) * TOOL_CHANGE_S;

  const beforeStats = motionStats(
    [{ motion: totalMotion, profile: normalProfile, policy: NORMAL }],
    totalToolChanges,
    totalToolChanges * TOOL_CHANGE_S,
    START_BLOCK_S,
    END_BLOCK_S,
  );
  const afterStats = motionStats(
    [
      { motion: result.normalMotion, profile: normalProfile, policy: NORMAL },
      { motion: result.quietMotion, profile, policy },
    ],
    totalToolChanges,
    normalTcTime + quietTcTime,
    START_BLOCK_S,
    END_BLOCK_S,
  );
  const quietStretch =
    result.quietMotion > 0
      ? {
          before: motionStats(
            [{ motion: result.quietMotion, profile: normalProfile, policy: NORMAL }],
            result.quietToolChanges,
            result.quietToolChanges * TOOL_CHANGE_S,
            0,
            0,
          ),
          after: motionStats([{ motion: result.quietMotion, profile, policy }], result.quietToolChanges, quietTcTime, 0, 0),
        }
      : null;
  // Travel is the fastest move in the sample and is always under Hush's control.
  const quietControlled = quietStretch
    ? {
        before: quietStretch.before,
        after: {
          ...quietStretch.after,
          peakVelocity: policy.travelSpeed ?? quietStretch.before.peakVelocity,
          peakAccel: policy.accel ?? quietStretch.before.peakAccel,
        },
      }
    : null;
  const outerWall = FEATURES.find((feature) => feature.group === 'outer');
  const aboveCaps: HushReport['aboveCaps'] = [];
  if (quietStretch && protectSurface && outerWall && policy.accel !== null && outerWall.accel > policy.accel) {
    aboveCaps.push({
      reason: 'protected-surface',
      note: 'Outer walls keep their sliced speed and acceleration, because "Protect surface finish" is on.',
      moves: Math.round(result.quietMotion * outerWall.share * 6),
      seconds: result.quietMotion * outerWall.share,
      peakVelocity: Math.max(...outerWall.speeds.map(([edge]) => edge)),
      peakAccel: outerWall.accel,
    });
  }
  if (quietStretch && result.quietToolChanges > 0 && policy.accel !== null && policy.accel < 5000) {
    aboveCaps.push({
      reason: 'tool-change',
      note: 'The firmware runs its own tool-change moves at 5,000 mm/s². A file cannot lower that.',
      moves: result.quietToolChanges * 14,
      seconds: result.quietToolChanges * 6,
      peakVelocity: policy.dockSpeed ?? STOCK.dockSpeed,
      peakAccel: 5000,
    });
  }

  const switches: SwitchPoint[] = [];
  result.layers.forEach((layer, i) => {
    const previous = result.layers[i - 1];
    if (!previous || previous.level === layer.level) return;
    switches.push({
      layer: layer.index,
      z: layer.z,
      atSeconds: layer.startTime,
      atClock: startAt + layer.startTime * 1000,
      from: previous.level,
      to: layer.level,
    });
  });

  const quietLayers = result.layers.filter((l) => l.level !== 'normal').length;
  const feedRatesCapped = Math.round(result.quietMotion * 41 * profile.cappedShare);
  const accelLinesCapped = policy.accel === null ? 0 : Math.round(quietLayers * 13.5);
  const fanLinesCapped = policy.auxFanMax === null ? 0 : Math.round(quietLayers * 0.6);
  const edits: EditCounts = {
    feedRatesCapped,
    accelLinesCapped,
    toolChangesWrapped: policy.dockSpeed === null ? 0 : result.quietToolChanges,
    fanLinesCapped,
    linesInserted: quietLayers === 0 ? 0 : result.quietToolChanges * 3 + switches.length * 5 + 9,
    linesChanged: feedRatesCapped + accelLinesCapped + fanLinesCapped,
  };

  const warnings: HushWarning[] = [];
  if (quietLayers === 0) {
    warnings.push({
      code: 'no-quiet-layers',
      message: 'No layer falls inside the quiet hours, so the file is unchanged.',
    });
  } else {
    warnings.push({
      code: 'modelled-waits',
      message: 'Heating and tool-change settling times are estimates. The real finish time can differ by a few minutes.',
    });
  }
  if (policy.auxFanMax === 0) {
    warnings.push({
      code: 'aux-fan-kept',
      message: 'This print uses PETG on one tool. The auxiliary fan is capped at 30 % there instead of switched off.',
    });
  }

  const beforeTime = beforeStats.time;
  const afterTime = result.total;
  return {
    policy,
    before: { time: beforeTime, finishAt: startAt + beforeTime * 1000, stats: beforeStats },
    after: { time: afterTime, finishAt: startAt + afterTime * 1000, stats: { ...afterStats, time: afterTime } },
    timeAddedSeconds: afterTime - beforeTime,
    timeAddedPercent: ((afterTime - beforeTime) / beforeTime) * 100,
    quietSeconds: result.quietSeconds,
    quietStretch,
    quietControlled,
    aboveCaps,
    endQuiet: (result.layers[result.layers.length - 1]?.level ?? 'normal') !== 'normal',
    protectSurface,
    limitAuxFan,
    layers: result.layers,
    switches,
    edits,
    finishBy,
    warnings,
    startAt,
    utcOffsetMinutes: offset,
    abBlocks: result.abBlocks,
  };
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new CancelledError());
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new CancelledError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function samplePlates(file: File): FileInfo {
  if (file.name.toLowerCase().endsWith('.3mf')) {
    return {
      kind: 'gcode3mf',
      fileName: file.name,
      plates: [
        { name: 'plate_1.gcode', bytes: 48_600_000 },
        { name: 'plate_2.gcode', bytes: 17_900_000 },
      ],
    };
  }
  return { kind: 'gcode', fileName: file.name, plates: [{ name: file.name, bytes: 48_600_000 }] };
}

const SAMPLE_BODY = '; Hush sample data. No file was read or rewritten.\n';

const STAGES = [
  'Reading the file',
  'Indexing layers and tool changes',
  'Simulating the print as sliced',
  'Planning the quiet stretch',
  'Rewriting speeds and limits',
  'Simulating the quiet file',
  'Writing the quiet file',
];

export const mockEngine: Engine = {
  sample: true,

  async loadLevels() {
    return LEVELS;
  },

  async inspect(file, signal) {
    await wait(250, signal);
    return samplePlates(file);
  },

  async run(file, request, hooks = {}) {
    const info = samplePlates(file);
    const names = request.plates === 'all' ? info.plates.map((p) => p.name) : request.plates;
    for (let i = 0; i < STAGES.length; i += 1) {
      hooks.onProgress?.(i / STAGES.length, STAGES[i] ?? '');
      await wait(320, hooks.signal);
    }
    hooks.onProgress?.(1, 'Done');

    const plates: PlateOutcome[] = info.plates
      .map((plate, i) => ({ plate, print: SAMPLE_PRINTS[i] ?? SAMPLE_PRINTS[0] }))
      .filter(({ plate }) => names.includes(plate.name))
      .flatMap(({ plate, print }) => {
        if (!print) return [];
        const report = buildReport(print, request.options);
        return [
          {
            name: plate.name,
            report,
            bins: BINS,
            firmware: FIRMWARE,
            slicerEstimateSec: Math.round(print.targetSeconds * 0.93),
            simWarnings: [],
            meterPlan: encodePlan(planTimeline(report)),
          },
        ];
      });
    if (plates.length === 0) throw new Error('None of the chosen plates are in this file.');

    const run: HushRun = {
      output: new Blob([SAMPLE_BODY], { type: 'text/plain' }),
      fileName: quietFileName(file.name),
      kind: info.kind,
      plates,
      sample: true,
    };
    return run;
  },

  // The result page offers no replay for sample data: there is no print behind it.
  async trace() {
    throw new Error('Sample data has no moves to replay.');
  },

  async plateGcode() {
    return new Blob([SAMPLE_BODY], { type: 'text/plain' });
  },
};
