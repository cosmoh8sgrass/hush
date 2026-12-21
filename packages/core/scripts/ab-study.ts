/**
 * What an owner's meter would say about each sample print, on simulated recordings with a
 * known difference. It runs the real A/B plan (`hush`), the real analysis (`analyzeAB`) and
 * the real publication rule (`judge`); only the sound is made up.
 *
 *   bun packages/core/scripts/ab-study.ts [runs]
 *
 * The made-up sound: every layer sits at its own level (1.5 dB standard deviation, because
 * layers print different things), with noise that wanders inside a layer (2 dB, 8 s) and from
 * second to second (0.7 dB). Heating takes 0.6 to 1.5 times what the plan predicts, and the owner
 * taps up to 6 s late. None of these figures was measured on a printer. The study shows
 * what the arithmetic does with sound of this kind, not what a U1 sounds like.
 */
import { readFileSync } from 'node:fs';
import { abOptionsForPlan, analyzeAB, judge, type LevelTrace, type SyncPoint } from '@u1-hush/acoustics';
import { hush, planTimeline } from '../src/index.js';

const RUNS = Number(process.argv[2] ?? 200);
const SAMPLES = ['box-1t-pla', 'duo-2t-pla-petg', 'quad-4t-pla'];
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

/** `paceError`: how far the printer's real pace may be from the plan's, as a share. */
const CASES = [
  { name: 'no tap', taps: 0, paceError: 0.01 },
  { name: 'first layer tapped', taps: 1, paceError: 0.01 },
  { name: 'first layer tapped, pace off by up to 3 %', taps: 1, paceError: 0.03 },
  { name: 'first layer and a late layer tapped, pace off by up to 3 %', taps: 2, paceError: 0.03 },
];

console.log(`${RUNS} simulated recordings per row; Night against normal\n`);
console.log('| Print | Owner did | True difference | Figure shown | Mean error | Half-width of the 95 % interval | Interval holds the truth | Says "quieter" |');
console.log('|---|---|---:|---:|---:|---:|---:|---:|');
for (const sample of SAMPLES) {
  const bytes = new Uint8Array(readFileSync(new URL(`../../../fixtures/corpus/${sample}.gcode`, import.meta.url)));
  const { report } = hush(bytes, { level: 'night', abTest: true });
  const plan = planTimeline(report);
  const { layers } = report;
  const lead = layers[0]!.startTime;
  const end = layers[layers.length - 1]!.endTime;
  const lateBlock = plan.segments[plan.segments.length - 2]!;
  for (const { name, taps, paceError } of CASES) {
    for (const truth of [3, 0]) {
      let shown = 0;
      let error = 0;
      let width = 0;
      let holds = 0;
      let quieter = 0;
      for (let seed = 1; seed <= RUNS; seed++) {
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
            db = NORMAL_DB - (layers[layer]!.level === 'normal' ? 0 : truth) + offsets[layer]!;
          }
          levels[i] = db + WANDER_DB * wander + FRAME_DB * g();
        }
        const trace: LevelTrace = { frameSeconds: 1, levels, agcActive: false, ...(sync.length > 0 ? { sync } : {}) };
        const { figure } = judge(analyzeAB(trace, plan, abOptionsForPlan(plan)), [trace]);
        if (!figure) continue;
        shown++;
        error += Math.abs(-figure.quietMinusNormalDb - truth);
        width += (figure.ci95[1] - figure.ci95[0]) / 2;
        if (figure.ci95[0] <= -truth && figure.ci95[1] >= -truth) holds++;
        if (figure.ci95[1] < 0) quieter++;
      }
      const share = (count: number, of: number): string => (of === 0 ? 'none' : `${((100 * count) / of).toFixed(0)} %`);
      const average = (sum: number): string => (shown === 0 ? 'none' : `${(sum / shown).toFixed(2)} dB`);
      console.log(
        `| ${sample}, ${plan.segments.length} blocks | ${name} | ${truth} dB | ${share(shown, RUNS)} | ${average(error)} | ${average(width)} | ${share(holds, shown)} | ${share(quieter, RUNS)} |`,
      );
    }
  }
}
