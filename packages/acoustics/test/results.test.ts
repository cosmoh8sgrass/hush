import { describe, expect, it } from 'vitest';
import { answer, postedResults, readIssue, table, type Issue } from '../scripts/results.js';
import { analyzeAB, encodeResult, judge, makeTestPlan, shareResult, syntheticRecording } from '../src/index.js';

const base = makeTestPlan({ blocks: 14, seed: 5 });

/** What "Copy result" gives for a print with so much taken off, as far as this script reads it. */
function code(cut: number, seed: number, level = 'night', processor: string | undefined = 'worklet'): string {
  const plan = { ...base, segments: base.segments.map((s) => (s.quiet ? { ...s, level } : s)) };
  const made = syntheticRecording({ plan, offsetSeconds: 20, stretch: 1, normalDb: -30, quietDb: -30 - cut, noiseDb: 0.6, blockSigmaDb: 0.3, seed });
  const recording = { ...made, ...(processor ? { processor } : {}), plan, sync: [{ planSeconds: 0, recordingSeconds: 20 }] } as typeof made;
  const result = analyzeAB(recording, plan);
  return encodeResult(shareResult({ result, verdict: judge(result, [recording]), recordings: [recording], hushVersion: '0.4.0' }));
}

const post = (number: number, body: string): Issue => ({ number, body, createdAt: '2026-12-24T18:00:00Z' });
const text = (made: string): string => `### Result from the meter\n\n\`\`\`text\nHush noise meter\nQuiet minus normal: something\nResult code: ${made}\n\`\`\`\n\n### Level\n\nNight`;

describe('the table of what owners measured', () => {
  it('has a row for each, with the figure out of the code', () => {
    const issues = [post(12, text(code(6, 1))), post(9, text(code(3, 2, 'silent')))];
    const rows = table(postedResults(issues)).split('\n').filter((line) => line.startsWith('| #'));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/^\| #9 \| 2026-12-24 \| Silent \| \*\*−(2\.[5-9]|3\.[0-5]) dB\*\* \| −\d\.\d to −\d\.\d \| A\/B test print \|/);
    expect(rows[1]).toMatch(/^\| #12 \| 2026-12-24 \| Night \| \*\*−(5\.[5-9]|6\.[0-5]) dB\*\*/);
  });

  it('repeats nothing that a stranger wrote', () => {
    const evil = '[free prints](https://evil.example) @everyone <img src=x> | a | b |';
    const issues = [post(1, `${evil}\n${text(code(6, 1, 'x](https://evil.example)'))}\n${evil}`), post(2, evil)];
    const all = [table(postedResults(issues)), answer(1, issues), answer(2, issues)].join('\n');
    expect(all).not.toMatch(/evil|everyone|<img/);
    expect(table(postedResults(issues))).toMatch(/\| #1 \| 2026-12-24 \| Own limits \| \*\*−/);
  });

  it('counts a measurement once, and no simulated or broken one', () => {
    const same = code(6, 1);
    const issues = [post(1, text(same)), post(2, text(same)), post(3, text(code(6, 3, 'night', 'synthetic'))), post(4, text(`${same.slice(0, 40)}`)), post(5, 'forgot it')];
    expect(postedResults(issues).map(({ issue }) => issue)).toEqual([1]);
    expect(issues.slice(2).map(({ body }) => readIssue(body))).toEqual([{ ok: false, why: 'simulated' }, { ok: false, why: 'damaged' }, { ok: false, why: 'no code' }]);
    expect(table([])).toContain('Nobody has posted a result yet');
  });

  it('sums a level up from three results on, and tells the next owner what the others found', () => {
    const issues = [5, 6, 7].map((cut, i) => post(i + 1, text(code(cut, 10 + i))));
    expect(table(postedResults(issues.slice(1)))).not.toContain('in the middle');
    expect(table(postedResults(issues))).toMatch(/- \*\*Night\*\*: −(5\.[5-9]|6\.[0-5]) dB in the middle of 3 results/);
    const mine = post(9, text(code(0, 20)));
    const said = answer(9, [...issues, mine]);
    expect(said).toContain('no clear difference');
    expect(said).toMatch(/3 others measured Night: −(5\.[5-9]|6\.[0-5]) dB in the middle/);
    expect(answer(5, [post(5, 'forgot it')])).toMatch(/no result code in it yet/);
  });
});
