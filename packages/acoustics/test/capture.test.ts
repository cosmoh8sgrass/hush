import { describe, expect, it } from 'vitest';
import { METER_CHUNK_SAMPLES, METER_WORKLET_NAME, METER_WORKLET_SOURCE, StreamAnalyzer, frameLevels } from '../src/index.js';
import { add, sine, whiteNoise } from './synth.js';

interface Posted {
  samples: Float32Array;
  wallMs: number;
}

interface Tap {
  port: { onmessage: ((event: { data: unknown }) => void) | null };
  process(inputs: Float32Array[][]): boolean;
}

/**
 * Runs the audio-thread source the way a browser does: it sees only
 * `AudioWorkletProcessor` and `registerProcessor`, and a posted buffer is
 * really transferred, which leaves the sender's array empty.
 */
function loadTap(): { tap: Tap; posted: Posted[]; name: string } {
  const posted: Posted[] = [];
  class AudioWorkletProcessor {
    port = {
      onmessage: null as ((event: { data: unknown }) => void) | null,
      postMessage: (message: Posted, transfer: ArrayBuffer[]) => {
        // A broken tap posts without end; fail instead of hanging the test run.
        if (posted.length > 10_000) throw new Error('the tap is flooding the port');
        posted.push(structuredClone(message, { transfer }));
      },
    };
  }
  let registered: { name: string; ctor: new () => Tap } | null = null;
  const register = (name: string, ctor: new () => Tap) => {
    registered = { name, ctor };
  };
  new Function('AudioWorkletProcessor', 'registerProcessor', METER_WORKLET_SOURCE)(AudioWorkletProcessor, register);
  const r = registered as { name: string; ctor: new () => Tap } | null;
  if (!r) throw new Error('the source registered no processor');
  return { tap: new r.ctor(), posted, name: r.name };
}

/** Feeds a signal in the 128-sample render quanta of Web Audio. */
function render(tap: Tap, signal: Float32Array): void {
  for (let start = 0; start + 128 <= signal.length; start += 128) {
    expect(tap.process([[signal.subarray(start, start + 128)]])).toBe(true);
  }
}

describe('audio-thread tap', () => {
  it('registers under the name the session asks for', () => {
    expect(loadTap().name).toBe(METER_WORKLET_NAME);
  });

  it('passes every sample on, once, in full chunks', () => {
    const { tap, posted } = loadTap();
    const signal = new Float32Array(128 * 400).map((_, i) => Math.sin(i * 0.01) * 0.5);
    render(tap, signal);
    expect(posted.length).toBe(Math.floor(signal.length / METER_CHUNK_SAMPLES));
    let at = 0;
    for (const message of posted) {
      expect(message.samples.length).toBe(METER_CHUNK_SAMPLES);
      expect(Array.from(message.samples)).toEqual(Array.from(signal.subarray(at, at + METER_CHUNK_SAMPLES)));
      expect(Math.abs(message.wallMs - Date.now())).toBeLessThan(60_000);
      at += METER_CHUNK_SAMPLES;
    }
  });

  it('feeds the analyzer the same levels as analysing the signal directly', () => {
    const sampleRate = 48000;
    const { tap, posted } = loadTap();
    const signal = add(whiteNoise(0.02, 3, sampleRate, 9), sine(900, 0.1, 3, sampleRate));
    render(tap, signal);
    const analyzer = new StreamAnalyzer(sampleRate);
    for (const message of posted) analyzer.push(message.samples);
    const live = analyzer.toTrace().levels;
    const reference = frameLevels(signal, sampleRate, 0.125);
    expect(live.length).toBeGreaterThanOrEqual(22);
    for (let i = 0; i < live.length; i++) expect(live[i]).toBeCloseTo(reference[i]!, 3);
  });

  it('keeps running through a quantum with no input and ends when told to stop', () => {
    const { tap, posted } = loadTap();
    expect(tap.process([[]])).toBe(true);
    expect(tap.process([])).toBe(true);
    expect(posted.length).toBe(0);
    tap.port.onmessage!({ data: 'stop' });
    expect(tap.process([[new Float32Array(128)]])).toBe(false);
  });
});
