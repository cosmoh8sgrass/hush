import { describe, expect, it } from 'vitest';
import { exportRecording, importRecording } from '@u1-hush/acoustics';
import { NO_CONDITIONS } from './conditions';
import { pictureOfChange } from './picture';
import { sampleSpeeds } from './sample';
import { changeBars, changeHeadline, changeSentences, changeText, speedChange, whatChanged } from './speedchange';

const [bare, onMat] = [sampleSpeeds(), sampleSpeeds(true)];
const desk = { ...NO_CONDITIONS, placement: 'on the shelf', under: 'desk' };
const mat = { ...desk, under: 'rubber mat' };

describe('two speed checks, before and after', () => {
  it('says what the mat did, over all and where most', () => {
    const change = speedChange(bare, desk, onMat, mat);
    const [, size] = /^The moves were ([\d.]+) dB quieter in the second check\.$/.exec(changeHeadline(change))!;
    // 3 dB at every step, and 6 and 5 dB more at the two speeds that rang.
    expect(Number(size)).toBeGreaterThan(3);
    expect(Number(size)).toBeLessThan(5);
    const said = changeSentences(change).join(' ');
    expect(said).toMatch(/Most at 1[46]0 mm\/s: \d+\.\d dB quieter\./);
    expect(said).toMatch(/Loud for their speed before: 140 to 160 mm\/s\. In the second check no speed was\./);
    expect(said).not.toMatch(/louder/);
    for (const { value, before, after } of changeBars(change, 'speeds')) expect(before, `${value} mm/s`).toBeGreaterThan(after);
  });

  it('turns round with the order', () => {
    const change = speedChange(onMat, mat, bare, desk);
    expect(changeHeadline(change)).toMatch(/louder in the second check/);
    expect(changeSentences(change).join(' ')).toMatch(/Loud for their speed only in the second check: 140 to 160 mm\/s\./);
  });

  it('makes no difference out of one check and its copy', () => {
    const change = speedChange(bare, desk, importRecording(exportRecording(bare)), desk);
    expect(changeHeadline(change)).toBe('No clear difference between the two checks.');
    expect(changeSentences(change)[0]).toMatch(/^If there is one, it lies between \d\.\d dB quieter and \d\.\d dB louder, over \d+ speeds and \d accelerations\.$/);
  });

  it('refuses what cannot be compared, and says why', () => {
    const refusedFor = (...of: Parameters<typeof speedChange>) => {
      const change = speedChange(...of);
      expect(change.contrast).toBeNull();
      expect(changeBars(change, 'speeds')).toEqual([]);
      return changeSentences(change).join(' ');
    };
    expect(refusedFor(bare, desk, onMat, { ...mat, placement: 'on the floor' })).toMatch(/not in the same spot/);
    expect(refusedFor(bare, desk, { ...onMat, userAgent: 'another phone' }, mat)).toMatch(/same phone/);
    expect(refusedFor(bare, desk, { ...onMat, agcActive: true }, mat)).toMatch(/gain control on in the second/);
    expect(refusedFor({ ...bare, moves: [{ atSeconds: 120, seconds: 1 }] }, desk, onMat, mat)).toMatch(/moved while the first check ran/);
    expect(refusedFor({ ...bare, levels: bare.levels.map(() => -60) }, desk, onMat, mat)).toMatch(/not heard in the first/);
  });

  it('names the change in what is copied and in the picture, and says that a sample is none', () => {
    expect(whatChanged(desk, mat)).toBe('Rubber mat');
    expect(whatChanged(desk, { ...mat, cover: 'off' })).toBe('Top cover: off. Rubber mat');
    expect(whatChanged(desk, { ...desk, placement: 'on the floor' })).toBe('');
    const change = speedChange(bare, desk, onMat, mat);
    const text = changeText(change, 'A paver under it');
    expect(text).toContain('Changed in between: A paver under it');
    expect(text).toMatch(/SIMULATED/);
    expect(text).toMatch(/\n140 mm\/s: −\d+\.\d dB\n/);
    expect(pictureOfChange(change, 'A paver under it')).toMatchObject({ title: 'A paver under it', blocks: expect.arrayContaining([{ kind: 'banner', text: expect.stringMatching(/SIMULATED/) }]) });
  });
});
