/**
 * The microphone and the audio engine, held open from the first tap to the end of a
 * measurement. The self-test and the recording share one stream and one AudioContext, so
 * the owner is asked for permission once and both measure the same track.
 */
import { acquireCheck, MeterSession, openMicrophone, type AcquireCheckResult, type PlanTimeline } from '@u1-hush/acoustics';
import tapUrl from './tap.worklet.ts?worker&url';

export const CHECK_SECONDS = 5;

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
    return new MeterSession({ stream, audioContext: context, workletUrl: tapUrl, plan: plan ?? undefined });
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
