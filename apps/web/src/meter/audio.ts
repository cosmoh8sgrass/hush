/**
 * The microphone and the audio engine, held open from the first tap to the end of a
 * measurement. The self-test and the recording share one stream and one AudioContext, so
 * the owner is asked for permission once and both measure the same track.
 */
import { acquireCheck, assessSteps, MeterSession, openMicrophone, STEP_TEST_SECONDS, stepTestSound, type AcquireCheckResult, type PlanTimeline, type StepTest } from '@u1-hush/acoustics';
import { keptStepTest } from './steptest';
import tapUrl from './tap.worklet.ts?worker&url';

export const CHECK_SECONDS = 5;
/** The sound comes back late, and the last step has to be heard to its end. */
const LATE_SECONDS = 2.5;
/** With more than this missing, the steps no longer lie where they were played. */
const LOST_SECONDS = 0.5;

const wait = (seconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1000 * seconds));

function audioContextConstructor(): typeof AudioContext | undefined {
  const g = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return g.AudioContext ?? g.webkitAudioContext;
}

export class MicInput {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;

  /**
   * Call first thing in a tap handler, before any await. iOS Safari starts audio only
   * inside the tap itself; after the permission prompt it is too late.
   */
  wake(): void {
    if (!this.context || this.context.state === 'closed') {
      const Ctor = audioContextConstructor();
      if (!Ctor) throw new Error('This browser cannot process audio. Try a current version of Chrome or Safari.');
      this.context = new Ctor();
    }
    void this.context.resume().catch(() => undefined);
  }

  /** Asks for the microphone, unless it is already open. */
  async open(): Promise<void> {
    if (this.stream?.getAudioTracks().some((track) => track.readyState === 'live')) return;
    this.stream = await openMicrophone();
  }

  check(onLevel: (db: number) => void): Promise<AcquireCheckResult> {
    const { context, stream } = this.require();
    return acquireCheck({ stream, audioContext: context, workletUrl: tapUrl, seconds: CHECK_SECONDS, onLevel });
  }

  session(plan: PlanTimeline | null): MeterSession {
    const { context, stream } = this.require();
    return new MeterSession({ stream, audioContext: context, workletUrl: tapUrl, plan: plan ?? undefined, stepTest: keptStepTest() });
  }

  /** The phone plays a step in loudness of known size through its speaker, and says how large it heard it. */
  async playSteps(onPlaying: () => void): Promise<StepTest> {
    const { context, stream } = this.require();
    const session = new MeterSession({ stream, audioContext: context, workletUrl: tapUrl });
    await session.start();
    // Phones lock after half a minute without a touch, which is as long as this takes.
    void session.requestWakeLock();
    const sound = stepTestSound(context.sampleRate);
    const buffer = context.createBuffer(1, sound.length, context.sampleRate);
    buffer.getChannelData(0).set(sound);
    const player = context.createBufferSource();
    player.buffer = buffer;
    player.connect(context.destination);
    const ended = new Promise<void>((resolve) => player.addEventListener('ended', () => resolve()));
    player.start();
    onPlaying();
    // A context that the system stops never ends its sound.
    await Promise.race([ended, wait(STEP_TEST_SECONDS + 10)]);
    await wait(LATE_SECONDS);
    player.disconnect();
    const recording = await session.stop();
    if (recording.gaps.reduce((sum, g) => sum + g.seconds, 0) > LOST_SECONDS) {
      throw new Error('The phone stopped listening for a moment. Keep the screen on and this page in front, then play it again.');
    }
    return assessSteps(recording.levels, recording.frameSeconds, recording.clippedSamples);
  }

  close(): void {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    const context = this.context;
    this.context = null;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  }

  private require(): { context: AudioContext; stream: MediaStream } {
    if (!this.context || !this.stream) throw new Error('The microphone is not open.');
    return { context: this.context, stream: this.stream };
  }
}

/** Whether this page can reach a microphone at all: needs https (or localhost) and Web Audio. */
export function microphoneAvailable(): boolean {
  return MeterSession.isSupported();
}

/** Turns a microphone error into a sentence the owner can act on. */
export function describeMicrophoneError(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The browser did not allow the microphone. Allow it for this site in the browser settings, then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found on this device.';
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'The microphone is in use by another app, or the system blocked it. Close other apps that record, then try again.';
  }
  return error instanceof Error && error.message !== '' ? error.message : 'The microphone could not be opened.';
}
