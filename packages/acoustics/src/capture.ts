/**
 * Capture controller for browsers. The only file in the package that touches
 * browser APIs, and deliberately thin: it opens the microphone, moves samples
 * from the audio thread to `StreamAnalyzer`, and forwards what the analyzer
 * reports. All signal processing and all judgement live in the pure modules.
 *
 * Audio samples are analysed as they arrive and then dropped. Nothing here
 * stores, encodes or sends audio.
 */

import { StreamAnalyzer, type AnalyzerOptions, type FastFrame, type SecondFrame } from './analyzer.js';
import { assessCheck, type AcquireCheckResult } from './check.js';
import { LEVEL_FLOOR_DB, leq, percentileLevel } from './levels.js';
import { buildRecording, interpretTrackSettings } from './recording.js';
import type { StepTest } from './steptest.js';
import { METER_WORKLET_NAME, METER_WORKLET_SOURCE } from './tap.js';
import type { AudioProcessingSettings, PlanTimeline, Recording, RecordingGap } from './types.js';

export type MeterState = 'idle' | 'starting' | 'running' | 'stopped' | 'error';

export interface MeterOptions {
  /**
   * Analyse this stream instead of asking for the microphone. For test
   * benches (a Web Audio graph routed to a MediaStreamDestination) and for
   * callers that manage permission themselves. The session will not stop its tracks.
   */
  stream?: MediaStream;
  /** Use this context instead of creating one. The session will not close it. */
  audioContext?: AudioContext;
  /** Microphone to use, from `enumerateDevices`. Default: the browser's choice. */
  deviceId?: string;
  /** Stored in the recording so that what the owner sends is self-contained. */
  plan?: PlanTimeline;
  /** What this phone made of the speaker test. Stored in the recording, where the analysis finds it. */
  stepTest?: StepTest;
  /** Free text stored in the recording: phone model, distance, room. */
  note?: string;
  /** Include the browser's user agent string in the recording. Default true. */
  includeUserAgent?: boolean;
  /** Skip AudioWorklet and use ScriptProcessor. For testing the fallback path. */
  forceScriptProcessor?: boolean;
  /**
   * Address of a module on the page's own origin that calls `installMeterTap`.
   * Without it the audio-thread code is loaded from a Blob, which a content
   * security policy without `blob:` in `script-src` refuses; capture then
   * falls back to ScriptProcessor on the main thread.
   */
  workletUrl?: string;
  analyzer?: Pick<AnalyzerOptions, 'fftSize' | 'gapThresholdSeconds'>;
}

export interface MeterInfo {
  sampleRate: number;
  requested: AudioProcessingSettings;
  /** What `track.getSettings()` reported after the microphone opened. */
  granted: AudioProcessingSettings;
  /** True if the browser kept automatic gain control on, 'unknown' if it does not say. */
  agcActive: boolean | 'unknown';
  noiseSuppressionActive: boolean | 'unknown';
  echoCancellationActive: boolean | 'unknown';
  processor: 'worklet' | 'script-processor';
  warnings: string[];
}

export interface MeterEvents {
  /** Every fast frame (125 ms): the live level. */
  level: FastFrame;
  /** Every second: third-octave spectrum, strongest tone, LAeq of the second. */
  spectrum: SecondFrame;
  /** A second that held clipped samples. */
  clipping: { timeSeconds: number; samples: number };
  /** Every second. */
  elapsed: { seconds: number };
  /** Capture stopped for a while and resumed; the missing time is marked in the trace. */
  gap: RecordingGap;
  warning: { message: string };
  state: { state: MeterState };
}

type Handler<T> = (payload: T) => void;

/** What is asked of the browser. Voice processing would flatten the very difference being measured. */
const REQUESTED: AudioProcessingSettings = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: 1,
};

/** How long `AudioContext.resume()` may take before the start is given up. */
const RESUME_TIMEOUT_MS = 4000;

/**
 * Contexts whose audio thread already holds the tap. Loading the module a
 * second time from a fresh Blob address would register the same name again,
 * which throws, and the session would drop to ScriptProcessor for no reason.
 */
const tapLoaded = new WeakMap<BaseAudioContext, Promise<void>>();

function loadTap(context: AudioContext, moduleUrl: string | undefined): Promise<void> {
  let loading = tapLoaded.get(context);
  if (!loading) {
    const blobUrl = moduleUrl === undefined ? URL.createObjectURL(new Blob([METER_WORKLET_SOURCE], { type: 'application/javascript' })) : null;
    loading = context.audioWorklet.addModule(moduleUrl ?? blobUrl!).finally(() => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    });
    tapLoaded.set(context, loading);
    // A failed load must not be remembered: the next session may be given an address that works.
    loading.catch(() => tapLoaded.delete(context));
  }
  return loading;
}

