import { describe, expect, it } from 'vitest';
import { exportRecording, importRecording, type Recording } from '@u1-hush/acoustics';
import { parseHash } from '../lib/route';
import { foundLink, readSettings } from '../pages/tool/settings';
import { sampleSpeeds } from './sample';
import { loudBands, speedBars, speedCautions, speedHeadline, speedOutcome, speedSentences } from './speedwords';

const recording = sampleSpeeds();
const outcomeOf = (over: Partial<Recording> = {}) => speedOutcome({ ...recording, ...over }, recording.plan!);

describe('what the page says about a speed check', () => {
  it('names the pick, the speeds that ring, and what softer starts take away', () => {
    const outcome = outcomeOf();
    expect(speedHeadline(outcome)).toBe('230 mm/s is about half as loud as 500.');
    const said = speedSentences(outcome).join(' ');
    expect(said).toMatch(/Loud for their speed: 140 to 160 mm\/s\. 1[46]0 mm\/s is \d dB louder than \d+, although it is slower\./);
    expect(said).toMatch(/Starting and stopping at 1,200 instead of 10,000 mm\/s² took away [4-7] dB/);
    const bars = speedBars(outcome);
    expect(bars.filter((b) => b.loud).map((b) => b.value)).toEqual([140, 160]);
    expect(bars.filter((b) => b.picked).map((b) => b.value)).toEqual([230]);
  });

  it('says the same after it was saved and opened again', () => {
    const opened = importRecording(exportRecording(recording));
    const again = speedOutcome(opened, opened.plan!);
    expect(speedHeadline(again)).toBe(speedHeadline(outcomeOf()));
    expect(speedBars(again).map((b) => Math.round(b.db))).toEqual(speedBars(outcomeOf()).map((b) => Math.round(b.db)));
  });

  it('advises nothing from levels that cannot be compared', () => {
    for (const spoiled of [outcomeOf({ agcActive: true }), outcomeOf({ moves: [{ atSeconds: 120, seconds: 1 }] })]) {
      expect(speedHeadline(spoiled)).toBe('These levels cannot be compared.');
      expect(speedSentences(spoiled)).toEqual([]);
      expect(speedBars(spoiled).some((b) => b.picked || b.loud)).toBe(false);
    }
    expect(speedCautions(outcomeOf({ agcActive: true }))[0]).toMatch(/gain control/);
    const at = Math.round((42 + recording.plan!.segments.find((s) => s.level === 'speed-500')!.start) / recording.frameSeconds);
    const holed = recording.levels.slice().fill(NaN, at, at + Math.round(13 / recording.frameSeconds));
    expect(speedCautions(outcomeOf({ levels: holed }))[0]).toMatch(/^The phone did not listen during 500 mm\/s:/);
    expect(speedCautions(outcomeOf()).join()).not.toMatch(/did not listen/);
    // Moved before the check began: nothing was heard from the first place.
    expect(outcomeOf({ moves: [{ atSeconds: 10, seconds: 1 }] }).spoiled).toBeNull();
  });
});

describe('what was found, as limits', () => {
  it('keeps out from the last speed that was not loud to the next one', () => {
    expect(loudBands(outcomeOf())).toEqual([{ from: 120, to: 180 }]);
    expect(loudBands(outcomeOf({ agcActive: true }))).toEqual([]);
  });

  it('opens the page with them, on the level the owner uses', () => {
    const { path, query } = parseHash(new URL(foundLink('https://example.org/#/meter?do=speeds', { travelSpeed: 230, avoidSpeeds: [{ from: 120, to: 180 }] }, Date.now())).hash);
    expect(path).toBe('/quiet');
    expect(readSettings(query, Date.now())).toMatchObject({ own: { base: 'night', changes: { travelSpeed: 230, avoidSpeeds: [{ from: 120, to: 180 }] } } });
  });
});
