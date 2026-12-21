import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HUSH_VERSION,
  THIRD_OCTAVE_CENTRES_HZ,
  analyzeAB,
  analyzeBuffer,
  buildRecording,
  compareTwoRecordings,
  decodeResult,
  encodeResult,
  judge,
  makeTestPlan,
  missingSeconds,
  planNoise,
  shareResult,
  summarise,
  syntheticRecording,
  syntheticTrace,
  type LevelTrace,
  type PlanTimeline,
  type Recording,
  type SharedResult,
  type SyntheticTraceOptions,
} from '../src/index.js';

const plan = makeTestPlan({ blocks: 22, seed: 7 });
const trace = (o: Partial<SyntheticTraceOptions> = {}): LevelTrace =>
  syntheticTrace({ plan, offsetSeconds: 37, stretch: 1.06, normalDb: -40, quietDb: -46, noiseDb: 1, ...o });

/** Blanks a stretch of a trace, as a phone that stopped listening would. */
function withGap(t: LevelTrace, fromShare: number, share: number): LevelTrace {
  const levels = Float32Array.from(t.levels);
  levels.fill(NaN, Math.floor(fromShare * levels.length), Math.floor((fromShare + share) * levels.length));
  return { ...t, levels };
}

describe('judge: when a figure may be shown', () => {
  it('shows a clean result as quiet minus normal, with the interval turned round to match', () => {
    const t = trace();
    const v = judge(analyzeAB(t, plan), [t]);
    expect(v.trust).toBe('solid');
    expect(v.blockers).toEqual([]);
    expect(v.figure!.quietMinusNormalDb).toBeCloseTo(-6, 0);
    expect(v.figure!.ci95[0]).toBeLessThan(v.figure!.quietMinusNormalDb);
    expect(v.figure!.ci95[1]).toBeGreaterThan(v.figure!.quietMinusNormalDb);
    expect(v.figure!.ci95[1]).toBeLessThan(-5);
  });

  it('shows no figure when there is no difference to find', () => {
    const t = trace({ quietDb: -40 });
    const v = judge(analyzeAB(t, plan), [t]);
    expect(v.trust).toBe('none');
    expect(v.figure).toBeNull();
    expect(v.blockers).toEqual(['not-aligned']);
  });

  it('shows no figure from too few blocks, however large the difference', () => {
    const short = makeTestPlan({ blocks: 6, seed: 3 });
    const t = syntheticTrace({ plan: short, offsetSeconds: 30, stretch: 1.02, normalDb: -40, quietDb: -48, noiseDb: 1 });
    const r = analyzeAB(t, short);
    expect(r.difference!.meanDb).toBeGreaterThan(7);
    const v = judge(r, [t]);
    expect(v.trust).toBe('none');
    expect(v.figure).toBeNull();
    expect(v.blockers).toContain('few-blocks');
  });

  it('shows no figure when it cannot tell which blocks were the quiet ones', () => {
    const regular: PlanTimeline = {
      totalSeconds: 20 * 120,
      segments: Array.from({ length: 20 }, (_, i) => ({ quiet: i % 2 === 1, level: i % 2 === 1 ? 'night' : 'normal', start: i * 120, end: (i + 1) * 120 })),
    };
    const t = syntheticTrace({ plan: regular, offsetSeconds: 37, stretch: 1.06, normalDb: -40, quietDb: -46, noiseDb: 1 });
    const v = judge(analyzeAB(t, regular), [t]);
    expect(v.trust).toBe('none');
    expect(v.figure).toBeNull();
    expect(v.blockers).toContain('order-unconfirmed');
  });

  it('shows no figure when gain control was on or the input clipped', () => {
    const agc = trace();
    agc.agcActive = true;
    expect(judge(analyzeAB(agc, plan), [agc])).toMatchObject({ trust: 'none', figure: null, blockers: ['agc-on'] });

    const clipped = trace();
    clipped.clippedSeconds = Array.from({ length: 400 }, (_, i) => 200 + i * 8);
    const v = judge(analyzeAB(clipped, plan), [clipped]);
    expect(v.figure).toBeNull();
    expect(v.blockers).toContain('clipping');
  });

  it('shows no figure when more than a tenth of the recording is missing, and keeps it for a short gap', () => {
    const base = trace();
    const short = withGap(base, 0.4, 0.05);
    const shortVerdict = judge(analyzeAB(short, plan), [short]);
    expect(shortVerdict.trust).toBe('solid');
    expect(shortVerdict.missingSeconds).toBeCloseTo(missingSeconds(short), 6);
    expect(shortVerdict.missingShare).toBeCloseTo(0.05, 2);

    const long = withGap(base, 0.4, 0.15);
    const r = analyzeAB(long, plan);
    // The analysis still measures the blocks it has; it is the rule about gaps that withholds the figure.
    expect(r.status).toBe('ok');
    const longVerdict = judge(r, [long]);
    expect(longVerdict.trust).toBe('none');
    expect(longVerdict.figure).toBeNull();
    expect(longVerdict.blockers).toContain('gaps');
  });

  it('shows no figure for a step that only just stands out', () => {
    const small = trace({ quietDb: -41 });
    const r = analyzeAB(small, plan);
    expect(r.status).toBe('ok');
    const v = judge(r, [small]);
    expect(v.figure).toBeNull();
    expect(v.blockers).toEqual(['marginal-fit']);
  });

  it('shows a figure with reservations when the doubt is about size, not about trust', () => {
    const t = trace();
    const nearRoom = judge(analyzeAB(t, plan, { backgroundDb: -47 }), [t]);
    expect(nearRoom.trust).toBe('reserved');
    expect(nearRoom.figure!.quietMinusNormalDb).toBeCloseTo(-6, 0);

    const louder = trace({ quietDb: -37 });
    const r = analyzeAB(louder, plan);
    expect(r.reasons).toContain('quiet-louder');
    const v = judge(r, [louder]);
    // A positive figure: the blocks meant to be quiet were louder, and the page must be able to say so.
    expect(v.figure!.quietMinusNormalDb).toBeGreaterThan(2);
    expect(v.figure!.ci95[0]).toBeGreaterThan(0);
  });

  it('applies the same rule to two separate recordings', () => {
    const steady = (db: number, extra: Partial<LevelTrace> & { sampleRate?: number } = {}): LevelTrace => ({
      frameSeconds: 1,
      levels: new Float32Array(600).map((_, i) => db + Math.sin(i * 1.7)),
      ...extra,
    });
    const normal = steady(-40);
    const quiet = steady(-46);
    const open = judge(compareTwoRecordings(normal, quiet), [normal, quiet]);
    expect(open.trust).toBe('reserved');
    expect(open.figure!.quietMinusNormalDb).toBeCloseTo(-6, 1);

    const sure = judge(compareTwoRecordings(normal, quiet, { backgroundDb: -70 }), [normal, quiet]);
    expect(sure.trust).toBe('solid');

    const a = steady(-40, { sampleRate: 48000, agcActive: false });
    const b = steady(-46, { sampleRate: 44100, agcActive: false });
    const mixed = judge(compareTwoRecordings(a, b, { backgroundDb: -70 }), [a, b]);
    expect(mixed.figure).toBeNull();
    expect(mixed.blockers).toEqual(['setup-differs']);

    const brief = steady(-40);
    brief.levels = brief.levels.subarray(0, 40);
    expect(judge(compareTwoRecordings(brief, quiet), [brief, quiet])).toMatchObject({ trust: 'none', blockers: ['too-short'] });
  });
});