function pickSettings(settings: MediaTrackSettings | undefined): AudioProcessingSettings {
  const out: AudioProcessingSettings = {};
  if (!settings) return out;
  if (typeof settings.echoCancellation === 'boolean') out.echoCancellation = settings.echoCancellation;
  if (typeof settings.noiseSuppression === 'boolean') out.noiseSuppression = settings.noiseSuppression;
  if (typeof settings.autoGainControl === 'boolean') out.autoGainControl = settings.autoGainControl;
  if (typeof settings.sampleRate === 'number') out.sampleRate = settings.sampleRate;
  if (typeof settings.channelCount === 'number') out.channelCount = settings.channelCount;
  return out;
}

/**
 * Asks for the microphone with voice processing off. A page that runs the
 * self-test and then the recording on one stream asks for permission once,
 * and both measure the same track with the same settings.
 */
export async function openMicrophone(options: { deviceId?: string } = {}): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('The microphone is not available. The page must be opened over https (or on localhost).');
  }
  const audio: MediaTrackConstraints = { ...REQUESTED };
  if (options.deviceId) audio.deviceId = { exact: options.deviceId };
  return navigator.mediaDevices.getUserMedia({ audio, video: false });
}

function audioContextConstructor(): typeof AudioContext | undefined {
  const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return g.AudioContext ?? g.webkitAudioContext;
}

