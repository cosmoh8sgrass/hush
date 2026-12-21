/**
 * Measures how well `analyzeAB` does on synthetic traces with known answers.
 * The numbers quoted in the README come from this script.
 *
 *   bun scripts/accuracy.ts          (about two minutes)
 *   bun scripts/accuracy.ts --quick  (a tenth of the runs)
 *
 * Synthetic traces are the method's best case: the timing really is one
 * offset and one stretch, and the noise really is what the generator says.
 * The figures bound what the arithmetic can do, not what a phone can do.
 */

import { analyzeAB, makeTestPlan, type ABOptions, type ABResult } from '../src/index.js';
import { syntheticTrace, type SyntheticTraceOptions } from '../test/synth.js';

const quick = process.argv.includes('--quick');
const scale = quick ? 0.1 : 1;

interface Case {
  label: string;
  runs: number;
  differenceDb: number;
  trace: Partial<SyntheticTraceOptions>;
  blocks?: number;
  /** Record only this share of the print, starting this far into it (both as fractions of its length). */
  partial?: { from: number; share: number };
}

const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice(7).split(',') : null;
const coverageArg = process.argv.find((a) => a.startsWith('--coverage='));
const abOptions: ABOptions = coverageArg ? { coveragePreference: Number(coverageArg.slice(11)) } : {};

function rms(values: number[]): number {
  return Math.sqrt(values.reduce((s, v) => s + v * v, 0) / Math.max(1, values.length));
}

function maxAbs(values: number[]): number {
  return values.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
}

function run(c: Case) {
  const offsetError: number[] = [];
  const stretchError: number[] = [];
  const midError: number[] = [];
  const differenceError: number[] = [];
  const ratios: number[] = [];
  let ok = 0;
  let high = 0;
  let covered = 0;
  let wrongDirection = 0;
  const runs = Math.max(5, Math.round(c.runs * scale));
  const started = performance.now();
  for (let seed = 1; seed <= runs; seed++) {
    const plan = makeTestPlan({ blocks: c.blocks ?? 22, seed });
    // Spread deterministically over the ranges an owner could produce.
    const stretch = 0.92 + 0.2 * (((seed * 104729) % 100) / 100);
    const printSeconds = stretch * plan.totalSeconds;
    const offsetSeconds = c.partial ? -c.partial.from * printSeconds : -60 + 300 * (((seed * 7919) % 100) / 100);
    const trace = syntheticTrace({
      plan,
      offsetSeconds,
      stretch,
      normalDb: -40,
      quietDb: -40 - c.differenceDb,
      noiseDb: 1,
      seed: seed + 1000,
      ...(c.partial ? { durationSeconds: c.partial.share * printSeconds } : {}),
      ...c.trace,
    });
    const result: ABResult = analyzeAB(trace, plan, abOptions);
    if (result.alignment) ratios.push(result.alignment.ratio);
    if (result.status !== 'ok' || !result.alignment || !result.difference) continue;
    ok++;
    if (result.confidence === 'high') high++;
    if (result.flags.quietLouder !== c.differenceDb < 0) wrongDirection++;
    offsetError.push(result.alignment.offsetSeconds - offsetSeconds);
    stretchError.push(result.alignment.stretch - stretch);
    midError.push(
      result.alignment.offsetSeconds + (result.alignment.stretch * plan.totalSeconds) / 2 - (offsetSeconds + (stretch * plan.totalSeconds) / 2),
    );
    differenceError.push(result.difference.meanDb - c.differenceDb);
    if (result.difference.ci95[0] <= c.differenceDb && c.differenceDb <= result.difference.ci95[1]) covered++;
  }
  const ms = (performance.now() - started) / runs;
  ratios.sort((a, b) => a - b);
  const pct = (n: number, of: number) => (of > 0 ? `${((100 * n) / of).toFixed(1)} %` : 'n/a');
  console.log(`\n${c.label}`);
  console.log(`  runs ${runs}, ${ms.toFixed(0)} ms each`);
  console.log(`  reported a difference: ${ok} (${pct(ok, runs)}), of which high confidence ${high}, wrong direction ${wrongDirection}`);
  console.log(`  fit ratio: median ${(ratios[ratios.length >> 1] ?? NaN).toFixed(2)}, largest ${(ratios[ratios.length - 1] ?? NaN).toFixed(2)}`);
  if (ok > 0) {
    console.log(`  offset error: rms ${rms(offsetError).toFixed(2)} s, worst ${maxAbs(offsetError).toFixed(2)} s`);
    console.log(`  stretch error: rms ${rms(stretchError).toFixed(5)}, worst ${maxAbs(stretchError).toFixed(5)}`);
    console.log(`  timing error at mid-print: rms ${rms(midError).toFixed(2)} s, worst ${maxAbs(midError).toFixed(2)} s`);
    console.log(`  difference error: rms ${rms(differenceError).toFixed(3)} dB, worst ${maxAbs(differenceError).toFixed(3)} dB`);
    console.log(`  95 % interval contained the true difference: ${pct(covered, ok)}`);
  }
}