describe('summarise: notes and cautions', () => {
  it('has no cautions for a solid result and keeps them apart from the notes otherwise', () => {
    const clean = summarise(analyzeAB(trace(), plan, { agcActive: false }));
    expect(clean.cautions).toEqual([]);
    expect(clean.notes.length).toBeGreaterThan(3);
    expect(clean.lines).toEqual(clean.notes);

    const weak = summarise(analyzeAB(trace(), plan, { agcActive: false, backgroundDb: -47 }));
    expect(weak.cautions).toHaveLength(1);
    expect(weak.cautions[0]).toContain('less than 3 dB above the background');
    expect(weak.notes.some((l) => l.includes('less than 3 dB above the background'))).toBe(false);
    expect(weak.lines).toEqual([...weak.notes, ...weak.cautions]);

    const none = summarise(analyzeAB(trace({ quietDb: -40 }), plan, { agcActive: false }));
    expect(none.cautions).toHaveLength(1);
    expect(none.cautions[0]).toContain('cannot tell these two cases apart');
  });
});

describe('simulated recordings', () => {
  const samplePlan = makeTestPlan({ blocks: 16, seed: 4 });
  const recording = syntheticRecording({
    plan: samplePlan,
    offsetSeconds: 75,
    stretch: 1.04,
    normalDb: -38,
    quietDb: -43,
    backgroundDb: -62,
    noiseDb: 1.5,
    noiseCorrelationSeconds: 4,
    thumpsPerMinute: { normal: 5, quiet: 1 },
    highBandExtraDb: 4,
    seed: 11,
  });

  it('carries the built-in difference, thumps and spectrum through the real analysis', () => {
    const r = analyzeAB(recording, samplePlan);
    expect(r.status).toBe('ok');
    expect(r.alignment!.offsetSeconds).toBeGreaterThan(70);
    expect(r.alignment!.offsetSeconds).toBeLessThan(80);
    // Thumps add a little energy to the normal blocks, so the measured step sits slightly above the 5 dB between the block levels.
    expect(r.difference!.meanDb).toBeGreaterThan(4.7);
    expect(r.difference!.meanDb).toBeLessThan(5.7);
    expect(r.normal!.impulses!.perMinute).toBeGreaterThan(3);
    expect(r.quiet!.impulses!.perMinute).toBeLessThan(2);
    const at = (hz: number) => r.spectra!.reductionDb[THIRD_OCTAVE_CENTRES_HZ.indexOf(hz)]!;
    expect(at(2000) - at(125)).toBeGreaterThan(2.5);
    expect(r.background!.source).toBe('recording-edges');
  });

  it('is marked as not from a microphone, and a shared result keeps that mark', () => {
    expect(recording.processor).toBe('synthetic');
    expect(recording.note).toBe('Simulated recording. Not a printer.');
    const r = analyzeAB(recording, samplePlan);
    const shared = shareResult({ result: r, verdict: judge(r, [recording]), recordings: [recording], hushVersion: HUSH_VERSION });
    expect(shared.capture.source).toBe('not-microphone');
    expect(decodeResult(encodeResult(shared)).capture.source).toBe('not-microphone');
  });

  it('makes noise whose levels step by exactly the ratio asked for', () => {
    const sampleRate = 8000;
    const short = makeTestPlan({ blocks: 8, minSeconds: 8, maxSeconds: 16, seed: 2 });
    const chunks = [...planNoise({ plan: short, sampleRate, leadSeconds: 6, stretch: 1.05, tailSeconds: 8, normalRms: 0.1, quietRms: 0.05, idleRms: 0.002, seed: 5 })];
    const pcm = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const chunk of chunks) {
      pcm.set(chunk, at);
      at += chunk.length;
    }
    expect(pcm.length).toBe(Math.round((6 + 1.05 * short.totalSeconds + 8) * sampleRate));
    const analysed = analyzeBuffer(pcm, sampleRate);
    const r = analyzeAB(buildRecording(analysed, { startedAt: '2000-01-01T00:00:00.000Z' }), short, { guardSeconds: 1.5, minBlockSeconds: 4 });
    expect(r.status).toBe('ok');
    expect(r.difference!.meanDb).toBeCloseTo(20 * Math.log10(2), 1);
    expect(r.alignment!.offsetSeconds).toBeGreaterThan(4);
    expect(r.alignment!.offsetSeconds).toBeLessThan(8);
  });
});

