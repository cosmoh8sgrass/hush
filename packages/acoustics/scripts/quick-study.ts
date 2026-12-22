/**
 * How often the quick test (normal and quiet switched by hand, eight stretches) gives an answer, and
 * how often that answer is right, on simulated sound with a known difference.
 *
 *   bun scripts/quick-study.ts [runs]     (about a minute)
 *
 * The made-up sound is that of packages/core/scripts/ab-study.ts: every layer at its own level
 * (1.5 dB standard deviation), noise that wanders by 2 dB inside a layer and 0.7 dB from second to
 * second. None of it was measured on a printer.
 */
import { abOptionsForPlan, analyzeAB, gaussianFrom, judge, planOfStretches, seededRandom, type LevelTrace, type Stretch } from '../src/index.js';

const RUNS = Number(process.argv[2] ?? 1000);
const LAYER_DB = 1.5;
const WANDER_DB = 2;
const WANDER_SECONDS = 8;
const FRAME_DB = 0.7;

console.log(`${RUNS} simulated quick tests per row\n`);
console.log('| Layers | Each stretch | True difference | A figure is shown | Mean half-width | 95 % interval holds the truth | Says "quieter" |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const layerSeconds of [8, 40]) {
  for (const seconds of [30, 60]) {
    for (const truth of [6, 3, 0]) {
      let shown = 0;
      let holds = 0;
      let width = 0;
      let quieter = 0;
      for (let seed = 1; seed <= RUNS; seed++) {
        const random = seededRandom(seed * 7919 + 13);
        const g = gaussianFrom(random);
        const stretches: Stretch[] = [];
        let t = 5;
        for (let i = 0; i < 8; i++) {
          stretches.push({ quiet: i % 2 === 1, start: t, end: t + seconds });
          // The wait after the switch, and the time an owner takes to type.
          t += seconds + 8 + 5 + 10 * random();
        }
        const levels = new Float32Array(Math.ceil(t));
        const keep = Math.exp(-1 / WANDER_SECONDS);
        let wander = g();
        let layer = LAYER_DB * g();
        const phase = random() * layerSeconds;
        for (let i = 0; i < levels.length; i++) {
          if (Math.floor((i + phase) / layerSeconds) !== Math.floor((i - 1 + phase) / layerSeconds)) layer = LAYER_DB * g();
          wander = keep * wander + Math.sqrt(1 - keep * keep) * g();
          const quiet = stretches.some((s) => s.quiet && i >= s.start - 8 && i < s.end);
          levels[i] = -40 - (quiet ? truth : 0) + layer + WANDER_DB * wander + FRAME_DB * g();
        }
        const { plan, sync } = planOfStretches(stretches, 'night');
        const trace: LevelTrace = { frameSeconds: 1, levels, agcActive: false, sync };
        const { figure } = judge(analyzeAB(trace, plan, abOptionsForPlan(plan)), [trace]);
        if (!figure) continue;
        shown++;
        width += (figure.ci95[1] - figure.ci95[0]) / 2;
        if (figure.ci95[0] <= -truth && figure.ci95[1] >= -truth) holds++;
        if (figure.ci95[1] < 0) quieter++;
      }
      const share = (n: number, of: number) => `${((100 * n) / of).toFixed(1)} %`;
      console.log(`| ${layerSeconds} s | ${seconds} s | ${truth} dB | ${share(shown, RUNS)} | ${(width / shown).toFixed(1)} dB | ${share(holds, shown)} | ${share(quieter, RUNS)} |`);
    }
  }
}
