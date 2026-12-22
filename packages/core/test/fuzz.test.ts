/**
 * Hush on files nobody sliced. `HUSH_FUZZ=20000 npx vitest run test/fuzz.test.ts` tries that many, `HUSH_FUZZ_FROM` says which first.
 */
import { describe, expect, it } from 'vitest';
import { HushError } from '../src/errors.js';
import { hush } from '../src/hush.js';
import { atMost, checkResult, fasterThanSliced, primed, same, speeds, unsmoothed } from './check-result.js';
import { fuzzCase } from './fuzz.js';

const COUNT = Number(process.env['HUSH_FUZZ'] ?? 300);
const FROM = Number(process.env['HUSH_FUZZ_FROM'] ?? 1);

describe('files nobody sliced', () => {
  it(
    `${COUNT} of them are made quiet within the invariants and restored byte for byte, or refused`,
    () => {
      const problems: string[] = [];
      let quiet = 0;
      let refused = 0;
      for (let seed = FROM; seed < FROM + COUNT && problems.length < 12; seed++) {
        const { source, options } = fuzzCase(seed);
        try {
          const result = hush(source, options);
          checkResult(source, result, `seed ${seed}`);
          if (result.report.layers.some((layer) => layer.level !== 'normal')) quiet++;
          else expect(same(result.output, source), `seed ${seed}: unchanged`).toBe(true);
          const now = speeds(result.output);
          let faster = fasterThanSliced(speeds(source), now);
          if (faster.length > 0) faster = fasterThanSliced([primed(source), unsmoothed(source), unsmoothed(primed(source))].map(speeds).reduce(atMost, speeds(source)), now);
          if (faster.length > 0) problems.push(`seed ${seed}: faster than sliced: ${faster[0]}`);
        } catch (error) {
          if (error instanceof HushError) refused++;
          else problems.push(`seed ${seed}: ${(error as Error).message.split('\n').slice(0, 12).join('\n').slice(0, 700)}`);
        }
      }
      console.log(`${quiet} with quiet layers, ${refused} refused`);
      expect(problems).toEqual([]);
      expect(quiet).toBeGreaterThan(COUNT / 3);
    },
    3_600_000,
  );
});