describe('result code', () => {
  const recording: Recording = syntheticRecording({
    plan,
    offsetSeconds: 37,
    stretch: 1.06,
    normalDb: -40,
    quietDb: -46,
    backgroundDb: -63,
    noiseDb: 1,
    thumpsPerMinute: { normal: 4, quiet: 1 },
    highBandExtraDb: 3,
    seed: 3,
  });
  // As a phone would have recorded it: the code must carry where a reading came from.
  recording.processor = 'worklet';
  recording.userAgent = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
  const result = analyzeAB(recording, plan);
  const shared = shareResult({ result, verdict: judge(result, [recording]), recordings: [recording], hushVersion: '1.2.3' });
  const code = encodeResult(shared);

  it('collects the figures a reading is made of', () => {
    expect(shared).toMatchObject({
      kind: 'ab',
      trust: 'solid',
      status: 'ok',
      reasons: [],
      pairs: 11,
      missingSeconds: 0,
      clippedSeconds: 0,
      hushVersion: '1.2.3',
      plan: { blocks: 22, seconds: plan.totalSeconds, quietLevel: 'night' },
      capture: { source: 'worklet', agc: 'off', noiseSuppression: 'off', echoCancellation: 'off', sampleRate: 48000, platform: 'android' },
    });
    expect(shared.difference!.db).toBeCloseTo(0 - result.difference!.meanDb, 9);
    expect(shared.normal!.blocks).toBe(11);
    expect(shared.quiet!.thumpsPerMinute).toBeLessThan(shared.normal!.thumpsPerMinute!);
    expect(shared.bandsDb).toHaveLength(24);
    expect(shared.durationSeconds).toBeCloseTo(recording.durationSeconds, 6);
  });

  it('is short, and made only of characters a forum leaves alone', () => {
    expect(code).toMatch(/^hr1~[A-Za-z0-9_-]+$/);
    expect(code.length).toBeLessThanOrEqual(120);
  });

  it('says when the owner timed the blocks, instead of a fit in the sound', () => {
    const marked = decodeResult(encodeResult({ ...shared, alignment: { offsetSeconds: 75, stretch: 1.02, ratio: null } }));
    expect(marked.alignment).toEqual({ offsetSeconds: 75, stretch: 1.02, ratio: null });
  });

  it('reads back what was written, to the stored precision', () => {
    const back = decodeResult(code);
    expect(back.kind).toBe(shared.kind);
    expect(back.trust).toBe(shared.trust);
    expect(back.status).toBe(shared.status);
    expect(back.reasons).toEqual(shared.reasons);
    expect(back.pairs).toBe(shared.pairs);
    expect(back.difference!.db).toBeCloseTo(shared.difference!.db, 2);
    expect(back.difference!.ci95[0]).toBeCloseTo(shared.difference!.ci95[0], 2);
    expect(back.difference!.ci95[1]).toBeCloseTo(shared.difference!.ci95[1], 2);
    expect(back.normal!.leqDb).toBeCloseTo(shared.normal!.leqDb, 1);
    expect(back.quiet!.leqDb).toBeCloseTo(shared.quiet!.leqDb, 1);
    expect(back.normal!.blocks).toBe(shared.normal!.blocks);
    expect(back.normal!.thumpsPerMinute).toBeCloseTo(shared.normal!.thumpsPerMinute!, 1);
    expect(back.quiet!.thumpsPerMinute).toBeCloseTo(shared.quiet!.thumpsPerMinute!, 1);
    expect(back.durationSeconds).toBe(Math.round(shared.durationSeconds));
    expect(back.backgroundDb).toBeCloseTo(shared.backgroundDb!, 1);
    expect(back.alignment!.offsetSeconds).toBe(Math.round(shared.alignment!.offsetSeconds));
    expect(back.alignment!.stretch).toBeCloseTo(shared.alignment!.stretch, 4);
    expect(back.alignment!.ratio).toBeCloseTo(shared.alignment!.ratio!, 1);
    expect(back.capture).toEqual(shared.capture);
    expect(back.plan).toEqual({ ...shared.plan!, seconds: Math.round(shared.plan!.seconds) });
    expect(back.hushVersion).toBe('1.2.3');
    for (let b = 0; b < 24; b++) expect(Math.abs(back.bandsDb![b]! - shared.bandsDb![b]!)).toBeLessThanOrEqual(0.25);
    // Decoding loses nothing further: what was read encodes to the same code.
    expect(encodeResult(back)).toBe(code);
  });

  it('is found inside a pasted post', () => {
    const post = `Here is mine, Pixel 8, about a metre away:\n\n> Quiet minus normal: -6.0 dB\n\nCode: \`${code}\`\nThanks!`;
    expect(decodeResult(post)).toEqual(decodeResult(code));
  });

  it('refuses a code that lost or changed a character, instead of reading other numbers from it', () => {
    const body = code.slice(4);
    const swapped = (i: number) => `hr1~${body.slice(0, i)}${body[i] === 'A' ? 'B' : 'A'}${body.slice(i + 1)}`;
    for (const i of [0, 5, 17, 40, body.length - 4]) expect(() => decodeResult(swapped(i))).toThrow(/damaged|cut short|unknown|cannot read/);
    expect(() => decodeResult(code.slice(0, code.length - 6))).toThrow(/damaged|cut short/);
    expect(() => decodeResult('no code in this text')).toThrow(/no result code/);
  });

  it('keeps a withheld figure marked as withheld', () => {
    const t = trace();
    const weak: Recording = { ...recording, levels: t.levels, frameSeconds: t.frameSeconds, bands: undefined, agcActive: true, granted: { autoGainControl: true } };
    const r = analyzeAB(weak, plan);
    const s = shareResult({ result: r, verdict: judge(r, [weak]), recordings: [weak], hushVersion: HUSH_VERSION });
    const back = decodeResult(encodeResult(s));
    expect(back.trust).toBe('none');
    expect(back.reasons).toEqual(['agc-on']);
    expect(back.capture.agc).toBe('on');
    // The number is kept for whoever studies weak recordings, under a trust level that says it is not a finding.
    expect(back.difference!.db).toBeCloseTo(-6, 0);
    expect(back.bandsDb).toBeNull();
  });

  it('carries a result with nothing measured, and a comparison of two recordings', () => {
    const flat = trace({ quietDb: -40 });
    const flatRecording: Recording = { ...recording, levels: flat.levels, frameSeconds: flat.frameSeconds, bands: undefined };
    const nothing = analyzeAB(flatRecording, plan);
    const none = decodeResult(encodeResult(shareResult({ result: nothing, verdict: judge(nothing, [flatRecording]), recordings: [flatRecording], hushVersion: HUSH_VERSION })));
    expect(none).toMatchObject({ trust: 'none', status: 'not-aligned', difference: null, normal: null, quiet: null, pairs: 0, reasons: ['not-aligned'] });
    expect(none.alignment).not.toBeNull();

    const steady = (db: number, userAgent: string): Recording => ({
      ...recording,
      frameSeconds: 1,
      levels: new Float32Array(600).map((_, i) => db + Math.sin(i * 1.7)),
      durationSeconds: 600,
      bands: undefined,
      plan: undefined,
      userAgent,
    });
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1';
    const a = steady(-40, iphone);
    const b = steady(-46, iphone);
    const compared = compareTwoRecordings(a, b);
    const pair: SharedResult = decodeResult(encodeResult(shareResult({ result: compared, verdict: judge(compared, [a, b]), recordings: [a, b], hushVersion: HUSH_VERSION })));
    expect(pair).toMatchObject({ kind: 'two-recordings', trust: 'reserved', reasons: ['background-unknown'], plan: null, alignment: null, durationSeconds: 1200, pairs: 0 });
    expect(pair.capture.platform).toBe('ios');
    expect(pair.difference!.db).toBeCloseTo(-6, 1);
    expect(pair.normal!.blocks).toBe(20);
    // One-second frames cannot show thumps, and the code says "none" instead of zero.
    expect(pair.normal!.thumpsPerMinute).toBeNull();
  });
});

describe('HUSH_VERSION', () => {
  it('is the version in package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(HUSH_VERSION).toBe(pkg.version);
  });
});