const cases: Case[] = [
  { label: 'A. 6 dB step, 1 s frames, 1 dB frame noise', runs: 200, differenceDb: 6, trace: {} },
  { label: 'B. 6 dB step, 125 ms frames, 1 dB frame noise (the capture format)', runs: 100, differenceDb: 6, trace: { frameSeconds: 0.125 } },
  {
    label: 'C. 6 dB step, noise correlated over 5 s (2 dB), blocks differing by 1 dB, drift 3 dB/h',
    runs: 200,
    differenceDb: 6,
    trace: { noiseDb: 2, noiseCorrelationSeconds: 5, blockSigmaDb: 1, driftDbPerHour: 3 },
  },
  {
    label: 'D. 3 dB step, same realistic noise as C',
    runs: 200,
    differenceDb: 3,
    trace: { noiseDb: 2, noiseCorrelationSeconds: 5, blockSigmaDb: 1, driftDbPerHour: 3 },
  },
  { label: 'E. 1 dB step, 2 dB independent frame noise', runs: 200, differenceDb: 1, trace: { noiseDb: 2 } },
  { label: 'F. NO difference, 1 dB independent frame noise (every report is a false alarm)', runs: 400, differenceDb: 0, trace: {} },
  {
    label: 'G. NO difference, realistic noise as C (every report is a false alarm)',
    runs: 400,
    differenceDb: 0,
    trace: { noiseDb: 2, noiseCorrelationSeconds: 5, blockSigmaDb: 1, driftDbPerHour: 3 },
  },
  {
    label: 'H. NO difference, 10 blocks, realistic noise (every report is a false alarm)',
    runs: 400,
    differenceDb: 0,
    blocks: 10,
    trace: { noiseDb: 2, noiseCorrelationSeconds: 5, blockSigmaDb: 1, driftDbPerHour: 3 },
  },
  {
    label: 'I. 6 dB step, 10 blocks, realistic noise',
    runs: 200,
    differenceDb: 6,
    blocks: 10,
    trace: { noiseDb: 2, noiseCorrelationSeconds: 5, blockSigmaDb: 1, driftDbPerHour: 3 },
  },
  {
    label: 'J. quiet blocks 3 dB LOUDER, realistic noise',
    runs: 200,
    differenceDb: -3,
    trace: { noiseDb: 2, noiseCorrelationSeconds: 5, blockSigmaDb: 1, driftDbPerHour: 3 },
  },
  {
    label: 'K. 6 dB step, realistic noise, recording covers only the middle 60 % of the print',
    runs: 200,
    differenceDb: 6,
    partial: { from: 0.2, share: 0.6 },
    trace: { noiseDb: 2, noiseCorrelationSeconds: 5, blockSigmaDb: 1, driftDbPerHour: 3 },
  },
];

console.log(`analyzeAB on synthetic traces${quick ? ' (quick run)' : ''}`);
console.log('Plans: 22 blocks of 90 to 240 s unless stated. Offset -60 to 240 s, stretch 0.92 to 1.12.');
for (const c of cases) if (!only || only.includes(c.label[0]!)) run(c);
