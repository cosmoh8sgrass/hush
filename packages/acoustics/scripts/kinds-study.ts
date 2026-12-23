/**
 * How well the meter splits a sound into steady, movement and knocks, on made-up printers whose
 * parts are known. Prints the table in the README. About a minute.
 *
 *   bun scripts/kinds-study.ts
 */
import { frameLevels, leq, printerSound, soundKinds, StreamAnalyzer, type PrinterSoundOptions } from '../src/index.js';

const SAMPLE_RATE = 24_000;
const SECONDS = 120;

const CASES: [string, Partial<PrinterSoundOptions>][] = [
  ['A fan alone', { motorRms: 0 }],
  ['Fast motors over a soft fan', { fanRms: 0.005, motorRms: 0.02, speed: 500 }],
  ['Slow motors under a fan', { fanRms: 0.02 }],
  ['Knocks over soft motors', { fanRms: 0.005, motorRms: 0.002, knocksPerMinute: 20, knockPeak: 0.5 }],
  ['All three', { knocksPerMinute: 10, knockPeak: 0.3 }],
  ['Motors that never stop', { stopEvery: Infinity }],
];

const energy = (part: Float32Array): number => {
  const db = leq(frameLevels(part, SAMPLE_RATE));
  return db > -200 ? Math.pow(10, db / 10) : 0;
};
const percent = (share: number): string => `${Math.round(100 * share)} %`;

console.log('| Made-up printer | Fan: true, heard as steady | Motors: true, heard as movement | Knocks: true, heard |');
console.log('| --- | ---: | ---: | ---: |');
for (const [name, options] of CASES) {
  const sound = printerSound({ sampleRate: SAMPLE_RATE, seconds: SECONDS, fanRms: 0.01, motorRms: 0.01, speed: 200, stopEvery: 15, knocksPerMinute: 0, knockPeak: 0, ...options });
  const [fan, motor, knocks] = [energy(sound.fan), energy(sound.motor), energy(sound.knocks)];
  const all = fan + motor + knocks;
  const analyzer = new StreamAnalyzer(SAMPLE_RATE);
  analyzer.push(sound.fan.map((v, i) => v + sound.motor[i]! + sound.knocks[i]!));
  const { shares } = soundKinds(analyzer.toTrace())!;
  console.log(`| ${name} | ${percent(fan / all)}, ${percent(shares.steady)} | ${percent(motor / all)}, ${percent(shares.movement)} | ${percent(knocks / all)}, ${percent(shares.knocks)} |`);
}