export class MeterSession {
  private readonly options: MeterOptions;
  private readonly handlers: { [K in keyof MeterEvents]?: Set<Handler<MeterEvents[K]>> } = {};
  private currentState: MeterState = 'idle';
  private meterInfo: MeterInfo | null = null;
  private analyzer: StreamAnalyzer | null = null;
  private context: AudioContext | null = null;
  private ownsContext = false;
  private stream: MediaStream | null = null;
  private ownsStream = false;
  private source: MediaStreamAudioSourceNode | null = null;
  private tap: AudioWorkletNode | ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;
  private startedAt: Date | null = null;
  private backgroundDb: number | undefined;
  private wakeLock: WakeLockSentinel | null = null;
  private wantsWakeLock = false;
  private readonly onVisibility = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible' || this.currentState !== 'running') return;
    // The system releases the wake lock and may suspend the context whenever the page is hidden.
    if (this.wantsWakeLock) void this.requestWakeLock();
    if (this.context && this.context.state !== 'running') void this.context.resume().catch(() => undefined);
  };

  constructor(options: MeterOptions = {}) {
    this.options = options;
  }

  /** Whether this browser has what a session needs. Also false outside a secure context (https or localhost). */
  static isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function' &&
      audioContextConstructor() !== undefined
    );
  }

  get state(): MeterState {
    return this.currentState;
  }

  /** Set once `start` has resolved. */
  get info(): MeterInfo | null {
    return this.meterInfo;
  }

  /** Seconds of trace so far. */
  get elapsedSeconds(): number {
    return this.analyzer ? this.analyzer.elapsedSeconds : 0;
  }

  on<K extends keyof MeterEvents>(event: K, handler: Handler<MeterEvents[K]>): () => void {
    let set = this.handlers[event] as Set<Handler<MeterEvents[K]>> | undefined;
    if (!set) {
      set = new Set();
      (this.handlers as Record<string, unknown>)[event] = set;
    }
    set.add(handler);
    return () => {
      set.delete(handler);
    };
  }

  private emit<K extends keyof MeterEvents>(event: K, payload: MeterEvents[K]): void {
    const set = this.handlers[event] as Set<Handler<MeterEvents[K]>> | undefined;
    if (!set) return;
    for (const handler of set) {
      try {
        handler(payload);
      } catch (error) {
        // A faulty listener must not stop the measurement.
        console.error(error);
      }
    }
  }

  private setState(state: MeterState): void {
    this.currentState = state;
    this.emit('state', { state });
  }

  /**
   * Opens the microphone and starts measuring. Call it from a tap or click:
   * browsers only start audio in response to a user gesture.
   */
  async start(): Promise<MeterInfo> {
    if (this.currentState !== 'idle') throw new Error(`session already ${this.currentState}`);
    this.setState('starting');
    try {
      const Ctor = audioContextConstructor();
      if (!Ctor) throw new Error('This browser has no Web Audio support.');

      if (this.options.stream) {
        this.stream = this.options.stream;
      } else {
        this.stream = await openMicrophone({ deviceId: this.options.deviceId });
        this.ownsStream = true;
      }
      const track = this.stream.getAudioTracks()[0];
      if (!track) throw new Error('The stream has no audio track.');
      const granted = pickSettings(typeof track.getSettings === 'function' ? track.getSettings() : undefined);
      track.addEventListener('ended', () => {
        if (this.currentState === 'running') this.emit('warning', { message: 'The microphone was disconnected. The recording up to this point is kept.' });
      });

      if (this.options.audioContext) {
        this.context = this.options.audioContext;
      } else {
        // The context runs at the device's own rate; forcing one would add a resampler to the chain.
        this.context = new Ctor();
        this.ownsContext = true;
      }
      const context = this.context;
      if (context.state !== 'running') {
        // Where audio may only start from a tap (iOS Safari), a resume outside one never settles. Fail with words instead of hanging.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const gaveUp = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('The browser did not start audio. Tap the button again.')), RESUME_TIMEOUT_MS);
        });
        try {
          await Promise.race([context.resume(), gaveUp]);
        } finally {
          clearTimeout(timer);
        }
      }

      const analyzer = new StreamAnalyzer(context.sampleRate, {
        ...this.options.analyzer,
        onFast: (frame) => this.emit('level', frame),
        onSecond: (frame) => {
          this.emit('spectrum', frame);
          if (frame.clippedSamples > 0) this.emit('clipping', { timeSeconds: frame.timeSeconds, samples: frame.clippedSamples });
          this.emit('elapsed', { seconds: frame.timeSeconds + 1 });
        },
        onGap: (gap) => this.emit('gap', gap),
      });
      this.analyzer = analyzer;

      this.source = context.createMediaStreamSource(this.stream);
      // Nodes are only processed when they lead to the destination; a silent gain keeps the microphone out of the speaker.
      this.sink = context.createGain();
      this.sink.gain.value = 0;
      this.sink.connect(context.destination);

      let processor: MeterInfo['processor'] = 'worklet';
      const feed = (samples: Float32Array, wallMs: number) => {
        if (this.currentState === 'running' || this.currentState === 'starting') analyzer.push(samples, wallMs);
      };
      let worklet: AudioWorkletNode | null = null;
      if (!this.options.forceScriptProcessor && context.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          await loadTap(context, this.options.workletUrl);
          worklet = new AudioWorkletNode(context, METER_WORKLET_NAME, {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
            channelCount: 1,
            channelCountMode: 'explicit',
            channelInterpretation: 'speakers',
          });
          worklet.port.onmessage = (event: MessageEvent<{ samples: Float32Array; wallMs: number }>) => feed(event.data.samples, event.data.wallMs);
        } catch {
          // A content security policy without blob:, and no `workletUrl`, is the usual cause. The fallback measures the same thing.
          worklet = null;
        }
      }
      if (worklet) {
        this.tap = worklet;
      } else {
        processor = 'script-processor';
        const node = context.createScriptProcessor(4096, 1, 1);
        node.onaudioprocess = (event) => feed(event.inputBuffer.getChannelData(0), Date.now());
        this.tap = node;
      }
      this.source.connect(this.tap);
      this.tap.connect(this.sink);

      context.addEventListener('statechange', () => {
        if (this.currentState === 'running' && context.state !== 'running') {
          this.emit('warning', { message: 'Audio capture was paused by the system. Keep this page open and the screen on; the pause will show as a gap.' });
        }
      });
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);

      const interpreted = interpretTrackSettings(granted, this.options.stepTest);
      this.startedAt = new Date();
      this.meterInfo = {
        sampleRate: context.sampleRate,
        requested: { ...REQUESTED },
        granted,
        agcActive: interpreted.agcActive,
        noiseSuppressionActive: interpreted.noiseSuppressionActive,
        echoCancellationActive: interpreted.echoCancellationActive,
        processor,
        warnings: interpreted.warnings,
      };
      this.setState('running');
      for (const message of interpreted.warnings) this.emit('warning', { message });
      return this.meterInfo;
    } catch (error) {
      this.teardown();
      this.setState('error');
      throw error;
    }
  }

  /**
   * Asks the system to keep the screen on. Phones stop microphone capture
   * soon after the screen locks, so a long measurement needs this. Returns
   * false where the Screen Wake Lock API is missing or the request is refused.
   */
  async requestWakeLock(): Promise<boolean> {
    this.wantsWakeLock = true;
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { wakeLock?: WakeLock }) : undefined;
    if (!nav?.wakeLock) return false;
    try {
      this.wakeLock = await nav.wakeLock.request('screen');
      return true;
    } catch {
      return false;
    }
  }

  async releaseWakeLock(): Promise<void> {
    this.wantsWakeLock = false;
    const lock = this.wakeLock;
    this.wakeLock = null;
    if (lock) await lock.release().catch(() => undefined);
  }

  /**
   * Takes the LAeq of the last `seconds` of the trace as the background level
   * of the room. Meant to be called before the print starts, with the printer idle.
   * Returns the level, or null if there is not enough trace yet.
   */
  setBackgroundFromLast(seconds: number): number | null {
    if (!this.analyzer) return null;
    const trace = this.analyzer.toTrace();
    const frames = Math.round(seconds / trace.frameSeconds);
    if (frames < 1 || trace.levels.length < frames) return null;
    const db = leq(trace.levels.subarray(trace.levels.length - frames));
    if (db !== db) return null;
    this.backgroundDb = db;
    return db;
  }

  /** The recording so far, without stopping. Suitable for periodic saving during a long print. */
  snapshot(): Recording {
    if (!this.analyzer || !this.meterInfo || !this.startedAt) throw new Error('session has not started');
    return buildRecording(this.analyzer, {
      startedAt: this.startedAt,
      requested: this.meterInfo.requested,
      granted: this.meterInfo.granted,
      processor: this.meterInfo.processor,
      userAgent: this.options.includeUserAgent === false || typeof navigator === 'undefined' ? undefined : navigator.userAgent,
      note: this.options.note,
      backgroundDb: this.backgroundDb,
      plan: this.options.plan,
      stepTest: this.options.stepTest,
    });
  }

  /** Stops capture, releases the microphone and returns the recording. */
  async stop(): Promise<Recording> {
    if (this.currentState !== 'running') throw new Error(`session is ${this.currentState}, not running`);
    const recording = this.snapshot();
    this.teardown();
    await this.releaseWakeLock();
    if (this.ownsContext && this.context && this.context.state !== 'closed') await this.context.close().catch(() => undefined);
    this.setState('stopped');
    return recording;
  }

  private teardown(): void {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.tap && 'port' in this.tap) this.tap.port.postMessage('stop');
    if (this.tap && 'onaudioprocess' in this.tap) this.tap.onaudioprocess = null;
    try {
      this.source?.disconnect();
      this.tap?.disconnect();
      this.sink?.disconnect();
    } catch {
      // Already disconnected.
    }
    if (this.ownsStream && this.stream) for (const track of this.stream.getTracks()) track.stop();
    this.source = null;
    this.tap = null;
    this.sink = null;
  }
}

