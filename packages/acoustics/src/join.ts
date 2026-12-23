/**
 * Cutting a recording into pieces and putting the pieces back together.
 *
 * A night is long enough for a phone to run out of battery or for a browser to drop the page, so
 * the page saves what it has every minute, as slices. Joined, the slices are the same recording
 * again. A log that was interrupted and taken up again joins the same way, with a gap where
 * nothing was heard.
 */

import { THIRD_OCTAVE_BAND_COUNT } from './bands.js';
import type { BandTrace, Recording, RecordingGap, ToneTrace } from './types.js';

const flagOf = (values: readonly (boolean | 'unknown')[]): boolean | 'unknown' => (values.every((v) => v === values[0]) ? values[0]! : values.includes(true) ? true : 'unknown');

/** Seconds from `from` to `to` of a recording, as a recording of its own. Both are rounded to whole seconds. */
export function sliceRecording(recording: Recording, from: number, to: number): Recording {
  const start = Math.max(0, Math.round(from));
  const end = Math.min(Math.floor(recording.levels.length * recording.frameSeconds), Math.round(to));
  if (!(end > start)) throw new RangeError('nothing between these times');
  const { frameSeconds, bands, tones } = recording;
  const frames = (step: number, at: number): number => Math.round(at / step);
  const inside = (t: number): boolean => t >= start && t < end;
  const within = (spans: readonly RecordingGap[]): RecordingGap[] =>
    spans.flatMap((g) => {
      const a = Math.max(start, g.atSeconds);
      const b = Math.min(end, g.atSeconds + g.seconds);
      return b > a ? [{ atSeconds: a - start, seconds: b - a }] : [];
    });
  const clippedSeconds = recording.clippedSeconds.filter(inside).map((t) => t - start);
  const out: Recording = {
    ...recording,
    startedAt: new Date(Date.parse(recording.startedAt) + 1000 * start).toISOString(),
    durationSeconds: end - start,
    levels: recording.levels.slice(frames(frameSeconds, start), frames(frameSeconds, end)),
    clippedSeconds,
    // The recording holds one count for its whole length; a second that clipped held at least one such sample.
    clippedSamples: clippedSeconds.length === recording.clippedSeconds.length ? recording.clippedSamples : clippedSeconds.length,
    gaps: within(recording.gaps),
  };
  if (recording.impulses) out.impulses = recording.impulses.filter((i) => inside(i.timeSeconds)).map((i) => ({ ...i, timeSeconds: i.timeSeconds - start }));
  if (recording.moves) out.moves = within(recording.moves);
  if (recording.sync) out.sync = recording.sync.map((s) => ({ ...s, recordingSeconds: s.recordingSeconds - start }));
  if (bands) {
    const width = bands.centresHz.length;
    out.bands = { ...bands, levels: bands.levels.slice(width * frames(bands.frameSeconds, start), width * frames(bands.frameSeconds, end)) };
  }
  if (tones) {
    const range: [number, number] = [frames(tones.frameSeconds, start), frames(tones.frameSeconds, end)];
    out.tones = { ...tones, frequencyHz: tones.frequencyHz.slice(...range), prominenceDb: tones.prominenceDb.slice(...range) };
  }
  return out;
}

/** One recording from pieces of one phone, placed by the time each began. Time between two pieces becomes a gap. */
export function joinRecordings(parts: readonly Recording[]): Recording {
  const sorted = parts.filter((p) => p.levels.length > 0).sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const first = sorted[0];
  if (!first) throw new RangeError('nothing to join');
  if (sorted.length === 1) return first;
  const { frameSeconds } = first;
  if (sorted.some((p) => p.frameSeconds !== frameSeconds)) throw new RangeError('the pieces have different frame lengths');

  const zero = Date.parse(first.startedAt);
  let cursor = 0;
  const placed = sorted.map((part) => {
    // Spectra come once a second, so a piece may only start on a whole one: at most half a second from its true time.
    const at = Math.max(cursor, Math.round((Date.parse(part.startedAt) - zero) / 1000));
    const seconds = Math.ceil(part.levels.length * frameSeconds);
    const before = at - cursor;
    cursor = at + seconds;
    return { part, at, before };
  });
  const total = cursor;

  const levels = new Float32Array(Math.round(total / frameSeconds)).fill(NaN);
  const withBands = first.bands !== undefined;
  const bandStep = first.bands?.frameSeconds ?? 1;
  const width = first.bands?.centresHz.length ?? THIRD_OCTAVE_BAND_COUNT;
  const bands: BandTrace | undefined = withBands
    ? { frameSeconds: bandStep, centresHz: first.bands!.centresHz, levels: new Float32Array(width * Math.round(total / bandStep)).fill(NaN) }
    : undefined;
  const toneStep = first.tones?.frameSeconds ?? 1;
  const tones: ToneTrace | undefined = first.tones
    ? { frameSeconds: toneStep, frequencyHz: new Float32Array(Math.round(total / toneStep)).fill(NaN), prominenceDb: new Float32Array(Math.round(total / toneStep)).fill(NaN) }
    : undefined;
  const gaps: RecordingGap[] = [];
  for (const { part, at, before } of placed) {
    if (before > 0) gaps.push({ atSeconds: at - before, seconds: before });
    gaps.push(...part.gaps.map((g) => ({ ...g, atSeconds: g.atSeconds + at })));
    levels.set(part.levels, Math.round(at / frameSeconds));
    if (bands && part.bands) bands.levels.set(part.bands.levels.subarray(0, bands.levels.length - width * Math.round(at / bandStep)), width * Math.round(at / bandStep));
    if (tones && part.tones) {
      const room = tones.frequencyHz.length - Math.round(at / toneStep);
      tones.frequencyHz.set(part.tones.frequencyHz.subarray(0, room), Math.round(at / toneStep));
      tones.prominenceDb.set(part.tones.prominenceDb.subarray(0, room), Math.round(at / toneStep));
    }
  }

  const last = sorted[sorted.length - 1]!;
  const sync = placed.flatMap(({ part, at }) => (part.sync ?? []).map((s) => ({ ...s, recordingSeconds: s.recordingSeconds + at })));
  const unique = sync.filter((s, i) => sync.findIndex((o) => o.planSeconds === s.planSeconds) === i);
  return {
    ...last,
    startedAt: first.startedAt,
    durationSeconds: levels.length * frameSeconds,
    levels,
    bands,
    tones,
    gaps,
    impulses: sorted.every((p) => p.impulses) ? placed.flatMap(({ part, at }) => part.impulses!.map((i) => ({ ...i, timeSeconds: i.timeSeconds + at }))) : undefined,
    clippedSeconds: placed.flatMap(({ part, at }) => part.clippedSeconds.map((t) => t + at)),
    clippedSamples: sorted.reduce((n, p) => n + p.clippedSamples, 0),
    peak: Math.max(...sorted.map((p) => p.peak)),
    agcActive: flagOf(sorted.map((p) => p.agcActive)),
    noiseSuppressionActive: flagOf(sorted.map((p) => p.noiseSuppressionActive)),
    echoCancellationActive: flagOf(sorted.map((p) => p.echoCancellationActive)),
    plan: last.plan ?? first.plan,
    // Known for the whole only when it is known for every piece.
    moves: sorted.every((p) => p.moves) ? placed.flatMap(({ part, at }) => part.moves!.map((m) => ({ ...m, atSeconds: m.atSeconds + at }))) : undefined,
    ...(unique.length > 0 ? { sync: unique } : {}),
  };
}
