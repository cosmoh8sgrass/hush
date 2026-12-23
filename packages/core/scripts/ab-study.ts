/**
 * What an owner's meter would say about each sample print, on simulated recordings with a
 * known difference. It runs the real A/B plan (`hush`), the real analysis (`analyzeAB`) and
 * the real publication rule (`judge`); only the sound is made up.
 *
 *   bun packages/core/scripts/ab-study.ts [runs]
 *
 * The study shows what the arithmetic does with sound of the kind in made-up-print.ts, not what
 * a U1 sounds like.
 */
import { readFileSync } from 'node:fs';
import { abOptionsForPlan, analyzeAB, compareLevels, judge } from '@u1-hush/acoustics';
import { hush, openPrintFile, planTimeline } from '../src/index.js';
import { madeUpRecording } from './made-up-print.js';

const RUNS = Number(process.argv[2] ?? 200);
const SAMPLES = ['box-1t-pla', 'duo-2t-pla-petg', 'quad-4t-pla'];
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
  for (const { name, taps, paceError } of CASES) {
    for (const truth of [3, 0]) {
      let shown = 0;
      let error = 0;
      let width = 0;
      let holds = 0;
      let quieter = 0;
      for (let seed = 1; seed <= RUNS; seed++) {
        const trace = madeUpRecording(report, { quieterBy: () => truth, taps, paceError, seed });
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

/** What each level takes off in the made-up sound, and the level the meter should then call enough. */
const LEVELS = ['evening', 'night', 'silent'];
const TRUTHS = [
  { takes: [2, 5, 9], enough: 'silent' },
  { takes: [2, 5, 5.5], enough: 'night' },
  { takes: [4, 4.5, 5], enough: 'evening' },
  { takes: [0, 0, 0], enough: 'none' },
];
const boxes = openPrintFile(new Uint8Array(readFileSync(new URL('../../../fixtures/levels/boxes-1t-pla.gcode.3mf', import.meta.url))), 'boxes-1t-pla.gcode.3mf').plates[0]!.gcode;
const { report: ofLevels } = hush(boxes, { level: 'night', abTest: true, abLevels: ['evening', 'night', 'silent'] });
const levelPlan = planTimeline(ofLevels);
console.log(`\nAll three levels in one print: boxes-1t-pla, ${levelPlan.segments.length} blocks, first layer tapped, pace off by up to 1 %\n`);
console.log('| Evening, Night, Silent take off | Enough | Mean error of a level | Half-width of its 95 % interval | Interval holds the truth | Calls enough: Evening | Night | Silent | none |');
console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|');
for (const { takes, enough } of TRUTHS) {
  const said = new Map<string, number>();
  let error = 0;
  let width = 0;
  let holds = 0;
  let asked = 0;
  for (let seed = 1; seed <= RUNS; seed++) {
    const trace = madeUpRecording(ofLevels, { quieterBy: (level) => takes[LEVELS.indexOf(level)]!, taps: 1, paceError: 0.01, seed });
    const result = compareLevels(analyzeAB(trace, levelPlan, abOptionsForPlan(levelPlan)), LEVELS);
    if (!result) continue;
    for (const { level, db, ci95 } of result.levels) {
      const truth = 0 - takes[LEVELS.indexOf(level)]!;
      asked++;
      error += Math.abs(db - truth);
      width += (ci95[1] - ci95[0]) / 2;
      if (ci95[0] <= truth && ci95[1] >= truth) holds++;
    }
    const name = result.enough === null ? 'none' : result.levels[result.enough]!.level;
    said.set(name, (said.get(name) ?? 0) + 1);
  }
  const share = (name: string): string => `${((100 * (said.get(name) ?? 0)) / RUNS).toFixed(0)} %`;
  console.log(
    `| ${takes.join(', ')} dB | ${enough} | ${(error / asked).toFixed(2)} dB | ${(width / asked).toFixed(2)} dB | ${((100 * holds) / asked).toFixed(0)} % | ${[...LEVELS, 'none'].map(share).join(' | ')} |`,
  );
}