export interface AcquireCheckOptions extends Pick<MeterOptions, 'stream' | 'audioContext' | 'deviceId' | 'forceScriptProcessor' | 'workletUrl'> {
  /** Length of the test. Default 5 s. */
  seconds?: number;
  /** Called with each fast-frame level, for a live bar during the test. */
  onLevel?: (db: number) => void;
}

/** The first frames after a microphone opens often hold a fade-in or a click from the hardware. */
const CHECK_SKIP_SECONDS = 0.5;

/**
 * A short self-test: opens the microphone, listens, and reports what the
 * browser granted, how strong the signal is, and whether the phone can be
 * used as it stands. Call it from a tap or click.
 */
export async function acquireCheck(options: AcquireCheckOptions = {}): Promise<AcquireCheckResult> {
  const seconds = options.seconds ?? 5;
  const session = new MeterSession({
    stream: options.stream,
    audioContext: options.audioContext,
    deviceId: options.deviceId,
    forceScriptProcessor: options.forceScriptProcessor,
    workletUrl: options.workletUrl,
    includeUserAgent: false,
  });
  if (options.onLevel) session.on('level', (frame) => options.onLevel!(frame.db));
  const info = await session.start();
  await new Promise<void>((resolve) => {
    // If no audio ever arrives the test must still end; the result then reads as silence.
    const timeout = setTimeout(resolve, (seconds + 3) * 1000);
    session.on('level', (frame) => {
      if (frame.timeSeconds + 0.125 >= seconds) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
  const recording = await session.stop();
  const skip = Math.round(CHECK_SKIP_SECONDS / recording.frameSeconds);
  const levels = recording.levels.subarray(Math.min(skip, recording.levels.length));
  const level = leq(levels);
  const floor = percentileLevel(levels, 90);
  const loud = percentileLevel(levels, 10);
  return assessCheck({
    sampleRate: info.sampleRate,
    requested: info.requested,
    granted: info.granted,
    processor: info.processor,
    seconds: recording.durationSeconds,
    levelDb: level === level ? level : LEVEL_FLOOR_DB,
    loudDb: loud === loud ? loud : LEVEL_FLOOR_DB,
    floorDb: floor === floor ? floor : LEVEL_FLOOR_DB,
    peak: recording.peak,
    clippedSamples: recording.clippedSamples,
  });
}
